import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, Save, Send, Undo2, Trash2, FilePlus2, Users, BriefcaseBusiness, Search, ArrowUpDown, Building2, Landmark,
  UploadCloud, ScanLine, Image as ImageIcon, History, ScrollText, Download, FileDown, PackagePlus, Trash, X,
  ChevronDown, ChevronUp, FileText, FileSignature, BadgeCheck, ClipboardCheck, Ship, Package, CircleAlert,
  AlertTriangle, CheckCircle2, Clock3, Sparkles, Info, ListFilter, RefreshCw, Eye, UserRound, Paperclip, FolderArchive,
  BadgeInfo, Check, ArrowRight, Loader2, WalletCards, ClipboardList, PencilRuler, ChevronLeft, Layers,
} from 'lucide-react';
import {
  api, downloadFile, fmtMoney, fmtDate, fmtDateTime, todayStr, normMoney, DOC_ORDER, DOC_META, STATUS_LABEL, ROLE_LABEL,
} from './api.js';
import {
  cls, Spinner, Field, Section, StatusBadge, TemplatePill, ErrorBanner, InfoBanner, EmptyState, Modal, useConfirm, CopyButton,
} from './ui.jsx';
import TopBar from './TopBar.jsx';
import DocViewer from './DocViewer.jsx';
import VersionCompareModal from './VersionCompareModal.jsx';
import { BusinessAuditModal } from './AuditViews.jsx';
import CompanyProfileEditor from './CompanyProfileEditor.jsx';
import SalesProfileModal from './SalesProfileModal.jsx';

const DOC_ICONS = { invoice: FileText, contract: FileSignature, commitment: BadgeCheck, confirmation: ClipboardCheck, bill_of_lading: Ship, packing_list: Package };
const COUNTRY_OPTIONS = [
  { cn: '美国', en: 'American', label: 'USA' }, { cn: '澳大利亚', en: 'Australia', label: 'AUS' },
  { cn: '加拿大', en: 'Canadian', label: 'CAN' }, { cn: '英国', en: 'British', label: 'GBR' }, { cn: '新西兰', en: 'New Zealand', label: 'NZL' },
];
const EMPTY_ITEM = { marks: 'N/M', description: '', package_qty: '', gross_weight: '', net_weight: '', volume: '', quantity: '', unit: '', unit_price: '' };

function prettyStatus(s) { return STATUS_LABEL[s] || s; }

export default function SalesApp({ user, lastEvent, onLogout, refreshMe, toast, initialBusinessId }) {
  const [templates, setTemplates] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [allBusinesses, setAllBusinesses] = useState([]);
  const [listLoading, setListLoading] = useState(true);
  const [selectedId, setSelectedId] = useState(initialBusinessId || null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [fields, setFields] = useState({});
  const [items, setItems] = useState([{ ...EMPTY_ITEM }]);
  const [templateCode, setTemplateCode] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionLoading, setActionLoading] = useState('');
  const [pageError, setPageError] = useState('');
  const [sidebarTab, setSidebarTab] = useState('list');
  const [filters, setFilters] = useState({ status: 'all', q: '', sort: 'date_desc' });
  const [activeDoc, setActiveDoc] = useState('invoice');
  const [previewCache, setPreviewCache] = useState({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [showNew, setShowNew] = useState(false);
  const [newBiz, setNewBiz] = useState({ template_code: '', contract_no: '' });
  const [creating, setCreating] = useState(false);
  const [newError, setNewError] = useState('');
  const [versionModal, setVersionModal] = useState(false);
  const [auditModal, setAuditModal] = useState(false);
  const [profileModal, setProfileModal] = useState(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [step, setStep] = useState('basic'); // 移动端表单/预览切换：basic | preview
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const ocrInputRef = useRef(null);
  const previewRequestRef = useRef(0);
  const { confirm, confirmNode } = useConfirm();

  const business = detail;
  const editable = business?.status === 'draft' || business?.status === 'returned';
  const isReturned = business?.status === 'returned';
  const currentTemplate = templates.find((t) => t.code === templateCode) || templates.find((t) => t.code === business?.finance_template);
  const currentProfile = profiles.find((p) => p.entity === (currentTemplate?.collection_entity || business?.template?.collection_entity));

  const loadTemplatesAndProfiles = async () => {
    try {
      const [t, p] = await Promise.all([api('/api/templates'), api('/api/company-profiles')]);
      setTemplates(t.templates || []); setProfiles(p.profiles || []);
      return { templates: t.templates || [], profiles: p.profiles || [] };
    } catch (e) { setPageError(e.message); return { templates: [], profiles: [] }; }
  };

  const loadBusinesses = useCallback(async ({ keepSelection = true } = {}) => {
    setListLoading(true);
    try {
      const r = await api('/api/businesses?withIssues=1');
      const list = r.businesses || [];
      setAllBusinesses(list);
      setSelectedId((cur) => {
        if (keepSelection && cur && list.some((b) => b.id === cur)) return cur;
        return list[0]?.id || null;
      });
      return list;
    } catch (e) { setPageError(e.message); return []; }
    finally { setListLoading(false); }
  }, []);

  const invalidatePreview = () => setPreviewEpoch((n) => n + 1);

  const loadDetail = useCallback(async (id, { resetForm = true, silent = false } = {}) => {
    if (!id) { setDetail(null); return; }
    if (!silent) setDetailLoading(true);
    try {
      const r = await api(`/api/businesses/${id}`);
      setDetail(r.business);
      if (resetForm) {
        setFields(r.business.fields || {});
        setItems(r.business.items?.length ? r.business.items : [{ ...EMPTY_ITEM }]);
        setTemplateCode(r.business.finance_template);
        setDirty(false);
      }
      setPageError('');
    } catch (e) { setPageError(e.message); if (!silent) { setDetail(null); } }
    finally { if (!silent) setDetailLoading(false); }
  }, []);

  useEffect(() => { loadTemplatesAndProfiles(); loadBusinesses(); }, []);
  useEffect(() => { if (selectedId) { setActiveDoc('invoice'); setPreviewCache({}); loadDetail(selectedId); } else { setDetail(null); setFields({}); setItems([{ ...EMPTY_ITEM }]); setTemplateCode(''); } }, [selectedId]);
  useEffect(() => { if (showNew && !newBiz.template_code && templates.length) setNewBiz((n) => ({ ...n, template_code: n.template_code || templates[0].code })); }, [showNew, templates.length]);

  // 预览加载：当前单证 + 当前版本
  useEffect(() => {
    if (!selectedId || !detail) return;
    const docSummary = (detail.documents || []).find((d) => d.doc_type === activeDoc);
    if (!docSummary) return;
    const cacheKey = `${activeDoc}:${docSummary.current_version}`;
    const cached = previewCache[cacheKey];
    if (cached) { setPreviewError(''); return; }
    const reqId = ++previewRequestRef.current;
    setPreviewLoading(true); setPreviewError('');
    api(`/api/businesses/${selectedId}/documents/${activeDoc}/preview`)
      .then((r) => {
        if (reqId !== previewRequestRef.current) return;
        setPreviewCache((c) => ({ ...c, [cacheKey]: r.document }));
      })
      .catch((e) => { if (reqId === previewRequestRef.current) setPreviewError(e.message); })
      .finally(() => { if (reqId === previewRequestRef.current) setPreviewLoading(false); });
  }, [selectedId, detail?.id, detail?.updated_at, activeDoc, previewEpoch]);

  // 实时事件：财务修改/审核/作废时刷新本人视图
  useEffect(() => {
    if (!lastEvent) return;
    loadBusinesses({ keepSelection: true });
    if (lastEvent.businessId && lastEvent.businessId === selectedId) {
      if (!dirty) { setPreviewCache({}); loadDetail(selectedId, { resetForm: true, silent: true }).then(() => setPreviewEpoch((n) => n + 1)); }
      else { setPageError('财务端刚刚更新了该业务，当前表单有未保存修改；保存草稿前请留意。'); }
    }
  }, [lastEvent?.at, lastEvent?.type]);
  useEffect(() => {
    const t = setInterval(() => { if (!dirty) loadBusinesses({ keepSelection: true }); }, 25000);
    return () => clearInterval(t);
  }, [dirty, loadBusinesses]);

  const setField = (k, v) => { setFields((f) => ({ ...f, [k]: v })); setDirty(true); };
  const updateItem = (idx, key, val) => {
    setItems((arr) => arr.map((it, i) => (i === idx ? { ...it, [key]: val } : it)));
    if (idx === 0) {
      const map = { marks: 'marks', description: 'goods_description', package_qty: 'package_qty', gross_weight: 'gross_weight', net_weight: 'net_weight', volume: 'volume' };
      if (map[key]) setFields((f) => ({ ...f, [map[key]]: val }));
    }
    setDirty(true);
  };
  const addItem = () => {
    setItems((arr) => [...arr, { ...EMPTY_ITEM, marks: fields.marks || 'N/M', description: fields.goods_description || '', package_qty: fields.package_qty || '', gross_weight: fields.gross_weight || '', net_weight: fields.net_weight || '', volume: fields.volume || '', quantity: '', unit: '', unit_price: '' }]);
    setDirty(true);
  };
  const removeItem = (idx) => {
    if (items.length <= 1) { toast?.({ type: 'info', title: '至少保留一行货物明细' }); return; }
    const next = items.filter((_, i) => i !== idx);
    setItems(next);
    if (idx === 0 && next[0]) {
      setFields((f) => ({ ...f, marks: next[0].marks || '', goods_description: next[0].description || '', package_qty: next[0].package_qty || '', gross_weight: next[0].gross_weight || '', net_weight: next[0].net_weight || '', volume: next[0].volume || '' }));
    }
    setDirty(true);
  };
  const changeCountry = (cn) => {
    const found = COUNTRY_OPTIONS.find((c) => c.cn === cn);
    setFields((f) => ({ ...f, country_cn: cn, country_en: found?.en || f.country_en || '', destination_label: found?.label || f.destination_label || '' }));
    setDirty(true);
  };

  const buildPayload = (tplOverride) => {
    const code = tplOverride || templateCode;
    const first = items[0] || {};
    const f = {
      ...fields,
      finance_template: code,
      marks: first.marks ?? fields.marks ?? '',
      goods_description: first.description || fields.goods_description || '',
      package_qty: first.package_qty ?? fields.package_qty ?? '',
      gross_weight: first.gross_weight ?? fields.gross_weight ?? '',
      net_weight: first.net_weight ?? fields.net_weight ?? '',
      volume: first.volume ?? fields.volume ?? '',
    };
    return { finance_template: code, fields: f, items };
  };

  const refreshAfterChange = async (businessId, resetDocPreview = true) => {
    const list = await loadBusinesses({ keepSelection: false });
    // 保持当前选择
    setSelectedId(businessId);
    await loadDetail(businessId, { resetForm: true });
    setPreviewCache({});
    if (resetDocPreview) setPreviewEpoch((n) => n + 1);
  };

  const saveDraft = async (tplOverride = null, { silent = false } = {}) => {
    if (!selectedId) return null;
    if (!editable) { if (!silent) toast?.({ type: 'info', title: '当前状态不可修改', message: '仅草稿或财务已打回的业务可以编辑；待审核业务请先撤回。' }); return null; }
    setSaving(true); setPageError('');
    const code = tplOverride || templateCode;
    try {
      const r = await api(`/api/businesses/${selectedId}`, { method: 'PUT', body: buildPayload(code) });
      setDetail(r.business);
      setFields(r.business.fields || {});
      setItems(r.business.items?.length ? r.business.items : [{ ...EMPTY_ITEM }]);
      setTemplateCode(r.business.finance_template);
      setDirty(false);
      setPreviewCache({});
      setPreviewEpoch((n) => n + 1);
      await loadBusinesses({ keepSelection: true });
      if (!silent) toast?.({ type: 'success', title: isReturned ? '修改已保存' : '草稿已保存', message: isReturned ? '相关单证已按新资料生成新版本，请核对后重新提交财务审核。' : '右侧六份单证已按最新业务数据刷新。' });
      return r.business;
    } catch (e) {
      setPageError(e.message);
      if (e.fields) { /* 后端字段错误 */ }
      toast?.({ type: 'error', title: '保存失败', message: e.message });
      return null;
    } finally { setSaving(false); }
  };

  const handleTemplateChange = async (code) => {
    setTemplateCode(code);
    const tpl = templates.find((t) => t.code === code);
    setFields((f) => ({ ...f, finance_template: code, confirmation_recipient: tpl?.confirmation_recipient || '', commitment_recipient: tpl?.commitment_recipient || '' }));
    setDirty(true);
    if (!editable) return;
    // 选择模板后立即自动保存草稿并联动重渲染六份单证
    setSaving(true);
    try {
      const nextFields = { ...fields, finance_template: code, confirmation_recipient: tpl?.confirmation_recipient || '', commitment_recipient: tpl?.commitment_recipient || '' };
      const first = items[0] || {};
      const payload = { finance_template: code, fields: { ...nextFields, marks: first.marks ?? nextFields.marks, goods_description: first.description || nextFields.goods_description || '', package_qty: first.package_qty ?? nextFields.package_qty ?? '', gross_weight: first.gross_weight ?? nextFields.gross_weight ?? '', net_weight: first.net_weight ?? nextFields.net_weight ?? '', volume: first.volume ?? nextFields.volume ?? '' }, items };
      const r = await api(`/api/businesses/${selectedId}`, { method: 'PUT', body: payload });
      setDetail(r.business); setFields(r.business.fields || {}); setItems(r.business.items?.length ? r.business.items : [{ ...EMPTY_ITEM }]); setTemplateCode(r.business.finance_template); setDirty(false);
      setPreviewCache({}); setPreviewEpoch((n) => n + 1);
      await loadBusinesses({ keepSelection: true });
      toast?.({ type: 'success', title: '财务抬头已切换', message: `已联动切换为「${tpl?.name || code}」，六份单证正在重新渲染。` });
    } catch (e) { setPageError(e.message); toast?.({ type: 'error', title: '切换抬头失败', message: e.message }); }
    finally { setSaving(false); }
  };

  const submitBusiness = async () => {
    if (!selectedId) return;
    if (!editable) return;
    setActionLoading('submit'); setPageError('');
    try {
      if (dirty) {
        const r = await api(`/api/businesses/${selectedId}`, { method: 'PUT', body: buildPayload() });
        setDetail(r.business); setFields(r.business.fields || {}); setItems(r.business.items?.length ? r.business.items : [{ ...EMPTY_ITEM }]); setDirty(false);
      }
      const r = await api(`/api/businesses/${selectedId}/submit`, { method: 'POST' });
      const wasReturned = isReturned;
      await refreshAfterChange(selectedId);
      toast?.({ type: 'success', title: wasReturned ? '已重新提交财务审核' : '已提交财务审核', message: wasReturned ? '财务端“待审核队列”已实时重新出现该业务；此次修改已保存为新版本。' : '财务端“待审核队列”已实时出现该业务；审核期间业务员不可修改单证。' });
    } catch (e) {
      setPageError(e.message);
      if (e.data?.error?.missing?.length) toast?.({ type: 'error', title: '提交前请补全必填项', message: `缺少：${e.data.error.missing.join('、')}` });
      else toast?.({ type: 'error', title: '提交失败', message: e.message });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally { setActionLoading(''); }
  };

  const withdrawBusiness = async () => {
    const ok = await confirm({ title: '撤回财务审核', message: '撤回后业务回到草稿状态，财务端队列会实时移除该业务；您可继续修改并重新提交。', okText: '确认撤回' });
    if (!ok) return;
    setActionLoading('withdraw');
    try {
      await api(`/api/businesses/${selectedId}/withdraw`, { method: 'POST' });
      await refreshAfterChange(selectedId);
      toast?.({ type: 'success', title: '已撤回审核', message: '业务已回到草稿状态，可继续编辑。' });
    } catch (e) { toast?.({ type: 'error', title: '撤回失败', message: e.message }); }
    finally { setActionLoading(''); }
  };

  const deleteBusiness = async () => {
    const ok = await confirm({ title: '删除草稿业务', message: `确认删除草稿「${business?.contract_no || ''}」？草稿及其单证版本将一并删除，此操作不可恢复并会写入审计日志。`, danger: true, okText: '删除草稿' });
    if (!ok) return;
    setActionLoading('delete');
    const removingId = selectedId;
    try {
      await api(`/api/businesses/${removingId}`, { method: 'DELETE' });
      const list = await loadBusinesses({ keepSelection: false });
      const next = list.find((b) => b.id !== removingId);
      if (next) { setSelectedId(next.id); setActiveDoc('invoice'); setPreviewCache({}); }
      else { setSelectedId(null); setDetail(null); }
      toast?.({ type: 'success', title: '草稿业务已删除', message: '已写入审计日志。' });
    } catch (e) { toast?.({ type: 'error', title: '删除失败', message: e.message }); }
    finally { setActionLoading(''); }
  };

  const createBusiness = async (e) => {
    e.preventDefault(); setNewError('');
    if (!newBiz.template_code) { setNewError('请先选择财务抬头与结汇模板（必填）'); return; }
    if (!newBiz.contract_no.trim()) { setNewError('请填写合同号'); return; }
    setCreating(true);
    try {
      const code = newBiz.template_code;
      const tpl = templates.find((t) => t.code === code);
      const profile = profiles.find((p) => p.entity === tpl?.collection_entity);
      const today = todayStr();
      const initialFields = {
        finance_template: code, contract_no: newBiz.contract_no.trim(), invoice_no: newBiz.contract_no.trim(), bl_no: newBiz.contract_no.trim(),
        invoice_date: today, contract_date: today, payment_date: today, issue_date: today, shipment_date: today, bill_issue_date: today,
        currency: 'USD', country_cn: '澳大利亚', country_en: 'Australia', destination_label: 'AUS',
        buyer_is_person: 0, confirm_check_yes: 1, marks: 'N/M', pol: '', pod: '', goods_description: '', package_qty: '', gross_weight: '', net_weight: '', volume: '',
        sales_name: user.name || '', sales_name_en: user.name || '', sales_phone: user.phone || '', sales_id_no: '',
        confirmation_recipient: tpl?.confirmation_recipient || '', commitment_recipient: tpl?.commitment_recipient || '',
        buyer_name: '', buyer_address: '', buyer_phone: '', buyer_contact: '', responsible_person: '', payer_name: '', vessel_voyage: '',
      };
      const r = await api('/api/businesses', { method: 'POST', body: { finance_template: code, fields: initialFields, items: [{ ...EMPTY_ITEM }] } });
      setShowNew(false); setNewBiz({ template_code: templates[0]?.code || '', contract_no: '' });
      setAllBusinesses((list) => [r.business, ...list]);
      setSelectedId(r.business.id); setActiveDoc('invoice'); setPreviewCache({});
      setDetail(r.business); setFields(r.business.fields || {}); setItems(r.business.items?.length ? r.business.items : [{ ...EMPTY_ITEM }]); setTemplateCode(code); setDirty(false);
      loadBusinesses({ keepSelection: true });
      toast?.({ type: 'success', title: '草稿业务已创建', message: '您的独立订单管理界面已生成，请补全客户、货物与到账信息。' });
    } catch (err) { setNewError(err.message); }
    finally { setCreating(false); }
  };

  const runOcr = async (file) => {
    if (!file || !selectedId) return;
    setOcrBusy(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api(`/api/businesses/${selectedId}/attachments/ocr`, { method: 'POST', formData: fd });
      const ocr = r.ocr || {};
      setFields((f) => ({
        ...f,
        received_amount: ocr.amount !== '' && Number.isFinite(Number(ocr.amount)) ? Number(ocr.amount) : f.received_amount,
        currency: ocr.currency || f.currency, payment_date: ocr.payment_date || f.payment_date, payer_name: ocr.payer_name || f.payer_name,
      }));
      setDirty(true);
      setDetail((d) => d ? { ...d, attachments: [...(d.attachments || []), r.attachment] } : d);
      toast?.({ type: 'success', title: '水单已上传并完成模拟 OCR 识别', message: `已识别到账金额 ${ocr.currency || ''} ${ocr.amount}、付款日期 ${ocr.payment_date}、付款人 ${ocr.payer_name}，请核对后保存草稿。` });
    } catch (e) { toast?.({ type: 'error', title: '水单识别失败', message: e.message }); }
    finally { setOcrBusy(false); if (ocrInputRef.current) ocrInputRef.current.value = ''; }
  };

  const deleteAttachment = async (att) => {
    const ok = await confirm({ title: '删除水单附件', message: `确认删除「${att.file_name}」？`, danger: true, okText: '删除' });
    if (!ok) return;
    try {
      await api(`/api/attachments/${att.id}`, { method: 'DELETE' });
      setDetail((d) => ({ ...d, attachments: d.attachments.filter((a) => a.id !== att.id) }));
      toast?.({ type: 'success', title: '附件已删除' });
    } catch (e) { toast?.({ type: 'error', title: '删除附件失败', message: e.message }); }
  };

  const selectBusiness = async (id) => {
    if (id === selectedId) { setMobileSidebar(false); return; }
    if (dirty) {
      const ok = await confirm({ title: '切换业务', message: '当前表单有未保存修改，切换业务将丢失这些修改，是否继续？', okText: '放弃修改并切换' });
      if (!ok) return;
    }
    setSelectedId(id); setActiveDoc('invoice'); setDirty(false); setMobileSidebar(false); setStep('basic'); setPageError('');
  };

  const openBusinessFromExternal = async (id) => {
    if (!id) return;
    if (!allBusinesses.some((b) => b.id === id)) { await loadBusinesses(); }
    await selectBusiness(id);
  };
  useEffect(() => { if (initialBusinessId) openBusinessFromExternal(initialBusinessId); }, [initialBusinessId]);

  // TopBar 数据
  const accessibleForSwitch = allBusinesses;
  const filteredBusinesses = useMemo(() => {
    let list = [...allBusinesses];
    if (filters.status !== 'all') list = list.filter((b) => b.status === filters.status);
    const q = filters.q.trim().toLowerCase();
    if (q) list = list.filter((b) => [b.contract_no, b.buyer_name, b.invoice_no, b.business_no, b.template_name].some((v) => String(v || '').toLowerCase().includes(q)));
    const t = (b) => new Date(b.submitted_at || b.updated_at || b.created_at || 0).getTime();
    if (filters.sort === 'date_desc') list.sort((a, b) => t(b) - t(a));
    else if (filters.sort === 'date_asc') list.sort((a, b) => t(a) - t(b));
    else if (filters.sort === 'amount_desc') list.sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0));
    else if (filters.sort === 'amount_asc') list.sort((a, b) => Number(a.amount || 0) - Number(b.amount || 0));
    return list;
  }, [allBusinesses, filters]);

  const customers = useMemo(() => {
    const map = new Map();
    for (const b of allBusinesses) {
      const key = `${b.buyer_name || ''}|${b.owner_id}`;
      if (!map.has(key)) map.set(key, { name: b.buyer_name || '未填写客户', count: 0, total: 0, payable: 0, phone: b.buyer_phone || '', templates: new Set(), statuses: {}, contracts: [], lastAt: b.updated_at });
      const c = map.get(key);
      c.count += 1; c.total += Number(b.amount || 0); c.payable += Number(b.received_amount || 0);
      c.templates.add(b.template_name); c.statuses[b.status] = (c.statuses[b.status] || 0) + 1;
      c.contracts.push(b.contract_no); if (new Date(b.updated_at) > new Date(c.lastAt)) c.lastAt = b.updated_at;
      if (!c.phone) c.phone = b.buyer_phone || '';
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [allBusinesses]);

  const previewDoc = (() => {
    const doc = detail?.documents?.find((d) => d.doc_type === activeDoc);
    const cacheKey = `${activeDoc}:${doc?.current_version}`;
    return previewCache[cacheKey] || null;
  })();
  const docSummary = detail?.documents?.find((d) => d.doc_type === activeDoc);
  const attachments = detail?.attachments || [];
  const canDownloadApproved = business?.status === 'approved';
  const validation = detail ? { blockers: detail.blockers, warnings: detail.warnings, issues: detail.issues || [] } : null;

  const topbarBusinesses = allBusinesses.map((b) => ({ ...b }));
  const navItems = [{ key: 'workspace', label: '我的订单管理', icon: <BriefcaseBusiness size={15} /> }];

  return (
    <div className="app-shell sales-shell">
      <TopBar
        user={user} navItems={navItems} activeNav="workspace" businesses={topbarBusinesses} currentBusinessId={selectedId}
        onSelectBusiness={(id) => openBusinessFromExternal(id)} onOpenBusiness={(id) => openBusinessFromExternal(id)} onBrandClick={() => setSidebarTab('list')}
        onOpenProfile={(kind) => setProfileModal(kind)} notifTick={lastEvent?.at} onLogout={onLogout}
      />
      {confirmNode}
      {versionModal && selectedId && <VersionCompareModal businessId={selectedId} initialDoc={activeDoc} onClose={() => setVersionModal(false)} toast={toast} />}
      {auditModal && selectedId && <BusinessAuditModal businessId={selectedId} onClose={() => setAuditModal(false)} />}
      {profileModal && <SalesProfileModal user={user} initialTab={profileModal} onClose={() => setProfileModal(null)} onUserUpdated={refreshMe} toast={toast} />}

      <div className="sales-layout">
        {/* 左侧：我的业务列表 + 客户台账 */}
        <aside className={cls('sales-sidebar', mobileSidebar && 'mobile-open')}>
          <div className="sidebar-head">
            <h3><BriefcaseBusiness size={17} />我的业务</h3>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => { setShowNew(true); setNewError(''); setMobileSidebar(false); }}><Plus size={15} />新建业务</button>
          </div>
          <div className="sidebar-tabs">
            <button type="button" className={sidebarTab === 'list' ? 'active' : ''} onClick={() => setSidebarTab('list')}><ClipboardList size={15} />我的业务列表</button>
            <button type="button" className={sidebarTab === 'customers' ? 'active' : ''} onClick={() => setSidebarTab('customers')}><Users size={15} />我的客户台账</button>
          </div>
          {sidebarTab === 'list' ? (
            <>
              <div className="sidebar-filters">
                <div className="search-mini"><Search size={14} /><input value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} placeholder="搜索合同号 / 客户 / 发票号" /></div>
                <div className="filter-row">
                  <select value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))} aria-label="状态筛选">
                    <option value="all">全部状态</option><option value="draft">草稿</option><option value="returned">财务已打回</option><option value="pending_review">待财务审核</option><option value="approved">审核通过</option><option value="voided">已作废</option>
                  </select>
                  <select value={filters.sort} onChange={(e) => setFilters((f) => ({ ...f, sort: e.target.value }))} aria-label="排序">
                    <option value="date_desc">日期新→旧</option><option value="date_asc">日期旧→新</option><option value="amount_desc">金额高→低</option><option value="amount_asc">金额低→高</option>
                  </select>
                </div>
                <div className="filter-status-row">
                  {[['all', '全部'], ['draft', '草稿'], ['returned', '打回'], ['pending_review', '待审'], ['approved', '通过'], ['voided', '作废']].map(([k, l]) => (
                    <button key={k} type="button" className={cls('chip-filter', filters.status === k && 'active')} onClick={() => setFilters((f) => ({ ...f, status: k }))}>{l}
                      {k !== 'all' && <em>{allBusinesses.filter((b) => b.status === k).length}</em>}
                    </button>
                  ))}
                </div>
              </div>
              <div className="biz-list">
                {listLoading && allBusinesses.length === 0 && <div className="sidebar-loading"><Spinner />加载业务…</div>}
                {!listLoading && filteredBusinesses.length === 0 && (
                  <EmptyState compact title={allBusinesses.length ? '没有匹配的业务' : '还没有业务'} description={allBusinesses.length ? '调整筛选或搜索条件' : '点击“新建业务”开始录入第一笔结汇业务'} icon={<FolderArchive size={22} />} />
                )}
                {filteredBusinesses.map((b) => (
                  <button type="button" key={b.id} className={cls('biz-card', selectedId === b.id && 'active')} onClick={() => selectBusiness(b.id)}>
                    <div className="biz-card-top">
                      <strong>{b.contract_no || b.business_no}</strong>
                      <StatusBadge status={b.status} />
                    </div>
                    <div className="biz-card-buyer">{b.buyer_name || '未填写买方'}</div>
                    <div className="biz-card-bottom">
                      <span className="biz-amount">{fmtMoney(b.amount, b.currency)}</span>
                      <TemplatePill template={{ template_name: b.template_name, template_color: b.template_color }} small />
                    </div>
                    <div className="biz-card-foot">
                      <span>{b.submitted_at ? `提交 ${fmtDate(b.submitted_at)}` : `更新 ${fmtDate(b.updated_at)}`}</span>
                      <span className="biz-issue-counts">
                        {b.blockers > 0 && <em className="cnt blocker"><AlertTriangle size={11} />{b.blockers}</em>}
                        {b.warnings > 0 && <em className="cnt warning"><Info size={11} />{b.warnings}</em>}
                        <em className="cnt version"><Layers size={11} />{b.versions || 1}</em>
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="customer-ledger">
              <div className="ledger-head"><strong>我的客户台账</strong><small>由您名下业务自动汇总，仅您本人可见</small></div>
              {customers.length === 0 && <EmptyState compact title="暂无客户" description="新建业务并填写买方后自动出现在台账" icon={<Users size={22} />} />}
              {customers.map((c) => (
                <div key={c.name} className="customer-card">
                  <div className="customer-top"><strong>{c.name}</strong><span>{c.count} 笔业务</span></div>
                  <div className="customer-meta"><span><UserRound size={12} />{c.phone || '未填写电话'}</span><span>最近 {fmtDate(c.lastAt)}</span></div>
                  <div className="customer-stats"><div><small>业务金额</small><strong>{fmtMoney(c.total, 'USD')}</strong></div><div><small>到账金额</small><strong>{fmtMoney(c.payable, 'USD')}</strong></div></div>
                  <div className="customer-templates">{Array.from(c.templates).map((t) => <span key={t} className="mini-tag">{t}</span>)}</div>
                  <div className="customer-contracts">{c.contracts.slice(0, 4).map((x) => <code key={x}>{x}</code>)}</div>
                </div>
              ))}
            </div>
          )}
          <div className="sidebar-foot"><ShieldLine /><span>数据隔离已启用：仅显示 <code>owner_id</code> 属于您的业务与客户台账</span></div>
        </aside>
        {mobileSidebar && <div className="sidebar-scrim" onClick={() => setMobileSidebar(false)} />}

        {/* 中间：业务录入 / 编辑 */}
        <main className={cls('sales-form-pane', step === 'preview' && 'mobile-hidden')}>
          <div className="mobile-pane-tabs">
            <button type="button" className="mobile-menu-btn" onClick={() => setMobileSidebar(true)}><ListFilter size={15} />业务列表</button>
            <div className="seg-switch">
              <button type="button" className={step === 'basic' ? 'active' : ''} onClick={() => setStep('basic')}><PencilRuler size={14} />录入表单</button>
              <button type="button" className={step === 'preview' ? 'active' : ''} onClick={() => setStep('preview')}><Eye size={14} />单证预览</button>
            </div>
          </div>
          {pageError && <ErrorBanner error={pageError} onRetry={() => selectedId && loadDetail(selectedId)} className="pane-banner" />}
          {!selectedId && !listLoading && (
            <EmptyState icon={<FilePlus2 size={28} />} title="开始您的第一笔结汇业务" description="选择财务抬头模板并填写合同号，系统将自动生成六份单证并在右侧实时预览。" action={<button type="button" className="btn btn-primary" onClick={() => setShowNew(true)}><Plus size={16} />新建业务</button>} />
          )}
          {selectedId && !detail && detailLoading && <div className="pane-loading"><Spinner size={24} /><span>正在加载业务详情…</span></div>}
          {selectedId && detail && (
            <>
              <div className="form-head">
                <div>
                  <div className="form-head-title">
                    <h2>{business.contract_no || '未填写合同号'}</h2>
                    <StatusBadge status={business.status} />
                    {business.is_reserved && <span className="reserved-flag">预留模板</span>}
                  </div>
                  <p>{business.owner_name} · {business.business_no} · 最近更新 {fmtDateTime(business.updated_at)}</p>
                </div>
                <div className="form-head-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setVersionModal(true)}><History size={15} />版本记录</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAuditModal(true)}><ScrollText size={15} />审计日志</button>
                </div>
              </div>

              {business.status === 'pending_review' && <InfoBanner tone="info" className="pane-banner">该业务已提交财务审核，表单已锁定；如确需修改请先点击“撤回审核”（仅待审核状态可撤回）。财务修改会生成新版本并实时通知您。</InfoBanner>}
              {business.status === 'returned' && (
                <div className="return-banner">
                  <div className="return-banner-head"><CircleAlert size={17} /><strong>财务已打回，请修改后重新提交</strong>{business.return_count > 1 && <span>第 {business.return_count} 次打回</span>}</div>
                  <p className="return-banner-reason">{business.return_reason || '财务未填写具体原因，请查看单证与审计日志。'}</p>
                  {(business.return_docs || []).length > 0 && (
                    <div className="return-banner-docs"><span>财务标记需重点检查的单证：</span>{business.return_docs.map((d) => <em key={d}>{DOC_META[d]?.label || d}</em>)}</div>
                  )}
                  <small>{business.returned_at ? `${fmtDateTime(business.returned_at)} · ${business.returned_by_name || '财务'}` : ''} · 可修改业务资料、货物明细并重新上传水单；如需更换财务抬头模板请联系财务。修改完成后点击下方“重新提交财务审核”。</small>
                </div>
              )}
              {business.status === 'approved' && <InfoBanner tone="success" className="pane-banner">财务已审核通过并导出，以下为已审核版本；您可下载整套 ZIP 或单份 PDF，不可再修改单证。</InfoBanner>}
              {business.status === 'voided' && <InfoBanner tone="error" className="pane-banner">该业务已被财务标记作废：{business.void_reason || '—'}（原始记录与审计日志保留，不可再修改或导出）。</InfoBanner>}
              {dirty && editable && <div className="dirty-banner"><span><CircleAlert size={15} />表单有未保存修改，右侧预览仍为上次保存的版本。</span><button type="button" className="btn btn-primary btn-xs" onClick={() => saveDraft()} disabled={saving}>{saving ? <Spinner size={13} /> : <Save size={13} />}立即保存并刷新</button></div>}

              {/* 顶部：财务抬头与结汇模板（必填下拉框，带颜色标识与默认值） */}
              <div className="template-lead" style={{ '--tpl': currentTemplate?.color || '#B07A3D' }}>
                <div className="template-lead-head">
                  <div className="template-lead-title"><span className="tpl-dot big" style={{ background: currentTemplate?.color || '#B07A3D' }} /><div><strong>财务抬头与结汇模板</strong><em>必填 · 位于最上方 · 选择后自动联动全部单证</em></div></div>
                  {business.is_reserved && <span className="reserved-flag">预留模板 · 继承造谊公司版式</span>}
                </div>
                <div className="template-select-row">
                  <div className="template-select-wrap" style={{ '--tpl': currentTemplate?.color || '#B07A3D' }}>
                    <span className="tpl-select-swatch" />
                    <select value={templateCode} onChange={(e) => handleTemplateChange(e.target.value)} disabled={!editable || saving || isReturned} aria-label="财务抬头与结汇模板" title={isReturned ? '财务打回的业务请在原模板下修改；如需更换模板请联系财务' : ''}>
                      {templates.map((t) => <option key={t.code} value={t.code}>{t.name}{t.is_reserved ? '（预留模板）' : ''}</option>)}
                    </select>
                    <ChevronDown size={16} />
                  </div>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setActiveDoc('invoice'); setStep('preview'); }}><Eye size={15} />立即查看联动后的单证</button>
                </div>
                <div className="template-meta-grid">
                  <div><small>卖方抬头</small><strong>{currentTemplate?.seller_name_cn || '—'}</strong><span>{currentTemplate?.seller_name_en || ''}</span></div>
                  <div><small>收款账户</small><strong>{currentTemplate?.contract_account || '—'}</strong><span>{currentTemplate?.wording === 'personal' ? '个人措辞 / 付款人签字' : '公司措辞 / 负责人签字'}</span></div>
                  <div><small>开户行 / SWIFT</small><strong>{currentTemplate?.bank_name || '—'}</strong><span>{currentTemplate?.swift_code} {currentTemplate?.cnaps ? `· CNAPS ${currentTemplate.cnaps}` : ''}</span></div>
                  <div><small>承诺书 / 确认书收文对象</small><strong>{currentTemplate?.commitment_recipient || '—'}</strong><span>{currentTemplate?.confirmation_recipient || '—'}</span></div>
                </div>
                {currentTemplate?.is_reserved && <div className="template-reserved-note"><Info size={14} />{currentTemplate.reserved_note || '预留模板：继承造谊公司版式，自动切换个人措辞与落款，待上传新样例后可替换。'}</div>}
              </div>

              {/* 可折叠：单据与客户信息 */}
              <Section title="单据与客户信息" icon={<FileText size={16} />} subtitle="合同号、发票号、日期、买卖双方与业务员信息" defaultOpen>
                <fieldset className="plain-fieldset" disabled={!editable}>
                  <div className="form-grid-3">
                    <Field label="合同号" required><input value={fields.contract_no || ''} onChange={(e) => setField('contract_no', e.target.value)} /></Field>
                    <Field label="发票号"><input value={fields.invoice_no || ''} onChange={(e) => setField('invoice_no', e.target.value)} /></Field>
                    <Field label="提单号"><input value={fields.bl_no || ''} onChange={(e) => setField('bl_no', e.target.value)} /></Field>
                    <Field label="合同日期" required><input type="date" value={fields.contract_date || ''} onChange={(e) => setField('contract_date', e.target.value)} /></Field>
                    <Field label="发票日期" required><input type="date" value={fields.invoice_date || ''} onChange={(e) => setField('invoice_date', e.target.value)} /></Field>
                    <Field label="开船日期" required><input type="date" value={fields.shipment_date || ''} onChange={(e) => setField('shipment_date', e.target.value)} /></Field>
                    <Field label="提单签发日期" required><input type="date" value={fields.bill_issue_date || ''} onChange={(e) => setField('bill_issue_date', e.target.value)} /></Field>
                    <Field label="承诺书/确认书出具日期" required><input type="date" value={fields.issue_date || ''} onChange={(e) => setField('issue_date', e.target.value)} /></Field>
                    <Field label="付款日期" required><input type="date" value={fields.payment_date || ''} onChange={(e) => setField('payment_date', e.target.value)} /></Field>
                    <Field label="装运港" required><input value={fields.pol || ''} onChange={(e) => setField('pol', e.target.value)} placeholder="YANTIAN,CHINA" /></Field>
                    <Field label="目的港" required><input value={fields.pod || ''} onChange={(e) => setField('pod', e.target.value)} placeholder="NEW YORK,USA" /></Field>
                    <Field label="船名航次" required><input value={fields.vessel_voyage || ''} onChange={(e) => setField('vessel_voyage', e.target.value)} placeholder="HYUNDAI SHANGHAI 0157S" /></Field>
                  </div>
                  <div className="form-subhead">买方 / 付款人信息</div>
                  <div className="form-grid-3">
                    <Field label="买方名称" required><input value={fields.buyer_name || ''} onChange={(e) => setField('buyer_name', e.target.value)} /></Field>
                    <Field label="买方联系人"><input value={fields.buyer_contact || ''} onChange={(e) => setField('buyer_contact', e.target.value)} /></Field>
                    <Field label="买方电话"><input value={fields.buyer_phone || ''} onChange={(e) => setField('buyer_phone', e.target.value)} /></Field>
                    <Field label="买方地址" span={2}><input value={fields.buyer_address || ''} onChange={(e) => setField('buyer_address', e.target.value)} /></Field>
                    <Field label="买方国家/地区"><select value={fields.country_cn || ''} onChange={(e) => changeCountry(e.target.value)}>{Array.from(new Set([...COUNTRY_OPTIONS.map((c) => c.cn), fields.country_cn].filter(Boolean))).map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
                    <Field label="负责人/签字人（承诺书）" required><input value={fields.responsible_person || ''} onChange={(e) => setField('responsible_person', e.target.value)} /></Field>
                    <Field label="实际付款人"><input value={fields.payer_name || ''} onChange={(e) => setField('payer_name', e.target.value)} /></Field>
                    <label className="check-field"><input type="checkbox" checked={Number(fields.buyer_is_person || 0) === 1} onChange={(e) => setField('buyer_is_person', e.target.checked ? 1 : 0)} /><span>买方为个人（使用个人付款人措辞）</span></label>
                    <Field label="确认书提及的合同相对方" hint="默认等于买方；若确认书提及第三方（如 NOVELTY HOMES），填写后系统会黄色提示但不阻断"><input value={fields.confirmation_counterparty || ''} onChange={(e) => setField('confirmation_counterparty', e.target.value)} placeholder="留空 = 使用买方名称" /></Field>
                    <Field label="承诺书收文对象"><input value={fields.commitment_recipient || ''} onChange={(e) => setField('commitment_recipient', e.target.value)} /></Field>
                    <Field label="款项性质确认书收文对象"><input value={fields.confirmation_recipient || ''} onChange={(e) => setField('confirmation_recipient', e.target.value)} /></Field>
                    <label className="check-field"><input type="checkbox" checked={Number(fields.confirm_check_yes ?? 1) === 1} onChange={(e) => setField('confirm_check_yes', e.target.checked ? 1 : 0)} /><span>款项性质确认书勾选“该笔资金与本公司经营情况一致”</span></label>
                    <Field label="不一致说明（勾选否时填写）" span={2}><input value={fields.confirmation_note || ''} onChange={(e) => setField('confirmation_note', e.target.value)} /></Field>
                  </div>
                  <div className="form-subhead">业务员（承诺书/确认书签字真实性条款）</div>
                  <div className="form-grid-3">
                    <Field label="业务员姓名" required><input value={fields.sales_name || ''} onChange={(e) => setField('sales_name', e.target.value)} /></Field>
                    <Field label="业务员英文名（发票 ATTN）"><input value={fields.sales_name_en || ''} onChange={(e) => setField('sales_name_en', e.target.value)} /></Field>
                    <Field label="业务员电话"><input value={fields.sales_phone || ''} onChange={(e) => setField('sales_phone', e.target.value)} /></Field>
                    <Field label="业务员身份证号" required hint="承诺书与款项性质确认书均会载明，提交前必填"><input value={fields.sales_id_no || ''} onChange={(e) => setField('sales_id_no', e.target.value)} placeholder="18 位身份证号" /></Field>
                  </div>
                </fieldset>
              </Section>

              {/* 实际到账/收付款 */}
              <Section title="实际到账 / 收付款" icon={<WalletCards size={16} />} subtitle="到账金额、付款日期、付款人，可上传水单并 OCR 识别">
                <fieldset className="plain-fieldset" disabled={!editable}>
                  <div className="form-grid-3">
                    <Field label="到账金额" required><input inputMode="decimal" value={fields.received_amount ?? ''} onChange={(e) => setField('received_amount', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
                    <Field label="币种"><select value={fields.currency || 'USD'} onChange={(e) => setField('currency', e.target.value)}>{['USD', 'EUR', 'CNY', 'AUD', 'GBP', 'HKD'].map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
                    <Field label="付款日期" required><input type="date" value={fields.payment_date || ''} onChange={(e) => setField('payment_date', e.target.value)} /></Field>
                    <Field label="付款人" span={2}><input value={fields.payer_name || ''} onChange={(e) => setField('payer_name', e.target.value)} /></Field>
                  </div>
                </fieldset>
                <div className="slip-row">
                  <input ref={ocrInputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => runOcr(e.target.files?.[0])} />
                  <button type="button" className="btn btn-outline" onClick={() => ocrInputRef.current?.click()} disabled={ocrBusy || !editable}><ScanLine size={16} />{ocrBusy ? '水单识别中…' : '上传水单并识别'}</button>
                  <span className="slip-hint">支持 PNG/JPG/WEBP，系统模拟 OCR 提取到账金额、日期与付款人，并存入 attachments 表；识别后可手工校正。</span>
                </div>
                {attachments.length > 0 && (
                  <div className="attachments-grid">
                    {attachments.map((a) => (
                      <div key={a.id} className="attachment-card">
                        <a href={a.url} target="_blank" rel="noreferrer" className="attachment-thumb"><img src={a.url} alt={a.file_name} /></a>
                        <div className="attachment-info"><strong title={a.file_name}><Paperclip size={13} />{a.file_name}</strong><small>{a.kind === 'payment_slip' ? '银行水单' : '附件'} · {(Number(a.size_bytes || 0) / 1024).toFixed(0)} KB · {a.uploaded_by_name || ''}</small>{a.meta?.ocr && <span className="ocr-tag">OCR {a.meta.ocr.currency || ''} {a.meta.ocr.amount || ''}{a.meta.ocr.simulated ? ' · 模拟识别' : ''}</span>}</div>
                        {editable && <button type="button" className="icon-btn ghost danger" onClick={() => deleteAttachment(a)} title="删除附件"><Trash2 size={15} /></button>}
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              {/* 货物明细 */}
              <Section title="货物明细（箱单）" icon={<Package size={16} />} subtitle="可增删行；第一行主数据同时驱动六份单证中的货物描述、件重尺" defaultOpen>
                <div className="table-wrap items-table-wrap">
                  <table className="data-table items-table">
                    <thead><tr><th style={{ minWidth: 86 }}>唛头</th><th style={{ minWidth: 160 }}>品名 / 描述</th><th style={{ minWidth: 100 }}>包装数量</th><th style={{ minWidth: 96 }}>毛重 G.W</th><th style={{ minWidth: 96 }}>净重 N.W</th><th style={{ minWidth: 86 }}>体积</th><th style={{ minWidth: 75 }}>数量</th><th style={{ minWidth: 72 }}>单位</th><th style={{ width: 44 }} /></tr></thead>
                    <tbody>
                      {items.map((it, idx) => (
                        <tr key={idx}>
                          <td><input className="cell-input" disabled={!editable} value={it.marks || ''} onChange={(e) => updateItem(idx, 'marks', e.target.value)} /></td>
                          <td><input className="cell-input" disabled={!editable} value={it.description || ''} onChange={(e) => updateItem(idx, 'description', e.target.value)} placeholder="如 Burger box" /></td>
                          <td><input className="cell-input" disabled={!editable} value={it.package_qty || ''} onChange={(e) => updateItem(idx, 'package_qty', e.target.value)} placeholder="62 CTNS" /></td>
                          <td><input className="cell-input" disabled={!editable} value={it.gross_weight || ''} onChange={(e) => updateItem(idx, 'gross_weight', e.target.value)} placeholder="2244 KGS" /></td>
                          <td><input className="cell-input" disabled={!editable} value={it.net_weight || ''} onChange={(e) => updateItem(idx, 'net_weight', e.target.value)} placeholder="可选" /></td>
                          <td><input className="cell-input" disabled={!editable} value={it.volume || ''} onChange={(e) => updateItem(idx, 'volume', e.target.value)} placeholder="22 CBM" /></td>
                          <td><input className="cell-input" disabled={!editable} inputMode="decimal" value={it.quantity ?? ''} onChange={(e) => updateItem(idx, 'quantity', e.target.value)} /></td>
                          <td><input className="cell-input" disabled={!editable} value={it.unit || ''} onChange={(e) => updateItem(idx, 'unit', e.target.value)} placeholder="CTNS" /></td>
                          <td><button type="button" className="icon-btn ghost danger" disabled={!editable || items.length <= 1} onClick={() => removeItem(idx)} title="删除该行"><Trash size={15} /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {editable && <button type="button" className="btn btn-outline btn-sm add-row-btn" onClick={addItem}><PackagePlus size={15} />添加货物行</button>}
              </Section>

              {/* 发票 */}
              <Section title="发票（INVOICE）" icon={<FileText size={16} />} subtitle="发票号、日期、运费与业务金额；账户名/账号由财务审核台校对修正" defaultOpen={false}>
                <fieldset className="plain-fieldset" disabled={!editable}>
                  <div className="form-grid-3">
                    <Field label="发票号"><input value={fields.invoice_no || ''} onChange={(e) => setField('invoice_no', e.target.value)} /></Field>
                    <Field label="发票日期"><input type="date" value={fields.invoice_date || ''} onChange={(e) => setField('invoice_date', e.target.value)} /></Field>
                    <Field label="运费 Freight Fee"><input inputMode="decimal" value={fields.freight_amount ?? ''} onChange={(e) => setField('freight_amount', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
                    <Field label="业务/发票金额" required hint="发票金额与到账金额不一致时财务审核台会红色阻断"><input inputMode="decimal" value={fields.business_amount ?? ''} onChange={(e) => setField('business_amount', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
                  </div>
                </fieldset>
                <div className="invoice-bank-preview">
                  <div><small>发票账号（跟随模板）</small><strong>{currentTemplate?.invoice_account || '—'}</strong></div>
                  <div><small>合同账号（跟随模板）</small><strong>{currentTemplate?.contract_account || '—'}</strong></div>
                  <div><small>开户行</small><strong>{currentProfile?.bank_name || currentTemplate?.bank_name || '—'}</strong></div>
                  <div><small>发票账户名</small><strong>{currentTemplate?.seller_name_en || '—'}</strong></div>
                </div>
                <p className="subtle-note"><Info size={13} />如果发票 Account Name 与抬头归属不一致（例如历史单据），财务审核台会红色/黄色标记并可直接修改账户名与账号。</p>
              </Section>

              {/* 公司资料与 LOGO */}
              <Section title="公司资料与 LOGO" icon={<Building2 size={16} />} subtitle={currentProfile ? `${currentProfile.name} · 共享抬头资料` : '选择模板后加载公司资料'} defaultOpen={false}>
                {currentProfile ? (
                  <>
                    {!editable && <InfoBanner tone="info" className="small">当前业务不是草稿，公司资料在此只读；请切换到草稿业务或由管理员在“模板与抬头”中维护。</InfoBanner>}
                    <CompanyProfileEditor
                      profile={currentProfile} readOnly={!editable} toast={toast}
                      onUpdated={async (p) => {
                        setProfiles((list) => list.map((x) => (x.entity === p.entity ? p : x)));
                        // 草稿业务：公司资料更新后自动保存草稿，使六份单证按最新抬头重渲染
                        if (editable) { setTimeout(() => { saveDraft(templateCode, { silent: true }).then(() => toast?.({ type: 'success', title: '单证已按最新公司资料刷新' })).catch(() => {}); }, 30); }
                      }}
                    />
                  </>
                ) : <Spinner />}
              </Section>

              <div className="form-bottom-actions">
                {editable && (
                  <>
                    {business.status === 'draft' && <button type="button" className="btn btn-outline" onClick={deleteBusiness} disabled={actionLoading === 'delete'}><Trash2 size={15} />删除草稿</button>}
                    <div className="flex-spacer" />
                    <button type="button" className="btn btn-soft" onClick={() => saveDraft()} disabled={saving || !dirty}>{saving ? <Spinner size={15} /> : <Save size={15} />}{saving ? '保存中…' : (isReturned ? '保存修改' : '保存草稿')}</button>
                    <button type="button" className="btn btn-primary" onClick={submitBusiness} disabled={actionLoading === 'submit' || saving}>{actionLoading === 'submit' ? <Spinner size={15} /> : (isReturned ? <Undo2 size={15} /> : <Send size={15} />)}{isReturned ? '重新提交财务审核' : '提交财务审核'}</button>
                  </>
                )}
                {business.status === 'pending_review' && (
                  <>
                    <div className="flex-spacer" />
                    <button type="button" className="btn btn-outline" onClick={withdrawBusiness} disabled={actionLoading === 'withdraw'}>{actionLoading === 'withdraw' ? <Spinner size={15} /> : <Undo2 size={15} />}撤回审核</button>
                    <button type="button" className="btn btn-primary" onClick={() => { setStep('preview'); setActiveDoc('invoice'); }}><Eye size={15} />查看单证预览</button>
                  </>
                )}
                {business.status === 'approved' && (
                  <>
                    <div className="flex-spacer" />
                    {docSummary && <button type="button" className="btn btn-outline" onClick={() => downloadFile(`/api/documents/${docSummary.id}/export.pdf`, { fallbackName: 'document.pdf' }).catch((e) => toast?.({ type: 'error', title: '下载失败', message: e.message }))}><FileDown size={15} />当前单证 PDF</button>}
                    <button type="button" className="btn btn-primary" onClick={() => downloadFile(`/api/businesses/${business.id}/export.zip`, { fallbackName: '结汇单证.zip' }).then((r) => toast?.({ type: 'success', title: '已开始下载', message: r.name })).catch((e) => toast?.({ type: 'error', title: '下载失败', message: e.message }))}><FolderArchive size={15} />下载整套结汇单证 ZIP</button>
                  </>
                )}
              </div>
            </>
          )}
        </main>

        {/* 右侧：单证预览 */}
        <section className={cls('sales-preview-pane', step !== 'preview' && 'mobile-hidden')}>
          <div className="preview-head">
            <div>
              <h3><Eye size={17} />六份单证预览</h3>
              <p>按所选财务抬头模板与业务数据实时渲染 · 业务员预览模式（提交后不可修改，财务审核后可下载）</p>
            </div>
            {detail && <div className="preview-head-actions"><span className="version-chip">共 6 份 · 当前共 {business.versions || 6} 个版本</span></div>}
          </div>
          {business && validation && (
            <div className="preview-validation-strip">
              {validation.blockers === 0 && validation.warnings === 0 && <span className="val-ok"><CheckCircle2 size={14} />当前单证一致性校验通过</span>}
              {validation.blockers > 0 && <span className="val-blocker"><AlertTriangle size={14} />{validation.blockers} 项红色阻断项（财务审核台处理）</span>}
              {validation.warnings > 0 && <span className="val-warning"><Info size={14} />{validation.warnings} 项黄色提示项</span>}
              <button type="button" className="text-btn" onClick={() => { setStep('preview'); setVersionModal(true); }}><History size={13} />版本记录</button>
              <button type="button" className="text-btn" onClick={() => { setStep('preview'); setAuditModal(true); }}><ScrollText size={13} />审计日志</button>
            </div>
          )}
          {!detail && <div className="preview-empty"><EmptyState icon={<FileText size={28} />} title="选择或新建业务后预览单证" description="左侧选择业务，中间录入数据，右侧将实时显示六份结汇单证。" /></div>}
          {detail && (
            <>
              <div className="doc-tabs" role="tablist">
                {DOC_ORDER.map((dt) => {
                  const meta = DOC_META[dt]; const Icon = DOC_ICONS[dt];
                  const sum = (detail.documents || []).find((d) => d.doc_type === dt);
                  return (
                    <button key={dt} type="button" role="tab" aria-selected={activeDoc === dt} className={cls('doc-tab', activeDoc === dt && 'active')} onClick={() => { setActiveDoc(dt); setStep('preview'); }}>
                      <span className="doc-tab-ico"><Icon size={18} /></span>
                      <span className="doc-tab-txt"><strong>{meta.label}</strong><small>v{sum?.current_version || 1} · {sum?.page_count ? `${sum.page_count} 页` : '待渲染'}</small></span>
                    </button>
                  );
                })}
              </div>
              {canDownloadApproved && (
                <div className="download-strip">
                  <span><CheckCircle2 size={15} />财务已审核通过，可下载：</span>
                  {docSummary && <button type="button" className="btn btn-ghost btn-xs" onClick={() => downloadFile(`/api/documents/${docSummary.id}/export.pdf`, { fallbackName: 'document.pdf' }).then((r) => toast?.({ type: 'success', title: '已开始下载', message: r.name })).catch((e) => toast?.({ type: 'error', title: '下载失败', message: e.message }))}><FileDown size={13} />当前 PDF</button>}
                  <button type="button" className="btn btn-soft btn-xs" onClick={() => downloadFile(`/api/businesses/${business.id}/export.zip`, { fallbackName: '结汇单证.zip' }).then((r) => toast?.({ type: 'success', title: '已开始下载', message: r.name })).catch((e) => toast?.({ type: 'error', title: '下载失败', message: e.message }))}><FolderArchive size={13} />整套 ZIP</button>
                </div>
              )}
              <div className="viewer-wrap">
                <DocViewer
                  doc={previewDoc} loading={previewLoading} error={previewError}
                  onRetry={() => { setPreviewCache({}); setPreviewEpoch((n) => n + 1); }}
                  canEdit={false}
                  emptyText="正在准备预览…"
                />
              </div>
              {business.status === 'approved' && detail.latest_export && (
                <div className="export-info-strip"><FolderArchive size={14} /><span>最新导出：{detail.latest_export.file_name} · {fmtDateTime(detail.latest_export.exported_at)}</span></div>
              )}
            </>
          )}
        </section>
      </div>

      {/* 新建业务弹窗 */}
      <Modal open={showNew} onClose={() => { setShowNew(false); setNewError(''); }} title="新建结汇业务草稿" subtitle="先选择财务抬头与结汇模板（必填），创建后进入您的独立订单管理界面录入并实时预览六份单证" size="md">
        <form onSubmit={createBusiness} className="new-biz-form">
          {newError && <ErrorBanner error={newError} />}
          <Field label="财务抬头与结汇模板" required hint="模板决定卖方抬头、收款账户、承诺书措辞与收文对象；创建后草稿阶段仍可切换">
            <div className="tpl-option-grid">
              {templates.map((t) => (
                <button type="button" key={t.code} className={cls('tpl-option', newBiz.template_code === t.code && 'active')} style={{ '--tpl': t.color }} onClick={() => setNewBiz((n) => ({ ...n, template_code: t.code }))}>
                  <span className="tpl-option-swatch" style={{ background: t.color }} />
                  <span><strong>{t.name}</strong><small>{t.seller_name_cn} · {t.wording === 'personal' ? '个人措辞' : '公司措辞'}</small></span>
                  {newBiz.template_code === t.code && <Check size={16} />}
                  {t.is_reserved && <em>预留</em>}
                </button>
              ))}
            </div>
          </Field>
          <Field label="合同号（可稍后在表单中修改）" required><input autoFocus value={newBiz.contract_no} onChange={(e) => setNewBiz((n) => ({ ...n, contract_no: e.target.value }))} placeholder="例如 WKJEAN261204102" /></Field>
          <div className="modal-inline-actions">
            <button type="button" className="btn btn-ghost" onClick={() => { setShowNew(false); setNewError(''); }}>取消</button>
            <button type="submit" className="btn btn-primary" disabled={creating}>{creating ? <Spinner size={15} /> : <FilePlus2 size={15} />}创建草稿并开始录入</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function ShieldLine() { return <span className="shield-line"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg></span>; }
