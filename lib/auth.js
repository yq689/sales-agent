'use strict';
// 轻量鉴权：①独立运行时本地口令登录；②8092 主智能体通过信任头传入身份（文档 §13）。
const crypto = require('node:crypto');
const { db, hashPwd } = require('../db/database');

const ROLE_PERMISSIONS = {
  sales_staff: ['sales.lead.view', 'sales.lead.search', 'sales.lead.claim', 'sales.lead.followup', 'sales.dashboard.self'],
  sales_manager: ['sales.lead.view', 'sales.lead.search', 'sales.lead.claim', 'sales.lead.followup', 'sales.dashboard.dept', 'sales.batch.view'],
  management: ['sales.lead.view', 'sales.lead.search', 'sales.lead.claim', 'sales.lead.followup', 'sales.dashboard.all', 'sales.batch.view', 'sales.audit.view', 'sales.job.rerun']
};

const sessions = new Map(); // token -> {userId,username,role,department,displayName,expireAt}
const TOKEN_TTL = 12 * 3600 * 1000;

function login(username, password) {
  const d = db();
  const row = d.prepare('SELECT * FROM users WHERE username=? AND active=1').get(username);
  if (!row || row.password_hash !== hashPwd(username, password)) return null;
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, {
    userId: row.id, username: row.username, role: row.role, department: row.department,
    displayName: row.display_name, permissions: ROLE_PERMISSIONS[row.role] || [],
    expireAt: Date.now() + TOKEN_TTL
  });
  return { token, user: publicUser(row) };
}

function publicUser(row) {
  return { id: row.id, username: row.username, role: row.role, department: row.department, displayName: row.display_name || row.display_name, permissions: ROLE_PERMISSIONS[row.role] || [] };
}

// 从请求解析身份：优先 8092 主智能体信任头，其次本地 session token
function identity(req) {
  const h = req.headers || {};
  if (h['x-sales-agent-user'] && h['x-sales-agent-trusted'] === process.env.SALES_AGENT_SHARED_SECRET) {
    try {
      const payload = JSON.parse(h['x-sales-agent-user']);
      return {
        userId: payload.user_id || 0,
        username: payload.username || ('u' + payload.user_id),
        role: payload.role || 'sales_staff',
        department: payload.department || 'sales',
        displayName: payload.display_name || '主智能体用户',
        permissions: payload.permissions || ROLE_PERMISSIONS[payload.role] || [],
        source: '8092'
      };
    } catch (e) { /* 无效头，回退 session */ }
  }
  const token = h['x-auth-token'] || (h.authorization || '').replace(/^Bearer\s+/i, '');
  const s = sessions.get(token);
  if (!s) return null;
  if (s.expireAt < Date.now()) { sessions.delete(token); return null; }
  return { ...s, source: 'local' };
}

function requireAuth(req, res, sendJson) {
  const id = identity(req);
  if (!id) { sendJson(res, 401, { ok: false, code: 'UNAUTHORIZED', message: '请先登录' }); return null; }
  return id;
}

function requirePermission(user, perm) {
  return (user.permissions || []).indexOf(perm) >= 0;
}

function logout(token) { sessions.delete(token); }

module.exports = { login, logout, identity, requireAuth, requirePermission, ROLE_PERMISSIONS, publicUser };
