import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import {
  AlignmentType, Document, Packer, Paragraph, TextRun, Footer, PageNumber,
} from 'docx';
import {
  buildContext, validateContextIdentity, fmtNum,
} from './context.js';
import {
  TEMPLATE_BY_CODE, DOCUMENTS, csvSafeName, cleanDirName, documentsForOrder, documentForOrder,
  isCnyCurrency,
} from './schema.js';
import { assetPath, loadTemplateAssets, AIR_WAYBILL_PATH } from './assets.js';

const TOKEN_RE = /\{\{([a-zA-Z0-9_]+)\}\}/g;

export class DocumentGenerationError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = 'DocumentGenerationError';
    this.detail = detail;
  }
}

export function toUint8Array(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array(value);
}

function textOf(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value)) return value.map((v) => textOf(v?.text ?? v)).join('');
  if (typeof value === 'object') {
    if (typeof value.text === 'string') return value.text;
    if (value.richText) return value.richText.map((r) => r.text || '').join('');
    if (value.result !== undefined) return textOf(value.result);
    if (value.formula !== undefined) return '';
  }
  return String(value);
}

function renderTokens(text, ctx, state) {
  return String(text).replace(TOKEN_RE, (_, key) => {
    state.count++;
    if (!(key in ctx)) {
      state.missing.add(key);
      return '';
    }
    return ctx[key] === null || ctx[key] === undefined ? '' : String(ctx[key]);
  });
}

function fillStringCell(value, ctx, state) {
  if (typeof value === 'string') return renderTokens(value, ctx, state);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (value.richText) {
      return { ...value, richText: value.richText.map((r) => ({ ...r, text: renderTokens(r.text || '', ctx, state) })) };
    }
    if (typeof value.text === 'string' && TOKEN_RE.test(value.text)) {
      TOKEN_RE.lastIndex = 0;
      return { ...value, text: renderTokens(value.text, ctx, state) };
    }
    if (typeof value.text === 'string') {
      TOKEN_RE.lastIndex = 0;
      return value;
    }
  }
  return value;
}

export async function fillXlsxTemplate(templateBuffer, ctx, docType = '') {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(templateBuffer);
  const state = { count: 0, missing: new Set() };
  wb.eachSheet((ws) => {
    ws.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const before = cell.value;
        let after = fillStringCell(before, ctx, state);
        // The uploaded reference invoice hard-coded "(USD)" in the freight-fee
        // header even when the order is in GBP/EUR.  Keep the header in sync
        // with the order currency so a GBP invoice never says USD.
        if (docType === 'invoice' && typeof after === 'string' && /^Freight Fee\s*\([A-Z]{3}\)$/i.test(after.trim())) {
          after = `Freight Fee\n(${ctx.currency})`;
        }
        if (after !== before) cell.value = after;
      });
    });
  });
  if (state.missing.size) {
    throw new DocumentGenerationError(`Excel 模板存在未提供数据的占位符：${[...state.missing].join(', ')}`);
  }
  const raw = await wb.xlsx.writeBuffer();
  const buf = toUint8Array(raw);
  // Detect any unrendered tokens left in shared strings or sheet text.
  const zip = new PizZip(buf);
  for (const name of Object.keys(zip.files)) {
    if (!/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(name)) continue;
    const xml = zip.files[name].asText();
    if (/\{\{[a-zA-Z0-9_]+\}\}/.test(xml)) {
      throw new DocumentGenerationError(`Excel 模板仍残留占位符（${name}），请检查模板`);
    }
  }
  return { buffer: buf, replacements: state.count };
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Fill an XLSX template without reading/rewriting it through ExcelJS.
 *
 * The Air Waybill reference is an IATA-style form made of many drawing shapes
 * (lines/freeforms) on top of cells.  ExcelJS drops all drawing objects when
 * it loads and writes a workbook, which would destroy the form.  For this one
 * template every dynamic value lives in a shared-string placeholder; replacing
 * those strings inside xl/sharedStrings.xml keeps every other part of the
 * workbook (shapes, styles, merges, print setup, relationships) untouched.
 */
export async function fillPreservedXlsxTemplate(templateBuffer, ctx) {
  const zip = await JSZip.loadAsync(toUint8Array(templateBuffer));
  const shared = zip.file('xl/sharedStrings.xml');
  if (!shared) throw new DocumentGenerationError('空运提单模板缺少 sharedStrings，无法套填');
  let xml = await shared.async('string');
  const missing = new Set();
  xml = xml.replace(TOKEN_RE, (_, key) => {
    if (!(key in ctx)) { missing.add(key); return ''; }
    const value = ctx[key];
    return value === null || value === undefined ? '' : xmlEscape(value);
  });
  if (missing.size) {
    throw new DocumentGenerationError(`空运提单模板存在未提供数据的占位符：${[...missing].join(', ')}`);
  }
  // Any leftover token anywhere means the template/filler needs attention.
  if (/\{\{[a-zA-Z0-9_]+\}\}/.test(xml)) {
    throw new DocumentGenerationError('空运提单仍残留占位符，请检查模板');
  }
  zip.file('xl/sharedStrings.xml', xml);
  const buf = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { buffer: toUint8Array(buf) };
}

export async function fillDocxTemplate(templateBuffer, ctx) {
  const zip = new PizZip(templateBuffer);
  let doc;
  try {
    doc = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      delimiters: { start: '{{', end: '}}' },
    });
    doc.render(ctx);
  } catch (err) {
    const msg = err?.properties?.errors?.map((e) => e.properties?.explanation).filter(Boolean).join('；') || err.message;
    throw new DocumentGenerationError(`Word 模板套填失败：${msg}`, err);
  }
  const outZip = doc.getZip();
  for (const name of Object.keys(outZip.files)) {
    if (!/^word\/(document|header\d+|footer\d+)\.xml$/.test(name)) continue;
    const xml = outZip.files[name].asText();
    if (/\{\{[a-zA-Z0-9_]+\}\}/.test(xml)) {
      throw new DocumentGenerationError(`Word 模板仍残留占位符（${name}），请检查模板`);
    }
  }
  const buf = outZip.generate({ type: 'uint8array', compression: 'DEFLATE' });
  return { buffer: buf };
}

// ---------------------------------------------------------------------------
// Generated letters (承诺书 / 款项性质确认书)
// The wording follows the four reference archives: the seller is always a
// company, the no-company-seal clause is included only for company customers.
// ---------------------------------------------------------------------------
const CN_FONT = { ascii: 'Times New Roman', eastAsia: '宋体', hAnsi: 'Times New Roman', cs: 'Times New Roman' };

function bodyRun(text, { bold = false, size = 24 } = {}) {
  return new TextRun({ text: String(text ?? ''), bold, size, font: CN_FONT });
}

function titleParagraph(text) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 0, after: 360, line: 360 },
    children: [new TextRun({ text, bold: true, size: 40, font: CN_FONT })],
  });
}

function bodyParagraph(text, { indent = true, after = 160, align = AlignmentType.LEFT } = {}) {
  return new Paragraph({
    alignment: align,
    spacing: { after, line: 396 },
    indent: indent ? { firstLine: 480 } : undefined,
    children: [bodyRun(text)],
  });
}

function signParagraph(text) {
  return new Paragraph({
    alignment: AlignmentType.RIGHT,
    spacing: { after: 80, line: 396 },
    indent: { right: 240 },
    children: [bodyRun(text)],
  });
}

function emptyParagraph() {
  return new Paragraph({ spacing: { after: 0 }, children: [bodyRun('')] });
}

function paymentPhrase(paymentEntries, amountKey = 'gross_text') {
  if (!paymentEntries.length) return '';
  const parts = paymentEntries.map((p) => `于${p.date_cn}付的一笔款项${p[amountKey]}`);
  if (parts.length === 1) return parts[0];
  return parts.slice(0, -1).join('、') + '和' + parts[parts.length - 1];
}

function letterChildren(docType, ctx) {
  const children = [];
  const payments = ctx.payment_entries || [];
  const multiple = payments.length > 1;
  if (docType === 'commitment') {
    children.push(titleParagraph('承诺书'));
    // Contract / commitment use 含手续费金额 = net received + fee.
    const totalClause = multiple ? `，合计${ctx.payment_gross_text}` : '';
    // The whole letter body is ONE paragraph (not split into separate paragraphs).
    let body = `${ctx.seller_name_cn}收到${ctx.buyer_name}${paymentPhrase(payments, 'gross_text')}${totalClause}，是一笔货物出口海运运输款项。`;
    if (ctx.buyer_is_person_text === '公司') {
      // Generic wording: do not print the paying company name in this clause.
      body += `因付款公司没有公章，特由该公司负责人${ctx.responsible_person}签字，签字后该合同具有法律效力。我司保证此笔交易的真实性。`;
    } else {
      body += '我司保证此笔交易的真实性。';
    }
    body += `如后续因此笔交易而给${ctx.commitment_recipient}带来的任何纠纷，皆由我司及业务员${ctx.sales_name}（身份证号码${ctx.sales_id_no}）共同承担。谢谢！`;
    children.push(bodyParagraph(body));
    children.push(emptyParagraph(), emptyParagraph());
    children.push(signParagraph(ctx.seller_name_cn));
    // Commitment is dated on the day the workbook is processed/uploaded.
    children.push(signParagraph(ctx.commitment_date_cn));
  } else {
    children.push(titleParagraph('款项性质确认书'));
    children.push(bodyParagraph(`${ctx.confirm_recipient}：`, { indent: false, after: 160 }));
    if (multiple) {
      // Same customer paid several times: show every date and NET (不含手续费) amount.
      for (let i = 0; i < payments.length; i++) {
        const p = payments[i];
        children.push(bodyParagraph(`本公司于 ${p.date_cn_ymd} 收到下列款项：`, { after: 100 }));
        children.push(bodyParagraph(`币种/金额：${p.amount_text}`, { indent: false, after: 100 }));
        children.push(bodyParagraph(`汇款人：${ctx.payer_name}`, { indent: false, after: i === payments.length - 1 ? 160 : 140 }));
      }
    } else {
      children.push(bodyParagraph(`本公司于 ${ctx.payment_date_ymd_cn} 收到下列款项：`));
      children.push(bodyParagraph(`币种/金额：${ctx.net_currency_amount}`, { indent: false, after: 100 }));
      children.push(bodyParagraph(`汇款人：${ctx.payer_name}`, { indent: false, after: 160 }));
    }
    const amountClause = multiple ? `该笔款项合计 ${ctx.net_currency_amount}` : `该笔款项${ctx.net_currency_amount}`;
    children.push(bodyParagraph(`${amountClause}，是一笔货物出口海运运输款项。货物从中国运输到${ctx.country_cn}。我司与${ctx.confirmation_counterparty}签订了合同及开了形式发票金额为${ctx.net_currency_amount}。此交易成本费用 元，付了运输代理费共计 元。`));
    children.push(bodyParagraph('本公司（本人）确认该笔款项为出口海运费，并确认：'));
    children.push(bodyParagraph(`${ctx.check_yes}该笔资金与本公司经营情况一致`, { indent: false, after: 100 }));
    const note = ctx.check_no === '☑' ? `：${ctx.confirmation_note}` : '';
    children.push(bodyParagraph(`${ctx.check_no}该笔资金与本公司经营情况不一致，具体说明如下${note}`, { indent: false, after: 200 }));
    children.push(signParagraph(ctx.seller_name_cn));
    children.push(signParagraph(ctx.issue_date_cn));
  }
  return children;
}

export async function buildLetterDocx(docType, ctx) {
  const doc = new Document({
    creator: 'Global Vertical',
    title: docType === 'commitment' ? '承诺书' : '款项性质确认书',
    description: `${ctx.template_name} / ${ctx.contract_no}`,
    styles: {
      default: {
        document: {
          run: { font: CN_FONT, size: 24 },
          paragraph: { spacing: { line: 396 } },
        },
      },
    },
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838 },
          margin: { top: 1332, bottom: 1246, left: 1502, right: 1502 },
        },
      },
      children: letterChildren(docType, ctx),
    }],
  });
  let out;
  if (typeof window !== 'undefined' && Packer.toBlob) out = await Packer.toBlob(doc);
  else out = await Packer.toBuffer(doc);
  return { buffer: toUint8Array(out) };
}

// ---------------------------------------------------------------------------
// Full document build
// ---------------------------------------------------------------------------
export function docFileBaseName(order, ctx, doc, version = 1) {
  const contract = csvSafeName(ctx.contract_no || order.contract_no || 'NO');
  // Contract & commitment are 含手续费; invoice/confirmation (and the remaining
  // attachments) are 不含手续费.
  const useGross = doc.code === 'contract' || doc.code === 'commitment';
  const amountNumber = useGross ? ctx.contract_total : ctx.invoice_amount;
  const amount = `${amountNumber}${ctx.currency || order.currency || 'USD'}`;
  return `${contract}_${doc.fileLabel}_${amount}_v${version || 1}`;
}

export function docFileName(order, ctx, doc) {
  return `${docFileBaseName(order, ctx, doc)}.${doc.ext}`;
}

function mimeFor(ext) {
  if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return 'application/octet-stream';
}

export async function generateDocument(order, docType, { loader, assets = null, version = null } = {}) {
  const tpl = TEMPLATE_BY_CODE[order.templateCode];
  if (!tpl) throw new DocumentGenerationError('收款抬头未识别，无法生成单证');
  const baseDoc = DOCUMENTS.find((d) => d.code === docType);
  if (!baseDoc) throw new DocumentGenerationError(`未知单证类型：${docType}`);
  if (baseDoc.condition === 'cny' && !isCnyCurrency(order.currency)) {
    throw new DocumentGenerationError('该单不是人民币收款，不需要生成《跨境业务人民币结算收款说明》');
  }
  const doc = documentForOrder(baseDoc, order);
  const ctx = buildContext(order);
  if (!ctx) throw new DocumentGenerationError('无法构建单证数据上下文');
  const identityIssues = validateContextIdentity(ctx);
  if (identityIssues.length) throw new DocumentGenerationError(`抬头/账户自查未通过：${identityIssues.join('；')}`);
  if (order.issues?.length) {
    throw new DocumentGenerationError(`该单存在未解决的必填项/格式问题：${order.issues[0].message}`);
  }

  let buffer;
  let assetsMap = assets;
  if (!doc.letter) {
    assetsMap = assets || await loadTemplateAssets(order.templateCode, loader);
  }
  const isAirBl = doc.code === 'bill_of_lading' && order.transport_mode === '空运';
  if (isAirBl) {
    if (!assetsMap.air_waybill) {
      const airBuf = await loader(AIR_WAYBILL_PATH);
      assetsMap = { ...assetsMap, air_waybill: airBuf };
    }
    const r = await fillPreservedXlsxTemplate(assetsMap.air_waybill, ctx);
    buffer = r.buffer;
  } else if (doc.code === 'invoice' || doc.code === 'bill_of_lading') {
    const r = await fillXlsxTemplate(assetsMap[doc.code], ctx, doc.code);
    buffer = r.buffer;
  } else if (doc.code === 'contract' || doc.code === 'packing_list' || doc.code === 'cny_statement') {
    const r = await fillDocxTemplate(assetsMap[doc.code], ctx);
    buffer = r.buffer;
  } else {
    const r = await buildLetterDocx(doc.code, ctx);
    buffer = r.buffer;
  }
  const versionUse = version || order.version || 1;
  return {
    docType: doc.code,
    label: doc.label,
    short: doc.short,
    ext: doc.ext,
    mime: mimeFor(doc.ext),
    buffer,
    fileName: docFileName(order, ctx, doc),
    version: versionUse,
  };
}

export async function generateAllDocuments(order, { loader, assets = null, version = null } = {}) {
  if (!TEMPLATE_BY_CODE[order.templateCode]) {
    throw new DocumentGenerationError('该单收款抬头无效，无法生成');
  }
  let assetsMap = assets;
  if (!assetsMap) assetsMap = await loadTemplateAssets(order.templateCode, loader);
  const out = [];
  for (const doc of documentsForOrder(order)) {
    out.push(await generateDocument(order, doc.code, { loader, assets: assetsMap, version }));
  }
  return out;
}

export function docInfoText(order) {
  const ctx = buildContext(order);
  if (!ctx) return '';
  const tpl = TEMPLATE_BY_CODE[order.templateCode];
  const lines = [
    '单证名称：' + `${ctx.contract_no} ${ctx.buyer_name}`,
    `收款抬头：${tpl.name}`,
    `卖方抬头（中文）：${ctx.seller_name_cn}`,
    `卖方抬头（英文）：${ctx.seller_name_en}`,
    `合同收款账号：${ctx.contract_account_no}`,
    `发票收款账号：${ctx.invoice_account_no}`,
    `账户名：${ctx.invoice_account_name}`,
    `开户行：${ctx.bank_name}`,
    `银行地址：${ctx.bank_address}`,
    `SWIFT：${ctx.swift_code}`,
    `CNAPS：${ctx.cnaps}`,
    '',
    `发票号：${ctx.invoice_no}`,
    `合同号：${ctx.contract_no}`,
    `提单号：${ctx.bl_no}`,
    `合同日期：${ctx.contract_date}`,
    `发票日期：${ctx.invoice_date}`,
    `开船日期：${ctx.shipment_date}`,
    `提单签发日期：${ctx.bill_issue_date}`,
    `付款日期：${ctx.payment_date}`,
    `确认书出具日期：${ctx.issue_date}`,
    `承诺书日期（上传当天）：${ctx.commitment_date}`,
    `运输方式：${ctx.transport_mode}（提单版式：${ctx.transport_mode === '空运' ? 'Air Waybill 空运提单' : '海运提单 B/L'}）`,
    '',
    `客户：${ctx.buyer_name}`,
    `客户类型：${ctx.buyer_is_person_text}`,
    `客户地址：${ctx.buyer_address}`,
    `客户电话：${ctx.buyer_phone}`,
    `发票 ATTN / 负责人：${ctx.responsible_person}`,
    `付款人：${ctx.payer_name}`,
    `客户国家：${ctx.country_cn} / ${ctx.country_en} / ${ctx.destination_label}`,
    '',
    `起运港：${ctx.pol}`,
    `目的港：${ctx.pod}`,
    `最终目的地：${ctx.bl_final_destination}`,
    `船名航次：${ctx.vessel_voyage}`,
    `唛头：${ctx.marks}`,
    `品名：${ctx.goods_description}`,
    `包装数量：${ctx.package_qty}`,
    `毛重：${ctx.gross_weight}`,
    `净重：${ctx.net_weight || '（箱单留空）'}`,
    `体积：${ctx.volume}`,
    '',
    `币种：${ctx.currency}`,
    `不含手续费金额（发票、确认书）：${ctx.invoice_amount}`,
    `手续费：${ctx.payment_fee_total}`,
    `含手续费金额（合同、承诺书）：${ctx.contract_total}`,
    `实际到账金额（不含手续费）：${ctx.received_amount}`,
    `确认书相对方：${ctx.confirmation_counterparty}`,
    `确认书勾选：${ctx.confirm_consistent ? '一致' : '不一致'}`,
    ctx.confirm_consistent ? '' : `确认书不一致说明：${ctx.confirmation_note}`,
    '',
    `业务员：${ctx.sales_name}（英文：${ctx.sales_name_en}）`,
    `业务员电话：${ctx.sales_phone}`,
    `业务员身份证号：${ctx.sales_id_no}`,
    `承诺书收文对象：${ctx.commitment_recipient}`,
    `确认书收文对象：${ctx.confirm_recipient}`,
    ...(ctx.payment_count > 1
      ? ['', `收款明细（共 ${ctx.payment_count} 笔，按日期逐笔列示）：`,
        ...ctx.payment_entries.map((p, i) => `第 ${i + 1} 笔：${p.date}  不含手续费 ${p.amount_text}  手续费 ${fmtNum(p.fee)}`)]
      : []),
    ...(isCnyCurrency(ctx.currency)
      ? ['', '人民币收款补充单证：跨境业务人民币结算收款说明',
        `运输方式：${ctx.transport_mode}（国际收支编码 ${ctx.cny_bop_code}）`,
        ...(ctx.cny_remark ? [`收款备注：${ctx.cny_remark}`] : [])]
      : []),
  ];
  return lines.filter((l) => l !== undefined).join('\r\n') + '\r\n';
}

export function orderFolderName(order) {
  const buyer = cleanDirName(order.buyer_name || '客户');
  const contract = cleanDirName(order.contract_no || 'NO');
  return `${contract}_${buyer}`.slice(0, 95);
}
