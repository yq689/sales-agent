'use strict';
// 真实性护栏 (Guardrails)：贯穿全系统，违反即拒绝，不进入线索池。
// 依据文档 §4.3 禁止来源、§5 企业核验、§6 电话采集规则、§7 推荐限制。

const SOURCE_LEVELS = {
  A: '展会官方展商目录/手册/App',
  B: '企业官网公开页面',
  C: '企业公开 PDF/年报/新闻稿',
  D: '行业协会/贸促会/政府名单',
  E: '公开 B2B 平台或公开目录',
  F: '搜索线索（仅用于发现，不作电话依据）'
};

// 电话格式基本校验：过滤 0000/123456/短号/纯重复数字
function validatePhone(raw) {
  if (!raw) return { valid: false, reason: '号码为空' };
  const s = String(raw).replace(/[\s\-()（）]/g, '');
  if (!/^\+?[\d]{6,15}$/.test(s)) return { valid: false, reason: '格式异常' };
  const digits = s.replace(/^\+/, '');
  if (/^0+$/.test(digits) || /^123456$/.test(digits) || /^(\d)\1{5,}$/.test(digits)) {
    return { valid: false, reason: '明显无效号码' };
  }
  if (digits.length < 7) return { valid: false, reason: '位数过短' };
  let type = '总机';
  if (/^1[3-9]\d{9}$/.test(digits)) type = '手机';
  else if (/^(400|800)/.test(digits)) type = '客服热线';
  else if (/^86/.test(digits) && digits.length > 12) type = '总机';
  return { valid: true, normalized: '+' + (digits.startsWith('86') ? digits : '86' + digits), type };
}

// 一条电话记录是否可用于"强推荐"依据：来源等级不能是 F/未公开，必须可溯源
function phoneEligibleForStrong(phone) {
  if (!phone || !phone.phone) return false;
  if (phone.source_level === 'F' || !phone.source_level) return false;
  if (!phone.source_url) return false;
  if (phone.verification_status === '冲突待核实') return false;
  return true;
}

// 强推荐的硬性门槛（文档 §7）
function enforceRecommendation(score, ctx) {
  let rec = score >= 70 ? 'strong' : score >= 45 ? 'attempt' : 'weak';
  const reasons = [];
  if (ctx.verificationStatus !== 'verified' && rec === 'strong') {
    rec = 'attempt'; reasons.push('企业身份未核实，最高不高于「可尝试」');
  }
  const strongPhone = (ctx.phones || []).some(phoneEligibleForStrong);
  if (!strongPhone && rec === 'strong') {
    rec = 'attempt'; reasons.push('无 A–E 级可溯源公开电话，最高不高于「可尝试」');
  }
  if (!ctx.website && !(ctx.phones || []).length && !(ctx.contacts || []).length && rec === 'strong') {
    rec = 'attempt'; reasons.push('无官网/联系人/公开电话，不得强推荐');
  }
  if (ctx.evidenceCount < 2 && rec === 'strong') {
    rec = 'attempt'; reasons.push('推荐理由不足两条可验证证据');
  }
  return { recommendation: rec, downgradeReasons: reasons };
}

// 聚合平台/黄页域名：不能作为企业唯一键（同一平台下上千家不同企业）
const AGGREGATOR_DOMAINS = /(^|\.)(jc35\.com|qixin\.com|1688\.com|made-in-china\.com|alibaba\.com|globalsources\.com|cn\.chinabgao\.com|china\.cn|biz72\.com|51sole\.com|atobo\.com|qy6\.com|b2b168\.com|gongchang\.com)$/i;

// 企业去重键：独立官网域名 > 标准化公司名（聚合平台域名回退到公司名）
function dedupeKey(row) {
  const domain = row.normalizedDomain || row.domain || '';
  if (domain && !AGGREGATOR_DOMAINS.test(domain)) return 'D:' + domain;
  const n = row.normalizeName ? row.normalizeName(row.name) : String(row.name || '').toLowerCase();
  return 'N:' + n;
}

module.exports = { SOURCE_LEVELS, validatePhone, phoneEligibleForStrong, enforceRecommendation, dedupeKey };
