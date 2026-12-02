(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const since = Date.now() - 48 * 3600 * 1000;
  const when = value => value ? new Date(String(value).replace(' ', 'T')).getTime() : 0;
  const cls = v => v >= 60 ? 'hi' : v >= 30 ? 'mid' : 'lo';
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const sync = globalThis.ImageGrabServerSync;

  async function load() {
    const msg = $('msg');
    const config = await sync.load();
    if (!config.username) { msg.textContent = '还没有连接商品服务：回到研究台「服务器同步」里填账号并连接'; return; }
    msg.textContent = '';
    try {
      const [jobs, rank] = await Promise.all([
        sync.apiGet('/api/goods/collection-jobs/?limit=20'),
        sync.apiGet('/api/goods/sourcing-candidates/ranking/?limit=1000'),
      ]);
      const all = rank.data || [];
      const recent = all.filter(r => when(r.created_at) >= since);
      $('ktot').textContent = all.length;
      $('k48').textContent = recent.length;
      $('g48').textContent = new Set(recent.map(r => r.goods_id)).size;
      $('kjobs').textContent = (jobs.data || []).filter(j => ['running', 'paused'].includes(j.status)).length;
      $('kavg').textContent = recent.length ? Math.round(recent.reduce((n, r) => n + r.score, 0) / recent.length) : '-';
      $('sub').textContent = `近 48 小时 · 更新于 ${new Date().toLocaleTimeString('zh-CN')}`;
      $('jobs').innerHTML = (jobs.data || []).map(j => `<tr><td><span class="tag ${j.status === 'running' ? 'run' : j.status === 'completed' ? 'done' : ''}">${esc(j.status)}</span></td><td>${esc(j.title || j.kind)}</td><td>${j.done}/${j.total}</td><td>${j.goods_count}</td><td>${esc((j.message || '').slice(0, 46))}</td><td>${esc(j.updated_at)}</td></tr>`).join('') || '<tr><td colspan="6" class="lo">暂无任务</td></tr>';
      $('top').innerHTML = recent.slice(0, 30).map(r => `<tr><td>${r.image ? `<img src="${esc(r.image)}">` : ''}</td><td class="score ${cls(r.score)}">${r.score}</td><td>${esc((r.goods_name || '').slice(0, 18))}</td><td><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc((r.title || '').slice(0, 38))}</a></td><td>${esc(r.price)}</td><td>${esc((r.supplier || '').slice(0, 12))}</td><td>${esc(r.created_at)}</td></tr>`).join('') || '<tr><td colspan="7" class="lo">近 48 小时暂无候选</td></tr>';
      const byGoods = new Map();
      for (const r of recent) {
        const g = byGoods.get(r.goods_id) || { name: r.goods_name, count: 0, max: 0, last: '' };
        g.count += 1; g.max = Math.max(g.max, r.score);
        if (when(r.created_at) > when(g.last)) g.last = r.created_at;
        byGoods.set(r.goods_id, g);
      }
      $('goods').innerHTML = [...byGoods.values()].sort((a, b) => b.count - a.count)
        .map(g => `<tr><td>${esc(g.name)}</td><td>${g.count}</td><td class="score ${cls(g.max)}">${g.max}</td><td>${esc(g.last)}</td></tr>`).join('') || '<tr><td colspan="4" class="lo">暂无</td></tr>';
    } catch (error) { msg.textContent = `加载失败：${error.message}`; }
  }

  document.addEventListener('DOMContentLoaded', () => { $('refresh').addEventListener('click', load); load(); setInterval(load, 60000); });
})();
