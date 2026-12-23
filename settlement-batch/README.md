# 结汇资料批量工作台

> 业务一张 Excel，财务上传后批量生成六份结汇资料、预览、修改、按业务员打包导出 ZIP。

- **在线使用（GitHub Pages）**：<https://globalvertical.github.io/settlement-docs/batch/>
- **原业务 / 财务审核系统**（保留未动）：<https://settlement-cloud.taile5b846.ts.net/>
- **GitHub 仓库**：<https://github.com/globalvertical/settlement-docs>

本工具是对老板“不要业务端 / 财务端互通”要求的新增简化流程，独立部署在原仓库的 `docs/batch/` 下，**不依赖原系统的登录、数据库或审核状态**；原系统仍可直接访问。

## 1. 交付物

| 文件 | 用途 |
| --- | --- |
| [public/template.xlsx](public/template.xlsx) | 空白 Excel 模板，业务填写 |
| [public/example.xlsx](public/example.xlsx) | 四套真实参考样例，可用来试填和验收 |
| 本目录 `src/` `public/` `tools/` | 网页源码、模板资产、生成与验证脚本 |

在线网页的首页也提供两个 Excel 的直接下载（同一份文件）。

## 2. 三步流程

1. **业务填写 Excel**：一个文件里四张业务表（造谊-公司、造谊-个人、环球-个人、环球-公司），每行一个单号。带 `*` 为必填，其余灰色表头可留空自动。
2. **财务上传**：打开在线工作台，拖入 Excel；**一个或多个 Excel 可以一次拖入**（例如每位业务员各自交一份），系统会合并成同一批。系统按工作表识别模板，并逐行读取 `收款抬头*`；即使某行改用其他抬头，也会按该行抬头重新匹配卖方与账号。
3. **核对 / 修改 / 导出**：
   - 点击任一单号可预览六份资料（实时按填写内容渲染）；
   - 修改任意字段后保存，生成新版本并重新生成六份单证；
   - 标记“已核对”；
   - 按业务员筛选 / 点击“按业务员批量导出”，生成该业务员全部单号的 ZIP；
   - 也可勾选多单后导出所选，或按业务员分文件夹导出全部。

## 3. Excel 模板

- 工作表：`使用说明`、`造谊-公司`、`造谊-个人`、`环球-个人`、`环球-公司`、`填写选项`。
- 每张业务表第 13 行为表头，第 14 行起预留 200 行；不要改表头、工作表名和固定抬头区。
- 共 **40 个字段**，覆盖四套参考包中六份单证的全部可变信息；定义在 `shared/config.json`，Excel 生成、网页解析、字段校验共用这一份配置。
- `收款抬头*` 每行已预填本表模板；`客户类型*` 决定承诺书是否带“付款公司没有公章、负责人签字”条款。
- 四套抬头、卖方、合同账号、发票账号内置在 `shared/config.json`，生成时强制带入，**不读取也不信任表格中的任何账号文本**。
- 单元格默认文本 / 日期 / 数字格式已设好；`业务员身份证号*` 等列强制文本格式，避免 18 位号码变成科学计数法。
- 下拉选项：收款抬头、客户类型、币种、客户国家（中/英）、目的地代码、确认书勾选。
- 空行处理：只有填了合同号、客户、金额、日期等业务字段的行才会被读取。模板预填的 200 行 `收款抬头` / `客户类型` 不会生成空单。

### 自动规则

| 留空项 | 自动取值 |
| --- | --- |
| 发票号 / 提单号 | 合同号 |
| 业务员英文名 | 业务员 |
| 客户联系人 | 客户名称 |
| 负责人 / 签字人 | 客户联系人（再缺省为客户名称） |
| 付款人名称 | 客户名称 |
| 最终目的地 | 目的港 |
| 唛头 | N/M |
| 确认书相对方 | 客户名称 |
| 确认书勾选 | 一致 |

只填 `收款抬头` 和 `客户类型` 的空行会被忽略；如果整张表没有任何业务字段，则不会出现在工作台。

## 4. 四套抬头与账号（生成时自动匹配）

| 工作表 | 收款抬头 | 卖方（中 / 英） | 合同收款账号 | 发票收款账号 |
| --- | --- | --- | --- | --- |
| 造谊-公司 | 造谊收款-公司模板 | 长沙造谊进出口贸易有限公司 / CHANGSHA ZAOYI IMPORTING EXPORTING CO.LTD. | 431302888143000011292 | 431302888143000011292 |
| 造谊-个人 | 造谊收款-个人模板 | 同上 | 431302888143000011292 | 431302888143000011292 |
| 环球-个人 | 环球收款-个人模板 | 长沙市环球沃客供应链管理有限公司 / Changsha Global Walker Supply Chain Management Co., Ltd | 431302888013002600913 | 431899991010004221226 |
| 环球-公司 | 环球收款-公司模板 | 同上 | 431302888013002600913 | 431899991010004221226 |

所有模板：SWIFT `COMMCNSHCSA`、CNAPS `301551000018`、邮编 `410005`、开户行 `BANK OF COMMUNICATIONS HUNAN BRANCH`、承诺书收文对象 `交通银行长沙科大支行`、确认书收文对象 `交通银行湖南省分行`。

### 自查结论（对照 `E:\结汇资料\参考数据` 四个压缩包）

- 四套参考包均为 6 份单证：形式发票、销售合同、承诺书、款项性质确认书、提单、装箱单；四套的卖方/账户/收文对象逐项核对一致。
- **环球发票参考样例存在印刷错误**：`2892USD 发票.xlsx` 的 Account Name 写成了 `CHANGSHA ZAOYI IMPORTING EXPORTING CO.LTD.`，实际收款主体是环球。生成时强制使用 `Changsha Global Walker Supply Chain Management Co., Ltd`；环球合同使用合同账号 `431302888013002600913`，环球发票使用发票账号 `431899991010004221226`。`tools/verify_outputs.py` 会自动检测该参考错误并断言生成结果中不存在 `CHANGSHA ZAOYI` / `长沙造谊`。
- 造谊两套生成的任何文件中都不会出现 Global Walker；环球两套生成的任何文件中都不会出现造谊抬头。
- 每个模板、每个字段的取值都在 `tools/verify_outputs.py` 中通过独立读取生成文件（`python-docx` / `openpyxl`）核对，而不仅检查内存数据：4 个样例 + 9 单批量样例共 **1506 条断言**全部通过。
- 参考包中的 `.doc` 先用 WPS 转成 `.docx` 作为版式依据；`合同`、`装箱单`、`发票`、`提单` 复用转换后的模板源文件，`承诺书`、`款项性质确认书` 按参考包措辞在网页端生成 Word，保证四套模板都能正确套填。

## 5. 网页功能

- **只做财务这一端**：没有登录、没有业务员端、没有审核状态机；业务只填 Excel。
- **多文件合并**：一次可选择 / 拖入多个 Excel（例如业务员各自填写自己那份），系统按文件顺序、工作表顺序、行顺序合并为同一批，单号不重排；重复合同号会提示并自动给导出文件夹加序号。
- **自动识别**：按工作表名 + 每行 `收款抬头*` 识别四套模板；抬头被改选后自动切换卖方和账户。
- **预览**：六份资料各有对应的 A4 风格预览，发票、合同、承诺书、确认书、提单、装箱单与生成内容同源，修改后实时刷新。
- **修改与版本**：可修改全部 40 个字段；保存前按必填项、日期、金额、国家对应关系、抬头配置进行校验；保存后版本号 +1，并清空核对标记。
- **批量导出**：
  - 按业务员导出：只包含该业务员全部单号，一个单号一个文件夹；
  - 导出所选：勾选多个已完整的单号合并为一个 ZIP，按业务员分文件夹；
  - 单个导出：ZIP 根目录直接放六份单证。
  - 某个业务员名下有需修正单号时，整人导出按钮会锁定，避免漏单；修正后即可导出。
- **ZIP 内容**：每单 6 份 Office 文件（形式发票 PI、销售合同、承诺书、款项性质确认书、提单、装箱单）+ `单证信息.txt`；批量 ZIP 根目录另附 `导出清单.txt`。文件名为 `合同号_单证名_金额币种_v版本.扩展名`。
- **持久化**：当前批次和财务修改保存在本机浏览器 `localStorage`；刷新或重新打开仍在，替换 Excel 会重新开始一批。数据不会上传到服务器。
- **移动端**：页面、列表、审核弹窗都有响应式布局；大表在手机上横向滚动。

> 说明：ZIP 中交付的是与四个参考包格式一致的 **Word / Excel 原件**（可直接再编辑、盖印章、转 PDF）；当前版本未在浏览器内生成 PDF。如银行需要 PDF，可在 WPS / Word / Excel 中打开原件后一键导出。

## 6. 技术实现

- 纯静态站点：React 18 + Vite 6，构建产物在 `dist/`，由 GitHub Pages 托管，**无需后端**。
- Excel 读取：SheetJS `xlsx`（读取显示文本，避免时区把日期挪一天）。
- Excel 输出：ExcelJS 在原 `.xlsx` 模板中替换占位符（保留原有版式、字体、合并单元格与打印设置）。
- Word 输出：`docxtemplater` 套填合同 / 装箱单；承诺书 / 确认书由 `docx` 库按参考措辞与固定版式生成。
- ZIP：JSZip，UTF-8 文件名与内容。
- 模板源文件：`public/templates/<template_code>/`（由原项目 `data/templates` 复制，仅使用 `invoice.xlsx`、`bill_of_lading.xlsx`、`contract.docx`、`packing_list.docx` 四个文件）。
- 页面样式：纯手写 CSS（米白 + 海军蓝 + 铜色；排版优先清晰）。

目录：

```
settlement-batch/
├─ shared/config.json       四套抬头/账户、40 个字段、下拉选项（唯一真相源）
├─ shared/samples.json      四套参考样例（用于示例表与验证）
├─ public/
│  ├─ template.xlsx         空白 Excel 模板
│  ├─ example.xlsx          填写示例
│  ├─ logo.png
│  └─ templates/            四套模板源文件
├─ src/
│  ├─ App.jsx               上传页 / 工作台 / 导出弹窗
│  ├─ components/DocumentPreview.jsx  六份资料预览
│  ├─ domain/parser.js      Excel 解析与逐行识别
│  ├─ domain/normalize.js   日期 / 金额 / 默认值 / 校验
│  ├─ domain/context.js     单证数据上下文（卖方账号强制来自配置）
│  ├─ domain/documents.js   xlsx / docx 生成
│  ├─ domain/export.js      ZIP 打包与按业务员分组
│  └─ styles.css
├─ tools/
│  ├─ generate_excel.py     生成模板与示例
│  ├─ make_qa_batch.py      生成 9 单批量测试表
│  ├─ test-domain.mjs       领域层与 ZIP 结构测试
│  ├─ qa-generate.mjs       批量生成 4 + 9 单 QA 文件
│  ├─ verify_outputs.py     独立核对生成文件（1506 条断言）
│  ├─ ui-test.mjs           页面端到端测试
│  └─ ui-batch-test.mjs     9 单 / 按业务员导出测试
├─ qa-output/               4 单 QA 产物
├─ qa-batch-out/            9 单 QA 产物（含各业务员 ZIP）
└─ qa-ui/                   页面验收截图与导出 ZIP
```

## 7. 本地开发与验证

```bash
# 进入项目
cd settlement-batch

# 安装依赖（Node >= 22.5，本项目实际使用 Node 24）
npm install

# 生成 Excel 模板 / 示例（需要 Python + openpyxl）
python tools/generate_excel.py

# 本地预览（先构建再预览）
npm run build
npm run preview -- --port 5180

# 生成验收文件
python tools/make_qa_batch.py
node tools/qa-generate.mjs
python tools/verify_outputs.py

# 页面端到端（需本机已安装 Edge；默认连接 http://127.0.0.1:5180/）
node tools/ui-test.mjs
node tools/ui-batch-test.mjs
node tools/ui-multifile-test.mjs  # 两个 Excel 一次拖入合并 / 按业务员导出
node tools/ui-invalid-test.mjs    # 缺必填项时：禁用保存 / 禁用整人导出 / 提示原因
```

Windows 上，构建过程中如遇 esbuild 临时目录权限错误，可把 `TEMP`/`TMP` 指向项目内新建的 `.tmp/` 后重试（本次已验证）。

## 8. 发布

构建后把 `dist/` 的内容上传到原仓库的 `docs/batch/`，并把 `docs/index.html` 换成新入口页即可。当前线上地址：

<https://globalvertical.github.io/settlement-docs/batch/>

部署/重新发布脚本：`tools/deploy-gh.mjs`（从项目外的 `work/.token` 或 `.secrets/gh_token.txt` 读取本机令牌，令牌不上传、不写进源码；本次运行后请妥善保管）。脚本会把 `dist/` 发布到 `docs/batch/`，并同步本目录源码到仓库的 `settlement-batch/` 供维护。

## 9. 已知边界

- 一个单号一行：单号多个品名时请按报关/提单合并口径填写；如多行共用同一合同号，系统仍会生成多套，但文件名文件夹会自动加序号避免覆盖（并给出提示）。
- 客户国家、英文、目的地代码三项填了以后网页只校验是否与常用对照表一致并给提示，不自动改写，以尊重原始填写。
- 生成资料为可编辑 Office 文件，不含 PDF 与电子签章；核对标记与修改仅保存在当前浏览器，本机清浏览器数据或换电脑会丢失（可重新上传原 Excel）。
- 币种支持 USD / CNY / GBP / EUR / AUD / HKD / NZD / CAD / SGD / JPY；金额校验只校验数值，不做汇率折算。
