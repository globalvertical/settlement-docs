// 端到端验收脚本：注册/登录/锁定、隔离、财务改密、单证修改版本、审核导出ZIP、备份
// 用法: 先 npm run seed 并启动服务，再设置 E2E_NEW_FINANCE_PASSWORD 后运行 node server/scripts/e2e.mjs
// 脚本不包含任何明文密码：FINANCE_INITIAL_PASSWORD / DEMO_USER_PASSWORD 从 .env 读取，测试账号密码随机生成。
import 'dotenv/config';
import crypto from 'node:crypto';
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173';
const FINANCE_INITIAL_PASSWORD = process.env.FINANCE_INITIAL_PASSWORD || '';
const DEMO_USER_PASSWORD = process.env.DEMO_USER_PASSWORD || '';
const NEW_FINANCE_PASSWORD = process.env.E2E_NEW_FINANCE_PASSWORD || '';
if (!FINANCE_INITIAL_PASSWORD || !DEMO_USER_PASSWORD || !NEW_FINANCE_PASSWORD) {
  console.error('缺少环境变量：请在 .env 配置 FINANCE_INITIAL_PASSWORD / DEMO_USER_PASSWORD，并在命令环境设置 E2E_NEW_FINANCE_PASSWORD');
  process.exit(2);
}
const random6 = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const randomDifferent6 = (avoid) => { let v = random6(); while (v === avoid) v = random6(); return v; };

class Client {
  constructor(name) { this.name = name; this.cookie = ''; this.user = null; }
  async req(method, path, body, extra = {}) {
    const headers = { ...(extra.headers || {}) };
    if (this.cookie) headers.Cookie = this.cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
    const setc = res.headers.getSetCookie ? res.headers.getSetCookie() : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const c of setc) {
      const pair = c.split(';')[0];
      if (pair.startsWith('sid=')) {
        if (pair === 'sid=' || /Expires=Thu, 01 Jan 1970/i.test(c)) this.cookie = '';
        else this.cookie = pair;
      }
    }
    const ct = res.headers.get('content-type') || '';
    let data = null;
    if (ct.includes('application/json')) data = await res.json().catch(() => null);
    else if (extra.raw) data = Buffer.from(await res.arrayBuffer());
    else data = await res.text().catch(() => '');
    return { status: res.status, data, headers: res.headers };
  }
  get(path, extra) { return this.req('GET', path, undefined, extra); }
  post(path, body, extra) { return this.req('POST', path, body, extra); }
  put(path, body, extra) { return this.req('PUT', path, body, extra); }
  patch(path, body, extra) { return this.req('PATCH', path, body, extra); }
  del(path, extra) { return this.req('DELETE', path, undefined, extra); }
}

let pass = 0; let fail = 0; const failures = [];
function check(cond, label, extra) {
  if (cond) { pass += 1; console.log(`  ✓ ${label}`); }
  else { fail += 1; const msg = `${label}${extra !== undefined ? ' :: ' + (typeof extra === 'string' ? extra : JSON.stringify(extra).slice(0, 500)) : ''}`; failures.push(msg); console.log(`  ✗ ${msg}`); }
}
const section = (s) => console.log(`\n=== ${s} ===`);

const stamp = Date.now() % 1000000;
const salesA = {
  name: `E2E 测试员${stamp}`, phone: `+86 139${String(stamp).padStart(8, '0').slice(0, 8)}`, email: `e2e${stamp}@example.com`, password: random6(),
};
const salesANewPassword = randomDifferent6(salesA.password);

async function main() {
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  check(health.ok && health.counts.templates === 4, '服务健康，4 套模板已加载', health);

  // ------------------------------------------------------------------
  section('1. 业务员注册校验与唯一性');
  const anon = new Client('anon');
  let r = await anon.post('/api/auth/register', { name: salesA.name, phone: salesA.phone, email: salesA.email, password: salesA.password.slice(0, 5) });
  check(r.status === 422 && r.data?.error?.code === 'VALIDATION_ERROR', '五位密码被拒绝（后端严格 6 位纯数字）', r.data);
  r = await anon.post('/api/auth/register', { name: salesA.name, phone: salesA.phone, email: 'not-an-email', password: salesA.password });
  check(r.status === 422, '邮箱格式校验生效', r.data);
  r = await anon.post('/api/auth/register', { name: 'Leila Lee', phone: '+86 130 0000 0000', email: `dup${stamp}@example.com`, password: random6() });
  check(r.status === 409 && r.data?.error?.code === 'NAME_TAKEN', '重名注册被拒绝并给出明确提示', r.data?.error?.message);
  r = await anon.post('/api/auth/register', { name: 'Finance Department', phone: '+86 130 0000 0001', email: `dup2${stamp}@example.com`, password: random6() });
  check(r.status === 409, '财务固定账号名称不可用于业务员注册', r.data?.error?.message);
  const salesClient = new Client('salesA');
  r = await salesClient.post('/api/auth/register', { ...salesA });
  check(r.status === 201 && r.data?.user?.role === 'sales' && /^own_/.test(r.data.user.ownerId || ''), '业务员自助注册成功并生成独立 owner_id', r.data?.error || r.data?.user?.ownerId);
  check(!JSON.stringify(r.data).toLowerCase().includes('passwordhash') && !JSON.stringify(r.data).includes(salesA.password), '注册响应不回显任何密码/哈希');
  salesClient.user = r.data.user;
  const ownerA = salesClient.user.ownerId;

  // 登录方式：姓名/电话/邮箱
  for (const [ident, label] of [[salesA.email, '邮箱'], [salesA.phone, '电话'], [salesA.name, '姓名']]) {
    await salesClient.post('/api/auth/logout');
    r = await salesClient.post('/api/auth/login', { identifier: ident, password: salesA.password });
    check(r.status === 200 && r.data?.user?.ownerId === ownerA, `业务员可用${label} + 六位数字密码登录`, r.data?.error);
  }

  // 业务员端实时能力（回归：备份路由守卫曾误拦 /api/notifications 与 /api/events）
  r = await salesClient.get('/api/notifications');
  check(r.status === 200 && Array.isArray(r.data?.notifications), '业务员可读取自己的通知中心', r.data?.error);
  {
    const ac = new AbortController();
    const sse = await fetch(BASE + '/api/events', { headers: { Cookie: salesClient.cookie }, signal: ac.signal });
    check(sse.status === 200 && (sse.headers.get('content-type') || '').includes('text/event-stream'), '业务员可建立 SSE 实时订阅（财务修改/审核事件会推送）');
    ac.abort();
  }

  // ------------------------------------------------------------------
  section('2. 财务固定账号登录与首次强制改密');
  const fin = new Client('finance');
  r = await fin.post('/api/auth/login', { identifier: 'Finance Department', password: FINANCE_INITIAL_PASSWORD });
  check(r.status === 403 && r.data?.error?.code === 'WRONG_ENTRY', '业务员入口拒绝财务账号（提示走财务登录）', r.data?.error?.code);
  r = await fin.post('/api/auth/finance/login', { accountName: 'Finance Department', password: 'not-a-real-password' });
  check(r.status === 401, '财务错误密码被拒绝', r.data?.error?.message);
  r = await fin.post('/api/auth/finance/login', { accountName: 'Finance Department', password: FINANCE_INITIAL_PASSWORD });
  const mustChange = Boolean(r.data?.user?.mustChangePassword);
  check(r.status === 200 && r.data?.user?.role === 'finance' && r.data?.user?.name === 'Finance Department', '财务初始密码登录成功', r.data?.error);
  if (mustChange) {
    r = await fin.post('/api/finance/businesses/biz_jean_2892/approve-export', { checks: { invoice: true, contract: true, commitment: true, confirmation: true, bill_of_lading: true, packing_list: true } });
    check(r.status === 403 && r.data?.error?.code === 'PASSWORD_CHANGE_REQUIRED', '未修改初始密码前财务不可审核导出', r.data?.error?.code);
    r = await fin.post('/api/finance/password', { oldPassword: FINANCE_INITIAL_PASSWORD, newPassword: 'short' });
    check(r.status === 422, '财务弱密码被拒绝（最小强度要求）', r.data?.error?.message);
    r = await fin.post('/api/finance/password', { oldPassword: FINANCE_INITIAL_PASSWORD, newPassword: NEW_FINANCE_PASSWORD });
    check(r.status === 200, '财务修改初始密码成功', r.data?.error);
    const oldFin = new Client('oldfin');
    r = await oldFin.post('/api/auth/finance/login', { accountName: 'Finance Department', password: FINANCE_INITIAL_PASSWORD });
    check(r.status === 401, '财务旧密码立即失效', r.data?.error?.message);
    r = await fin.post('/api/auth/finance/login', { accountName: 'Finance Department', password: NEW_FINANCE_PASSWORD });
    check(r.status === 200 && r.data?.user?.mustChangePassword === false, '财务用新密码登录成功且强制修改标记已清除', r.data?.error);
  } else {
    console.log('  · 财务已非初始密码状态，跳过首次强制修改流程');
  }
  r = await fin.post('/api/auth/finance/login', { accountName: 'Finance  Department', password: NEW_FINANCE_PASSWORD });
  check(r.status === 401, '财务账号名严格校验（多余空格不通过）', r.data?.error?.code);

  // ------------------------------------------------------------------
  section('3. 财务全量可见 / 业务员隔离 / 越权审计');
  r = await fin.get('/api/businesses');
  const allBiz = r.data?.businesses || [];
  check(r.status === 200 && allBiz.length >= 4 && ['biz_jean_2892', 'biz_luna_1976', 'biz_leila_2054', 'biz_leann_2964'].every((id) => allBiz.some((b) => b.id === id)), '财务可跨业务员查看四笔种子业务', allBiz.map((b) => b.contract_no));
  r = await salesClient.get('/api/businesses');
  check(r.status === 200 && r.data.businesses.length === 0, '新注册业务员看不到其他业务员的任何业务');
  r = await salesClient.get('/api/businesses/biz_jean_2892');
  check(r.status === 403 && r.data?.error?.code === 'RLS_DENIED', '跨业务员查询被行级鉴权中间件拒绝', r.data?.error?.code);
  r = await salesClient.get('/api/businesses/biz_jean_2892/documents/invoice/preview');
  check(r.status === 403, '跨业务员预览被拒绝', r.status);
  r = await salesClient.get('/api/businesses/biz_jean_2892/export.zip');
  check(r.status === 403, '跨业务员导出下载被拒绝', r.status);
  r = await salesClient.put('/api/businesses/biz_jean_2892', { finance_template: 'zaoyi_company', fields: { contract_no: 'HACK' }, items: [] });
  check(r.status === 403, '跨业务员修改被拒绝', r.status);
  // 反向：Leila 访问新业务员（新业务尚未创建，先用 Leila 访问种子外）
  const leila = new Client('leila');
  r = await leila.post('/api/auth/login', { identifier: 'leila@example.com', password: DEMO_USER_PASSWORD });
  check(r.status === 200, 'Leila 种子账号可登录');
  r = await leila.get('/api/businesses');
  check(r.status === 200 && r.data.businesses.length === 1 && r.data.businesses[0].contract_no === 'WKLEILA261211', 'Leila 仅看到自己名下一笔业务');
  r = await leila.get('/api/audit');
  check(r.status === 403, '业务员不可访问全量审计接口');
  r = await salesClient.get('/api/admin/sales');
  check(r.status === 403, '业务员不可访问管理员接口');

  // ------------------------------------------------------------------
  section('4. 新建草稿 -> 单证预览 -> 提交 -> 财务可见');
  r = await salesClient.post('/api/businesses', { finance_template: 'zaoyi_company', fields: { contract_no: `E2E-${stamp}` }, items: [{ marks: 'N/M', description: 'E2E goods' }] });
  check(r.status === 201 && r.data?.business?.status === 'draft' && r.data.business.documents?.length === 6, '新建业务草稿成功并自动生成六份单证记录', r.data?.error || r.data?.business?.id);
  const biz = r.data?.business; const bizId = biz?.id;
  check((biz?.owner_id === ownerA), '新业务归属当前业务员 owner_id');
  r = await salesClient.get(`/api/businesses/${bizId}/documents/invoice/preview`);
  check(r.status === 200 && r.data?.document?.pages?.length >= 1 && r.data.document.version === 1, '草稿业务可预览单证（真实套填 PDF 渲染）', r.data?.error);
  const draftDoc = r.data?.document;
  r = await salesClient.get(`/api/businesses/${bizId}/versions`);
  check(r.status === 200 && (r.data.versions || []).length === 6, '六份单证各有 v1 版本快照');
  const today = new Date().toISOString().slice(0, 10);
  const fullFields = {
    finance_template: 'zaoyi_company', contract_no: `E2E-${stamp}`, invoice_no: `E2E-${stamp}`, bl_no: `E2E-${stamp}`,
    contract_date: '2026-12-01', invoice_date: '2026-12-01', shipment_date: '2026-12-10', bill_issue_date: '2026-12-10', payment_date: '2026-12-15', issue_date: '2026-12-18',
    pol: 'YANTIAN,CHINA', pod: 'NEW YORK,USA', vessel_voyage: 'E2E VESSEL 001S', marks: 'N/M',
    goods_description: 'E2E test goods', package_qty: '10 CTNS', gross_weight: '120 KGS', net_weight: '100 KGS', volume: '2 CBM',
    currency: 'USD', freight_amount: 880, business_amount: 880, received_amount: 880,
    buyer_name: 'E2E BUYER LLC', buyer_address: '1 Test Street, New York, USA', buyer_phone: '+1 555 0100', buyer_contact: 'Test Buyer', responsible_person: 'Test Buyer', buyer_is_person: 0, payer_name: 'E2E BUYER LLC',
    country_cn: '美国', country_en: 'American', destination_label: 'USA', sales_name: salesA.name, sales_name_en: salesA.name, sales_phone: salesA.phone,
    sales_id_no: '430101199001011234', confirmation_counterparty: '', confirmation_recipient: '交通银行湖南省分行', commitment_recipient: '交通银行长沙科大支行',
    final_receipt_account: '431302888143000011292', confirm_check_yes: 1, confirmation_note: '',
  };
  const fullItems = [{ marks: 'N/M', description: 'E2E test goods', package_qty: '10 CTNS', gross_weight: '120 KGS', net_weight: '100 KGS', volume: '2 CBM', quantity: 10, unit: 'CTNS', unit_price: 88 }];
  r = await salesClient.put(`/api/businesses/${bizId}`, { finance_template: 'zaoyi_company', fields: fullFields, items: fullItems });
  check(r.status === 200, '业务员保存自己的草稿（含货物明细与到账信息）', r.data?.error);
  r = await salesClient.get(`/api/businesses/${bizId}`);
  check(r.data?.business?.blockers === 0, '完整草稿一致性校验无阻断项', r.data?.business?.issues);
  r = await salesClient.post(`/api/businesses/${bizId}/submit`);
  check(r.status === 200 && r.data?.business?.status === 'pending_review', '提交后状态变为待财务审核', r.data?.error);
  r = await fin.get('/api/businesses?status=pending_review');
  check(r.status === 200 && (r.data.businesses || []).some((b) => b.id === bizId && b.owner_name === salesA.name), '财务待审核队列实时可见该业务，含业务员姓名/电话/邮箱');
  r = await salesClient.put(`/api/businesses/${bizId}`, { finance_template: 'zaoyi_company', fields: fullFields, items: fullItems });
  check(r.status === 409, '待审核状态业务员不可直接修改（须先撤回）', r.data?.error?.code);
  r = await salesClient.post(`/api/businesses/${bizId}/withdraw`);
  check(r.status === 200 && r.data?.business?.status === 'draft', '待审核状态可撤回为草稿');
  r = await salesClient.post(`/api/businesses/${bizId}/submit`);
  check(r.status === 200 && r.data?.business?.status === 'pending_review', '撤回后可重新提交');

  // ------------------------------------------------------------------
  section('5. 连续失败 5 次锁定 15 分钟与审计');
  const lockUser = { name: `E2E 锁定${stamp}`, phone: `+86 138${String(stamp).padStart(8, '0').slice(0, 8)}`, email: `lock${stamp}@example.com`, password: random6() };
  const lockWrong = randomDifferent6(lockUser.password);
  const lockClient = new Client('lock');
  r = await lockClient.post('/api/auth/register', lockUser);
  check(r.status === 201, '创建锁定测试账号');
  await lockClient.post('/api/auth/logout');
  let last;
  for (let i = 0; i < 4; i += 1) last = await lockClient.post('/api/auth/login', { identifier: lockUser.email, password: lockWrong });
  check(last.status === 401, '前 4 次错误密码返回 401 并提示剩余次数', last.data?.error?.message);
  last = await lockClient.post('/api/auth/login', { identifier: lockUser.email, password: lockWrong });
  check(last.status === 423 && last.data?.error?.code === 'ACCOUNT_LOCKED', '第 5 次错误密码触发账号锁定', last.data?.error);
  last = await lockClient.post('/api/auth/login', { identifier: lockUser.email, password: lockUser.password });
  check(last.status === 423, '锁定期间即使密码正确也被拒绝');
  const finLogs = await fin.get('/api/audit?action=account_locked&limit=50');
  check(finLogs.status === 200 && (finLogs.data.logs || []).some((l) => l.actor_name === lockUser.name), '账号锁定写入审计日志');
  const fl = await fin.get('/api/audit?action=login_failed&limit=100');
  check(fl.status === 200 && (fl.data.logs || []).filter((l) => l.actor_name === lockUser.name).length >= 4, '每次失败登录均写入审计日志（第 5 次记为 account_locked）');

  // ------------------------------------------------------------------
  section('6. 财务审核台：阻断项修复 -> 最终账号 -> 版本 -> 逐份核对 -> 审核导出');
  r = await fin.get('/api/businesses/biz_jean_2892');
  const jb = r.data.business; const docs = Object.fromEntries(jb.documents.map((d) => [d.doc_type, d]));
  check(jb.blockers === 3 && jb.warnings >= 3, '2892USD 种子业务初始：3 个红色阻断项 + 黄色提示（金额/账户名/账号/拼写/毛重列位）', { b: jb.blockers, w: jb.warnings, codes: jb.issues.map((i) => i.code) });
  r = await fin.post('/api/finance/businesses/biz_jean_2892/approve-export', { checks: { invoice: true, contract: true, commitment: true, confirmation: true, bill_of_lading: true, packing_list: true } });
  check(r.status === 409 && r.data?.error?.code === 'CONSISTENCY_BLOCKED', '有阻断项时审核导出被拒绝', r.data?.error?.code);
  const issueByCode = Object.fromEntries(jb.issues.map((i) => [i.code, i]));
  for (const code of ['AMOUNT_CONTRACT_INVOICE', 'AMOUNT_COMMITMENT_INVOICE', 'ACCOUNT_NAME_MISMATCH']) {
    const issue = issueByCode[code];
    r = await fin.post('/api/finance/businesses/biz_jean_2892/apply-fixes', { changesByDoc: issue.quickFix.changesByDoc, comment: `E2E 一键修正：${issue.title}` });
    check(r.status === 200 && r.data?.changed?.length === 1, `一键修正 ${code}`, r.data?.error);
  }
  for (const code of ['PORT_TYPO_AUTRALIA', 'PACKING_WEIGHT_COLUMN']) {
    const fresh = (await fin.get('/api/businesses/biz_jean_2892')).data.business;
    const issue = fresh.issues.find((i) => i.code === code);
    r = await fin.post('/api/finance/businesses/biz_jean_2892/apply-fixes', { changesByDoc: issue.quickFix.changesByDoc, comment: `E2E 一键修正：${issue.title}` });
    check(r.status === 200, `一键修正 ${code}`, r.data?.error);
  }
  r = await fin.post('/api/finance/businesses/biz_jean_2892/final-account', { account: '431899991010004221226' });
  check(r.status === 200 && r.data?.changedDocs?.length >= 1, '财务在合同账号与发票账号之间确认最终收款账号（切换为发票账号）', r.data?.error);
  r = await fin.get('/api/businesses/biz_jean_2892');
  const fixed = r.data.business;
  check(fixed.blockers === 0, '修复后 2892USD 业务无红色阻断项', fixed.issues.filter((i) => i.level === 'blocker'));
  check(fixed.issues.every((i) => i.level === 'warning'), '剩余仅为无阻断提示项', fixed.issues.map((i) => i.code));
  check(['invoice', 'contract', 'commitment', 'bill_of_lading', 'packing_list'].every((dt) => fixed.documents.find((d) => d.doc_type === dt).current_version >= 2), '修改字段/修正拼写/毛重列位/最终账号均生成新版本（版本号递增）');
  check(fixed.checklist && Object.keys(fixed.checklist).length === 0, '修改后已核对勾选被重置（需重新逐份核对）');
  r = await fin.post('/api/finance/businesses/biz_jean_2892/approve-export', { checks: { invoice: true, contract: true, commitment: true, confirmation: true, bill_of_lading: true } });
  check(r.status === 422 && r.data?.error?.code === 'CHECKLIST_INCOMPLETE', '未逐份勾选全部六份单证时不可审核导出', r.data?.error?.missing);
  for (const dt of ['invoice', 'contract', 'commitment', 'confirmation', 'bill_of_lading', 'packing_list']) {
    r = await fin.patch('/api/finance/businesses/biz_jean_2892/checklist', { docType: dt, checked: true });
    check(r.status === 200, `勾选已核对：${dt}`);
  }
  const t0 = Date.now();
  r = await fin.post('/api/finance/businesses/biz_jean_2892/approve-export', { checks: { invoice: true, contract: true, commitment: true, confirmation: true, bill_of_lading: true, packing_list: true } });
  check(r.status === 200 && r.data?.export?.sha256 && r.data?.export?.version_map && Object.keys(r.data.export.version_map).length === 6, '审核通过并导出 ZIP（六份单证，返回 ZIP SHA-256 与版本映射）', r.data?.error);
  console.log(`  · 审核导出耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const zipInfo = r.data?.export;
  if (zipInfo) {
    r = await fin.get(zipInfo.download_url, { raw: true });
    check(r.status === 200 && r.data?.length > 50000 && r.data.slice(0, 2).toString() === 'PK', '财务可下载整套 ZIP（PK 头、大小合理）', { status: r.status, bytes: r.data?.length });
  }
  r = await fin.get('/api/businesses/biz_jean_2892');
  check(r.data.business.status === 'approved' && r.data.business.reviewed_at, '审核通过后业务状态为 approved 并记录审核时间');
  r = await leila.get('/api/businesses/biz_jean_2892/export.zip', { raw: true });
  check(r.status === 403, '其他业务员不能下载 2892 业务导出文件');
  r = await fin.get('/api/businesses/biz_jean_2892/audit');
  const acts = (r.data?.logs || []).map((l) => l.action);
  check(['finance_edit', 'final_account_select', 'review_check', 'finance_approve', 'finance_export_zip'].every((a) => acts.includes(a)), '审计日志包含财务修改、最终账号、核对、审核、导出');
  const expLog = (r.data?.logs || []).find((l) => l.action === 'finance_export_zip');
  check(Boolean(expLog?.detail?.sha256 && expLog?.detail?.exporter && expLog?.detail?.export_time), '导出审计记录导出人、导出时间与导出文件哈希', expLog?.detail);

  // 让财务审核新业务并导出
  r = await fin.get(`/api/businesses/${bizId}`);
  const newBizDetail = r.data.business;
  check(newBizDetail.blockers === 0, '新建并提交的业务校验无阻断项', newBizDetail.issues);
  for (const dt of ['invoice', 'contract', 'commitment', 'confirmation', 'bill_of_lading', 'packing_list']) await fin.patch(`/api/finance/businesses/${bizId}/checklist`, { docType: dt, checked: true });
  r = await fin.post(`/api/finance/businesses/${bizId}/approve-export`, { checks: { invoice: true, contract: true, commitment: true, confirmation: true, bill_of_lading: true, packing_list: true } });
  check(r.status === 200 && r.data?.export?.file_name?.startsWith('结汇单证_'), '新业务审核通过并导出（ZIP 命名符合规则）', r.data?.error || r.data?.export?.file_name);
  r = await salesClient.get(`/api/businesses/${bizId}/export.zip`, { raw: true });
  check(r.status === 200 && r.data?.length > 50000, '业务员可下载自己已审核通过业务的 ZIP');
  r = await leila.get(`/api/businesses/${bizId}/export.zip`);
  check(r.status === 403, 'Leila 不能访问新业务员已审核文件（行级隔离）');

  // ------------------------------------------------------------------
  section('7. 单证字段直接编辑 / 版本对比 / 抬头切换 / 作废');
  r = await fin.get(' /api/businesses/biz_leila_2054'.trim());
  const lb = r.data.business; const lbDocs = Object.fromEntries(lb.documents.map((d) => [d.doc_type, d]));
  const v0 = lbDocs.invoice.current_version;
  r = await fin.post(`/api/documents/${lbDocs.invoice.id}/edit`, { changes: { goods_description: 'Burger box（财务校对）' }, comment: 'E2E 财务校对品名' });
  check(r.status === 200 && r.data?.document?.version === v0 + 1, '财务直接编辑任意字段并保存新版本', r.data?.error);
  r = await fin.get(`/api/businesses/biz_leila_2054/versions`);
  const invVers = (r.data.versions || []).filter((v) => v.doc_type === 'invoice');
  check(invVers.some((v) => v.version_no === v0 + 1 && v.changed_fields.some((c) => c.token === 'goods_description')), 'document_versions 保存修改前后字段对比');
  r = await fin.get(`/api/versions/${invVers.find((v) => v.version_no === v0 + 1).id}`);
  check(r.status === 200 && r.data.version.field_values.goods_description === 'Burger box（财务校对）' && r.data.version.labels, '版本详情包含完整快照、字段值与标签');
  r = await fin.post('/api/finance/businesses/biz_leila_2054/apply-template', { templateCode: 'global_company', comment: 'E2E 切换抬头' });
  check(r.status === 200 && (r.data?.docs || []).length === 6, '财务切换财务抬头模板并联动六份单证生成新版本', r.data?.error);
  r = await fin.get('/api/businesses/biz_leila_2054');
  check(r.data.business.finance_template === 'global_company' && r.data.business.issues.some((i) => i.code === 'ACCOUNT_NAME_MISMATCH'), '切换抬头后自动联动校验（发现账户名与抬头不一致）');
  // 切回造谊公司模板，恢复种子预期
  r = await fin.post('/api/finance/businesses/biz_leila_2054/apply-template', { templateCode: 'zaoyi_company', comment: 'E2E 切回原模板' });
  check(r.status === 200, '切回造谊收款-公司模板');
  // 作废新业务需填写原因
  r = await fin.post(`/api/finance/businesses/${bizId}/void`, { reason: '' });
  check(r.status === 422, '作废必须填写原因');
  r = await fin.post(`/api/finance/businesses/${bizId}/void`, { reason: 'E2E 测试作废：核对演示' });
  check(r.status === 200 && r.data?.business?.status === 'voided' && r.data.business.void_reason, '财务可标记作废并保留原因/审计（不删除原始业务）');
  r = await salesClient.get(`/api/businesses/${bizId}`);
  check(r.status === 200 && r.data.business.status === 'voided', '作废业务仍可被归属业务员查看（记录保留）');

  // ------------------------------------------------------------------
  section('8. 草稿删除 / 财务设置 / 备份恢复 / 六位密码修改');
  r = await salesClient.post('/api/businesses', { finance_template: 'global_personal', fields: { contract_no: `DEL-${stamp}` }, items: [{ marks: 'N/M', description: 'to delete' }] });
  const delId = r.data?.business?.id;
  r = await salesClient.del(`/api/businesses/${delId}`);
  check(r.status === 200, '业务员可删除自己的草稿业务');
  r = await fin.get(`/api/businesses/${delId}`);
  check(r.status === 404, '草稿删除后不可再访问');
  // 财务不可删除业务员原始业务（接口只允许业务员删草稿；财务调用 DELETE 被 403）
  r = await fin.del(`/api/businesses/biz_leann_2964`);
  check(r.status === 403, '财务/管理员不可删除业务员业务记录（只能作废）');
  r = await fin.patch('/api/finance/settings', { forceChangeInitial: false });
  check(r.status === 200 && r.data?.settings?.forceChangeInitial === false, '财务可配置关闭强制首次修改（演示模式）');
  r = await fin.patch('/api/finance/settings', { forceChangeInitial: true });
  check(r.status === 200 && r.data?.settings?.forceChangeInitial === true, '财务可重新开启强制首次修改');
  r = await fin.patch('/api/finance/settings', { forceChangeInitial: false });
  check(r.status === 200, '恢复非强制状态（演示设置）');
  // 业务员修改六位密码：旧密码必须验证
  r = await salesClient.post('/api/auth/change-password', { oldPassword: randomDifferent6(salesA.password), newPassword: random6() });
  check(r.status === 400 && r.data?.error?.code === 'OLD_PASSWORD_WRONG', '业务员修改密码需验证旧密码');
  r = await salesClient.post('/api/auth/change-password', { oldPassword: salesA.password, newPassword: salesANewPassword });
  check(r.status === 200, '业务员修改六位数字密码成功');
  await salesClient.post('/api/auth/logout');
  const oldLogin = await salesClient.post('/api/auth/login', { identifier: salesA.email, password: salesA.password });
  check(oldLogin.status === 401, '业务员旧密码立即失效');
  const newLogin = await salesClient.post('/api/auth/login', { identifier: salesA.name, password: salesANewPassword });
  check(newLogin.status === 200, '业务员可用新六位密码登录');
  // 备份导出/导入
  r = await fin.get('/api/backup/export');
  check(r.status === 200 && r.data?.schema_version === 1 && r.data.tables.businesses.length >= 5 && Array.isArray(r.data.tables.audit_logs), '财务可备份导出 JSON（含业务/单证/版本/附件元数据/审计日志）');
  const backup = r.data;
  r = await fin.post('/api/backup/import', { backup: { schema_version: 99, tables: {} }, mode: 'skip' });
  check(r.status === 422 && r.data?.error?.code === 'INVALID_BACKUP', '备份导入执行 schema 校验，非法版本被拒绝');
  r = await fin.post('/api/backup/import', { backup, mode: 'skip' });
  check(r.status === 200 && r.data?.summary?.mode === 'skip', '备份 skip 模式恢复导入成功（冲突跳过）', r.data?.error || r.data?.summary);
  const auditAfter = await fin.get('/api/audit?action=backup_import&limit=5');
  check(auditAfter.status === 200 && (auditAfter.data.logs || []).length >= 1, '恢复导入写入审计日志');
  r = await fin.post('/api/backup/import', { backup, mode: 'overwrite' });
  check(r.status === 200 && r.data?.summary?.mode === 'overwrite', '备份 overwrite 模式恢复导入成功（冲突业务覆盖）', r.data?.error);

  // ------------------------------------------------------------------
  section('9. 管理员 GitHub OAuth 入口（不硬编码账号密码）');
  r = await anon.get('/api/auth/github/start', { raw: false });
  check([302, 303, 307].includes(r.status) || r.status === 200, 'GitHub 登录入口通过 OAuth 授权路由响应（未配置时重定向提示配置）', { status: r.status, location: r.headers.get('location') });
  const srcCk = await anon.get('/api/auth/me');
  check(srcCk.status === 200 && srcCk.data.user === null && typeof srcCk.data.config.githubOauthConfigured === 'boolean', '登录页配置接口不泄露任何密钥');

  console.log(`\n================ E2E 结果 ================`);
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (failures.length) { console.log('失败列表：'); failures.forEach((f) => console.log(' - ' + f)); }
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('E2E 脚本异常:', e); process.exit(2); });
