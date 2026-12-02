/**
 * ImageGrab · content script
 * 职责：在电商详情页注入悬浮按钮，扫描页面图片，把结果发给 background。
 * 原则：只读页面、不改动业务 DOM，扫描范围尽量小以免影响性能。
 */
(function () {
  'use strict';

  if (document.getElementById('imagegrab-btn')) return; // 防止重复注入

  const MIN_SIZE = 100;            // 小于 100×100 视为图标，过滤
  const BAD_EXT = /\.(svg|ico)(\?|$)/i;
  const THUMB_SUFFIX = /(\.(?:jpg|jpeg|png|webp))_(?:\d+x\d+|q\d+|summ|watermark)\.(?:jpg|jpeg|png|webp)$/i;

  /* ---------- 工具 ---------- */

  function absolute(url) {
    if (!url) return null;
    try {
      const u = new URL(url, location.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      return u.href;
    } catch (e) {
      return null;
    }
  }

  /** 还原 CDN 缩略图：xxx_50x50.jpg → xxx.jpg */
  function restoreOriginal(url) {
    return url
      .replace(THUMB_SUFFIX, '$1')
      .replace(/_(\d+x\d+|q\d+|summ|watermark)(\.(?:jpg|jpeg|png|webp))/i, '$2');
  }

  /** 去重用的键：去掉协议外的查询参数与尺寸后缀 */
  function dedupeKey(url) {
    return restoreOriginal(url).split('?')[0].split('#')[0];
  }

  /** srcset 里挑最大的一张 */
  function pickFromSrcset(srcset) {
    if (!srcset) return null;
    let best = null;
    let bestW = -1;
    srcset.split(',').forEach((part) => {
      const [u, w] = part.trim().split(/\s+/);
      if (!u) return;
      const n = parseInt((w || '0').replace('w', ''), 10) || 0;
      if (n > bestW) {
        bestW = n;
        best = u;
      }
    });
    return best;
  }

  function push(map, url, w, h) {
    const abs = absolute(url);
    if (!abs) return;
    if (BAD_EXT.test(abs)) return;
    if (abs.startsWith('data:')) return;
    if ((w && w < MIN_SIZE) || (h && h < MIN_SIZE)) return;
    const key = dedupeKey(abs);
    const prev = map.get(key);
    const area = (w || 0) * (h || 0);
    if (!prev || area > prev.area) {
      map.set(key, { url: restoreOriginal(abs), w: w || 0, h: h || 0, area });
    }
  }

  /* ---------- 扫描 ---------- */

  function scanImages() {
    const map = new Map();

    document.querySelectorAll('img').forEach((img) => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      push(map, img.currentSrc || img.src, w, h);
      const lazy = [img.dataset.src, img.dataset.lazyload, img.dataset.original, img.dataset.ksLazyloadImage];
      lazy.forEach((u) => u && push(map, u, w, h));
      const fromSet = pickFromSrcset(img.getAttribute('srcset'));
      if (fromSet) push(map, fromSet, w, h);
    });

    // 背景图：只看带内联样式或常见图墙容器，避免全量 getComputedStyle
    document.querySelectorAll('[style*="background"], .pic-list, .detail-gallery, .tb-gallery').forEach((el) => {
      const bg = el.style && el.style.backgroundImage;
      const m = bg && bg.match(/url\(["']?(.*?)["']?\)/);
      if (m) push(map, m[1], el.clientWidth, el.clientHeight);
    });

    return [...map.values()]
      .sort((a, b) => b.area - a.area)
      .map(({ url, w, h }) => ({ url, w, h }));
  }

  /* ---------- 按钮 ---------- */

  const btn = document.createElement('button');
  btn.id = 'imagegrab-btn';
  btn.type = 'button';
  btn.innerHTML = '<span class="ig-ico">⤓</span><span class="ig-txt">获取图片</span>';
  btn.title = '扫描本页商品图片';
  document.documentElement.appendChild(btn);

  btn.addEventListener('click', () => {
    const images = scanImages();
    if (!images.length) {
      btn.dataset.state = 'empty';
      btn.querySelector('.ig-txt').textContent = '没找到图片';
      setTimeout(() => {
        btn.dataset.state = '';
        btn.querySelector('.ig-txt').textContent = '获取图片';
      }, 1800);
      return;
    }
    btn.dataset.state = 'loading';
    btn.querySelector('.ig-txt').textContent = '提取中…';
    chrome.runtime.sendMessage(
      { type: 'SCAN_RESULT', images, pageTitle: document.title, pageUrl: location.href },
      () => {
        btn.dataset.state = 'done';
        btn.querySelector('.ig-txt').textContent = images.length + ' 张';
        setTimeout(() => {
          btn.dataset.state = '';
          btn.querySelector('.ig-txt').textContent = '获取图片';
        }, 1800);
      }
    );
  });

  // 页面是 SPA，切商品时不重新注入，按钮常驻即可
})();
