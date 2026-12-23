import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Users, UserCog, Layers, ScrollText, Database, ShieldCheck, Search, Ban, CheckCircle2, KeyRound, RefreshCw,
  Upload, Eye, RotateCcw, Settings, History, FileText, FileSignature, BadgeCheck, ClipboardCheck, Ship, Package,
  UploadCloud, Save, X, Download, AlertTriangle, Info, Clock3, LockKeyhole, Copy, Building2, ChevronRight,
  UserCheck, UserX, CircleAlert, FolderArchive, HardDriveDownload, FileUp, GitBranch, PencilRuler, Image as ImageIcon,
} from 'lucide-react';
import { api, downloadFile, downloadJson, jsonToBlobDownload, fmtDateTime, fmtDate, ROLE_LABEL, DOC_META } from './api.js';
import { cls, Spinner, Field, StatusBadge, TemplatePill, ErrorBanner, InfoBanner, EmptyState, Modal, useConfirm, CopyButton, Section } from './ui.jsx';
import TopBar from './TopBar.jsx';
import DocViewer from './DocViewer.jsx';
import CompanyProfileEditor from './CompanyProfileEditor.jsx';
import { AuditLogView } from './AuditViews.jsx';

const DOC_ICONS = { invoice: FileText, contract: FileSignature, commitment: BadgeCheck, confirmation: ClipboardCheck, bill_of_lading: Ship, packing_list: Package };
const FORMAT_LABEL = { xlsx: 'XLSX', docx: 'DOCX', pdf: 'PDF', html: 'HTML' };
const CELL_STATUS = {
  uploaded: { label: '已上传', tone: 'teal' }, custom: { label: '自定义版本', tone: 'violet' }, reserved: { label: '预留', tone: 'rose' },
  reserved_inherited: { label: '预留 · 继承', tone: 'rose' }, missing: { label: '未绑定', tone: 'red' },
};

export default function AdminApp({ user, lastEvent, onLogout, refreshMe, toast }) {
  const [nav, setNav] = useState('sales');
  const [sales, setSales] = useState([]);
  const [finance, setFinance] = useState(null);
  const [businesses, setBusinesses] = useState([]);
  const [matrix, setMatrix] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [salesSearch, setSalesSearch] = useState('');
  const [busyId, setBusyId] = useState('');
  const [tempPw, setTempPw] = useState(null);
  const [editTemplate, setEditTemplate] = useState(null);
  const [cellModal, setCellModal] = useState(null); // {code, docType}
  const [previewModal, setPreviewModal] = useState(null);
  const [previewBusy, setPreviewBusy] = useState('');
  const [companyTab, setCompanyTab] = useState('zaoyi');
  const { confirm, confirmNode } = useConfirm();

  const loadAll = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const [s, f, b, m] = await Promise.all([
        api('/api/admin/sales'), api('/api/admin/finance'), api('/api/admin/businesses'), api('/api/admin/templates'),
      ]);
      setSales(s.sales || []); setFinance(f.finance); setBusinesses(b.businesses || []); setMatrix(m);
      setError('');
    } catch (e) { setError(e.message); } finally { if (!silent) setLoading(false); }
  }, []);
  const loadProfiles = useCallback(async () => {
    try { const p = await api('/api/company-profiles'); setProfiles(p.profiles || []); } catch (e) { /* ignore */ }
  }, []);
  useEffect(() => { loadAll(); loadProfiles(); }, []);
  useEffect(() => { if (lastEvent?.type && ['business_submitted', 'business_approved', 'sales_password_reset'].includes(lastEvent.type)) loadAll({ silent: true }); }, [lastEvent?.at]);

  const navItems = [
    { key: 'sales', label: '业务员账号', icon: <Users size={15} /> },
    { key: 'finance', label: '财务账号', icon: <UserCog size={15} /> },
    { key: 'templates', label: '模板与公司抬头', icon: <Layers size={15} /> },
    { key: 'audit', label: '审计日志', icon: <ScrollText size={15} /> },
    { key: 'backup', label: '备份与恢复', icon: <Database size={15} /> },
  ];

  const filteredSales = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    if (!q) return sales;
    return sales.filter((s) => [s.name, s.phone, s.email, s.ownerId].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [sales, salesSearch]);

  const stats = useMemo(() => ({
    sales: sales.length, activeSales: sales.filter((s) => s.isActive).length, businesses: businesses.length, pending: businesses.filter((b) => b.status === 'pending_review').length,
    templates: matrix?.templates?.length || 0, docsBound: (matrix?.templates || []).reduce((n, t) => n + t.cells.filter((c) => c.active_file).length, 0),
  }), [sales, businesses, matrix]);

  const toggleSales = async (s) => {
    const ok = await confirm({ title: s.isActive ? '禁用业务员账号' : '启用业务员账号', danger: s.isActive, okText: s.isActive ? '确认禁用' : '确认启用', message: s.isActive ? `禁用「${s.name}」后，该业务员现有登录会话将立即注销且无法登录；其业务数据与审计日志保留，财务仍可查看。` : `确认重新启用「${s.name}」的登录权限？` });
    if (!ok) return;
    setBusyId(s.id);
    try {
      const r = await api(`/api/admin/sales/${s.id}`, { method: 'PATCH', body: { isActive: !s.isActive } });
      toast?.({ type: 'success', title: r.message });
      await loadAll({ silent: true });
    } catch (e) { toast?.({ type: 'error', title: '操作失败', message: e.message }); } finally { setBusyId(''); }
  };
  const resetSalesPw = async (s) => {
    const ok = await confirm({ title: '重置业务员六位数字密码', okText: '确认重置密码', message: `将为「${s.name}」生成新的随机 6 位数字密码，其旧密码立即失效、现有登录会话全部注销，并通过站内消息通知本人。临时密码只显示一次，请管理员线下告知本人。` });
    if (!ok) return;
    setBusyId(s.id);
    try {
      const r = await api(`/api/admin/sales/${s.id}/reset-password`, { method: 'POST' });
      setTempPw({ title: '业务员六位数字密码已重置', name: s.name, account: `${s.name} / ${s.phone} / ${s.email}`, password: r.temporaryPassword, note: '新的六位数字登录密码（仅显示一次）。已写入审计日志并通过站内消息通知本人；请勿在聊天群或日志中公开传播。' });
      toast?.({ type: 'success', title: '已重置并通知本人', message: '临时密码只在弹窗中显示一次，请及时告知业务员本人。' });
      await loadAll({ silent: true });
    } catch (e) { toast?.({ type: 'error', title: '重置失败', message: e.message }); } finally { setBusyId(''); }
  };

  const patchFinance = async (payload, okMsg) => {
    setBusyId('finance');
    try {
      const r = await api('/api/admin/finance', { method: 'PATCH', body: payload });
      setFinance(r.finance);
      toast?.({ type: 'success', title: okMsg || r.message });
      await loadAll({ silent: true }); await refreshMe?.();
    } catch (e) { toast?.({ type: 'error', title: '操作失败', message: e.message }); } finally { setBusyId(''); }
  };
  const resetFinancePw = async () => {
    const ok = await confirm({ title: '重置财务账号密码', danger: true, okText: '确认重置', message: '将生成新的临时强密码，旧密码立即失效并注销财务账号全部登录会话；财务下次登录后必须立即修改密码。临时密码只显示一次，请通知财务人员本人。' });
    if (!ok) return;
    setBusyId('finance');
    try {
      const r = await api('/api/admin/finance/reset-password', { method: 'POST' });
      setTempPw({ title: '财务账号密码已重置（临时强密码）', name: 'Finance Department', account: 'Finance Department（账号名称固定，不可修改）', password: r.temporaryPassword, note: '临时强密码（仅显示一次）。财务下次登录后必须立即修改；已通过站内消息通知并由审计日志记录。' });
      toast?.({ type: 'success', title: '已重置财务密码并通知本人' });
      await loadAll({ silent: true });
    } catch (e) { toast?.({ type: 'error', title: '重置失败', message: e.message }); } finally { setBusyId(''); }
  };

  const openCell = (code, docType) => setCellModal({ code, docType });
  const currentCell = useMemo(() => {
    if (!cellModal || !matrix) return null;
    const tpl = matrix.templates.find((t) => t.code === cellModal.code);
    const cell = tpl?.cells.find((c) => c.doc_type === cellModal.docType);
    return tpl && cell ? { template: tpl, cell, docType: cellModal.docType } : null;
  }, [cellModal, matrix]);

  const runPreview = async (code, docType, fileId) => {
    setPreviewBusy(fileId || 'active');
    try {
      const r = await api(`/api/admin/templates/${code}/${docType}/preview`, { method: 'POST', body: fileId ? { templateFileId: fileId } : {} });
      const pv = r.preview;
      setPreviewModal({ title: `${pv.templateName} · ${DOC_META[docType]?.label || docType} 套填预览`, code, docType, doc: { id: `pv_${pv.previewId}`, label: `${DOC_META[docType]?.label || docType}（套填预览）`, version: '预览', pages: pv.pages, hotspots: pv.hotspots, fields: [] }, previewId: pv.previewId });
    } catch (e) { toast?.({ type: 'error', title: '套填预览失败', message: e.message }); } finally { setPreviewBusy(''); }
  };

  const saveTemplateMeta = async (form) => {
    try {
      const r = await api(`/api/admin/templates/${editTemplate.id}`, { method: 'PATCH', body: form });
      toast?.({ type: 'success', title: r.message || '模板配置已更新' });
      setEditTemplate(null);
      await loadAll({ silent: true });
    } catch (e) { toast?.({ type: 'error', title: '保存失败', message: e.message }); }
  };

  return (
    <div className="app-shell admin-shell">
      <TopBar user={user} navItems={navItems} activeNav={nav} onNav={setNav} businesses={[]} notifTick={lastEvent?.at} onLogout={onLogout} />
      {confirmNode}
      {tempPw && (
        <Modal open onClose={() => setTempPw(null)} title={tempPw.title} size="sm" footer={<button type="button" className="btn btn-primary" onClick={() => setTempPw(null)}>我已妥善记录</button>}>
          <div className="temp-pw-box">
            <div className="temp-pw-head"><KeyRound size={18} /><div><strong>{tempPw.name}</strong><small>{tempPw.account}</small></div></div>
            <div className="temp-pw-value"><code>{tempPw.password}</code><CopyButton text={tempPw.password} label="复制密码" /></div>
            <p>{tempPw.note}</p>
            <div className="temp-pw-warn"><AlertTriangle size={14} />关闭后将无法再次查看此临时密码（数据库仅保存 bcrypt 哈希）。</div>
          </div>
        </Modal>
      )}
      {editTemplate && <TemplateEditModal template={editTemplate} onClose={() => setEditTemplate(null)} onSave={saveTemplateMeta} />}
      {currentCell && (
        <TemplateCellModal
          template={currentCell.template} cell={currentCell.cell} docType={currentCell.docType} toast={toast}
          onClose={() => setCellModal(null)} onRefresh={async () => { await loadAll({ silent: true }); }}
          onPreview={(fileId) => runPreview(currentCell.template.code, currentCell.docType, fileId)} previewBusy={previewBusy}
          confirm={confirm}
        />
      )}
      {previewModal && (
        <Modal open onClose={() => setPreviewModal(null)} title={previewModal.title} subtitle="使用样例业务数据套填当前模板文件生成的真实 PDF 预览（不写入业务记录）" size="xl" className="preview-modal">
          <div className="admin-preview-wrap">
            <DocViewer doc={previewModal.doc} loading={false} error={null} canEdit={false} emptyText="暂无预览" />
          </div>
        </Modal>
      )}

      {loading && !matrix ? <div className="page"><div className="modal-loading"><Spinner size={24} />加载管理后台…</div></div> : (
        <>
          {nav === 'sales' && (
            <div className="page admin-page">
              <div className="page-head">
                <div><span className="eyebrow">ADMIN · SALES ACCOUNTS</span><h2>业务员账号管理</h2><p>管理员通过 GitHub OAuth 白名单登录。可查看业务员账号、禁用/启用、重置六位数字密码（需通知本人并写入审计日志）；业务员之间的订单一律按 owner_id 隔离。</p></div>
                <div className="head-actions"><button type="button" className="btn btn-outline" onClick={() => loadAll()} disabled={loading}><RefreshCw size={15} className={loading ? 'spin' : ''} />刷新</button></div>
              </div>
              <div className="stats-row four">
                <div className="stat-card tone-navy"><div className="stat-ico"><Users size={20} /></div><div className="stat-body"><span>业务员账号</span><strong>{stats.sales}</strong><small>{stats.activeSales} 个启用 · {stats.sales - stats.activeSales} 个禁用</small></div></div>
                <div className="stat-card tone-amber"><div className="stat-ico"><FileText size={20} /></div><div className="stat-body"><span>全部业务</span><strong>{stats.businesses}</strong><small>业务员独立归属 owner_id</small></div></div>
                <div className="stat-card tone-red"><div className="stat-ico"><Clock3 size={20} /></div><div className="stat-body"><span>待财务审核</span><strong>{stats.pending}</strong><small>实时进入财务待审核队列</small></div></div>
                <div className="stat-card tone-teal"><div className="stat-ico"><Layers size={20} /></div><div className="stat-body"><span>模板绑定</span><strong>{stats.docsBound} / {stats.templates * 6}</strong><small>四套抬头 × 六种单证</small></div></div>
              </div>
              {error && <ErrorBanner error={error} onRetry={() => loadAll()} />}
              <div className="card">
                <div className="card-toolbar"><div className="search-box"><Search size={15} /><input value={salesSearch} onChange={(e) => setSalesSearch(e.target.value)} placeholder="搜索姓名 / 电话 / 邮箱 / owner_id" /></div><span className="toolbar-note">共 {filteredSales.length} 位业务员 · 真实姓名、电话、邮箱注册时唯一校验</span></div>
                <div className="table-wrap">
                  <table className="data-table admin-sales-table">
                    <thead><tr><th>业务员</th><th>联系电话</th><th>邮箱</th><th>独立 owner_id</th><th>业务 / 待审</th><th>注册时间 / 最近登录</th><th>状态</th><th>操作</th></tr></thead>
                    <tbody>
                      {filteredSales.map((s) => (
                        <tr key={s.id}>
                          <td><div className="sales-cell"><span className={cls('mini-avatar', !s.isActive && 'disabled')}><UserCog size={14} /></span><div><strong>{s.name}</strong><small>六位数字密码 · bcrypt 哈希</small></div></div></td>
                          <td>{s.phone}</td><td>{s.email}</td>
                          <td><code className="owner-code">{s.ownerId}</code></td>
                          <td><strong>{s.businesses}</strong> 笔 <small className="cell-sub">待审 {s.pending} 笔</small></td>
                          <td><small>{fmtDateTime(s.createdAt)}</small><small className="cell-sub">最近登录 {s.lastLoginAt ? fmtDateTime(s.lastLoginAt) : '从未登录'}</small></td>
                          <td>{s.isActive ? <span className="pill-ok"><CheckCircle2 size={13} />启用</span> : <span className="pill-off"><Ban size={13} />已禁用</span>}</td>
                          <td><div className="row-actions">
                            <button type="button" className={cls('btn btn-sm', s.isActive ? 'btn-danger-outline' : 'btn-outline')} onClick={() => toggleSales(s)} disabled={busyId === s.id}>{busyId === s.id ? <Spinner size={13} /> : s.isActive ? <UserX size={14} /> : <UserCheck size={14} />}{s.isActive ? '禁用' : '启用'}</button>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => resetSalesPw(s)} disabled={busyId === s.id}><KeyRound size={14} />重置密码</button>
                          </div></td>
                        </tr>
                      ))}
                      {filteredSales.length === 0 && <tr><td colSpan={8}><EmptyState compact title="没有匹配的业务员" description="调整搜索关键词" /></td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="subtle-note"><ShieldCheck size={13} />管理员只能通过 GitHub OAuth（用户名 globalvertical 白名单）登录；系统任何源码中均不保存 GitHub 密码、财务密码、业务员密码、Supabase Key 或 JWT Secret。</p>
            </div>
          )}

          {nav === 'finance' && (
            <div className="page admin-page">
              <div className="page-head"><div><span className="eyebrow">ADMIN · FINANCE ACCOUNT</span><h2>财务账号管理</h2><p>财务账号名称固定为 Finance Department，不可修改、不可注册；可启停用、重置密码与配置首次强制修改策略。</p></div><div className="head-actions"><button type="button" className="btn btn-outline" onClick={() => loadAll()} disabled={loading}><RefreshCw size={15} />刷新</button></div></div>
              {finance && (
                <div className="finance-admin-grid">
                  <div className="card finance-admin-card">
                    <div className="finance-admin-top">
                      <div className="finance-big-avatar"><Building2 size={26} /></div>
                      <div><h3>Finance Department</h3><p>固定财务账号 · 角色：财务 · 跨业务员全量可见</p></div>
                      <span className={cls('pill-status', finance.isActive ? 'ok' : 'off')}>{finance.isActive ? '正常启用' : '已禁用'}</span>
                    </div>
                    <div className="settings-meta-list">
                      <div><span>账号名称（固定不可改）</span><strong><LockKeyhole size={13} />Finance Department</strong></div>
                      <div><span>当前是否待强制修改密码</span><strong>{finance.mustChangePassword ? '是（首次登录或管理员重置后）' : '否（已设置自己的密码）'}</strong></div>
                      <div><span>最近登录</span><strong>{finance.lastLoginAt ? fmtDateTime(finance.lastLoginAt) : '—'}</strong></div>
                      <div><span>密码存储</span><strong>bcrypt 加盐哈希 · 永不明文回显</strong></div>
                    </div>
                    <div className="settings-row">
                      <div><strong>强制首次修改初始密码</strong><small>开启后，财务首次使用初始密码登录必须立即修改；未修改前仅可查看，不可审核/修改/导出。</small></div>
                      <button type="button" className={cls('switch', finance.settings?.forceChangeInitial && 'on')} disabled={busyId === 'finance'} onClick={() => patchFinance({ forceChangeInitial: !finance.settings?.forceChangeInitial }, !finance.settings?.forceChangeInitial ? '已开启首次强制修改初始密码' : '已关闭首次强制修改（演示模式）')} aria-label="切换强制修改初始密码"><span /></button>
                    </div>
                    <div className="settings-row">
                      <div><strong>财务账号启用状态</strong><small>禁用后财务无法登录，所有财务会话立即注销；历史业务、单证和审计日志完整保留。</small></div>
                      <button type="button" className={cls('switch', finance.isActive && 'on')} disabled={busyId === 'finance'} onClick={async () => {
                        if (finance.isActive) { const ok = await confirm({ title: '禁用财务账号', danger: true, okText: '确认禁用', message: '禁用财务账号后，财务无法登录且现有会话立即注销。请确认是否继续？' }); if (!ok) return; }
                        await patchFinance({ isActive: !finance.isActive }, !finance.isActive ? '财务账号已启用' : '财务账号已禁用');
                      }} aria-label="切换财务账号启用状态"><span /></button>
                    </div>
                    <div className="finance-admin-actions">
                      <button type="button" className="btn btn-danger-outline" onClick={resetFinancePw} disabled={busyId === 'finance'}><KeyRound size={15} />重置财务密码（临时强密码）</button>
                      <span className="hint-text">重置后旧密码立即失效，财务下次登录必须立即修改</span>
                    </div>
                  </div>
                  <div className="card finance-admin-side">
                    <h3><ShieldCheck size={18} />安全策略</h3>
                    <ul className="policy-list">
                      <li><strong>固定账号名</strong><span>登录时严格校验账号名等于 “Finance Department”，运维/管理员也不可改账号名。</span></li>
                      <li><strong>强密码策略</strong><span>至少 10 位，且同时包含大写字母、小写字母、数字和特殊符号；bcrypt 加盐哈希存储。</span></li>
                      <li><strong>旧密码立即失效</strong><span>修改或重置密码后，旧密码立即失效，其他会话全部注销。</span></li>
                      <li><strong>初始强制修改</strong><span>默认开启；可在财务设置或本页关闭以便演示。</span></li>
                      <li><strong>不可被业务员冒用</strong><span>业务员注册禁止使用 Finance Department 或保留名称；业务员入口登录财务账号会被拒绝并写审计日志。</span></li>
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}

          {nav === 'templates' && matrix && (
            <div className="page admin-page template-admin-page">
              <div className="page-head">
                <div><span className="eyebrow">ADMIN · TEMPLATE MATRIX</span><h2>模板与公司抬头管理</h2><p>四套结汇模板 × 六种单证类型的模板绑定矩阵。展示已上传、预留继承、待替换状态；支持上传新模板（xlsx/docx/pdf/html）、解析占位符、预览套填效果、设为当前版本与回滚旧版本。</p></div>
                <div className="head-actions"><button type="button" className="btn btn-outline" onClick={async () => { await loadAll({ silent: true }); await loadProfiles(); }} disabled={loading}><RefreshCw size={15} />刷新矩阵</button></div>
              </div>
              {error && <ErrorBanner error={error} onRetry={() => loadAll()} />}
              <div className="tpl-overview-grid">
                {matrix.templates.map((t) => (
                  <div key={t.id} className="tpl-overview-card" style={{ '--tpl': t.color }}>
                    <div className="tpl-ov-head"><span className="tpl-ov-glyph" style={{ background: t.color }}>{t.glyph || t.name.slice(0, 1)}</span><div><strong>{t.name}</strong><small>{t.wording === 'personal' ? '个人措辞模板' : '公司措辞模板'} · {t.is_reserved ? '预留模板' : '正式模板'}</small></div><button type="button" className="icon-btn" title="编辑抬头配置" onClick={() => setEditTemplate(t)}><PencilRuler size={16} /></button></div>
                    <div className="tpl-ov-seller"><small>卖方抬头</small><strong>{t.seller_name_cn}</strong><span>{t.seller_name_en}</span></div>
                    <div className="tpl-ov-accounts"><div><small>合同账号</small><code>{t.contract_account}</code></div><div><small>发票账号</small><code>{t.invoice_account}</code></div></div>
                    <div className="tpl-ov-foot"><span>模板文件 {t.cells.filter((c) => c.active_file).length}/6 已绑定</span>{t.is_reserved && <em>预留 · 后续可上传样例替换</em>}</div>
                  </div>
                ))}
              </div>

              <div className="card matrix-card">
                <div className="card-toolbar"><div className="matrix-title"><Layers size={17} /><strong>四套结汇模板 × 六种单证类型 绑定矩阵</strong></div><div className="matrix-legend"><span className="lg teal"><i />已上传</span><span className="lg rose"><i />预留/继承</span><span className="lg violet"><i />自定义版本</span></div></div>
                <div className="table-wrap">
                  <table className="data-table matrix-table">
                    <thead><tr><th>财务抬头模板</th>{matrix.docTypes.map((d) => <th key={d.key}><span className="mth"><DocIcon dt={d.key} />{d.label}</span></th>)}</tr></thead>
                    <tbody>
                      {matrix.templates.map((t) => (
                        <tr key={t.id}>
                          <td><div className="matrix-tpl-cell"><span className="tpl-dot" style={{ background: t.color }} /><div><strong>{t.name}</strong><small>{t.seller_name_cn}</small></div></div></td>
                          {t.cells.map((c) => {
                            const st = CELL_STATUS[c.status] || CELL_STATUS.missing;
                            return (
                              <td key={c.doc_type}>
                                <button type="button" className={cls('matrix-cell', `tone-${st.tone}`)} onClick={() => openCell(t.code, c.doc_type)}>
                                  <span className="mc-top"><em>{st.label}</em>{c.active_file && <code>{c.active_file.layout_version}</code>}</span>
                                  <span className="mc-file">{c.active_file ? c.active_file.source_file_name : '点击上传模板'}</span>
                                  <span className="mc-bottom"><span>{c.active_file ? (FORMAT_LABEL[c.active_file.format] || c.active_file.format) : '—'} · {(c.active_file?.placeholder_map || []).length} 占位符</span><ChevronRight size={14} /></span>
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="matrix-foot-note"><Info size={13} />造谊个人模板为预留模板：默认继承造谊公司版式并切换个人措辞与落款；点击矩阵单元格可上传新模板文件或回滚到历史版本。</div>
              </div>

              <div className="company-admin-section">
                <div className="section-title-row"><div><h3><Building2 size={19} />公司抬头资料与 LOGO</h3><p>公司名称、地址、电话、默认业务员、银行信息与 LOGO 将自动联动到对应主体（造谊 / 环球）的所有单证与页眉。</p></div><div className="seg-switch"><button type="button" className={companyTab === 'zaoyi' ? 'active' : ''} onClick={() => setCompanyTab('zaoyi')}>造谊进出口</button><button type="button" className={companyTab === 'global' ? 'active' : ''} onClick={() => setCompanyTab('global')}>环球沃客</button></div></div>
                {profiles.filter((p) => p.entity === companyTab).map((p) => (
                  <div key={p.entity} className="card company-admin-card"><CompanyProfileEditor profile={p} toast={toast} onUpdated={(np) => { setProfiles((list) => list.map((x) => (x.entity === np.entity ? np : x))); }} /></div>
                ))}
              </div>
            </div>
          )}

          {nav === 'audit' && <AuditLogView />}

          {nav === 'backup' && (
            <BackupView toast={toast} onAfterImport={async () => { await loadAll({ silent: true }); await refreshMe?.(); }} confirm={confirm} />
          )}
        </>
      )}
    </div>
  );
}

function DocIcon({ dt }) { const Icon = DOC_ICONS[dt] || FileText; return <Icon size={14} />; }

function TemplateEditModal({ template, onClose, onSave }) {
  const [form, setForm] = useState({
    name: template.name, color: template.color, glyph: template.glyph || '', wording: template.wording,
    contract_account: template.contract_account, invoice_account: template.invoice_account,
    confirmation_recipient: template.confirmation_recipient || '', commitment_recipient: template.commitment_recipient || '',
    reserved_note: template.reserved_note || '', is_reserved: template.is_reserved, is_active: template.is_active !== 0,
  });
  const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (e) => {
    e.preventDefault(); setError(''); setSaving(true);
    try { await onSave({ ...form, is_reserved: form.is_reserved ? 1 : 0, is_active: form.is_active ? 1 : 0 }); }
    catch (e2) { setError(e2.message); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={onClose} title={`编辑抬头配置 · ${template.name}`} subtitle="模板名称、颜色标识、措辞类型、收款账号与承诺书/确认书收文对象可在后端 templates 表中配置" size="md">
      <form onSubmit={submit} className="template-edit-form">
        {error && <ErrorBanner error={error} />}
        <div className="form-grid-2">
          <Field label="模板名称" required><input value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="颜色标识" required hint="用于下拉框、标签与联动卡片的颜色"><div className="color-field"><input type="color" value={form.color} onChange={(e) => set('color', e.target.value)} /><input value={form.color} onChange={(e) => set('color', e.target.value)} placeholder="#B45309" /></div></Field>
          <Field label="简称/图形字"><input value={form.glyph} onChange={(e) => set('glyph', e.target.value)} maxLength={8} /></Field>
          <Field label="措辞类型（公司/个人）"><select value={form.wording} onChange={(e) => set('wording', e.target.value)}><option value="company">公司措辞（负责人签字）</option><option value="personal">个人措辞（付款人签字）</option></select></Field>
          <Field label="合同账号" required><input value={form.contract_account} onChange={(e) => set('contract_account', e.target.value)} /></Field>
          <Field label="发票账号" required><input value={form.invoice_account} onChange={(e) => set('invoice_account', e.target.value)} /></Field>
          <Field label="承诺书收文对象"><input value={form.commitment_recipient} onChange={(e) => set('commitment_recipient', e.target.value)} /></Field>
          <Field label="确认书收文对象"><input value={form.confirmation_recipient} onChange={(e) => set('confirmation_recipient', e.target.value)} /></Field>
          <Field label="预留模板" span={2} hint="预留模板会自动标注“预留模板”，并在审核台显示黄色提示但不阻断"><label className="check-field inline"><input type="checkbox" checked={form.is_reserved} onChange={(e) => set('is_reserved', e.target.checked)} /><span>标记为预留模板</span></label></Field>
          <Field label="预留说明 / 配置备注" span={2}><textarea rows={2} value={form.reserved_note} onChange={(e) => set('reserved_note', e.target.value)} /></Field>
          <Field label="启用状态" span={2}><label className="check-field inline"><input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} /><span>启用该模板（出现在业务员与财务的模板下拉框）</span></label></Field>
        </div>
        <div className="modal-inline-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>取消</button><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? <Spinner size={15} /> : <Save size={15} />}保存模板配置</button></div>
      </form>
    </Modal>
  );
}

function TemplateCellModal({ template, cell, docType, onClose, onRefresh, onPreview, previewBusy, toast, confirm }) {
  const [uploading, setUploading] = useState(false);
  const [binding, setBinding] = useState('');
  const [error, setError] = useState('');
  const [showPlaceholders, setShowPlaceholders] = useState(null);
  const fileRef = useRef(null);
  const activeId = cell.active_file?.id;
  const upload = async (file) => {
    if (!file) return;
    setUploading(true); setError('');
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api(`/api/admin/templates/${template.code}/${docType}/upload`, { method: 'POST', formData: fd });
      toast?.({ type: 'success', title: '模板已上传并解析占位符', message: `解析到 ${r.file.placeholder_map.length} 个占位符；请预览套填效果后设为当前版本。` });
      await onRefresh();
    } catch (e) { setError(e.message); toast?.({ type: 'error', title: '模板上传失败', message: e.message }); }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const bind = async (file) => {
    const isRollback = cell.active_file && new Date(file.created_at).getTime() < new Date(cell.active_file.created_at).getTime();
    const ok = await confirm({ title: isRollback ? '回滚模板版本' : '设为当前版本', okText: isRollback ? '确认回滚' : '设为当前版本', message: `确认将「${template.name} · ${DOC_META[docType].label}」的当前模板文件切换为 ${file.layout_version}（${file.source_file_name}）？新预览/导出将严格使用该模板文件套填，历史单证版本记录保留。` });
    if (!ok) return;
    setBinding(file.id); setError('');
    try {
      const r = await api(`/api/admin/templates/${template.code}/${docType}/bind`, { method: 'POST', body: { templateFileId: file.id, rollback: isRollback } });
      toast?.({ type: 'success', title: r.message });
      await onRefresh();
    } catch (e) { setError(e.message); toast?.({ type: 'error', title: '设置当前版本失败', message: e.message }); }
    finally { setBinding(''); }
  };
  const st = CELL_STATUS[cell.status] || CELL_STATUS.uploaded;
  return (
    <Modal open onClose={onClose} size="lg" title={`${template.name} · ${DOC_META[docType].label} 模板`} subtitle={`当前版本 ${cell.active_file?.layout_version || '未绑定'} · 状态：${st.label} · 严格按“业务所选财务模板 ID + 单证类型”选择当前绑定模板套填`}>
      <div className="cell-modal">
        {error && <ErrorBanner error={error} />}
        <div className="cell-active-card">
          <div className="cell-active-main">
            <div className="cell-active-ico"><DocIcon dt={docType} /></div>
            <div><span className="cell-act-label">当前绑定模板</span><strong>{cell.active_file ? cell.active_file.source_file_name : '尚未绑定模板'}</strong><small>{cell.active_file ? `版本 ${cell.active_file.layout_version} · ${FORMAT_LABEL[cell.active_file.format] || cell.active_file.format} · ${cell.active_file.placeholder_map.length} 个占位符 · ${cell.active_file.is_inherited ? '继承造谊公司版式（预留）' : cell.active_file.is_custom ? '后台上传的自定义模板' : '系统预置上传模板'}` : '请上传模板文件'}</small></div>
          </div>
          <div className="cell-active-actions">
            {cell.active_file && <button type="button" className="btn btn-outline btn-sm" onClick={() => onPreview(cell.active_file.id)} disabled={Boolean(previewBusy)}>{previewBusy === cell.active_file.id ? <Spinner size={14} /> : <Eye size={15} />}预览套填效果</button>}
            <button type="button" className="btn btn-primary btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? <Spinner size={14} /> : <UploadCloud size={15} />}{uploading ? '上传解析中…' : '上传新模板文件'}</button>
            <input ref={fileRef} type="file" accept=".xlsx,.docx,.pdf,.html,.htm" hidden onChange={(e) => upload(e.target.files?.[0])} />
          </div>
        </div>
        <div className="upload-spec"><Info size={14} /><span>支持 <code>xlsx</code>、<code>docx</code>、<code>pdf</code>、<code>html</code>，使用 <code>{'{{placeholder}}'}</code> 占位符。上传后先解析占位符并作为候选版本；预览无误后点击“设为当前版本”才会替换绑定。</span></div>
        {cell.active_file && (
          <div className="placeholder-box">
            <button type="button" className="placeholder-toggle" onClick={() => setShowPlaceholders(showPlaceholders === cell.active_file.id ? null : cell.active_file.id)}><Layers size={14} /><strong>当前模板占位符（{cell.active_file.placeholder_map.length}）</strong><span>{showPlaceholders === cell.active_file.id ? '收起' : '展开查看'}</span></button>
            {showPlaceholders === cell.active_file.id && <div className="placeholder-list">{cell.active_file.placeholder_map.map((p) => <code key={p}>{`{{${p}}}`}</code>)}</div>}
          </div>
        )}
        <div className="cell-files-block">
          <div className="cell-block-title"><HardDriveDownload size={16} /><strong>模板文件版本（{cell.files.length}）</strong><span>可预览任意版本、设为当前版本或回滚</span></div>
          <div className="cell-files-list">
            {cell.files.map((f) => (
              <div key={f.id} className={cls('cell-file-row', f.id === activeId && 'active')}>
                <div className="cf-format">{FORMAT_LABEL[f.format] || f.format}</div>
                <div className="cf-info">
                  <div className="cf-title"><strong>{f.layout_version}</strong>{f.id === activeId && <em className="cf-active">当前版本</em>}{f.is_custom ? <em className="cf-custom">自定义</em> : f.is_inherited ? <em className="cf-inherit">预留继承</em> : <em className="cf-builtin">预置上传</em>}{f.is_reserved && !f.is_custom && <em className="cf-reserved">预留</em>}</div>
                  <span className="cf-file" title={f.file_path}>{f.source_file_name}</span>
                  <small>{fmtDateTime(f.created_at)} · {f.placeholder_map.length} 个占位符 · {f.uploaded_by || 'system'}{f.sha256 ? ` · SHA ${f.sha256.slice(0, 10)}…` : ''}</small>
                </div>
                <div className="cf-actions">
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => setShowPlaceholders(showPlaceholders === f.id ? null : f.id)}><Layers size={13} />占位符</button>
                  <button type="button" className="btn btn-outline btn-xs" onClick={() => onPreview(f.id)} disabled={Boolean(previewBusy)}>{previewBusy === f.id ? <Spinner size={12} /> : <Eye size={13} />}预览</button>
                  {f.id !== activeId ? <button type="button" className="btn btn-primary btn-xs" onClick={() => bind(f)} disabled={binding === f.id}>{binding === f.id ? <Spinner size={12} /> : <RotateCcw size={13} />}{f.created_at < (cell.active_file?.created_at || '') ? '回滚到此版本' : '设为当前版本'}</button> : <span className="cf-current-mark"><CheckCircle2 size={13} />已启用</span>}
                </div>
                {showPlaceholders === f.id && <div className="cf-placeholders">{f.placeholder_map.map((p) => <code key={p}>{`{{${p}}}`}</code>)}</div>}
              </div>
            ))}
          </div>
        </div>
        <div className="cell-history-block">
          <div className="cell-block-title"><History size={16} /><strong>版本变更记录</strong><span>上传 / 设为当前 / 回滚均留痕</span></div>
          <div className="cell-history-list">
            {(cell.versions || []).slice(0, 10).map((v) => (
              <div key={v.id} className="cell-history-row"><span className={cls('ch-type', v.change_type)}>{v.change_type === 'upload' ? '上传' : v.change_type === 'rollback' ? '回滚' : v.change_type === 'seed' ? '初始化' : '设为当前'}</span><div><strong>版本 {v.layout_version || '—'}</strong><small>{v.source_file_name} · {v.created_by_name || '系统'} · {fmtDateTime(v.created_at)}</small></div></div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function BackupView({ toast, onAfterImport, confirm }) {
  const [health, setHealth] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [backup, setBackup] = useState(null);
  const [parseError, setParseError] = useState('');
  const [mode, setMode] = useState('skip');
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);
  useEffect(() => { api('/api/health').then(setHealth).catch(() => {}); }, [result]);
  const counts = backup?.tables ? Object.fromEntries(Object.entries(backup.tables).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])) : null;

  const doExport = async () => {
    setExporting(true);
    try { const r = await downloadJson('/api/backup/export', { fallbackName: '结汇系统备份.json' }); toast?.({ type: 'success', title: '备份 JSON 已开始下载', message: r.name }); }
    catch (e) { toast?.({ type: 'error', title: '备份导出失败', message: e.message }); } finally { setExporting(false); }
  };
  const onPickFile = async (file) => {
    setParseError(''); setBackup(null); setResult(null); setImportFile(file);
    if (!file) return;
    try {
      if (file.size > 80 * 1024 * 1024) throw new Error('文件超过 80MB 限制');
      const text = await file.text();
      const obj = JSON.parse(text);
      if (!obj || obj.schema_version !== 1 || !obj.tables) throw new Error('不是本系统导出的 schema_version=1 备份文件');
      for (const t of ['businesses', 'documents', 'document_versions', 'audit_logs']) if (!Array.isArray(obj.tables[t])) throw new Error(`备份缺少表数据：${t}`);
      setBackup(obj);
    } catch (e) { setParseError(e.message); setBackup(null); }
  };
  const doImport = async () => {
    if (!backup) return;
    const ok = await confirm({ title: '恢复备份导入', danger: mode === 'overwrite', okText: mode === 'overwrite' ? '确认覆盖冲突业务并导入' : '确认导入', message: mode === 'overwrite' ? '“覆盖冲突业务”将先删除数据库中同 ID 业务及其单证/版本/附件元数据，再写入备份数据；审计日志与业务员账号密码不会被覆盖，且会追加一条导入审计记录。确认继续？' : '“跳过已存在”将保留数据库中已有的业务与账号，仅导入尚不存在的数据（审计日志只追加去重）。确认继续？' });
    if (!ok) return;
    setImporting(true);
    try {
      const r = await api('/api/backup/import', { method: 'POST', body: { backup, mode } });
      setResult(r.summary);
      toast?.({ type: 'success', title: '恢复导入完成', message: r.message });
      await onAfterImport?.();
    } catch (e) { toast?.({ type: 'error', title: '恢复导入失败', message: e.message }); setResult({ error: e.message }); }
    finally { setImporting(false); }
  };
  return (
    <div className="page admin-page backup-page">
      <div className="page-head"><div><span className="eyebrow">ADMIN · BACKUP & RESTORE</span><h2>数据备份导出与恢复导入</h2><p>备份导出 JSON 含全部业务、单证、版本、附件元数据、审计日志、账号（仅 bcrypt 哈希）与模板配置；恢复导入执行 schema 校验与冲突处理。</p></div></div>
      {health && <div className="stat-strip compact"><div className="stat-mini"><span>当前业务</span><strong>{health.counts.businesses}</strong></div><div className="stat-mini"><span>当前单证</span><strong>{health.counts.documents}</strong></div><div className="stat-mini"><span>当前账号</span><strong>{health.counts.users}</strong></div><div className="stat-mini"><span>当前模板</span><strong>{health.counts.templates}</strong></div></div>}
      <div className="backup-grid">
        <div className="card backup-card">
          <div className="backup-card-head"><div className="settings-ico"><Download size={20} /></div><div><h3>备份导出 JSON</h3><p>导出完整数据库快照，用于迁移、归档或灾备恢复</p></div></div>
          <ul className="backup-list"><li><CheckCircle2 size={14} />全部 businesses / business_items / documents / document_versions / payments / attachments 元数据 / exports</li><li><CheckCircle2 size={14} />全部 audit_logs（登录、失败锁定、越权拒绝、提交、财务修改、审核、导出、作废、备份等）</li><li><CheckCircle2 size={14} />users（bcrypt 哈希，绝不包含明文密码）、templates、template_files、template_bindings、template_versions、company_profiles</li><li><Info size={14} />不含附件二进制文件与导出 PDF；单证 PDF 可由模板引擎按当前模板重新生成</li></ul>
          <button type="button" className="btn btn-primary btn-lg" onClick={doExport} disabled={exporting}>{exporting ? <Spinner size={16} /> : <Download size={16} />}{exporting ? '正在打包数据…' : '备份导出 JSON'}</button>
        </div>
        <div className="card backup-card">
          <div className="backup-card-head"><div className="settings-ico copper"><FileUp size={20} /></div><div><h3>恢复备份导入 JSON</h3><p>先校验 schema 与本文件摘要，再选择冲突处理策略</p></div></div>
          <div className="import-pick">
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => onPickFile(e.target.files?.[0])} />
            <button type="button" className="btn btn-outline btn-lg btn-block" onClick={() => fileRef.current?.click()}><FileUp size={16} />{importFile ? `已选择：${importFile.name}` : '选择备份 JSON 文件'}</button>
            {parseError && <ErrorBanner error={parseError} />}
          </div>
          {backup && (
            <>
              <div className="import-summary">
                <div><span>schema_version</span><strong>{backup.schema_version}</strong></div>
                <div><span>导出时间</span><strong>{fmtDateTime(backup.exported_at)}</strong></div>
                <div><span>导出人</span><strong>{backup.exported_by?.name || '—'}（{ROLE_LABEL[backup.exported_by?.role] || backup.exported_by?.role || '—'}）</strong></div>
                <div><span>文件大小</span><strong>{(importFile.size / 1024).toFixed(1)} KB</strong></div>
              </div>
              <div className="import-counts-grid">{Object.entries(counts || {}).map(([k, n]) => <div key={k} className="ic-cell"><span>{k}</span><strong>{n}</strong></div>)}</div>
              <div className="import-mode">
                <strong>冲突处理策略</strong>
                <label className={cls('mode-option', mode === 'skip' && 'active')}><input type="radio" name="import-mode" checked={mode === 'skip'} onChange={() => setMode('skip')} /><div><strong>跳过已存在（推荐）</strong><span>已存在的业务、用户不覆盖；只补充缺失业务与审计日志，已有账号密码与角色绝不被覆盖。</span></div></label>
                <label className={cls('mode-option danger', mode === 'overwrite' && 'active')}><input type="radio" name="import-mode" checked={mode === 'overwrite'} onChange={() => setMode('overwrite')} /><div><strong>覆盖冲突业务</strong><span>对备份中同 ID 的业务，删除数据库现有业务及其单证/版本/附件元数据后按备份重建；账号与已有审计日志不覆盖。</span></div></label>
              </div>
              <button type="button" className="btn btn-primary btn-lg btn-block" onClick={doImport} disabled={importing}>{importing ? <Spinner size={16} /> : <Upload size={16} />}{importing ? '恢复导入中…' : '校验通过，恢复导入'}</button>
            </>
          )}
          {result && (
            <div className={cls('import-result', result.error && 'error')}>
              {result.error ? <ErrorBanner error={result.error} /> : (
                <>
                  <div className="ir-head"><CheckCircle2 size={16} /><strong>导入完成 · 策略：{result.mode === 'overwrite' ? '覆盖冲突业务' : '跳过已存在'}</strong></div>
                  <div className="ir-grid">
                    <div><span>新增（inserted）</span><strong>{Object.values(result.inserted || {}).reduce((a, b) => a + b, 0)}</strong></div>
                    <div><span>跳过（skipped）</span><strong>{Object.values(result.skipped || {}).reduce((a, b) => a + b, 0)}</strong></div>
                    <div><span>替换（replaced）</span><strong>{Object.values(result.replaced || {}).reduce((a, b) => a + b, 0)}</strong></div>
                  </div>
                  {(result.errors || []).length > 0 && <div className="ir-errors"><AlertTriangle size={14} />{result.errors.map((x, i) => <span key={i}>{x}</span>)}</div>}
                  <details><summary>查看各表明细</summary><pre>{JSON.stringify({ inserted: result.inserted, skipped: result.skipped, replaced: result.replaced }, null, 2)}</pre></details>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <p className="subtle-note"><ShieldCheck size={13} />备份导出与恢复导入均要求管理员/财务权限（财务须已修改初始密码），动作写入 audit_logs（含文件哈希或导入统计），不会在日志中记录密码。</p>
    </div>
  );
}
