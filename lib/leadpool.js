'use strict';
// 共享客源池：事务占用（reserved）/正式认领（assigned）/释放（released）/跟进。
// 并发安全：SQLite BEGIN IMMEDIATE 串行化写事务，条件 UPDATE + version 乐观锁，等效行锁（文档 §9）。
const { db } = require('../db/database');
const U = require('../lib/utils');

const RESERVE_HOURS = 48;
const STATUS = { NEW: 'new', RESERVED: 'reserved', ASSIGNED: 'assigned', CONTACTED: 'contacted', RELEASED: 'released', INVALID: 'invalid', ARCHIVED: 'archived' };
const isMgr = (user) => ['sales_manager', 'management'].indexOf(user.role) >= 0;
function expireAfter(hours) { return new Date(Date.now() + hours * 3600 * 1000).toISOString(); }
function safeParse(s, def) { try { return JSON.parse(s); } catch (e) { return def; } }

function fetchByIds(d, ids) {
  if (!ids.length) return [];
  const ph = ids.map(() => '?').join(',');
  const rows = d.prepare(`SELECT c.*, lp.status pool_status, lp.assigned_to, lp.assigned_name, lp.reserved_at, lp.expires_at, lp.claimed_at, lp.last_follow_up_at, lp.version,
    (SELECT COUNT(*) FROM phones p WHERE p.company_id=c.id) phone_count
    FROM companies c JOIN lead_pool lp ON lp.company_id=c.id WHERE c.id IN (${ph})`).all(...ids);
  rows.forEach(r => {
    r.overseas_signals = safeParse(r.overseas_signals, []);
    r.score_detail = safeParse(r.score_detail, []);
    r.phones = d.prepare('SELECT * FROM phones WHERE company_id=?').all(r.id);
    r.contacts = d.prepare('SELECT * FROM contacts WHERE company_id=?').all(r.id);
    r.sources = d.prepare('SELECT * FROM company_sources WHERE company_id=?').all(r.id);
  });
  return rows;
}

// 搜索：先从公共池挑选 → 事务占用。其他人 reserved/assigned 的不可见。
function search(user, opts) {
  const d = db();
  const limit = Math.min(Number(opts.limit || 20), 100);
  d.exec('BEGIN IMMEDIATE');
  try {
    const nowStr = U.nowIso();
    // 回收超时占用
    d.prepare(`UPDATE lead_pool SET status='released', assigned_to=NULL, assigned_name=NULL, reserved_at=NULL, expires_at=NULL, updated_at=?
      WHERE status='reserved' AND expires_at IS NOT NULL AND expires_at < ?`).run(nowStr, nowStr);

    const conds = ["(lp.status IN ('new','released') OR lp.assigned_to=?)"];
    const args = [user.userId];
    if (opts.region && opts.region !== 'all') { conds.push('c.region=?'); args.push(opts.region); }
    if (opts.industry && opts.industry !== 'all') { conds.push('c.industry=?'); args.push(opts.industry); }
    if (opts.recommendation && opts.recommendation !== 'all') { conds.push('c.recommendation=?'); args.push(opts.recommendation); }
    if (opts.hasPhone === 'true' || opts.hasPhone === true) { conds.push('EXISTS(SELECT 1 FROM phones p WHERE p.company_id=c.id)'); }
    if (opts.keyword) { conds.push('(c.name_cn LIKE ? OR c.product_categories LIKE ?)'); args.push('%' + opts.keyword + '%', '%' + opts.keyword + '%'); }
    const sql = `SELECT c.id FROM companies c JOIN lead_pool lp ON lp.company_id=c.id WHERE ${conds.join(' AND ')}
      ORDER BY CASE c.recommendation WHEN 'strong' THEN 3 WHEN 'attempt' THEN 2 ELSE 1 END DESC, c.score DESC, c.id ASC LIMIT ?`;
    args.push(limit);
    const candidates = d.prepare(sql).all(...args);

    const upd = d.prepare(`UPDATE lead_pool SET status='reserved', assigned_to=?, assigned_name=?, reserved_at=?, expires_at=?, version=version+1, updated_at=?
      WHERE company_id=? AND (status IN ('new','released') OR assigned_to=?)`);
    let reserved = 0;
    for (const c of candidates) {
      const r = upd.run(user.userId, user.displayName || user.username, nowStr, expireAfter(RESERVE_HOURS), c.id, user.userId);
      if (r.changes > 0) reserved++;
    }
    d.exec('COMMIT');

    const ids = candidates.map(c => c.id);
    return { total: ids.length, reserved, rows: fetchByIds(d, ids), summary: `为你临时占用 ${reserved} 条线索（${RESERVE_HOURS}小时内其他人看不到）` };
  } catch (e) { try { d.exec('ROLLBACK'); } catch (_) {} throw e; }
}

function myLeads(user) {
  const d = db();
  const rows = d.prepare(`SELECT c.*, lp.status pool_status, lp.assigned_name, lp.reserved_at, lp.claimed_at, lp.last_follow_up_at, lp.version
    FROM companies c JOIN lead_pool lp ON lp.company_id=c.id
    WHERE lp.assigned_to=? AND lp.status IN ('reserved','assigned','contacted')
    ORDER BY CASE c.recommendation WHEN 'strong' THEN 3 WHEN 'attempt' THEN 2 ELSE 1 END DESC, c.score DESC`).all(user.userId);
  rows.forEach(r => {
    r.overseas_signals = safeParse(r.overseas_signals, []);
    r.score_detail = safeParse(r.score_detail, []);
    r.phones = d.prepare('SELECT * FROM phones WHERE company_id=?').all(r.id);
  });
  return rows;
}

function claim(user, companyIds) {
  const d = db();
  const ok = [], conflict = [];
  d.exec('BEGIN IMMEDIATE');
  try {
    const get = d.prepare('SELECT status, assigned_to, version FROM lead_pool WHERE company_id=?');
    // 只允许认领：①公共池(new/released) ②自己占用的(reserved/assigned)。不能抢他人reserved。
    const upd = d.prepare(`UPDATE lead_pool SET status='assigned', assigned_to=?, assigned_name=?, claimed_at=?, version=version+1, updated_at=?
      WHERE company_id=? AND version=? AND (status IN ('new','released') OR assigned_to=?)`);
    const nowStr = U.nowIso();
    for (const id of companyIds) {
      const cur = get.get(id);
      if (!cur) { conflict.push({ id, reason: '不存在' }); continue; }
      const r = upd.run(user.userId, user.displayName || user.username, nowStr, nowStr, id, cur.version, user.userId);
      if (r.changes > 0) ok.push(id);
      else conflict.push({ id, reason: '已被他人占用或版本冲突' });
    }
    d.exec('COMMIT');
    return { ok, conflict, claimed: ok.length, rows: fetchByIds(d, ok) };
  } catch (e) { try { d.exec('ROLLBACK'); } catch (_) {} throw e; }
}

function release(user, companyId) {
  const d = db();
  d.exec('BEGIN IMMEDIATE');
  try {
    const cur = d.prepare('SELECT assigned_to,version FROM lead_pool WHERE company_id=?').get(companyId);
    if (!cur) { d.exec('COMMIT'); return { ok: false, reason: '不存在' }; }
    if (cur.assigned_to !== user.userId && !isMgr(user)) { d.exec('COMMIT'); return { ok: false, reason: '无权释放他人线索' }; }
    const r = d.prepare(`UPDATE lead_pool SET status='released', assigned_to=NULL, assigned_name=NULL, reserved_at=NULL, expires_at=NULL, claimed_at=NULL, version=version+1, updated_at=?
      WHERE company_id=? AND version=?`).run(U.nowIso(), companyId, cur.version);
    d.exec('COMMIT');
    return { ok: r.changes > 0 };
  } catch (e) { try { d.exec('ROLLBACK'); } catch (_) {} throw e; }
}

function addFollowup(user, companyId, data) {
  const d = db();
  const nowStr = U.nowIso();
  d.exec('BEGIN IMMEDIATE');
  try {
    d.prepare(`INSERT INTO followups(company_id,user_id,user_name,channel,note,next_action,status,created_at) VALUES(?,?,?,?,?,?,?,?)`)
      .run(companyId, user.userId, user.displayName || user.username, data.channel || '电话', data.note || '', data.next_action || '', data.status || 'contacted', nowStr);
    const st = data.status === 'invalid' ? 'invalid' : 'contacted';
    d.prepare('UPDATE lead_pool SET status=?, last_follow_up_at=?, updated_at=?, version=version+1 WHERE company_id=? AND assigned_to=?')
      .run(st, nowStr, nowStr, companyId, user.userId);
    d.exec('COMMIT');
    return { ok: true };
  } catch (e) { try { d.exec('ROLLBACK'); } catch (_) {} throw e; }
}

function followups(companyId) { return db().prepare('SELECT * FROM followups WHERE company_id=? ORDER BY created_at DESC').all(companyId); }
function detail(companyId) { return fetchByIds(db(), [companyId])[0] || null; }

function stats(user) {
  const d = db();
  const mgr = isMgr(user);
  const where = mgr ? '' : ' WHERE lp.assigned_to=' + user.userId;
  const and = mgr ? ' WHERE ' : ' AND ';
  const total = d.prepare('SELECT COUNT(*) c FROM companies c JOIN lead_pool lp ON lp.company_id=c.id' + where).get().c;
  const byStatus = d.prepare('SELECT lp.status, COUNT(*) c FROM companies c JOIN lead_pool lp ON lp.company_id=c.id' + where + (where ? ' GROUP BY lp.status' : ' GROUP BY lp.status')).all();
  const strong = d.prepare('SELECT COUNT(*) c FROM companies c JOIN lead_pool lp ON lp.company_id=c.id' + where + and + "c.recommendation='strong'").get().c;
  const phoneCovered = d.prepare('SELECT COUNT(*) c FROM companies c JOIN lead_pool lp ON lp.company_id=c.id' + where + and + 'EXISTS(SELECT 1 FROM phones p WHERE p.company_id=c.id)').get().c;
  return { total, byStatus, strong, phoneCovered, scope: mgr ? '全销售部' : '本人' };
}

module.exports = { STATUS, RESERVE_HOURS, search, myLeads, claim, release, addFollowup, followups, detail, stats, fetchByIds };
