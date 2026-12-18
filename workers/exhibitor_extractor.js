'use strict';
// Worker 2: 展商提取（文档 §4.1）。从中央企业库按展会行业/区域提取中国参展候选，标注来源等级。
// 注意：本数据源为公开企业名录，非展会官方展商目录原件，因此官方展商目录项（20分）默认不计分，除非有 A 级来源证据。
const { db } = require('../db/database');
const U = require('../lib/utils');

// 从企业库提取候选。industry 优先，城市不限（参展企业与展会举办地无地理关联）。
function extract(exhibition, opts) {
  const d = db();
  const limit = Math.min(Number(opts && opts.limit || 50), 100);
  const industries = U.safeParseIndustries(exhibition.industries || '[]');
  let rows;
  if (industries.length) {
    const ph = industries.map(() => '?').join(',');
    rows = d.prepare(`SELECT * FROM companies WHERE industry IN (${ph}) ORDER BY score DESC, id LIMIT ?`).all(...industries, limit);
  } else {
    rows = d.prepare('SELECT * FROM companies ORDER BY score DESC, id LIMIT ?').all(limit);
  }
  return { exhibition_id: exhibition.id, exhibition_name: exhibition.name, source_level: 'E', source_url: exhibition.exhibitor_url, total: rows.length, rows };
}

module.exports = { extract };
