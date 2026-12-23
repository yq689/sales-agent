'use strict';
// 销氪接入模块同步引擎：候选筛选 → 字段映射 → 幂等推送 → 日志落地
const { db } = require('../db/database');
const leadpool = require('../lib/leadpool');
const U = require('../lib/utils');
const cfgMod = require('./config');
const mapper = require('./mapper');
const client = require('./client');

function candidates(opts) {
  const d = db();
  const o = opts || {};
  const limit = Math.min(Math.max(Number(o.limit || 20), 1), 100);
  const conds = ["c.verification_status != 'excluded'"];
  const args = [];
  if (o.onlyWithPhone === true || o.onlyWithPhone === 'true' || o.onlyWithPhone === undefined) {
    conds.push(`EXISTS(SELECT 1 FROM phones p WHERE p.company_id=c.id AND p.source_url IS NOT NULL AND p.source_url != '' AND p.source_level IN ('A','B','C','D','E'))`);
  }
  if (o.industry && o.industry !== 'all') { conds.push('c.industry=?'); args.push(o.industry); }
  if (o.city) { conds.push('c.city LIKE ?'); args.push('%' + String(o.city).replace(/[市地区省]/g, '') + '%'); }
  if (o.keyword) { conds.push('(c.name_cn LIKE ? OR c.product_categories LIKE ?)'); args.push('%' + o.keyword + '%', '%' + o.keyword + '%'); }
  if (o.includeSynced !== true) {
    conds.push("NOT EXISTS(SELECT 1 FROM xiaoke_sync_log l WHERE l.company_id=c.id AND l.status='success')");
  }
  if (Array.isArray(o.companyIds) && o.companyIds.length) {
    const ph = o.companyIds.map(() => '?').join(',');
    conds.push('c.id IN (' + ph + ')');
    o.companyIds.forEach(x => args.push(Number(x)));
  }
  const rows = d.prepare(`SELECT c.id FROM companies c WHERE ${conds.join(' AND ')}
    ORDER BY (SELECT COUNT(*) FROM phones p WHERE p.company_id=c.id AND p.source_url != '' AND p.source_level IN ('A','B','C','D','E')) DESC,
             CASE c.recommendation WHEN 'strong' THEN 3 WHEN 'attempt' THEN 2 ELSE 1 END DESC, c.score DESC, c.id ASC
    LIMIT ?`).all(...args, limit);
  return leadpool.fetchByIds(d, rows.map(r => r.id));
}

function preview(opts) {
  const cfg = cfgMod.load();
  const leads = candidates(opts);
  const items = leads.map(lead => {
    const m = mapper.mapLead(lead, cfg);
    return {
      companyId: lead.id,
      companyName: lead.name_cn,
      city: lead.city,
      industry: lead.industry_label,
      score: lead.score,
      recommendation: lead.recommendation,
      mapped: m.ok,
      reason: m.reason || null,
      clueInfo: m.clueInfo || null,
      evidence: m.evidence || null
    };
  });
  return {
    ok: true,
    configured: cfgMod.status().configured,
    total: items.length,
    items,
    note: '仅生成字段映射预览，未向销氪发送任何请求'
  };
}

function writeLog(row) {
  db().prepare(`INSERT INTO xiaoke_sync_log(company_id,company_name,clue_key,status,dry_run,payload_json,response_json,error,operator,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(
    row.companyId, row.companyName, row.clueKey || null, row.status, row.dryRun ? 1 : 0,
    row.payload ? JSON.stringify(row.payload) : null,
    row.response ? JSON.stringify(row.response).slice(0, 4000) : null,
    row.error || null, row.operator || 'system', U.nowIso()
  );
}

async function sync(opts) {
  const o = opts || {};
  const st = cfgMod.status();
  const dryRun = o.dryRun === true || o.dryRun === 'true';
  if (!dryRun && !st.configured) {
    return { ok: false, code: 'NOT_CONFIGURED', message: '销氪接入尚未配置完整，缺少：' + st.missing.join('、') };
  }
  const cfg = cfgMod.load();
  const leads = candidates(o);
  const result = { ok: true, dryRun, configured: st.configured, total: leads.length, success: 0, failed: 0, skipped: 0, items: [] };
  for (const lead of leads) {
    const m = mapper.mapLead(lead, cfg);
    if (!m.ok) {
      result.skipped++;
      result.items.push({ companyId: lead.id, companyName: lead.name_cn, status: 'skipped', reason: m.reason });
      continue;
    }
    if (dryRun) {
      writeLog({ companyId: lead.id, companyName: lead.name_cn, status: 'dry_run', dryRun: true, payload: m.payload, operator: o.operator });
      result.items.push({ companyId: lead.id, companyName: lead.name_cn, status: 'dry_run', phoneCount: m.evidence.phoneCount });
      continue;
    }
    try {
      const r = await client.post(cfg, m.payload);
      const status = r.ok ? 'success' : 'failed';
      writeLog({
        companyId: lead.id, companyName: lead.name_cn, clueKey: r.clueKey, status, dryRun: false,
        payload: m.payload, response: r.raw, error: r.ok ? null : (r.errcode + ' ' + r.errmsg), operator: o.operator
      });
      if (r.ok) result.success++; else result.failed++;
      result.items.push({ companyId: lead.id, companyName: lead.name_cn, status, clueKey: r.clueKey, error: r.ok ? null : (r.errcode + ' ' + r.errmsg) });
    } catch (e) {
      result.failed++;
      const msg = String(e && e.message || e);
      writeLog({ companyId: lead.id, companyName: lead.name_cn, status: 'failed', dryRun: false, payload: m.payload, error: msg, operator: o.operator });
      result.items.push({ companyId: lead.id, companyName: lead.name_cn, status: 'failed', error: msg });
    }
  }
  return result;
}

function logs(limit) {
  const n = Math.min(Math.max(Number(limit || 50), 1), 200);
  return db().prepare('SELECT * FROM xiaoke_sync_log ORDER BY id DESC LIMIT ?').all(n);
}

function stats() {
  const d = db();
  return {
    totalLogs: d.prepare('SELECT COUNT(*) c FROM xiaoke_sync_log').get().c,
    success: d.prepare("SELECT COUNT(*) c FROM xiaoke_sync_log WHERE status='success'").get().c,
    failed: d.prepare("SELECT COUNT(*) c FROM xiaoke_sync_log WHERE status='failed'").get().c,
    dryRun: d.prepare("SELECT COUNT(*) c FROM xiaoke_sync_log WHERE status='dry_run'").get().c,
    syncedCompanies: d.prepare("SELECT COUNT(DISTINCT company_id) c FROM xiaoke_sync_log WHERE status='success'").get().c
  };
}

module.exports = { candidates, preview, sync, logs, stats };
