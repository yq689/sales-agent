'use strict';
// 销氪开放接口 HTTP 客户端（零依赖，Node 内置 https/http）
// 接口：POST https://api.oem.xiaoke.cn/api/services/1_0/rest/clue/create
// 鉴权方式可配置：accesstoken_query（?accesstoken=）/ bearer（Authorization: Bearer）/ header（自定义头）
const https = require('node:https');
const http = require('node:http');

function buildRequest(cfg, payload) {
  const url = new URL(cfg.endpoint);
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Accept': 'application/json' };
  const token = String(cfg.accessToken || '').trim();
  if (cfg.authMode === 'accesstoken_query') {
    url.searchParams.set('accesstoken', token);
  } else if (cfg.authMode === 'bearer') {
    headers[cfg.authHeaderName || 'Authorization'] = 'Bearer ' + token;
  } else if (cfg.authMode === 'header') {
    headers[cfg.authHeaderName || 'Authorization'] = token;
  }
  return { url, headers, body: JSON.stringify(payload) };
}

function post(cfg, payload) {
  return new Promise((resolve, reject) => {
    const reqSpec = buildRequest(cfg, payload);
    const lib = reqSpec.url.protocol === 'https:' ? https : http;
    const req = lib.request(reqSpec.url, {
      method: 'POST',
      headers: { ...reqSpec.headers, 'Content-Length': Buffer.byteLength(reqSpec.body) },
      timeout: Number(cfg.timeoutMs || 10000)
    }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch (e) { json = { raw: raw.slice(0, 500) }; }
        const errcode = json && json.code && String(json.code.errcode);
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300 && errcode === '0',
          httpStatus: res.statusCode,
          errcode,
          errmsg: (json && json.code && json.code.errcode !== undefined) ? json.code.errmsg : ('HTTP ' + res.statusCode),
          clueKey: (json && json.data && (json.data.key || json.data)) || null,
          raw: json
        });
      });
    });
    req.on('timeout', () => req.destroy(new Error('销氪接口请求超时')));
    req.on('error', reject);
    req.write(reqSpec.body);
    req.end();
  });
}

module.exports = { buildRequest, post };
