-- 销售部智能体（海外展会客源）中央数据库
-- 依据开发文档 §10 数据表设计。使用 SQLite（WAL + BEGIN IMMEDIATE 实现事务/行锁语义）。

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,               -- sales_staff / sales_manager / management
  department TEXT NOT NULL DEFAULT 'sales',
  display_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exhibitions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_en TEXT,
  country TEXT NOT NULL,
  city TEXT,
  region TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  industries TEXT NOT NULL,          -- JSON array
  website TEXT,
  exhibitor_url TEXT,
  source_url TEXT,
  source_level TEXT,
  scale TEXT,
  region_excluded INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_key TEXT NOT NULL UNIQUE,  -- 去重键：D:域名 或 N:标准化名称
  name_cn TEXT NOT NULL,
  name_en TEXT,
  domain TEXT,
  country TEXT NOT NULL DEFAULT '中国',
  region TEXT,
  city TEXT,
  address TEXT,
  website TEXT,
  description TEXT,
  products_count TEXT,               -- 官网可核实数量，否则「官网未公开」
  product_categories TEXT,
  industry TEXT,                     -- target 五类之一或 extra
  industry_label TEXT,
  overseas_signals TEXT,             -- JSON array
  verification_status TEXT NOT NULL DEFAULT 'candidate',  -- verified/site_verified/phone_verify/candidate/excluded
  source_level TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  recommendation TEXT NOT NULL DEFAULT 'weak',  -- strong/attempt/weak
  recommendation_reason TEXT,
  score_detail TEXT,                 -- JSON 证据明细
  founded TEXT,
  capital TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS company_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  source_type TEXT,
  source_url TEXT NOT NULL,
  source_level TEXT,
  captured_at TEXT NOT NULL,
  raw_title TEXT,
  raw_snippet TEXT
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT,
  title_raw TEXT,
  title_category TEXT,
  role_relevance TEXT,
  email TEXT,
  contact_page_url TEXT,
  source_url TEXT,
  verified INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS phones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  raw_number TEXT NOT NULL,
  e164_number TEXT,
  phone_type TEXT,                   -- 总机/国际业务/展会联系/直拨/传真/手机/客服热线
  source_url TEXT,
  source_level TEXT,                 -- A-F
  verification_status TEXT,          -- 多源一致/来源确认/待核实/冲突待核实/未公开
  confidence INTEGER DEFAULT 0,
  extracted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lead_pool (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id),
  status TEXT NOT NULL DEFAULT 'new', -- new/reserved/assigned/contacted/released/invalid/archived
  assigned_to INTEGER REFERENCES users(id),
  assigned_name TEXT,
  reserved_at TEXT,
  expires_at TEXT,
  claimed_at TEXT,
  last_follow_up_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  user_name TEXT,
  channel TEXT,
  note TEXT,
  next_action TEXT,
  status TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_date TEXT NOT NULL,
  exhibition_id TEXT,
  stage TEXT NOT NULL,               -- running/done/failed
  stage_detail TEXT,
  candidate_count INTEGER DEFAULT 0,
  verified_count INTEGER DEFAULT 0,
  strong_count INTEGER DEFAULT 0,
  attempt_count INTEGER DEFAULT 0,
  weak_count INTEGER DEFAULT 0,
  phone_coverage REAL DEFAULT 0,
  excel_path TEXT,
  mail_status TEXT,                  -- not_configured/sent/preview_only/failed
  error TEXT,
  retries INTEGER DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT,
  action TEXT,
  target TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);

-- 销氪（Xiaoke CRM）接入模块同步日志
CREATE TABLE IF NOT EXISTS xiaoke_sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  company_name TEXT NOT NULL,
  clue_key TEXT,
  status TEXT NOT NULL,               -- success/failed/dry_run
  dry_run INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT,
  response_json TEXT,
  error TEXT,
  operator TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_comp_industry ON companies(industry);
CREATE INDEX IF NOT EXISTS idx_comp_city ON companies(city);
CREATE INDEX IF NOT EXISTS idx_comp_reco ON companies(recommendation);
CREATE INDEX IF NOT EXISTS idx_pool_status ON lead_pool(status);
CREATE INDEX IF NOT EXISTS idx_pool_assignee ON lead_pool(assigned_to);
CREATE INDEX IF NOT EXISTS idx_phone_comp ON phones(company_id);
CREATE INDEX IF NOT EXISTS idx_xiaoke_comp ON xiaoke_sync_log(company_id);
CREATE INDEX IF NOT EXISTS idx_xiaoke_status ON xiaoke_sync_log(status);
