# 结汇单证自动生成与财务审核系统

<!-- settlement-batch:start -->
## 新增：简化版「Excel → 批量结汇工作台」

按“业务只填一张 Excel，财务只用一个网页”的新要求，本仓库新增了独立的静态工作台（**原审核系统保持不变**）：

- 在线工作台：<https://globalvertical.github.io/settlement-docs/batch/>
- 空白 Excel 模板：[docs/batch/template.xlsx](docs/batch/template.xlsx)
- 填写示例：[docs/batch/example.xlsx](docs/batch/example.xlsx)
- 人民币 / 多笔示例：[docs/batch/example-cny.xlsx](docs/batch/example-cny.xlsx)
- 新工作台说明：[settlement-batch/README.md](https://github.com/globalvertical/settlement-docs/tree/main/settlement-batch)

流程：业务按收款台账填写 A:T（已删除“渠道发生运费（预估）”；U 列起为单证补充项；同一合同多笔款填《收款明细》；第 1 笔在 H/J + 手续费；运输方式必选）→ 财务上传一个或多个 Excel → 按每行“收款抬头”匹配四套卖方/账户 → 生成形式发票、销售合同、承诺书、款项性质确认书、装箱单和提单；**海运生成海运提单 B/L，空运生成 Air Waybill 空运提单**；人民币收款另加《跨境业务人民币结算收款说明》→ 预览/修改 → 按业务员批量导出 ZIP。合同/承诺书用含手续费金额，发票/确认书用不含手续费金额；支持多笔收款；**只生成 Word / Excel 原件，不生成 PDF；单证不带 Logo / 页眉**。网页完全在浏览器本地处理，无需登录或后端。
<!-- settlement-batch:end -->


> 业务自助开户 · 一次录入 · 全套单证自动生成 · 财务在线审核后导出

> **公网访问地址（Tailscale Funnel · HTTPS）**：<https://settlement-cloud.taile5b846.ts.net/>  
> **GitHub 源码仓库**：<https://github.com/globalvertical/settlement-docs>  
> **GitHub Pages 入口**：<https://globalvertical.github.io/settlement-docs/>（自动跳转到公网运行地址）  
> 公网环境与本地使用同一套 Node.js 后端、SQLite 数据库、对象存储目录与实时 SSE；业务员提交 / 撤回、财务修改 / 审核导出通过 SSE + 轮询同步到另一端，已实测业务员提交后财务端不刷新即可进入待审核并收到通知。

一套**真实前后端、真实数据库、真实认证、真实文件存储、真实模板套填与 PDF/ZIP 导出**的结汇单证管理系统。业务员自助注册拥有独立的订单管理界面，一次录入后自动生成「形式发票 PI、销售合同、承诺书、款项性质确认书、提单、装箱单」六份单证；财务使用固定账号 `Finance Department` 跨业务员查看全部资料，在审核台预览、缩放、翻页、旋转、版本对比、双击行内编辑任意字段，逐份勾选“已核对”且解决全部红色阻断项后审核通过并导出 ZIP；管理员使用 GitHub OAuth 白名单登录。

## 界面预览

以下为本轮真实运行截图（位于 `docs/screenshots/`）：

| 登录页（GitHub OAuth 已配置） | 业务员工作台 |
| --- | --- |
| ![登录页](docs/screenshots/01-login.png) | ![业务员工作台](docs/screenshots/02-sales-workspace.png) |

| 财务强制修改初始密码 | 财务审核台（预览/缩放/翻页/旋转/校对/逐份核对） |
| --- | --- |
| ![财务强制改密](docs/screenshots/05-finance-forced-password.png) | ![财务审核台](docs/screenshots/07-finance-review-desk.png) |

| 审核通过并导出 | 版本记录与差异对比 |
| --- | --- |
| ![审核通过](docs/screenshots/08-finance-approved.png) | ![版本对比](docs/screenshots/09-version-compare.png) |

| 管理员模板绑定矩阵 | 管理员模板文件版本/预览/上传/回滚 |
| --- | --- |
| ![模板矩阵](docs/screenshots/12-admin-template-matrix.png) | ![模板单元](docs/screenshots/13-admin-template-cell.png) |

| 财务手动修改业务资料 | 财务打回业务（原因预设 + 单证参考） |
| --- | --- |
| ![财务手动修改业务资料](docs/screenshots/33-finance-manual-edit-modal.png) | ![财务打回业务](docs/screenshots/34-finance-return-modal.png) |

| 财务端已打回状态 | 业务员端打回提示与重新提交 |
| --- | --- |
| ![财务端已打回](docs/screenshots/35-finance-returned.png) | ![业务员端打回](docs/screenshots/36-sales-returned.png) |

更多截图：1024px 平板布局 `03-sales-tablet-1024.png`、管理员账号/审计/备份、财务设置、全部业务/批量导出、客户台账等均在 `docs/screenshots/`。

## 1. 已实现能力总览

- **业务员自助注册 / 登录 / 锁定**：真实姓名、联系电话、邮箱、六位数字密码（纯数字、严格 6 位）全部前后端校验，姓名/电话/邮箱唯一；密码 bcryptjs 加盐哈希，禁止明文入库、写入日志或接口回显；支持姓名/电话/邮箱 + 六位密码登录；连续失败 5 次锁定 15 分钟并写审计日志；独立 `owner_id` 与独立订单界面。
- **业务员订单管理**：我的业务列表（状态筛选、搜索、日期/金额排序）、我的客户台账、可折叠表单（单据与客户信息 / 实际到账收付款 / 货物明细可增删行 / 发票 / 公司资料与 LOGO），页面最上方为必填带颜色标识的「财务抬头与结汇模板」下拉框；创建/保存/删除草稿；提交、撤回（仅待审核）；右侧六份单证实时预览，可缩放、翻页、旋转、全屏；可查看财务修改记录、版本差异与审计记录；审核通过后可下载 PDF/ZIP；个人资料与六位数字密码修改（验证旧密码）。
- **财务固定账号与审核台**：账号名严格等于 `Finance Department`，账号不可修改、不可注册；初始密码首次登录强制修改（可在配置关闭以便演示），未修改前仅可查看、不可修改/审核/导出；待审核队列实时更新；全部业务筛选与批量导出；审核台左侧队列/筛选、中间大画布预览、右侧到账水单/差异提示/字段校对/修改记录/逐份核对；双击字段行内编辑并保存新版本；版本对比、旋转/缩放/适应/100%/全屏/翻页；红色阻断项/黄色提示项实时重新校验；全部核对并清零阻断项后“审核通过并导出”生成六份 PDF ZIP；财务可重新导出、标记作废（填写原因且保留原始记录与审计），**不可删除业务记录**。
- **财务打回业务（退回业务员修改）**：审核台顶部“打回业务”按钮（待财务审核或已审核通过状态可用）；弹窗内置常用原因预设、必填打回原因（2–500 字）和可选的“需重点检查单证”勾选（六份单证）；提交后业务状态变为 `returned`（财务已打回），财务端暂时禁止修改/审核/导出该业务，业务员端通过 SSE 实时收到 `business_returned` 通知并在业务页顶部显示打回原因、涉及单证、打回人与次数；业务员可在原抬头模板下修改业务资料/货物明细、重新上传水单附件，点击“重新提交财务审核”；重新提交会保留全部历史版本并生成销售修改新版本，财务待审核队列会实时重新出现该业务并弹出提醒。已审核通过的业务被打回会撤销当前审核状态（历史导出记录仍保留在审计中）。打回、重新提交、每次修改均写 `audit_logs` 与 `document_versions`。
- **财务手动修改业务资料**：审核台顶部新增“手动修改资料”弹窗，财务可直接编辑全局业务字段（合同/发票/提单号与日期、买卖双方、负责人、付款人、金额、货物概要、港口船名、业务员信息、确认书/承诺书收文对象等）；保存后更新业务主数据、到账记录，清除被改字段的单证级旧覆盖值，对六份单证中受影响的字段生成新版本、清空已核对勾选；已审核通过的业务修改后自动回到待财务审核；所有改动逐字段写审计日志并实时通知业务员。原页面双击热区行内编辑与“字段校对”仍保留，适合只修改某一份单证上的金额/账户名等模板字段。
- **四套财务抬头模板联动**：`造谊收款-公司模板`、`造谊收款-个人模板`（预留，继承造谊公司版式并切换个人措辞与落款）、`环球收款-个人模板`、`环球收款-公司模板`。下拉切换后自动联动卖方抬头、收款账户、承诺书/确认书措辞与收文对象、发票/合同/提单/装箱单的 SHIPPER 与银行信息，导出 PDF 的页眉 LOGO/抬头、落款、银行信息随之切换。
- **多抬头多版式模板引擎**：四套上传的原始业务文件经模板化后存入 `template_files` 并按 `template_bindings` 绑定；`docx` 使用 python-docx、`xlsx` 使用 openpyxl 保留合并单元格/字体/表格线/打印区域，经本机 WPS COM 转 PDF；`html` 经 Edge 无头转 PDF；`pdf` 模板支持占位符覆盖；PDF 后处理叠加 LOGO 页眉并渲染预览图与字段热区。管理员可上传新模板（xlsx/docx/pdf/html）、解析 `{{placeholder}}` 占位符、预览套填效果、设为当前版本/回滚旧版本。
- **完整版本与审计**：每次财务编辑/一键修正/最终账号确认/抬头切换/业务字段手动修改/打回后业务员修改/打回后重新提交均递增单证版本并写入 `document_versions`（含修改前后字段对比与完整上下文快照）与 `audit_logs`；登录、失败登录、锁定、密码修改、注册、提交、撤回、打回业务、重新提交、手动修改业务资料、越权访问拒绝、审核、导出、下载、作废、模板操作、备份恢复等全部留痕（操作人、角色、时间、类型、IP、设备、前后值）。
- **一致性校验**：金额（发票/合同/承诺书/确认书/到账）、账户名与抬头归属、收款账号与模板匹配、最终收款账号确认、确认书提及方与买方、负责人、业务员身份证号、日期逻辑、目的港拼写、装箱单毛重/净重列位等；红色阻断项未清零不可导出，黄色提示不阻断。
- **角色与实时共享**：业务员、财务、管理员三类角色；SSE 实时订阅（新提交/打回后重新提交进入财务队列、财务修改提醒业务员、财务打回即时通知业务员、审核通过/作废即时更新）；另有 18–25 秒轮询兜底。业务员的“我的业务列表”和状态筛选已包含“财务已打回”，客户台账也会统计打回状态。
- **真实导出**：单份 PDF、整套六份 ZIP、财务批量多笔 ZIP；文件命名完全按要求：`合同号_单证类型_金额_版本号.pdf`、`结汇单证_业务员姓名_客户名_合同号_日期.zip`；导出人、时间、文件 SHA-256 写入审计。
- **备份与恢复**：管理员与财务可导出完整 JSON 备份（业务、单证、版本、到账、附件元数据、审计日志、账号哈希、模板配置），导入时先做 schema 校验，再选择“跳过已存在 / 覆盖冲突业务”，返回逐表统计并写审计。
- **管理员（GitHub OAuth）**：仅 GitHub 用户名白名单（数据库 `users` 表 `role='admin'` 且 `github_username='globalvertical'`）可经 GitHub OAuth 授权登录；不保存 GitHub 密码；管理员可管理业务员账号（查看、禁用、重置六位数字密码并站内通知本人）、管理财务账号（启停用、重置强密码、强制修改配置）、管理四套模板/公司抬头/LOGO、查看全量审计、备份恢复。

## 2. 技术架构

| 层 | 实现 |
| --- | --- |
| 后端 | Node.js 24（ESM）+ Express 4 + `node:sqlite`（SQLite WAL 持久化，数据库文件 `data/settlement.sqlite`） |
| 认证 | 服务端 HttpOnly Cookie 会话；bcryptjs 加盐哈希；GitHub OAuth 2.0 授权码流程 |
| 行级权限 | `server/auth.js` 的 `loadBusinessForUser / canAccessBusiness` + 各查询按 `owner_id` 过滤 + 路由角色中间件（本地运行时）；`supabase/migrations/002_rls_policies.sql` 提供 PostgreSQL RLS 版本（所有表 ENABLE RLS、默认拒绝） |
| 前端 | React 18 + Vite 6 + lucide-react（无 UI 框架，纯手写响应式界面） |
| 文件存储 | 本地对象目录 `data/uploads/`（LOGO、水单附件）、`data/templates/`（模板与自定义版本）、`data/exports/`（PDF/预览图/ZIP） |
| 模板处理 | Python：python-docx、openpyxl、PyMuPDF；WPS Office COM（KWPS/KET）转 PDF；Microsoft Edge/Chrome 无头打印 HTML→PDF |
| 实时 | Server-Sent Events `/api/events`（按登录用户/角色推送）+ 轮询兜底 |

> 说明：按需求允许的替代方案，本交付**本地运行采用 Node.js + SQLite 持久化 + 后端行级守卫**，因此不依赖云端 Supabase 项目即可立即运行。`supabase/migrations/` 与 `supabase/seed_base.sql` 提供了完整的 PostgreSQL 表结构、约束、索引与 RLS 策略，用于迁移到 Supabase 免费层；本地运行时并不直接执行 Supabase SQL。

## 3. 目录结构

```
settlement-docs/
├─ package.json / vite.config.js / .env.example / README.md
├─ server/
│  ├─ index.js               Express 应用、安全响应头、路由挂载、静态资源
│  ├─ config.js              环境变量与常量（全部敏感值来自环境）
│  ├─ db.js                  SQLite 建表（users/businesses/.../finance_settings 等 14+ 表）
│  ├─ seed.js                初始化脚本：四名业务员、财务、管理员白名单、四笔业务、六份单证 v1
│  ├─ auth.js                认证、角色中间件、RLS 等价守卫（loadBusinessForUser）、审计
│  ├─ context.js             四套抬头/模板/公司的联动上下文与占位符标签
│  ├─ template-engine.js     模板选择、套填、转换、页眉 LOGO 渲染、版本递增、抬头/最终账号切换
│  ├─ validators.js          红色阻断项/黄色提示项一致性校验与一键修正建议
│  ├─ export-service.js      ZIP 打包、导出哈希、批量导出
│  ├─ realtime.js            SSE 连接管理与通知/事件
│  ├─ routes/
│  │  ├─ auth.js             注册、业务员登录、财务登录、退出、资料、改六位密码、GitHub OAuth
│  │  ├─ businesses.js       业务 CRUD、提交/撤回、预览、附件、OCR、版本、审计
│  │  ├─ finance.js          编辑/手动修改业务资料/打回业务/一键修正/抬头切换/最终账号/核对/审核导出/作废/下载/设置/审计查询
│  │  ├─ templates.js        模板列表、公司资料与 LOGO
│  │  ├─ admin.js            业务员/财务账号管理、模板矩阵、上传/预览/绑定/回滚、模板配置
│  │  ├─ backup.js           备份导出、恢复导入（schema 校验 + 冲突处理）
│  │  └─ notifications.js    消息提醒 + SSE
│  └─ scripts/
│     ├─ build_templates.py  从参考文件构建带 {{placeholder}} 的 4×6 套模板
│     ├─ fill_templates.py   docx/xlsx/pdf/html 占位符套填
│     ├─ convert_office.ps1  WPS COM：docx/xlsx → PDF
│     ├─ render_pdf.py       PDF 页眉 LOGO/抬头、预览图渲染、字段热区提取
│     ├─ parse_placeholders.py 上传模板占位符解析
│     ├─ e2e.mjs / ui-*.mjs  端到端与 UI 验收脚本（不包含明文密码）
├─ web/
│  ├─ index.html
│  ├─ public/logo.png
│  └─ src/  App.jsx, LoginPage, TopBar, SalesApp, FinanceApp, FinanceReview, AdminApp,
│           DocViewer, VersionCompareModal, AuditViews, CompanyProfileEditor, ui.jsx, styles.css ...
├─ seeds/businesses.json     四笔业务完整种子（含四套模板元数据；不含密码）
├─ seeds/slips/              四张演示水单图片
├─ data/
│  ├─ templates/{code}/      模板文件（发票/提单 xlsx，合同/装箱单/承诺书/确认书 docx）
│  ├─ source-samples/        上传的原始参考文件副本（便于审计与回滚）
│  ├─ source manifest.json   模板清单、占位符映射、SHA-256
│  ├─ uploads/               LOGO、水单等运行时文件
│  ├─ exports/               渲染 PDF、页面 PNG、ZIP
│  └─ settlement.sqlite      运行时数据库（由 npm run seed 生成，不提交）
├─ reference-rendered/       参考文件经 WPS 转换得到的 PDF/DOCX（模板构建依据）
└─ supabase/
   ├─ migrations/001_schema.sql          PostgreSQL 表、外键、索引、唯一约束
   ├─ migrations/002_rls_policies.sql    RLS 辅助函数与全部策略（默认拒绝）
   └─ seed_base.sql                     模板/公司抬头/管理员白名单的基础种子
```

## 4. 环境要求

- Node.js **>= 22.5**（使用内置 `node:sqlite`），建议 Node 24。
- Python 3.10+，安装依赖：`pip install python-docx openpyxl pymupdf`（种子水单已随仓库提供，运行时不依赖 Pillow）。
- Windows：安装 **WPS Office**（提供 `KWPS.Application` / `KET.Application` COM）用于 DOCX/XLSX → PDF；HTML 模板转换使用已安装的 Microsoft Edge 或 Chrome（可用 `MSEDGE_BIN` 指定路径）。本机若没有 WPS，可将 `server/scripts/convert_office.ps1` 替换为 LibreOffice `soffice --headless --convert-to pdf` 的等效实现，再修改 `server/template-engine.js` 的 `convertOffice`。
- Linux/macOS：完全等价运行需自行提供 Office→PDF 转换器；其余 Node/Python 部分跨平台。

## 5. 快速开始（本地）

```bash
# 1) 安装依赖
npm install

# 2) 准备环境变量：不要提交 .env
cp .env.example .env
#   然后编辑 .env（至少设置）：
#   PORT=4173
#   HOST=127.0.0.1
#   APP_ORIGIN=http://127.0.0.1:4173
#   PYTHON_BIN=<python 可执行文件>
#   DEMO_USER_PASSWORD=<四个业务员演示用 6 位数字密码>
#   FINANCE_INITIAL_PASSWORD=<财务初始强密码：>=10 位，含大小写/数字/符号>
#   FINANCE_FORCE_CHANGE_ON_FIRST_LOGIN=true
#   ADMIN_GITHUB_USERNAMES=globalvertical
#   GITHUB_CLIENT_ID= / GITHUB_CLIENT_SECRET= / GITHUB_CALLBACK_URL=...

# 3) 初始化数据库（首次启动也会自动初始化；--force 重置演示数据）
npm run seed

# 4) 构建前端并启动（或开发：npm run dev，等价于 build + start）
npm run build
npm start
# 打开 http://127.0.0.1:4173

# 可选：预热所有演示业务的 24 份单证 PDF 预览（不改变状态与版本；首次打开页面即时显示）
npm run prewarm
```

> PowerShell 下临时环境变量写法：`$env:E2E_NEW_FINANCE_PASSWORD='<测试强密码>'; npm run test:e2e`；bash 下：`E2E_NEW_FINANCE_PASSWORD='<测试强密码>' npm run test:e2e`。测试会修改演示数据，完成后执行 `npm run seed` 恢复初始状态。

如需重新从参考文件生成模板（可选，仓库已包含生成结果）：

```bash
npm run build:templates
# 等价于 python server/scripts/build_templates.py，读取 reference-rendered/ 与 E:\结汇资料\参考数据 的原始文件
```

首次启动自动执行 `ensureSeeded()`：若数据库没有任何用户，则使用 `.env` 中的 `DEMO_USER_PASSWORD` / `FINANCE_INITIAL_PASSWORD` 以 **bcrypt（cost=10）加盐哈希**写入种子账号，绝不会把明文密码写入数据库或日志。`.env` 缺失这些变量时 seed 会报错并拒绝以空密码启动。

### 5.1 演示账号与默认初始凭据

- 财务固定账号：**`Finance Department`**；初始密码为部署时注入 `FINANCE_INITIAL_PASSWORD` 的值（需求指定的本地演示默认值为 `Finance @GlobalVertical`，此处仅为文档说明；运行时的真实值只存在于被 `.gitignore` 忽略的本机 `.env` 或部署平台 Secrets 中，经初始化脚本 bcrypt 哈希后入库）。首次登录强制修改，修改后旧密码立即失效。
- 四名业务员（六位演示密码由 `DEMO_USER_PASSWORD` 注入，需求指定的演示值为 `123456`，仅演示环境使用；生产请强制修改）：

| 业务员 | 电话 | 邮箱 | 默认财务模板 | 合同号 | 金额 |
| --- | --- | --- | --- | --- | --- |
| Leila Lee | +86 173 6573 1302 | leila@example.com | 造谊收款-公司模板 | WKLEILA261211 | USD 2054 |
| Leann Pan | +86 15573790986 | leann@example.com | 造谊收款-公司模板 | WKLEANN261109 | USD 2964 |
| Luna Yuan | +86 15581248595 | luna@example.com | 环球收款-个人模板 | WKLUNA20261208Z-4 | USD 197.6 |
| 李琴（Jean Lee） | +86 18373142300 | jean@example.com | 环球收款-公司模板 | WKJEAN261204101 | USD 2892 |

- 管理员：GitHub OAuth 登录，数据库白名单用户名 `globalvertical`（`ADMIN_GITHUB_USERNAMES` 可增补，首次 seed 会为白名单用户名创建无密码哈希的 admin 行）。管理员不是用密码登录的，浏览器中需已登录该 GitHub 账号并授权 OAuth App。

### 5.2 配置 GitHub OAuth Provider（管理员登录）

1. 用要作为管理员的 GitHub 账号（默认 `globalvertical`）登录 GitHub。
2. 打开 **Settings → Developer settings → OAuth Apps → New OAuth App**。
3. 填写：
   - Homepage URL：`APP_ORIGIN`（本地 `http://127.0.0.1:4173`；线上填 `https://你的域名`）
   - Authorization callback URL：`${APP_ORIGIN}/api/auth/github/callback`（必须完全一致）
4. 创建后记录 **Client ID**，点击 **Generate a new client secret** 得到 **Client Secret**。
5. 在本机 `.env` 或部署平台 Secrets 中设置：
   ```env
   GITHUB_CLIENT_ID=...
   GITHUB_CLIENT_SECRET=...
   GITHUB_CALLBACK_URL=http://127.0.0.1:4173/api/auth/github/callback
   ADMIN_GITHUB_USERNAMES=globalvertical
   ```
6. 重启服务。登录页点击“使用 GitHub OAuth 登录管理后台”，GitHub 授权后回调只按 `users` 表白名单绑定管理员；非白名单 GitHub 账号会被拒绝并写 `oauth_denied` 审计日志。管理员登录不使用也不保存 GitHub 密码。
7. 若使用 Supabase Auth 的 GitHub Provider：在 Supabase Dashboard → Authentication → Providers 启用 GitHub，填入 Client ID/Secret，回调 URL 使用 Supabase 提供的 `https://<project-ref>.supabase.co/auth/v1/callback`，并执行 `supabase/migrations/001_schema.sql` 中 `on_auth_user_link_admin` 触发器完成 auth 用户与 `public.users` 管理员白名单的绑定。

## 6. 模板引擎与四套上传文件

四套参考文件已复制到 `data/source-samples/`，`reference-rendered/` 保存经 WPS 转换后的版式依据。`npm run build:templates`（`server/scripts/build_templates.py`）将它们转换为占位符模板并写入 `data/templates/<code>/` 与 `manifest.json`：

| 模板 code | 名称 | 源文件目录 | 说明 |
| --- | --- | --- | --- |
| `zaoyi_company` | 造谊收款-公司模板 | `1.造谊收款为公司模版`（2054USD 六份文件） | 发票/提单 xlsx、合同/承诺书/确认书/装箱单 docx |
| `zaoyi_personal` | 造谊收款-个人模板 | 继承造谊公司版式 | 预留模板；发票/合同/提单/装箱单继承公司模板，承诺书/确认书切个人措辞与付款人签字；管理员可上传替换 |
| `global_personal` | 环球收款-个人模板 | `4.环球收款为个人模版`（197.6USD 六份文件） | 发票/提单 xlsx、合同/承诺书/确认书/装箱单 docx |
| `global_company` | 环球收款-公司模板 | `4.环球收款为公司模版`（2892USD 六份文件） | 发票/提单 xlsx、合同/承诺书/确认书/装箱单 docx |

- **版式保真**：发票与提单使用 openpyxl 直接修改原工作簿；合同、装箱单使用 python-docx 直接替换段落/表格文字，保留合并单元格、字体、表格线、打印区域与签章位置；承诺书/确认书按相同的 A4 公文版式生成（宋体/小四/固定行距/落款右对齐），统一加入“负责人/付款人已签字确认……由我司及业务员{姓名}（身份证号码{证件号}）共同承担”的真实性条款。
- **页眉 LOGO**：`server/scripts/render_pdf.py` 在 WPS/Edge 生成 PDF 后，用 PyMuPDF 在每一页页眉叠加公司 LOGO（来自 `company_profiles.logo_path`，可由业务员/管理员上传替换）与“卖方英文抬头 · 模板类型 · 单证类型”，再渲染 150dpi PNG 预览与搜词热区。
- **导出选择规则**：严格按 `businesses.finance_template_id + doc_type` 查 `template_bindings.is_active=1` → `template_files` 的当前文件套填；管理员设为当前版本或回滚后，旧缓存自动失效，下次预览/导出按新绑定重渲染。
- **占位符**：模板使用 `{{token}}`。`context.js` 覆盖合同号/发票号、合同日期/发票日期/付款日期/出具日期/开船日期/签发日期、卖方中英文名称/地址/电话/账号/账户名/开户行/银行地址/SWIFT/CNAPS、买方名称/地址/电话/联系人/负责人、业务员姓名/电话/身份证号、唛头、品名、包装数量、毛重、净重、体积、装运港、目的港、船名航次、运费金额、业务金额、到账金额、币种、确认书/承诺书收文对象、确认书勾选项、签章位置、页脚等全部字段。管理员上传新模板后系统会用 `parse_placeholders.py` 解析并展示占位符列表。
- **文件命名**：单证 PDF `合同号_单证类型_金额_版本号.pdf`；整套 ZIP `结汇单证_业务员姓名_客户名_合同号_日期.zip`；批量 ZIP `结汇单证_批量_时间戳.zip`。

### 6.1 2892USD 业务初始差异与审核动作（验收路径）

种子中 2892USD 业务（李琴，`WKJEAN261204101`）故意保留以下原始差异，财务登录后在右侧「校验与差异」面板可见并一键修正或双击字段行内修改：

1. 合同总价 USD2900 与发票金额 USD2892 不一致 → 红色阻断项（合同明细表与合同总价）。
2. 承诺书记载 USD2900 与发票/确认书 USD2892 不一致 → 红色阻断项。
3. 发票 Account Name 为 `CHANGSHA ZAOYI IMPORTING EXPORTING CO.LTD.`，但 SHIPPER 抬头为环球公司 → 红色阻断项（直接改为环球英文名）。
4. 合同账号 `431302888013002600913` 与发票账号 `431899991010004221226` 不一致 → 黄色提示，需在“最终收款账号”中选择其一确认（合同/发票同步使用）。
5. 提单最终目的地 `Fremantle,AUTRALIA` 拼写错误 → 黄色提示，改为 `Fremantle,AUSTRALIA`。
6. 装箱单 `4470KGS` 填在 N.W 列、G.W 为空 → 黄色提示，一键归位到 G.W 列并清空 N.W。

全部处理后阻断项清零，逐份勾选“已核对”六份单证后“审核通过并导出整套 ZIP”可用。修正过程与结果写入 `document_versions` 与 `audit_logs`。

其他种子业务：2054USD 业务确认书提及 `NOVELTY HOMES` 与买方 `RE PRESCOTT CO INC` 不一致（黄色提示不阻断）；197.6USD 业务发票账户名与环球抬头不一致（个人模板为黄色提示，不阻断）且业务员身份证号缺失（黄色提示）；所有单证日期逻辑正确。

## 7. 本地 RLS / 行级隔离验证步骤

本机采用后端行级守卫（等同于 RLS 行过滤）：
- `server/routes/businesses.js` 中业务列表、搜索、详情、附件、单证预览/页面图、版本、审计接口全部先经过 `loadBusinessForUser` 或 `owner_id` 过滤；
- 单证、到账、附件、版本、审计表的读写都通过业务归属进行二次校验；业务员只能操作 `owner_id = 自己 owner_id` 的业务。
- 越权读写统一返回 `403 RLS_DENIED`，并写入 `audit_logs(action='unauthorized_access')`。

手动验证（服务启动后）：

```bash
# 1) 业务员 A 登录，拿到 cookie-jar
curl -s -c leila.cookies -H 'Content-Type: application/json' \
  -d '{"identifier":"leila@example.com","password":"<由 DEMO_USER_PASSWORD 注入的值>"}' \
  http://127.0.0.1:4173/api/auth/login
curl -s -b leila.cookies http://127.0.0.1:4173/api/businesses        # 只返回 WKLEILA261211
curl -s -i -b leila.cookies http://127.0.0.1:4173/api/businesses/biz_jean_2892   # 403 RLS_DENIED
curl -s -i -b leila.cookies http://127.0.0.1:4173/api/businesses/biz_jean_2892/documents/invoice/preview  # 403

# 2) 业务员 B 登录，看不到 A 的业务，B 下载 A 的导出也被拒绝
curl -s -c fin.cookies -H 'Content-Type: application/json' \
  -d "{\"accountName\":\"Finance Department\",\"password\":\"<财务当前密码>\"}" \
  http://127.0.0.1:4173/api/auth/finance/login
curl -s -b fin.cookies http://127.0.0.1:4173/api/businesses        # 四笔全部可见

# 3) 财务全量审计中可见 unauthorized_access
curl -s -b fin.cookies 'http://127.0.0.1:4173/api/audit?action=unauthorized_access'
```

自动化验证：

```bash
# 先 npm run seed 并启动服务，再为本次运行设置新的财务强密码（勿写入源码）
E2E_NEW_FINANCE_PASSWORD='<测试用新强密码>' npm run test:e2e
# 结果应全部通过（当前 103 项断言，含业务员通知中心与 SSE 实时订阅可达性）；脚本会修改演示数据，结束后可再次 npm run seed 恢复
```

Supabase RLS 验证（若使用 Supabase 托管）：
1. Supabase SQL Editor 依次执行 `supabase/migrations/001_schema.sql`、`002_rls_policies.sql`、`seed_base.sql`，并写入四个演示业务员/财务/业务/单证的哈希数据（可在后端用 bcrypt 生成后插入）。
2. 用业务员 A 的 JWT 调用 REST：`GET /rest/v1/businesses` 仅返回 `owner_id=A` 行；`GET /rest/v1/businesses?id=eq.<B的业务ID>` 返回空；直接 `PATCH` 他人业务被 RLS 拒绝。
3. 用业务员 A 插入 `owner_id` 为 B 的 business 会因 `WITH CHECK` 被拒绝。
4. 用财务 JWT：`GET /rest/v1/businesses` 返回全部；可写入 `document_versions`、`audit_logs`；`DELETE /rest/v1/businesses?id=eq.<ID>` 不删除任何行（无 DELETE 策略）。
5. 用管理员 JWT：可更新 `templates`/`template_files`/`template_bindings`/`company_profiles`/`finance_settings`；不能删除业务。
6. 匿名（anon）访问任一业务表都应被拒绝（所有表已收回 anon 权限且启用 RLS）。

## 8. 管理员操作说明

- **业务员账号**：查看独立 `owner_id`、业务数/待审数；禁用会立即注销其所有会话，启用后恢复登录；重置六位数字密码会生成随机 6 位数字、bcrypt 哈希存储、注销旧会话并通过站内消息通知本人，临时密码只在弹窗中显示一次且不写入日志/审计明细。
- **财务账号**：固定名称不可修改；启停用、强制首次修改开关、重置为临时强密码（下次登录强制修改）。
- **模板与公司抬头**：四套抬头 × 六类单证绑定矩阵，显示已上传/预留继承/自定义版本状态；点击单元格可预览套填效果、上传 xlsx/docx/pdf/html（自动解析并展示占位符）、设为当前版本、回滚旧版本；可编辑模板名称/颜色/收款账号/承诺书与确认书收文对象；下方可维护“造谊进出口/环球沃客”公司资料、电话、默认业务员、银行信息与 LOGO。
- **审计日志**：按操作类型、关键词、日期范围检索；行展开查看完整 detail、before/after、IP、User-Agent。
- **备份与恢复**：导出 JSON（`GET /api/backup/export`）、恢复导入（`POST /api/backup/import`，body `{ backup, mode: 'skip' | 'overwrite' }`）；校验 `schema_version=1`、必需表数组、业务/主键字段；恢复不覆盖现有用户密码/角色，不删除审计日志，冲突业务按策略跳过或重建后写入。

## 9. 部署指南

### 9.1 云端生产部署（腾讯云 + Tailscale Funnel + GitHub）

本项目是一个**有状态**应用：SQLite 文件 + 上传文件 + ZIP + WPS COM/Python 子进程运行在带持久磁盘的 Windows 机器上。现已迁移到腾讯云 7×24 Windows 服务器，**不再依赖个人电脑开机或本地 VPN**。

- **公网地址**：`https://settlement-cloud.taile5b846.ts.net/`。云端 Tailscale 节点 `settlement-cloud` 加入 `globalvertical.github` tailnet，由其 Funnel 将 HTTPS 流量转发到云端 `http://127.0.0.1:4173`。Tailscale 服务以 unattended 模式开机自启，无需本机在线。查看状态：`tailscale status`、`tailscale funnel status`。
- **云服务器**：腾讯云 CVM（上海二区，Windows Server 2019 数据中心版 64 位中文版，标准型 S5，2 核 2G，50GB 系统盘，3Mbps）。属腾讯云新用户 1 个月免费试用，**2027-01-23 到期**，到期前需在腾讯云控制台续费或迁移；实例已重置强密码并配置 Windows 登录。
- **运行环境**：Node.js v24.22.0、Python 3.12.10（python-docx / openpyxl / PyMuPDF）、WPS Office 12.1.0.30323（COM 已注册）、Microsoft Edge（headless HTML→PDF 已验证）、Tailscale 1.106.6。项目目录 `C:\apps\settlement-docs`；SQLite `data\settlement.sqlite`、模板 `data\templates`、上传文件 `data\uploads` 均在 C 盘持久化。
- **进程守护**：Windows 任务计划 `SettlementDocsCloud` 在系统启动时以 Administrator 身份运行 `start-cloud.cmd`，执行 `node server\index.js` 并写入 `data\cloud-server.log`。重启/查看命令（管理员 PowerShell）：`Stop-ScheduledTask SettlementDocsCloud`、`Start-ScheduledTask SettlementDocsCloud`、`Get-ScheduledTask SettlementDocsCloud`。已实测重启服务器后应用、WPS 预览与 Funnel 均自动恢复。
- **自动备份**：Windows 任务计划 `SettlementDocsCloudBackup` 每日 03:30 以 SYSTEM 身份运行 `server\scripts\cloud-backup.mjs`，生成 `data\backups\cloud\cloud-backup-<UTC时间>.zip`（SQLite 一致性快照 + uploads + templates + source-samples，保留最近 14 份，不包含 `.env` 密钥）；已实际执行成功。
- **GitHub 源码仓库**：`https://github.com/globalvertical/settlement-docs`；GitHub Pages 入口 `https://globalvertical.github.io/settlement-docs/` 由 `docs/index.html` 自动跳转到云端地址。
- **OAuth 回调**：GitHub OAuth App `GlobalVertical Settlement Docs` 已添加 `https://settlement-cloud.taile5b846.ts.net/api/auth/github/callback`（同时保留本地开发回调）。云端 `.env` 设置 `APP_ORIGIN=https://settlement-cloud.taile5b846.ts.net`、`GITHUB_CALLBACK_URL=https://settlement-cloud.taile5b846.ts.net/api/auth/github/callback`、`COOKIE_SECURE=auto`；云端直连 GitHub，不需要本机代理，`GITHUB_OAUTH_PROXY` 留空。管理员 GitHub OAuth 登录已在云端验证成功。
- **实时同步**：公网页面加载同源 `/api` 与 SSE `/api/events`；业务员提交后，财务端通过 SSE 即时收到 `business_submitted` 事件并刷新待审核队列/弹窗提醒；财务修改/审核/作废后，业务员端收到 `finance_edited` / `business_approved` / `business_voided` 并刷新预览与通知；另有 18–25 秒轮询兜底。迁移前已在本地完成完整双端实时同步验收，证据截图：[22-public-realtime-sync.png](docs/screenshots/22-public-realtime-sync.png)。迁移后在云服务器上使用隔离测试库再次完成双端验收：财务与业务员登录、财务列表可见、业务员撤回/重新提交、财务端无刷新收到 `business_withdrawn` / `business_submitted`、财务打回、业务员端无刷新收到 `business_returned`，15 项检查全部通过；生产库未参与测试修改。
- **数据迁移**：从本地 SQLite 一致性快照迁移；迁移时含 9 个用户、6 笔业务、36 份单证、67 条审计日志、24 个模板文件记录、5 笔到账、4 个附件、8 条通知、6 个会话，数量与云端健康检查一致。业务员登录、数据库查询、xlsx/docx 模板经 WPS 生成 PDF 预览均已验证。迁移后新业务只写云端数据库；本机数据仅作为只读回退副本。
- **本地地址**：`http://127.0.0.1:4173` 仅作开发/回退；迁移后本机旧 Tailscale Funnel 与本地生产服务停止，避免出现本地与云端两份数据。
- **管理员密码**：云服务器安全组与 Windows 管理员凭据由项目负责人单独保管；不要把 `.env`、`data/` 或服务器登录信息提交到 GitHub。

### 9.2 Vercel / Cloudflare Pages / Netlify 免费层

免费静态托管可承载**前端**，但上述平台的无状态 Serverless 函数不适合本项目的 SQLite 持久化与 WPS COM/PDF 渲染。推荐拆分：

1. **前端**（`web/dist`）：`npm run build` 后将 `web/dist` 部署到 Vercel / Netlify / Cloudflare Pages（Build command `npm run build`，Output directory `web/dist`，Node 22+）。给前端加一条 `/api/*` 反向代理到后端公网地址（Vercel `vercel.json` rewrites、Netlify `_redirects`、Cloudflare Pages Functions 均可）。
2. **后端**：部署到带持久磁盘与 Windows 环境的云主机/VPS，或改造为 Linux + LibreOffice 的 Docker 服务（挂载 `data/` 持久卷），设置全部环境变量并使用 `npm start`。数据库文件、`data/uploads`、`data/exports` 必须位于持久卷。
3. **Supabase 免费层方案**：若希望全托管，使用 `supabase/migrations` 建表与 RLS，启用 Supabase Storage（私密 bucket）与 Realtime，把 `server/` 的数据访问层替换为 Supabase JS service-role / Edge Functions，认证改用 Supabase Auth（GitHub Provider + Email/Password），管理员通过 `users` 白名单触发器绑定。模板套填/PDF 转码则放到能运行 Python/LibreOffice 的独立 Worker（Vercel 免费层不能运行 WPS，需要容器化转换服务）。本仓库提供的 SQL/RLS 已为这条路线准备好数据结构与安全策略。

## 10. 环境变量清单

见根目录 [`.env.example`](.env.example)。全部变量名：

`PORT`、`HOST`、`NODE_ENV`、`APP_ORIGIN`、`COOKIE_SECURE`、`PYTHON_BIN`、`POWERSHELL_BIN`、`DATA_DIR`、`MSEDGE_BIN`、`SESSION_SECRET`、`DEMO_USER_PASSWORD`、`FINANCE_INITIAL_PASSWORD`、`FINANCE_FORCE_CHANGE_ON_FIRST_LOGIN`、`ADMIN_GITHUB_USERNAMES`、`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`GITHUB_CALLBACK_URL`、`GITHUB_OAUTH_PROXY`（可选，服务器只能经 HTTP 代理访问 github.com 时设置）、`SUPABASE_URL`、`SUPABASE_ANON_KEY`、`SUPABASE_SERVICE_ROLE_KEY`、`COMPANY_PHONE`（可选，初始化公司电话）。

> 云端生产环境可直连 GitHub，`GITHUB_OAUTH_PROXY` 留空；本地开发环境如直连 github.com 会被重置，可按需设置 `GITHUB_OAUTH_PROXY=http://127.0.0.1:10808`。云端生产 `.env` 使用 `APP_ORIGIN=https://settlement-cloud.taile5b846.ts.net`、`COOKIE_SECURE=auto`；GitHub OAuth App 同时登记了云端回调与本地开发回调。

- `.env.example` 只有变量名与说明，没有真实值。
- `.env` 已被 `.gitignore` 忽略；生产环境请使用平台 Secrets 面板注入，不提交仓库、不写入镜像或日志。
- 代码、种子 JSON、SQL 与前端 bundle 中不含任何财务密码、业务员密码、GitHub 密码、OAuth Client Secret、数据库连接串或 JWT Secret。

## 11. 常见问题

- **预览很慢/首次生成时间**：首次打开某份单证需要调用 WPS 将 docx/xlsx 转为 PDF 并渲染页面，约需 4–8 秒；之后命中缓存即时打开。财务修改字段后仅该单证重新渲染。种子初始化后可在后台依次打开六份单证预热。
- **单证预览空白或圆环**：通常是 WPS COM 被其他 WPS 进程占用或 Python 路径错误。查看 `data/server.log` 与接口错误，确认 `.env` 中 `PYTHON_BIN` 指向已安装 `python-docx/openpyxl/pymupdf` 的 Python；重试按钮会重新生成。
- **上传 HTML 模板转 PDF 失败**：安装 Edge/Chrome 或设置 `MSEDGE_BIN`。需要以有权限启动子进程的系统用户运行服务（本机部署使用 `danger-full-access`/普通桌面会话）。
- **管理员 OAuth 报错 `redirect_uri`**：检查 GitHub OAuth App 的 Callback URL 与 `.env` 的 `GITHUB_CALLBACK_URL`、`APP_ORIGIN` 完全一致（含 http/https 与端口）。
- **管理员重置密码后旧密码不能登录**：这是预期行为；财务重置后下次登录必须立即修改初始密码。
- **数据重置**：`npm run seed`（`node server/seed.js --force`）会清空并重建账号/业务/单证/审计等全部业务表并恢复四笔演示业务；`data/uploads` 与 `data/exports` 中不被新数据引用的旧文件可手动清理。
- **模板重建**：若参考目录路径变化，可修改 `server/scripts/build_templates.py` 顶部的 `REF_BASE` / `REF_RENDERED`，再执行 `npm run build:templates` 与 `npm run seed`。

## 12. 许可与说明

本项目为按需求定制交付的完整应用代码与演示数据；上传的参考文件仅用于本系统模板构建与演示验证。请在生产使用前替换演示账号的密码、启用 HTTPS 与 Cookie Secure、限制 `.env` / `data/` 访问权限，并按需接入真实 OCR 服务与 Supabase/对象存储。
