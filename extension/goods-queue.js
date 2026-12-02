/* 商品库图搜：直接用后台消息跑 1688 图搜（跳过 OCR 与 UI 等待），逐款回传候选与来源图片。 */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const QUEUE_KEY = 'imagegrabGoodsQueue';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let running = false;
  let logs = [];

  const status = text => { const el = $('gq-status'); if (el) el.textContent = text; };
  const setProgress = (done, total, text) => {
    const el = $('gq-progress'); if (el) { el.max = total || 1; el.value = done; }
    if (text) status(text);
    const overview = $('gq-overview');
    if (overview) {
      overview.hidden = false;
      const percent = total ? Math.min(100, Math.round(done / total * 100)) : 0;
      const title = $('gq-overview-title'); if (title && text) title.textContent = text;
      const bar = $('gq-overview-bar'); if (bar) { bar.max = total || 1; bar.value = done; }
      const label = $('gq-overview-percent'); if (label) label.textContent = `${percent}%`;
      const detail = $('gq-overview-detail'); if (detail) detail.textContent = '候选详情 —';
      const detailBar = $('gq-overview-detail-bar'); if (detailBar) { detailBar.max = 1; detailBar.value = 0; }
      const steps = $('gq-overview-steps'); if (steps) steps.innerHTML = '';
    }
  };
  const showLogTab = () => { const tab = document.querySelector('[data-gq-tab="log"]'); if (tab && !tab.classList.contains('active')) tab.click(); };
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const hdImage = url => { try { const u = new URL(url); if (!/alicdn\.com$/i.test(u.hostname)) return url;
      const p = u.pathname.replace(/_\d+x\d+q\d+\.(?:jpg|jpeg|png|webp)_?\.webp$/i, '').replace(/_\d+x\d+(?:q\d+)?\.(?:jpg|jpeg|png|webp)$/i, '').replace(/_q\d+\.(?:jpg|jpeg|png|webp)$/i, '').replace(/_\.webp$/i, '');
      if (p === u.pathname) return url; u.pathname = p; u.search = ''; return u.toString(); } catch { return url; } };

  const canonical = value => { const match = String(value || '').match(/\/offer\/(\d+)\.html/); return match ? `https://detail.1688.com/offer/${match[1]}.html` : ''; };
  const isImageUrl = value => /\.(?:jpg|jpeg|png|webp|gif)(?:\?|$)/i.test(String(value || '')) || (/alicdn\.com/i.test(value) && /\/img\//i.test(value));

  function renderLogs() {
    const list = $('gq-log-list'); if (!list) return;
    list.innerHTML = logs.map(item => `
      <div class="gq-item">
        ${item.image ? `<img src="${item.image}" alt="">` : '<div style="width:64px;height:64px;border:1px dashed #cbd5e1;border-radius:8px"></div>'}
        <div><p class="gq-name">${item.name}</p>
        ${item.error ? `<pre style="white-space:pre-wrap;font-size:10px;line-height:1.35;color:#b91c1c;max-height:160px;overflow:auto">${String(item.error).slice(0, 1600)}</pre>` : ''}
        <div class="gq-steps">${(item.steps || []).map(s => `<span class="gq-step ${s.state || ''}">${s.text}</span>`).join('')}</div>
        ${item.thumbs?.length ? `<div class="gq-thumbs">${item.thumbs.slice(0, 12).map(u => `<img src="${u}" alt="">`).join('')}</div>` : ''}</div>
      </div>`).join('');
    const summary = $('gq-log-summary');
    if (summary) {
      const failed = logs.filter(item => (item.steps || []).some(step => step.state === 'fail')).length;
      summary.innerHTML = `<span>商品 ${logs.length} 款</span><span>失败 ${failed} 款</span><span>进行中 ${logs.filter(item => (item.steps || []).some(step => step.state === 'run')).length} 款</span>`;
    }
    if (!$('gq-log').hidden) list.scrollTop = list.scrollHeight;
  }
  function logFor(goods) {
    let item = logs.find(x => x.goodsId === goods.goodsId);
    if (!item) { item = { goodsId: goods.goodsId, name: goods.name, image: '', steps: [], thumbs: [] }; logs.push(item); }
    item.steps = Array.isArray(item.steps) ? item.steps : [];
    item.thumbs = Array.isArray(item.thumbs) ? item.thumbs : [];
    return item;
  }
  const step = (item, text, state) => {
    item.steps = Array.isArray(item.steps) ? item.steps : [];
    item.steps.push({ text, state });
    const last = $('gq-overview-last'); if (last) last.textContent = `${item.name || '商品'}：${text}`;
    const detailMatch = String(text || '').match(/补全详情\s+(\d+)\/(\d+)/);
    if (detailMatch) {
      const done = Number(detailMatch[1]), total = Number(detailMatch[2]) || 1;
      const detail = $('gq-overview-detail'); if (detail) detail.textContent = `候选详情 ${done}/${total}`;
      const detailBar = $('gq-overview-detail-bar'); if (detailBar) { detailBar.max = total; detailBar.value = done; }
    }
    const stepList = $('gq-overview-steps');
    if (stepList) stepList.innerHTML = (item.steps || []).slice(-4).map(entry => `<li class="${escapeHtml(entry.state || '')}">${escapeHtml(entry.text)}</li>`).join('');
    renderLogs();
  };

  const send = (type, extra = {}) => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, ...extra }, reply => {
      const error = chrome.runtime.lastError;
      if (error) return reject(Error(error.message));
      if (!reply?.ok) return reject(Error(reply?.error || `${type} 失败`));
      resolve(reply);
    });
  });


  // 上一轮异常退出会在 storage 里留下 running=true 的“截图自动寻源任务”，
  // 后台就会一直拒绝新任务；这里在开始前直接把残留锁清掉。
  async function unlockStaleSourcing() {
    try {
      const key = 'imagegrabSourcingAutoJob';
      const job = (await chrome.storage.local.get(key))[key];
      if (!job?.running) return false;
      await chrome.storage.local.set({ [key]: { ...job, running: false, stop: false, finishedAt: Date.now(), finishReason: '自动清理上一轮残留锁' } });
      return true;
    } catch { return false; }
  }

  async function readQueue() { return (await chrome.storage.local.get(QUEUE_KEY))[QUEUE_KEY] || null; }
  async function saveQueue(q) { await chrome.storage.local.set({ [QUEUE_KEY]: q }); }
  const stopFlag = async () => (await chrome.storage.local.get('imagegrabGoodsStop')).imagegrabGoodsStop === true;
  const setStop = value => chrome.storage.local.set({ imagegrabGoodsStop: value });
  async function closeSearchTabs() {
    try {
      const tabs = await chrome.tabs.query({});
      const targets = tabs.filter(t => /pc-image-search|selloffer\/offer_search/.test(t.url || ''));
      if (targets.length) await chrome.tabs.remove(targets.map(t => t.id));
    } catch { }
  }

  function goodsImage(goods) { return goods.main_photo_url || goods.display_photo_url || goods.thumbnail_url || goods.image || ''; }

  async function toDataUrl(source) {
    const blob = source instanceof Blob ? source : await (await fetch(source)).blob();
    if (!blob || !blob.size) throw Error('图片内容为空');
    if (blob.type && !/^image\//i.test(blob.type)) throw Error(`返回的不是图片（${blob.type}）`);
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return { dataUrl: canvas.toDataURL('image/jpeg', .88), width: canvas.width, height: canvas.height };
  }

  async function waitDetailJob(jobId, item, onTick) {
    const started = Date.now();
    while (Date.now() - started < 15 * 60 * 1000) {
      const job = (await chrome.storage.local.get('imagegrabDetailJob')).imagegrabDetailJob;
      if (!job || job.id !== jobId || job.status !== 'running') return job;
      const done = (job.items || []).filter(x => ['complete', 'partial', 'failed', 'unavailable', 'skipped'].includes(x.status)).length;
      step(item, `补全详情 ${done}/${job.items?.length || 0}`, done === job.items?.length ? 'ok' : 'run');
      if (onTick) await onTick(job);
      await sleep(2000);
    }
    throw Error('详情补全超时');
  }

  async function startDetailJob(productId, urls, item) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await send('DETAIL_JOB_START', { productIds: [productId], offerUrls: urls });
      } catch (error) {
        const retryable = /已有详情补全任务正在运行|上一任务正在收尾/.test(error.message);
        if (!retryable || attempt === 3) throw error;
        step(item, `详情任务占用中，等待重试（${attempt + 1}/4）…`, 'run');
        const started = Date.now();
        while (Date.now() - started < 180000) {
          const job = (await chrome.storage.local.get('imagegrabDetailJob')).imagegrabDetailJob;
          if (!job || job.status !== 'running') break;
          await sleep(3000);
        }
        await sleep(3000);
      }
    }
    throw Error('详情任务仍被占用，请稍后重试');
  }

  async function uploadDetails(goods, rows, item, silent = false) {
    const ARCHIVE = 'imagegrabResearchData';
    const latest = (await chrome.storage.local.get(ARCHIVE))[ARCHIVE] || {};
    const enriched = [], images = [];
    for (const [index, row] of rows.entries()) {
      const url = canonical(row.url);
      const offer = (latest.offers || []).find(o => canonical(o.url) === url);
      const details = offer?.details || {};
      if (!details || (!details.capturedAt && !Object.keys(details).length)) continue;
      const media = [...(details.media || []), ...((details.skus || []).filter(x => x.imageUrl).map(x => ({ url: x.imageUrl })))];
      const all = [...new Set([row.image, ...(offer?.images || []), ...media.map(x => x.url)].filter(isImageUrl))];
      enriched.push({ ...row, image: all[0] || row.image || '', images: all.slice(0, 8), payload: { details, capturedAt: offer?.detailCapturedAt || null } });
      for (const imageUrl of all) images.push({ url: imageUrl, offer_id: row.offer_id, title: row.title, supplier: row.supplier, position: index + 1 });
    }
    if (!enriched.length) return null;
    const result = await globalThis.ImageGrabServerSync.uploadCandidates(goods.id, enriched, { images });
    step(item, `${silent ? '已同步' : '详情已上传'} ${enriched.length} 条 · 图片 ${result.images_added || 0}`, 'ok');
    item.thumbs = images.slice(0, 12).map(x => x.url);
    renderLogs();
    return result;
  }

  async function enrichDetails(goods, rows, item) {
    const ARCHIVE = 'imagegrabResearchData';
    const urls = rows.map(r => canonical(r.url)).filter(Boolean);
    if (!urls.length) return;
    const data = (await chrome.storage.local.get(ARCHIVE))[ARCHIVE] || { products: [], offers: [], certificates: [] };
    data.products = data.products || []; data.offers = data.offers || []; data.certificates = data.certificates || [];
    const productId = `gq-${goods.id}`;
    let product = data.products.find(p => p.id === productId);
    if (!product) {
      product = { id: productId, title: goods.name, sourceType: 'similar', sourceUrl: '', images: [item.image], createdAt: Date.now(), updatedAt: Date.now() };
      data.products.unshift(product);
    } else {
      product.images = [...new Set([item.image, ...(product.images || [])])];
      product.updatedAt = Date.now();
    }
    for (const [index, row] of rows.entries()) {
      const url = canonical(row.url);
      if (!url) continue;
      let offer = data.offers.find(o => canonical(o.url) === url);
      if (!offer) {
        offer = { id: `gq-${goods.id}-${row.offer_id || index}`, productId, url, sourceType: 'similar', supplierName: row.supplier || '', priceText: row.price || '', salesText: row.sales || '', moqText: row.moq || '', capturedAt: Date.now() };
        data.offers.unshift(offer);
      }
      offer.productId = productId;
      offer.offerId = row.offer_id || offer.offerId || '';
    }
    await chrome.storage.local.set({ [ARCHIVE]: data });
    const task = await startDetailJob(productId, urls, item);
    step(item, `启动候选详情补全 ${urls.length} 件`, 'run');
    let lastDone = 0;
    const job = await waitDetailJob(task.jobId, item, async current => {
      const done = (current.items || []).filter(x => ['complete', 'partial'].includes(x.status)).length;
      if (done > lastDone) {
        lastDone = done;
        try { await uploadDetails(goods, rows, item, true); }
        catch (error) { step(item, `增量同步失败：${error.message}`, 'fail'); }
      }
    });
    if (!job || !['complete', 'finished_with_errors'].includes(job.status)) {
      await uploadDetails(goods, rows, item, false).catch(() => {});
      step(item, `详情补全未完成：${job?.status || '未知'}`, 'fail');
      return;
    }
    await uploadDetails(goods, rows, item, false);
  }

  async function enrichExisting(goods, item) {
    const log = logFor(goods);
    const response = await globalThis.ImageGrabServerSync.apiGet(`/api/goods/${goods.id}/sourcing-candidates/`);
    const rows = (response.data || []).map((row, index) => ({
      position: index + 1,
      offer_id: row.offer_id || '',
      url: String(row.url || '').split('?')[0],
      title: String(row.title || '').slice(0, 120),
      image: hdImage(row.image || (row.images || [])[0] || ''),
      price: row.price || '', sales: row.sales || '', moq: row.moq || '',
      supplier: String(row.supplier || '').slice(0, 40),
    })).filter(row => row.url);
    if (!rows.length) throw Error('服务器没有可补全的候选');
    try {
      const blob = await globalThis.ImageGrabServerSync.imageBlob(goods.id);
      const data = await toDataUrl(blob);
      item.image = data.dataUrl;
      log.image = data.dataUrl;
    } catch (error) {
      step(log, `主图读取失败：${error.message}`, 'run');
    }
    step(log, `读取服务器候选 ${rows.length} 条`, 'ok');
    await enrichDetails(goods, rows, log);
    return { rows: rows.length, created: 0, images: 0, mode: 'detail' };
  }

  async function searchOne(goods) {
    const item = logFor(goods);
    const url = goodsImage(goods);
    if (!url) { step(item, '缺少主图，已跳过', 'fail'); const error = Error('该商品没有主图，已跳过'); error.skipped = true; throw error; }
    item.image = url;
    step(item, '读取主图', 'run');
    await sleep(800 + Math.random() * 1500);
    let data;
    try {
      const blob = await globalThis.ImageGrabServerSync.imageBlob(goods.id);
      data = await toDataUrl(blob);
    } catch (serverError) {
      step(item, '服务端主图不可用，尝试原图', 'run');
      try {
        data = await toDataUrl(url);
      } catch (decodeError) {
        const error = Error(`主图无法解码：${decodeError.message}`);
        error.skipped = true;
        throw error;
      }
    }
    item.image = data.dataUrl;
    step(item, `参考图 ${data.width}×${data.height}`, 'ok');
    renderLogs();

    const runId = `gq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    // 上一轮异常退出可能把“截图自动寻源任务”锁住，先解锁再开始
    try {
      await send('SOURCING_AUTO_BEGIN', { runId });
    } catch (error) {
      if (!/已有截图自动寻源任务正在运行|正在运行/.test(error.message)) throw error;
      try { await send('SOURCING_AUTO_STOP'); } catch { }
      await sleep(600);
      await send('SOURCING_AUTO_BEGIN', { runId });
    }
    step(item, '提交 1688 图搜', 'run');
    let search = null;
    let keepTab = false;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        search = await send('SOURCING_IMAGE_SEARCH', { image: data.dataUrl, background: true, runId });
        if (search?.submitted) break;
        if (search?.tabId && attempt < 2) {
          try { await chrome.tabs.remove(search.tabId); } catch { }
        }
        step(item, `图搜入口未就绪，重试 ${attempt + 1}/3…`, 'run');
        await sleep(3000);
      }
      if (!search?.submitted) {
        keepTab = true;
        const message = search?.message || '1688 未接受参考图';
        const error = Error(message);
        error.needsManual = true;
        throw error;
      }
      step(item, '读取图搜结果', 'run');
      await send('SOURCING_AUTO_CAPTURE', { tabId: search.tabId, channel: 'image', runId, searchToken: search.searchToken, timeoutMs: 45000 });
      const { run } = await send('SOURCING_AUTO_GET', { runId });
      const rows = (run?.candidates || []).slice(0, 30).map((c, i) => ({
        position: i + 1,
        offer_id: (String(c.url || '').match(/\/offer\/(\d+)\.html/) || [])[1] || '',
        url: String(c.url || '').split('?')[0],
        title: String(c.title || '').slice(0, 120),
        image: hdImage(c.image || (c.images || [])[0] || ''),
        price: c.priceText || '', sales: c.salesText || '', moq: c.moqText || '',
        supplier: String(c.supplierName || '').slice(0, 40),
      })).filter(r => r.url);
      step(item, `读取候选 ${rows.length} 条`, rows.length ? 'ok' : 'fail');
      if (!rows.length) throw Error('图搜没有返回候选');
      const result = await globalThis.ImageGrabServerSync.uploadCandidates(goods.id, rows, { images: rows.filter(r => r.image) });
      step(item, `已上传 ${result.created ?? rows.length} 条 · 图片 ${result.images_added ?? 0} 张`, 'ok');
      item.thumbs = rows.filter(r => r.image).slice(0, 12).map(r => r.image);
      renderLogs();
      try {
        await enrichDetails(goods, rows, item);
      } catch (error) {
        step(item, `候选详情补全失败：${error.message}`, 'fail');
      }
      return { rows: rows.length, created: result.created ?? 0, images: result.images_added ?? 0 };
    } finally {
      if (search?.tabId && !keepTab) { try { await chrome.tabs.remove(search.tabId); } catch { } }
      try { await send('SOURCING_AUTO_FINISH', { runId, status: 'complete' }); } catch { }
    }
  }

  async function run(count) {
    if (running) return;
    const sync = globalThis.ImageGrabServerSync;
    const config = await sync.load();
    if (!config.username) throw Error('请先在上方「服务器同步」里连接商品服务');
    running = true;
    try {
      if (await unlockStaleSourcing()) status('已自动清理上一轮残留的“截图自动寻源”锁');
      let queue = await readQueue();
      const wantedRange = $('gq-range')?.value || 'recent';
      if (queue && queue.range && queue.range !== wantedRange) queue = null;
      if (!queue || !queue.runId || !queue.items?.some(i => i.status === 'pending')) {
        const list = wantedRange === 'recent'
          ? await sync.apiGet('/api/goods/test-goods/?type=top10')
          : await sync.apiGet(`/api/goods/test-goods/?type=recent_days&days=${wantedRange === 'h24' ? 1 : 2}`);
        let existing = new Map();
        try {
          const overview = await sync.apiGet('/api/goods/sourcing-candidates/');
          existing = new Map((overview.data || []).map(x => [Number(x.goods_id), x]));
        } catch { }
        const goods = (list.data || []).slice()
          .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
          .slice(0, wantedRange === 'recent' ? count : 60)
          .map(g => {
            const info = existing.get(Number(g.id));
            const candidateCount = Number(info?.count || 0);
            const detailCount = Number(info?.detail_count || 0);
            const complete = candidateCount > 0 && detailCount >= candidateCount;
            const partial = candidateCount > 0 && detailCount < candidateCount;
            return {
              goodsId: g.id, name: g.name, image: goodsImage(g),
              status: complete ? 'done' : 'pending',
              mode: partial ? 'detail' : 'search',
              preset: complete ? '服务器已有完整详情，跳过' : '',
              note: partial ? `服务器已有候选 ${candidateCount} 条，详情 ${detailCount} 条，补全详情` : '',
            };
          });
        queue = { runId: crypto.randomUUID?.() || `gq-${Date.now()}`, range: wantedRange, items: goods, index: 0 };
        await saveQueue(queue);
        logs = [];
      }
      const runId = queue.runId;
      queue.index = 0;
      // Re-check server detail completeness on every run. Older queue rows may be
      // marked done just because candidates existed; those without details must
      // be reopened in detail-only mode.
      try {
        const overview = await sync.apiGet('/api/goods/sourcing-candidates/');
        const infoMap = new Map((overview.data || []).map(x => [Number(x.goods_id), x]));
        for (const row of queue.items) {
          const info = infoMap.get(Number(row.goodsId));
          const candidateCount = Number(info?.count || 0);
          const detailCount = Number(info?.detail_count || 0);
          if (candidateCount > 0 && detailCount < candidateCount) {
            row.status = 'pending';
            row.mode = 'detail';
            row.preset = '';
            row.note = `服务器已有候选 ${candidateCount} 条，详情 ${detailCount} 条，补全详情`;
          } else if (candidateCount > 0 && detailCount >= candidateCount && row.status !== 'done') {
            row.status = 'done';
            row.mode = 'detail';
            row.preset = '服务器已有完整详情，跳过';
          }
        }
        await saveQueue(queue);
      } catch { }
      for (let i = 0; i < queue.items.length; i++) {
        const item = queue.items[i];
        if (item.status === 'done') continue;
        if (await stopFlag()) {
          setProgress(i, queue.items.length, '已终止：剩余款未采集');
          await sync.postJob({ run_id: runId, kind: 'goods-sourcing', title: '商品库图搜', status: 'stopped', total: queue.items.length, done: i, message: '用户终止采集' });
          await setStop(false);
          return;
        }
        queue.index = i;
        await saveQueue(queue);
        const goods = { goodsId: item.goodsId, id: item.goodsId, name: item.name, image: item.image };
        setProgress(i, queue.items.length, `第 ${i + 1}/${queue.items.length} 款：${item.mode === 'detail' ? '补全详情 · ' : ''}${item.name}`);
        await sync.postJob({ run_id: runId, kind: 'goods-sourcing', title: '商品库图搜', status: 'running', total: queue.items.length, done: i, message: `第 ${i + 1}/${queue.items.length} 款${item.mode === 'detail' ? '补全详情' : ''} ${item.name}` });
        try {
          item.result = item.mode === 'detail' ? await enrichExisting(goods, item) : await searchOne(goods);
          item.image = logFor(goods).image || item.image;
          item.status = 'done';
        } catch (error) {
          const manual = error.needsManual || /未找到平台图片上传入口|手动上传/.test(error.message);
          const verify = manual || /登录|安全验证|验证码|滑动|punish|captcha/i.test(error.message);
          item.status = error.skipped ? 'skipped' : 'failed';
          item.error = error.stack || error.message;
          step(logFor(goods), manual ? '上传入口未找到：已保留标签页，请手动上传' : verify ? '遇到 1688 验证，已暂停' : error.message, 'fail');
          if (verify) {
            await saveQueue(queue);
            await sync.postJob({ run_id: runId, kind: 'goods-sourcing', title: '商品库图搜', status: 'paused', total: queue.items.length, done: i, failed: 1, message: `遇到 1688 验证已暂停：${error.message}` });
            setProgress(i, queue.items.length, manual
              ? '1688 上传入口未找到：已保留该标签页，请手动点相机上传参考图并搜索；完成后点“开始批量图搜”继续'
              : '遇到 1688 登录/安全验证，已暂停。请在浏览器里处理后，再点“开始批量图搜”继续');
            throw Error('遇到 1688 验证，已暂停等待人工处理');
          }
        }
        await saveQueue(queue);
        await sync.postJob({ run_id: runId, kind: 'goods-sourcing', title: '商品库图搜', status: i + 1 === queue.items.length ? 'completed' : 'running', total: queue.items.length, done: i + 1, failed: queue.items.filter(x => x.status !== 'done').length, goods_count: queue.items.reduce((n, x) => n + (x.result?.rows || 0), 0), message: item.status === 'done' ? `第 ${i + 1}/${queue.items.length} 款完成，${item.result.rows} 条候选` : `第 ${i + 1}/${queue.items.length} 款${item.status === 'skipped' ? '跳过' : '失败'}：${item.error}` });
        await sleep(12000 + Math.random() * 18000);   // 款间随机 12–30 秒，避免固定节奏
      }
      await closeSearchTabs();
      const preset = queue.items.filter(x => x.status === 'done' && x.preset).length;
      const collected = queue.items.filter(x => x.status === 'done' && !x.preset).length;
      const failed = queue.items.filter(x => x.status === 'failed').length;
      const skipped = queue.items.filter(x => x.status === 'skipped').length;
      setProgress(queue.items.length, queue.items.length, `全部完成：采集 ${collected} 款，跳过 ${preset} 款（服务器已有候选），无主图 ${skipped} 款，失败 ${failed} 款，共 ${queue.items.length} 款`);
    } catch (error) {
      status(`失败：${error.message}`);
      throw error;
    } finally { running = false; }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const start = $('gq-start');
    if (!start) return;
    document.querySelectorAll('[data-gq-tab]').forEach(button => {
      button.addEventListener('click', () => {
        document.querySelectorAll('[data-gq-tab]').forEach(x => x.classList.toggle('active', x === button));
        const log = button.dataset.gqTab === 'log';
        $('gq-log').hidden = !log;
        document.querySelector('.goods-queue-panel').hidden = log;
      });
    });
    unlockStaleSourcing();
    $('gq-stop').addEventListener('click', async () => { await setStop(true); status('正在终止…当前这款完成后停止'); });
    $('gq-open-log')?.addEventListener('click', showLogTab);
    $('gq-clear-detail')?.addEventListener('click', async () => {
      if (!confirm('清除当前详情补全任务？已采集的候选和详情不会删除，队列会重新开始补全。')) return;
      await setStop(true);
      try { await chrome.runtime.sendMessage({ type: 'DETAIL_JOB_STOP' }); } catch { }
      await chrome.storage.local.remove('imagegrabDetailJob');
      await chrome.alarms.clear('imagegrab-detail-queue');
      await new Promise(resolve => setTimeout(resolve, 800));
      await chrome.storage.local.remove('imagegrabDetailJob');
      status('已清除详情任务并停止队列；点“开始批量图搜”可重新开始');
      const overview = $('gq-overview'); if (overview) overview.hidden = false;
    });
    start.addEventListener('click', async () => {
      const countInput = $('gq-count');
      const count = Math.max(1, Math.min(20, Number(countInput?.value) || 10));
      status('正在准备…');
      await setStop(false);
      $('gq-stop').hidden = false;
      showLogTab();
      const overview = $('gq-overview'); if (overview) overview.hidden = false;
      try { await run(count); } catch (error) { running = false; status(`失败：${error.message}`); }
      finally { $('gq-stop').hidden = true; }
    });
  });
  globalThis.ImageGrabGoodsQueue = { run, logs: () => logs };
})();

/* 候选排序面板：对已入库候选做本地相似度排序，独立查看。 */
(() => {
  const $ = id => document.getElementById(id);
  const tokens = text => {
    const s = String(text || '').toLowerCase();
    const out = new Set(s.match(/[a-z]+\d*|\d+(?:\.\d+)?(?:ml|l|g|kg|mm|cm|w|v)?/g) || []);
    for (const run of s.match(/[\u4e00-\u9fff]+/g) || []) for (let i = 0; i < run.length - 1; i++) out.add(run.slice(i, i + 2));
    return out;
  };
  function score(name, row) {
    const a = tokens(name), b = tokens(row.title);
    let hit = 0;
    for (const t of a) if (b.has(t)) hit += 1;
    const units = s => new Set((String(s).match(/\d+(?:\.\d+)?(?:ml|l|g|kg|mm|cm|w|v)/gi) || []).map(x => x.toLowerCase()));
    const ua = units(name), ub = units(row.title);
    let unitBonus = 0;
    for (const u of ua) if (ub.has(u)) unitBonus += 8;
    const posBonus = Math.max(0, 12 - Number(row.position || 0));
    return Math.round((hit / Math.max(6, a.size)) * 80 + unitBonus + posBonus);
  }
  async function loadGoods() {
    const sync = globalThis.ImageGrabServerSync;
    try {
      const data = await sync.apiGet('/api/goods/sourcing-candidates/');
      const select = $('rank-goods');
      select.innerHTML = (data.data || []).map(g => `<option value="${g.goods_id}">${g.goods_name}（${g.count}）</option>`).join('');
      if (select.value) await loadRank();
    } catch (error) { $('rank-status').textContent = `读取失败：${error.message}`; }
  }
  async function loadRank() {
    const sync = globalThis.ImageGrabServerSync;
    const goodsId = $('rank-goods').value;
    if (!goodsId) return;
    $('rank-status').textContent = '排序中…';
    try {
      const data = await sync.apiGet(`/api/goods/${goodsId}/sourcing-candidates/`);
      const name = data.goods?.name || '';
      const rows = (data.data || []).map(r => ({ ...r, score: score(name, r) })).sort((a, b) => b.score - a.score);
      $('rank-list').innerHTML = rows.map((r, i) => `
        <div class="gq-item">
          ${r.image ? `<img src="${r.image}" alt="">` : '<div style="width:64px;height:64px;border:1px dashed #cbd5e1;border-radius:8px"></div>'}
          <div>
            <p class="gq-name">${i + 1}. ${r.title || r.url}</p>
            <div class="gq-steps"><span class="gq-step ${r.score >= 60 ? 'ok' : r.score >= 30 ? 'run' : ''}">相似度 ${r.score}</span><span class="gq-step">${r.price || '价格待补'}</span><span class="gq-step">${r.sales || ''}</span><span class="gq-step">${r.supplier || ''}</span></div>
            <p><a class="table-link" href="${r.url}" target="_blank" rel="noopener">去采购 ↗</a></p>
          </div>
        </div>`).join('');
      $('rank-status').textContent = `共 ${rows.length} 条，已按相似度排序`;
    } catch (error) { $('rank-status').textContent = `排序失败：${error.message}`; }
  }
  document.addEventListener('DOMContentLoaded', () => {
    if (!$('rank-load')) return;
    document.querySelectorAll('[data-gq-tab]').forEach(button => {
      if (button.dataset.gqTab === 'rank') button.addEventListener('click', () => { loadGoods(); });
    });
    $('rank-load').addEventListener('click', loadRank);
    $('rank-goods').addEventListener('change', loadRank);
  });
})();
