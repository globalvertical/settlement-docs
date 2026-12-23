import config from '../../shared/config.json' with { type: 'json' };
import sampleRows from '../../shared/samples.json' with { type: 'json' };

export const CFG = config;
export const FIELDS = config.fields;
export const FIELD_BY_KEY = Object.fromEntries(FIELDS.map((f) => [f.key, f]));
export const TEMPLATES = config.templates;
export const FAMILIES = config.families;
export const DOCUMENTS = config.documents;
export const COUNTRY_MAP = config.country_map;
export const SAMPLES = sampleRows;
export const BRAND = config.brand;

export const TEMPLATE_BY_CODE = Object.fromEntries(TEMPLATES.map((t) => [t.code, t]));
export const TEMPLATE_BY_NAME = Object.fromEntries(TEMPLATES.map((t) => [t.name, t]));

export const TEMPLATE_ORDER = TEMPLATES.map((t) => t.code);

export const INPUT_LABELS = FIELDS.map((f) => f.label);
export const REQUIRED_FIELDS = FIELDS.filter((f) => f.required);
export const OPTIONAL_FIELDS = FIELDS.filter((f) => !f.required);
export const DATA_KEYS = FIELDS.map((f) => f.key);

// Fields that always carry a pre-filled/default value in the blank workbook.
// A row is treated as a real order only when at least one of these has content.
export const ORDER_SIGNAL_KEYS = [
  'contract_no', 'invoice_no', 'bl_no', 'buyer_name', 'sales_name',
  'goods_description', 'business_amount', 'received_amount', 'payment_date',
  'contract_date', 'invoice_date', 'shipment_date', 'bill_issue_date',
  'issue_date', 'pol', 'pod', 'package_qty', 'gross_weight', 'volume',
];

export function normHeader(value) {
  return String(value ?? '')
    .replace(/[\u00a0\u3000]/g, ' ')
    .replace(/[\s*＊]+/g, '')
    .replace(/：/g, ':')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .toLowerCase();
}

function buildHeaderLookup() {
  const map = new Map();
  const add = (alias, key) => {
    const k = normHeader(alias);
    if (k && !map.has(k)) map.set(k, key);
  };
  for (const f of FIELDS) {
    add(f.label, f.key);
    add(f.label.replace(/\*/g, ''), f.key);
    // Common short labels for optional fields that carry a hint in parentheses.
    if (!f.required) {
      const short = f.label.replace(/（[^）]*）/g, '').replace(/\*/g, '');
      add(short, f.key);
    }
  }
  const aliases = {
    finance_template: ['收款抬头', '收款主体', '收款公司', '收款抬头模板', '我司收款账户抬头', '收款账户抬头', '收汇抬头', '我司抬头', '模板'],
    sales_name: ['业务员', '业务员姓名', '销售', '销售员', '业务'],
    sales_name_en: ['业务员英文名', '英文名'],
    sales_phone: ['业务员电话', '业务员手机', '联系电话', '业务员手机号'],
    sales_id_no: ['业务员身份证号', '身份证号', '身份证号码', '业务员身份证'],
    contract_no: ['合同号', '合同编号', '单号', '业务单号'],
    invoice_no: ['发票号', '发票号码', '形式发票号', 'PI号'],
    bl_no: ['提单号', '提单号码', '提单编号', 'B/L号'],
    contract_date: ['合同日期', '合同签订日期'],
    invoice_date: ['发票日期', 'PI日期'],
    shipment_date: ['开船日期', '装船日期', '船期'],
    bill_issue_date: ['提单签发日期', '提单日期', '签发日期'],
    payment_date: ['付款日期', '收款日期', '到账日期', '收款时间', '到账时间'],
    issue_date: ['出具日期', '落款日期', '承诺书出具日期', '确认书出具日期'],
    buyer_name: ['客户名称', '买方名称', '买方', '客户', '收货人', '汇款人名称'],
    buyer_is_person: ['客户类型', '客户性质', '付款方类型', '客户类型(公司/个人)', '付款人类型', '公司/个人', '客户类型（公司/个人）'],
    buyer_address: ['客户地址', '买方地址', '收货人地址', '地址'],
    buyer_phone: ['客户电话', '买方电话', '收货人电话', '客户手机', '电话'],
    buyer_contact: ['客户联系人', '买方联系人', '联系人'],
    responsible_person: ['负责人/签字人', '负责人', '签字人', '公司负责人'],
    payer_name: ['付款人名称', '付款人', '汇款人', '汇款人名称'],
    country_cn: ['客户国家(中文)', '客户国家（中文）', '国家(中文)', '国家（中文）', '目的国家(中文)', '目的国(中文)', '国家中文'],
    country_en: ['客户国家(英文)', '客户国家（英文）', '国家(英文)', '国家（英文）', '目的国家(英文)', '目的国(英文)', '国家英文'],
    destination_label: ['目的地代码', '目的地', '目的国代码', '国家代码'],
    pol: ['装运港', '起运港', '起运港口', '装货港'],
    pod: ['目的港', '卸货港', '目的港口'],
    bl_final_destination: ['最终目的地', '提单最终目的地', '最终目的港'],
    vessel_voyage: ['船名航次', '船名/航次', '船名', '航次'],
    marks: ['唛头', '唛头/箱唛', '麦头'],
    goods_description: ['品名', '货物名称', '品名/货物描述', '货描', '品名描述'],
    package_qty: ['包装数量', '件数', '包装件数', '总件数'],
    gross_weight: ['毛重', '毛重(G.W)', 'G.W'],
    net_weight: ['净重', '净重(N.W)', 'N.W'],
    volume: ['体积', '体积(CBM)', 'CBM'],
    currency: ['币种', '货币'],
    business_amount: ['合同/发票金额', '合同金额', '发票金额', '业务金额', '应收金额'],
    received_amount: ['实际到账金额', '到账金额', '收款金额', '实收金额', '实收'],
    confirmation_counterparty: ['确认书相对方', '合同相对方', '确认书提及的合同相对方', '相对方'],
    confirm_check: ['确认书勾选', '确认书勾选(一致/不一致)', '确认书勾选（一致/不一致）', '资金一致性', '是否一致'],
    confirmation_note: ['确认书不一致说明', '不一致说明', '确认书说明'],
  };
  for (const [key, list] of Object.entries(aliases)) {
    for (const alias of list) {
      if (FIELD_BY_KEY[key]) add(alias, key);
    }
  }
  return map;
}

export const HEADER_LOOKUP = buildHeaderLookup();

// A conservative alias parser for the four built-in receipt titles.
export function resolveTemplate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const exact = TEMPLATES.find((t) => t.name === raw || t.code === raw || t.sheet === raw || t.short === raw);
  if (exact) return exact;
  const s = raw.replace(/[\s_\-—－/·]/g, '').replace(/模板/g, '');
  const zaoyi = /造谊|造宜|zaoyi/i.test(s);
  const global = /环球|沃客|global\s*walker|globalwalker/i.test(s);
  const personal = /个人|私人|individual/i.test(s);
  const company = /公司|企业|company/i.test(s);
  if (zaoyi && !global) {
    if (personal) return TEMPLATE_BY_CODE.zaoyi_personal;
    if (company) return TEMPLATE_BY_CODE.zaoyi_company;
  }
  if (global && !zaoyi) {
    if (personal) return TEMPLATE_BY_CODE.global_personal;
    if (company) return TEMPLATE_BY_CODE.global_company;
  }
  return null;
}

export function templateForSheet(sheetName) {
  return resolveTemplate(sheetName);
}

export function validateTemplateAccount(tpl) {
  // Self-check: the invoice/contract account must belong to the seller named by
  // the template. This protects against accidental cross-family edits.
  const fam = FAMILIES[tpl.family];
  const ok = Boolean(
    fam && fam.seller_name_en && fam.seller_name_cn &&
    /^\d{15,25}$/.test(fam.contract_account) &&
    /^\d{15,25}$/.test(fam.invoice_account),
  );
  return ok ? [] : [`${tpl.name} 的收款抬头/账号配置不完整`];
}

export function findField(key) {
  return FIELD_BY_KEY[key] || null;
}

export function templateDisplay(code) {
  return TEMPLATE_BY_CODE[code]?.name || code || '未识别';
}

export function fieldLabel(key) {
  return FIELD_BY_KEY[key]?.label?.replace(/\*/g, '') || key;
}

export function inputDefaults(tpl) {
  return {
    finance_template: tpl.name,
    buyer_is_person: tpl.wording === 'company' ? '公司' : '个人',
  };
}

export function csvSafeName(value) {
  return String(value ?? '').replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
}

export function cleanDirName(value) {
  return String(value ?? '').replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
}
