'use strict';
// 验收测试：真实性护栏、评分、27列、双账号并发隔离、批次。
let pass = 0, fail = 0;
function ok(name, cond, extra) { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra || ''); } }

const { db, hashPwd } = require('../db/database');
const G = require('../lib/guardrails');
const U = require('../lib/utils');
const scorer = require('../workers/lead_scorer');
const excel = require('../exporter/excel');
const leadpool = require('../lib/leadpool');
const auth = require('../lib/auth');
const scheduler = require('../scheduler/daily_job');

const d = db();
console.log('\n=== A. 数据与真实性护栏 ===');
ok('企业数=1728', d.prepare('SELECT COUNT(*) c FROM companies').get().c === 1728);
const phoneCompanyCount = d.prepare('SELECT COUNT(DISTINCT company_id) c FROM phones').get().c;
ok('约290家企业有真实电话（实际' + phoneCompanyCount + '）', phoneCompanyCount >= 289);
ok('6个真实展会', d.prepare('SELECT COUNT(*) c FROM exhibitions').get().c === 6);
ok('展会均非排除区域', d.prepare("SELECT COUNT(*) c FROM exhibitions WHERE region IN ('japan','korea','southeast_asia','china_mainland','china_hk_mo_tw') OR region_excluded=1").get().c === 0);
const badPhone = G.validatePhone('0000000'); ok('无效号码0000000被拦截', badPhone.valid === false);
const goodPhone = G.validatePhone('0755-26722811'); ok('真实总机格式校验通过', goodPhone.valid === true && goodPhone.type === '总机');
const mobile = G.validatePhone('13006677728'); ok('手机号识别为手机类型', mobile.valid === true && mobile.type === '手机');
ok('F级电话不可用于强推荐', G.phoneEligibleForStrong({ phone: '0755-26722811', source_level: 'F', source_url: 'x' }) === false);
ok('B级可溯源电话可用于强推荐', G.phoneEligibleForStrong({ phone: '0755-26722811', source_level: 'B', source_url: 'https://x.com' }) === true);
const allPhones = d.prepare('SELECT * FROM phones').all();
ok('所有电话都有来源等级', allPhones.every(p => p.source_level));
ok('所有电话都有来源URL', allPhones.every(p => p.source_url));

console.log('\n=== B. 评分与推荐限制 ===');
const sample = d.prepare('SELECT * FROM companies ORDER BY score DESC LIMIT 1').get();
ok('评分在0-100范围', sample.score >= 0 && sample.score <= 100, 'score=' + sample.score);
const weak = d.prepare("SELECT * FROM companies WHERE recommendation='weak' LIMIT 1").get();
ok('存在不建议线索（真实反映证据不足）', !!weak);
const attempt = d.prepare("SELECT * FROM companies WHERE recommendation='attempt' LIMIT 1").get();
ok('存在可尝试线索', !!attempt);
const downgrade = G.enforceRecommendation(85, { verificationStatus: 'candidate', website: '', phones: [], contacts: [], evidenceCount: 3 });
ok('未核实+无联系方式时强推荐被降级', downgrade.recommendation !== 'strong', JSON.stringify(downgrade));

console.log('\n=== C. 27列Excel ===');
ok('Excel表头正好27列', excel.HEADERS.length === 27);
const mustHave = ['生成日期', '展会名称', '公司中文名', '企业总机', '电话可信等级', '来源链接', '推荐等级与理由'];
ok('关键列齐全', mustHave.every(h => excel.HEADERS.indexOf(h) >= 0));
const phoneRow = excel.toRow({ name_cn: '测试公司', city: '深圳', industry_label: '重工', phones: [{ phone: '0755-26722811', phone_type: '总机', source_level: 'B', verification_status: '来源确认' }], sources: [{ source_url: 'https://x.com' }], recommendation: 'attempt', recommendation_reason: '有据' }, null, '2026-12-18');
ok('27列行数据生成正确', phoneRow.length === 27 && phoneRow[19] === '0755-26722811');
const noPhoneRow = excel.toRow({ name_cn: '无电话公司', phones: [], sources: [], recommendation: 'weak' }, null, '2026-12-18');
ok('无电话时标注未公开电话不编造', noPhoneRow[19] === '未公开电话');

console.log('\n=== D. 双账号并发隔离（文档 §16 核心验收）===');
// 取两家公司做隔离测试，先确保释放
const cs = d.prepare('SELECT id FROM companies ORDER BY id LIMIT 2').all();
d.prepare("UPDATE lead_pool SET status='released', assigned_to=NULL, assigned_name=NULL, reserved_at=NULL, claimed_at=NULL, expires_at=NULL, version=version+1, updated_at=? WHERE company_id IN (?,?)").run(U.nowIso(), cs[0].id, cs[1].id);
const uA = d.prepare("SELECT * FROM users WHERE username='sales01'").get();
const uB = d.prepare("SELECT * FROM users WHERE username='sales02'").get();
const userA = { userId: uA.id, username: uA.username, role: uA.role, displayName: uA.display_name, permissions: auth.ROLE_PERMISSIONS[uA.role] };
const userB = { userId: uB.id, username: uB.username, role: uB.role, displayName: uB.display_name, permissions: auth.ROLE_PERMISSIONS[uB.role] };
// A 认领第一家公司
const claimA = leadpool.claim(userA, [cs[0].id]);
ok('A成功认领公司1', claimA.claimed === 1);
// B 搜索：不应看到 A 认领的公司
const searchB = leadpool.search(userB, { limit: 100 });
ok('B搜索看不到A认领的公司（隔离）', !searchB.rows.some(r => r.id === cs[0].id));
// B 直接认领 A 的公司：应冲突失败
const claimB = leadpool.claim(userB, [cs[0].id]);
ok('B直接认领A的公司失败（并发保护）', claimB.claimed === 0 && claimB.conflict.length === 1);
// A 释放后 B 可见
leadpool.release(userA, cs[0].id);
// 释放后该公司为released，B搜索应能看到
const searchB2 = leadpool.search(userB, { limit: 100 });
ok('A释放后B可搜索到该公司', searchB2.rows.some(r => r.id === cs[0].id));
// 销售不能看管理部审计
ok('销售专员无审计权限', !auth.requirePermission(userA, 'sales.audit.view'));
ok('管理部有审计权限', auth.requirePermission({ permissions: auth.ROLE_PERMISSIONS.management }, 'sales.audit.view'));

console.log('\n=== E. 定时批次 ===');
const log = scheduler.runOnce({ limit: 10 });
ok('定时任务执行成功', log.ok === true, log.error);
ok('批次记录了候选数', log.stages.some(s => s.indexOf('展商提取') >= 0) && log.stages.length >= 6);
const last = d.prepare('SELECT * FROM daily_batches ORDER BY id DESC LIMIT 1').get();
ok('批次状态为done', last.stage === 'done');
ok('批次生成Excel路径', !!last.excel_path);
ok('邮件标记preview_only（未伪造发送）', last.mail_status === 'preview_only');

console.log(`\n=== 结果：总计 ${pass + fail} 项，通过 ${pass} 项，失败 ${fail} 项 ===\n`);
process.exit(fail > 0 ? 1 : 0);
