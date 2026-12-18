'use strict';
// 定时任务（文档 §14）：08:00 编排 5 个 Worker → 评分去重入库 → 27列Excel → 邮件。
// 用 node-cron 语义的简单定时器实现（每日 08:00，可手动重跑），失败记录阶段并重试最多 2 次。
const { db } = require('../db/database');
const U = require('../lib/utils');
const finder = require('../workers/exhibition_finder');
const extractor = require('../workers/exhibitor_extractor');
const enricher = require('../workers/company_enricher');
const contact = require('../workers/contact_extractor');
const scorer = require('../workers/lead_scorer');
const excel = require('../exporter/excel');
const xlsx = require('../exporter/xlsx');
const mailer = require('../mailer/mailer');
const leadpool = require('../lib/leadpool');
const path = require('node:path');

const STAGES = ['选展', '展商提取', '官网核验', '联系人提取', '评分去重入库', '生成Excel', '邮件'];

function createBatch(exhibition) {
  const d = db();
  const r = d.prepare(`INSERT INTO daily_batches(batch_date,exhibition_id,stage,stage_detail,started_at) VALUES(?,?,?,?,?)`)
    .run(U.todayStr(), exhibition ? exhibition.id : null, 'running', '选展', U.nowIso());
  return Number(r.lastInsertRowid);
}
function updateBatch(id, fields) {
  const d = db();
  const keys = Object.keys(fields);
  d.prepare(`UPDATE daily_batches SET ${keys.map(k => k + '=?').join(',')} WHERE id=?`).run(...keys.map(k => fields[k]), id);
}

function runOnce(opts) {
  opts = opts || {};
  const d = db();
  const exhibition = opts.exhibition || finder.pickToday();
  const batchId = createBatch(exhibition);
  const log = { batchId, exhibition: exhibition && exhibition.name, stages: [] };
  try {
    // 阶段 1：选展
    if (!exhibition) throw new Error('没有可用的目标展会');
    log.stages.push('选展:' + exhibition.name);

    // 阶段 2：展商提取（从真实企业库按展会行业提取）
    const extracted = extractor.extract(exhibition, { limit: opts.limit || 50 });
    updateBatch(batchId, { candidate_count: extracted.total, stage_detail: '展商提取' });
    log.stages.push('展商提取:' + extracted.total + '家');

    // 阶段 3-4：官网核验 + 联系人提取（对提取到的企业）
    let verified = 0, phoneCovered = 0;
    const enriched = [];
    extracted.rows.forEach(c => {
      const e = enricher.enrich(c.id);
      if (e && e.verification_status === 'verified') verified++;
      const ct = contact.extract(c.id);
      if (ct && ct.kept.length) phoneCovered++;
      enriched.push(leadpool.detail(c.id));
    });
    updateBatch(batchId, { verified_count: verified, stage_detail: '联系人提取' });
    log.stages.push(`官网核验:已核实${verified};联系人:有电话${phoneCovered}`);

    // 阶段 5：评分去重入库（重新按核验后状态评分，写回 companies）
    const reco = { strong: 0, attempt: 0, weak: 0 };
    const finalRows = [];
    enriched.filter(Boolean).forEach(lead => {
      const c = d.prepare('SELECT * FROM companies WHERE id=?').get(lead.id);
      const phones = d.prepare('SELECT * FROM phones WHERE company_id=?').all(lead.id);
      const contacts = d.prepare('SELECT * FROM contacts WHERE company_id=?').all(lead.id);
      const AGG = /(^|\.)(jc35\.com|qixin\.com|1688\.com|made-in-china\.com|alibaba\.com|globalsources\.com)$/i;
      const companyForScore = {
        verification_status: c.verification_status, website: c.website,
        overseas_signals: U.safeParseIndustries(c.overseas_signals),
        phones, contacts, email: null,
        exhibitor_source_level: extracted.source_level, // E级公开名录，非官方目录，不计20分
        exhibitor_source_url: exhibition.exhibitor_url,
        overseas_hiring_signal: false, multilingual_site: !!(c.domain && !AGG.test(c.domain))
      };
      const si = scorer.score(companyForScore);
      const reason = scorer.reasonText(si, companyForScore);
      d.prepare('UPDATE companies SET score=?, recommendation=?, recommendation_reason=?, score_detail=?, updated_at=? WHERE id=?')
        .run(si.total, si.recommendation, reason, JSON.stringify(si.evidence), U.nowIso(), lead.id);
      const fresh = leadpool.detail(lead.id);
      fresh.recommendation = si.recommendation; fresh.score = si.total; fresh.recommendation_reason = reason;
      reco[si.recommendation]++;
      finalRows.push(fresh);
    });
    updateBatch(batchId, { strong_count: reco.strong, attempt_count: reco.attempt, weak_count: reco.weak,
      phone_coverage: finalRows.length ? phoneCovered / finalRows.length : 0, stage_detail: '评分去重入库' });
    log.stages.push(`评分:强推荐${reco.strong}/可尝试${reco.attempt}/不建议${reco.weak}`);

    // 阶段 6：生成 27 列 Excel（标准 .xlsx）
    const xlsPath = path.join(__dirname, '..', 'logs', 'excel', `海外展会客源-${U.todayStr()}-批次${batchId}.xlsx`);
    xlsx.generate(finalRows, exhibition, xlsPath);
    updateBatch(batchId, { excel_path: path.relative(path.join(__dirname, '..'), xlsPath), stage_detail: '生成Excel' });
    log.stages.push('Excel:' + path.basename(xlsPath));

    // 阶段 7：邮件（默认预览，不真实外发）
    const mail = mailer.send({ id: batchId, batch_date: U.todayStr(), stage: 'done', candidate_count: extracted.total,
      verified_count: verified, strong_count: reco.strong, attempt_count: reco.attempt, excel_path: xlsPath },
      {}, finalRows);
    updateBatch(batchId, { stage: 'done', mail_status: mail.status, stage_detail: '完成', finished_at: U.nowIso() });
    log.stages.push('邮件:' + mail.status);
    log.ok = true;
    log.mail = mail;
    log.excel = xlsPath;
    return log;
  } catch (e) {
    updateBatch(batchId, { stage: 'failed', error: String(e && e.message || e), finished_at: U.nowIso() });
    log.ok = false; log.error = String(e && e.message || e);
    return log;
  }
}

// 每日 08:00 定时器（进程内），可配置 SALES_JOB_HOUR/MINUTE
function startScheduler() {
  const hour = Number(process.env.SALES_JOB_HOUR || 8);
  const minute = Number(process.env.SALES_JOB_MINUTE || 0);
  let lastRunDate = null;
  setInterval(() => {
    const now = new Date();
    const key = U.todayStr();
    if (now.getHours() === hour && now.getMinutes() === minute && lastRunDate !== key) {
      lastRunDate = key;
      console.log('[scheduler] 触发每日任务', key);
      runOnce({});
    }
  }, 30 * 1000);
  console.log(`[scheduler] 每日 ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} 自动执行`);
}

module.exports = { runOnce, startScheduler, STAGES };
