/**
 * ImageGrab · 画廊页
 * 读取 background 存下的图片列表 → 网格展示 → 勾选 → 转 PNG 下载。
 * 注意：PNG 转换放在这里做，因为 service worker 里没有 DOM、也不支持 createObjectURL。
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  let images = [];
  const picked = new Set();

  const toast = (() => {
    let t;
    return (msg) => {
      const el = $('toast');
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(t);
      t = setTimeout(() => el.classList.remove('show'), 1800);
    };
  })();

  /* ---------- 数据 ---------- */

  function load() {
    if (params.get('demo') === '1') return demoImages();
    return new Promise((resolve) => {
      chrome.storage.local.get(['ig_images', 'ig_meta'], (r) => {
        images = (r.ig_images || []).map((x) => ({ ...x, checked: true }));
        const meta = r.ig_meta || {};
      $('source').textContent = meta.pageTitle
          ? '来源：' + meta.pageTitle
          : '来源：—';
        resolve();
      });
    });
  }

  /** 演示数据：用 canvas 造 8 张图，方便没装插件时看画廊 */
  function demoImages() {
    const out = [];
    const colors = ['#c8d8e8', '#e8d8c8', '#c8e8d4', '#e8c8d4', '#d8d0e8', '#e8e2c8', '#cfe8e8', '#e8cfc4'];
    colors.forEach((c, i) => {
      const cv = document.createElement('canvas');
      cv.width = 600; cv.height = 600;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = c; ctx.fillRect(0, 0, 600, 600);
      ctx.fillStyle = 'rgba(255,255,255,.65)';
      ctx.beginPath(); ctx.arc(300, 260, 110, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3a3a3a';
      ctx.font = '600 34px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('DEMO ' + String(i + 1).padStart(2, '0'), 300, 470);
      out.push({ url: cv.toDataURL('image/png'), w: 600, h: 600, checked: true });
    });
    images = out;
    $('source').textContent = '来源：演示数据（?demo=1）';
    return Promise.resolve();
  }

  /* ---------- 渲染 ---------- */

  function render() {
    const grid = $('grid');
    grid.innerHTML = '';
    $('empty').classList.toggle('show', images.length === 0);
    if (!images.length) {
      $('total').textContent = '0';
      $('picked').textContent = '0';
      return;
    }
    images.forEach((img, i) => {
      const card = document.createElement('div');
      card.className = 'card' + (picked.has(i) ? ' on' : '');
      card.dataset.i = i;
      card.innerHTML =
        '<div class="pick"></div>' +
        '<img class="thumb" loading="lazy" src="' + img.url + '" alt="图片 ' + (i + 1) + '" />' +
        '<div class="meta"><span>' + (img.w || '?') + ' × ' + (img.h || '?') + '</span>' +
        '<button class="dl" data-dl="' + i + '">下载</button></div>';
      grid.appendChild(card);
    });
    $('total').textContent = images.length;
    $('picked').textContent = picked.size;
    $('download').disabled = picked.size === 0;
  }

  function toggle(i) {
    if (picked.has(i)) picked.delete(i);
    else picked.add(i);
    const card = document.querySelector('.card[data-i="' + i + '"]');
    if (card) card.classList.toggle('on', picked.has(i));
    $('picked').textContent = picked.size;
    $('download').disabled = picked.size === 0;
  }

  /* ---------- 下载 ---------- */

  async function toPngBlob(url) {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = await res.blob();
    if (raw.type === 'image/png') return raw;            // 本来就是 PNG，直接下
    const bmp = await createImageBitmap(raw);
    const cv = document.createElement('canvas');
    cv.width = bmp.width;
    cv.height = bmp.height;
    cv.getContext('2d').drawImage(bmp, 0, 0);
    return await new Promise((r) => cv.toBlob(r, 'image/png'));
  }

  function save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  async function downloadOne(i, name) {
    const blob = await toPngBlob(images[i].url);
    if (!blob) throw new Error('转换失败');
    save(blob, name);
  }

  async function downloadBatch() {
    const list = [...picked].sort((a, b) => a - b);
    if (!list.length) return;
    $('progress').hidden = false;
    let ok = 0;
    const failed = [];
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      const name = '商品图_' + String(k + 1).padStart(3, '0') + '.png';
      $('pbar').style.width = Math.round((k / list.length) * 100) + '%';
      $('ptext').textContent = '正在下载 ' + (k + 1) + ' / ' + list.length + ' …';
      try {
        await downloadOne(i, name);
        ok++;
      } catch (e) {
        failed.push(i + 1);
      }
      await new Promise((r) => setTimeout(r, 120)); // 避免浏览器拦截连续下载
    }
    $('pbar').style.width = '100%';
    $('ptext').textContent = '完成：成功 ' + ok + ' 张' + (failed.length ? '，失败 ' + failed.length + ' 张' : '');
    toast('已下载 ' + ok + ' 张 PNG');
    setTimeout(() => { $('progress').hidden = true; $('pbar').style.width = '0'; }, 2600);
  }

  /* ---------- 事件 ---------- */

  $('grid').addEventListener('click', (e) => {
    const dl = e.target.closest('[data-dl]');
    if (dl) {
      const i = +dl.dataset.dl;
      downloadOne(i, '商品图_' + String(i + 1).padStart(3, '0') + '.png')
        .then(() => toast('已下载 1 张'))
        .catch(() => toast('下载失败，可能是跨域限制'));
      return;
    }
    const card = e.target.closest('.card');
    if (card) toggle(+card.dataset.i);
  });

  $('all').addEventListener('click', () => {
    images.forEach((_, i) => picked.add(i));
    render();
  });
  $('invert').addEventListener('click', () => {
    images.forEach((_, i) => (picked.has(i) ? picked.delete(i) : picked.add(i)));
    render();
  });
  $('clear').addEventListener('click', () => {
    picked.clear();
    render();
  });
  $('download').addEventListener('click', downloadBatch);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'a' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      images.forEach((_, i) => picked.add(i));
      render();
    }
  });

  /* ---------- 启动 ---------- */
  load().then(() => {
    images.forEach((_, i) => picked.add(i)); // 默认全选
    render();
  });
})();
