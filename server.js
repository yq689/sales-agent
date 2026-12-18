'use strict';
// 销售部智能体（海外展会客源）统一 HTTP 服务。零外部依赖，Node 内置 http + node:sqlite。
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { seedAll, db } = require('./db/database');
const U = require('./lib/utils');
const auth = require('./lib/auth');
const leadpool = require('./lib/leadpool');
const agentApi = require('./lib/agent_api');
const excel = require('./exporter/excel');
const xlsx = require('./exporter/xlsx');
const scheduler = require('./scheduler/daily_job');
const finder = require('./workers/exhibition_finder');

const PORT = Number(process.env.PORT || 3010);
const ROOT = __dirname;
const FRONTEND = path.join(ROOT, 'frontend');

seedAll();

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
  res.end(JSON.stringify(obj));
}
function sendFile(res, file) {
  if (!fs.existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
  const ext = path.extname(file);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}
function body(req) {
  return new Promise(resolve => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { resolve({}); } });
  });
}
function qparams(parsed) { return parsed.query || {}; }

function audit(actor, action, target, detail) {
  try { db().prepare('INSERT INTO audit(actor,action,target,detail,created_at) VALUES(?,?,?,?,?)').run(actor, action, target, detail || '', U.nowIso()); } catch (e) {}
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, 'http://localhost');
  const p = parsed.pathname;
  const q = qparams(parsed);
  if (req.method === 'OPTIONS') { sendJson(res, 200, { ok: true }); return; }

  try {
    // ===== 健康检查 / Agent 注册（无需登录）=====
    if (p === '/api/health') return sendJson(res, 200, agentApi.health());
    if (p === '/api/agent/sales/registry') return sendJson(res, 200, { ok: true, registry: agentApi.REGISTRY });
    if (p === '/api/agent/sales/capabilities') return sendJson(res, 200, { ok: true, capabilities: agentApi.CAPABILITIES });
    if (p === '/api/agent/sales/dashboard') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      return sendJson(res, 200, agentApi.dashboard());
    }

    // ===== 登录 =====
    if (p === '/api/auth/login' && req.method === 'POST') {
      const b = await body(req);
      const r = auth.login(String(b.username || ''), String(b.password || ''));
      if (!r) return sendJson(res, 401, { ok: false, code: 'BAD_CREDENTIALS', message: '用户名或密码错误' });
      audit(r.user.username, 'login', '', '本地登录');
      return sendJson(res, 200, { ok: true, ...r });
    }
    if (p === '/api/auth/me') {
      const id = auth.identity(req);
      return sendJson(res, 200, { ok: !!id, user: id });
    }

    // ===== 展会发现 =====
    if (p === '/api/v1/sales/exhibitions') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      return sendJson(res, 200, finder.find({ region: q.region, industry: q.industry }));
    }

    // ===== 共享线索池（文档 §11）=====
    if (p === '/api/v1/sales/lead-pool/search' && req.method === 'POST') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      const b = await body(req);
      // 从 query 或 body 取参数（兼容 GET 调试）
      const opts = Object.assign({}, q, b);
      const r = leadpool.search(id, opts);
      audit(id.username, 'lead.search', '', JSON.stringify({ filters: { region: opts.region, industry: opts.industry, recommendation: opts.recommendation }, reserved: r.reserved }));
      return sendJson(res, 200, { ok: true, reserved: r.reserved, expiresInHours: leadpool.RESERVE_HOURS, total: r.total, summary: r.summary, leads: r.rows });
    }
    if (p === '/api/v1/sales/lead-pool/my') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      return sendJson(res, 200, { ok: true, leads: leadpool.myLeads(id) });
    }
    const claimMatch = p.match(/^\/api\/v1\/sales\/lead-pool\/(\d+)\/claim$/);
    if (claimMatch && req.method === 'POST') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      const r = leadpool.claim(id, [Number(claimMatch[1])]);
      audit(id.username, 'lead.claim', claimMatch[1], JSON.stringify({ claimed: r.claimed, conflict: r.conflict }));
      return sendJson(res, 200, { ok: true, ...r });
    }
    const releaseMatch = p.match(/^\/api\/v1\/sales\/lead-pool\/(\d+)\/release$/);
    if (releaseMatch && req.method === 'POST') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      const r = leadpool.release(id, Number(releaseMatch[1]));
      audit(id.username, 'lead.release', releaseMatch[1], JSON.stringify(r));
      return sendJson(res, 200, { ok: true, ...r });
    }
    const fuMatch = p.match(/^\/api\/v1\/sales\/lead-pool\/(\d+)\/followups$/);
    if (fuMatch) {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      const cid = Number(fuMatch[1]);
      if (req.method === 'POST') {
        const b = await body(req);
        const r = leadpool.addFollowup(id, cid, b);
        audit(id.username, 'lead.followup', fuMatch[1], b.note || '');
        return sendJson(res, 200, { ok: true, ...r });
      }
      return sendJson(res, 200, { ok: true, followups: leadpool.followups(cid) });
    }
    if (p === '/api/v1/sales/dashboard') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      return sendJson(res, 200, { ok: true, stats: leadpool.stats(id) });
    }

    // ===== 每日批次 =====
    if (p === '/api/v1/sales/daily-batches') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      return sendJson(res, 200, { ok: true, batches: db().prepare('SELECT * FROM daily_batches ORDER BY id DESC LIMIT 30').all() });
    }
    const batchMatch = p.match(/^\/api\/v1\/sales\/daily-batches\/(\d+)$/);
    if (batchMatch) {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      const b = db().prepare('SELECT * FROM daily_batches WHERE id=?').get(Number(batchMatch[1]));
      return sendJson(res, 200, { ok: !!b, batch: b });
    }
    if (p === '/api/v1/sales/job/rerun' && req.method === 'POST') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      if (!auth.requirePermission(id, 'sales.job.rerun')) return sendJson(res, 403, { ok: false, code: 'FORBIDDEN' });
      const log = scheduler.runOnce({});
      audit(id.username, 'job.rerun', '', JSON.stringify({ ok: log.ok }));
      return sendJson(res, 200, { ok: true, log });
    }

    // ===== 导出 27 列 Excel（当前用户的线索）=====
    if (p === '/api/v1/sales/export') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      const leads = leadpool.myLeads(id);
      const ex = db().prepare('SELECT * FROM exhibitions ORDER BY start_date ASC LIMIT 1').get();
      const buf = xlsx.generate(leads, ex, null);
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="overseas-leads-${U.todayStr()}.xlsx"` });
      return res.end(buf);
    }
    // 下载指定批次 Excel
    const dlMatch = p.match(/^\/api\/v1\/sales\/daily-batches\/(\d+)\/excel$/);
    if (dlMatch) {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      const b = db().prepare('SELECT excel_path FROM daily_batches WHERE id=?').get(Number(dlMatch[1]));
      if (!b || !b.excel_path) return sendJson(res, 404, { ok: false, code: 'NO_EXCEL', message: '该批次未生成Excel' });
      const fp = path.join(ROOT, b.excel_path);
      if (!fs.existsSync(fp)) return sendJson(res, 404, { ok: false, code: 'FILE_MISSING' });
      const ct = /\.xlsx$/i.test(fp) ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/vnd.ms-excel';
      res.writeHead(200, { 'Content-Type': ct, 'Content-Disposition': `attachment; filename="${path.basename(fp)}"` });
      return fs.createReadStream(fp).pipe(res);
    }

    // ===== 审计（管理部）=====
    if (p === '/api/v1/sales/audit') {
      const id = auth.requireAuth(req, res, sendJson); if (!id) return;
      if (!auth.requirePermission(id, 'sales.audit.view')) return sendJson(res, 403, { ok: false, code: 'FORBIDDEN' });
      return sendJson(res, 200, { ok: true, rows: db().prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all() });
    }

    // ===== 静态前端 =====
    if (p === '/' || p === '/index.html') return sendFile(res, path.join(FRONTEND, 'index.html'));
    if (p.startsWith('/static/')) {
      const rel = p.replace('/static/', '');
      const safe = path.normalize(rel).replace(/^(\.\.[\/\\])+/, '');
      return sendFile(res, path.join(FRONTEND, safe));
    }
    return sendJson(res, 404, { ok: false, code: 'NOT_FOUND' });
  } catch (e) {
    console.error('[error]', req.method, p, e && e.message);
    return sendJson(res, 500, { ok: false, code: 'INTERNAL', message: String(e && e.message || e) });
  }
});

server.listen(PORT, '0.0.0.0', function () {
  console.log(`[sales-agent] 销售部智能体（海外展会客源）已启动 http://0.0.0.0:${PORT}`);
  scheduler.startScheduler();
});
