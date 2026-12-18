'use strict';
// 与 8092 主智能体联动（文档 §13）：注册、能力清单、健康检查、统一调用入口。
const { db } = require('../db/database');
const U = require('../lib/utils');

const CAPABILITIES = [
  'sales.exhibition.discover', 'sales.exhibitor.extract', 'sales.company.verify',
  'sales.contact.extract', 'sales.lead.score', 'sales.lead.pool.search',
  'sales.lead.pool.claim', 'sales.excel.export', 'sales.email.send'
];

const REGISTRY = {
  agent_id: 'sales-agent',
  name: '销售部智能体（海外展会客源）',
  version: '1.0.0',
  department: 'sales',
  status: 'online',
  endpoint: '/api/agent/sales',
  capabilities: CAPABILITIES,
  entry_url: '/',
  registered_at: U.nowIso()
};

function health() {
  const d = db();
  return {
    ok: true,
    service: 'sales-agent',
    agent_id: 'sales-agent',
    status: 'online',
    companies: d.prepare('SELECT COUNT(*) c FROM companies').get().c,
    phones: d.prepare('SELECT COUNT(*) c FROM phones').get().c,
    exhibitions: d.prepare('SELECT COUNT(*) c FROM exhibitions').get().c,
    capabilities: CAPABILITIES.length,
    auth: 'required',
    timestamp: U.nowIso()
  };
}

function dashboard() {
  const d = db();
  const pool = d.prepare(`SELECT status, COUNT(*) c FROM lead_pool GROUP BY status`).all();
  const reco = d.prepare('SELECT recommendation, COUNT(*) c FROM companies GROUP BY recommendation').all();
  return {
    ok: true,
    snapshot: U.nowIso(),
    totals: { companies: d.prepare('SELECT COUNT(*) c FROM companies').get().c, phones: d.prepare('SELECT COUNT(*) c FROM phones').get().c },
    pool,
    recommendation: reco,
    lastBatch: d.prepare('SELECT id,batch_date,stage,candidate_count,strong_count,excel_path,mail_status FROM daily_batches ORDER BY id DESC LIMIT 1').get() || null
  };
}

module.exports = { REGISTRY, CAPABILITIES, health, dashboard };
