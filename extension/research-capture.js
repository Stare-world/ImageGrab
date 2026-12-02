(() => {
  'use strict';
  const BUTTON_ID = 'imagegrab-research-button';
  const AUTO_BUTTON_ID = 'imagegrab-research-auto-button';
  const STOP_BUTTON_ID = 'imagegrab-research-stop-button';
  const AUTO_KEY = 'imagegrabResearchAutoJob';
  const AUTO_LIMIT = 1000;
  const TAB_TOKEN_KEY = 'imagegrabResearchTabToken';
  const tabToken = sessionStorage.getItem(TAB_TOKEN_KEY) || crypto.randomUUID();
  sessionStorage.setItem(TAB_TOKEN_KEY, tabToken);
  const OFFER_URL = /(?:detail\.1688\.com\/offer\/|offer\.1688\.com\/offer\/|1688\.com\/offer\/)/i;
  const RANKING_URL = /air\.1688\.com\/kapp\/1688-global\/sales\/ranking/i;
  const PRICE = /(?:¥|￥)\s*[\d,.]+(?:\s*[-~至]\s*(?:¥|￥)?\s*[\d,.]+)?/;
  const SALES = /(?:成交\s*[\d,.]+\s*(?:笔|件)?|\d[\d,.]*(?:万|千|K|M)?\+?\s*(?:人付款|人已付款|笔成交|件成交|件已售|人收货|月销量))/i;
  const MOQ = /(?:起批|起订|\d+\s*(?:件|个|套|箱)起批)/;
  const RANK = /(?:第\s*(\d{1,4})\s*名|(?:^|\s)#\s*(\d{1,4})|TOP\s*(\d{1,4}))/i;

  function text(node) { return (node?.innerText || '').replace(/\s+/g, ' ').trim(); }

  // 1688 列表图带 _460x460q100.jpg_.webp 之类后缀，去掉即原图
  function hdImage(url) {
    try {
      const u = new URL(url);
      if (!/alicdn\.com$/i.test(u.hostname)) return url;
      const p = u.pathname
        .replace(/_\d+x\d+q\d+\.(?:jpg|jpeg|png|webp)_?\.webp$/i, '')
        .replace(/_\d+x\d+(?:q\d+)?\.(?:jpg|jpeg|png|webp)$/i, '')
        .replace(/_q\d+\.(?:jpg|jpeg|png|webp)$/i, '')
        .replace(/_\.webp$/i, '');
      if (p === u.pathname) return url;
      u.pathname = p; u.search = '';
      return u.toString();
    } catch { return url; }
  }

  function imageUrls(node) {
    return [...node.querySelectorAll('img')].map(img => img.currentSrc || img.src || img.dataset.src || img.dataset.original)
      .filter(src => src && /^https?:/i.test(src) && !/(icon|logo|avatar|sprite|loading|placeholder)/i.test(src))
      .filter((src, i, all) => all.indexOf(src) === i).map(hdImage).slice(0, 8);
  }
  function supplierFrom(node) {
    const link = [...node.querySelectorAll('a[href]')].find(a => /(?:shop|company|dianpu|wangpu).*1688\.com|\.1688\.com\/page\//i.test(a.href));
    return { name: text(link), url: link?.href || '' };
  }

  function rankingPage() { return RANKING_URL.test(location.href); }

  function collectRankingCards() {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'READ_RANKING_CARDS' }, result => {
        const error = chrome.runtime.lastError;
        if (error) { reject(new Error(error.message)); return; }
        if (!result?.ok) { reject(new Error(result?.error || '榜单卡片读取失败')); return; }
        resolve(Array.isArray(result.products) ? result.products : []);
      });
    });
  }
  function parseCard(anchor) {
    let card = anchor;
    for (let i = 0; card.parentElement && i < 6; i++) {
      if (imageUrls(card).length && text(card).length > text(anchor).length) {
        const candidate = card;
        if (candidate.querySelectorAll('a[href*="/offer/"]').length > 0) break;
      }
      if (card.parentElement.querySelectorAll('a[href*="/offer/"]').length > 1) break;
      card = card.parentElement;
    }
    const body = text(card);
    const lines = (card.innerText || '').split(/\n+/).map(x => x.trim()).filter(Boolean);
    const title = anchor.getAttribute('title') || anchor.getAttribute('aria-label') || lines.find(line => line.length > 8 && !PRICE.test(line) && !SALES.test(line) && !MOQ.test(line)) || text(anchor);
    const priceText = body.match(PRICE)?.[0] || '';
    const salesText = body.match(SALES)?.[0] || '';
    const moqText = body.match(MOQ)?.[0] || '';
    const supplier = supplierFrom(card);
    const rankMatch = body.match(RANK);
    return { title: title.slice(0, 180), url: anchor.href, images: imageUrls(card), priceText, salesText, moqText, rank: rankMatch?.[1] || rankMatch?.[2] || rankMatch?.[3] || '', supplierName: supplier.name, supplierUrl: supplier.url, visibleText: body.slice(0, 900) };
  }
  // Current image-search cards navigate through JS instead of ordinary offer anchors.
  // Read only the offer ID and fields attached to each actual rendered offer card.
  function collectImageSearchCards() {
    return [...document.querySelectorAll('[data-tracker="offer"][data-renderkey]')].map(card => {
      const renderId = card.getAttribute('data-renderkey')?.match(/_(\d{6,})$/)?.[1];
      const reportId = card.getAttribute('data-aplus-report')?.match(/(?:^|\^)object_id@(\d{6,})(?:\^|$)/)?.[1];
      if (!renderId || (reportId && reportId !== renderId)) return null;
      const title = text(card.querySelector('[class*="titleText--"]'));
      const images = imageUrls(card);
      if (!title || !images.length) return null;
      const body = text(card);
      const priceNode = card.querySelector('.offer-price-row [class*="priceItem--"]');
      const price = text(priceNode).replace(/\s+/g, '');
      const salesArea = card.querySelector('.offer-price-row [class*="colDescAfter--"]');
      const salesText = [...(salesArea?.querySelectorAll('[class*="descText--"]') || [])].map(text)
        .find(value => /^\d[\d,.]*(?:万|千)?\+?件$/.test(value)) || '';
      const supplier = supplierFrom(card);
      return {title: title.slice(0,180), url:`https://detail.1688.com/offer/${renderId}.html`, images,
        priceText: PRICE.test(price) ? price.match(PRICE)[0] : '', salesText,
        moqText: body.match(/\d+\s*(?:件|个|套|箱)起批/)?.[0] || '',
        supplierName: text(card.querySelector('[class*="shopName--"]')) || supplier.name,
        supplierUrl:supplier.url, visibleText:body.slice(0,900)};
    }).filter(Boolean);
  }
  async function collect() {
    if (rankingPage()) return collectRankingCards();
    const detail = location.pathname.includes('/offer/') && OFFER_URL.test(location.href);
    if (detail) return [globalThis.ImageGrabDetail.collect()];
    const links = [...document.querySelectorAll('a[href]')].filter(a => OFFER_URL.test(a.href));
    const rows = new Map();
    for (const anchor of links) {
      const row = parseCard(anchor);
      if (!row.images.length && !row.title) continue;
      if (!rows.has(row.url)) rows.set(row.url, row);
    }
    for (const row of collectImageSearchCards()) if (!rows.has(row.url)) rows.set(row.url, row);
    return [...rows.values()].slice(0, 100);
  }
  function pageSignature() {
    const urls = [...document.querySelectorAll('a[href]')].filter(a => OFFER_URL.test(a.href)).map(a => a.href);
    const cards = document.querySelectorAll('.cgf-product-card').length;
    const rankingTitles = rankingPage() ? [...document.querySelectorAll('.cgf-card-title')].map(node => text(node)) : [];
    return `${location.href}|${cards}|${urls.slice(0, 3).join(',')}|${urls.slice(-3).join(',')}|${rankingTitles.slice(0, 3).join(',')}|${rankingTitles.slice(-3).join(',')}`;
  }
  function loadMoreButton() {
    return [...document.querySelectorAll('button,a,[role="button"]')].find(el => visible(el) && !disabled(el) && /加载更多|查看更多|更多商品|load\s*more/i.test(text(el)));
  }
  function scrollRankingList() {
    let container = document.querySelector('.cgf-product-card')?.parentElement;
    while (container && container !== document.body && container !== document.documentElement) {
      if (container.scrollHeight > container.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(container).overflowY)) {
        container.scrollTo({ top: container.scrollHeight, behavior: 'instant' });
        container.dispatchEvent(new Event('scroll', { bubbles: true }));
        break;
      }
      container = container.parentElement;
    }
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    window.dispatchEvent(new Event('scroll'));
    const more = loadMoreButton();
    if (more) more.click();
  }
  function visible(element) {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== 'hidden';
  }
  function disabled(element) {
    return element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true' || /disabled|disable|不可用/i.test(element.className?.baseVal || element.className || '');
  }
  function findNextPage() {
    const containers = [...document.querySelectorAll('[class*="pagination" i], [class*="pager" i], [class*="Pagination"], [class*="Pager"], nav[aria-label*="页"]')];
    const controls = [...document.querySelectorAll('a[href],button,[role="button"]')].filter(el => visible(el) && !disabled(el));
    const explicit = controls.find(el => /下一页|下页|后页|next\s*page|^next$/i.test(`${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''} ${text(el)}`));
    if (explicit) return explicit;
    for (const container of containers) {
      const candidates = [...container.querySelectorAll('a[href],button,[role="button"]')].filter(el => visible(el) && !disabled(el));
      const current = container.querySelector('[aria-current="page"],.active,.current,[class*="current" i],[class*="active" i]');
      const currentNumber = Number(text(current));
      if (!current || !Number.isFinite(currentNumber)) continue;
      const nextNumber = candidates.find(el => text(el) === String(currentNumber + 1));
      if (nextNumber) return nextNumber;
      const glyph = candidates.find(el => /^(?:>|»|›|→)$/.test(text(el)));
      if (glyph) return glyph;
    }
    return null;
  }
  function challengeVisible() {
    const textBody = `${document.title} ${text(document.body)}`.slice(0, 6000);
    return /安全验证|滑动验证|访问异常|请完成验证|验证码|captcha|security check|verify you are human/i.test(textBody);
  }
  async function readJob() { return (await chrome.storage.local.get(AUTO_KEY))[AUTO_KEY] || null; }
  async function saveJob(job) { await chrome.storage.local.set({ [AUTO_KEY]: job }); }
  function updateButtons(job) {
    const autoButton = document.getElementById(AUTO_BUTTON_ID);
    const stopButton = document.getElementById(STOP_BUTTON_ID);
    if (!autoButton || !stopButton) return;
    const running = Boolean(job?.running);
    const owned = running && job.ownerTabToken === tabToken;
    autoButton.textContent = running ? `采集中 ${job.products?.length || 0}/${AUTO_LIMIT}` : '自动采集榜单';
    autoButton.disabled = running;
    // 停止入口不再依赖“当前标签页是否为发起采集的标签页”，否则发起页一关就再也停不下来。
    stopButton.hidden = !running;
    stopButton.disabled = false;
    stopButton.textContent = owned ? '停止' : '停止（在其他标签页发起）';
    if (!owned) stopButton.title = '这次采集由另一个标签页发起；点击可在这里结束并保存已采结果';
  }
  function waitForPageChange(previous, timeoutMs = 20000) {
    // 采集标签页通常是后台标签页，Chrome 会节流 setTimeout/setInterval
    //（隐藏 5 分钟后可降到约 1 次/分钟），只靠轮询会误判“没有新内容”。
    // MutationObserver 由 DOM 变更直接驱动，不受定时器节流影响，用它做主要信号。
    return new Promise(resolve => {
      const started = Date.now();
      let done = false;
      let timer = null;
      let observer = null;
      const finish = value => {
        if (done) return;
        done = true;
        try { observer?.disconnect(); } catch {}
        if (timer) clearTimeout(timer);
        resolve(value);
      };
      const changed = () => pageSignature() !== previous;
      try {
        observer = new MutationObserver(() => { if (changed()) finish('changed'); });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      } catch {}
      const tick = async () => {
        if (done) return;
        let job = null;
        try { job = await readJob(); } catch { } // 存储读取失败时不要留下永不 settle 的定时器
        if (!job?.running || job.ownerTabToken !== tabToken || job.stopRequested) return finish('stopped');
        if (challengeVisible()) return finish('challenge');
        if (changed()) return finish('changed');
        if (Date.now() - started >= timeoutMs) return finish('timeout');
        timer = setTimeout(tick, 500);
      };
      tick();
    });
  }
  function waitForRankingGrowth(previous, timeoutMs = 90000) {
    // 每次只追加约 20 条，且要靠 sentinel 反复进入视野才会继续加载：
    // 等待期间持续把列表滚到底，用 MutationObserver 判断“到货”，不受定时器节流影响。
    return new Promise(resolve => {
      const started = Date.now();
      let done = false, timer = null, observer = null, lastNudge = 0;
      const finish = value => {
        if (done) return;
        done = true;
        try { observer?.disconnect(); } catch {}
        if (timer) clearTimeout(timer);
        resolve(value);
      };
      try {
        observer = new MutationObserver(() => { if (pageSignature() !== previous) finish('changed'); });
        observer.observe(document.body, { childList: true, subtree: true });
      } catch {}
      const tick = async () => {
        if (done) return;
        let job = null;
        try { job = await readJob(); } catch { }
        if (!job?.running || job.ownerTabToken !== tabToken || job.stopRequested) return finish('stopped');
        if (challengeVisible()) return finish('challenge');
        if (pageSignature() !== previous) return finish('changed');
        if (Date.now() - started >= timeoutMs) return finish('timeout');
        if (Date.now() - lastNudge > 4000) { scrollRankingList(); lastNudge = Date.now(); }
        timer = setTimeout(tick, 1200);
      };
      scrollRankingList();
      lastNudge = Date.now();
      tick();
    });
  }
  async function finishAuto(job, reason) {
    job.running = false; job.stopRequested = false; job.finishedAt = Date.now(); job.finishReason = reason;
    await saveJob(job); updateButtons(job);
    chrome.runtime.sendMessage({ type: 'FINISH_RESEARCH_AUTO' }, () => {});
  }
  async function startAutoCapture(scope) {
    if ((await readJob())?.running) return { ok: false, error: '已有榜单采集任务正在运行' };
    if (scope && !rankingPage()) return { ok: false, error: '当前页面不是 1688 榜单页' };
    if ((await chrome.storage.local.get('imagegrabDetailJob')).imagegrabDetailJob?.status === 'running') return { ok: false, error: '请先停止详情补全' };
    const normalizedScope = scope && globalThis.ImageGrabRankingScope ? globalThis.ImageGrabRankingScope.normalize(scope) : null;
    const job = { running: true, ownerTabToken: tabToken, stopRequested: false, products: [], processedPages: [], pageCount: 0, startedAt: Date.now(), sourceUrl: location.href, pageTitle: document.title, scope: normalizedScope };
    await saveJob(job); updateButtons(job); runAutoCapture();
    return { ok: true, scope: job.scope };
  }
  async function waitForRankingCards(timeoutMs = 15000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (challengeVisible()) return false;
      if (document.querySelectorAll('.cgf-product-card').length) return true;
      await new Promise(resolve => window.setTimeout(resolve, 400));
    }
    return false;
  }
  let autoRunnerActive = false;
  async function runAutoCapture() {
    if (autoRunnerActive) return;
    autoRunnerActive = true;
    try {
      while (true) {
        const job = await readJob();
        if (!job?.running || job.ownerTabToken !== tabToken) { updateButtons(job); return; }
        if (job.stopRequested) { await finishAuto(job, '用户停止'); return; }
        if (challengeVisible()) { await finishAuto(job, '页面要求登录或安全验证'); return; }
        if (job.products.length >= AUTO_LIMIT) { await finishAuto(job, `达到 ${AUTO_LIMIT} 条上限`); return; }
        if (rankingPage() && !await waitForRankingCards()) { await finishAuto(await readJob(), challengeVisible() ? '页面要求登录或安全验证' : '榜单页面未加载出商品卡片'); return; }
        const signature = pageSignature();
        if (job.processedPages.includes(signature)) { await finishAuto(job, '检测到重复页面，已停止'); return; }
        const rows = await collect();
        if (!rows.length) { await finishAuto(job, '当前页面未读取到受支持的商品卡片'); return; }
        const latest = await readJob();
        if (!latest?.running || latest.ownerTabToken !== tabToken) return;
        if (latest.stopRequested) { await finishAuto(latest, '用户停止'); return; }
        const products = new Map(job.products.map(item => [item.url, item]));
        for (const row of rows) {
          if (!row.url || !/^https?:/i.test(row.url)) continue;
          if (products.has(row.url)) {
            const existing = products.get(row.url);
            existing.images = [...new Set([...(existing.images || []), ...row.images])].slice(0, 8);
            for (const key of ['title', 'priceText', 'salesText', 'moqText', 'rank', 'supplierName', 'supplierUrl', 'visibleText']) if (!existing[key] && row[key]) existing[key] = row[key];
          } else if (products.size < AUTO_LIMIT) products.set(row.url, row);
        }
        job.products = [...products.values()];
        job.processedPages = Array.isArray(job.processedPages) ? job.processedPages : [];
        job.processedPages.push(signature);
        job.pageCount = job.processedPages.length;
        job.updatedAt = Date.now();
        await saveJob(job); updateButtons(job);
        if (job.products.length >= AUTO_LIMIT) { await finishAuto(job, `达到 ${AUTO_LIMIT} 条上限`); return; }
        if (rankingPage()) {
          // 榜单是“滚到底 + sentinel 进入视野才加载下一批”的无限列表，一批约 20 条，
          // 实际到货可能要几十秒（隐藏标签页会被节流更久）。旧实现只等 8 秒就判定
          // “没有新商品”，于是出现“3 页/80 条就不采了”的假结束。
          const previous = pageSignature();
          const beforeCount = document.querySelectorAll('.cgf-product-card').length;
          const result = await waitForRankingGrowth(previous, 90000);
          if (result === 'changed') { await new Promise(resolve => window.setTimeout(resolve, 1200)); continue; }
          if (result === 'stopped') { await finishAuto(await readJob(), '用户停止'); return; }
          if (result === 'challenge') { await finishAuto(await readJob(), '页面要求登录或安全验证'); return; }
          const afterCount = document.querySelectorAll('.cgf-product-card').length;
          await finishAuto(await readJob(), `连续 90 秒反复滚到底都没有加载出新商品（页面当前 ${afterCount} 条，上次收集时 ${beforeCount} 条）；可能已到榜单末尾，也可能被限速，稍后可再点一次继续`);
          return;
        }
        const next = findNextPage();
        if (!next) { await finishAuto(job, '未找到可用的下一页控件'); return; }
        const previous = pageSignature();
        next.click();
        const result = await waitForPageChange(previous);
        if (result === 'timeout') { await finishAuto(await readJob(), '点击下一页后页面未变化'); return; }
        if (result === 'stopped') { await finishAuto(await readJob(), '用户停止'); return; }
        if (result === 'challenge') { await finishAuto(await readJob(), '页面要求登录或安全验证'); return; }
        await new Promise(resolve => window.setTimeout(resolve, 1500));
      }
    } catch (error) {
      const job = await readJob();
      if (job?.running) await finishAuto(job, `采集出错：${error.message}`);
    } finally { autoRunnerActive = false; }
  }
  function addButton() {
    if (document.getElementById(BUTTON_ID)) return;
    const controls = document.createElement('div');
    controls.id = 'imagegrab-research-controls';
    const button = document.createElement('button');
    button.id = BUTTON_ID; button.type = 'button'; button.textContent = '加入选品研究';
    button.title = '整理当前页面可见的 1688 商品资料到本地研究台';
    button.addEventListener('click', async () => {
      button.disabled = true; button.textContent = '正在整理…';
      let products = [];
      try {
        products = await collect();
        if (!products.length) throw new Error('未读取到受支持的商品卡片');
      } catch (error) {
        button.disabled = false; button.textContent = '整理失败';
        window.setTimeout(() => { button.textContent = '加入选品研究'; }, 2500);
        return;
      }
      chrome.runtime.sendMessage({ type: 'OPEN_RESEARCH', products, sourceUrl: location.href, pageTitle: document.title }, result => {
        button.disabled = false; button.textContent = result?.ok ? `已整理 ${products.length} 条` : '整理失败';
        window.setTimeout(() => { button.textContent = '加入选品研究'; }, 2500);
      });
    });
    const autoButton = document.createElement('button');
    autoButton.id = AUTO_BUTTON_ID; autoButton.type = 'button'; autoButton.textContent = '自动采集榜单';
    autoButton.title = `从当前页开始逐页采集，最多 ${AUTO_LIMIT} 条；遇到验证、分页异常或重复页会停止`;
    autoButton.addEventListener('click', async () => {
      const result = await startAutoCapture(globalThis.ImageGrabRankingScope?.fromUrl(location.href) || null);
      if (!result.ok) {
        autoButton.textContent = result.error === '请先停止详情补全' ? result.error : '自动采集不可用';
        window.setTimeout(() => { autoButton.textContent = '自动采集榜单'; }, 2500);
      }
    });
    const stopButton = document.createElement('button');
    stopButton.id = STOP_BUTTON_ID; stopButton.type = 'button'; stopButton.textContent = '停止'; stopButton.hidden = true;
    stopButton.title = '停止自动采集并保留已收集的商品';
    stopButton.addEventListener('click', async () => {
      stopButton.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({ type: 'RANKING_JOB_STOP' });
        if (!result?.ok) throw Error(result?.error || '停止失败');
        const job = await readJob();
        updateButtons(job);
      } catch (error) {
        stopButton.textContent = '停止失败';
        window.setTimeout(() => { const job = readJob().then(updateButtons); }, 2500);
      } finally { stopButton.disabled = false; }
    });
    controls.append(button, autoButton, stopButton);
    document.documentElement.appendChild(controls);
    readJob().then(job => { updateButtons(job); if (job?.running && job.ownerTabToken === tabToken) runAutoCapture(); });
  }
  chrome.runtime.onMessage?.addListener((message, sender, sendResponse) => {
    if(message?.type==='SOURCING_READ_CANDIDATES'){
      if(challengeVisible()){sendResponse({ok:false,error:'当前页面需要登录或安全验证，请处理后再读取'});return false;}
      collect().then(products=>sendResponse({ok:true,products,sourceUrl:location.href})).catch(error=>sendResponse({ok:false,error:error.message}));return true;
    }
    if (message?.type !== 'START_RANKING_AUTO') return false;
    startAutoCapture(message.scope || null).then(sendResponse).catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  });
  addButton();
  new MutationObserver(addButton).observe(document.documentElement, { childList: true, subtree: true });
})();
