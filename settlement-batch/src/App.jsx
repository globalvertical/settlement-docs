import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, AlertTriangle, ArrowRight, BadgeCheck, Building2, Check, CheckCircle2,
  ChevronRight, CircleAlert, ClipboardCheck, Download, Eye, FileSpreadsheet, FileText,
  Files, FolderArchive, Info, Landmark, Layers, Loader2, LockKeyhole, Package, Plane,
  Pencil, Plus, RefreshCw, RotateCcw, Save, ScrollText, Search, ShieldCheck, Ship,
  Sparkles, Trash2, UploadCloud, UserRound, Users, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import {
  CFG, FIELDS, FIELD_BY_KEY, TEMPLATES, TEMPLATE_BY_CODE, DOCUMENTS, REQUIRED_FIELDS,
  resolveTemplate, cleanDirName, documentsForOrder, isCnyCurrency,
} from './domain/schema.js';
import { parseWorkbook } from './domain/parser.js';
import {
  validateOrder, applyOrderDefaults, stripForOriginal, normalizePayments, recalcPaymentFields,
  resolveCountryValue,
} from './domain/normalize.js';
import { buildContext, fmtNum, localISODate } from './domain/context.js';
import { buildZip, groupBySales } from './domain/export.js';
import { browserAssetLoader } from './domain/assets.js';
import { docFileName } from './domain/documents.js';
import DocumentPreview, { PREVIEW_HEADERS } from './components/DocumentPreview.jsx';

const STORAGE_KEY = 'gv-settlement-batch-state-v1';
const DOC_ICONS = {
  invoice: FileText,
  contract: ScrollText,
  commitment: BadgeCheck,
  confirmation: ClipboardCheck,
  bill_of_lading: Ship,
  packing_list: Package,
  cny_statement: Landmark,
};
const GROUP_ORDER = ['单据', '收款明细', '业务员', '客户', '运输与货物', '金额', '确认书'];
const GROUP_HINTS = {
  单据: '编号、日期与收款抬头',
  收款明细: '同一客户多笔款逐笔列出，合计自动生成',
  业务员: '用于按人批量导出',
  客户: '买方与付款方',
  运输与货物: '提单、装箱单口径',
  金额: '币种（合同/发票金额由收款和手续费自动汇总）',
  确认书: '款项性质确认书',
};
const HIDDEN_WEB_FIELDS = new Set(['payment_date', 'received_amount', 'first_payment_fee']);

function computeStats(orders) {
  return {
    orderCount: orders.length,
    invalidCount: orders.filter((o) => o.issues.length > 0).length,
    verifiedCount: orders.filter((o) => !o.issues.length && o.verified).length,
    warningCount: orders.filter((o) => o.warnings.length > 0).length,
    salesNames: [...new Set(orders.map((o) => o.sales_name).filter(Boolean))],
    templateCounts: Object.fromEntries(
      TEMPLATES.map((t) => [t.code, orders.filter((o) => o.templateCode === t.code).length]).filter(([, n]) => n > 0),
    ),
  };
}

function hydrateBatch(raw) {
  if (!raw || !Array.isArray(raw.orders) || !raw.orders.length) return null;
  for (const o of raw.orders) {
    if (!Array.isArray(o.issues)) o.issues = [];
    if (!Array.isArray(o.warnings)) o.warnings = [];
    if (!o.templateCode) o.templateCode = resolveTemplate(o.finance_template)?.code || '';
    if (!o.version) o.version = 1;
    // Backward migration from v1.0/v1.1 (single payment, no country field).
    if (!Array.isArray(o.payments) || !o.payments.length) {
      o.payments = (o.payment_date || o.received_amount)
        ? normalizePayments([{ date: o.payment_date || '', amount: o.received_amount ?? '' }])
        : normalizePayments(o.payments || []);
    } else {
      o.payments = normalizePayments(o.payments);
    }
    recalcPaymentFields(o);
    if (!o.country) {
      const c = resolveCountryValue(o.country_cn || o.country || o.destination_label || o.country_en);
      o.country = c.value || '';
    }
    if (o.transport_mode === undefined || o.transport_mode === null) o.transport_mode = '海运';
    if (!o.process_date) {
      const fromUpload = raw.uploadedAt ? localISODate(new Date(raw.uploadedAt)) : '';
      o.process_date = fromUpload || localISODate();
    }
    Object.assign(o, applyOrderDefaults(o));
    if (!o.originally) o.originally = stripForOriginal(o);
  }
  raw.orders.forEach((o) => validateOrder(o, raw.orders));
  if (!Array.isArray(raw.parseWarnings)) raw.parseWarnings = [];
  raw.stats = computeStats(raw.orders);
  return raw;
}

function loadSavedBatch() {
  try {
    const s = localStorage.getItem(STORAGE_KEY);
    if (!s) return null;
    return hydrateBatch(JSON.parse(s));
  } catch {
    return null;
  }
}

function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

function currencyLabel(currency = 'USD') {
  return isCnyCurrency(currency) ? 'RMB' : currency;
}

function fmtMoney(n, currency = 'USD') {
  const v = Number(n);
  const cur = currencyLabel(currency);
  if (!Number.isFinite(v)) return `${cur} —`;
  return `${cur} ${v.toLocaleString('en-US', { maximumFractionDigits: 6 })}`;
}

/** Amounts derived from receipts: net (不含手续费), fee, gross (含手续费). */
function orderAmounts(order) {
  let net = 0;
  let fee = 0;
  for (const p of Array.isArray(order.payments) ? order.payments : []) {
    const n = Number(p.amount);
    const f = Number(p.fee || 0);
    if (Number.isFinite(n)) net += n;
    if (Number.isFinite(f)) fee += f;
  }
  net = Math.round(net * 1_000_000) / 1_000_000;
  fee = Math.round(fee * 1_000_000) / 1_000_000;
  return { net, fee, gross: Math.round((net + fee) * 1_000_000) / 1_000_000 };
}

function fmtDate(value) {
  return value || '—';
}

function downloadBytes(bytes, fileName, mime) {
  const blob = new Blob([bytes], { type: mime || 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function downloadTemplate(kind = 'template') {
  const a = document.createElement('a');
  a.href = `./${kind}.xlsx`;
  a.download = kind === 'example'
    ? '结汇资料业务信息表_填写示例.xlsx'
    : kind === 'example-cny'
      ? '结汇资料业务信息表_人民币多笔收款示例.xlsx'
      : '结汇资料业务信息表_模板.xlsx';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function useToast() {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  const show = useCallback((type, title, message = '', ms = 3800) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), type, title, message });
    timer.current = setTimeout(() => setToast(null), ms);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return { toast, show, dismiss: () => setToast(null) };
}

// ---------------------------------------------------------------------------
// Top bar + brand
// ---------------------------------------------------------------------------
function Brand() {
  return (
    <div className="brand">
      <div className="brand-logo"><img src="./logo.png" alt="Global Vertical" /></div>
      <span className="brand-divider" />
      <div className="brand-copy">
        <strong>结汇资料批量工作台</strong>
        <span>SETTLEMENT DOCS · BATCH DESK</span>
      </div>
    </div>
  );
}

function TopBar({ view, onPickFile, busy, saved }) {
  return (
    <header className="topbar">
      <div className="brand-button">
        <Brand />
      </div>
      <div className="topbar-mid">
        <span className="privacy-pill"><LockKeyhole size={13} /> 浏览器本地处理 · 文件不会上传服务器</span>
      </div>
      <div className="topbar-actions">
        {view === 'workspace' ? (
          <>
            {saved ? <span className="saved-chip"><Check size={13} /> 已自动保存到本机</span> : null}
            <button type="button" className="btn btn-ghost" onClick={() => downloadTemplate('template')}>
              <Download size={15} /> Excel 模板
            </button>
            <button type="button" className="btn btn-outline" onClick={onPickFile} disabled={busy}>
              <RefreshCw size={15} /> 替换 Excel
            </button>
          </>
        ) : (
          <a className="btn btn-ghost" href="https://github.com/globalvertical/settlement-docs" target="_blank" rel="noreferrer">
            <FileText size={15} /> 项目仓库
          </a>
        )}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// Upload landing
// ---------------------------------------------------------------------------
function UploadScreen({ onFiles, busy, onPickFile, dragActive, setDragActive, error, pickRef }) {
  return (
    <main className="landing">
      <section className="hero">
        <div className="eyebrow"><span className="eyebrow-line" /> 业务一张表 · 财务一键出</div>
        <h1>一张 Excel，<br /><em>批量出齐</em>整套结汇资料</h1>
        <p className="hero-lead">
          收款台账精简版：A:T 沿用习惯字段（已删除“渠道发生运费（预估）”），后面补齐单证必填项。同一客户多笔款逐笔说明；
          财务上传后自动生成六份单证（人民币多一份收款说明），可预览、修改、按业务员打包导出。
        </p>
        <div className="hero-features">
          <div><span><Layers size={17} /></span><div><strong>四套收款抬头</strong><small>造谊 / 环球 × 公司 / 个人</small></div></div>
          <div><span><Files size={17} /></span><div><strong>六份单证 + 人民币补丁</strong><small>人民币收款另加《跨境业务人民币结算收款说明》</small></div></div>
          <div><span><ShieldCheck size={17} /></span><div><strong>多笔收款逐笔列示</strong><small>日期 / 金额 / 合计自动进入单证</small></div></div>
        </div>
        <div className="hero-path">
          <div className="path-step"><b>01</b><div><strong>业务填 Excel</strong><small>按工作表区分收款抬头，每行一笔订单</small></div></div>
          <ArrowRight size={17} />
          <div className="path-step"><b>02</b><div><strong>财务上传</strong><small>不用登录，不用业务端 / 财务端来回切换</small></div></div>
          <ArrowRight size={17} />
          <div className="path-step"><b>03</b><div><strong>核对并导出 ZIP</strong><small>按业务员筛选，多单批量下载</small></div></div>
        </div>
      </section>

      <section className={`upload-card ${dragActive ? 'is-dragging' : ''}`}
        onDragEnter={(e) => { e.preventDefault(); setDragActive(true); }}
        onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
        onDragLeave={(e) => { e.preventDefault(); if (e.currentTarget === e.target) setDragActive(false); }}
        onDrop={(e) => { e.preventDefault(); setDragActive(false); const files = Array.from(e.dataTransfer.files || []); if (files.length) onFiles(files); }}
      >
        <div className="upload-topline">
          <span className="upload-badge"><Sparkles size={14} /> 财务从这里开始</span>
          <span className="upload-format">.xlsx / .xls</span>
        </div>
        <div className="dropzone" role="button" tabIndex={0} onClick={onPickFile}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPickFile(); } }}>
          <div className="drop-icon">{busy ? <Loader2 size={30} className="spin" /> : <UploadCloud size={30} />}</div>
          <h2>{busy ? '正在读取工作簿…' : '把填好的 Excel 拖到这里'}</h2>
          <p>可一次拖入多个业务员各自填好的 Excel；系统会自动合并，并按工作表与每行收款抬头识别单号</p>
          <span className="pick-btn"><FileSpreadsheet size={16} /> {busy ? '解析中…' : '选择一个或多个 Excel'}</span>
        </div>
        {error ? <div className="inline-error"><AlertCircle size={16} /><span>{error}</span></div> : null}
        <div className="upload-downloads">
          <button type="button" className="download-tile primary" onClick={() => downloadTemplate('template')}>
            <span><Download size={17} /></span>
            <div><strong>下载空白 Excel 模板</strong><small>A:T 收款台账精简版 · U 列起补齐单证必填 · {FIELDS.length} 字段</small></div>
          </button>
          <button type="button" className="download-tile" onClick={() => downloadTemplate('example')}>
            <span><FileSpreadsheet size={17} /></span>
            <div><strong>下载填写示例</strong><small>四套参考单证的真实样例，可先照此试填</small></div>
          </button>
          <button type="button" className="download-tile wide" onClick={() => downloadTemplate('example-cny')}>
            <span><FileSpreadsheet size={17} /></span>
            <div><strong>下载人民币 / 多笔收款示例</strong><small>同一合同两笔款同时列示（合计 RMB 69154）· 海运 222011；另一单空运 222021</small></div>
          </button>
        </div>
        <div className="upload-rules">
          <div className="upload-rules-title"><Info size={14} /> 填写口径（新增）</div>
          <ul>
            <li><b>一笔款多个单号：</b>只填金额最大的那个单号作为确认单号，交给财务时说明各单号对应金额；系统按填写的单号出资料。</li>
            <li><b>同一合同多笔款：</b>第 1 笔填 H/J 及首笔手续费；第 2 笔及以后填《收款明细》。</li>
            <li><b>海运 / 空运：</b>L 列必须选择。海运生成海运提单 B/L；空运自动切换为 Air Waybill 空运提单版式。</li>
            <li><b>手续费：</b>合同/承诺书用含手续费金额；发票/确认书用不含手续费金额。人民币收款另生成《跨境业务人民币结算收款说明》。</li>
            <li><b>其他：</b>承诺书日期=上传当天；承诺书不分段；汇款人=水单付款人；单证不带 Logo/页眉，不生成 PDF。</li>
          </ul>
        </div>
        <div className="upload-note">
          <Info size={14} />
          <span>一个或多个 Excel 都可以；网页不需要登录，也不会上传或保存到服务器。当前批次的修改会保存在这台电脑的浏览器中。</span>
        </div>
      </section>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Small UI atoms
// ---------------------------------------------------------------------------
function TemplatePill({ code, compact = false }) {
  const t = TEMPLATE_BY_CODE[code];
  if (!t) return <span className="tpl-pill is-unknown">未识别抬头</span>;
  return (
    <span className={`tpl-pill ${compact ? 'is-compact' : ''}`} style={{ '--tpl-color': t.accent }}>
      <i />{t.name.replace('收款', '')}
    </span>
  );
}

function StatusBadge({ order }) {
  if (order.issues.length) {
    return <span className="status-pill is-error" title={order.issues.map((i) => i.message).join('\n')}><AlertCircle size={13} /> 需修正 {order.issues.length}</span>;
  }
  if (order.verified) return <span className="status-pill is-verified"><CheckCircle2 size={13} /> 已核对</span>;
  return <span className="status-pill is-pending">待核对</span>;
}

function Toasts({ toast, onDismiss }) {
  if (!toast) return null;
  const Icon = toast.type === 'success' ? CheckCircle2 : toast.type === 'error' ? AlertCircle : Info;
  return (
    <div className={`toast toast-${toast.type}`} role="status">
      <Icon size={18} />
      <div><strong>{toast.title}</strong>{toast.message ? <p>{toast.message}</p> : null}</div>
      <button type="button" onClick={onDismiss} aria-label="关闭提示"><X size={15} /></button>
    </div>
  );
}

function ProgressOverlay({ exporting }) {
  if (!exporting) return null;
  const pct = Math.max(0, Math.min(100, Math.round(exporting.pct || 0)));
  return (
    <div className="overlay export-overlay" role="dialog" aria-modal="true" aria-label="正在导出">
      <div className="export-card">
        <div className="export-icon"><Loader2 size={26} className="spin" /></div>
        <div className="eyebrow">正在导出</div>
        <h3>{exporting.title}</h3>
        <p>{exporting.detail || '正在生成单证并打包…'}</p>
        <div className="progress-track"><div className="progress-bar" style={{ width: `${pct}%` }} /></div>
        <div className="export-foot"><span>{exporting.step || '生成中'}</span><b>{pct}%</b></div>
        <small>请保持此页面打开。大型批次可能需要几十秒。</small>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Salesperson export dialog
// ---------------------------------------------------------------------------
function SalesExportModal({ batch, onClose, onExport, onShowIssues }) {
  const groups = useMemo(() => groupBySales(batch.orders), [batch.orders]);
  const stamp = useMemo(() => new Date().toLocaleDateString('zh-CN'), []);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="按业务员批量导出" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal sales-modal">
        <div className="modal-head">
          <div>
            <div className="eyebrow">按业务员打包</div>
            <h2>选择要导出的业务员</h2>
            <p>每个 ZIP 只包含该业务员的全部单号，单号一个文件夹，六份单证（人民币多一份收款说明）+ 单证信息。</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><X size={20} /></button>
        </div>
        <div className="sales-list">
          {groups.map(({ sales, items }) => {
            const invalid = items.filter((o) => o.issues.length).length;
            const totals = {};
            for (const o of items) {
              const amounts = orderAmounts(o);
              const key = o.currency || 'USD';
              if (!totals[key]) totals[key] = { gross: 0, net: 0, fee: 0 };
              totals[key].gross += amounts.gross;
              totals[key].net += amounts.net;
              totals[key].fee += amounts.fee;
            }
            return (
              <div className="sales-row" key={sales}>
                <div className="sales-avatar">{(sales || '未').slice(0, 1)}</div>
                <div className="sales-main">
                  <strong>{sales || '未填业务员'}</strong>
                  <span>
                    {items.length} 单 · 含手续费合计 {Object.entries(totals).map(([c, v]) => fmtMoney(v.gross, c)).join(' / ')}
                    {Object.values(totals).some((v) => v.fee > 0)
                      ? ` · 不含手续费 ${Object.entries(totals).map(([c, v]) => fmtMoney(v.net, c)).join(' / ')}`
                      : ''}
                  </span>
                  {invalid ? (
                    <button type="button" className="text-link danger" onClick={() => onShowIssues(sales)}>
                      <AlertCircle size={13} /> {invalid} 单需先修正，不能漏单导出
                    </button>
                  ) : <span className="ok-line"><Check size={13} /> 全部可导出</span>}
                </div>
                <button type="button" className="btn btn-primary" disabled={invalid > 0}
                  title={invalid ? '请先修正该业务员名下的问题单号' : `只导出 ${sales} 的全部单号`}
                  onClick={() => onExport(items, sales)}>
                  <FolderArchive size={16} /> 导出该业务员 ZIP
                </button>
              </div>
            );
          })}
        </div>
        <div className="modal-foot-note">
          <Info size={14} /> 若业务员名下有需修正的单号，该按钮会锁定，避免导出的 ZIP 漏单。修正后再导出即可。{stamp ? '' : ''}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Order detail / editor
// ---------------------------------------------------------------------------
function makeDraft(order) {
  const d = {};
  for (const f of FIELDS) d[f.key] = order[f.key] === null || order[f.key] === undefined ? '' : String(order[f.key]);
  d.payments = (Array.isArray(order.payments) ? order.payments : []).map((p) => ({
    date: p.date || '',
    amount: p.amount === null || p.amount === undefined ? '' : String(p.amount),
    fee: p.fee === null || p.fee === undefined ? '' : String(p.fee),
  }));
  return d;
}

function draftToOrder(base, draft, allOrders) {
  let o = { ...base, ...draft };
  o.payments = normalizePayments(Array.isArray(draft.payments) ? draft.payments : []);
  // H/J-style scalars (and the first payment's fee) are always derived from the receipt list.
  recalcPaymentFields(o);
  const tpl = resolveTemplate(draft.finance_template);
  o.templateCode = tpl?.code || '';
  o.finance_template = tpl?.name || draft.finance_template || '';
  o = applyOrderDefaults(o);
  validateOrder(o, allOrders.map((x) => (x.id === base.id ? o : x)));
  return o;
}

function PaymentsEditor({ payments, currency, error, onChange }) {
  const rows = payments || [];
  const update = (idx, key, value) => onChange(rows.map((r, i) => (i === idx ? { ...r, [key]: value } : r)));
  const add = () => onChange([...rows, { date: rows[rows.length - 1]?.date || '', amount: '', fee: '' }]);
  const remove = (idx) => onChange(rows.filter((_, i) => i !== idx));
  const net = rows.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const fee = rows.reduce((s, p) => s + (Number(p.fee) || 0), 0);
  const gross = net + fee;
  return (
    <div className="payments-editor">
      <div className="payments-head">
        <span>第 1 笔对应 Excel 主表 H 列金额 / J 列日期；金额为银行水单实际入账（不含手续费）</span>
        <span>
          不含手续费 <b>{fmtMoney(net, currency)}</b>
          {fee ? <> · 手续费 <b>{fmtMoney(fee, currency)}</b> · 含手续费 <b>{fmtMoney(gross, currency)}</b></> : null}
        </span>
      </div>
      <div className="payments-rows">
        {rows.map((p, i) => (
          <div className="payment-row" key={i}>
            <span className="payment-no">{i + 1}</span>
            <label>
              <span>收款日期</span>
              <input type="date" aria-label={`第${i + 1}笔收款日期`} value={p.date || ''} onChange={(e) => update(i, 'date', e.target.value)} />
            </label>
            <label>
              <span>收款金额（{currencyLabel(currency)}，不含手续费）</span>
              <input type="number" inputMode="decimal" min="0" step="0.01" aria-label={`第${i + 1}笔收款金额`} value={p.amount ?? ''} onChange={(e) => update(i, 'amount', e.target.value)} />
            </label>
            <label>
              <span>手续费（含在合同/承诺书）</span>
              <input type="number" inputMode="decimal" min="0" step="0.01" aria-label={`第${i + 1}笔手续费`} value={p.fee ?? ''} onChange={(e) => update(i, 'fee', e.target.value)} />
            </label>
            <button type="button" className="icon-btn small payment-remove" aria-label={`删除第${i + 1}笔收款`}
              disabled={rows.length <= 1} onClick={() => remove(i)}><Trash2 size={15} /></button>
          </div>
        ))}
      </div>
      <div className="payments-actions">
        <button type="button" className="btn btn-outline btn-small" onClick={add}><Plus size={14} /> 添加一笔收款</button>
        <span>多笔款逐笔列示。合同/承诺书用含手续费金额；发票/确认书（及人民币收款说明）用不含手续费金额。</span>
      </div>
      {error ? <p className="field-error payments-error"><AlertCircle size={12} /> {error}</p> : null}
    </div>
  );
}

function FieldControl({ field, value, onChange, error }) {
  const common = {
    id: `edit-${field.key}`,
    value: value ?? '',
    onChange: (e) => onChange(e.target.value),
    'aria-invalid': error ? 'true' : 'false',
    className: error ? 'has-error' : '',
  };
  let control;
  if (field.key === 'finance_template') {
    control = (
      <select {...common}>
        {!value ? <option value="">请选择收款抬头</option> : null}
        {TEMPLATES.map((t) => <option key={t.code} value={t.name}>{t.name}</option>)}
      </select>
    );
  } else if (field.type === 'select') {
    const opts = field.key === 'buyer_is_person' ? ['公司', '个人'] : (field.options || []);
    const extra = value && !opts.includes(value) ? [value] : [];
    const needBlank = field.required && !value;
    control = (
      <select {...common}>
        {needBlank ? <option value="">请选择</option> : null}
        {opts.map((x) => <option key={x} value={x}>{x}</option>)}
        {extra.map((x) => <option key={x} value={x}>{x}（当前值）</option>)}
      </select>
    );
  } else if (field.type === 'date') {
    control = <input type="date" {...common} />;
  } else if (field.type === 'number') {
    control = <input type="number" inputMode="decimal" min="0" step="0.01" {...common} />;
  } else if (['buyer_address', 'goods_description', 'confirmation_note'].includes(field.key)) {
    control = <textarea rows={field.key === 'confirmation_note' ? 3 : 2} {...common} />;
  } else {
    control = <input type="text" {...common} />;
  }
  const wide = ['finance_template', 'buyer_name', 'buyer_address', 'confirmation_counterparty', 'confirmation_note', 'goods_description', 'vessel_voyage', 'sales_id_no', 'payer_name'].includes(field.key);
  return (
    <div className={`form-field ${wide ? 'span-2' : ''} ${error ? 'has-error' : ''}`}>
      <label htmlFor={`edit-${field.key}`}>
        {field.label.replace(/\*/g, '')}
        {field.required ? <em>*</em> : <small>选填</small>}
        {field.hint ? <span className="hint-dot" title={field.hint}>?</span> : null}
      </label>
      {control}
      {error ? <p className="field-error"><AlertCircle size={12} /> {error}</p> : null}
    </div>
  );
}

function OrderModal({ order, allOrders, onClose, onSave, onVerify, onExportSingle, onToast }) {
  const [activeDoc, setActiveDoc] = useState('invoice');
  const [draft, setDraft] = useState(() => makeDraft(order));
  const [zoom, setZoom] = useState(0.78);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(makeDraft(order));
    setActiveDoc('invoice');
    setSaving(false);
  }, [order.id]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const draftOrder = useMemo(() => draftToOrder(order, draft, allOrders), [order, draft, allOrders]);
  const ctx = useMemo(() => buildContext(draftOrder), [draftOrder]);
  const docs = useMemo(() => documentsForOrder(draftOrder), [draftOrder]);
  const dirty = useMemo(() => {
    const fieldChanged = FIELDS.filter((f) => !HIDDEN_WEB_FIELDS.has(f.key))
      .some((f) => String(draft[f.key] ?? '') !== String(order[f.key] ?? ''));
    const paymentsChanged = JSON.stringify(draft.payments || []) !== JSON.stringify((order.payments || []).map((p) => ({ date: p.date || '', amount: String(p.amount ?? ''), fee: String(p.fee ?? '') })));
    return fieldChanged || paymentsChanged;
  }, [draft, order]);
  const errorsByKey = useMemo(() => {
    const m = {};
    for (const issue of draftOrder.issues) {
      if (!m[issue.key]) m[issue.key] = issue.message;
    }
    return m;
  }, [draftOrder.issues]);
  const activeDocMeta = docs.find((d) => d.code === activeDoc) || docs[0];
  const fileName = activeDocMeta && ctx ? docFileName(draftOrder, ctx, activeDocMeta) : '';

  useEffect(() => {
    if (docs.length && !docs.some((d) => d.code === activeDoc)) setActiveDoc('invoice');
  }, [docs, activeDoc]);

  const setField = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const setPayments = (payments) => setDraft((d) => ({ ...d, payments }));

  const save = async () => {
    if (draftOrder.issues.length) {
      onToast('error', '还不能保存：请先修正标红的字段', draftOrder.issues[0].message);
      return;
    }
    if (!dirty) {
      onToast('info', '没有需要保存的修改');
      return;
    }
    setSaving(true);
    try {
      const saved = await onSave(order, draftOrder);
      if (saved) {
        setDraft(makeDraft(saved));
        onToast('success', '修改已保存，单证已重新生成', `当前为 v${saved.version}，已自动保存到本机浏览器。`);
      }
    } catch (e) {
      onToast('error', '保存失败', e.message || String(e));
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    setDraft(makeDraft(order));
    onToast('info', '已放弃未保存的修改');
  };

  const verify = async () => {
    if (draftOrder.issues.length) {
      onToast('error', '还有未修正的问题，不能标记已核对', draftOrder.issues[0].message);
      return;
    }
    if (dirty) {
      onToast('error', '请先保存当前修改，再标记已核对');
      return;
    }
    const saved = await onVerify(order, !order.verified);
    if (saved) onToast('success', saved.verified ? '已标记为核对无误' : '已取消核对标记');
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="单号详情" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal order-modal">
        <div className="order-modal-head">
          <div className="order-head-main">
            <div className="eyebrow">单号资料 <span className="dot-sep">·</span> 来源 {order.source?.fileName ? `${order.source.fileName} · ` : ''}{order.sheetName} 第 {order.rowNumber} 行</div>
            <div className="order-title-row">
              <h2>{draft.contract_no || order.contract_no}</h2>
              <TemplatePill code={draftOrder.templateCode} />
              {order.verified ? <span className="status-pill is-verified"><CheckCircle2 size={13} /> 已核对</span> : null}
              <span className="version-chip">v{order.version || 1}</span>
              {dirty ? <span className="dirty-chip"><Pencil size={12} /> 有未保存修改</span> : null}
            </div>
            <p className="order-sub">
              {draft.buyer_name} · {draft.transport_mode === '空运' ? '空运（Air Waybill）' : draft.transport_mode === '海运' ? '海运（B/L）' : '运输方式待选'}
              {' '}· 不含手续费 {fmtMoney(orderAmounts(draftOrder).net, draft.currency)}
              {orderAmounts(draftOrder).fee > 0 ? ` · 含手续费 ${fmtMoney(orderAmounts(draftOrder).gross, draft.currency)}` : ''}
              {' '}· 业务员 {draft.sales_name}
            </p>
          </div>
          <div className="order-head-actions">
            <button type="button" className="btn btn-outline" disabled={order.issues.length > 0 || dirty}
              title={dirty ? '请先保存当前修改' : '导出本单 ZIP'}
              onClick={() => onExportSingle(draftOrder)}>
              <Download size={15} /> 导出本单 ZIP
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><X size={21} /></button>
          </div>
        </div>

        <div className="order-modal-body">
          <section className="preview-pane">
            <div className="doc-tabs" role="tablist" aria-label="结汇单证">
              {docs.map((d) => {
                const Icon = d.code === 'bill_of_lading' && draftOrder.transport_mode === '空运' ? Plane : DOC_ICONS[d.code];
                return (
                  <button type="button" key={d.code} role="tab" aria-selected={activeDoc === d.code}
                    className={`doc-tab ${activeDoc === d.code ? 'is-active' : ''}`} onClick={() => setActiveDoc(d.code)}>
                    <Icon size={15} /><span>{d.short}</span>
                  </button>
                );
              })}
            </div>
            <div className="preview-toolbar">
              <div><strong>{activeDocMeta?.label}</strong><span className="preview-file">{fileName}</span></div>
              <div className="zoom-box">
                <button type="button" className="icon-btn small" onClick={() => setZoom((z) => Math.max(0.55, Math.round((z - 0.08) * 100) / 100))} aria-label="缩小"><ZoomOut size={15} /></button>
                <span>{Math.round(zoom * 100)}%</span>
                <button type="button" className="icon-btn small" onClick={() => setZoom((z) => Math.min(1.15, Math.round((z + 0.08) * 100) / 100))} aria-label="放大"><ZoomIn size={15} /></button>
              </div>
            </div>
            <div className="preview-scroll">
              <div className="preview-zoom" style={{ zoom }}>
                <DocumentPreview order={draftOrder} docType={activeDoc} />
              </div>
            </div>
            <div className="preview-foot"><Eye size={13} /> 实时预览。人民币收款多一份《跨境业务人民币结算收款说明》；ZIP 导出 Word / Excel 原件与单证信息。</div>
          </section>

          <section className="edit-pane">
            <div className="edit-inner">
              <div className="edit-head">
                <div>
                  <h3><Pencil size={17} /> 修改资料</h3>
                  <p>改完保存，系统会按这笔单号重新生成全部单证（人民币多一份收款说明）；保存会生成新版本。</p>
                </div>
                {draftOrder.issues.length === 0 ? <span className="ready-chip"><Check size={13} /> 字段完整</span>
                  : <span className="fix-chip"><AlertCircle size={13} /> {draftOrder.issues.length} 项需修正</span>}
              </div>

              {draftOrder.issues.length > 0 ? (
                <div className="issue-banner error">
                  <AlertCircle size={17} />
                  <div><strong>请先修正以下问题</strong>
                    <ul>{draftOrder.issues.slice(0, 5).map((i, n) => <li key={n}>{i.message}</li>)}{draftOrder.issues.length > 5 ? <li>还有 {draftOrder.issues.length - 5} 项…</li> : null}</ul>
                  </div>
                </div>
              ) : null}
              {draftOrder.warnings.length > 0 ? (
                <div className="issue-banner warning">
                  <AlertTriangle size={17} />
                  <div><strong>请核对提示（不阻断保存和导出）</strong>
                    <ul>{draftOrder.warnings.slice(0, 4).map((i, n) => <li key={n}>{i.message}</li>)}</ul>
                  </div>
                </div>
              ) : null}

              {GROUP_ORDER.map((group) => (
                <div className="form-group" key={group}>
                  <div className="form-group-head"><h4>{group}</h4><span>{GROUP_HINTS[group]}</span></div>
                  {group === '收款明细' ? (
                    <PaymentsEditor
                      payments={draft.payments}
                      currency={draft.currency}
                      error={errorsByKey.payments}
                      onChange={setPayments}
                    />
                  ) : (
                    <div className="form-grid">
                      {FIELDS.filter((f) => f.group === group && !HIDDEN_WEB_FIELDS.has(f.key)).map((f) => (
                        <FieldControl key={f.key} field={f} value={draft[f.key]} error={errorsByKey[f.key]} onChange={(v) => setField(f.key, v)} />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="edit-actions">
              <button type="button" className="btn btn-ghost" onClick={reset} disabled={!dirty || saving}>
                <RotateCcw size={15} /> 放弃修改
              </button>
              <div className="edit-actions-right">
                <button type="button" className={`btn ${order.verified ? 'btn-outline' : 'btn-very-light'}`} onClick={verify} disabled={saving}>
                  <CheckCircle2 size={15} /> {order.verified ? '取消已核对' : '标记已核对'}
                </button>
                <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !dirty || draftOrder.issues.length > 0}>
                  {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} />} 保存修改
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main app
// ---------------------------------------------------------------------------
export default function App() {
  const [batch, setBatch] = useState(loadSavedBatch);
  const [view, setView] = useState(batch ? 'workspace' : 'upload');
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [filters, setFilters] = useState({ sales: 'all', template: 'all', status: 'all', query: '' });
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [editingId, setEditingId] = useState(null);
  const [salesModal, setSalesModal] = useState(false);
  const [exporting, setExporting] = useState(null);
  const [savedFlag, setSavedFlag] = useState(false);
  const pickRef = useRef(null);
  const { toast, show: showToast, dismiss } = useToast();

  useEffect(() => {
    if (!batch) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(batch));
      setSavedFlag(true);
      const t = setTimeout(() => setSavedFlag(false), 2000);
      return () => clearTimeout(t);
    } catch {
      setSavedFlag(false);
      return undefined;
    }
  }, [batch]);

  // Clear selection when filters change so the visible selection is always unambiguous.
  useEffect(() => { setSelectedIds(new Set()); }, [filters.sales, filters.template, filters.status]);

  const pickFile = () => {
    if (busy) return;
    if (batch && batch.orders.length) {
      const ok = window.confirm('替换 Excel 会重新读取新文件，当前批次里已手工修改的内容不会保留。继续？');
      if (!ok) return;
    }
    pickRef.current?.click();
  };

  const handleFiles = useCallback(async (fileList) => {
    const files = Array.from(fileList || []);
    setUploadError('');
    if (!files.length) return;
    const badFile = files.find((f) => !/\.(xlsx|xls)$/i.test(f.name));
    if (badFile) {
      const msg = `文件「${badFile.name}」不是 .xlsx / .xls。请选择 Excel 文件（建议使用本页下载的模板）。`;
      setUploadError(msg);
      showToast('error', '文件格式不对', msg);
      return;
    }
    setBusy(true);
    try {
      const allOrders = [];
      const sheetReports = [];
      const filesMeta = [];
      const parseWarnings = [];
      const processDate = localISODate();
      for (let fi = 0; fi < files.length; fi++) {
        const file = files[fi];
        const buf = await file.arrayBuffer();
        let parsed;
        try {
          parsed = parseWorkbook(buf, file.name);
        } catch (e) {
          throw new Error(`文件「${file.name}」无法读取：${e.message || '格式异常或内容损坏'}`);
        }
        filesMeta.push({ name: file.name, size: file.size });
        for (const report of parsed.sheetReports) sheetReports.push({ ...report, fileName: file.name });
        for (const warning of parsed.parseWarnings || []) parseWarnings.push({ ...warning, fileName: file.name });
        for (const order of parsed.orders) {
          allOrders.push({
            ...order,
            id: `F${fi}-${order.id}`,
            process_date: processDate,
            source: { ...order.source, fileName: file.name, fileIndex: fi },
          });
        }
      }
      if (!allOrders.length) {
        const noHeader = sheetReports.filter((r) => r.status === 'no-header');
        const noHeaderText = noHeader.slice(0, 4).map((r) => `${r.sheetName}${files.length > 1 ? `（${r.fileName}）` : ''}`).join('、');
        const msg = noHeader.length
          ? `没有识别到可用的单号数据。以下工作表缺少表头：${noHeaderText}。请确认使用的是本页下载的模板。`
          : '没有识别到单号数据。请确认主表前 2 行为说明与表头，并从第 3 行起填写至少一行业务数据（《收款明细》另算）。';
        setUploadError(msg);
        showToast('error', '没有识别到单号', msg, 5500);
        return;
      }
      // validate across all files so duplicate contract numbers are warned about
      allOrders.forEach((o) => validateOrder(o, allOrders));
      const next = {
        version: 1,
        fileName: files.length === 1 ? files[0].name : `${files.length} 个 Excel 文件`,
        fileNames: filesMeta.map((f) => f.name),
        fileSize: filesMeta.reduce((s, f) => s + f.size, 0),
        uploadedAt: new Date().toISOString(),
        orders: allOrders,
        sheetReports,
        parseWarnings,
        stats: computeStats(allOrders),
      };
      setBatch(next);
      setFilters({ sales: 'all', template: 'all', status: 'all', query: '' });
      setSelectedIds(new Set());
      setView('workspace');
      setEditingId(null);
      const invalid = next.stats.invalidCount;
      showToast(invalid ? 'info' : 'success', `已读取 ${next.orders.length} 个单号`,
        `${files.length > 1 ? `${files.length} 个文件 · ` : ''}${next.stats.salesNames.length} 位业务员，${Object.keys(next.stats.templateCounts).length} 种收款抬头已识别。${invalid ? `其中 ${invalid} 单待修正。` : ''}`, 5000);
    } catch (e) {
      const msg = e.message && e.message.startsWith('文件「') ? e.message : `读取失败：${e.message || '文件格式异常或内容损坏'}`;
      setUploadError(msg);
      showToast('error', '读取 Excel 失败', msg, 5500);
    } finally {
      setBusy(false);
    }
  }, [showToast]);

  const saveOrder = async (baseOrder, draftOrder) => {
    const current = batch;
    if (!current) return null;
    const keys = FIELDS.map((f) => f.key);
    const now = new Date().toISOString();
    const paymentsChanged = JSON.stringify((draftOrder.payments || []).map((p) => ({ date: p.date, amount: p.amount, fee: p.fee })))
      !== JSON.stringify((baseOrder.payments || []).map((p) => ({ date: p.date, amount: p.amount, fee: p.fee ?? 0 })));
    const changed = keys.some((k) => String(draftOrder[k] ?? '') !== String(baseOrder[k] ?? ''))
      || paymentsChanged
      || draftOrder.templateCode !== baseOrder.templateCode;
    const orders = current.orders.map((o) => {
      if (o.id !== baseOrder.id) return o;
      return {
        ...o,
        ...Object.fromEntries(keys.map((k) => [k, draftOrder[k]])),
        payments: (draftOrder.payments || []).map((p) => ({ ...p })),
        process_date: baseOrder.process_date || o.process_date,
        templateCode: draftOrder.templateCode,
        version: changed ? (o.version || 1) + 1 : (o.version || 1),
        edited: changed ? true : o.edited,
        verified: changed ? false : o.verified,
        updatedAt: changed ? now : o.updatedAt,
      };
    });
    orders.forEach((o) => validateOrder(o, orders));
    setBatch({ ...current, orders, stats: computeStats(orders), lastModifiedAt: now });
    return orders.find((o) => o.id === baseOrder.id) || null;
  };

  const verifyOrder = async (baseOrder, verified) => {
    const current = batch;
    if (!current) return null;
    const orders = current.orders.map((o) => (o.id === baseOrder.id ? { ...o, verified } : o));
    orders.forEach((o) => validateOrder(o, orders));
    setBatch({ ...current, orders, stats: computeStats(orders), lastModifiedAt: new Date().toISOString() });
    return orders.find((o) => o.id === baseOrder.id) || null;
  };

  const visibleOrders = useMemo(() => {
    if (!batch) return [];
    const q = filters.query.trim().toLowerCase();
    return batch.orders.filter((o) => {
      if (filters.sales !== 'all' && o.sales_name !== filters.sales) return false;
      if (filters.template !== 'all' && o.templateCode !== filters.template) return false;
      if (filters.status === 'issues' && o.issues.length === 0) return false;
      if (filters.status === 'pending' && (o.issues.length > 0 || o.verified)) return false;
      if (filters.status === 'verified' && !(o.issues.length === 0 && o.verified)) return false;
      if (q) {
        const hay = [o.contract_no, o.invoice_no, o.bl_no, o.buyer_name, o.sales_name, o.finance_template, o.pol, o.pod, o.goods_description, o.contract_date].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [batch, filters]);

  const editingOrder = batch && editingId ? batch.orders.find((o) => o.id === editingId) : null;
  const selectedValid = batch ? batch.orders.filter((o) => selectedIds.has(o.id) && !o.issues.length) : [];
  const visibleValid = visibleOrders.filter((o) => !o.issues.length);
  const allVisibleValidSelected = visibleValid.length > 0 && visibleValid.every((o) => selectedIds.has(o.id));
  const activeSalesLabel = filters.sales === 'all' ? null : filters.sales;

  const startExport = async (orders, mode, title, { closeSalesOnDone = false } = {}) => {
    const list = orders.filter(Boolean);
    if (!list.length) { showToast('error', '没有可导出的单号'); return; }
    const invalid = list.filter((o) => o.issues.length);
    if (invalid.length) {
      showToast('error', `有 ${invalid.length} 个单号还需修正，不能导出`, invalid[0].issues[0].message);
      return;
    }
    setExporting({ title, pct: 3, detail: '正在准备模板与单证数据…', step: '准备中' });
    try {
      const { zipName, data } = await buildZip(list, {
        loader: browserAssetLoader,
        mode,
        onProgress: (p) => {
          if (p.phase === 'order-start') {
            setExporting({ title, pct: 5 + (p.index / Math.max(1, p.total)) * 85, detail: `正在生成 ${p.order.contract_no} · ${p.order.buyer_name}`, step: `第 ${p.index + 1} / ${p.total} 单` });
          } else if (p.phase === 'order-done') {
            setExporting({ title, pct: 5 + (p.index / Math.max(1, p.total)) * 85, detail: `已完成 ${p.order.contract_no}`, step: `第 ${p.index} / ${p.total} 单` });
          } else if (p.phase === 'zip') {
            setExporting({ title, pct: 94, detail: '正在压缩为 ZIP 文件…', step: '打包 ZIP' });
          }
        },
      });
      setExporting({ title, pct: 100, detail: `已生成 ${zipName}`, step: '完成' });
      downloadBytes(data, zipName, 'application/zip');
      await new Promise((r) => setTimeout(r, 280));
      setExporting(null);
      if (closeSalesOnDone) setSalesModal(false);
      showToast('success', 'ZIP 已开始下载', `${list.length} 单 · ${zipName}`, 6000);
    } catch (e) {
      setExporting(null);
      showToast('error', '导出失败', e.message || String(e), 6000);
    }
  };

  const exportSelected = () => {
    if (!selectedValid.length) { showToast('error', '请先勾选至少一个已完整的单号'); return; }
    startExport(selectedValid, 'batch', `导出已选 ${selectedValid.length} 单`);
  };

  const exportSales = (items, sales) => {
    startExport(items, 'batch', `按业务员导出：${sales}`, { closeSalesOnDone: true });
  };

  const exportSingle = (order) => {
    startExport([order], 'single', `导出本单：${order.contract_no}`);
  };

  const resetFilters = () => setFilters({ sales: 'all', template: 'all', status: 'all', query: '' });

  const stats = batch?.stats;
  const sheetCount = batch?.sheetReports?.filter((r) => r.status === 'parsed').length || 0;

  return (
    <div className="app-shell">
      <div className="bg-ornament bg-ornament-a" />
      <div className="bg-ornament bg-ornament-b" />
      <TopBar view={view} onPickFile={pickFile} busy={busy} saved={savedFlag} />
      <input ref={pickRef} type="file" accept=".xlsx,.xls" multiple hidden onChange={(e) => { const fs = Array.from(e.target.files || []); if (fs.length) handleFiles(fs); e.target.value = ''; }} />

      {view === 'upload' ? (
        <>
          <UploadScreen onFiles={handleFiles} busy={busy} onPickFile={pickFile} dragActive={dragActive} setDragActive={setDragActive} error={uploadError} pickRef={pickRef} />
          <section className="why-simple">
            <div className="why-card"><span><Layers size={18} /></span><div><strong>没有业务端 / 财务端互通</strong><p>只有这一张网页；业务只在 Excel 里填写，财务只看这一处。</p></div></div>
            <div className="why-card"><span><Building2 size={18} /></span><div><strong>抬头由系统判定</strong><p>四套收款台的卖方与账号内置在系统里，不靠手工抄；行内抬头决定用哪一套。</p></div></div>
            <div className="why-card"><span><ShieldCheck size={18} /></span><div><strong>不改原系统</strong><p>新工作台独立运行；原来的业务 / 财务审核系统仍可按原方式使用。</p></div></div>
          </section>
        </>
      ) : (
        <main className="workspace">
          <section className="workspace-head">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> 当前批次</div>
              <h1>{batch.fileName}</h1>
              <p className="batch-sub">上传于 {fmtDateTime(batch.uploadedAt)} <span className="dot-sep">·</span> 已识别 {sheetCount} 个工作表 <span className="dot-sep">·</span> 共 {stats.orderCount} 个单号</p>
            </div>
            <div className="workspace-head-actions">
              <button type="button" className="btn btn-outline" onClick={() => downloadTemplate('template')}>
                <Download size={15} /> 下载空白模板
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setSalesModal(true)}>
                <FolderArchive size={16} /> 按业务员批量导出
              </button>
              <button type="button" className="btn btn-light" onClick={exportSelected} disabled={!selectedValid.length}>
                <Download size={15} /> 导出所选{selectedValid.length ? `（${selectedValid.length}）` : ''}
              </button>
            </div>
          </section>

          <section className="summary-grid">
            <div className="summary-card">
              <span className="summary-icon"><Files size={19} /></span>
              <div><small>本批单号</small><strong>{stats.orderCount}</strong><p>{stats.salesNames.length} 位业务员</p></div>
            </div>
            <div className="summary-card">
              <span className="summary-icon"><CheckCircle2 size={19} /></span>
              <div><small>已核对</small><strong>{stats.verifiedCount}</strong><p>可随时导出</p></div>
            </div>
            <div className="summary-card">
              <span className="summary-icon"><AlertCircle size={19} /></span>
              <div><small>待修正</small><strong>{stats.invalidCount}</strong><p>必填项 / 格式问题</p></div>
            </div>
            <div className="summary-card summary-card-wide">
              <div className="summary-wide-head"><small>收款抬头分布</small><span><Building2 size={15} /> 自动识别</span></div>
              <div className="template-bars">
                {TEMPLATES.map((t) => {
                  const n = stats.templateCounts[t.code] || 0;
                  return (
                    <button type="button" key={t.code} className={`template-bar ${filters.template === t.code ? 'is-active' : ''}`}
                      onClick={() => setFilters((f) => ({ ...f, template: f.template === t.code ? 'all' : t.code }))} title={`筛选 ${t.name}`}>
                      <i style={{ background: t.accent }} /><span>{t.name.replace('收款', '')}</span><b>{n}</b>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {batch.sheetReports?.some((r) => r.status === 'no-header') ? (
            <div className="sheet-warning"><AlertTriangle size={15} /> 有工作表未识别到表头，已跳过：{batch.sheetReports.filter((r) => r.status === 'no-header').map((r) => r.sheetName).join('、')}。系统只处理带模板表头的工作表。</div>
          ) : null}
          {batch.sheetReports?.some((r) => r.status === 'parsed' && r.mappedColumns && r.mappedColumns < FIELDS.length) ? (
            <div className="sheet-warning">
              <AlertTriangle size={15} />
              <span>
                检测到旧版台账工作表（仅识别到 {Math.min(...batch.sheetReports.filter((r) => r.status === 'parsed' && r.mappedColumns).map((r) => r.mappedColumns))} / {FIELDS.length} 列）：
                已读取 {batch.orders.length} 行并逐行核对，但缺少新版模板中的部分必填列（收款抬头、业务员电话/身份证、合同/发票/开船/提单/出具日期等）。
                请用本页下载的新版模板补齐后再生成；旧台账直接上传会提示缺项，不会伪造数据。
              </span>
            </div>
          ) : null}
          {batch.parseWarnings?.length ? (
            <div className="sheet-warning">
              <AlertTriangle size={15} />
              <span>
                收款明细有 {batch.parseWarnings.length} 行未合并（缺少合同号/日期/金额/手续费，或主表找不到对应合同）：
                {batch.parseWarnings.slice(0, 4).map((w) => `${w.fileName ? `【${w.fileName}】` : ''}${w.sheetName} 第 ${w.rowNumber} 行`).join('、')}
                {batch.parseWarnings.length > 4 ? ' 等' : ''}。请修正后重新上传，避免漏收款。
              </span>
            </div>
          ) : null}

          <section className="panel order-panel">
            <div className="panel-head">
              <div>
                <div className="eyebrow">单号列表</div>
                <h2>逐单核对或修改</h2>
              </div>
              <div className="panel-head-right">
                <span className="selection-note">{selectedValid.length ? `已勾选 ${selectedValid.length} 个已完整的单号` : '勾选单号可单独导出；也可按业务员整批导出'}</span>
                <div className="search-box">
                  <Search size={16} />
                  <input type="text" value={filters.query} onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))} placeholder="搜索单号 / 客户 / 业务员 / 港口 / 品名" aria-label="搜索单号" />
                  {filters.query ? <button type="button" className="search-clear" onClick={() => setFilters((f) => ({ ...f, query: '' }))} aria-label="清空搜索"><X size={14} /></button> : null}
                </div>
              </div>
            </div>

            <div className="filter-row">
              <div className="filter-group">
                <span className="filter-label"><Users size={14} /> 业务员</span>
                <div className="chip-row">
                  <button type="button" className={`filter-chip ${filters.sales === 'all' ? 'is-active' : ''}`} onClick={() => setFilters((f) => ({ ...f, sales: 'all' }))}>全部 <b>{stats.orderCount}</b></button>
                  {stats.salesNames.map((name) => (
                    <button type="button" key={name} className={`filter-chip ${filters.sales === name ? 'is-active' : ''}`} onClick={() => setFilters((f) => ({ ...f, sales: name }))}>{name} <b>{batch.orders.filter((o) => o.sales_name === name).length}</b></button>
                  ))}
                </div>
              </div>
              <div className="filter-group filter-group-right">
                <div className="segmented" role="group" aria-label="核对状态">
                  {[['all', '全部'], ['issues', '需修正'], ['pending', '待核对'], ['verified', '已核对']].map(([k, label]) => (
                    <button type="button" key={k} className={filters.status === k ? 'is-active' : ''} onClick={() => setFilters((f) => ({ ...f, status: k }))}>{label}</button>
                  ))}
                </div>
              </div>
            </div>

            <div className="table-wrap">
              <table className="orders-table">
                <thead>
                  <tr>
                    <th className="col-check">
                      <input type="checkbox" aria-label="全选当前可导出的单号" checked={allVisibleValidSelected}
                        onChange={(e) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            for (const o of visibleValid) {
                              if (e.target.checked) next.add(o.id); else next.delete(o.id);
                            }
                            return next;
                          });
                        }} disabled={!visibleValid.length} />
                    </th>
                    <th>单号 / 客户</th>
                    <th>收款抬头</th>
                    <th>业务员</th>
                    <th>运输方式</th>
                    <th>金额（不含手续费）</th>
                    <th>首笔付款日期</th>
                    <th>状态</th>
                    <th className="col-action">预览 / 修改</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleOrders.map((o) => {
                    const tpl = TEMPLATE_BY_CODE[o.templateCode];
                    const invalid = o.issues.length > 0;
                    return (
                      <tr key={o.id} className={`${invalid ? 'row-invalid' : ''} ${selectedIds.has(o.id) ? 'is-selected' : ''}`} onClick={() => setEditingId(o.id)}>
                        <td className="col-check" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={selectedIds.has(o.id)} disabled={invalid}
                            onChange={(e) => setSelectedIds((prev) => { const next = new Set(prev); if (e.target.checked) next.add(o.id); else next.delete(o.id); return next; })}
                            aria-label={`选择 ${o.contract_no}`} />
                        </td>
                        <td>
                          <div className="order-cell">
                            <strong>{o.contract_no}</strong>
                            <span>{o.buyer_name}</span>
                            {o.edited ? <em><Pencil size={11} /> 财务已修改</em> : null}
                            {Array.isArray(o.payments) && o.payments.length > 1 ? <em><Files size={11} /> {o.payments.length} 笔收款</em> : null}
                          </div>
                        </td>
                        <td><TemplatePill code={o.templateCode} compact /></td>
                        <td><span className="sales-cell">{o.sales_name}</span></td>
                        <td>
                          {o.transport_mode === '空运' || o.transport_mode === '海运' ? (
                            <span className={`transport-pill ${o.transport_mode === '空运' ? 'is-air' : 'is-sea'}`}>
                              {o.transport_mode === '空运' ? <Plane size={12} /> : <Ship size={12} />}
                              {o.transport_mode}
                            </span>
                          ) : <span className="transport-pill is-missing">待选</span>}
                        </td>
                        <td>
                          <span className="amount-cell">
                            {fmtMoney(orderAmounts(o).net, o.currency)}
                            {orderAmounts(o).fee > 0 ? <small>含手续费 {fmtMoney(orderAmounts(o).gross, o.currency)}</small> : null}
                          </span>
                        </td>
                        <td><span className="date-cell">{fmtDate(o.payment_date)}</span></td>
                        <td>
                          <div className="status-cell">
                            <StatusBadge order={o} />
                            {o.warnings.length ? <span className="warn-chip" title={o.warnings.map((w) => w.message).join('\n')}><AlertTriangle size={12} /> {o.warnings.length} 提示</span> : null}
                          </div>
                        </td>
                        <td className="col-action"><button type="button" className="row-action" onClick={(e) => { e.stopPropagation(); setEditingId(o.id); }}><Eye size={15} /> 打开</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!visibleOrders.length ? (
                <div className="empty-state">
                  <Search size={26} />
                  <h3>当前筛选下没有单号</h3>
                  <p>可以调整业务员 / 抬头 / 状态筛选，或清空搜索条件。</p>
                  <button type="button" className="btn btn-outline" onClick={resetFilters}>清空筛选</button>
                </div>
              ) : null}
            </div>

            <div className="table-foot">
              <span>当前显示 {visibleOrders.length} / {batch.orders.length} 单</span>
              <span><Info size={13} /> 打开单号后可修改字段、保存新版本、标记已核对；未勾选的单号不参与“导出所选”。</span>
            </div>
          </section>

          <footer className="workspace-footer">
            <div><ShieldCheck size={15} /> 所有识别、生成、预览与导出都在本机浏览器内完成，Excel 内容不会上传服务器。</div>
            <span>版本 v1.0 · 模板字段对照四套参考压缩包</span>
          </footer>
        </main>
      )}

      {salesModal && batch ? (
        <SalesExportModal
          batch={batch}
          onClose={() => setSalesModal(false)}
          onExport={exportSales}
          onShowIssues={(sales) => { setSalesModal(false); setFilters({ sales, template: 'all', status: 'issues', query: '' }); }}
        />
      ) : null}

      {editingOrder ? (
        <OrderModal
          key={editingOrder.id}
          order={editingOrder}
          allOrders={batch.orders}
          onClose={() => setEditingId(null)}
          onSave={saveOrder}
          onVerify={verifyOrder}
          onExportSingle={(o) => exportSingle(o)}
          onToast={showToast}
        />
      ) : null}

      {exporting ? <ProgressOverlay exporting={exporting} /> : null}
      <Toasts toast={toast} onDismiss={dismiss} />
    </div>
  );
}
