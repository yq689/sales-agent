'use strict';
const crypto = require('node:crypto');

function nowIso() { return new Date().toISOString(); }
function todayStr() { return new Date().toISOString().slice(0, 10); }
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function id(prefix, s) { return (prefix || 'ID') + '-' + sha256(s).slice(0, 12).toUpperCase(); }

function normalizeDomain(url) {
  if (!url) return '';
  try {
    const u = new URL(url.startsWith('http') ? url : 'https://' + url);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch (e) { return String(url).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]; }
}

function normalizeName(s) {
  return String(s || '').toLowerCase().replace(/[\s（）()·•.,，。\-_有限公司股份有限责任]/g, '').trim();
}

// 五大目标行业 + 补充类目映射。仅基于真实 cat/name/products 关键词，不臆测。
const INDUSTRY_MAP = [
  { key: 'medical', label: '医疗', re: /医疗|医械|医药|health|medical|hospital|诊断|康复|生物/i },
  { key: 'robot', label: '机器人', re: /机器人|robot|自动化|automation|伺服|减速机|机器视觉/i },
  { key: 'energy', label: '能源', re: /能源|光伏|储能|锂电|电池|太阳能|新能源|电力|energy|solar|battery/i },
  { key: 'tech', label: '科技', re: /电子|科技|半导体|芯片|电路|电子元件|通信|智能|tech|electronic|semiconductor|PCB/i },
  { key: 'heavy', label: '重工', re: /机械|设备|装备|重工|机床|工程|矿山|铸造|液压|machinery|equipment/i }
];
const EXTRA_MAP = [
  { key: 'logistics', label: '物流货代', re: /货代|物流|进出口贸易|货运|supply chain|logistics|freight/i },
  { key: 'consumer', label: '家居服装食品', re: /家居|家具|服装|服饰|食品|饮料|日用|furniture|garment|food/i }
];

function inferIndustry(row) {
  const text = [row.cat, row.name, row.products, row.keywords].filter(Boolean).join(' ');
  for (const m of INDUSTRY_MAP) if (m.re.test(text)) return { key: m.key, label: m.label, group: 'target' };
  // 进出口/货代按名字里的行业词再判一次，否则归物流货代
  for (const m of EXTRA_MAP) if (m.re.test(text)) return { key: m.key, label: m.label, group: 'extra' };
  return { key: 'other', label: '其他', group: 'extra' };
}

function detectOverseasSignals(row) {
  const text = [row.cat, row.name, row.products, row.keywords, row.url].filter(Boolean).join(' ');
  const hits = [];
  if (/进出口|出口|import|export|外贸/i.test(text)) hits.push('进出口业务');
  if (/海外|国际|overseas|global|international|worldwide/i.test(text)) hits.push('海外/国际业务');
  if (/海外仓|overseas warehouse| distributor|代理|分销/i.test(text)) hits.push('海外仓/分销');
  if (/展会|exhibition|expo|trade show|参展/i.test(text)) hits.push('展会信号');
  return hits;
}

function isChinaCity(city) { return !!city; }
function safeParseIndustries(s) { try { return JSON.parse(s); } catch (e) { return []; } }
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

module.exports = { nowIso, todayStr, sha256, id, normalizeDomain, normalizeName, inferIndustry, detectOverseasSignals, isChinaCity, safeParseIndustries, esc };
