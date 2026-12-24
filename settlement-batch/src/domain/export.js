import JSZip from 'jszip';
import {
  generateAllDocuments, docInfoText, orderFolderName, DocumentGenerationError,
} from './documents.js';
import { cleanDirName, csvSafeName, TEMPLATE_BY_CODE } from './schema.js';
import { loadTemplateAssets } from './assets.js';
import { buildContext } from './context.js';

function stamp(value) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function salesFolder(order) {
  return cleanDirName(order.sales_name || '未填业务员') || '未填业务员';
}

function uniqueFolder(base, used) {
  let name = base;
  let i = 2;
  while (used.has(name)) { name = `${base}_${i++}`; }
  used.add(name);
  return name;
}

function makeZipName(orders, { mode }) {
  const now = stamp();
  if (mode === 'single' && orders.length === 1) {
    const o = orders[0];
    const buyer = cleanDirName(o.buyer_name || '客户').replace(/\s+/g, '_');
    const contract = cleanDirName(o.contract_no || 'NO').replace(/\s+/g, '_');
    const sales = cleanDirName(o.sales_name || '业务员').replace(/\s+/g, '_');
    return `结汇单证_${sales}_${buyer}_${contract}_${now}.zip`;
  }
  const salesSet = [...new Set(orders.map((o) => salesFolder(o)))];
  if (salesSet.length === 1) {
    return `结汇资料_${salesSet[0].replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '')}_${orders.length}单_${now}.zip`;
  }
  return `结汇资料_全部业务员_${orders.length}单_${now}.zip`;
}

/**
 * Generate all applicable documents for one order (six, plus the CNY statement
 * when the receipt currency is CNY) and add them to a ZipObject.
 * Only the original Word / Excel formats are included — never PDF.
 */
export async function addOrderToZip(zip, order, prefix, { loader, assets, onProgress = null } = {}) {
  const docs = await generateAllDocuments(order, { loader, assets });
  const folder = prefix ? `${prefix}/` : '';
  const fileNames = [];
  for (const d of docs) {
    const path = `${folder}${d.fileName}`;
    zip.file(path, d.buffer, { binary: true, date: new Date() });
    fileNames.push(d.fileName);
  }
  zip.file(`${folder}单证信息.txt`, `\uFEFF${docInfoText(order)}`, { binary: false, date: new Date() });
  return fileNames;
}

export async function generateOrderArtifacts(order, { loader, assets = null } = {}) {
  const assetsMap = assets || await loadTemplateAssets(order.templateCode, loader);
  return generateAllDocuments(order, { loader, assets: assetsMap });
}

/**
 * Build a downloadable ZIP for one order or a selected batch.
 * - single: files at ZIP root
 * - batch: one folder per salesperson, one subfolder per order
 */
export async function buildZip(orders, { loader, mode = null, onProgress = null } = {}) {
  const list = orders.filter(Boolean);
  if (!list.length) throw new DocumentGenerationError('没有可导出的单号');
  const invalid = list.filter((o) => o.issues?.length);
  if (invalid.length) {
    throw new DocumentGenerationError(`有 ${invalid.length} 个单号仍存在必填项/格式问题，请先修正后再导出`);
  }
  const resolvedMode = mode || (list.length === 1 ? 'single' : 'batch');
  const zip = new JSZip();
  const assetsCache = new Map();
  const usedFolders = new Set();
  let processed = 0;
  const total = list.length;
  const manifest = [];

  // preserve the original batch/salesperson/order sequence
  for (const order of list) {
    const templateCode = order.templateCode;
    if (!assetsCache.has(templateCode)) {
      assetsCache.set(templateCode, await loadTemplateAssets(templateCode, loader));
    }
    const assets = assetsCache.get(templateCode);
    let prefix = '';
    if (resolvedMode === 'batch') {
      const sFolder = salesFolder(order);
      const folder = uniqueFolder(orderFolderName(order), usedFolders);
      prefix = `${salesFolder(order)}/${folder}`;
      // normalize potential invalid chars in sales folder for safe zip paths
      prefix = `${cleanDirName(sFolder) || '未填业务员'}/${folder}`;
    }
    if (onProgress) onProgress({ phase: 'order-start', index: processed, total, order });
    const files = await addOrderToZip(zip, order, prefix, { loader, assets, onProgress });
    manifest.push({ order, files });
    processed++;
    if (onProgress) onProgress({ phase: 'order-done', index: processed, total, order });
  }

  if (resolvedMode === 'batch') {
    const salesCounts = {};
    list.forEach((o) => { const s = salesFolder(o); salesCounts[s] = (salesCounts[s] || 0) + 1; });
    const lines = [
      'Global Vertical · 结汇资料批量导出清单',
      `导出时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
      `单号总数：${list.length}`,
      `业务员：${Object.entries(salesCounts).map(([s, n]) => `${s}（${n}单）`).join('、')}`,
      '',
      '目录结构：业务员 / 合同号_客户名称 / 六份单证（人民币收款另加《跨境业务人民币结算收款说明》）+ 单证信息.txt',
      '',
      '单号明细：',
      ...list.map((o, i) => {
        const ctx = buildContext(o);
        const base = `${String(i + 1).padStart(3, '0')}  ${salesFolder(o)}  ${o.contract_no}  ${o.buyer_name}  ${o.finance_template}`;
        return ctx
          ? `${base}  ${ctx.transport_mode}（${ctx.transport_mode === '空运' ? 'Air Waybill 空运提单' : 'B/L 海运提单'}）  不含手续费 ${ctx.currency}${ctx.invoice_amount}  手续费 ${ctx.currency}${ctx.payment_fee_total}  含手续费 ${ctx.currency}${ctx.contract_total}`
          : base;
      }),
      '',
    ];
    zip.file('导出清单.txt', `\uFEFF${lines.join('\r\n')}`, { binary: false });
  }

  const zipName = makeZipName(list, { mode: resolvedMode });
  if (onProgress) onProgress({ phase: 'zip', index: total, total });
  const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return { zipName, data, manifest, mode: resolvedMode };
}

export function groupBySales(orders) {
  const map = new Map();
  for (const o of orders) {
    const key = o.sales_name || '未填业务员';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(o);
  }
  return [...map.entries()].map(([sales, items]) => ({ sales, items }));
}

export function exportMonthStamp() {
  return stamp();
}
