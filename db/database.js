'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const U = require('../lib/utils');
const G = require('../lib/guardrails');
const scorer = require('../workers/lead_scorer');

const ROOT = path.join(__dirname, '..');
const DB_PATH = path.join(__dirname, 'sales-agent.db');
const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

let _db = null;
function db() {
  if (_db) return _db;
  _db = new DatabaseSync(DB_PATH);
  _db.exec(SCHEMA);
  return _db;
}

function hashPwd(username, password) { return U.sha256('huashun-sales|' + username + '|' + password); }

function seedUsers(d) {
  const n = d.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (n > 0) return;
  const users = [
    { u: 'sales01', p: 'Sales@123', r: 'sales_staff', name: '销售专员-张伟' },
    { u: 'sales02', p: 'Sales@123', r: 'sales_staff', name: '销售专员-李娜' },
    { u: 'manager', p: 'Manager@123', r: 'sales_manager', name: '销售经理-王强' },
    { u: 'admin', p: 'Admin@123', r: 'management', name: '管理部-系统管理员' }
  ];
  const ins = d.prepare('INSERT INTO users(username,password_hash,role,department,display_name,created_at) VALUES(?,?,?,?,?,?)');
  users.forEach(x => ins.run(x.u, hashPwd(x.u, x.p), x.r, 'sales', x.name, U.nowIso()));
  console.log('[seed] 预置用户', users.length, 'sales01/Sales@123, sales02/Sales@123, manager/Manager@123, admin/Admin@123');
}

function seedExhibitions(d) {
  const n = d.prepare('SELECT COUNT(*) c FROM exhibitions').get().c;
  if (n > 0) return;
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'exhibitions.json'), 'utf8'));
  const ins = d.prepare(`INSERT INTO exhibitions(id,name,name_en,country,city,region,start_date,end_date,industries,website,exhibitor_url,source_url,source_level,scale,region_excluded)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`);
  data.exhibitions.forEach(e => ins.run(e.id, e.name, e.name_en, e.country, e.city, e.region, e.start_date, e.end_date,
    JSON.stringify(e.industries), e.website, e.exhibitor_url, e.source_url, e.source_level, e.scale));
  console.log('[seed] 真实展会', data.exhibitions.length, '个');
}

function seedCompanies(d) {
  const n = d.prepare('SELECT COUNT(*) c FROM companies').get().c;
  if (n > 0) return;
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'companies.json'), 'utf8'));
  const rows = data.rows || [];
  const now = U.nowIso();

  const insCompany = d.prepare(`INSERT OR IGNORE INTO companies
    (company_key,name_cn,name_en,domain,country,region,city,address,website,description,products_count,product_categories,
     industry,industry_label,overseas_signals,verification_status,source_level,score,recommendation,recommendation_reason,score_detail,founded,capital,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insSource = d.prepare(`INSERT INTO company_sources(company_id,source_type,source_url,source_level,captured_at,raw_title,raw_snippet)
    VALUES(?,?,?,?,?,?,?)`);
  const insPhone = d.prepare(`INSERT INTO phones(company_id,raw_number,e164_number,phone_type,source_url,source_level,verification_status,confidence,extracted_at)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  const insPool = d.prepare(`INSERT OR IGNORE INTO lead_pool(company_id,status,version,updated_at) VALUES(?,'new',1,?)`);

  let inserted = 0, dup = 0, phoneCount = 0;
  const seen = new Set();

  d.exec('BEGIN IMMEDIATE');
  try {
    for (const r of rows) {
      const domain = U.normalizeDomain(r.url);
      const key = G.dedupeKey({ normalizedDomain: domain, name: r.name });
      if (seen.has(key)) { dup++; continue; }
      seen.add(key);

      const ind = U.inferIndustry(r);
      const signals = U.detectOverseasSignals(r);
      const hasWebsite = !!r.url;
      const verification = hasWebsite ? 'site_verified' : 'candidate';
      const phonesRaw = [];
      if (r.phone) phonesRaw.push(r.phone);
      if (r.mobile) phonesRaw.push(r.mobile);
      if (Array.isArray(r.phones)) r.phones.forEach(p => { if (p && phonesRaw.indexOf(p) < 0) phonesRaw.push(p); });

      const phones = [];
      for (const raw of phonesRaw) {
        const v = G.validatePhone(raw);
        if (!v.valid) continue;
        phones.push({
          phone: raw, normalized: v.normalized, phone_type: v.type,
          source_url: r.url || '', source_level: hasWebsite ? 'B' : 'F',
          verification_status: hasWebsite ? '来源确认' : '待核实', confidence: hasWebsite ? 85 : 40
        });
      }

      const companyForScore = {
        verification_status: verification,
        website: r.url || '',
        overseas_signals: signals,
        phones,
        contacts: [],
        email: null,
        exhibitor_source_level: null,
        exhibitor_source_url: null,
        overseas_hiring_signal: false,
        multilingual_site: false
      };
      const si = scorer.score(companyForScore);

      const res = insCompany.run(
        key, r.name, '', domain, '中国', null, r.city || '', r.addr || '', r.url || '',
        (r.products ? String(r.products).slice(0, 300) : ''),
        (r.products ? '官网列示' : '官网未公开'), (r.products || '').slice(0, 200),
        ind.key, ind.label, JSON.stringify(signals), verification,
        hasWebsite ? 'B' : 'F', si.total, si.recommendation,
        scorer.reasonText(si, companyForScore), JSON.stringify(si.evidence),
        r.founded || '', r.capital || '', now, now
      );
      const cid = Number(res.lastInsertRowid);
      inserted++;

      if (r.url) insSource.run(cid, '企业官网', r.url, 'B', now, r.name, (r.products || '').slice(0, 200));
      for (const p of phones) {
        insPhone.run(cid, p.phone, p.normalized, p.phone_type, p.source_url, p.source_level, p.verification_status, p.confidence, now);
        phoneCount++;
      }
      insPool.run(cid, now);
    }
    d.exec('COMMIT');
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (_) {}
    throw e;
  }
  console.log('[seed] 企业入库', inserted, '| 去重跳过', dup, '| 真实电话', phoneCount);
}

function seedAll() {
  const d = db();
  seedUsers(d);
  seedExhibitions(d);
  seedCompanies(d);
  return d;
}

module.exports = { db, seedAll, hashPwd, DB_PATH };
