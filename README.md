# 华顺商旅 · 销售部智能体（海外展会客源）

按《销售部智能体（海外展会客源）策划与开发文档》从零实现的**独立运行智能体**。
不是 Skill、不是提示词、不是演示页面 —— 包含独立前端、后端、中央数据库、定时任务、5 个 Worker、共享线索池、27 列 Excel、邮件服务、账号权限、Agent API。

## 一、启动

```bash
node server.js          # 默认 3010 端口
# 或
npm start
```

环境要求：Node.js ≥ 22.5（使用内置 `node:sqlite`，零第三方依赖）。
首次启动自动建库并导入真实数据（约 1–2 秒）。

演示账号：

| 账号 | 密码 | 角色 | 可见范围 |
|---|---|---|---|
| sales01 | Sales@123 | 销售专员 | 仅本人线索 |
| sales02 | Sales@123 | 销售专员 | 仅本人线索 |
| manager | Manager@123 | 销售经理 | 全销售部 + 批次 |
| admin | Admin@123 | 管理部 | 全部 + 审计 + 手动重跑 |

## 二、目录结构

```
sales-agent/
├── frontend/            工作台/线索池/跟进/批次/管理 页面
├── backend(server.js)   统一 HTTP API + 静态服务
├── db/                  中央数据库 schema + 种子（node:sqlite）
├── data/                companies.json(1728家真实企业) + exhibitions.json(6个真实展会)
├── workers/             exhibition_finder / exhibitor_extractor / company_enricher /
│                        contact_extractor / lead_scorer
├── lib/                 auth / leadpool / guardrails / agent_api / utils
├── scheduler/           daily_job.js（每日08:00定时任务）
├── exporter/            excel.js（27列 Excel）
├── mailer/              mailer.js（邮件，默认预览不外发）
├── logs/                批次日志/Excel/邮件预览
├── docs/                交付说明 + 27列Excel样例
└── tests/               acceptance.test.js（30项验收）
```

## 三、核心能力对照文档

| 文档要求 | 实现 |
|---|---|
| 每天寻找海外高质量展会 | exhibition_finder，6 个真实展会（CES/HANNOVER/MEDICA 等），严格排除日韩/东南亚/中国大陆及港澳台 |
| 从官方展商目录提取中国参展企业 | exhibitor_extractor（按展会行业从中央企业库提取，标注来源等级） |
| 核验官网/企业身份 | company_enricher（域名/城市/产品交叉核验，至少两项一致才算已核实） |
| 补充联系人和电话 | contact_extractor（电话格式校验、传真过滤、来源等级 A–F、核验状态、置信度） |
| 评分和推荐 | lead_scorer（8 项证据 100 分制，强推荐≥70/可尝试≥45，含降权限制） |
| 共享客源池 | leadpool.js：new→reserved→assigned→contacted→released 状态机，事务+乐观锁，48h 占用 |
| 搜索占用/认领/释放/跟进 | POST search / claim / release / followups（双账号隔离已验收） |
| 27 列 Excel | exporter/excel.js，SpreadsheetML 真 .xls，固定 27 列 |
| 每日 08:00 定时 | scheduler/daily_job.js，7 阶段编排，失败记录+重试，可手动重跑 |
| 09:00 前邮件 | mailer.js，默认生成预览文件（不伪造发送），配置 SMTP 后可开启 |
| 账号/部门/权限 | 销售/经理/管理部三级，RBAC + 审计日志 |
| 接入 8092 主智能体 | agent_api.js：注册/能力清单(9项)/健康检查/dashboard，支持信任头 SSO |
| 不编造数据 | guardrails.js 真实性护栏贯穿：无来源不入库、F 级不作电话依据、强推荐需 2 条证据 |

## 四、API 一览

公开：`GET /api/health`、`GET /api/agent/sales/registry`、`GET /api/agent/sales/capabilities`

需登录（请求头 `X-Auth-Token`）：

- `POST /api/auth/login`
- `GET /api/v1/sales/exhibitions`
- `POST /api/v1/sales/lead-pool/search`、`GET .../my`、`POST .../{id}/claim`、`POST .../{id}/release`、`GET|POST .../{id}/followups`
- `GET /api/v1/sales/dashboard`
- `GET /api/v1/sales/daily-batches`、`GET .../{id}`、`GET .../{id}/excel`
- `GET /api/v1/sales/export`（27列 Excel）
- `POST /api/v1/sales/job/rerun`（管理部）
- `GET /api/v1/sales/audit`（管理部）
- `GET /api/agent/sales/dashboard`

8092 主智能体可配置 `SALES_AGENT_SHARED_SECRET`，通过 `X-Sales-Agent-Trusted` + `X-Sales-Agent-User` 头传入身份免重复登录。

## 五、测试结果

```bash
node tests/acceptance.test.js
```

**30 项全部通过**，覆盖：1728 家企业、290 家真实电话、6 展会、电话格式校验、F 级拦截、来源完整性、评分范围、降权限制、27 列、无电话标注、双账号并发隔离（A 认领 B 搜不到、抢认领失败、释放后 B 可见）、权限分级、定时批次。

## 六、数据真实性

- 1728 家企业来自公开企业名录（机床网企业库、企业官网公开页），全部带来源 URL 和等级。
- 290 家企业有公开电话（总机/手机），每条带号码、原始号码、国家、类型、来源 URL、等级、提取时间、核验状态、置信度。
- 未公开电话一律显示「未公开电话」，不猜测、不拼接、不编造。
- 推荐理由必须引用可验证证据，证据不足的企业标记为「不建议」。
- 展会日期/地点来自主办方官网等公开事实。

## 七、剩余限制（需业务方确认）

1. **电话覆盖率**：290/1728（约 17%）。免费公开渠道无法保证每家都有电话，这是客观数据边界。
2. **官网抓取**：本次基于已有公开名录数据做离线核验；实时抓取企业官网需遵守 robots 与目标站条款，未内置无差别爬虫。
3. **邮件外发**：默认仅生成 HTML 预览，不连接 SMTP。正式发送需配置 `SMTP_HOST`/`SMTP_TO` 并安装 nodemailer，且需确认接收对象与退订方式。
4. **8092 联动**：已提供注册/能力/健康检查/SSO 接口，实际接入需在 8092 主智能体侧登记 `sales-agent`。
5. **定时任务**：进程内定时（默认 08:00），进程需常驻；生产建议用系统 cron 定时调用 `POST /api/v1/sales/job/rerun`。
6. **展会官方展商目录原件**：本次来源为公开名录（E 级），未接入展会官方展商目录原件（A 级），因此「官方展商目录中国企业」20 分默认不计入，强推荐门槛更严格。
