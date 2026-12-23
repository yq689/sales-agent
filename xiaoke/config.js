'use strict';
// 销氪（Xiaoke CRM）接入模块配置
// 凭据不写入源码：通过 data/xiaoke-config.json 或环境变量提供，且该文件被 .gitignore 排除。
// 接口文档来源：https://oem.xiaoke.cn/setting/data/?first=apiData&second=my&id=198
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CONFIG_FILE = path.join(ROOT, 'data', 'xiaoke-config.json');

const DEFAULTS = {
  endpoint: 'https://api.oem.xiaoke.cn/api/services/1_0/rest/clue/create',
  authMode: 'accesstoken_query', // accesstoken_query | bearer | header
  authHeaderName: 'Authorization',
  accessToken: '',
  pid: '',
  wid: '',
  publicSeaId: '',
  typeSea: 3, // 文档：待分配线索池 = 3
  clueSource: '销售部智能体-海外展会客源',
  timeoutMs: 10000
};

function load() {
  let fileCfg = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) fileCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) || {};
  } catch (e) { fileCfg = {}; }
  const env = process.env;
  return {
    endpoint: env.XIAOKE_ENDPOINT || fileCfg.endpoint || DEFAULTS.endpoint,
    authMode: env.XIAOKE_AUTH_MODE || fileCfg.authMode || DEFAULTS.authMode,
    authHeaderName: env.XIAOKE_AUTH_HEADER || fileCfg.authHeaderName || DEFAULTS.authHeaderName,
    accessToken: env.XIAOKE_ACCESS_TOKEN || fileCfg.accessToken || DEFAULTS.accessToken,
    pid: env.XIAOKE_PID || fileCfg.pid || DEFAULTS.pid,
    wid: env.XIAOKE_WID || fileCfg.wid || DEFAULTS.wid,
    publicSeaId: env.XIAOKE_PUBLIC_SEA_ID || fileCfg.publicSeaId || DEFAULTS.publicSeaId,
    typeSea: env.XIAOKE_TYPE_SEA || fileCfg.typeSea || DEFAULTS.typeSea,
    clueSource: env.XIAOKE_CLUE_SOURCE || fileCfg.clueSource || DEFAULTS.clueSource,
    timeoutMs: Number(env.XIAOKE_TIMEOUT_MS || fileCfg.timeoutMs || DEFAULTS.timeoutMs)
  };
}

// 真实配置状态（脱敏，绝不返回 token 明文）
function status() {
  const c = load();
  const missing = [];
  if (!String(c.pid || '').trim()) missing.push('pid（企业ID）');
  if (!String(c.wid || '').trim()) missing.push('wid（操作用户wid）');
  if (!String(c.accessToken || '').trim()) missing.push('accessToken（销氪API访问凭证）');
  return {
    ok: true,
    module: 'xiaoke',
    endpoint: c.endpoint,
    authMode: c.authMode,
    pid: c.pid ? String(c.pid) : '',
    wid: c.wid ? String(c.wid) : '',
    publicSeaId: c.publicSeaId ? String(c.publicSeaId) : '',
    typeSea: c.typeSea,
    clueSource: c.clueSource,
    configured: missing.length === 0,
    missing,
    hasToken: !!String(c.accessToken || '').trim(),
    configFile: path.relative(ROOT, CONFIG_FILE).replace(/\\/g, '/'),
    docUrl: 'https://oem.xiaoke.cn/setting/data/?first=apiData&second=my&id=198'
  };
}

module.exports = { load, status, CONFIG_FILE, DEFAULTS };
