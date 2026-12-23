'use strict';
// 智能体真实企业数据 → 销氪「新建线索」clueInfo 字段映射
// 严格遵循销氪文档：clueInfo 的 value 必须是 list 结构，单个值用 [value]。
// 真实性红线：只映射真实存在且可溯源的字段；无来源电话不填，绝不编造。
const G = require('../lib/guardrails');

const RECO_LABEL = { strong: '强推荐', attempt: '可尝试', weak: '不建议' };

// 只接受 A–E 级、有来源 URL、格式有效的公开电话
function eligiblePhones(lead) {
  const out = [];
  for (const p of (lead.phones || [])) {
    if (!p || !p.raw_number) continue;
    if (!p.source_url || !String(p.source_url).trim()) continue;
    if (!p.source_level || p.source_level === 'F') continue;
    if (p.verification_status === '冲突待核实') continue;
    const v = G.validatePhone(p.raw_number);
    if (!v.valid) continue;
    out.push({ ...p, normalized: v.normalized, validatedType: v.type });
  }
  return out;
}

function buildRemark(lead, phones) {
  const bits = [];
  bits.push('【来源】销售部智能体（海外展会客源）');
  bits.push('【评分】' + (lead.score || 0) + '分 / ' + (RECO_LABEL[lead.recommendation] || lead.recommendation));
  if (lead.city) bits.push('【城市】' + lead.city);
  if (lead.industry_label) bits.push('【行业】' + lead.industry_label);
  if (lead.recommendation_reason) bits.push('【依据】' + String(lead.recommendation_reason).slice(0, 200));
  if (phones.length) {
    phones.forEach(p => {
      bits.push('【电话来源】' + p.raw_number + ' | ' + p.source_level + '级 | ' + p.source_url);
    });
  } else {
    bits.push('【电话】未公开电话（无A-E级可溯源公开号码，未填写）');
  }
  if (lead.website) bits.push('【官网】' + lead.website);
  if (lead.founded) bits.push('【成立】' + lead.founded);
  if (lead.capital) bits.push('【注册资本】' + lead.capital);
  return bits.join('\n');
}

// 返回 { ok, reason, payload, clueInfo, evidence }
function mapLead(lead, cfg) {
  if (!lead || !lead.name_cn || !String(lead.name_cn).trim()) {
    return { ok: false, reason: '企业名称为空，禁止推送' };
  }
  if (lead.verification_status === 'excluded') {
    return { ok: false, reason: '该企业已被标记为 excluded，禁止推送' };
  }
  const phones = eligiblePhones(lead);
  const landline = phones.find(p => p.validatedType !== '手机');
  const mobile = phones.find(p => p.validatedType === '手机');

  const clueInfo = {
    s_company_name: [String(lead.name_cn).trim()],
    s_clue_name: [String(lead.name_cn).trim()],
    s_clue_source: [cfg.clueSource || '销售部智能体-海外展会客源']
  };
  if (landline) clueInfo.s_telephone = [landline.raw_number];
  if (mobile) clueInfo.s_mobile_phone = [mobile.raw_number];
  if (lead.website) clueInfo.s_website = [String(lead.website).trim()];
  if (lead.address) clueInfo.s_address = [String(lead.address).trim()];
  if (lead.industry_label) clueInfo.s_industry_type = [String(lead.industry_label).trim()];
  clueInfo.s_remark = [buildRemark(lead, phones)];

  const payload = {
    clueInfo,
    wid: Number(cfg.wid),
    pid: Number(cfg.pid),
    typeSea: Number(cfg.typeSea || 3)
  };
  if (cfg.publicSeaId && String(cfg.publicSeaId).trim()) {
    payload.publicSeaId = String(cfg.publicSeaId).trim();
  }
  return {
    ok: true,
    payload,
    clueInfo,
    evidence: {
      phoneCount: phones.length,
      phoneNumbers: phones.map(p => p.raw_number),
      phoneSources: phones.map(p => p.source_url),
      hasWebsite: !!lead.website,
      unmappedFields: ['s_position', 's_gender', 's_birthday', 's_wechat', 's_qq', 's_email', 's_enterprise_scale']
    }
  };
}

module.exports = { mapLead, eligiblePhones, buildRemark };
