'use strict';
const App = (function () {
  let token = sessionStorage.getItem('sa_token') || '';
  let user = null;
  let currentLeads = [];

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2600); }

  async function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({}, opts.headers, { 'Content-Type': 'application/json' });
    if (token) opts.headers['X-Auth-Token'] = token;
    const r = await fetch(path, opts);
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (r.status === 401) { logout(); throw new Error('登录已过期'); }
    return j;
  }

  async function doLogin() {
    const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: $('loginUser').value.trim(), password: $('loginPass').value }) });
    if (!r.ok) { $('loginErr').textContent = r.message || '登录失败'; return; }
    token = r.token; user = r.user; sessionStorage.setItem('sa_token', token);
    $('loginErr').textContent = ''; enterApp();
  }
  function logout() { token = ''; user = null; sessionStorage.removeItem('sa_token'); $('app').classList.add('hidden'); $('loginView').classList.remove('hidden'); }

  function enterApp() {
    $('loginView').classList.add('hidden'); $('app').classList.remove('hidden');
    $('userBox').innerHTML = esc(user.displayName || user.username) + '<small>' + roleName(user.role) + ' · ' + esc(user.username) + '</small>';
    document.querySelectorAll('.admin-only').forEach(el => el.style.display = (user.role === 'management' || user.role === 'sales_manager') ? '' : 'none');
    $('snapshot').textContent = '数据快照 ' + new Date().toLocaleDateString('zh-CN');
    go('dashboard');
  }
  function roleName(r) { return { sales_staff: '销售专员', sales_manager: '销售经理', management: '管理部' }[r] || r; }

  function go(view) {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
    $('crumb').textContent = { dashboard: '工作台', pool: '共享线索池', mine: '我的线索', batches: '每日批次', xiaoke: '销氪接入', admin: '管理统计' }[view];
    if (view === 'dashboard') loadDashboard();
    if (view === 'mine') loadMine();
    if (view === 'batches') loadBatches();
    if (view === 'xiaoke') loadXiaoke();
    if (view === 'admin') loadAdmin();
  }

  async function loadDashboard() {
    const [dash, stats, ex] = await Promise.all([
      api('/api/agent/sales/dashboard'), api('/api/v1/sales/dashboard'), api('/api/v1/sales/exhibitions')
    ]);
    const s = stats.stats || {};
    const byStatus = {}; (s.byStatus || []).forEach(x => byStatus[x.status] = x.c);
    $('statGrid').innerHTML = [
      card(s.total || 0, '线索总数（' + s.scope + '）'),
      card(s.strong || 0, '强推荐线索'),
      card(byStatus.released || 0, '公共池待认领'),
      card(byStatus.assigned || byStatus.contacted || 0, '我的跟进中'),
      card(s.phoneCovered || 0, '有真实电话')
    ].join('');
    const b = dash.lastBatch;
    if (b) {
      $('batchBadge').textContent = b.stage === 'done' ? '已完成' : b.stage === 'failed' ? '失败' : b.stage;
      $('batchSummary').innerHTML = `批次 <b>#${b.id}</b>（${b.batch_date}）· 候选 <b>${b.candidate_count}</b> 家 · 强推荐 <b>${b.strong_count}</b> · Excel：${esc(b.excel_path || '未生成')} · 邮件：${esc(b.mail_status || '—')}`;
    } else { $('batchBadge').textContent = '暂无批次'; $('batchSummary').textContent = '尚未运行每日任务，可在「每日批次」手动重跑。'; }
    $('exhibitionList').innerHTML = (ex.rows || []).map(e => `<div class="exh-card">
      <h4>${esc(e.name)}</h4>
      <div class="meta">${esc(e.country)}·${esc(e.city)}　${e.start_date} ~ ${e.end_date}<br>
      行业：${(e.industries_arr || []).map(i => tag(i)).join('')}<br>
      <a href="${esc(e.exhibitor_url || e.website)}" target="_blank">官方展商目录 ↗</a></div></div>`).join('');
  }
  function card(num, label, sub) { return `<div class="stat-card"><div class="num">${num}</div><div class="label">${label}</div>${sub ? '<div class="sub">' + sub + '</div>' : ''}</div>`; }
  function tag(x) { const m = { heavy: '重工', tech: '科技', robot: '机器人', energy: '能源', medical: '医疗' }; return '<span class="tag">' + (m[x] || x) + '</span>'; }
  function recoBadge(r) { const m = { strong: ['强推荐', 'reco-strong'], attempt: ['可尝试', 'reco-attempt'], weak: ['不建议', 'reco-weak'] }; const x = m[r] || m.weak; return `<span class="reco ${x[1]}">${x[0]}</span>`; }

  async function searchPool() {
    const body = {
      region: $('fRegion').value, industry: $('fIndustry').value, recommendation: $('fReco').value,
      keyword: $('fKeyword').value.trim(), hasPhone: $('fHasPhone').checked, limit: 30
    };
    const r = await api('/api/v1/sales/lead-pool/search', { method: 'POST', body: JSON.stringify(body) });
    $('searchSummary').textContent = r.ok ? (r.summary + '　共 ' + r.total + ' 条') : (r.message || '搜索失败');
    currentLeads = r.leads || [];
    $('poolList').innerHTML = renderTable(currentLeads, 'pool');
  }

  function renderTable(rows, ctx) {
    if (!rows.length) return '<div class="panel"><div class="batch-summary">暂无线索，试试调整筛选条件。</div></div>';
    const head = '<thead><tr><th>企业</th><th>行业</th><th>城市</th><th>评分</th><th>电话</th><th>证据</th><th>操作</th></tr></thead>';
    const body = rows.map(l => {
      const ph = (l.phones || [])[0];
      const phoneHtml = ph ? `<span class="phone">${esc(ph.phone)}</span><br><small style="color:#94a3b8">${esc(ph.source_level || '')}级 · ${esc(ph.phone_type || '')}</small>` : '<span class="phone-none">未公开电话</span>';
      const sig = (l.overseas_signals || []).slice(0, 2).map(s => `<span class="tag">${esc(s)}</span>`).join('');
      let acts = `<button class="act-btn" onclick="App.detail(${l.id})">详情</button>`;
      if (ctx === 'pool') acts += `<button class="act-btn primary" onclick="App.claim(${l.id})">认领</button>`;
      else acts += `<button class="act-btn" onclick="App.followup(${l.id})">跟进</button><button class="act-btn" onclick="App.release(${l.id})">释放</button>`;
      return `<tr><td><b>${esc(l.name_cn)}</b></td><td>${esc(l.industry_label || '')}</td><td>${esc(l.city || '—')}</td>
        <td>${recoBadge(l.recommendation)}<br><small style="color:#94a3b8">${l.score}分</small></td>
        <td>${phoneHtml}</td><td>${sig || '<span style="color:#cbd5e1">—</span>'}</td><td>${acts}</td></tr>`;
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table>' + head + '<tbody>' + body + '</tbody></table></div></div>';
  }

  async function loadMine() {
    const r = await api('/api/v1/sales/lead-pool/my');
    currentLeads = r.leads || [];
    $('mineList').innerHTML = renderTable(currentLeads, 'mine');
  }
  async function claim(id) { const r = await api('/api/v1/sales/lead-pool/' + id + '/claim', { method: 'POST' }); toast(r.ok ? '认领成功（' + r.claimed + '条）' : '认领失败'); await searchPool(); }
  async function release(id) { const r = await api('/api/v1/sales/lead-pool/' + id + '/release', { method: 'POST' }); toast(r.ok ? '已释放，回到公共池' : (r.reason || '释放失败')); await loadMine(); }

  async function detail(id) {
    // 从当前列表找，或搜索详情
    let l = currentLeads.find(x => x.id === id);
    if (!l) {
      const r = await api('/api/v1/sales/lead-pool/search', { method: 'POST', body: JSON.stringify({ keyword: '', limit: 100 }) });
      l = (r.leads || []).find(x => x.id === id);
    }
    if (!l) { toast('未找到线索详情'); return; }
    const phones = (l.phones || []).map(p => `<div class="evidence-row"><span class="pts">${esc(p.phone)}</span><span>来源等级 ${esc(p.source_level)} · ${esc(p.phone_type)} · ${esc(p.verification_status)}<br><a href="${esc(p.source_url)}" target="_blank" style="color:#1a5fb4;font-size:11px">${esc(p.source_url)}</a></span></div>`).join('') || '<div style="color:#94a3b8;font-size:13px">未公开电话 — 不编造，需人工从官网/展会渠道核实</div>';
    const evidence = (l.score_detail || []).map(e => `<div class="evidence-row"><span class="pts">+${e.points}</span><span><b>${esc(e.label)}</b> — ${esc(e.evidence)}</span></div>`).join('');
    $('modalBody').innerHTML = `<h2>${esc(l.name_cn)}</h2>
      <div style="color:#6b7a90;font-size:13px;margin-bottom:10px">${esc(l.industry_label || '')} · ${esc(l.city || '')} · ${esc(l.country || '中国')} ${recoBadge(l.recommendation)}</div>
      <h3>工商信息与来源</h3>
      <div class="kv">
        <span class="k">企业官网</span><span>${l.website ? '<a href="' + esc(l.website) + '" target="_blank" style="color:#1a5fb4">' + esc(l.website) + '</a>' : '未公开'}</span>
        <span class="k">核验状态</span><span>${({ verified: '已核实企业', site_verified: '官网已核实', candidate: '仅候选', excluded: '已排除' })[l.verification_status] || l.verification_status}</span>
        <span class="k">地址</span><span>${esc(l.address || '未公开')}</span>
        <span class="k">主营</span><span>${esc(l.product_categories || '官网未公开')}</span>
        <span class="k">出海信号</span><span>${(l.overseas_signals || []).map(s => '<span class="tag">' + esc(s) + '</span>').join('') || '无明确公开信号'}</span>
      </div>
      <h3>公开电话（全部可溯源）</h3>${phones}
      <h3>评分明细 · <span class="score-ring">${l.score}</span> 分</h3>${evidence}
      <div style="margin-top:14px;padding:12px;background:#f8fafc;border-radius:6px;font-size:12px;color:#475569"><b>推荐理由：</b>${esc(l.recommendation_reason || '证据不足')}</div>`;
    $('modal').classList.remove('hidden');
  }
  function closeModal() { $('modal').classList.add('hidden'); }

  function followup(id) {
    const note = prompt('跟进记录（本次沟通要点）：');
    if (!note) return;
    const next = prompt('下一步行动：', '电话跟进/发送资料') || '';
    api('/api/v1/sales/lead-pool/' + id + '/followups', { method: 'POST', body: JSON.stringify({ note, next_action: next, channel: '电话', status: 'contacted' }) })
      .then(r => { toast(r.ok ? '跟进已记录' : '记录失败'); loadMine(); });
  }

  async function loadBatches() {
    const r = await api('/api/v1/sales/daily-batches');
    $('batchList').innerHTML = '<div class="table-wrap"><table><thead><tr><th>批次</th><th>日期</th><th>展会</th><th>阶段</th><th>候选</th><th>强推荐</th><th>Excel</th><th>邮件</th></tr></thead><tbody>' +
      (r.batches || []).map(b => `<tr><td>#${b.id}</td><td>${b.batch_date}</td><td>${esc(b.exhibition_id || '—')}</td>
        <td>${esc(b.stage)}</td><td>${b.candidate_count}</td><td>${b.strong_count}</td>
        <td>${b.excel_path ? '<a href="/api/v1/sales/daily-batches/' + b.id + '/excel" style="color:#1a5fb4">下载</a>' : '—'}</td>
        <td>${esc(b.mail_status || '—')}</td></tr>`).join('') + '</tbody></table></div>';
  }
  function rerun() { toast('正在重跑每日任务…'); api('/api/v1/sales/job/rerun', { method: 'POST' }).then(r => { toast(r.ok && r.log.ok ? '重跑完成' : '重跑失败：' + (r.log && r.log.error || '')); loadBatches(); }); }

  async function loadAdmin() {
    const [dash, audit] = await Promise.all([api('/api/agent/sales/dashboard'), api('/api/v1/sales/audit')]);
    const reco = {}; (dash.recommendation || []).forEach(x => reco[x.recommendation] = x.c);
    $('adminStats').innerHTML = [
      card(dash.totals.companies, '企业总数'), card(dash.totals.phones, '真实电话数'),
      card(reco.strong || 0, '强推荐'), card(reco.attempt || 0, '可尝试')
    ].join('');
    $('auditList').innerHTML = '<div class="table-wrap"><table><thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>详情</th></tr></thead><tbody>' +
      (audit.rows || []).slice(0, 30).map(a => `<tr><td>${esc(a.created_at)}</td><td>${esc(a.actor)}</td><td>${esc(a.action)}</td><td>${esc(a.target)}</td><td>${esc(a.detail)}</td></tr>`).join('') + '</tbody></table></div>';
  }

  // ===== 销氪接入模块 =====
  async function loadXiaoke() {
    const [st, logs] = await Promise.all([api('/api/v1/sales/xiaoke/status'), api('/api/v1/sales/xiaoke/logs?limit=20')]);
    $('xkBadge').textContent = st.configured ? '接口已配置' : '待配置凭据';
    $('xkConfig').innerHTML = '<div>接口地址：<b>' + esc(st.endpoint) + '</b>　鉴权模式：' + esc(st.authMode) + '　typeSea：' + esc(st.typeSea) + '</div>' +
      '<div>pid：' + esc(st.pid || '未设置') + '　wid：' + esc(st.wid || '未设置') + '　公海ID：' + esc(st.publicSeaId || '未设置（默认私海）') + '</div>' +
      '<div>线索来源标识：' + esc(st.clueSource) + '　凭证：' + (st.hasToken ? '已配置' : '未配置') + '</div>' +
      (st.configured ? '<div>同步统计：成功 ' + st.stats.success + ' · 失败 ' + st.stats.failed + ' · 试运行 ' + st.stats.dryRun + '</div>'
        : '<div style="color:#b45309">缺少：' + esc(st.missing.join('、')) + '。请在 ' + esc(st.configFile) + ' 配置（或设置 XIAOKE_* 环境变量），未配置时仅可预览、不会真实推送。</div>');
    $('xkLogs').innerHTML = '<div class="table-wrap"><table><thead><tr><th>时间</th><th>企业</th><th>状态</th><th>销氪线索key</th><th>操作人</th><th>说明</th></tr></thead><tbody>' +
      ((logs.logs || []).map(l => `<tr><td>${esc(l.created_at)}</td><td>${esc(l.company_name)}</td><td>${esc(l.status)}</td><td>${esc(l.clue_key || '—')}</td><td>${esc(l.operator || '—')}</td><td>${esc(l.error || '—')}</td></tr>`).join('') || '<tr><td colspan="6">暂无同步记录</td></tr>') +
      '</tbody></table></div>';
    xiaokePreview();
  }
  async function xiaokePreview() {
    const r = await api('/api/v1/sales/xiaoke/preview?limit=10');
    $('xkPreview').innerHTML = (r.items || []).map(x => {
      const ci = x.clueInfo || {};
      const phones = (ci.s_telephone || []).concat(ci.s_mobile_phone || []);
      return '<div class="lead-card"><div class="lead-head"><b>' + esc(x.companyName) + '</b>' + recoBadge(x.recommendation) + '<span class="score">' + x.score + '分</span></div>' +
        '<div class="lead-meta">城市：' + esc(x.city || '—') + '　行业：' + esc(x.industry || '—') + '　电话：' + (phones.length ? esc(phones.join(' / ')) : '未公开电话') + '</div>' +
        '<div class="lead-meta">字段映射：' + Object.keys(ci).map(k => '<span class="tag">' + esc(k) + '</span>').join('') + '</div>' +
        '<div class="lead-meta">来源：' + esc((x.evidence && x.evidence.phoneSources || []).join(' | ') || '无公开电话来源') + '</div></div>';
    }).join('') || '暂无符合条件的企业（需有 A–E 级可溯源公开电话）';
  }
  async function xiaokeSync(dryRun) {
    if (!dryRun && !confirm('确认真实推送到销氪？将按销氪「新建线索」接口创建线索，请先在销氪配置去重规则。')) return;
    toast(dryRun ? '正在试运行…' : '正在推送到销氪…');
    const r = await api('/api/v1/sales/xiaoke/sync', { method: 'POST', body: JSON.stringify({ dryRun, confirm: !dryRun, limit: 10 }) });
    if (r.ok) toast((dryRun ? '试运行完成：' : '推送完成：') + '成功 ' + r.success + ' · 失败 ' + r.failed + ' · 跳过 ' + r.skipped);
    else toast('未执行：' + (r.message || '未知错误'));
    loadXiaoke();
  }

  function exportExcel() { window.location.href = '/api/v1/sales/export'; toast('正在导出 27 列 Excel'); }

  async function init() {
    $('loginBtn').addEventListener('click', doLogin);
    $('loginPass').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
    $('logoutBtn').addEventListener('click', logout);
    document.querySelectorAll('.nav-item').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
    $('searchBtn').addEventListener('click', searchPool);
    $('exportBtn').addEventListener('click', exportExcel);
    $('rerunBtn').addEventListener('click', rerun);
    $('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });
    if (token) {
      const me = await api('/api/auth/me');
      if (me.ok) { user = me.user; enterApp(); }
      else logout();
    }
  }
  document.addEventListener('DOMContentLoaded', init);

  return { go, searchPool, claim, release, detail, closeModal, followup, rerun, logout, xiaokePreview, xiaokeSync };
})();
