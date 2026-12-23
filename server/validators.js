// 单证一致性校验：红色阻断项(blocker) / 黄色提示项(warning)
import { get, all, parseJson } from './db.js';
import { getBusinessBundle, contextForDoc, getActiveBinding, DOC_TYPES } from './template-engine.js';
import { numFrom, fmtNum, compact, labelFor } from './context.js';

function normName(s) {
  return String(s || '').toLowerCase().replace(/[.,，。()（）\s]/g, '').replace(/co\.?ltd\.?/g, 'coltd').replace(/limited/g, 'ltd').replace(/company/g, 'co');
}
function dateValid(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(String(s))); }
function cmp(a, b) { return String(a).localeCompare(String(b)); }
function moneyToken(currency, num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return '';
  return `${currency || 'USD'}${fmtNum(n)}`;
}

/**
 * @returns {{issues:Array, blockers:number, warnings:number}}
 */
export function validateBusiness(businessId) {
  const bundle = getBusinessBundle(businessId);
  if (!bundle) throw new Error('业务不存在');
  const { fields: f, template: tpl } = bundle;
  const ctx = {};
  for (const dt of DOC_TYPES) ctx[dt] = contextForDoc(bundle, dt);
  const inv = ctx.invoice, con = ctx.contract, com = ctx.commitment, cfm = ctx.confirmation, bl = ctx.bill_of_lading, pl = ctx.packing_list;
  const issues = [];
  const add = (level, code, title, message, opts = {}) => {
    issues.push({
      id: code, level, code, title, message,
      docs: opts.docs || [], quickFix: opts.quickFix || null, action: opts.action || null,
    });
  };
  const docFix = (doc_type, changes) => ({ changesByDoc: { [doc_type]: changes } });
  const currency = f.currency || 'USD';
  const invoiceAmt = numFrom(inv.invoice_amount);
  const contractAmt = numFrom(con.contract_total);
  const commitAmt = numFrom(com.received_currency_amount);
  const confirmAmt = numFrom(cfm.received_currency_amount);
  const confirmInvAmt = numFrom(cfm.confirmation_invoice_amount);
  const receivedBase = numFrom(f.received_amount);
  const businessAmt = numFrom(f.business_amount);

  // ---------- 必填 ----------
  const required = [
    ['contract_no', inv.contract_no, '合同号'],
    ['invoice_no', inv.invoice_no, '发票号'],
    ['bl_no', inv.bl_no, '提单号'],
    ['buyer_name', inv.buyer_name, '买方名称'],
    ['goods_description', inv.goods_description, '品名/货物描述'],
    ['package_qty', inv.package_qty, '包装数量'],
  ];
  for (const [code, val, title] of required) {
    if (!String(val || '').trim()) add('blocker', `REQUIRED_${code.toUpperCase()}`, `缺少${title}`, `「${title}」为必填字段，请在业务表单或当前单证中补全。`, {});
  }
  for (const [dt, obj, token, label] of [['invoice', inv, 'invoice_amount', '发票金额'], ['contract', con, 'contract_total', '合同总价'], ['commitment', com, 'received_currency_amount', '承诺书到账金额'], ['confirmation', cfm, 'received_currency_amount', '确认书金额']]) {
    if (!Number.isFinite(numFrom(obj[token]))) add('blocker', `REQUIRED_${dt.toUpperCase()}_AMOUNT`, `缺少${label}`, `${label}不是有效数字，请修改。`, { docs: [dt] });
  }

  // ---------- 金额一致性 ----------
  if (Number.isFinite(invoiceAmt) && Number.isFinite(receivedBase) && Math.abs(invoiceAmt - receivedBase) > 0.005) {
    add('blocker', 'AMOUNT_INVOICE_RECEIVED', '发票金额与到账金额不一致',
      `发票金额 ${currency}${fmtNum(invoiceAmt)} 与业务到账金额 ${currency}${fmtNum(receivedBase)} 不一致。请核对到账金额/发票金额。`, { docs: ['invoice'] });
  }
  if (Number.isFinite(invoiceAmt) && Number.isFinite(receivedBase) && Math.abs(invoiceAmt - receivedBase) <= 0.005 && Number.isFinite(businessAmt) && Math.abs(businessAmt - invoiceAmt) > 0.005) {
    add('blocker', 'AMOUNT_BUSINESS_MISMATCH', '业务金额与到账金额不一致', `业务金额 ${currency}${fmtNum(businessAmt)} 与到账金额 ${currency}${fmtNum(receivedBase)} 不一致。`, { docs: ['invoice'] });
  }
  if (Number.isFinite(invoiceAmt) && Number.isFinite(contractAmt) && Math.abs(invoiceAmt - contractAmt) > 0.005) {
    add('blocker', 'AMOUNT_CONTRACT_INVOICE', '合同总价与发票金额不一致',
      `销售合同总价 ${currency}${fmtNum(contractAmt)} 与发票金额 ${currency}${fmtNum(invoiceAmt)} 不一致。请修改合同总价或发票金额。`,
      { docs: ['contract', 'invoice'], quickFix: { label: `将合同总价改为 ${currency}${fmtNum(invoiceAmt)}`, ...docFix('contract', { contract_total: String(fmtNum(invoiceAmt)) }) } });
  }
  if (Number.isFinite(invoiceAmt) && Number.isFinite(commitAmt) && Math.abs(invoiceAmt - commitAmt) > 0.005) {
    add('blocker', 'AMOUNT_COMMITMENT_INVOICE', '承诺书到账金额与发票金额不一致',
      `承诺书记载到账金额 ${com.received_currency_amount} 与发票/确认书金额 ${currency}${fmtNum(invoiceAmt)} 不一致（原始承诺书为 ${fmtNum(commitAmt)}）。请修改承诺书金额。`,
      { docs: ['commitment', 'invoice'], quickFix: { label: `将承诺书金额改为 ${moneyToken(currency, invoiceAmt)}`, ...docFix('commitment', { received_currency_amount: moneyToken(currency, invoiceAmt) }) } });
  }
  if (Number.isFinite(invoiceAmt) && ((Number.isFinite(confirmAmt) && Math.abs(confirmAmt - invoiceAmt) > 0.005) || (Number.isFinite(confirmInvAmt) && Math.abs(confirmInvAmt - invoiceAmt) > 0.005))) {
    add('blocker', 'AMOUNT_CONFIRMATION_INVOICE', '款项性质确认书金额与发票金额不一致',
      `确认书金额（到账 ${cfm.received_currency_amount} / 合同发票 ${cfm.confirmation_invoice_amount}）与发票金额 ${currency}${fmtNum(invoiceAmt)} 不一致。`,
      { docs: ['confirmation', 'invoice'], quickFix: { label: `同步确认书金额为 ${moneyToken(currency, invoiceAmt)}`, ...docFix('confirmation', { received_currency_amount: moneyToken(currency, invoiceAmt), confirmation_invoice_amount: moneyToken(currency, invoiceAmt) }) } });
  }

  // ---------- 账户名 / 账号 / 抬头匹配 ----------
  const sellerEn = tpl?.seller_name_en || '';
  const invAcctName = inv.invoice_account_name || '';
  if (sellerEn && normName(invAcctName) !== normName(sellerEn)) {
    const personal = tpl?.wording === 'personal';
    add(personal ? 'warning' : 'blocker', 'ACCOUNT_NAME_MISMATCH', '发票账户名与抬头归属不一致',
      `发票 Account Name 显示为「${invAcctName}」，但当前抬头为「${sellerEn}」。账户名与收款账号归属不一致，请核对并在财务审核台修正。`,
      { docs: ['invoice'], quickFix: { label: `将发票账户名改为 ${sellerEn}`, ...docFix('invoice', { invoice_account_name: sellerEn }) } });
  }
  const allowedAccounts = [tpl?.contract_account, tpl?.invoice_account].filter(Boolean);
  if (inv.invoice_account_no && allowedAccounts.length && !allowedAccounts.includes(inv.invoice_account_no)) {
    add('blocker', 'ACCOUNT_NO_INVOICE_INVALID', '发票收款账号与抬头不匹配',
      `发票账号 ${inv.invoice_account_no} 不属于当前抬头模板（允许：${allowedAccounts.join(' / ')}）。`,
      { docs: ['invoice'], quickFix: { label: `恢复发票账号为 ${tpl.invoice_account}`, ...docFix('invoice', { invoice_account_no: tpl.invoice_account }) } });
  }
  if (con.contract_account_no && allowedAccounts.length && !allowedAccounts.includes(con.contract_account_no)) {
    add('blocker', 'ACCOUNT_NO_CONTRACT_INVALID', '合同收款账号与抬头不匹配',
      `合同账号 ${con.contract_account_no} 不属于当前抬头模板（允许：${allowedAccounts.join(' / ')}）。`,
      { docs: ['contract'], quickFix: { label: `恢复合同账号为 ${tpl.contract_account}`, ...docFix('contract', { contract_account_no: tpl.contract_account }) } });
  }
  const finalAcc = String(f.final_receipt_account || '').trim();
  if (allowedAccounts.length === 2 && tpl.contract_account !== tpl.invoice_account) {
    if (!finalAcc) {
      add('warning', 'FINAL_ACCOUNT_UNCONFIRMED', '最终收款账号尚未确认',
        `合同账号 ${tpl.contract_account} 与发票账号 ${tpl.invoice_account} 不同。请在右侧「最终收款账号」选择其一并确认，合同与发票将同步使用该账号。`,
        { docs: ['contract', 'invoice'], action: { type: 'choose_final_account', options: allowedAccounts } });
    } else if (!allowedAccounts.includes(finalAcc)) {
      add('blocker', 'FINAL_ACCOUNT_INVALID', '最终收款账号与抬头不匹配', `最终收款账号 ${finalAcc} 不在当前抬头模板账户列表中。`, { docs: ['contract', 'invoice'], action: { type: 'choose_final_account', options: allowedAccounts } });
    }
  }
  if (String(con.contract_account_no || '') !== String(inv.invoice_account_no || '')) {
    add('warning', 'ACCOUNT_NO_DIFF', '合同账号与发票账号不一致',
      `合同显示账号 ${con.contract_account_no}，发票显示账号 ${inv.invoice_account_no}；请确认最终收款账号。`,
      { docs: ['contract', 'invoice'], action: { type: 'choose_final_account', options: allowedAccounts } });
  }

  // ---------- 确认书提及方 vs 买方 ----------
  if (cfm.confirmation_counterparty && inv.buyer_name && normName(cfm.confirmation_counterparty) !== normName(inv.buyer_name)) {
    add('warning', 'CONFIRMATION_COUNTERPARTY_DIFF', '确认书提及方与买方名称不一致',
      `买方为 ${inv.buyer_name}，但款项性质确认书提及「${cfm.confirmation_counterparty} 签订了合同及开了形式发票」。请确认交易背景是否一致，必要时修改确认书相对方。`,
      { docs: ['confirmation'], quickFix: { label: `将确认书相对方改为买方 ${inv.buyer_name}`, ...docFix('confirmation', { confirmation_counterparty: inv.buyer_name }) } });
  }

  // ---------- 签字人 / 业务员身份证 ----------
  if (!String(com.responsible_person || '').trim() && !String(cfm.responsible_person || '').trim()) {
    add('blocker', 'RESPONSIBLE_PERSON_MISSING', '承诺书负责人未填写', '请填写付款公司负责人/付款人姓名（负责人姓名），否则承诺书无法体现签字确认。', { docs: ['commitment'] });
  }
  const salesIdBase = String(f.sales_id_no || '').trim();
  const salesIdCommit = String(com.sales_id_no || '').trim();
  const salesIdConfirm = String(cfm.sales_id_no || '').trim();
  const salesIdMissingSomewhere = (!salesIdCommit || salesIdCommit === '未填写') || (!salesIdConfirm || salesIdConfirm === '未填写');
  if (!salesIdBase || salesIdMissingSomewhere) {
    add('warning', 'SALES_ID_MISSING', '业务员身份证号未填写或不完整',
      '承诺书与款项性质确认书需要载明业务员身份证号及签字真实性条款。请在对应单证中补全业务员身份证号，或让业务员完善个人资料。', { docs: ['commitment', 'confirmation'] });
  }

  // ---------- 日期逻辑 ----------
  const dates = [['contract_date', '合同日期'], ['invoice_date', '发票日期'], ['shipment_date', '开船日期'], ['bill_issue_date', '提单签发日期'], ['payment_date', '付款日期'], ['issue_date', '承诺书/确认书出具日期']];
  for (const [k, label] of dates) {
    if (!dateValid(f[k])) add('blocker', `DATE_INVALID_${k.toUpperCase()}`, `${label}缺失或格式错误`, `请填写有效的${label}（YYYY-MM-DD）。`, {});
  }
  const dv = Object.fromEntries(dates.map(([k]) => [k, dateValid(f[k])]));
  if (dv.contract_date && dv.bill_issue_date && cmp(f.contract_date, f.bill_issue_date) > 0) add('blocker', 'DATE_CONTRACT_AFTER_BILL', '合同日期晚于提单签发日期', `合同日期 ${f.contract_date} 晚于提单签发日期 ${f.bill_issue_date}，请检查日期逻辑。`, {});
  if (dv.invoice_date && dv.bill_issue_date && cmp(f.invoice_date, f.bill_issue_date) > 0) add('blocker', 'DATE_INVOICE_AFTER_BILL', '发票日期晚于提单签发日期', `发票日期 ${f.invoice_date} 晚于提单签发日期 ${f.bill_issue_date}。`, {});
  if (dv.shipment_date && dv.bill_issue_date && cmp(f.shipment_date, f.bill_issue_date) > 0) add('blocker', 'DATE_BILL_BEFORE_SHIPMENT', '提单签发日期早于开船日期', `开船日期 ${f.shipment_date} 晚于提单签发日期 ${f.bill_issue_date}。`, {});
  if (dv.payment_date && dv.issue_date && cmp(f.payment_date, f.issue_date) > 0) add('blocker', 'DATE_PAYMENT_AFTER_ISSUE', '付款日期晚于出具日期', `付款日期 ${f.payment_date} 晚于承诺书/确认书出具日期 ${f.issue_date}，逻辑不合理。`, {});
  if (dv.invoice_date && dv.payment_date && cmp(f.invoice_date, f.payment_date) > 0) add('warning', 'DATE_PAYMENT_BEFORE_INVOICE', '付款日期早于发票日期', `发票日期 ${f.invoice_date} 晚于付款日期 ${f.payment_date}，请确认是否预付款。`, {});
  if (dv.issue_date && dv.bill_issue_date && cmp(f.issue_date, f.bill_issue_date) < 0) add('warning', 'DATE_ISSUE_BEFORE_BILL', '出具日期早于提单签发日期', `承诺书/确认书出具日期 ${f.issue_date} 早于提单签发日期 ${f.bill_issue_date}。`, {});

  // ---------- 目的港拼写 ----------
  const podBase = String(f.pod || '').trim();
  const blDest = String(bl.bl_final_destination || '').trim();
  if (/AUTRALIA/i.test(`${podBase} ${blDest}`)) {
    add('warning', 'PORT_TYPO_AUTRALIA', '提单目的港存在拼写错误',
      `提单最终目的地原文「${blDest}」中 “AUTRALIA” 拼写错误，应修正为 “AUSTRALIA”（${podBase}）。`,
      { docs: ['bill_of_lading'], quickFix: { label: `将提单最终目的地改为 ${podBase}`, ...docFix('bill_of_lading', { bl_final_destination: podBase }) } });
  } else if (podBase && blDest && podBase.toUpperCase().replace(/\s+/g, '') !== blDest.toUpperCase().replace(/\s+/g, '')) {
    add('warning', 'PORT_MISMATCH', '提单目的地与业务目的港不一致',
      `提单最终目的地「${blDest}」与业务目的港「${podBase}」不一致，请确认是否拼写错误。`,
      { docs: ['bill_of_lading'], quickFix: { label: `将提单最终目的地改为 ${podBase}`, ...docFix('bill_of_lading', { bl_final_destination: podBase }) } });
  }

  // ---------- 装箱单毛重/净重列位 ----------
  const plGw = String(pl.packing_gross_weight || '').trim();
  const plNw = String(pl.packing_net_weight || '').trim();
  if (!plGw && plNw) {
    const gwSuggest = compact(f.gross_weight || plNw);
    const nwSuggest = compact(f.net_weight || '');
    add('warning', 'PACKING_WEIGHT_COLUMN', '装箱单毛重/净重列位异常',
      `装箱单中 ${plNw} 填写在 N.W（净重）列，而 G.W（毛重）列为空。请按字段语义确认：将 ${gwSuggest} 归位到 G.W 列、N.W 列清空（或填写实际净重）。`,
      { docs: ['packing_list'], quickFix: { label: `将 ${gwSuggest} 归位到 G.W 列`, ...docFix('packing_list', { packing_gross_weight: gwSuggest, packing_net_weight: nwSuggest }) } });
  } else if (!plGw) {
    const gwSuggest = compact(f.gross_weight || '');
    add('warning', 'PACKING_GROSS_EMPTY', '装箱单 G.W 为空', '装箱单毛重（G.W）列为空，请确认并填写毛重。', { docs: ['packing_list'], ...(gwSuggest ? { quickFix: { label: `填写毛重 ${gwSuggest}`, ...docFix('packing_list', { packing_gross_weight: gwSuggest }) } } : {}) });
  }

  // ---------- 预留模板提示 ----------
  if (Number(tpl?.is_reserved || 0)) {
    add('warning', 'TEMPLATE_RESERVED', '当前使用预留模板', tpl.reserved_note || '该模板为预留模板，版式继承公司模板，后续可上传新样例替换。', {});
  }

  // 排序：先阻断项，再提示项
  issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'blocker' ? -1 : 1));
  return { issues, blockers: issues.filter((i) => i.level === 'blocker').length, warnings: issues.filter((i) => i.level === 'warning').length, evaluatedAt: new Date().toISOString() };
}

export function issueSummary(businessId) {
  try {
    const r = validateBusiness(businessId);
    return { blockers: r.blockers, warnings: r.warnings, issues: r.issues };
  } catch (e) {
    return { blockers: 0, warnings: 0, issues: [], error: e.message };
  }
}
