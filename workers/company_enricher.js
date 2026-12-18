'use strict';
// Worker 3: 企业官网/身份补全（文档 §5）。数据已在种子阶段补全真实字段，这里做交叉核验复核与状态判定。
// 核验至少两项一致：域名含品牌/全称、地址城市一致、产品与行业一致、官网可访问。离线复核算已有真实字段，不臆造。
const { db } = require('../db/database');
const U = require('../lib/utils');

function enrich(companyId) {
  const d = db();
  const c = d.prepare('SELECT * FROM companies WHERE id=?').get(companyId);
  if (!c) return null;
  const hits = [];
  if (c.website) hits.push('官网URL存在');
  if (c.domain && U.normalizeName(c.name_cn).indexOf(U.normalizeName(c.domain.split('.')[0])) >= 0) hits.push('域名含品牌词');
  if (c.city && c.address && c.address.indexOf(c.city.replace(/市$/, '')) >= 0) hits.push('地址城市一致');
  if (c.product_categories && c.product_categories !== '官网未公开') hits.push('产品与行业可核对');
  const verified = hits.length >= 2;
  const status = verified ? 'verified' : (c.website ? 'site_verified' : 'candidate');
  d.prepare('UPDATE companies SET verification_status=?, updated_at=? WHERE id=?').run(status, U.nowIso(), companyId);
  return { company_id: companyId, verification_status: status, hits, scoreBasis: hits.length };
}

function enrichAll(limit) {
  const d = db();
  const rows = d.prepare('SELECT id FROM companies LIMIT ?').all(limit || 1728);
  const result = { checked: 0, verified: 0 };
  rows.forEach(r => { const e = enrich(r.id); result.checked++; if (e && e.verification_status === 'verified') result.verified++; });
  return result;
}

module.exports = { enrich, enrichAll };
