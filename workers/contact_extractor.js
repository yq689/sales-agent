'use strict';
// Worker 4: 联系人/电话/邮箱提取（文档 §6）。电话已在种子阶段从公开页面提取并带来源URL/等级/类型。
// 本 Worker 做复核：格式校验、传真识别、置信度分级；绝不从搜索结果猜测、不拼接手机号、不编造。
const { db } = require('../db/database');
const G = require('../lib/guardrails');

function extract(companyId) {
  const d = db();
  const c = d.prepare('SELECT * FROM companies WHERE id=?').get(companyId);
  if (!c) return null;
  const raw = d.prepare('SELECT * FROM phones WHERE company_id=?').all(companyId);
  const kept = [], dropped = [];
  raw.forEach(p => {
    const v = G.validatePhone(p.raw_number);
    if (!v.valid) { dropped.push({ phone: p.raw_number, reason: v.reason }); return; }
    if (/传真|fax/i.test(String(p.phone_type))) { dropped.push({ phone: p.raw_number, reason: '传真号过滤' }); return; }
    kept.push(p);
  });
  return { company_id: companyId, company_name: c.name_cn, kept, dropped, note: '电话均来自企业公开页面并保留来源URL；未公开电话一律显示「未公开电话」，不编造' };
}

module.exports = { extract };
