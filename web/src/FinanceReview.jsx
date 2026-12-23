import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText, FileSignature, BadgeCheck, ClipboardCheck, Ship, Package, History, ScrollText, Ban, Download,
  CheckCircle2, AlertTriangle, Info, UserRound, Phone, Mail, Clock3, WalletCards, Paperclip, ZoomIn, Filter, Search,
  ChevronDown, RefreshCw, Save, PenLine, ListTree, ShieldCheck, FolderArchive, FileDown, Layers, Building2, Landmark,
  CircleAlert, X, Check, Loader2, Eye, ArrowRight, Stamp, ExternalLink, Inbox, Undo2,
} from 'lucide-react';
import {
  api, downloadFile, fmtMoney, fmtDate, fmtDateTime, DOC_ORDER, DOC_META, STATUS_LABEL, ROLE_LABEL,
} from './api.js';
import {
  cls, Spinner, Field, StatusBadge, TemplatePill, ErrorBanner, InfoBanner, EmptyState, useConfirm, Modal, CopyButton,
} from './ui.jsx';
import DocViewer from './DocViewer.jsx';
import VersionCompareModal from './VersionCompareModal.jsx';
import { BusinessAuditModal } from './AuditViews.jsx';

const DOC_ICONS = { invoice: FileText, contract: FileSignature, commitment: BadgeCheck, confirmation: ClipboardCheck, bill_of_lading: Ship, packing_list: Package };

// 财务“手动修改资料”弹窗中的业务字段分组（与后端 finance/businesses/:id/fields 的白名单一致）
const MANUAL_FIELD_GROUPS = [
  {
    title: '编号与日期',
    fields: [
      ['contract_no', '合同号', 'text'], ['invoice_no', '发票号', 'text'], ['bl_no', '提单号', 'text'],
      ['contract_date', '合同日期', 'date'], ['invoice_date', '发票日期', 'date'], ['bill_issue_date', '提单签发日期', 'date'],
      ['shipment_date', '开船日期', 'date'], ['issue_date', '出具日期', 'date'], ['payment_date', '付款日期', 'date'],
    ],
  },
  {
    title: '买方、付款人与相关方',
    fields: [
      ['buyer_name', '买方名称', 'text'], ['buyer_address', '买方地址', 'textwide'], ['buyer_phone', '买方电话', 'text'],
      ['buyer_contact', '买方联系人', 'text'], ['responsible_person', '负责人 / 签字人', 'text'],
      ['buyer_is_person', '买方类型', 'buyerType'], ['payer_name', '付款人', 'text'],
      ['country_cn', '国家（中文）', 'text'], ['country_en', '国家（英文）', 'text'], ['destination_label', '目的地标签', 'text'],
    ],
  },
  {
    title: '金额、货物与运输',
    fields: [
      ['currency', '币种', 'text'], ['freight_amount', '运费金额', 'text'], ['business_amount', '业务金额', 'text'], ['received_amount', '到账金额', 'text'],
      ['goods_description', '品名', 'textwide'], ['package_qty', '包装数量', 'text'], ['gross_weight', '毛重', 'text'], ['net_weight', '净重', 'text'],
      ['volume', '体积', 'text'], ['marks', '唛头', 'text'], ['pol', '装运港', 'text'], ['pod', '目的港', 'text'], ['vessel_voyage', '船名航次', 'textwide'],
    ],
  },
  {
    title: '业务员与收文对象',
    fields: [
      ['sales_name', '业务员姓名', 'text'], ['sales_name_en', '业务员英文名', 'text'], ['sales_phone', '业务员电话', 'text'],
      ['sales_id_no', '业务员身份证号', 'text'], ['confirmation_counterparty', '确认书提及的合同相对方', 'textwide'],
      ['confirmation_recipient', '确认书收文对象', 'textwide'], ['commitment_recipient', '承诺书收文对象', 'textwide'],
      ['confirm_check_yes', '确认书资金一致性勾选', 'confirmYes'], ['confirmation_note', '确认书其他说明/不一致说明', 'textwide'],
    ],
  },
];
const MANUAL_ALL_FIELDS = MANUAL_FIELD_GROUPS.flatMap((g) => g.fields);

const RETURN_REASON_PRESETS = [
  '合同/发票金额与到账金额不一致，请核对',
  '单证金额或币种填写有误，请修改',
  '收款账户名 / 账号与所选财务抬头模板不一致',
  '买方、付款人或确认书合同相对方名称不一致',
  '合同/发票/提单/出具日期逻辑有误',
  '货物描述、件数、毛重/净重或体积与装箱单不一致',
  '业务员身份证号、负责人签字信息缺失或有误',
  '水单付款信息与到账金额不一致，请重新上传水单',
];

export default function FinanceReview({
  user, initialBusinessId, businesses, templates, lastEvent, onSelectBusiness, onDataChanged, toast, origin,
}) {
  const [selectedId, setSelectedId] = useState(initialBusinessId);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [pageError, setPageError] = useState('');
  const [activeDoc, setActiveDoc] = useState('invoice');
  const [previewCache, setPreviewCache] = useState({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [rightTab, setRightTab] = useState('issues');
  const [fieldSearch, setFieldSearch] = useState('');
  const [fieldDrafts, setFieldDrafts] = useState({});
  const [savingField, setSavingField] = useState('');
  const [fixBusy, setFixBusy] = useState('');
  const [checkBusy, setCheckBusy] = useState('');
  const [templateBusy, setTemplateBusy] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState('');
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [returnDocs, setReturnDocs] = useState([]);
  const [returnBusy, setReturnBusy] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDraft, setManualDraft] = useState({});
  const [manualBusy, setManualBusy] = useState(false);
  const [versionModal, setVersionModal] = useState(false);
  const [auditModal, setAuditModal] = useState(false);
  const [showSidebar, setShowSidebar] = useState(false);
  const [filters, setFilters] = useState({ q: '', owner: '', template: '', status: 'active', minAmount: '', maxAmount: '', from: '', to: '' });
  const previewReqRef = useRef(0);
  const { confirm, confirmNode } = useConfirm();

  useEffect(() => {
    if (initialBusinessId && initialBusinessId !== selectedId) {
      setSelectedId(initialBusinessId);
    }
  }, [initialBusinessId]);

  const loadDetail = useCallback(async (id, { silent = false } = {}) => {
    if (!id) { setDetail(null); return; }
    if (!silent) setDetailLoading(true);
    try {
      const r = await api(`/api/businesses/${id}`);
      setDetail(r.business);
      setPreviewCache({});
      setPreviewEpoch((n) => n + 1);
      setPageError('');
    } catch (e) {
      setPageError(e.message);
      if (!silent) setDetail(null);
    } finally { if (!silent) setDetailLoading(false); }
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    setActiveDoc('invoice'); setFieldDrafts({}); setRightTab('issues');
    loadDetail(selectedId);
  }, [selectedId]);

  // 当前单证预览
  const docSummary = detail?.documents?.find((d) => d.doc_type === activeDoc);
  const cacheKey = `${activeDoc}:${docSummary?.current_version || 0}`;
  const preview = previewCache[cacheKey] || null;

  useEffect(() => {
    if (!selectedId || !detail || !docSummary) return;
    if (preview) { setPreviewError(''); return; }
    const reqId = ++previewReqRef.current;
    setPreviewLoading(true); setPreviewError('');
    api(`/api/businesses/${selectedId}/documents/${activeDoc}/preview`)
      .then((r) => { if (reqId === previewReqRef.current) setPreviewCache((c) => ({ ...c, [cacheKey]: r.document })); })
      .catch((e) => { if (reqId === previewReqRef.current) setPreviewError(e.message); })
      .finally(() => { if (reqId === previewReqRef.current) setPreviewLoading(false); });
  }, [selectedId, detail?.id, detail?.updated_at, activeDoc, previewEpoch]);

  useEffect(() => {
    if (!preview?.fields) { setFieldDrafts({}); return; }
    const map = {};
    for (const f of preview.fields) map[f.token] = String(f.value ?? '');
    setFieldDrafts(map);
    setFieldSearch('');
  }, [preview?.version, preview?.filled_at, activeDoc]);

  // 实时事件：仅处理外部状态变化；本审核台自己的财务修改/核对/导出已在动作完成后主动刷新，
  // 避免同一账号的 SSE 回声在逐份勾选“已核对”期间覆盖本地勾选状态。
  useEffect(() => {
    if (!lastEvent || !selectedId) return;
    const sameBiz = lastEvent.businessId === selectedId;
    const external = sameBiz && ['business_submitted', 'business_withdrawn', 'business_voided', 'business_returned', 'business_approved'].includes(lastEvent.type);
    if (external && !savingField && !templateBusy && !accountBusy && !actionBusy && !checkBusy) {
      loadDetail(selectedId, { silent: true });
    }
  }, [lastEvent?.at, lastEvent?.type]);

  const refreshAfterAction = async (id = selectedId) => {
    await loadDetail(id, { silent: true });
    onDataChanged?.();
  };

  // 左侧筛选列表
  const filteredBusinesses = useMemo(() => {
    const f = filters;
    let list = [...businesses];
    if (f.status === 'active') list = list.filter((b) => b.status === 'pending_review' || b.status === 'approved');
    else if (f.status !== 'all') list = list.filter((b) => b.status === f.status);
    if (f.owner) list = list.filter((b) => b.owner_id === f.owner);
    if (f.template) list = list.filter((b) => b.finance_template === f.template);
    if (f.minAmount !== '') list = list.filter((b) => Number(b.amount || 0) >= Number(f.minAmount));
    if (f.maxAmount !== '') list = list.filter((b) => Number(b.amount || 0) <= Number(f.maxAmount));
    if (f.from) list = list.filter((b) => (b.submitted_at || b.created_at || '').slice(0, 10) >= f.from);
    if (f.to) list = list.filter((b) => (b.submitted_at || b.created_at || '').slice(0, 10) <= f.to);
    const q = f.q.trim().toLowerCase();
    if (q) list = list.filter((b) => [b.contract_no, b.buyer_name, b.owner_name, b.owner_phone, b.owner_email, b.business_no].some((v) => String(v || '').toLowerCase().includes(q)));
    const rank = { pending_review: 0, approved: 1, returned: 2, voided: 3, draft: 4 };
    list.sort((a, b) => (rank[a.status] - rank[b.status]) || (new Date(b.submitted_at || b.updated_at) - new Date(a.submitted_at || a.updated_at)));
    return list;
  }, [businesses, filters]);

  const ownerOptions = useMemo(() => {
    const map = new Map();
    for (const b of businesses) if (b.owner_id) map.set(b.owner_id, { name: b.owner_name, phone: b.owner_phone, email: b.owner_email });
    return [...map.entries()].map(([id, v]) => ({ id, ...v }));
  }, [businesses]);

  const selectBusiness = (id) => {
    setShowSidebar(false);
    if (id === selectedId) return;
    setSelectedId(id); onSelectBusiness?.(id);
  };

  const template = detail?.template || templates.find((t) => t.code === detail?.finance_template) || null;
  const validation = detail ? { blockers: detail.blockers, warnings: detail.warnings, issues: detail.issues || [] } : null;
  const checklist = detail?.checklist || {};
  const allChecked = DOC_ORDER.every((d) => checklist[d]);
  const isPending = detail?.status === 'pending_review';
  const isApproved = detail?.status === 'approved';
  const isVoided = detail?.status === 'voided';
  const isReturned = detail?.status === 'returned';
  const canEdit = Boolean(preview?.can_edit) && !isVoided;
  const editableFields = preview?.fields || [];
  const numericFiltersSet = filters.minAmount !== '' || filters.maxAmount !== '' || filters.from || filters.to || filters.owner || filters.template || filters.status !== 'active';
  const pendingCount = businesses.filter((b) => b.status === 'pending_review').length;

  const saveFieldForDoc = async (docId, token, value, label) => {
    const key = `${docId}:${token}`;
    setSavingField(key);
    try {
      const r = await api(`/api/documents/${docId}/edit`, { method: 'POST', body: { changes: { [token]: value }, comment: label ? `财务修正：${label}` : '财务修改字段' } });
      if (r.noChange) { toast?.({ type: 'info', title: '内容未变化，未生成新版本' }); return; }
      toast?.({ type: 'success', title: `已保存新版本 v${r.document.version}`, message: `「${label || token}」已更新，修改已写入 document_versions 与 audit_logs。` });
      await refreshAfterAction();
    } catch (e) {
      toast?.({ type: 'error', title: '字段修改失败', message: e.message });
      throw e;
    } finally { setSavingField(''); }
  };

  const saveInlineField = async (token, value) => {
    if (!docSummary) throw new Error('单证尚未加载');
    await saveFieldForDoc(docSummary.id, token, value, editableFields.find((f) => f.token === token)?.label);
  };

  const applyQuickFix = async (issue) => {
    if (!issue?.quickFix) return;
    setFixBusy(issue.code);
    try {
      const r = await api(`/api/finance/businesses/${selectedId}/apply-fixes`, { method: 'POST', body: { changesByDoc: issue.quickFix.changesByDoc, comment: `一键修正：${issue.title}` } });
      toast?.({ type: r.changed?.length ? 'success' : 'info', title: r.message, message: r.changed?.length ? `已生成 ${r.changed.length} 份单证的新版本，校验结果已重新计算。` : '没有需要变更的字段' });
      await refreshAfterAction();
    } catch (e) { toast?.({ type: 'error', title: '一键修正失败', message: e.message }); }
    finally { setFixBusy(''); }
  };

  const changeTemplate = async (code) => {
    if (!detail || code === detail.finance_template || templateBusy) return;
    const target = templates.find((t) => t.code === code);
    const ok = await confirm({
      title: '切换财务抬头与结汇模板',
      message: `确认将本业务的财务抬头从「${template?.name || detail.finance_template}」切换为「${target?.name || code}」？系统将按新抬头联动切换卖方信息、收款账户、承诺书/确认书措辞与收文对象，为六份单证各生成一个新版本，并清空“已核对”勾选（需重新逐份核对后才能审核导出）。`,
      okText: '确认切换抬头',
    });
    if (!ok) return;
    setTemplateBusy(true);
    try {
      const r = await api(`/api/finance/businesses/${selectedId}/apply-template`, { method: 'POST', body: { templateCode: code } });
      toast?.({ type: 'success', title: r.message, message: '右侧六份单证将按新模板重新渲染。' });
      await refreshAfterAction();
      setActiveDoc('invoice');
    } catch (e) { toast?.({ type: 'error', title: '切换抬头失败', message: e.message }); await loadDetail(selectedId, { silent: true }); }
    finally { setTemplateBusy(false); }
  };

  const changeFinalAccount = async (account) => {
    if (!detail || accountBusy) return;
    setAccountBusy(true);
    try {
      const r = await api(`/api/finance/businesses/${selectedId}/final-account`, { method: 'POST', body: { account } });
      toast?.({ type: 'success', title: r.message, message: r.changedDocs?.length ? '合同/发票已同步使用该账号并生成新版本。' : '收款账号未发生变化。' });
      await refreshAfterAction();
    } catch (e) { toast?.({ type: 'error', title: '最终收款账号更新失败', message: e.message }); }
    finally { setAccountBusy(false); }
  };

  const toggleChecklist = async (docType, checked) => {
    if (!detail) return;
    // 乐观更新，连续快速勾选时不会因上一个请求尚未返回而丢失点击
    const prev = detail.checklist || {};
    setDetail((d) => (d ? { ...d, checklist: { ...(d.checklist || {}), [docType]: checked } } : d));
    try {
      await api(`/api/finance/businesses/${selectedId}/checklist`, { method: 'PATCH', body: { docType, checked } });
    } catch (e) {
      setDetail((d) => (d ? { ...d, checklist: { ...(d.checklist || {}), [docType]: Boolean(prev[docType]) } } : d));
      toast?.({ type: 'error', title: '勾选保存失败', message: e.message });
    }
  };

  const approveAndExport = async () => {
    if (!detail || actionBusy) return;
    const checks = Object.fromEntries(DOC_ORDER.map((d) => [d, true]));
    setActionBusy('approve');
    try {
      const r = await api(`/api/finance/businesses/${selectedId}/approve-export`, { method: 'POST', body: { checks } });
      toast?.({ type: 'success', title: '审核通过，整套六份单证已生成 ZIP', message: `${r.export.file_name} · 已自动开始下载，导出哈希已写入审计日志。` });
      await refreshAfterAction();
      try { await downloadFile(r.export.download_url, { fallbackName: r.export.file_name }); }
      catch (e) { toast?.({ type: 'error', title: '审核已通过，但自动下载失败', message: e.message }); }
    } catch (e) {
      if (e.code === 'CONSISTENCY_BLOCKED' && e.data?.validation) { toast?.({ type: 'error', title: '仍有阻断项未解决', message: `请先处理 ${e.data.validation.blockers} 项红色阻断项。` }); await loadDetail(selectedId, { silent: true }); }
      else if (e.code === 'CHECKLIST_INCOMPLETE') toast?.({ type: 'error', title: '请先逐份核对单证', message: e.message });
      else toast?.({ type: 'error', title: '审核导出失败', message: e.message });
    } finally { setActionBusy(''); }
  };

  const reExport = async () => {
    if (!detail || actionBusy) return;
    setActionBusy('export');
    try {
      const r = await api(`/api/finance/businesses/${selectedId}/export`, { method: 'POST' });
      toast?.({ type: 'success', title: '已重新导出整套单证 ZIP', message: `${r.export.file_name} · 新导出记录已写入审计日志。` });
      await refreshAfterAction();
      try { await downloadFile(r.export.download_url, { fallbackName: r.export.file_name }); } catch (e) { toast?.({ type: 'error', title: '自动下载失败', message: e.message }); }
    } catch (e) { toast?.({ type: 'error', title: '导出失败', message: e.message }); if (e.code === 'CONSISTENCY_BLOCKED') await loadDetail(selectedId, { silent: true }); }
    finally { setActionBusy(''); }
  };

  const openReturnModal = () => {
    setReturnReason('');
    setReturnDocs([]);
    setReturnOpen(true);
  };

  const toggleReturnDoc = (docType) => {
    setReturnDocs((list) => (list.includes(docType) ? list.filter((d) => d !== docType) : [...list, docType]));
  };

  const addReturnPreset = (preset) => {
    setReturnReason((r) => {
      const next = r.includes(preset) ? r : (r ? `${r.replace(/[；;]\s*$/, '')}；${preset}` : preset);
      return next.slice(0, 500);
    });
  };

  const submitReturn = async () => {
    if (!detail || returnBusy) return;
    const reason = returnReason.trim();
    if (reason.length < 2) { toast?.({ type: 'error', title: '请填写打回原因', message: '打回原因至少 2 个字符，方便业务员按原因修改。' }); return; }
    setReturnBusy(true);
    try {
      const r = await api(`/api/finance/businesses/${selectedId}/return`, { method: 'POST', body: { reason, docTypes: returnDocs } });
      setReturnOpen(false);
      toast?.({ type: 'success', title: '业务已打回业务员修改', message: '业务员端会实时收到打回通知与原因；待其修改并重新提交后，该业务会重新进入待审核队列。' });
      await refreshAfterAction(selectedId);
    } catch (e) {
      toast?.({ type: 'error', title: '打回失败', message: e.message });
      if (e.code === 'ALREADY_RETURNED' || e.code === 'NOT_PENDING') await refreshAfterAction(selectedId);
    } finally { setReturnBusy(false); }
  };

  const openManualEdit = () => {
    const initial = {};
    for (const [key] of MANUAL_ALL_FIELDS) initial[key] = String(detail?.fields?.[key] ?? '');
    setManualDraft(initial);
    setManualOpen(true);
  };

  const saveManualEdit = async () => {
    if (!detail || manualBusy) return;
    const updates = {};
    for (const [key] of MANUAL_ALL_FIELDS) {
      const before = String(detail.fields?.[key] ?? '');
      const after = String(manualDraft[key] ?? '');
      if (before !== after) updates[key] = after;
    }
    if (!Object.keys(updates).length) { toast?.({ type: 'info', title: '资料没有变化' }); setManualOpen(false); return; }
    setManualBusy(true);
    try {
      const r = await api(`/api/finance/businesses/${selectedId}/fields`, { method: 'PATCH', body: { fields: updates, comment: '财务手动修改业务资料' } });
      if (r.noChange) { toast?.({ type: 'info', title: '资料没有变化，未生成新版本' }); setManualOpen(false); return; }
      setManualOpen(false);
      toast?.({ type: 'success', title: '业务资料已保存', message: r.changedDocs?.length ? `已为 ${r.changedDocs.length} 份受影响单证生成新版本并清空已核对勾选，请重新核对。` : '已保存；没有单证字段发生变化。' });
      await refreshAfterAction(selectedId);
    } catch (e) {
      toast?.({ type: 'error', title: '手动修改失败', message: e.message });
      if (e.code === 'RETURNED' || e.code === 'NOT_SUBMITTED') await refreshAfterAction(selectedId);
    } finally { setManualBusy(false); }
  };

  const voidBusiness = async () => {
    if (!detail) return;
    const res = await confirm({
      title: '标记业务作废', danger: true, okText: '确认标记作废',
      message: '财务不可删除业务员原始业务记录，只能标记作废并填写原因；作废后保留全部单证、版本与审计日志，不可再审核或导出。',
      requireText: { label: '作废原因（必填，至少 2 个字符）', min: 2, rows: 3, placeholder: '请填写作废原因，例如：发票金额与到账金额核对不一致，客户要求重开' },
    });
    if (!res?.confirmed) return;
    setActionBusy('void');
    try {
      const r = await api(`/api/finance/businesses/${selectedId}/void`, { method: 'POST', body: { reason: res.text } });
      toast?.({ type: 'success', title: '业务已标记作废', message: '原始记录、单证版本与审计日志均已保留。' });
      await refreshAfterAction();
    } catch (e) { toast?.({ type: 'error', title: '作废失败', message: e.message }); }
    finally { setActionBusy(''); }
  };

  const downloadActivePdf = async () => {
    if (!docSummary) return;
    try { await downloadFile(`/api/documents/${docSummary.id}/export.pdf`, { fallbackName: `${docSummary.label}_v${docSummary.current_version}.pdf` }); toast?.({ type: 'success', title: '单份单证 PDF 已开始下载' }); }
    catch (e) { toast?.({ type: 'error', title: '下载失败', message: e.message }); }
  };
  const downloadZip = async () => {
    try { await downloadFile(`/api/businesses/${selectedId}/export.zip`, { fallbackName: '结汇单证.zip' }); toast?.({ type: 'success', title: '整套 ZIP 已开始下载' }); }
    catch (e) { toast?.({ type: 'error', title: '下载失败', message: e.message }); }
  };

  const filteredFields = useMemo(() => {
    const q = fieldSearch.trim().toLowerCase();
    if (!q) return editableFields;
    return editableFields.filter((f) => String(f.label).toLowerCase().includes(q) || f.token.toLowerCase().includes(q) || String(fieldDrafts[f.token] ?? f.value).toLowerCase().includes(q));
  }, [editableFields, fieldSearch, fieldDrafts]);

  const accountOptions = useMemo(() => {
    if (!template) return [];
    const opts = [];
    if (template.contract_account) opts.push({ value: template.contract_account, label: `合同账号 · ${template.contract_account}` });
    if (template.invoice_account && template.invoice_account !== template.contract_account) opts.push({ value: template.invoice_account, label: `发票账号 · ${template.invoice_account}` });
    return opts;
  }, [template]);

  return (
    <div className="review-page">
      {confirmNode}
      {versionModal && selectedId && <VersionCompareModal businessId={selectedId} initialDoc={activeDoc} onClose={() => setVersionModal(false)} toast={toast} />}
      {auditModal && selectedId && <BusinessAuditModal businessId={selectedId} onClose={() => setAuditModal(false)} />}
      {returnOpen && (
        <Modal
          open={returnOpen} size="md" title="打回业务员修改"
          subtitle={detail ? `${detail.contract_no || '未填写合同号'} · ${detail.buyer_name || '未填写买方'} · ${detail.owner_name}` : ''}
          onClose={() => { if (!returnBusy) setReturnOpen(false); }} closable={!returnBusy}
          footer={(
            <>
              <button type="button" className="btn btn-outline" onClick={() => setReturnOpen(false)} disabled={returnBusy}>取消</button>
              <button type="button" className="btn btn-return" onClick={submitReturn} disabled={returnBusy || returnReason.trim().length < 2}>
                {returnBusy ? <Spinner size={15} /> : <Undo2 size={15} />}确认打回业务
              </button>
            </>
          )}
        >
          <div className="return-modal">
            <InfoBanner tone="warn" className="small">
              {isApproved ? '该业务当前“已审核通过”；打回后将撤销当前审批状态，之前导出的历史记录仍保留在审计日志中。' : ''}
              打回后该业务将退回业务员修改，财务暂不可审核/修改；业务员端会实时收到通知和本页填写的原因，修改后可重新提交，届时业务会再次进入待审核队列并自动提醒财务。
            </InfoBanner>
            <Field label="打回原因" required hint={`${returnReason.length} / 500 字；请写明具体问题，方便业务员修改`}>
              <textarea rows={4} maxLength={500} value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="例如：发票账户名与所选财务抬头不一致；合同总价与发票金额不一致；请核对后修改并重新提交。" />
            </Field>
            <div className="return-presets">
              <span>常用原因（点击追加）：</span>
              <div>{RETURN_REASON_PRESETS.map((p) => <button type="button" key={p} className="return-preset" onClick={() => addReturnPreset(p)}>{p}</button>)}</div>
            </div>
            <div className="return-doc-picker">
              <div className="return-field-label">需重点检查的单证（可选，供业务员参考）</div>
              <div className="return-doc-grid">
                {DOC_ORDER.map((dt) => (
                  <label key={dt} className={cls('return-doc-option', returnDocs.includes(dt) && 'checked')}>
                    <input type="checkbox" checked={returnDocs.includes(dt)} onChange={() => toggleReturnDoc(dt)} />
                    <span>{DOC_META[dt].label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        </Modal>
      )}
      {manualOpen && (
        <Modal
          open={manualOpen} size="xl" title="财务手动修改业务资料"
          subtitle={detail ? `${detail.contract_no || '未填写合同号'} · ${detail.buyer_name || '未填写买方'} · 修改后会同步到六份单证并按需生成新版本` : ''}
          onClose={() => { if (!manualBusy) setManualOpen(false); }} closable={!manualBusy}
          footer={(
            <>
              <button type="button" className="btn btn-outline" onClick={() => setManualOpen(false)} disabled={manualBusy}>取消</button>
              <button type="button" className="btn btn-primary" onClick={saveManualEdit} disabled={manualBusy || !Object.keys(manualDraft).length || !MANUAL_ALL_FIELDS.some(([k]) => String(manualDraft[k] ?? '') !== String(detail?.fields?.[k] ?? ''))}>
                {manualBusy ? <Spinner size={15} /> : <Save size={15} />}保存修改并生成单证版本
              </button>
            </>
          )}
        >
          <div className="manual-edit">
            {detail?.status === 'approved' && <InfoBanner tone="warn" className="small">该业务已审核通过；修改业务资料后将自动退回“待财务审核”，需要重新逐份核对后才能再次审核导出。</InfoBanner>}
            <div className="manual-edit-hint"><Info size={14} /><span>修改会作为财务手动修改写入审计日志；六份单证中受影响的字段会生成新版本，已核对勾选会被清空。银行账户名等仅存在于单证模板中的字段，仍请在单证“字段校对”或页面内直接修改。</span></div>
            {MANUAL_FIELD_GROUPS.map((group) => (
              <section className="manual-edit-section" key={group.title}>
                <h4>{group.title}</h4>
                <div className="manual-edit-grid">
                  {group.fields.map(([key, label, kind]) => {
                    const val = manualDraft[key] ?? '';
                    return (
                      <Field key={key} label={label} span={kind === 'textwide' ? 2 : 1}>
                        {kind === 'date' ? (
                          <input type="date" value={val} onChange={(e) => setManualDraft((d) => ({ ...d, [key]: e.target.value }))} />
                        ) : kind === 'buyerType' ? (
                          <select value={val === '1' ? '1' : '0'} onChange={(e) => setManualDraft((d) => ({ ...d, [key]: e.target.value }))}>
                            <option value="0">公司</option><option value="1">个人</option>
                          </select>
                        ) : kind === 'confirmYes' ? (
                          <select value={val === '0' ? '0' : '1'} onChange={(e) => setManualDraft((d) => ({ ...d, [key]: e.target.value }))}>
                            <option value="1">是，资金与经营情况一致</option><option value="0">否，不一致并需说明</option>
                          </select>
                        ) : (
                          <input value={val} onChange={(e) => setManualDraft((d) => ({ ...d, [key]: e.target.value }))} placeholder={label} />
                        )}
                      </Field>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </Modal>
      )}

      {/* 顶部：财务抬头/结汇模板（最上方，必填，带颜色）与最终收款账号 */}
      <div className="review-top">
        <div className="review-top-row">
          <div className="review-top-title">
            <button type="button" className="btn btn-ghost btn-sm sidebar-toggle-btn" onClick={() => setShowSidebar(true)}><Filter size={15} />业务队列</button>
            {detail ? (
              <>
                <div className="review-biz-title">
                  <h2>{detail.contract_no || '未填写合同号'} <StatusBadge status={detail.status} /></h2>
                  <p>{detail.buyer_name || '未填写买方'} · {fmtMoney(detail.amount, detail.currency)} · {detail.owner_name} · 提交 {fmtDateTime(detail.submitted_at)}</p>
                </div>
              </>
            ) : <div className="review-biz-title"><h2>{detailLoading ? '加载业务中…' : '财务审核台'}</h2><p>从左侧选择或从待审核队列进入一笔业务</p></div>}
          </div>
          {detail && (
            <div className="review-top-actions">
              {(isPending || isApproved) && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={openManualEdit} title="财务手动修改业务资料（同步生成单证版本）"><PenLine size={15} />手动修改资料</button>
              )}
              {(isPending || isApproved) && <button type="button" className="btn btn-return btn-sm" onClick={openReturnModal} title="财务认为资料有问题时，打回给业务员修改"><Undo2 size={15} />打回业务</button>}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setVersionModal(true)}><History size={15} />版本对比</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAuditModal(true)}><ScrollText size={15} />审计日志</button>
              {isApproved && <button type="button" className="btn btn-primary btn-sm" onClick={downloadZip}><FolderArchive size={15} />下载整套 ZIP</button>}
              {!isVoided && <button type="button" className="btn btn-danger-outline btn-sm" onClick={voidBusiness} disabled={actionBusy === 'void'}><Ban size={15} />标记作废</button>}
            </div>
          )}
        </div>
        {detail && (
          <div className="review-template-bar" style={{ '--tpl': template?.color || '#64748b' }}>
            <div className="rtb-field rtb-template">
              <label><span className="tpl-dot" style={{ background: template?.color || '#64748b' }} />财务抬头与结汇模板 <em>必填</em></label>
              <div className="rtb-select-wrap">
                <span className="rtb-swatch" style={{ background: template?.color }} />
                <select value={detail.finance_template} onChange={(e) => changeTemplate(e.target.value)} disabled={templateBusy || isVoided || isReturned} aria-label="财务抬头与结汇模板">
                  {templates.map((t) => <option key={t.code} value={t.code}>{t.name}{t.is_reserved ? '（预留模板）' : ''}</option>)}
                </select>
                {templateBusy ? <Spinner size={15} /> : <ChevronDown size={15} />}
              </div>
              <small>{template?.seller_name_cn} · {template?.wording === 'personal' ? '个人措辞' : '公司措辞'} · 切换后六份单证自动联动</small>
            </div>
            <div className="rtb-field rtb-account">
              <label><Landmark size={14} />最终收款账号</label>
              {accountOptions.length > 1 ? (
                <div className="rtb-select-wrap">
                  <select value={detail.fields?.final_receipt_account || ''} onChange={(e) => changeFinalAccount(e.target.value)} disabled={accountBusy || isVoided || isReturned} aria-label="最终收款账号">
                    <option value="">未确认（合同/发票分别显示各自账号）</option>
                    {accountOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  {accountBusy ? <Spinner size={15} /> : <ChevronDown size={15} />}
                </div>
              ) : <div className="rtb-single-account"><Landmark size={14} />{template?.contract_account || '—'}（当前模板合同与发票账号一致）</div>}
              <small>在合同账号与发票账号之间确认，合同/发票同步使用；也可在右侧校验面板选择</small>
            </div>
            <div className="rtb-summary">
              <span><UserRound size={13} />{detail.owner_name}{detail.owner_phone ? ` · ${detail.owner_phone}` : ''}</span>
              {detail.owner_email && <span><Mail size={13} />{detail.owner_email}</span>}
              <span><Layers size={13} />六份单证 · 共 {detail.versions} 个版本</span>
            </div>
          </div>
        )}
      </div>

      <div className="review-grid">
        {/* 左侧：审核队列与业务筛选 */}
        <aside className={cls('review-sidebar', showSidebar && 'mobile-open')}>
          <div className="review-side-head">
            <div><strong><Inbox />审核队列与全部业务</strong><small>{pendingCount} 笔待审核 · 共 {businesses.length} 笔</small></div>
            <button type="button" className="icon-btn sidebar-close-btn" onClick={() => setShowSidebar(false)}><X size={17} /></button>
          </div>
          <div className="review-side-filters">
            <div className="search-mini"><Search size={14} /><input value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} placeholder="合同号 / 客户 / 业务员" /></div>
            <div className="rsf-grid">
              <label><span>状态</span><select value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}><option value="active">待审核 + 已通过</option><option value="pending_review">待财务审核</option><option value="returned">财务已打回</option><option value="approved">审核通过</option><option value="voided">已作废</option><option value="all">全部</option></select></label>
              <label><span>业务员</span><select value={filters.owner} onChange={(e) => setFilters((f) => ({ ...f, owner: e.target.value }))}><option value="">全部</option>{ownerOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
              <label><span>财务抬头</span><select value={filters.template} onChange={(e) => setFilters((f) => ({ ...f, template: e.target.value }))}><option value="">全部模板</option>{templates.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></label>
              <label><span>日期从</span><input type="date" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} /></label>
              <label><span>日期到</span><input type="date" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} /></label>
              <label><span>金额 ≥</span><input inputMode="decimal" value={filters.minAmount} onChange={(e) => setFilters((f) => ({ ...f, minAmount: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="最小" /></label>
              <label><span>金额 ≤</span><input inputMode="decimal" value={filters.maxAmount} onChange={(e) => setFilters((f) => ({ ...f, maxAmount: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="最大" /></label>
            </div>
            {numericFiltersSet && <button type="button" className="text-btn" onClick={() => setFilters({ q: '', owner: '', template: '', status: 'active', minAmount: '', maxAmount: '', from: '', to: '' })}><RefreshCw size={12} />清除筛选</button>}
          </div>
          <div className="review-queue-list">
            {filteredBusinesses.length === 0 && <EmptyState compact title="没有匹配的业务" description="调整筛选条件，或等待业务员提交新业务" icon={<Filter size={20} />} />}
            {filteredBusinesses.map((b) => (
              <button type="button" key={b.id} className={cls('rq-card', selectedId === b.id && 'active', `rq-${b.status}`)} onClick={() => selectBusiness(b.id)}>
                <div className="rq-top"><span className="rq-owner"><UserRound size={12} />{b.owner_name}</span><StatusBadge status={b.status} /></div>
                <strong className="rq-contract">{b.contract_no || b.business_no}</strong>
                <span className="rq-buyer">{b.buyer_name || '未填写买方'}</span>
                <div className="rq-mid"><span className="rq-amount">{fmtMoney(b.amount, b.currency)}</span><TemplatePill template={{ template_name: b.template_name, template_color: b.template_color, is_reserved: b.is_reserved }} small /></div>
                <div className="rq-foot">
                  <span>{fmtDate(b.submitted_at || b.created_at)}</span>
                  <span className="rq-flags">
                    {b.blockers > 0 && <em className="cnt blocker"><AlertTriangle size={11} />{b.blockers}</em>}
                    {b.warnings > 0 && <em className="cnt warning"><Info size={11} />{b.warnings}</em>}
                  </span>
                </div>
              </button>
            ))}
          </div>
          <div className="review-side-foot"><ShieldCheck size={13} />财务可跨业务员查看全部业务；业务员仍只能看到自己的 owner_id 数据。</div>
        </aside>
        {showSidebar && <div className="sidebar-scrim" onClick={() => setShowSidebar(false)} />}

        {/* 中间：大画布预览区 */}
        <main className="review-center">
          {pageError && <ErrorBanner error={pageError} onRetry={() => selectedId && loadDetail(selectedId, { silent: true })} />}
          {!detail && !detailLoading && <div className="review-empty"><EmptyState icon={<Eye size={30} />} title="请选择一笔业务" description="从左侧审核队列选择业务后，可在此预览六份单证并直接编辑字段。" /></div>}
          {detailLoading && !detail && <div className="pane-loading"><Spinner size={24} /><span>加载业务与单证…</span></div>}
          {detail && (
            <>
              <div className="review-doc-tabs">
                {DOC_ORDER.map((dt) => {
                  const meta = DOC_META[dt]; const Icon = DOC_ICONS[dt];
                  const sum = detail.documents.find((d) => d.doc_type === dt);
                  const checked = Boolean(checklist[dt]);
                  return (
                    <button type="button" key={dt} className={cls('rd-tab', activeDoc === dt && 'active')} onClick={() => setActiveDoc(dt)}>
                      <span className="rd-tab-ico"><Icon size={18} /></span>
                      <span className="rd-tab-txt"><strong>{meta.label}</strong><small>v{sum?.current_version || 1}{checked ? ' · 已核对' : ''}</small></span>
                      {checked && <Check size={14} className="rd-tab-check" />}
                    </button>
                  );
                })}
              </div>
              <div className="review-viewer-card">
                <div className="review-viewer-topline">
                  <span><Eye size={14} />{DOC_META[activeDoc].label} · 当前版本 v{docSummary?.current_version || 1} · {(preview?.pages || []).length || docSummary?.page_count || '—'} 页</span>
                  <span className="rvt-right">
                    {canEdit && <em className="edit-hint"><PenLine size={13} />双击页面字段可行内编辑</em>}
                    {isApproved && <button type="button" className="btn btn-outline btn-xs" onClick={downloadActivePdf}><FileDown size={13} />导出当前单证 PDF</button>}
                    <button type="button" className="btn btn-ghost btn-xs" onClick={() => { setPreviewCache({}); setPreviewEpoch((n) => n + 1); }}><RefreshCw size={13} />刷新渲染</button>
                  </span>
                </div>
                <div className="review-viewer-wrap">
                  <DocViewer
                    doc={preview} loading={previewLoading} error={previewError} onRetry={() => { setPreviewCache({}); setPreviewEpoch((n) => n + 1); }}
                    canEdit={canEdit} onSaveField={saveInlineField} saving={Boolean(savingField)}
                    emptyText="请选择左侧单证标签查看预览"
                  />
                </div>
                {isVoided && <div className="viewer-void-overlay"><Ban size={20} /><span>业务已作废：{detail.void_reason}</span></div>}
                {isReturned && <div className="viewer-return-overlay"><Undo2 size={20} /><span>已打回业务员修改：{detail.return_reason || '等待业务员重新提交'}</span></div>}
              </div>
            </>
          )}
        </main>

        {/* 右侧：到账信息 + 字段校对/差异提示 + 逐份核对 + 审核通过并导出 */}
        <aside className="review-right">
          {detail && (
            <>
              {detail.return_reason && (
                <div className={cls('rr-return', isReturned && 'active')}>
                  <div className="rr-return-head">
                    <Undo2 size={15} /><strong>{isReturned ? '已打回业务员修改' : '上次财务打回记录'}</strong>
                    {detail.return_count > 0 && <span>第 {detail.return_count} 次</span>}
                  </div>
                  <p>{detail.return_reason}</p>
                  {(detail.return_docs || []).length > 0 && (
                    <div className="rr-return-docs"><span>需重点检查：</span>{(detail.return_docs || []).map((d) => <em key={d}>{DOC_META[d]?.label || d}</em>)}</div>
                  )}
                  <small>{detail.returned_at ? `${fmtDateTime(detail.returned_at)} · ${detail.returned_by_name || '财务'}` : ''}{isReturned ? ' · 等待业务员修改后重新提交' : ' · 业务员已重新提交，待财务复核'}</small>
                </div>
              )}
              <div className="rr-payment">
                <div className="rr-payment-head"><WalletCards size={15} /><strong>到账信息与水单</strong><span className="rr-amount">{fmtMoney(detail.received_amount, detail.currency)}</span></div>
                <div className="rr-payment-meta"><span>付款日期 <strong>{detail.fields?.payment_date || '—'}</strong></span><span>付款人 <strong>{detail.fields?.payer_name || detail.fields?.buyer_name || '—'}</strong></span></div>
                {(detail.attachments || []).length > 0 ? (
                  <div className="rr-slips">
                    {detail.attachments.map((a) => (
                      <a key={a.id} href={a.url} target="_blank" rel="noreferrer" className="rr-slip" title="点击查看水单原图">
                        <span className="rr-slip-thumb"><img src={a.url} alt={a.file_name} /></span>
                        <span className="rr-slip-info"><strong>{a.kind === 'payment_slip' ? '银行水单' : '附件'} · {a.file_name}</strong><small>{a.uploaded_by_name || ''} · {(Number(a.size_bytes || 0) / 1024).toFixed(0)} KB</small>{a.meta?.ocr && <em>OCR {a.meta.ocr.currency || ''} {a.meta.ocr.amount || ''}{a.meta.ocr.simulated ? ' · 模拟' : ''}</em>}</span>
                        <ExternalLink size={13} />
                      </a>
                    ))}
                  </div>
                ) : <div className="rr-no-slip"><Paperclip size={13} />业务员尚未上传水单附件</div>}
              </div>

              <div className="rr-tabs">
                <button type="button" className={rightTab === 'issues' ? 'active' : ''} onClick={() => setRightTab('issues')}><AlertTriangle size={15} />校验与差异<span className={cls('rr-badge', validation.blockers > 0 ? 'blocker' : validation.warnings > 0 ? 'warning' : 'ok')}>{validation.blockers + validation.warnings}</span></button>
                <button type="button" className={rightTab === 'fields' ? 'active' : ''} onClick={() => setRightTab('fields')}><PenLine size={15} />字段校对</button>
                <button type="button" className={rightTab === 'versions' ? 'active' : ''} onClick={() => setRightTab('versions')}><History size={15} />修改记录</button>
              </div>

              <div className="rr-body">
                {rightTab === 'issues' && (
                  <div className="issues-panel">
                    <div className="issues-summary">
                      <div className={cls('is-box', validation.blockers > 0 ? 'blocker' : 'ok')}><strong>{validation.blockers}</strong><span>红色阻断项</span></div>
                      <div className={cls('is-box', validation.warnings > 0 ? 'warning' : 'ok')}><strong>{validation.warnings}</strong><span>黄色提示项</span></div>
                      <div className="is-note">{validation.blockers === 0 ? '无阻断项，可逐份核对后导出' : '阻断项未解决不可导出；点击下方按钮或进入对应单证修改后自动重新校验'}</div>
                    </div>
                    {validation.issues.length === 0 && <div className="issues-clean"><CheckCircle2 size={22} /><strong>一致性校验全部通过</strong><span>金额、抬头与收款账号、确认书提及方、负责人、业务员身份证号、日期逻辑、账户名归属均一致。</span></div>}
                    {validation.issues.map((issue) => (
                      <div key={issue.id} className={cls('issue-card', issue.level)}>
                        <div className="issue-head">
                          <span className="issue-ico">{issue.level === 'blocker' ? <AlertTriangle size={15} /> : <Info size={15} />}</span>
                          <strong>{issue.title}</strong>
                          <em>{issue.level === 'blocker' ? '阻断项' : '提示项'}</em>
                        </div>
                        <p>{issue.message}</p>
                        {(issue.docs || []).length > 0 && (
                          <div className="issue-docs">{issue.docs.map((d) => <button key={d} type="button" className="doc-chip" onClick={() => { setActiveDoc(d); if (rightTab === 'fields') setRightTab('fields'); }}>{DOC_META[d]?.short || d}</button>)}</div>
                        )}
                        {issue.quickFix && (
                          <button type="button" className="btn btn-sm issue-fix-btn" onClick={() => applyQuickFix(issue)} disabled={fixBusy === issue.code || isVoided || isReturned}>
                            {fixBusy === issue.code ? <Spinner size={13} /> : <Check size={14} />}{issue.quickFix.label || '一键修正'}
                          </button>
                        )}
                        {issue.action?.type === 'choose_final_account' && (
                          <div className="issue-account-actions">
                            {(issue.action.options || []).filter(Boolean).map((acc) => (
                              <button type="button" key={acc} className={cls('account-option', detail.fields?.final_receipt_account === acc && 'active')} disabled={accountBusy || isVoided || isReturned} onClick={() => changeFinalAccount(acc)}>
                                <Landmark size={13} /><span>{acc === template?.contract_account ? '使用合同账号' : acc === template?.invoice_account ? '使用发票账号' : '使用账号'} · {acc}</span>
                                {detail.fields?.final_receipt_account === acc && <Check size={13} />}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                    {template?.is_reserved && <div className="issue-note"><Info size={13} />当前业务使用预留模板「{template.name}」，版式继承造谊公司模板，个人措辞已启用。</div>}
                  </div>
                )}

                {rightTab === 'fields' && (
                  <div className="fields-panel">
                    <div className="fields-panel-head">
                      <div><strong>{DOC_META[activeDoc].label}</strong><small>当前 v{docSummary?.current_version || 1} · 修改保存即生成新版本</small></div>
                      <div className="search-mini"><Search size={13} /><input value={fieldSearch} onChange={(e) => setFieldSearch(e.target.value)} placeholder="搜索字段 / 占位符" /></div>
                    </div>
                    {!preview && <div className="rr-loading"><Spinner />正在读取当前单证字段…</div>}
                    {preview && !canEdit && <InfoBanner tone="warn" className="small">当前不可编辑（业务已作废、已打回等待业务员修改，或财务密码待修改）。</InfoBanner>}
                    {preview && (
                      <div className="field-list">
                        {filteredFields.map((f) => {
                          const val = fieldDrafts[f.token] ?? '';
                          const original = String(f.value ?? '');
                          const changed = val !== original;
                          const isLong = original.length > 44 || original.includes('\n');
                          return (
                            <div key={f.token} className={cls('field-row', changed && 'changed')}>
                              <div className="field-row-label"><span>{f.label}</span><code>{f.token}</code></div>
                              <div className="field-row-edit">
                                {isLong ? <textarea rows={2} value={val} disabled={!canEdit || Boolean(savingField)} onChange={(e) => setFieldDrafts((d) => ({ ...d, [f.token]: e.target.value }))} /> : <input value={val} disabled={!canEdit || Boolean(savingField)} onChange={(e) => setFieldDrafts((d) => ({ ...d, [f.token]: e.target.value }))} />}
                                <button type="button" className="btn btn-primary btn-xs" disabled={!canEdit || !changed || Boolean(savingField)} onClick={() => saveInlineField(f.token, val).catch(() => {})} title="保存为新版本">
                                  {savingField === `${docSummary?.id}:${f.token}` ? <Spinner size={12} /> : <Save size={13} />}保存
                                </button>
                                {changed && <button type="button" className="btn btn-ghost btn-xs" onClick={() => setFieldDrafts((d) => ({ ...d, [f.token]: original }))} title="撤销未保存的修改"><X size={12} /></button>}
                              </div>
                            </div>
                          );
                        })}
                        {filteredFields.length === 0 && <EmptyState compact title="没有匹配的字段" description="尝试清空搜索关键词" />}
                      </div>
                    )}
                  </div>
                )}

                {rightTab === 'versions' && (
                  <div className="versions-panel">
                    <div className="versions-panel-head"><History size={16} /><div><strong>修改记录与版本</strong><small>所有修改均保存为不可变版本，可对比任意两个版本的字段差异</small></div></div>
                    <div className="rr-version-actions"><button type="button" className="btn btn-primary btn-sm btn-block" onClick={() => setVersionModal(true)}><History size={15} />打开版本记录与差异对比</button></div>
                    <div className="rr-change-list">
                      {(detail.issues || []).length > 0 && <div className="rr-change-note"><Info size={13} />修改任意字段后，右侧校验面板会自动重新计算，已核对勾选会被重置，需重新逐份核对。</div>}
                      {(detail.checklist && Object.keys(detail.checklist).length > 0) && <div className="rr-change-note"><CheckCircle2 size={13} />当前核对进度：{DOC_ORDER.filter((d) => detail.checklist[d]).length} / 6 份已核对</div>}
                    </div>
                  </div>
                )}
              </div>

              {/* 逐份核对 + 审核通过并导出 */}
              <div className="rr-approve">
                <div className="rr-approve-head">
                  <strong><ClipboardCheck size={16} />逐份核对（审核通过前需全部勾选）</strong>
                  <span>{DOC_ORDER.filter((d) => checklist[d]).length} / 6</span>
                </div>
                <div className="checklist-grid">
                  {DOC_ORDER.map((dt) => {
                    const checked = Boolean(checklist[dt]);
                    return (
                      <label key={dt} className={cls('checklist-item', checked && 'checked')}>
                        <input type="checkbox" checked={checked} disabled={isVoided || isReturned} onChange={(e) => toggleChecklist(dt, e.target.checked)} />
                        <span className="cl-box">{checked && <Check size={12} />}</span>
                        <span className="cl-label">{DOC_META[dt].label}</span>
                        <small>v{detail.documents.find((d) => d.doc_type === dt)?.current_version || 1}</small>
                      </label>
                    );
                  })}
                </div>
                {isPending && (
                  <>
                    {validation.blockers > 0 && <div className="approve-block-reason"><AlertTriangle size={13} />仍有 {validation.blockers} 项红色阻断项未解决，解决后才能审核导出。</div>}
                    {validation.blockers === 0 && !allChecked && <div className="approve-block-reason neutral"><Info size={13} />请逐份勾选以上六份单证的“已核对”后，按钮才可用。</div>}
                  </>
                )}
                {isPending && (
                  <button type="button" className="btn btn-primary btn-lg btn-block approve-btn" onClick={approveAndExport} disabled={!allChecked || validation.blockers > 0 || actionBusy === 'approve'}>
                    {actionBusy === 'approve' ? <Spinner size={17} /> : <ShieldCheck size={17} />}审核通过并导出整套 ZIP
                  </button>
                )}
                {isApproved && (
                  <>
                    <InfoBanner tone="success" className="small">已审核通过{detail.reviewed_at ? ` · ${fmtDateTime(detail.reviewed_at)}` : ''}。可下载整套 ZIP 或单份 PDF；重新导出会记录新的哈希到审计日志。</InfoBanner>
                    <div className="approved-actions">
                      <button type="button" className="btn btn-primary" onClick={downloadZip}><FolderArchive size={15} />下载整套 ZIP</button>
                      <button type="button" className="btn btn-outline" onClick={reExport} disabled={actionBusy === 'export'}>{actionBusy === 'export' ? <Spinner size={15} /> : <RefreshCw size={15} />}重新导出</button>
                    </div>
                  </>
                )}
                {isVoided && <div className="voided-box"><Ban size={16} /><div><strong>业务已作废</strong><span>{detail.void_reason || '未填写原因'} · 原始记录、版本与审计日志保留。</span></div></div>}
                {isReturned && <div className="returned-box"><Undo2 size={16} /><div><strong>已打回业务员修改</strong><span>{detail.return_reason || '未填写原因'} · 待业务员修改并重新提交后才能继续审核。</span></div></div>}
              </div>
            </>
          )}
          {!detail && <div className="rr-empty"><Info size={15} />选择一笔业务后，这里会显示到账信息、水单附件、一致性校验结果、字段校对面板与审核操作。</div>}
        </aside>
      </div>
    </div>
  );
}
