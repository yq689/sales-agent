'use strict';
// 销氪内嵌独立模块前端：免二次登录，仅提供真实线索查询与一键写入销氪
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const RECO = { strong: '强推荐', attempt: '可尝试', weak: '不建议' };

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    setTimeout(() => t.classList.add('hidden'), 3500);
  }
  async function api(url, opt) {
    const r = await fetch(url, opt);
    return r.json();
  }
  async function loadStatus() {
    const r = await api('/api/v1/sales/xiaoke/embed/status');
    const el = $('xkStatus');
    if (r.configured) {
      el.className = 'xk-status ready';
      el.textContent = '销氪接口已配置 · 已同步 ' + (r.stats ? r.stats.syncedCompanies : 0) + ' 家';
    } else {
      el.className = 'xk-status';
      el.textContent = '销氪接口待配置（可先查询真实线索）';
    }
  }
  async function loadList() {
    const p = new URLSearchParams();
    if ($('kw').value.trim()) p.set('keyword', $('kw').value.trim());
    if ($('industry').value !== 'all') p.set('industry', $('industry').value);
    p.set('onlyWithPhone', $('onlyPhone').checked ? 'true' : 'false');
    p.set('limit', '30');
    const r = await api('/api/v1/sales/xiaoke/embed/leads?' + p.toString());
    $('resultCount').textContent = '命中 ' + r.total + ' 家真实企业';
    if (!r.total) { $('list').innerHTML = '<div class="xk-card">没有符合条件的真实线索</div>'; return; }
    $('list').innerHTML = r.leads.map(l => {
      const ph = l.phones && l.phones[0];
      const phoneHtml = ph
        ? '<div class="xk-phone">' + esc(ph.number) + ' <small>' + esc(ph.type || '') + ' · ' + esc(ph.source_level) + '级</small></div>' +
          '<div class="xk-src">来源：' + esc(ph.source_url) + '</div>'
        : '<div class="xk-phone">未公开电话</div>';
      const cls = l.recommendation === 'strong' ? 'good' : l.recommendation === 'attempt' ? 'mid' : '';
      return '<div class="xk-card"><div>' +
        '<h3>' + esc(l.name_cn) + '</h3>' +
        '<div class="xk-meta"><span class="xk-tag ' + cls + '">' + (RECO[l.recommendation] || esc(l.recommendation)) + ' ' + l.score + '分</span>' +
        (l.city ? '<span class="xk-tag">' + esc(l.city) + '</span>' : '') +
        (l.industry_label ? '<span class="xk-tag">' + esc(l.industry_label) + '</span>' : '') +
        (l.website ? '<span class="xk-tag">官网已核验</span>' : '') + '</div>' +
        phoneHtml +
        (l.phones && l.phones.length > 1 ? '<div class="xk-src">另有 ' + (l.phones.length - 1) + ' 个公开号码</div>' : '') +
        '</div><div class="xk-actions"><div class="xk-score">' + (l.synced ? '✓ 已写入销氪' : '未写入销氪') + '</div>' +
        '<button class="btn ' + (l.synced ? 'btn-outline' : 'btn-primary') + '" ' + (l.synced ? 'disabled' : '') + ' onclick="XKP.push(' + l.id + ')">' +
        (l.synced ? '已同步' : '写入销氪线索') + '</button></div></div>';
    }).join('');
  }
  window.XKP = {
    async push(id) {
      if (!confirm('确认将这家企业的真实信息与可溯源电话写入销氪线索？')) return;
      const r = await api('/api/v1/sales/xiaoke/embed/push', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: id, confirm: true })
      });
      if (r.items && r.items[0] && r.items[0].status === 'success') {
        toast('已写入销氪，线索 key：' + r.items[0].clueKey);
      } else {
        toast('写入失败：' + ((r.items && r.items[0] && r.items[0].error) || r.message || '未知错误'));
      }
      loadList(); loadStatus();
    }
  };
  $('searchBtn').onclick = loadList;
  $('kw').onkeydown = e => { if (e.key === 'Enter') loadList(); };
  $('industry').onchange = loadList;
  $('onlyPhone').onchange = loadList;
  loadStatus(); loadList();
})();
