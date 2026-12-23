// 导出服务：确保六份单证 PDF、打包 ZIP、记录导出哈希
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import archiver from 'archiver';
import { EXPORT_DIR, DOC_TYPES } from './config.js';
import { get, all, run, nowIso, parseJson } from './db.js';
import { ensureDocumentRendered, relPath, absPath, uid, sha256File, getTemplateById } from './template-engine.js';
import { docFileBaseName, zipBaseName } from './routes/helpers.js';
import { audit } from './auth.js';

function createZip(zipPath, entries) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(zipPath), { recursive: true });
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });
    output.on('close', () => resolve({ size: fs.statSync(zipPath).size }));
    output.on('error', reject);
    archive.on('warning', (err) => { if (err.code !== 'ENOENT') reject(err); });
    archive.on('error', reject);
    archive.pipe(output);
    for (const e of entries) archive.file(e.file, { name: e.name });
    archive.finalize();
  });
}

export async function renderAllDocuments(businessId) {
  const docs = all('SELECT * FROM documents WHERE business_id = ?', [businessId]);
  const order = Object.fromEntries(DOC_TYPES.map((d, i) => [d, i]));
  docs.sort((a, b) => order[a.doc_type] - order[b.doc_type]);
  const rendered = [];
  for (const d of docs) {
    const r = await ensureDocumentRendered(d.id);
    rendered.push({ docType: d.doc_type, docId: d.id, version: r.document.current_version, pdfPath: r.pdfPath, meta: r.meta });
  }
  return rendered;
}

/** 为一笔业务生成整套六份单证 ZIP（要求已审核通过；status 由调用方检查或这里再检查一次） */
export async function buildFullZipForBusiness(req, business, { allowPending = false } = {}) {
  const fresh = get('SELECT * FROM businesses WHERE id = ?', [business.id]);
  if (!fresh) throw new Error('业务不存在');
  if (fresh.status !== 'approved' && !allowPending) {
    const err = new Error('业务尚未审核通过，不能导出整套单证'); err.status = 409; err.code = 'NOT_APPROVED'; throw err;
  }
  if (fresh.status === 'voided') {
    const err = new Error('业务已作废，不能导出'); err.status = 409; err.code = 'VOIDED'; throw err;
  }
  const template = getTemplateById(fresh.finance_template_id);
  const rendered = await renderAllDocuments(fresh.id);
  const entries = [];
  const filesMeta = [];
  const versionMap = {};
  for (const r of rendered) {
    const fileName = `${docFileBaseName(fresh, template, r.docType, r.version)}.pdf`;
    entries.push({ file: r.pdfPath, name: fileName });
    versionMap[r.docType] = r.version;
    filesMeta.push({ doc_type: r.docType, version: r.version, file_name: fileName, sha256: sha256File(r.pdfPath), bytes: fs.statSync(r.pdfPath).size });
  }
  const zipName = zipBaseName(fresh, template);
  const zipAbs = path.join(EXPORT_DIR, fresh.id, zipName);
  const tmpAbs = `${zipAbs}.tmp-${crypto.randomBytes(4).toString('hex')}`;
  await createZip(tmpAbs, entries);
  try { fs.rmSync(zipAbs, { force: true }); } catch { /* ignore */ }
  fs.renameSync(tmpAbs, zipAbs);
  const hash = sha256File(zipAbs);
  const size = fs.statSync(zipAbs).size;
  const exportId = uid('exp');
  const now = nowIso();
  run(`INSERT INTO exports (id, business_id, owner_id, kind, file_name, file_path, sha256, size_bytes, version_map, exported_by, exported_by_name, exported_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [exportId, fresh.id, fresh.owner_id, 'full_zip', zipName, relPath(zipAbs), hash, size, JSON.stringify(versionMap), req.user.id, req.user.name, now]);
  const f = parseJson(fresh.fields, {});
  audit(req, {
    action: 'finance_export_zip', ownerId: fresh.owner_id, businessId: fresh.id, targetType: 'export', targetId: exportId,
    detail: { export_type: 'full_zip', file_name: zipName, sha256: hash, size_bytes: size, exporter: req.user.name, export_time: now, contract_no: f.contract_no, template: template?.name, version_map: versionMap, files: filesMeta },
  });
  return { export: get('SELECT * FROM exports WHERE id = ?', [exportId]), filesMeta, versionMap, zipPath: zipAbs };
}

/** 批量导出多笔已审核业务（一个 ZIP，每笔业务一个目录） */
export async function buildBatchZip(req, businessIds) {
  const ids = [...new Set((businessIds || []).map(String))].slice(0, 100);
  if (!ids.length) { const e = new Error('请选择要导出的业务'); e.status = 422; e.code = 'EMPTY_SELECTION'; throw e; }
  const results = [];
  const skipped = [];
  const entries = [];
  const groupMeta = [];
  for (const id of ids) {
    const b = get('SELECT * FROM businesses WHERE id = ?', [id]);
    if (!b) { skipped.push({ id, reason: '业务不存在' }); continue; }
    if (b.status !== 'approved') { skipped.push({ id, business_no: b.business_no, reason: '未审核通过' }); continue; }
    const template = getTemplateById(b.finance_template_id);
    const rendered = await renderAllDocuments(b.id);
    const f = parseJson(b.fields, {});
    const folder = `${b.business_no}_${f.contract_no || b.id}`.replace(/[\\/:*?"<>|]+/g, '_');
    const filesMeta = [];
    for (const r of rendered) {
      const name = `${docFileBaseName(b, template, r.docType, r.version)}.pdf`;
      entries.push({ file: r.pdfPath, name: `${folder}/${name}` });
      filesMeta.push({ doc_type: r.docType, version: r.version, file_name: name });
    }
    groupMeta.push({ business_id: b.id, business_no: b.business_no, contract_no: f.contract_no, template: template?.name, folder, files: filesMeta });
    results.push(b);
  }
  if (!results.length) {
    const e = new Error('所选业务中没有已审核通过、可导出的业务'); e.status = 409; e.code = 'NOTHING_TO_EXPORT'; e.skipped = skipped; throw e;
  }
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const zipName = `结汇单证_批量_${stamp}.zip`;
  const zipAbs = path.join(EXPORT_DIR, 'batch', zipName);
  const tmpAbs = `${zipAbs}.tmp-${crypto.randomBytes(4).toString('hex')}`;
  await createZip(tmpAbs, entries);
  fs.mkdirSync(path.dirname(zipAbs), { recursive: true });
  try { fs.rmSync(zipAbs, { force: true }); } catch { /* ignore */ }
  fs.renameSync(tmpAbs, zipAbs);
  const hash = sha256File(zipAbs);
  const size = fs.statSync(zipAbs).size;
  const now = nowIso();
  const auditId = uid('aud');
  audit(req, {
    action: 'finance_export_batch', targetType: 'export', targetId: auditId,
    detail: { export_type: 'batch_zip', file_name: zipName, sha256: hash, size_bytes: size, exporter: req.user.name, export_time: now, business_count: results.length, businesses: groupMeta, skipped },
  });
  return { zipAbs, zipName, sha256: hash, size_bytes: size, business_count: results.length, skipped, businesses: results.map((b) => ({ id: b.id, business_no: b.business_no, contract_no: parseJson(b.fields, {}).contract_no })) };
}
