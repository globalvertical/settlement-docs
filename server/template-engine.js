import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import {
  ROOT, DATA_DIR, EXPORT_DIR, WORK_DIR, PREVIEW_DIR, SCRIPT_DIR, PYTHON_BIN, POWERSHELL_BIN, DOC_TYPES, DOC_LABELS, DOC_FILE_LABELS,
} from './config.js';
import { get, all, run, tx, parseJson, nowIso } from './db.js';
import { buildDocContext, FIELD_LABELS, labelFor } from './context.js';

const execFileAsync = promisify(execFile);

export function uid(prefix = 'id') { return `${prefix}_${crypto.randomBytes(9).toString('hex')}`; }
export function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
export function sha256File(file) { return sha256(fs.readFileSync(file)); }
export function relPath(abs) { return path.relative(ROOT, abs).split(path.sep).join('/'); }
export function absPath(rel) { return path.isAbsolute(rel) ? rel : path.join(ROOT, rel); }
function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); return dir; }
function safeRm(target) {
  try {
    if (fs.existsSync(target)) {
      if (fs.statSync(target).isDirectory()) fs.rmSync(target, { recursive: true, force: true });
      else fs.rmSync(target, { force: true });
    }
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// 数据读取 / 模板选择
// ---------------------------------------------------------------------------
export function getTemplateByCode(code) { return get('SELECT * FROM templates WHERE code = ?', [code]); }
export function getTemplateById(id) { return get('SELECT * FROM templates WHERE id = ?', [id]); }
export function getProfileByEntity(entity) { return get('SELECT * FROM company_profiles WHERE entity = ?', [entity]); }

export function getActiveBinding(financeTemplateId, docType) {
  const b = get('SELECT * FROM template_bindings WHERE finance_template_id = ? AND doc_type = ? AND is_active = 1', [financeTemplateId, docType]);
  if (!b) return { binding: null, file: null };
  const f = get('SELECT * FROM template_files WHERE id = ?', [b.template_file_id]);
  return { binding: b, file: f || null };
}

export function getBusinessBundle(businessId) {
  const business = get('SELECT * FROM businesses WHERE id = ?', [businessId]);
  if (!business) return null;
  const template = getTemplateById(business.finance_template_id);
  const profile = template ? getProfileByEntity(template.collection_entity) : null;
  const fields = parseJson(business.fields, {});
  const docOverrides = parseJson(business.doc_overrides, {});
  const items = all('SELECT * FROM business_items WHERE business_id = ? ORDER BY line_no, id', [businessId]);
  return { business, template, profile, fields, docOverrides, items };
}

export function contextForDoc(bundle, docType, templateOverride) {
  const template = templateOverride || bundle.template;
  const profile = template ? getProfileByEntity(template.collection_entity) : bundle.profile;
  return buildDocContext({
    fields: bundle.fields, items: bundle.items, template, profile, docOverrides: bundle.docOverrides, docType,
  });
}

export function templateLabelEn(template, docType) {
  const map = {
    zaoyi_company: 'ZAOYI · COMPANY TEMPLATE',
    zaoyi_personal: 'ZAOYI · PERSONAL TEMPLATE (RESERVED)',
    global_personal: 'GLOBAL WALKER · PERSONAL TEMPLATE',
    global_company: 'GLOBAL WALKER · COMPANY TEMPLATE',
  };
  const docMap = { invoice: 'COMMERCIAL INVOICE', contract: 'SALES CONTRACT', commitment: 'LETTER OF COMMITMENT', confirmation: 'CONFIRMATION LETTER', bill_of_lading: 'BILL OF LADING', packing_list: 'PACKING LIST' };
  return `${map[template.code] || template.name} · ${docMap[docType] || String(docType).toUpperCase()}`;
}

export function resolveDocType(input) {
  if (input === 'pi') return 'invoice';
  if (input === 'bl') return 'bill_of_lading';
  if (input === 'pl') return 'packing_list';
  return input;
}

// ---------------------------------------------------------------------------
// Python / PowerShell 调用
// ---------------------------------------------------------------------------
async function runPython(script, payload, timeout = 120000) {
  const payloadPath = path.join(WORK_DIR, `py_${crypto.randomBytes(6).toString('hex')}.json`);
  fs.writeFileSync(payloadPath, JSON.stringify(payload));
  try {
    const { stdout, stderr } = await execFileAsync(PYTHON_BIN, [path.join(SCRIPT_DIR, script), payloadPath], {
      cwd: ROOT, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
    let parsed = null;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try { parsed = JSON.parse(lines[i]); break; } catch { /* keep looking */ }
    }
    if (!parsed) throw new Error(`Python 脚本 ${script} 未返回有效 JSON: ${String(stdout || '').slice(-400)} ${String(stderr || '').slice(-400)}`);
    return parsed;
  } finally {
    safeRm(payloadPath);
  }
}

async function convertOffice(jobs, timeout = 240000) {
  if (!jobs.length) return [];
  const payload = { jobs };
  const payloadPath = path.join(WORK_DIR, `convert_${crypto.randomBytes(6).toString('hex')}.json`);
  fs.writeFileSync(payloadPath, JSON.stringify(payload));
  const resultPath = `${payloadPath}.result.json`;
  try {
    let stderr = '';
    try {
      const r = await execFileAsync(POWERSHELL_BIN, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(SCRIPT_DIR, 'convert_office.ps1'), '-InputJson', payloadPath], {
        cwd: ROOT, timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
      });
      stderr = r.stderr || '';
    } catch (err) {
      const tail = fs.existsSync(resultPath) ? fs.readFileSync(resultPath, 'utf8') : '';
      throw new Error(`Office→PDF 转换进程失败: ${String(err.message || err).slice(0, 300)} ${String(tail).slice(0, 400)} ${String(err.stderr || stderr).slice(0, 300)}`);
    }
    if (!fs.existsSync(resultPath)) throw new Error('Office→PDF 转换未生成结果文件（请确认已安装 WPS Office 或 LibreOffice 转换组件）');
    let results = JSON.parse(fs.readFileSync(resultPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!Array.isArray(results)) results = [results];
    const failed = results.filter((r) => !r.ok);
    if (failed.length) throw new Error(`Office→PDF 转换失败: ${failed.map((f) => `${path.basename(f.input || '')} ${f.error || ''}`).join('; ').slice(0, 500)}`);
    return results;
  } finally {
    safeRm(payloadPath); safeRm(resultPath);
  }
}

function findBrowser() {
  const cands = [
    process.env.MSEDGE_BIN,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return cands.find((p) => fs.existsSync(p)) || null;
}

async function htmlToPdf(htmlFile, pdfFile, timeout = 60000) {
  const browser = findBrowser();
  if (!browser) throw new Error('未找到 Edge/Chrome，无法把 HTML 模板转为 PDF；请设置 MSEDGE_BIN 环境变量');
  const profileDir = path.join(WORK_DIR, `edge_${crypto.randomBytes(6).toString('hex')}`);
  ensureDir(profileDir);
  try {
    await execFileAsync(browser, [
      '--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--disable-extensions', '--no-first-run',
      '--allow-file-access-from-files', `--user-data-dir=${profileDir}`, `--print-to-pdf=${pdfFile}`, pathToFileURL(htmlFile).href,
    ], { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
    if (!fs.existsSync(pdfFile) || fs.statSync(pdfFile).size < 500) throw new Error('HTML 模板转 PDF 未生成有效文件');
  } finally {
    safeRm(profileDir);
  }
}

// ---------------------------------------------------------------------------
// 渲染（填模板 -> 转 PDF -> 页眉LOGO润饰 -> 预览图+热区）
// ---------------------------------------------------------------------------
let convertChain = Promise.resolve();
function withConvertLock(fn) {
  const next = convertChain.then(fn, fn);
  convertChain = next.catch(() => {});
  return next;
}

const docLocks = new Map();
async function withDocLock(key, fn) {
  const prev = docLocks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((r) => { release = r; });
  docLocks.set(key, prev.then(() => gate, () => gate));
  await prev.catch(() => {});
  try { return await fn(); } finally { release(); if (docLocks.get(key) === gate) docLocks.delete(key); }
}

async function renderSnapshot({ businessId, docType, version, snapshot, ctx, template, profile, file, outBase, workBase, metaExtra = {} }) {
  const format = String(file.format || path.extname(file.file_path || '').replace('.', '') || 'docx').toLowerCase();
  const tplAbs = absPath(file.file_path);
  if (!fs.existsSync(tplAbs)) throw new Error(`模板文件不存在: ${file.file_path}`);
  ensureDir(outBase); ensureDir(workBase);
  const filledExt = format === 'htm' ? 'html' : format;
  const filledPath = path.join(workBase, `filled.${filledExt}`);
  const jobs = [];
  const data = {};
  for (const key of Object.keys(ctx)) data[key] = ctx[key] ?? '';
  jobs.push({ doc_type: docType, format, template_path: tplAbs, out_path: filledPath, data });
  const fillResult = await runPython('fill_templates.py', { jobs });

  const rawPdf = path.join(workBase, 'raw.pdf');
  let convMode = format;
  if (format === 'docx') {
    await withConvertLock(() => convertOffice([{ input: filledPath, output: rawPdf, type: 'word' }]));
  } else if (format === 'xlsx') {
    await withConvertLock(() => convertOffice([{ input: filledPath, output: rawPdf, type: 'excel' }]));
  } else if (format === 'pdf') {
    fs.copyFileSync(filledPath, rawPdf);
  } else if (format === 'html' || format === 'htm') {
    await withConvertLock(() => htmlToPdf(filledPath, rawPdf));
  } else {
    throw new Error(`不支持的模板格式: ${format}`);
  }
  if (!fs.existsSync(rawPdf) || fs.statSync(rawPdf).size < 300) throw new Error('PDF 生成失败');

  const finalPdf = path.join(outBase, 'document.pdf');
  const pagesDir = path.join(outBase, 'pages');
  const logoRel = profile?.logo_path || 'data/uploads/logo.png';
  const logoAbs = fs.existsSync(absPath(logoRel)) ? absPath(logoRel) : path.join(ROOT, 'web', 'public', 'logo.png');
  const labels = {};
  for (const [k, v] of Object.entries(FIELD_LABELS)) labels[k] = v;
  const renderPayload = {
    jobs: [{
      input_pdf: rawPdf, output_pdf: finalPdf, pages_dir: pagesDir, logo_path: logoAbs,
      header_right: `${ctx.seller_name_en || ''} · ${templateLabelEn(template, docType)}`,
      fields: ctx, labels, dpi: 150,
    }],
  };
  const rendered = await runPython('render_pdf.py', renderPayload, 180000);
  const result = rendered.results[0];
  const meta = {
    version,
    doc_type: docType,
    template_file_id: file.id,
    template_code: template.code,
    pages: result.pages,
    hotspots: result.hotspots,
    header_right: renderPayload.jobs[0].header_right,
    filled_at: nowIso(),
    format,
    conversion: convMode,
    ...metaExtra,
  };
  return {
    meta,
    finalPdf,
    finalPdfRel: relPath(finalPdf),
    outDir: outBase,
  };
}

// 生成 / 获取某份单证当前版本的渲染结果
export async function ensureDocumentRendered(documentId, { force = false } = {}) {
  const first = get('SELECT * FROM documents WHERE id = ?', [documentId]);
  if (!first) throw new Error('单证不存在');
  return withDocLock(`doc:${documentId}`, async () => {
    const doc = get('SELECT * FROM documents WHERE id = ?', [documentId]);
    const business = get('SELECT * FROM businesses WHERE id = ?', [doc.business_id]);
    if (!business) throw new Error('业务不存在');
    const bundle = getBusinessBundle(business.id);
    const template = bundle.template;
    if (!template) throw new Error('财务抬头模板不存在');
    const { file } = getActiveBinding(template.id, doc.doc_type);
    if (!file) throw new Error(`模板 ${template.name} 的 ${DOC_LABELS[doc.doc_type]} 尚未绑定模板文件`);
    const ctx = parseJson(doc.field_values, {});
    const meta = parseJson(doc.rendered_meta, null);
    const pdfAbs = doc.rendered_pdf_path ? absPath(doc.rendered_pdf_path) : null;
    const upToDate = !force && meta && meta.version === doc.current_version && meta.doc_type === doc.doc_type
      && doc.rendered_template_file_id === file.id && pdfAbs && fs.existsSync(pdfAbs)
      && (meta.pages || []).every((p) => fs.existsSync(path.join(absPath(doc.rendered_dir), 'pages', p.image)));
    if (upToDate) {
      return { document: doc, meta, pdfPath: pdfAbs, pdfRel: doc.rendered_pdf_path, template, file, cached: true };
    }
    const outBase = path.join(EXPORT_DIR, business.id, doc.doc_type, `v${doc.current_version}`);
    const workBase = path.join(WORK_DIR, business.id, doc.doc_type, `v${doc.current_version}`);
    if (force) { safeRm(path.join(outBase, 'pages')); }
    ensureDir(outBase); ensureDir(workBase);
    const snapshot = parseJson(doc.snapshot_json, {});
    const result = await renderSnapshot({
      businessId: business.id, docType: doc.doc_type, version: doc.current_version,
      snapshot, ctx, template, profile: getProfileByEntity(template.collection_entity), file, outBase, workBase,
    });
    run(`UPDATE documents SET rendered_pdf_path = ?, rendered_meta = ?, rendered_dir = ?, rendered_template_file_id = ?, rendered_at = ?, updated_at = ? WHERE id = ?`, [
      relPath(result.finalPdf), JSON.stringify(result.meta), relPath(result.outDir), file.id, nowIso(), nowIso(), doc.id,
    ]);
    const updated = get('SELECT * FROM documents WHERE id = ?', [doc.id]);
    return { document: updated, meta: result.meta, pdfPath: result.finalPdf, pdfRel: relPath(result.finalPdf), template, file, cached: false };
  });
}

// 管理员模板套填预览（不落库）
export async function previewTemplate(code, docType, sampleBusinessKey, templateFileId = null) {
  const template = getTemplateByCode(code);
  if (!template) throw new Error('模板不存在');
  const binding = getActiveBinding(template.id, docType);
  let file = binding.file;
  if (templateFileId) {
    const custom = get('SELECT * FROM template_files WHERE id = ? AND finance_template_id = ? AND doc_type = ?', [templateFileId, template.id, docType]);
    if (!custom) throw new Error('所选模板版本不存在或与抬头/单证类型不匹配');
    file = custom;
  }
  if (!file) throw new Error('当前模板未绑定文件');
  const seedJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'seeds', 'businesses.json'), 'utf8'));
  const codeForSample = { zaoyi_company: 'leila_2054', zaoyi_personal: 'leila_2054', global_personal: 'luna_1976', global_company: 'jean_2892' };
  let sample = seedJson.businesses.find((b) => b.key === (sampleBusinessKey || codeForSample[code] || codeForSample.zaoyi_company));
  if (!sample) sample = seedJson.businesses[0];
  const profile = getProfileByEntity(template.collection_entity);
  const fields = { ...sample.fields, finance_template: code };
  // 让样例数据与预览模板的收款账户/抬头匹配
  const ctx = buildDocContext({ fields, items: sample.items, template, profile, docOverrides: {}, docType });
  const previewId = `pv_${code}_${docType}_${crypto.randomBytes(5).toString('hex')}`;
  const outBase = path.join(PREVIEW_DIR, previewId);
  const workBase = path.join(WORK_DIR, 'previews', previewId);
  try {
    const result = await renderSnapshot({
      businessId: 'preview', docType, version: 1, snapshot: sample, ctx, template, profile, file, outBase, workBase,
    });
    return { previewId, code, docType, templateName: template.name, pages: result.meta.pages, hotspots: result.meta.hotspots, createdAt: nowIso(), outBase, workBase };
  } catch (err) {
    safeRm(outBase); safeRm(workBase);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// 文档创建 / 版本更新
// ---------------------------------------------------------------------------
function snapshotBusiness(bundle, docType) {
  return {
    fields: bundle.fields,
    items: bundle.items,
    doc_overrides: bundle.docOverrides,
    template_code: bundle.template?.code,
  };
}

export function initDocumentsForBusiness(businessId, actor) {
  const bundle = getBusinessBundle(businessId);
  if (!bundle) throw new Error('业务不存在');
  const out = [];
  for (const docType of DOC_TYPES) {
    const { binding, file } = getActiveBinding(bundle.business.finance_template_id, docType);
    const ctx = contextForDoc(bundle, docType);
    const docId = uid('doc');
    const now = nowIso();
    const snapshot = { ...snapshotBusiness(bundle, docType), doc_type: docType, context: ctx };
    run(`INSERT INTO documents (id, business_id, doc_type, current_version, template_file_id, field_values, snapshot_json, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`, [docId, businessId, docType, 1, binding?.template_file_id || null, JSON.stringify(ctx), JSON.stringify(snapshot), now, now]);
    const changed = Object.keys(ctx).map((k) => ({ token: k, label: labelFor(k), before: '', after: ctx[k] }));
    run(`INSERT INTO document_versions (id, document_id, business_id, owner_id, doc_type, version_no, field_values, snapshot_json, changed_fields, change_type, created_by, created_by_name, created_by_role, comment, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [uid('ver'), docId, businessId, bundle.business.owner_id, docType, 1, JSON.stringify(ctx), JSON.stringify(snapshot), JSON.stringify(changed), 'initial', actor?.id || null, actor?.name || 'system', actor?.role || 'system', '系统初始化版本', now]);
    out.push({ id: docId, doc_type: docType, current_version: 1, template_file_id: file?.id || null, context: ctx });
  }
  return out;
}

// 业务草稿被业务员修改：保持 v1 快照同步刷新（不产生财务审核版本），渲染缓存作废
export function refreshDraftDocuments(businessId, actor) {
  const bundle = getBusinessBundle(businessId);
  const docs = all('SELECT * FROM documents WHERE business_id = ?', [businessId]);
  for (const doc of docs) {
    const docType = doc.doc_type;
    const { binding } = getActiveBinding(bundle.business.finance_template_id, docType);
    const ctx = contextForDoc(bundle, docType);
    const snapshot = { ...snapshotBusiness(bundle, docType), doc_type: docType, context: ctx };
    const v1 = get('SELECT * FROM document_versions WHERE document_id = ? AND version_no = 1', [doc.id]);
    const changed = [];
    const prev = parseJson(v1?.field_values, {});
    for (const k of Object.keys(ctx)) {
      if (String(prev[k] ?? '') !== String(ctx[k] ?? '')) changed.push({ token: k, label: labelFor(k), before: prev[k] ?? '', after: ctx[k] ?? '' });
    }
    run(`UPDATE documents SET current_version = 1, template_file_id = ?, field_values = ?, snapshot_json = ?, rendered_pdf_path = NULL, rendered_meta = NULL, rendered_dir = NULL, rendered_template_file_id = NULL, rendered_at = NULL, updated_at = ? WHERE id = ?`,
      [binding?.template_file_id || null, JSON.stringify(ctx), JSON.stringify(snapshot), nowIso(), doc.id]);
    if (v1) {
      run(`UPDATE document_versions SET field_values = ?, snapshot_json = ?, changed_fields = ?, created_by = ?, created_by_name = ?, created_by_role = ?, comment = ?, created_at = ? WHERE id = ?`,
        [JSON.stringify(ctx), JSON.stringify(snapshot), JSON.stringify(changed.length ? changed : parseJson(v1.changed_fields, [])), actor?.id || v1.created_by, actor?.name || v1.created_by_name, actor?.role || v1.created_by_role, '草稿更新（未提交，不生成新版本）', nowIso(), v1.id]);
    } else {
      run(`INSERT INTO document_versions (id, document_id, business_id, owner_id, doc_type, version_no, field_values, snapshot_json, changed_fields, change_type, created_by, created_by_name, created_by_role, comment, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [uid('ver'), doc.id, businessId, bundle.business.owner_id, docType, 1, JSON.stringify(ctx), JSON.stringify(snapshot), JSON.stringify(changed), 'draft', actor?.id || null, actor?.name || null, actor?.role || null, '草稿初始化', nowIso()]);
    }
  }
}

// 业务员提交时：确保 v1 快照与当前数据一致，并标记渲染缓存作废（首次预览时生成）
export function finalizeSubmissionDocuments(businessId, actor) {
  const bundle = getBusinessBundle(businessId);
  const docs = all('SELECT * FROM documents WHERE business_id = ?', [businessId]);
  for (const doc of docs) {
    const docType = doc.doc_type;
    const { binding } = getActiveBinding(bundle.business.finance_template_id, docType);
    const ctx = contextForDoc(bundle, docType);
    const snapshot = { ...snapshotBusiness(bundle, docType), doc_type: docType, context: ctx };
    const v1 = get('SELECT * FROM document_versions WHERE document_id = ? AND version_no = 1', [doc.id]);
    const prev = parseJson(v1?.field_values, {});
    const changed = [];
    for (const k of Object.keys(ctx)) {
      if (String(prev[k] ?? '') !== String(ctx[k] ?? '')) changed.push({ token: k, label: labelFor(k), before: prev[k] ?? '', after: ctx[k] ?? '' });
    }
    run(`UPDATE documents SET current_version = 1, template_file_id = ?, field_values = ?, snapshot_json = ?, rendered_pdf_path = NULL, rendered_meta = NULL, rendered_dir = NULL, rendered_template_file_id = NULL, rendered_at = NULL, updated_at = ? WHERE id = ?`,
      [binding?.template_file_id || null, JSON.stringify(ctx), JSON.stringify(snapshot), nowIso(), doc.id]);
    run(`UPDATE document_versions SET field_values = ?, snapshot_json = ?, changed_fields = ?, created_at = ? WHERE id = ?`, [
      JSON.stringify(ctx), JSON.stringify(snapshot), JSON.stringify(changed.length ? changed : parseJson(v1?.changed_fields, [])), nowIso(), v1?.id || '',
    ]);
  }
}

/**
 * 财务修改某份单证字段 -> 新版本
 * changes: { token: newValue }
 */
export async function applyDocumentChanges({ documentId, changes, actor, comment = '', changeType = 'finance_edit', notify = true }) {
  const doc0 = get('SELECT * FROM documents WHERE id = ?', [documentId]);
  if (!doc0) throw new Error('单证不存在');
  return withDocLock(`edit:${documentId}`, async () => {
    const doc = get('SELECT * FROM documents WHERE id = ?', [documentId]);
    const bundle = getBusinessBundle(doc.business_id);
    if (!bundle) throw new Error('业务不存在');
    if (bundle.business.status === 'voided') throw new Error('业务已作废，不可修改');
    const oldCtx = parseJson(doc.field_values, {});
    const newOverrides = JSON.parse(JSON.stringify(bundle.docOverrides || {}));
    const ov = newOverrides[doc.doc_type] || (newOverrides[doc.doc_type] = {});
    const changedFields = [];
    for (const [key, rawVal] of Object.entries(changes || {})) {
      if (!/^[a-zA-Z0-9_]+$/.test(key)) continue;
      const val = rawVal === null || rawVal === undefined ? '' : String(rawVal);
      const before = oldCtx[key] ?? '';
      if (String(before) === val) continue;
      ov[key] = val;
      changedFields.push({ token: key, label: labelFor(key), before, after: val });
    }
    if (!changedFields.length) {
      return { document: doc, version: doc.current_version, changedFields: [], noChange: true, rendered: null, bundle };
    }
    const newBundle = { ...bundle, docOverrides: newOverrides };
    const newCtx = contextForDoc(newBundle, doc.doc_type);
    const version = doc.current_version + 1;
    const snapshot = { ...snapshotBusiness(newBundle, doc.doc_type), doc_type: doc.doc_type, context: newCtx };
    const now = nowIso();
    const { binding } = getActiveBinding(bundle.business.finance_template_id, doc.doc_type);
    const versionId = uid('ver');
    tx(() => {
      run(`UPDATE businesses SET doc_overrides = ?, review_checklist = '{}', updated_at = ? WHERE id = ?`, [JSON.stringify(newOverrides), now, bundle.business.id]);
      // 已审核业务被财务再次编辑时退回待审核（需重新逐份核对后才能再次导出）
      if (bundle.business.status === 'approved') {
        run(`UPDATE businesses SET status = 'pending_review', reviewed_at = NULL, reviewer_id = NULL, submitted_at = COALESCE(submitted_at, ?) WHERE id = ?`, [now, bundle.business.id]);
      }
      run(`UPDATE documents SET current_version = ?, template_file_id = ?, field_values = ?, snapshot_json = ?, rendered_pdf_path = NULL, rendered_meta = NULL, rendered_dir = NULL, rendered_template_file_id = NULL, rendered_at = NULL, updated_at = ? WHERE id = ?`,
        [version, binding?.template_file_id || doc.template_file_id, JSON.stringify(newCtx), JSON.stringify(snapshot), now, doc.id]);
      run(`INSERT INTO document_versions (id, document_id, business_id, owner_id, doc_type, version_no, field_values, snapshot_json, changed_fields, change_type, created_by, created_by_name, created_by_role, comment, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [versionId, doc.id, doc.business_id, bundle.business.owner_id, doc.doc_type, version, JSON.stringify(newCtx), JSON.stringify(snapshot), JSON.stringify(changedFields), changeType, actor.id, actor.name, actor.role, comment || '', now]);
    });
    const rendered = await ensureDocumentRendered(doc.id, { force: true });
    const updated = get('SELECT * FROM documents WHERE id = ?', [doc.id]);
    return { document: updated, version, versionId, changedFields, rendered: rendered.meta, bundle: newBundle, business: get('SELECT * FROM businesses WHERE id = ?', [bundle.business.id]) };
  });
}

/**
 * 财务切换抬头模板：所有 6 份单证、所有版本重算并生成新版本
 */
export async function applyTemplateToBusiness({ businessId, templateCode, actor, comment = '' }) {
  const bundle = getBusinessBundle(businessId);
  if (!bundle) throw new Error('业务不存在');
  if (bundle.business.status === 'voided') throw new Error('业务已作废，不可修改');
  const template = getTemplateByCode(templateCode);
  if (!template) throw new Error('财务抬头模板不存在');
  if (bundle.business.finance_template_id === template.id) return { noChange: true, business: bundle.business };
  const now = nowIso();
  const fields = { ...bundle.fields, finance_template: template.code };
  run(`UPDATE businesses SET finance_template_id = ?, fields = ?, review_checklist = '{}', updated_at = ? WHERE id = ?`, [template.id, JSON.stringify(fields), now, businessId]);
  if (bundle.business.status === 'approved') {
    run(`UPDATE businesses SET status = 'pending_review', reviewed_at = NULL, reviewer_id = NULL WHERE id = ?`, [businessId]);
  }
  const newBundle = getBusinessBundle(businessId);
  const docs = all('SELECT * FROM documents WHERE business_id = ?', [businessId]);
  const results = [];
  for (const doc of docs) {
    const docType = doc.doc_type;
    const { binding } = getActiveBinding(template.id, docType);
    const oldCtx = parseJson(doc.field_values, {});
    const ctx = contextForDoc(newBundle, docType);
    const changedFields = [];
    for (const k of Object.keys(ctx)) {
      if (String(oldCtx[k] ?? '') !== String(ctx[k] ?? '')) changedFields.push({ token: k, label: labelFor(k), before: oldCtx[k] ?? '', after: ctx[k] ?? '' });
    }
    const version = doc.current_version + 1;
    const snapshot = { ...snapshotBusiness(newBundle, docType), doc_type: docType, context: ctx };
    const versionId = uid('ver');
    tx(() => {
      run(`UPDATE documents SET current_version = ?, template_file_id = ?, field_values = ?, snapshot_json = ?, rendered_pdf_path = NULL, rendered_meta = NULL, rendered_dir = NULL, rendered_template_file_id = NULL, rendered_at = NULL, updated_at = ? WHERE id = ?`,
        [version, binding?.template_file_id || null, JSON.stringify(ctx), JSON.stringify(snapshot), now, doc.id]);
      run(`INSERT INTO document_versions (id, document_id, business_id, owner_id, doc_type, version_no, field_values, snapshot_json, changed_fields, change_type, created_by, created_by_name, created_by_role, comment, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [versionId, doc.id, businessId, newBundle.business.owner_id, docType, version, JSON.stringify(ctx), JSON.stringify(snapshot), JSON.stringify(changedFields.length ? changedFields : [{ token: 'template', label: '财务抬头模板', before: bundle.template?.name || '', after: template.name }]), 'retemplate', actor.id, actor.name, actor.role, comment || `切换财务抬头为「${template.name}」`, now]);
    });
    results.push({ doc_type: docType, version, changedFields });
  }
  return { noChange: false, template, docs: results, business: get('SELECT * FROM businesses WHERE id = ?', [businessId]) };
}

/**
 * 财务确认最终收款账号。更新基础字段，并为合同/发票（以及实际变更的单证）生成新版本。
 */
export async function applyFinalAccount({ businessId, account, actor, comment = '' }) {
  const bundle = getBusinessBundle(businessId);
  if (!bundle) throw new Error('业务不存在');
  if (bundle.business.status === 'voided') throw new Error('业务已作废，不可修改');
  const acc = String(account || '').trim();
  const allowed = [bundle.template.contract_account, bundle.template.invoice_account].filter(Boolean);
  if (acc && !allowed.includes(acc)) throw new Error('最终收款账号必须是该抬头模板的合同账号或发票账号');
  const fields = { ...bundle.fields, final_receipt_account: acc };
  const overrides = JSON.parse(JSON.stringify(bundle.docOverrides || {}));
  // 清除旧的账号覆盖，使最终收款账号切换立即生效
  for (const dt of DOC_TYPES) {
    if (overrides[dt]) {
      delete overrides[dt].contract_account_no;
      delete overrides[dt].invoice_account_no;
    }
  }
  const now = nowIso();
  run(`UPDATE businesses SET fields = ?, doc_overrides = ?, review_checklist = '{}', updated_at = ? WHERE id = ?`, [JSON.stringify(fields), JSON.stringify(overrides), now, businessId]);
  const newBundle = { ...bundle, fields, docOverrides: overrides };
  const docs = all('SELECT * FROM documents WHERE business_id = ?', [businessId]);
  const changedDocs = [];
  for (const doc of docs) {
    const oldCtx = parseJson(doc.field_values, {});
    const ctx = contextForDoc(newBundle, doc.doc_type);
    const changedFields = [];
    for (const k of Object.keys(ctx)) {
      if (String(oldCtx[k] ?? '') !== String(ctx[k] ?? '')) changedFields.push({ token: k, label: labelFor(k), before: oldCtx[k] ?? '', after: ctx[k] ?? '' });
    }
    if (!changedFields.length) continue;
    const { binding } = getActiveBinding(bundle.business.finance_template_id, doc.doc_type);
    const version = doc.current_version + 1;
    const snapshot = { ...snapshotBusiness(newBundle, doc.doc_type), doc_type: doc.doc_type, context: ctx };
    tx(() => {
      run(`UPDATE documents SET current_version = ?, template_file_id = ?, field_values = ?, snapshot_json = ?, rendered_pdf_path = NULL, rendered_meta = NULL, rendered_dir = NULL, rendered_template_file_id = NULL, rendered_at = NULL, updated_at = ? WHERE id = ?`,
        [version, binding?.template_file_id || doc.template_file_id, JSON.stringify(ctx), JSON.stringify(snapshot), now, doc.id]);
      run(`INSERT INTO document_versions (id, document_id, business_id, owner_id, doc_type, version_no, field_values, snapshot_json, changed_fields, change_type, created_by, created_by_name, created_by_role, comment, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [uid('ver'), doc.id, businessId, bundle.business.owner_id, doc.doc_type, version, JSON.stringify(ctx), JSON.stringify(snapshot), JSON.stringify(changedFields), 'final_account', actor.id, actor.name, actor.role, comment || `确认最终收款账号：${acc || '未选择'}`, now]);
    });
    changedDocs.push({ document_id: doc.id, doc_type: doc.doc_type, version, changedFields });
  }
  if (bundle.business.status === 'approved') {
    run(`UPDATE businesses SET status = 'pending_review', reviewed_at = NULL, reviewer_id = NULL WHERE id = ?`, [businessId]);
  }
  return { changedDocs, fields, business: get('SELECT * FROM businesses WHERE id = ?', [businessId]) };
}

// 业务详情（含单证与版本概要）
export function documentSummaries(businessId) {
  const docs = all('SELECT * FROM documents WHERE business_id = ?', [businessId]);
  const order = Object.fromEntries(DOC_TYPES.map((d, i) => [d, i]));
  return docs.sort((a, b) => order[a.doc_type] - order[b.doc_type]).map((d) => {
    const meta = parseJson(d.rendered_meta, null);
    return {
      id: d.id, doc_type: d.doc_type, label: DOC_LABELS[d.doc_type], short: DOC_FILE_LABELS[d.doc_type],
      current_version: d.current_version, template_file_id: d.template_file_id,
      rendered: Boolean(meta && meta.version === d.current_version && d.rendered_pdf_path),
      page_count: meta?.pages?.length || 0,
      preview_meta: meta,
    };
  });
}

export { DOC_TYPES, DOC_LABELS, DOC_FILE_LABELS };
