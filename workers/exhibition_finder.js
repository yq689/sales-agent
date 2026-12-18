'use strict';
// Worker 1: 展会发现（文档 §2.1）。从真实展会库按区域/行业/近期筛选。严格排除日韩/东南亚/中国大陆及港澳台。
const { db } = require('../db/database');
const U = require('../lib/utils');

const EXCLUDED_REGIONS = ['japan', 'korea', 'southeast_asia', 'china_mainland', 'china_hk_mo_tw'];
const EXCLUDED_KEYWORDS = /日本|韩国|东南亚|中国大陆|香港|澳门|台湾|japan|korea|singapore|thailand|vietnam|malaysia|hong kong|taiwan/i;

function find(opts) {
  const d = db();
  let rows = d.prepare('SELECT * FROM exhibitions WHERE region_excluded=0').all();
  if (opts.region && opts.region !== 'all') rows = rows.filter(r => r.region === opts.region);
  if (opts.industry && opts.industry !== 'all') rows = rows.filter(r => U.safeParseIndustries(r.industries).indexOf(opts.industry) >= 0);
  rows = rows.filter(r => !EXCLUDED_KEYWORDS.test(r.name + ' ' + r.country));
  // 近期优先：按 start_date 从近到远（未过期优先）
  const today = U.todayStr();
  rows.sort((a, b) => {
    const aFuture = a.start_date >= today ? 0 : 1;
    const bFuture = b.start_date >= today ? 0 : 1;
    return aFuture - bFuture || a.start_date.localeCompare(b.start_date);
  });
  rows.forEach(r => { r.industries_arr = U.safeParseIndustries(r.industries); });
  return { total: rows.length, rows };
}

function pickToday() {
  const found = find({});
  return found.rows[0] || null;
}

module.exports = { find, pickToday, EXCLUDED_REGIONS };
