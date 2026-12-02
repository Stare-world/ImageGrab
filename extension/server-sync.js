/* Mac 端插件与商品服务的状态同步：登录换取 JWT，采集进度异步上报。 */
(() => {
  'use strict';
  const KEY = 'imagegrabServerSync';
  const DEFAULT_BASE = 'http://47.94.215.192:8000';
  let cache = null;
  let token = '';
  let loggingIn = null;

  const cleanBase = value => String(value || DEFAULT_BASE).replace(/\/+$/, '');

  async function load() {
    if (cache) return cache;
    const stored = (await chrome.storage.local.get(KEY))[KEY] || {};
    cache = { base: cleanBase(stored.base), username: stored.username || '', password: stored.password || '' };
    token = stored.token || '';
    return cache;
  }
  async function save(patch) {
    const next = { ...(await load()), ...patch };
    next.base = cleanBase(next.base);
    cache = next;
    await chrome.storage.local.set({ [KEY]: { ...next, token } });
    return next;
  }
  async function login(force = false) {
    const config = await load();
    if (!config.username || !config.password) throw Error('还没有配置商品服务账号');
    if (token && !force) return token;
    if (loggingIn) return loggingIn;
    loggingIn = (async () => {
      const response = await fetch(`${config.base}/api/user/account/login/`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: config.username, password: config.password }),
      });
      if (!response.ok) throw Error(`登录失败（HTTP ${response.status}）`);
      const data = await response.json();
      if (!data.access) throw Error(data.error || '登录失败');
      token = data.access;
      await chrome.storage.local.set({ [KEY]: { ...config, token } });
      return token;
    })();
    try { return await loggingIn; } finally { loggingIn = null; }
  }
  async function request(path, body) {
    const config = await load();
    for (let attempt = 0; attempt < 2; attempt++) {
      const bearer = await login(attempt > 0);
      const response = await fetch(`${config.base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
        body: JSON.stringify(body),
      });
      if (response.status === 401 && attempt === 0) { token = ''; continue; }
      const text = await response.text();
      let data = {};
      try { data = JSON.parse(text); } catch { }
      if (!response.ok) throw Error(data.error || data.message || data.detail || `HTTP ${response.status}`);
      return data;
    }
    throw Error('请求失败');
  }
  async function connect({ base, username, password }) {
    await save({ base, username, password, token: '' });
    token = '';
    await login(true);
    const me = await fetch(`${cleanBase(base)}/api/user/account/user-info/`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : null).catch(() => null);
    return { ok: true, username: me?.data?.username || username };
  }
  async function postJob(job) {
    if (!(await load()).username) return { skipped: true };
    try {
      const data = await request('/api/goods/collection-jobs/', { ...job, device: job.device || 'mac-chrome-extension' });
      return data;
    } catch (error) {
      console.warn('[ImageGrab] 状态同步失败', error.message);
      return { error: error.message };
    }
  }
  async function uploadCandidates(goodsId, candidates, meta = {}) {
    return request('/api/goods/sourcing-candidates/bulk/', { goods_id: goodsId, candidates, ...meta });
  }
  async function imageBlob(goodsId) {
    const config = await load();
    let bearer = await login();
    let response = await fetch(`${config.base}/api/goods/${goodsId}/main-image/`, { headers: { Authorization: `Bearer ${bearer}` } });
    if (response.status === 401) {
      bearer = await login(true);
      response = await fetch(`${config.base}/api/goods/${goodsId}/main-image/`, { headers: { Authorization: `Bearer ${bearer}` } });
    }
    if (!response.ok) throw Error(`服务端主图下载失败（HTTP ${response.status}）`);
    return response.blob();
  }
  globalThis.ImageGrabServerSync = { load, save, connect, login, postJob, uploadCandidates, imageBlob };
})();

/* 研究台「服务器同步」小面板：连接、显示当前账号。 */
(() => {
  const $ = id => document.getElementById(id);
  async function refresh() {
    const status = $('sync-status');
    if (!status) return;
    const config = await globalThis.ImageGrabServerSync.load();
    $('sync-base').value = config.base || '';
    $('sync-user').value = config.username || '';
    if (config.username) {
      try { await globalThis.ImageGrabServerSync.login(true); status.textContent = `已连接 ${config.username} @ ${config.base}`; }
      catch (error) { status.textContent = `未连接：${error.message}`; }
    } else {
      status.textContent = '未配置：填写商品服务账号后点连接，采集进度会同步到后台「1688 货源」页';
    }
  }
  document.addEventListener('DOMContentLoaded', () => {
    if (!$('sync-connect')) return;
    $('sync-connect').addEventListener('click', async () => {
      const status = $('sync-status');
      status.textContent = '正在连接…';
      try {
        const result = await globalThis.ImageGrabServerSync.connect({
          base: $('sync-base').value.trim(), username: $('sync-user').value.trim(), password: $('sync-pass').value,
        });
        $('sync-pass').value = '';
        status.textContent = `已连接 ${result.username}`;
      } catch (error) { status.textContent = `连接失败：${error.message}`; }
    });
    refresh();
  });
})();

/* 通用 GET（供商品库图搜拉取商品与图片） */
globalThis.ImageGrabServerSync.apiGet = async path => {
  const config = await globalThis.ImageGrabServerSync.load();
  const token = await globalThis.ImageGrabServerSync.login();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  let response;
  try {
    response = await fetch(`${config.base}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
    if (response.status === 401) {
      // Cached JWT can expire while the extension stays open; force one fresh login and retry once.
      const fresh = await globalThis.ImageGrabServerSync.login(true);
      response = await fetch(`${config.base}${path}`, { headers: { Authorization: `Bearer ${fresh}` }, signal: controller.signal });
    }
  } catch (error) {
    throw Error(`请求超时或网络失败（${path}）：${error.message}`);
  } finally { clearTimeout(timer); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw Error('登录已失效：请到研究台「服务器同步」重新连接商品服务，再重试');
  if (!response.ok) throw Error(data.error || data.message || `HTTP ${response.status}`);
  return data;
};
