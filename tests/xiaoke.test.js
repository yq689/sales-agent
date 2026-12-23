'use strict';
// 销氪接入模块验收测试（不依赖真实销氪凭据，不向外部发送任何请求）
const assert = require('node:assert');
const { db } = require('../db/database');
const cfg = require('../xiaoke/config');
const mapper = require('../xiaoke/mapper');
const sync = require('../xiaoke/sync');
const client = require('../xiaoke/client');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' | ' + extra : '')); }
}

(async function main() {
console.log('=== 销氪接入模块验收 ===');

// 1. 配置状态
const st = cfg.status();
ok('配置状态包含接口地址与鉴权模式', st.endpoint === 'https://api.oem.xiaoke.cn/api/services/1_0/rest/clue/create' && !!st.authMode);
ok('状态脱敏，不返回 accessToken 明文', !('accessToken' in st));

// 2. 请求构造
const fakeCfg = { ...cfg.DEFAULTS, pid: 123456, wid: 100001, accessToken: 'TEST_TOKEN_NOT_REAL' };
const req = client.buildRequest(fakeCfg, { clueInfo: {}, pid: 123456, wid: 100001, typeSea: 3 });
ok('accesstoken_query 模式在 URL 附带 accesstoken', req.url.searchParams.get('accesstoken') === 'TEST_TOKEN_NOT_REAL');
const bearerCfg = { ...fakeCfg, authMode: 'bearer' };
ok('bearer 模式写入 Authorization 头', client.buildRequest(bearerCfg, {}).headers.Authorization === 'Bearer TEST_TOKEN_NOT_REAL');

// 3. 字段映射
const d = db();
const leadWithPhone = d.prepare(`SELECT c.* FROM companies c
  WHERE EXISTS(SELECT 1 FROM phones p WHERE p.company_id=c.id AND p.source_url!='' AND p.source_level IN ('A','B','C','D','E'))
  ORDER BY c.score DESC LIMIT 1`).get();
assert(leadWithPhone, '应存在带真实电话的企业');
const full = require('../lib/leadpool').fetchByIds(d, [leadWithPhone.id])[0];
const mapped = mapper.mapLead(full, fakeCfg);
ok('映射成功且 payload 结构符合文档', mapped.ok && mapped.payload.clueInfo && mapped.payload.pid === 123456 && mapped.payload.wid === 100001 && mapped.payload.typeSea === 3);
ok('clueInfo 所有 value 均为 list 结构', Object.values(mapped.payload.clueInfo).every(v => Array.isArray(v)));
ok('包含真实企业名与线索来源', mapped.payload.clueInfo.s_company_name[0] === full.name_cn && !!mapped.payload.clueInfo.s_clue_source[0]);
ok('备注包含评分、电话来源与真实性说明', /【评分】/.test(mapped.payload.clueInfo.s_remark[0]) && /【电话来源】|未公开电话/.test(mapped.payload.clueInfo.s_remark[0]));
ok('电话映射带来源证据', mapped.evidence.phoneCount > 0 && mapped.evidence.phoneSources.every(u => u && u.startsWith('http')));
ok('不编造联系人/性别/生日等字段', ['s_position', 's_gender', 's_birthday', 's_wechat', 's_qq', 's_email'].every(k => !(k in mapped.payload.clueInfo)));

// 4. 无来源电话 / excluded 拦截
const noPhone = mapper.mapLead({
  name_cn: '测试无电话企业', verification_status: 'site_verified',
  phones: [{ raw_number: '0755-12345678', source_url: '', source_level: 'B' }]
}, fakeCfg);
ok('无来源URL的电话不进入映射', noPhone.ok && !noPhone.payload.clueInfo.s_telephone && !noPhone.payload.clueInfo.s_mobile_phone);
ok('无电话时备注明确标注未公开电话', /未公开电话/.test(noPhone.payload.clueInfo.s_remark[0]));
const excluded = mapper.mapLead({ name_cn: '测试排除企业', verification_status: 'excluded', phones: [] }, fakeCfg);
ok('excluded 企业禁止推送', !excluded.ok);

// 5. 候选与预览
const cands = sync.candidates({ limit: 5 });
ok('候选线索均带 A-E 级可溯源电话', cands.length > 0 && cands.every(l => l.phones.some(p => p.source_url && ['A','B','C','D','E'].includes(p.source_level))));
const pv = sync.preview({ limit: 3 });
ok('预览返回字段映射且不发送请求', pv.ok && pv.total === 3 && pv.items.every(x => x.clueInfo && Object.values(x.clueInfo).every(v => Array.isArray(v))));

// 6. 真实推送保护（未配置时拒绝）
const realSync = await sync.sync({ limit: 1, confirm: true });
ok('未配置完整凭据时真实推送被拒绝', realSync && realSync.code === 'NOT_CONFIGURED');

// 7. 幂等与日志
d.prepare("DELETE FROM xiaoke_sync_log WHERE company_id=?").run(full.id);
d.prepare("INSERT INTO xiaoke_sync_log(company_id,company_name,clue_key,status,dry_run,payload_json,response_json,error,operator,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
  .run(full.id, full.name_cn, 'TEST_KEY_001', 'success', 0, '{}', '{}', null, 'test', new Date().toISOString());
const after = sync.candidates({ limit: 200, companyIds: [full.id] });
ok('已成功同步的企业不再进入候选（幂等）', after.length === 0);
d.prepare("DELETE FROM xiaoke_sync_log WHERE company_id=?").run(full.id);
ok('同步日志可查询', Array.isArray(sync.logs(10)) && typeof sync.stats().success === 'number');

console.log(`\n结果：总计 ${pass + fail} 项，通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
