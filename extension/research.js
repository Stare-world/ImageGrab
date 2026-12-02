(() => {
  'use strict';
  const STORAGE_KEY = 'imagegrabResearchData';
  const CAPTURE_KEY = 'imagegrabResearchCapture';
  const JOB_KEY = 'imagegrabDetailJob';
  const SCOPE_KEY = 'imagegrabResearchScope';
  const RANKING_KEY = 'imagegrabResearchAutoJob';
  let detailJob = null;
  let rankingJob = null;
  let importing = false;
  const hashView = location.hash.slice(1);
  const state = { products: [], offers: [], certificates: [], view: hashView === 'image-sourcing' ? 'sourcing' : ['offers', 'certificates', 'sourcing'].includes(hashView) ? hashView : 'products', sourcingMode: hashView === 'image-sourcing' ? 'image' : 'manual', filter: 'all', filterRanking: 'all', filterCategory: 'all', selectedId: '', query: '' };
  const offerData = globalThis.ImageGrabOfferData;
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const safeUrl = value => { try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; } catch { return ''; } };
  const productUrl = value => { const url = safeUrl(value); const match = url.match(/(?:detail|offer)\.1688\.com\/offer\/(\d+)\.html/); return match ? `https://detail.1688.com/offer/${match[1]}.html` : url; };
  const id = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  const date = value => value ? new Date(value).toLocaleDateString('zh-CN') : '—';
  const toast = message => { const el = $('#toast'); el.textContent = message; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2400); };
  const rankingScope = globalThis.ImageGrabRankingScope;
  const scopeState = { ...(rankingScope?.defaults || {}) };
  function renderScope() {
    if (!rankingScope || !$('#scope-ranking')) return;
    $('#scope-ranking').innerHTML = rankingScope.RANKINGS.map(item => `<button type="button" class="scope-option ${scopeState.rankingKey === item.key ? 'active' : ''}" data-ranking-key="${item.key}">${item.label}</button>`).join('');
    $('#scope-category').innerHTML = rankingScope.CATEGORIES.map(item => `<option value="${item.key}">${item.label}</option>`).join('');
    $('#scope-category').value = scopeState.categoryKey;
    $('#scope-status').textContent = `${scopeState.rankingLabel || '人气热销'} · ${scopeState.categoryName || '居家日用品'} · 中国`;
  }
  function renderRankingFilters() {
    if (!rankingScope) return;
    const ranking = $('#filter-ranking'), category = $('#filter-category');
    if (ranking.options.length === 1) ranking.insertAdjacentHTML('beforeend', rankingScope.RANKINGS.map(item => `<option value="${esc(item.key)}">${esc(item.label)}</option>`).join(''));
    if (category.options.length === 1) category.insertAdjacentHTML('beforeend', rankingScope.CATEGORIES.map(item => `<option value="${esc(item.key)}">${esc(item.label)}</option>`).join(''));
    ranking.value = state.filterRanking; category.value = state.filterCategory;
  }
  function updateScope(patch) {
    Object.assign(scopeState, rankingScope.normalize({ ...scopeState, ...patch }));
    chrome.storage.local.set({ [SCOPE_KEY]: scopeState });
    renderScope();
  }
  async function startScopedRanking() {
    const status = $('#scope-status');
    const button = $('#scope-start');
    button.disabled = true; button.classList.add('scope-starting');
    try {
      if (!rankingScope) throw Error('榜单范围模块尚未加载，请刷新研究台');
      const scope = rankingScope.normalize(scopeState);
      if (!scope.cateId) throw Error('当前大类没有可用的1688类目 ID');
      await chrome.storage.local.set({ [SCOPE_KEY]: scope });
      const result = await chrome.runtime.sendMessage({ type: 'OPEN_RANKING_SCOPE', scope });
      if (!result?.ok) throw Error(result?.error || '榜单采集未启动');
      status.className = 'scope-status'; status.textContent = `已打开：${scope.rankingLabel} · ${scope.categoryName} · 中国；采集在榜单页后台进行。`;
    } catch (error) { status.className = 'scope-status error'; status.textContent = error.message; }
    finally { button.disabled = false; button.classList.remove('scope-starting'); }
  }
  function renderRankingJob() {
    const box = $('#ranking-job'), text = $('#ranking-job-text'), meta = $('#ranking-job-meta'), stop = $('#ranking-job-stop');
    if (!box) return;
    const job = rankingJob;
    const started = Boolean(job && (job.running || job.finishedAt));
    box.hidden = !started;
    if (!started) return;
    const count = Array.isArray(job.products) ? job.products.length : 0;
    const pages = job.pageCount || 0;
    const last = job.updatedAt || job.startedAt || 0;
    const silentFor = last ? Date.now() - last : 0;
    const stale = Boolean(job.running) && silentFor > 150000;
    box.classList.toggle('running', Boolean(job.running) && !stale);
    box.classList.toggle('stale', stale);
    text.textContent = job.running
      ? stale ? `榜单采集已 ${Math.round(silentFor / 60000)} 分钟没有进展，等待自动收尾或手动停止` : `榜单采集进行中 · ${pages} 页 / ${count} 条`
      : job.finishReason || '榜单采集已结束';
    const scope = job.scope ? `${job.scope.rankingLabel || ''} · ${job.scope.categoryName || ''} · 中国` : '范围未记录';
    meta.textContent = `${scope} · ${pages} 页 / ${count} 条${last ? ` · 最后活动 ${new Date(last).toLocaleTimeString('zh-CN')}` : ''}`;
    stop.hidden = !job.running;
    stop.textContent = stale ? '强制停止' : '停止榜单采集';
  }
  async function guardedImportCapture() {
    if (importing) return;
    importing = true;
    try { await importCapture(); } catch (error) { toast(`导入采集结果失败：${error.message}`); } finally { importing = false; }
  }
  async function stopRankingJob() {
    const button = $('#ranking-job-stop');
    if (!button) return;
    button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'RANKING_JOB_STOP' });
      if (!result?.ok) throw Error(result?.error || '后台未返回停止结果');
      rankingJob = (await chrome.storage.local.get(RANKING_KEY))[RANKING_KEY];
      renderRankingJob();
      toast(result.collected ? `已停止榜单采集，${result.collected} 条已采结果正在并入商品池` : '已停止榜单采集');
    } catch (error) { toast(`停止失败：${error.message}`); }
    finally { button.disabled = false; }
  }
  const save = async () => {
    const job = (await chrome.storage.local.get(JOB_KEY))[JOB_KEY];
    if (job?.status === 'running') throw Error('详情补全期间请先停止任务再编辑档案');
    return chrome.storage.local.set({ [STORAGE_KEY]: { products: state.products, offers: state.offers, certificates: state.certificates, selectedId: state.selectedId } });
  };

  function renderDetailJob() {
    const job = detailJob, items = job?.items || [], running = job?.status === 'running';
    const finished = items.filter(i => ['complete','skipped','unavailable'].includes(i.status)).length;
    const errors = items.filter(i => ['failed','partial','blocked'].includes(i.status)).length;
    const current = items.find(i => i.status === 'running');
    $('#detail-job-start').disabled = running || !state.offers.length;
    $('#detail-job-scope').disabled = running;
    $('#detail-job-stop').hidden = !running;
    $('#detail-job-resume').hidden = !job || running || !items.some(i => !['complete','skipped','unavailable'].includes(i.status));
    $('#detail-job-status').textContent = job ? `${running ? '采集中' : job.status === 'paused' ? '已暂停' : '本轮结束'}：完成 ${items.filter(i=>i.status==='complete').length}，跳过 ${items.filter(i=>i.status==='skipped').length}，下架/失效 ${items.filter(i=>i.status==='unavailable').length}，待处理 ${items.filter(i=>['pending','running'].includes(i.status)).length}，异常/部分 ${errors}，共 ${items.length} 条${current ? `；当前：${current.title}` : ''}${job.reason ? `；${job.reason}` : ''}` : '尚未开始；已有完整选项采集记录的货源会自动跳过。';
    const progress = $('#detail-job-progress'); progress.hidden = !items.length; progress.max = items.length || 1; progress.value = finished + errors;
    $('#detail-job-records').hidden = !items.length;
    const names = {pending:'待采集',running:'正在采集',complete:'完成',skipped:'已有完整详情，跳过',unavailable:'商品已下架/失效，跳过',partial:'部分完成',blocked:'等待处理验证',failed:'失败'};
    $('#detail-job-items').innerHTML = items.map(i => `<li><span>${esc(names[i.status] || i.status)} · ${esc(i.title)}</span>${i.skuCount !== undefined ? `<small>${i.skuCount} 行规格 · ${i.imageCount} 个图片链接</small>` : ''}${i.error ? `<small>${esc(i.error)}</small>` : ''}${safeUrl(i.url) ? `<a class="table-link" href="${esc(i.url)}" target="_blank" rel="noopener">查看商品 ↗</a>` : ''}</li>`).join('');
  }
  async function jobCommand(type) {
    if (document.querySelector('dialog[open]')) { toast('请先保存或关闭正在编辑的档案'); return; }
    let productIds;
    if (type === 'DETAIL_JOB_START') {
      const scope = $('#detail-job-scope').value;
      const visibleProducts = filteredProducts();
      productIds = scope === 'all' ? state.products.map(p=>p.id) : scope === 'selected' ? visibleProducts.some(p=>p.id===state.selectedId) ? [state.selectedId] : [] : visibleProducts.map(p=>p.id);
      if (!productIds.length) { toast('当前范围没有商品'); return; }
    }
    try {
      const status = await chrome.runtime.sendMessage({type:'DETAIL_JOB_STATUS'});
      if (!status?.ok || !status.supported) throw Error('后台尚未加载详情采集功能。请在 chrome://extensions/ 重新加载 ImageGrab，再刷新研究台。');
      const result = await chrome.runtime.sendMessage({type, ...(productIds ? {productIds} : {})});
      if (!result?.ok) throw Error(result?.error || '后台未返回启动结果，请重新加载 ImageGrab 并刷新研究台。');
      detailJob = (await chrome.storage.local.get(JOB_KEY))[JOB_KEY]; renderDetailJob();
    } catch(error) { toast(error.message); }
  }
  $('#detail-job-start').addEventListener('click',()=>jobCommand('DETAIL_JOB_START'));
  $('#detail-job-stop').addEventListener('click',()=>jobCommand('DETAIL_JOB_STOP'));
  $('#detail-job-resume').addEventListener('click',()=>jobCommand('DETAIL_JOB_RESUME'));
  $('#scope-start').addEventListener('click', startScopedRanking);
  $('#ranking-job-stop').addEventListener('click', stopRankingJob);
  document.addEventListener('click', event => { const button = event.target.closest('[data-ranking-key]'); if (button) updateScope({ rankingKey: button.dataset.rankingKey }); });
  $('#scope-category').addEventListener('change', event => { const item = rankingScope.category(event.target.value); updateScope({ categoryKey: item.key, categoryName: item.label, cateId: item.cateId }); });
  document.addEventListener('submit', event => {
    if (detailJob?.status === 'running') { event.preventDefault(); event.stopImmediatePropagation(); toast('请先停止详情补全再保存档案'); }
  }, true);
  // Lock archive mutations while the background queue writes captures. Browsing/export remains available.
  document.addEventListener('click', event => {
    if (detailJob?.status !== 'running') return;
    if (event.target.closest('#new-product,#empty-create,#import-button,[data-edit-product],[data-add-offer],[data-add-cert],[data-merge-into],[data-delete-product],[data-delete-offer],[data-delete-cert]')) { event.preventDefault(); event.stopImmediatePropagation(); toast('请先停止详情补全再编辑档案'); }
  }, true);

  function capturedSourceType(url, pageTitle) { return /rank|top1000|top-1000|排行榜|榜单|排行/i.test(`${url} ${pageTitle}`) ? 'ranking' : 'similar'; }
  function makeOffer(row, sourceUrl, sourceType) {
    return { id: id(), productId: '', supplierName: row.supplierName || '', supplierUrl: safeUrl(row.supplierUrl), location: '', url: safeUrl(row.url), priceText: row.priceText || '', moqText: row.moqText || '', salesText: row.salesText || '', qualification: '', sourceUrl: safeUrl(sourceUrl), sourceType, visibleText: row.visibleText || '', capturedAt: Date.now() };
  }
  async function importCapture() {
    if ((await chrome.storage.local.get(JOB_KEY))[JOB_KEY]?.status === 'running') return;
    const stored = await chrome.storage.local.get(CAPTURE_KEY);
    const capture = stored[CAPTURE_KEY];
    if (!capture || !Array.isArray(capture.products) || !capture.products.length) return;
    const sourceType = capturedSourceType(capture.sourceUrl || '', capture.pageTitle || '');
    const captureScope = capture.scope ? rankingScope?.normalize(capture.scope) : null;
    let added = 0;
    for (const row of capture.products.slice(0, 1000)) {
      const normalizedUrl = productUrl(row.url) || productUrl(capture.sourceUrl);
      const knownOffer = state.offers.find(x => normalizedUrl && productUrl(x.url) === normalizedUrl);
      let product = state.products.find(x => normalizedUrl && productUrl(x.sourceUrl) === normalizedUrl) || state.products.find(x => x.id === knownOffer?.productId);
      if (!product) {
        product = { id: id(), title: row.title || '待补全商品名', brand: '', category: '', sourceType, rank: row.rank || '', sourceUrl: normalizedUrl, images: Array.isArray(row.images) ? row.images.map(safeUrl).filter(Boolean).slice(0, 16) : [], specs: row.visibleText || '', origin: '', notes: '', scope: captureScope, createdAt: Date.now(), updatedAt: Date.now() };
        state.products.unshift(product); added++;
      } else {
        product.images = [...new Set([...(product.images || []), ...(Array.isArray(row.images) ? row.images.map(safeUrl).filter(Boolean) : [])])].slice(0, 24);
        product.specs ||= row.visibleText || '';
        if (!product.scope && captureScope) product.scope = captureScope;
      }
      if (row.captureKind === 'detail' && (!product.detailSourceUrl || productUrl(product.detailSourceUrl) === normalizedUrl)) {
        product.title = row.title || product.title;
        for (const key of ['brand', 'category', 'origin']) if (!product[key] && row[key]) product[key] = row[key];
        for (const key of ['attributes', 'skus', 'selectedOptions', 'media', 'videoUrls', 'services', 'packaging', 'promotionText', 'certificateEvidence']) if (row[key]) product[key] = row[key];
        if (row.specs) product.specs = row.specs;
        product.images = [...new Set([...(row.images || []).map(safeUrl).filter(Boolean), ...(product.images || [])])];
        product.detailSourceUrl = normalizedUrl;
        product.detailCapturedAt = row.capturedAt || Date.now();
        product.updatedAt = Date.now();
      }
      const offer = makeOffer(row, capture.sourceUrl || '', sourceType);
      offer.productId = product.id; offer.url = normalizedUrl;
      const existing = state.offers.find(x => x.productId === product.id && productUrl(x.url) === offer.url);
      const target = existing || offer;
      target.salesObservations = Array.isArray(target.salesObservations) ? target.salesObservations : [];
      if (existing?.salesText && !target.salesObservations.length) target.salesObservations.push({ text: existing.salesText, metric: existing.sourceType === 'ranking' ? 'ranking-displayed-sales' : 'page-displayed-sales', sourceUrl: existing.sourceUrl || existing.url, capturedAt: existing.capturedAt });
      const observations = row.salesObservations || (row.salesText ? [{ text: row.salesText, metric: sourceType === 'ranking' ? 'ranking-displayed-sales' : 'page-displayed-sales', sourceUrl: capture.sourceUrl, capturedAt: Date.now() }] : []);
      for (const observation of observations) if (!target.salesObservations.some(o => o.text === observation.text && o.metric === observation.metric && o.sourceUrl === observation.sourceUrl)) target.salesObservations.push(observation);
      if (row.captureKind === 'detail') {
        target.details = offerData.fromCapture(row);
        for (const key of ['supplierName', 'supplierUrl', 'priceText', 'moqText', 'priceContext', 'shipFrom', 'supplierMetrics', 'supplierYears', 'supplierCategory', 'supplierRating']) if (row[key]) target[key] = row[key];
        target.detailSourceUrl = normalizedUrl; target.detailCapturedAt = row.capturedAt || Date.now();
        target.salesText = target.salesObservations.map(o => o.text).join(' / ');
      }
      if (offer.url && !existing) state.offers.unshift(offer);
      if (row.captureKind === 'detail') state.selectedId = product.id;
      if (!state.selectedId) state.selectedId = product.id;
    }
    await save();
    await chrome.storage.local.remove(CAPTURE_KEY);
    const progress = capture.pageCount ? `；自动采集 ${capture.pageCount} 页，${capture.finishReason || '已结束'}` : '';
    toast(`已导入 ${added} 条新商品，货源已归档${progress}`);
    if (localStorage.getItem(AUTO_IMPORT_KEY) === '1') importAllImages();
  }

  function filteredProducts() {
    const query = state.query.toLocaleLowerCase();
    const scopeFilterActive = ['all', 'ranking'].includes(state.filter) && (state.filterRanking !== 'all' || state.filterCategory !== 'all');
    return state.products.filter(p => (state.filter === 'all' || p.sourceType === state.filter) && (!scopeFilterActive || (p.sourceType === 'ranking' && (state.filterRanking === 'all' || p.scope?.rankingKey === state.filterRanking) && (state.filterCategory === 'all' || p.scope?.categoryKey === state.filterCategory))) && (!query || [p.title, p.brand, p.category, p.origin, p.scope?.rankingLabel, p.scope?.categoryName, ...state.offers.filter(o => o.productId === p.id).map(o => o.supplierName)].join(' ').toLocaleLowerCase().includes(query)));
  }
  const shippingLabel = offer => offer.shipFrom ? `发货地：${offer.shipFrom}` : '发货地待补';
  const offerDetailsLink = offer => `<a class="table-link offer-spec-link" data-offer-details="${esc(offer.id)}" href="offer.html?id=${encodeURIComponent(offer.id)}">规格与图片</a>`;
  function completeness(product) {
    const missing = ['brand', 'category'].filter(key => !product[key]);
    if (!state.offers.some(offer => offer.productId === product.id && offer.shipFrom)) missing.push('发货地');
    if (!product.specs) missing.push('规格');
    return missing.length ? `待补 ${missing.length} 项` : '基础资料齐全';
  }
  function productRow(product) {
    const offers = state.offers.filter(x => x.productId === product.id);
    const price = offers.find(x => x.priceText)?.priceText || '未记录';
    const source = { ranking: '榜单', similar: '同款寻源', manual: '手动' }[product.sourceType] || '手动';
    const thumb = safeUrl(product.images?.[0]);
    const action = state.selectedId && state.selectedId !== product.id
      ? `<button class="row-more" data-merge-into="${esc(product.id)}" title="将此候选并入当前商品的货源">⇢</button>`
      : `<button class="row-more" data-open="${esc(product.id)}" title="查看档案">›</button>`;
    const scope = product.scope ? `<small>${esc(product.scope.rankingLabel)} · ${esc(product.scope.categoryName)} · 中国</small>` : '<small>历史记录 · 采集范围待补</small>';
    return `<tr class="product-row ${state.selectedId === product.id ? 'selected' : ''}" data-product="${esc(product.id)}"><td><div class="product-cell">${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy">` : '<span class="thumb-placeholder">▧</span>'}<div><strong>${esc(product.title || '未命名商品')}</strong><span>${esc(product.brand || product.category || '品牌/类目待补')}</span></div></div></td><td><span class="source-tag ${esc(product.sourceType)}">${source}</span>${product.rank ? `<small>排名 ${esc(product.rank)}</small>` : ''}${scope}</td><td>${esc(price)}<small>${offers.find(x => x.moqText)?.moqText ? `起订 ${esc(offers.find(x => x.moqText).moqText)}` : '起订量待核'}</small></td><td>${offers.length} 家</td><td><span class="status-text ${completeness(product).startsWith('待') ? 'pending' : 'done'}">${completeness(product)}</span></td><td>${action}</td></tr>`;
  }
  function offerRows() {
    return state.offers.filter(o => !state.query || [o.supplierName, o.priceText, o.shipFrom, o.location, o.visibleText, state.products.find(p => p.id === o.productId)?.title].join(' ').toLocaleLowerCase().includes(state.query.toLocaleLowerCase())).map(o => {
      const p = state.products.find(x => x.id === o.productId);
      const url = safeUrl(o.url);
      const supplierUrl = safeUrl(o.supplierUrl);
      return `<tr><td><strong>${esc(p?.title || '商品已删除')}</strong></td><td>${supplierUrl ? `<a class="table-link" href="${esc(supplierUrl)}" target="_blank" rel="noopener">${esc(o.supplierName || '供应商主页 ↗')}</a>` : esc(o.supplierName || '供应商待识别')}<small>${esc(shippingLabel(o))}</small></td><td>${esc(o.priceText || '未记录')}<small>${esc(o.moqText || '起订量未记录')}</small></td><td>${esc(o.salesText || '未显示')}</td><td>${url ? `<a class="table-link" href="${esc(url)}" target="_blank" rel="noopener">打开货源 ↗</a>` : '链接不可用'} ${offerDetailsLink(o)}</td><td><button class="delete-offer" data-delete-offer="${esc(o.id)}" title="删除货源">×</button></td></tr>`;
    }).join('');
  }
  function renderCertificates() {
    const records = state.certificates.filter(c => !state.query || [c.type, c.number, c.issuer, c.status, state.products.find(p => p.id === c.productId)?.title].join(' ').toLocaleLowerCase().includes(state.query.toLocaleLowerCase()));
    return records.map(c => { const evidence = safeUrl(c.evidenceUrl); return `<tr><td><strong>${esc(state.products.find(p => p.id === c.productId)?.title || '商品已删除')}</strong></td><td>${esc(c.type || '认证类型未填')}<small>${esc(c.number || '无证书编号')}</small></td><td>${esc(c.issuer || '机构待核')}</td><td><span class="cert-status ${esc(c.status)}">${{unverified:'待核验',verified:'已核验',invalid:'未通过'}[c.status] || '待核验'}</span></td><td>${evidence ? `<a class="table-link" href="${esc(evidence)}" target="_blank" rel="noopener">查看证据 ↗</a>` : '未附证据'}</td><td><button class="delete-cert" data-delete-cert="${esc(c.id)}" title="删除记录">×</button></td></tr>`; }).join('');
  }

  function renderDetail() {
    const panel = $('#detail-panel'), product = filteredProducts().find(x => x.id === state.selectedId);
    if (!product || state.view !== 'products') { panel.hidden = true; return; }
    panel.hidden = false;
    const offers = state.offers.filter(x => x.productId === product.id);
    const certificates = state.certificates.filter(x => x.productId === product.id);
    const sourceUrl = safeUrl(product.sourceUrl);
    const scopeLabel = product.scope ? `${product.scope.rankingLabel} · ${product.scope.categoryName} · 中国` : '历史记录 · 采集范围待补';
    panel.innerHTML = `<div class="detail-top"><span class="eyebrow">PRODUCT DOSSIER</span><div class="detail-actions"><button class="icon-button" data-edit-product="${esc(product.id)}" title="编辑商品" aria-label="编辑商品">✎</button><button class="icon-button danger" data-delete-product="${esc(product.id)}" title="删除商品" aria-label="删除商品">×</button></div></div><h2>${esc(product.title)}</h2><p class="detail-subtitle">${esc(product.brand || '品牌待核')} · ${esc(product.category || '类目待补')} · ${esc(offers.find(o => o.shipFrom) ? shippingLabel(offers.find(o => o.shipFrom)) : '发货地待补')}</p><p class="detail-subtitle">采集范围：${esc(scopeLabel)}</p><div class="detail-link-row">${sourceUrl ? `<a class="table-link" href="${esc(sourceUrl)}" target="_blank" rel="noopener">打开来源商品 ↗</a>` : '<span>暂无商品链接</span>'}<button class="text-action" data-search-similar="${esc(product.id)}">在 1688 搜同名货源 ↗</button></div>${imagesBlock(product)}<section class="detail-section"><div class="section-heading"><h3>货源与报价 <span>${offers.length}</span></h3><button class="small-action" data-add-offer="${esc(product.id)}">＋ 添加货源</button></div>${offers.length ? offers.map(o => { const url = safeUrl(o.url); return `<article class="offer-card"><div><strong>${esc(o.supplierName || '供应商待补')}</strong><span>${esc(o.priceText || '价格待询')} · 起订 ${esc(o.moqText || '待询')}</span><small>${esc(o.salesText || '')} · ${esc(shippingLabel(o))}</small></div>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener" title="打开货源">↗</a>` : ''}${offerDetailsLink(o)}</article>`; }).join('') : '<p class="subtle-empty">从搜索结果捕获货源，或手动添加候选供应商。</p>'}</section><section class="detail-section"><div class="section-heading"><h3>参数与资料</h3><button class="small-action" data-edit-product="${esc(product.id)}">编辑</button></div><p class="spec-text">${esc(product.specs || '尚未补充规格参数。')}</p></section><section class="detail-section"><div class="section-heading"><h3>认证核验 <span>${certificates.length}</span></h3><button class="small-action" data-add-cert="${esc(product.id)}">＋ 添加记录</button></div>${certificates.length ? certificates.map(c => `<div class="certificate-line"><span class="cert-status ${esc(c.status)}">${{unverified:'待核验',verified:'已核验',invalid:'未通过'}[c.status] || '待核验'}</span><span>${esc(c.type)} ${esc(c.number)}</span></div>`).join('') : '<p class="subtle-empty">记录证书编号和官方核验结果；商品页自述不自动标记为已核验。</p>'}</section><section class="detail-section notes-section"><span>内部备注</span><p>${esc(product.notes || '—')}</p></section><footer class="detail-footer">创建于 ${date(product.createdAt)} · ${product.images?.length || 0} 个图片链接</footer>`;
  }

  function render() {
    renderDetailJob();
    renderRankingJob();
    const names = {
      products: ['商品池', '从榜单和搜索结果收集候选商品，再补全采购与上架资料。'],
      offers: ['货源比较', '按候选商品横向比较供应商、价格、起订量和页面可见销量。'],
      certificates: ['认证核验', '集中检查待核验的证书记录与证据来源。'],
      sourcing: ['寻源工作区', state.sourcingMode === 'image' ? '从商品截图识别商品信息，并自动整理可比较的货源候选。' : '手动设置条件、分路搜索，再筛选候选货源。']
    };
    const archiveView = ['products', 'offers', 'certificates'].includes(state.view);
    $('#workspace-products').hidden = !archiveView;
    $('#workspace-sourcing').hidden = state.view !== 'sourcing';
    $('#sourcing-manual').hidden = state.sourcingMode !== 'manual';
    $('#workspace-image-sourcing').hidden = state.sourcingMode !== 'image';
    $('#workspace-search').hidden = !archiveView;
    $('#new-product').hidden = state.view !== 'products';
    $('#csv-button').hidden = !archiveView;
    $('#view-title').textContent = names[state.view][0]; $('#view-description').textContent = names[state.view][1];
    document.querySelectorAll('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.view === state.view));
    document.querySelectorAll('[data-sourcing-mode]').forEach(el => {
      const active = el.dataset.sourcingMode === state.sourcingMode;
      el.classList.toggle('active', active);
      el.setAttribute('aria-selected', String(active));
      el.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll('.segment').forEach(el => el.classList.toggle('active', el.dataset.filter === state.filter));
    $('#product-count').textContent = state.products.length; $('#offer-count').textContent = state.offers.length;
    $('#metric-products').textContent = state.products.length; $('#metric-offers').textContent = state.offers.length;
    $('#metric-incomplete').textContent = state.products.filter(p => completeness(p).startsWith('待')).length;
    $('#metric-certificates').textContent = state.certificates.filter(c => c.status === 'unverified').length;
    const isProducts = state.view === 'products';
    const rankingFiltersVisible = isProducts && ['all', 'ranking'].includes(state.filter);
    $('#ranking-filter-controls').hidden = !rankingFiltersVisible;
    if (rankingFiltersVisible) {
      renderRankingFilters();
      const hasScopeFilter = state.filterRanking !== 'all' || state.filterCategory !== 'all';
      const parts = [state.filterRanking !== 'all' ? rankingScope.ranking(state.filterRanking).label : '', state.filterCategory !== 'all' ? rankingScope.category(state.filterCategory).label : '', ...(hasScopeFilter ? ['中国'] : [])].filter(Boolean);
      $('#ranking-filter-summary').textContent = `${parts.join(' · ') || '榜单范围不限'} · ${filteredProducts().length} 件`;
    }
    document.querySelector('.segmented').hidden = !isProducts;
    if (archiveView) {
      const table = document.querySelector('#workspace-products table');
      table.innerHTML = state.view === 'products'
        ? '<thead><tr><th>商品</th><th>来源</th><th>参考价 / 起订</th><th>货源数</th><th>资料状态</th><th></th></tr></thead><tbody id="product-rows"></tbody>'
        : state.view === 'offers'
          ? '<thead><tr><th>商品</th><th>供应商</th><th>价格 / 起订</th><th>页面可见销量</th><th>链接</th><th></th></tr></thead><tbody id="product-rows"></tbody>'
          : '<thead><tr><th>商品</th><th>证书</th><th>机构</th><th>核验状态</th><th>证据</th><th></th></tr></thead><tbody id="product-rows"></tbody>';
      const rows = $('#product-rows');
      if (isProducts) rows.innerHTML = filteredProducts().map(productRow).join('');
      else if (state.view === 'offers') rows.innerHTML = offerRows();
      else rows.innerHTML = renderCertificates();
      const hasRows = rows.children.length > 0;
      $('#empty-state').hidden = hasRows;
      $('#result-count').textContent = `${rows.children.length} 条记录`;
    } else {
      $('#empty-state').hidden = true;
    }
    $('#detail-panel').hidden = true;
    if (isProducts) {
      renderDetail();
      const product = state.products.find(p => p.id === state.selectedId);
      if (product?.detailCapturedAt) {
        const panel = $('#detail-panel');
        const skus = product.skus || [];
        const media = product.media || [];
        const offers = state.offers.filter(o => o.productId === product.id);
        const supplier = offers.find(o => o.detailSourceUrl);
        if (supplier) panel.insertAdjacentHTML('beforeend', `<section class="detail-section"><h3>供应商资料</h3><p class="spec-text">${esc([supplier.supplierName, supplier.supplierYears, supplier.supplierCategory, supplier.supplierRating, ...(supplier.supplierMetrics || []).map(m => `${m.name}：${m.value}`)].filter(Boolean).join('\n'))}</p><h3>包装与页面优惠说明</h3><p class="spec-text">${esc([...(product.packaging || []).map(t => [t.headers.join(' / '), ...t.rows.map(r => r.join(' / '))].join('：')), product.promotionText].filter(Boolean).join('\n'))}</p></section>`);
        panel.insertAdjacentHTML('beforeend', `<section class="detail-section"><h3>详情采集记录</h3><p class="spec-text">${esc(offers.find(o => o.priceContext)?.priceContext || '')} · 发货地：${esc(offers.find(o => o.shipFrom)?.shipFrom || '未显示')}<br>发货地单独记录，产地以商品参数为准。</p><h3>规格报价（${skus.length} 项）</h3><p class="spec-text">${esc(skus.map(s => `${s.group} ${s.value}｜${s.priceText}｜${s.stockText}`).join('\n'))}</p><p class="subtle-empty">规格图片按选项关联；共享颜色图不代表每个尺寸均有独立图片。库存和销量为页面展示值。</p><h3>商品图片</h3>${['main','description','sku-option'].map(role => { const items = media.filter(m => m.role === role); return `<details><summary>${{main:'主图',description:'详情图','sku-option':'规格选项图'}[role]}（${items.length}）</summary><div class="image-strip">${items.map(item => { const url = safeUrl(item.url); return url ? `<a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="商品图片" loading="lazy"></a>` : ''; }).join('')}</div></details>`; }).join('')}<h3>销量来源记录</h3><p class="spec-text">${esc(offers.flatMap(o => o.salesObservations || []).map(o => `${o.metric === 'ranking-displayed-sales' ? '榜单' : '详情/商品页'}：${o.text}`).join('\n'))}</p>${(product.videoUrls || []).map(value => { const url = safeUrl(value); return url ? `<p><a class="table-link" href="${esc(url)}" target="_blank" rel="noopener">打开商品视频 ↗</a></p>` : ''; }).join('')}</section>`);
      }
    }
  }

  function openProduct(product) {
    const form = $('#product-form'); form.reset();
    $('#dialog-title').textContent = product ? '编辑商品档案' : '新建商品';
    for (const [key, value] of Object.entries(product || {})) if (form.elements[key]) form.elements[key].value = Array.isArray(value) ? value.join('\n') : value;
    if (!product) form.elements.sourceType.value = 'manual';
    $('#product-dialog').showModal();
  }
  function openOffer(productId) { const form = $('#offer-form'); form.reset(); form.elements.productId.value = productId; $('#offer-dialog').showModal(); }
  function openCertificate(productId) { const form = $('#certificate-form'); form.reset(); form.elements.productId.value = productId; $('#certificate-dialog').showModal(); }
  function formData(form) { return Object.fromEntries(new FormData(form).entries()); }

  $('#product-form').addEventListener('submit', async event => {
    event.preventDefault(); const data = formData(event.currentTarget), productId = data.productId || id();
    const old = state.products.find(p => p.id === productId);
    const product = { ...old, id: productId, title: data.title.trim(), brand: data.brand.trim(), category: data.category.trim(), sourceType: data.sourceType, rank: data.rank, sourceUrl: safeUrl(data.sourceUrl), images: data.images.split(/\n+/).map(safeUrl).filter(Boolean).slice(0,24), specs: data.specs.trim(), origin: data.origin.trim(), notes: data.notes.trim(), createdAt: old?.createdAt || Date.now(), updatedAt: Date.now() };
    if (old) Object.assign(old, product); else state.products.unshift(product);
    state.selectedId = productId; await save(); event.currentTarget.closest('dialog').close(); render();
  });
  $('#offer-form').addEventListener('submit', async event => {
    event.preventDefault(); const d = formData(event.currentTarget);
    state.offers.unshift({ id: id(), productId: d.productId, supplierName: d.supplierName.trim(), supplierUrl: safeUrl(d.supplierUrl), location: d.location.trim(), shipFrom: d.shipFrom.trim(), url: safeUrl(d.url), priceText: d.priceText.trim(), moqText: d.moqText.trim(), salesText: d.salesText.trim(), qualification: d.qualification.trim(), capturedAt: Date.now() });
    await save(); event.currentTarget.closest('dialog').close(); render(); toast('货源已添加');
  });
  $('#certificate-form').addEventListener('submit', async event => {
    event.preventDefault(); const d = formData(event.currentTarget);
    const evidenceUrl = safeUrl(d.evidenceUrl);
    if (d.status === 'verified' && !evidenceUrl) { toast('标记已核验前，请填写有效的 HTTP(S) 核验来源或证据链接'); return; }
    state.certificates.unshift({ id: id(), productId: d.productId, type: d.type.trim(), number: d.number.trim(), issuer: d.issuer.trim(), status: d.status, evidenceUrl, notes: d.notes.trim(), updatedAt: Date.now() });
    await save(); event.currentTarget.closest('dialog').close(); render(); toast('认证记录已保存');
  });

  document.addEventListener('click', async event => {
    const sourcingMode = event.target.closest('[data-sourcing-mode]'); if (sourcingMode) { state.view = 'sourcing'; state.sourcingMode = sourcingMode.dataset.sourcingMode; history.replaceState(null, '', state.sourcingMode === 'image' ? '#image-sourcing' : '#sourcing'); render(); return; }
    const nav = event.target.closest('[data-view]'); if (nav) { event.preventDefault(); state.view = nav.dataset.view; history.replaceState(null, '', `#${state.view === 'sourcing' && state.sourcingMode === 'image' ? 'image-sourcing' : state.view}`); render(); return; }
    const filter = event.target.closest('[data-filter]'); if (filter) { state.filter = filter.dataset.filter; render(); return; }
    const close = event.target.closest('[data-close]'); if (close) { close.closest('dialog').close(); return; }
    const row = event.target.closest('[data-product]'); if (row && !event.target.closest('button')) { state.selectedId = row.dataset.product; render(); return; }
    const action = event.target.closest('button'); if (!action) return;
    if (action.id === 'new-product' || action.id === 'empty-create') { openProduct(); return; }
    if (action.id === 'export-recent') { exportRecentZip(10); return; }
    if (action.id === 'import-images') { importAllImages(); return; }
    if (action.dataset.importProduct) { importOneProduct(action.dataset.importProduct); return; }
    if (action.dataset.copyPath) { navigator.clipboard.writeText(action.dataset.copyPath).then(() => toast('物理路径已复制')).catch(() => toast('复制失败')); return; }
    if (action.dataset.open) { state.selectedId = action.dataset.open; render(); return; }
    if (action.dataset.editProduct) { openProduct(state.products.find(p => p.id === action.dataset.editProduct)); return; }
    if (action.dataset.addOffer) { openOffer(action.dataset.addOffer); return; }
    if (action.dataset.addCert) { openCertificate(action.dataset.addCert); return; }
    if (action.dataset.searchSimilar) {
      const p = state.products.find(x => x.id === action.dataset.searchSimilar);
      if (!p) return;
      action.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({ type: 'OPEN_SIMILAR_SEARCH', keyword: p.title });
        if (!result?.ok) throw Error(result?.error || '同名货源搜索未启动');
        toast(`已打开1688搜索：${result.keyword}`);
      } catch (error) { toast(`搜索未完成：${error.message}`); }
      finally { action.disabled = false; }
      return;
    }
    if (action.dataset.mergeInto) {
      const sourceId = action.dataset.mergeInto;
      const source = state.products.find(p => p.id === sourceId);
      const target = state.products.find(p => p.id === state.selectedId);
      if (!source || !target || !window.confirm(`将“${source.title}”作为“${target.title}”的候选货源？请先确认是同款或可比款。`)) return;
      for (const offer of state.offers) if (offer.productId === sourceId) offer.productId = target.id;
      for (const cert of state.certificates) if (cert.productId === sourceId) cert.productId = target.id;
      target.images = [...new Set([...(target.images || []), ...(source.images || [])])].slice(0, 24);
      target.specs ||= source.specs; target.brand ||= source.brand; target.category ||= source.category;
      state.products = state.products.filter(p => p.id !== sourceId);
      await save(); render(); toast('候选货源已并入当前商品'); return;
    }
    if (action.dataset.deleteProduct) { const target = action.dataset.deleteProduct; state.products = state.products.filter(x => x.id !== target); state.offers = state.offers.filter(x => x.productId !== target); state.certificates = state.certificates.filter(x => x.productId !== target); state.selectedId = state.products[0]?.id || ''; await save(); render(); return; }
    if (action.dataset.deleteOffer) { state.offers = state.offers.filter(x => x.id !== action.dataset.deleteOffer); await save(); render(); return; }
    if (action.dataset.deleteCert) { state.certificates = state.certificates.filter(x => x.id !== action.dataset.deleteCert); await save(); render(); return; }
  });
  $('#search').addEventListener('input', event => { state.query = event.target.value; render(); });
  $('#filter-ranking').addEventListener('change', event => { state.filterRanking = event.target.value; render(); });
  $('#filter-category').addEventListener('change', event => { state.filterCategory = event.target.value; render(); });
  $('#export-button').addEventListener('click', () => download('imagegrab-research-backup.json', JSON.stringify({ schemaVersion: 2, exportedAt: new Date().toISOString(), products: state.products, offers: state.offers, certificates: state.certificates }, null, 2), 'application/json'));
  $('#csv-button').addEventListener('click', () => {
    const headers = ['商品名','品牌','类目','来源','排名','榜单类别','商品大类','采集地区','榜单参数','1688类目ID','商品链接','图片链接','规格参数','产地','供应商','供应商主页','货源链接','价格','起订量','页面销量','供应商地区','认证类型','证书编号','核验状态','核验来源','发货地','价格说明','商品参数JSON','规格报价JSON','图片角色JSON','销量来源JSON','视频链接'];
    const rows = state.products.flatMap(p => { const offers = state.offers.filter(o => o.productId === p.id); const certs = state.certificates.filter(c => c.productId === p.id); const scope = p.scope || {}; return (offers.length ? offers : [{}]).flatMap(o => (certs.length ? certs : [{}]).map(c => [p.title,p.brand,p.category,p.sourceType,p.rank,scope.rankingLabel || '',scope.categoryName || '',scope.countryName || '',scope.rankingName || '',scope.cateId || '',p.sourceUrl,(p.images||[]).join(' '),p.specs,p.origin,o.supplierName,o.supplierUrl,o.url,o.priceText,o.moqText,o.salesText,o.location,c.type,c.number,c.status,c.evidenceUrl,o.shipFrom,o.priceContext,JSON.stringify(o.details?.attributes||[]),JSON.stringify(o.details?.skus||[]),JSON.stringify(o.details?.media||[]),JSON.stringify(o.salesObservations||[]),(p.videoUrls||[]).join(' ')])); });
    const csv = [headers, ...rows].map(row => row.map(v => { const value = String(v ?? '').replace(/^[\u0000-\u0020]*(?=[=+@-])/, "'"); return `"${value.replace(/"/g,'""')}"`; }).join(',')).join('\r\n'); download('imagegrab-research-export.csv', '\ufeff' + csv, 'text/csv;charset=utf-8');
  });
  function download(filename, content, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }

  /* ==== 最近 N 个商品打包成 ZIP（一次下载一个文件夹）==== */

  /* ==== 极简 ZIP 写入器（STORE，不压缩；图片本身已压缩）==== */
  const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function dosDateTime(d) {
    const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((Math.floor(d.getSeconds() / 2)) & 31);
    const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
    return { time, date };
  }
  function makeZip(files) {
    const encoder = new TextEncoder(); const parts = []; const central = []; let offset = 0;
    const stamp = dosDateTime(new Date());
    for (const file of files) {
      const nameBytes = encoder.encode(file.name); const data = file.data; const crc = crc32(data);
      const local = new Uint8Array(30 + nameBytes.length); const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
      lv.setUint16(10, stamp.time, true); lv.setUint16(12, stamp.date, true); lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true); lv.setUint16(28, 0, true); local.set(nameBytes, 30);
      parts.push(local, data);
      const cen = new Uint8Array(46 + nameBytes.length); const cv = new DataView(cen.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true); cv.setUint16(12, stamp.time, true); cv.setUint16(14, stamp.date, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true); cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true); cv.setUint16(36, 0, true); cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
      cen.set(nameBytes, 46); central.push(cen);
      offset += local.length + data.length;
    }
    const cdStart = offset; let cdSize = 0; for (const c of central) cdSize += c.length;
    const eocd = new Uint8Array(22); const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, cdStart, true); ev.setUint16(20, 0, true);
    return new Blob([...parts, ...central, eocd], { type: 'application/zip' });
  }

  const stampText = () => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };
  async function fetchWithTimeout(url, ms) {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), ms);
    try { return await fetch(url, { credentials: 'omit', signal: controller.signal }); }
    finally { clearTimeout(timer); }
  }

  let exportingZip = false;
  async function exportRecentZip(count = 10, perProduct = 8) {
    if (exportingZip) return;
    const targets = state.products.filter(p => (p.images || []).length)
      .sort((a, b) => ((b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)))
      .slice(0, count);
    if (!targets.length) { toast('还没有采集到图片'); return; }
    exportingZip = true;
    const bar = $('#image-import-status'); bar.hidden = false;
    const files = []; const manifest = ['序号\t商品名\t来源链接\t图片数'];
    let fetched = 0, failed = 0, index = 0;
    for (const product of targets) {
      index++;
      const dir = `${String(index).padStart(2, '0')}_${safeName(product.title)}`;
      const urls = (product.images || []).map(safeUrl).filter(Boolean).slice(0, perProduct);
      manifest.push(`${index}\t${product.title}\t${product.sourceUrl || ''}\t${urls.length}`);
      for (let i = 0; i < urls.length; i++) {
        bar.innerHTML = `正在打包 <b>${index}/${targets.length}</b> 个商品 · 第 ${i + 1}/${urls.length} 张 · 成功 ${fetched} · 失败 ${failed}`;
        try {
          const response = await fetchWithTimeout(urls[i], 15000);
          if (!response.ok) throw new Error(String(response.status));
          const buffer = new Uint8Array(await response.arrayBuffer());
          if (!buffer.length) throw new Error('empty');
          files.push({ name: `ImageGrab-最近${count}个/${dir}/${String(i + 1).padStart(2, '0')}.${extOf(urls[i])}`, data: buffer });
          fetched++;
        } catch (error) { failed++; }
      }
    }
    const manifestBytes = new TextEncoder().encode('\ufeff' + manifest.join('\r\n'));
    files.unshift({ name: `ImageGrab-最近${count}个/清单.txt`, data: manifestBytes });
    const blob = makeZip(files);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `ImageGrab-最近${count}个-${stampText()}.zip`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 8000);
    exportingZip = false;
    bar.innerHTML = `<b>打包完成</b>：${targets.length} 个商品 · ${fetched} 张图片 + 清单` +
      (failed ? ` · ${failed} 张失败（跨域或登录墙）` : '') +
      ` 　大小 ${(blob.size / 1024 / 1024).toFixed(1)} MB`;
    toast(`已打包 ${fetched} 张图片`);
  }

  /* ==== 图片导入本地：保存到 <下载目录>/ImageGrab/... 并回读物理路径 ==== */
  const IMAGE_ROOT = 'ImageGrab';
  const AUTO_IMPORT_KEY = 'igAutoImportImages';
  const safeName = s => String(s || '').replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/^\.+/, '').trim().slice(0, 48) || '未命名';
  const extOf = url => { const m = String(url).split('?')[0].match(/\.(jpe?g|png|webp|gif|bmp)$/i); return m ? m[1].toLowerCase() : 'jpg'; };
  const imageFolder = product => `${IMAGE_ROOT}/${safeName(product.category || '未分类')}/${safeName(product.title)}-${String(product.id).slice(-6)}`;

  function downloadToFolder(url, filename) {
    return new Promise(resolve => {
      try {
        chrome.downloads.download({ url, filename, saveAs: false, conflictAction: 'uniquify' }, downloadId => {
          if (chrome.runtime.lastError || !downloadId) return resolve(null);
          const tick = () => chrome.downloads.search({ id: downloadId }, items => {
            const item = items && items[0];
            if (!item) return resolve(null);
            if (item.state === 'complete') return resolve({ path: item.filename || '', id: downloadId });
            if (item.state === 'interrupted') return resolve(null);
            setTimeout(tick, 500);
          });
          setTimeout(tick, 300);
        });
      } catch (error) { resolve(null); }
    });
  }

  async function importProductImages(product, onProgress) {
    const urls = (product.images || []).map(safeUrl).filter(Boolean).slice(0, 24);
    if (!urls.length) return { total: 0, saved: 0, folder: '' };
    const folder = imageFolder(product);
    product.imageFiles = product.imageFiles || {};
    let saved = 0;
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      if (product.imageFiles[url] && product.imageFiles[url].path) { saved++; if (onProgress) onProgress(i + 1, urls.length); continue; }
      const result = await downloadToFolder(url, `${folder}/${String(i + 1).padStart(2, '0')}.${extOf(url)}`);
      if (result && result.path) { product.imageFiles[url] = result; saved++; }
      if (onProgress) onProgress(i + 1, urls.length);
    }
    product.updatedAt = Date.now();
    await save();
    return { total: urls.length, saved, folder };
  }

  let importingImages = false;
  async function importAllImages() {
    if (importingImages) return;
    const targets = state.products.filter(p => (p.images || []).length);
    if (!targets.length) { toast('还没有采集到图片'); return; }
    importingImages = true;
    const bar = $('#image-import-status');
    bar.hidden = false;
    let doneCount = 0, savedCount = 0;
    for (const product of targets) {
      const result = await importProductImages(product, (i, total) => {
        bar.innerHTML = `正在导入 <b>${doneCount + 1}/${targets.length}</b> 个商品 · 本商品 ${i}/${total} 张 · 已保存 ${savedCount} 张`;
      });
      savedCount += result.saved; doneCount++;
      bar.innerHTML = `正在导入 <b>${doneCount}/${targets.length}</b> 个商品 · 已保存 ${savedCount} 张`;
    }
    importingImages = false;
    render();
    const anyPath = state.products.flatMap(p => Object.values(p.imageFiles || {})).map(r => r.path).filter(Boolean)[0] || '';
    const segs = anyPath.split('/');
    const rootAbs = segs.length > 2 ? segs.slice(0, -2).join('/') : '';
    bar.innerHTML = `<b>导入完成</b>：${targets.length} 个商品 · ${savedCount} 张图片` +
      (rootAbs ? ` 　保存位置 <code title="${esc(rootAbs)}">${esc(rootAbs)}</code><button class="small-action" data-copy-path="${esc(rootAbs)}">复制路径</button>` : '');
  }

  async function importOneProduct(productId) {
    const product = state.products.find(p => p.id === productId);
    if (!product) return;
    const bar = $('#image-import-status');
    bar.hidden = false;
    bar.innerHTML = `正在导入「${esc(product.title)}」…`;
    const result = await importProductImages(product, (i, total) => { bar.innerHTML = `正在导入「${esc(product.title)}」${i}/${total}`; });
    render();
    bar.innerHTML = `<b>已导入 ${result.saved}/${result.total} 张</b>` + (result.folder ? ` 　相对位置 <code>${esc(result.folder)}</code>` : '');
  }

  function imagesBlock(product) {
    const urls = (product.images || []).map(safeUrl).filter(Boolean);
    if (!urls.length) return '';
    const files = product.imageFiles || {};
    const rows = urls.slice(0, 24).map((url, i) => {
      const record = files[url];
      const path = record && record.path ? record.path : '';
      return `<div class="local-image-row"><span class="idx">${String(i + 1).padStart(2, '0')}</span>` +
        `<img src="${esc(url)}" alt="图片${i + 1}" loading="lazy">` +
        `<div class="path-meta">${path ? `<code title="${esc(path)}">${esc(path)}</code>` : '<span class="missing">未导入本地 · 点右上「导入图片到文件夹」</span>'}</div>` +
        `<div class="row-actions">${path ? `<button class="small-action" data-copy-path="${esc(path)}">复制路径</button>` : `<button class="small-action" data-import-product="${esc(product.id)}">导入</button>`}<a class="small-action" href="${esc(url)}" target="_blank" rel="noopener">原图</a></div></div>`;
    }).join('');
    return `<section class="detail-section"><div class="section-heading"><h3>本地图片 · 物理路径 <span>${urls.length}</span></h3><button class="small-action" data-import-product="${esc(product.id)}">导入到文件夹</button></div><div class="local-images">${rows}</div></section>`;
  }

  $('#import-button').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', async event => {
    const file = event.target.files[0]; if (!file) return;
    try { const data = JSON.parse(await file.text()); if (!Array.isArray(data.products) || !Array.isArray(data.offers) || !Array.isArray(data.certificates)) throw new Error('JSON 结构不匹配'); state.products = data.products; state.offers = data.offers; state.certificates = data.certificates; offerData.migrate(state); await save(); render(); toast('备份已导入'); }
    catch (error) { toast(`导入失败：${error.message}`); }
    event.target.value = '';
  });

  document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog')?.close()));
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[JOB_KEY]) detailJob = changes[JOB_KEY].newValue;
    if (changes[RANKING_KEY]) { rankingJob = changes[RANKING_KEY].newValue; renderRankingJob(); }
    if (changes[CAPTURE_KEY]) guardedImportCapture();
    if (changes[STORAGE_KEY]) {
      const saved = changes[STORAGE_KEY].newValue || {};
      state.products = saved.products || []; state.offers = saved.offers || []; state.certificates = saved.certificates || [];
    }
    if (changes[STORAGE_KEY] || changes[JOB_KEY]) render();
  });
  const autoImportToggle = $('#auto-import-images');
  if (autoImportToggle) {
    autoImportToggle.checked = localStorage.getItem(AUTO_IMPORT_KEY) === '1';
    autoImportToggle.addEventListener('change', () => {
      localStorage.setItem(AUTO_IMPORT_KEY, autoImportToggle.checked ? '1' : '0');
      toast(autoImportToggle.checked ? '采集后将自动把图片导入本地文件夹' : '已关闭自动导入');
    });
  }
  chrome.runtime.onMessage?.addListener(message => {
    if (message?.type === 'REFRESH_RESEARCH') guardedImportCapture();
  });
  chrome.storage.local.get(STORAGE_KEY).then(async result => {
    detailJob = (await chrome.storage.local.get(JOB_KEY))[JOB_KEY];
    rankingJob = (await chrome.storage.local.get(RANKING_KEY))[RANKING_KEY];
    const saved = result[STORAGE_KEY] || {};
    state.products = Array.isArray(saved.products) ? saved.products : [];
    state.offers = Array.isArray(saved.offers) ? saved.offers : [];
    state.certificates = Array.isArray(saved.certificates) ? saved.certificates : [];
    state.selectedId = state.products.some(p => p.id === saved.selectedId) ? saved.selectedId : '';
    if (detailJob?.status !== 'running' && offerData.migrate(state)) await save();
    if (rankingScope) {
      const scopeSaved = (await chrome.storage.local.get(SCOPE_KEY))[SCOPE_KEY];
      Object.assign(scopeState, rankingScope.normalize(scopeSaved || rankingScope.defaults));
      renderScope();
      renderRankingFilters();
    }
    const capturePage = await chrome.storage.local.get(CAPTURE_KEY);
    if (capturePage[CAPTURE_KEY]?.products?.length) await guardedImportCapture();
    if (!state.selectedId) state.selectedId = state.products[0]?.id || '';
    render();
  }).catch(error => toast(`读取本地档案失败：${error.message}`));
})();
