'use strict';
// 精准度评分：文档 §7，8 项证据，总分 100，同一来源不重复加分。
const { enforceRecommendation, phoneEligibleForStrong } = require('../lib/guardrails');

const RULES = [
  { key: 'official_exhibitor', label: '官方展商目录中国企业', points: 20 },
  { key: 'trade_evidence', label: '进出口/海关/年报出口证据', points: 25 },
  { key: 'site_overseas', label: '官网明确海外市场或出口', points: 20 },
  { key: 'overseas_presence', label: '海外展会/海外仓/海外分公司', points: 15 },
  { key: 'overseas_hiring', label: '国际销售/海外岗位招聘', points: 15 },
  { key: 'multilingual_site', label: '海外多语言官网', points: 5 },
  { key: 'public_contact', label: '公开商务电话/邮箱', points: 10 },
  { key: 'decision_maker', label: 'CEO/Export Manager/国际业务负责人', points: 15 }
];

function score(company) {
  const signals = company.overseas_signals || [];
  const has = (s) => signals.indexOf(s) >= 0;
  const evidence = [];
  const add = (key, ok, note) => {
    const r = RULES.find(x => x.key === key);
    evidence.push({ key, label: r.label, points: ok ? r.points : 0, evidence: note || (ok ? '有据可查' : '无证据，不计分') });
  };

  // 1. 官方展商目录：仅当 company.exhibitor_source_level=A 且来自官方目录
  add('official_exhibitor', company.exhibitor_source_level === 'A' && !!company.exhibitor_source_url,
    company.exhibitor_source_level === 'A' ? '来自展会官方展商目录' : '非官方展商目录来源，不计分');

  // 2. 进出口/出口证据
  add('trade_evidence', has('进出口业务'),
    has('进出口业务') ? '经营范围/品类命中进出口' : '无公开进出口证据');

  // 3. 官网明确海外市场
  add('site_overseas', has('海外/国际业务'),
    has('海外/国际业务') ? '官网公开信息命中海外/国际业务' : '官网未明确海外市场');

  // 4. 海外展会/仓/分公司
  add('overseas_presence', has('展会信号') || has('海外仓/分销'),
    (has('展会信号') || has('海外仓/分销')) ? '命中展会/海外仓/分销信号' : '无海外据点/展会记录');

  // 5. 海外岗位招聘（本次数据源无招聘信号，默认不计分）
  add('overseas_hiring', !!company.overseas_hiring_signal,
    company.overseas_hiring_signal ? '命中国际销售/海外岗位' : '未获取到公开海外招聘信号');

  // 6. 多语言官网（真实数据有 url 即英文/双语可访问时给分，保守处理：仅当明确标记）
  add('multilingual_site', !!company.multilingual_site,
    company.multilingual_site ? '官网有多语言版本证据' : '未核实多语言官网');

  // 7. 公开商务电话/邮箱（B级及以上来源电话即可；F级仅发现用途不计分）
  const goodPhone = (company.phones || []).some(p => p.phone && p.source_level && p.source_level !== 'F' && p.source_url) || !!company.email;
  add('public_contact', goodPhone,
    goodPhone ? '有可溯源公开电话/邮箱（来源等级B–E）' : '无可溯源公开联系方式');

  // 8. 决策人
  add('decision_maker', (company.contacts || []).some(c => /CEO|Founder|President|总经理|Export|国际业务|海外销售/i.test(c.title_raw || '')),
    (company.contacts || []).length ? '存在决策人级别公开联系人' : '无公开决策人信息');

  const total = evidence.reduce((s, e) => s + e.points, 0);
  const ctx = {
    verificationStatus: company.verification_status,
    website: company.website,
    phones: company.phones || [],
    contacts: company.contacts || [],
    evidenceCount: evidence.filter(e => e.points > 0).length
  };
  const enforced = enforceRecommendation(total, ctx);

  return {
    total,
    recommendation: enforced.recommendation,
    downgradeReasons: enforced.downgradeReasons,
    evidence
  };
}

function reasonText(scoreInfo, company) {
  const positives = scoreInfo.evidence.filter(e => e.points > 0);
  const parts = positives.map(e => e.evidence);
  if (scoreInfo.downgradeReasons.length) parts.push(...scoreInfo.downgradeReasons);
  const labelMap = { strong: '强推荐', attempt: '可尝试', weak: '不建议' };
  return labelMap[scoreInfo.recommendation] + '：' + (parts.join('；') || '证据不足');
}

module.exports = { score, reasonText, RULES };
