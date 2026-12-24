import { TEMPLATE_BY_CODE, DOCUMENTS } from './schema.js';

const cache = new Map();

export async function browserAssetLoader(relPath) {
  const key = String(relPath);
  if (cache.has(key)) return cache.get(key);
  const base = import.meta.env.BASE_URL || './';
  const url = new URL(`${base}${key.replace(/^\.?\//, '')}`, document.baseURI).href;
  const promise = fetch(url).then(async (res) => {
    if (!res.ok) throw new Error(`模板文件加载失败：${key}（${res.status}）`);
    return new Uint8Array(await res.arrayBuffer());
  });
  cache.set(key, promise);
  try {
    return await promise;
  } catch (err) {
    cache.delete(key);
    throw err;
  }
}

export function assetPath(templateCode, doc) {
  // The CNY statement is a single shared bank-form template used by all four
  // receipt titles (seller name/code are placeholders).
  if (doc.code === 'cny_statement') return 'templates/cny_statement.docx';
  return `templates/${templateCode}/${doc.code}.${doc.ext}`;
}

export const AIR_WAYBILL_PATH = 'templates/air_waybill.xlsx';

export async function loadTemplateAssets(templateCode, loader) {
  const tpl = TEMPLATE_BY_CODE[templateCode];
  if (!tpl) throw new Error(`未知模板：${templateCode}`);
  const needed = DOCUMENTS.filter((d) => !d.letter && d.ext !== 'pdf');
  const out = {};
  await Promise.all(needed.map(async (doc) => {
    out[doc.code] = await loader(assetPath(templateCode, doc));
  }));
  // Shared Air Waybill form (one template for all four seller titles).
  out.air_waybill = await loader(AIR_WAYBILL_PATH);
  return out;
}

export function templatePathFor(tpl, doc) {
  return assetPath(tpl.code, doc);
}
