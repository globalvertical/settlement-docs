import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Inbox, ListChecks, FileSearch, ScrollText, Settings, ShieldCheck, KeyRound, Eye, EyeOff, Clock3, LogOut, RefreshCw,
  CheckCircle2, AlertTriangle, Info, UserRound, Filter, Download, WalletCards, Layers, FolderArchive, ChevronRight,
  LockKeyhole, X, Save, CircleAlert, Search, Building2, BadgeCheck, SquareCheckBig, Square, FolderCheck, Timer,
} from 'lucide-react';
import { api, downloadFile, fmtMoney, fmtDate, fmtDateTime, ROLE_LABEL } from './api.js';
import { cls, Spinner, Field, StatusBadge, TemplatePill, ErrorBanner, InfoBanner, EmptyState, Modal, ToastHost } from './ui.jsx';
import TopBar from './TopBar.jsx';
import FinanceReview from './FinanceReview.jsx';
import { AuditLogView } from './AuditViews.jsx';

const STRONG_CHECKS = [
  ['至少 10 个字符', (p) => p.length >= 10],
  ['包含大写字母', (p) => /[A-Z]/.test(p)],
  ['包含小写字母', (p) => /[a-z]/.test(p)],
  ['包含数字', (p) => /\d/.test(p)],
  ['包含特殊符号', (p) => /[^A-Za-z0-9]/.test(p)],
];

export function FinancePasswordModal({ force = false, onClose, onLogout, onChanged, toast, mode = 'force' }) {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const strong = STRONG_CHECKS.every(([, fn]) => fn(newPassword));
  const match = newPassword && newPassword === confirm;
  const submit = async (e) => {
    e.preventDefault(); setError('');
    if (!oldPassword) return setError('请输入旧密码');
    if (!strong) return setError('新密码必须至少 10 位，且同时包含大写字母、小写字母、数字和特殊符号');
    if (!match) return setError('两次输入的新密码不一致');
    if (newPassword === oldPassword) return setError('新密码不能与旧密码相同');
    setSaving(true);
    try {
      const r = await api('/api/finance/password', { method: 'POST', body: { oldPassword, newPassword } });
      toast?.({ type: 'success', title: '财务密码已更新', message: '旧密码立即失效，其他终端会话已注销，现在可以正常审核与导出。' });
      await onChanged?.();
      onClose?.();
    } catch (e2) { setError(e2.message); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={force ? undefined : onClose} closable={!force} title={force ? '请修改初始密码' : '修改财务密码'} size="md"
      subtitle={force ? '财务首次使用初始密码登录，必须先修改初始密码；修改前仅可查看，不可审核、修改或导出。' : '修改需验证旧密码；新密码必须满足最小强度要求，旧密码将立即失效。'}
      footer={force ? <button type="button" className="btn btn-ghost" onClick={onLogout}><LogOut size={15} />退出登录</button> : null}>
      <form className="pw-form" onSubmit={submit}>
        {force && <div className="force-pw-banner"><ShieldCheck size={18} /><div><strong>强制安全步骤</strong><span>新密码至少 10 位，包含大小写字母、数字与特殊符号；所有密码均经 bcrypt 加盐哈希存储，修改写入审计日志。</span></div></div>}
        {error && <ErrorBanner error={error} />}
        <Field label="旧密码" required><div className="input-icon"><LockKeyhole size={16} /><input type={show ? 'text' : 'password'} value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} autoComplete="current-password" placeholder={force ? '请输入当前使用的初始密码' : '请输入旧密码'} /><button type="button" className="pw-toggle" onClick={() => setShow((v) => !v)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></Field>
        <div className="form-grid-2">
          <Field label="新密码" required><input type={show ? 'text' : 'password'} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" placeholder="设置新密码" /></Field>
          <Field label="确认新密码" required><input type={show ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" placeholder="再次输入新密码" /></Field>
        </div>
        <div className="pw-strength-grid">
          {STRONG_CHECKS.map(([label, fn]) => { const ok = fn(newPassword); return <span key={label} className={cls('pw-check', ok && 'ok')}>{ok ? <CheckCircle2 size={14} /> : <X size={14} />}{label}</span>; })}
        </div>
        <div className="modal-inline-actions">
          {!force && <button type="button" className="btn btn-ghost" onClick={onClose}>取消</button>}
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? <Spinner size={15} /> : <KeyRound size={15} />}{force ? '修改密码并进入财务审核台' : '确认修改密码'}</button>
        </div>
      </form>
    </Modal>
  );
}

function StatCard({ icon, label, value, hint, tone }) {
  return (
    <div className={cls('stat-card', tone && `tone-${tone}`)}>
      <div className="stat-ico">{icon}</div>
      <div className="stat-body"><span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div>
    </div>
  );
}

function ValidationBadges({ b, compact = false }) {
  return (
    <span className="validation-badges">
      {b.blockers > 0 ? <em className="vb blocker"><AlertTriangle size={12} />{b.blockers} 阻断</em> : <em className="vb ok"><CheckCircle2 size={12} />无阻断</em>}
      {b.warnings > 0 && <em className="vb warning"><Info size={12} />{b.warnings} 提示</em>}
    </span>
  );
}

export default function FinanceApp({ user, lastEvent, onLogout, refreshMe, toast }) {
  const [nav, setNav] = useState('queue');
  const [businesses, setBusinesses] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reviewId, setReviewId] = useState(null);
  const [reviewOrigin, setReviewOrigin] = useState('queue');
  const [settings, setSettings] = useState(null);
  const [savingForce, setSavingForce] = useState(false);
  const [allFilters, setAllFilters] = useState({ owner: '', q: '', minAmount: '', maxAmount: '', template: '', status: 'all', from: '', to: '' });
  const [selected, setSelected] = useState([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [lastBatch, setLastBatch] = useState(null);
  const [mobileQueue, setMobileQueue] = useState(false);

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const [b, t] = await Promise.all([api('/api/businesses?withIssues=1'), api('/api/templates')]);
      setBusinesses(b.businesses || []); setTemplates(t.templates || []); setError('');
    } catch (e) { setError(e.message); } finally { if (!silent) setLoading(false); }
  }, []);
  const loadSettings = useCallback(async () => {
    try { const r = await api('/api/finance/settings'); setSettings(r.settings); } catch (e) { /* ignore */ }
  }, []);
  useEffect(() => { loadData(); loadSettings(); }, []);
  useEffect(() => {
    if (!lastEvent) return;
    loadData({ silent: true });
  }, [lastEvent?.at, lastEvent?.type]);
  useEffect(() => {
    const t = setInterval(() => loadData({ silent: true }), 18000);
    return () => clearInterval(t);
  }, [loadData]);
  useEffect(() => { if (nav === 'settings') loadSettings(); }, [nav, loadSettings]);

  const pending = useMemo(() => businesses.filter((b) => b.status === 'pending_review').sort((a, b) => new Date(a.submitted_at || a.updated_at) - new Date(b.submitted_at || b.updated_at)), [businesses]);
  const approved = useMemo(() => businesses.filter((b) => b.status === 'approved'), [businesses]);
  const stats = useMemo(() => ({
    pending: pending.length, pendingAmount: pending.reduce((s, b) => s + Number(b.amount || 0), 0),
    blockers: pending.reduce((s, b) => s + (b.blockers || 0), 0), approved: approved.length,
    total: businesses.filter((b) => b.status !== 'voided').length,
  }), [pending, approved, businesses]);

  const openReview = (id, origin = 'queue') => {
    if (!id) return;
    setReviewId(id); setReviewOrigin(origin); setNav('review'); setMobileQueue(false);
  };

  const navItems = [
    { key: 'queue', label: '待审核队列', icon: <Inbox size={15} />, badge: pending.length },
    { key: 'all', label: '全部业务', icon: <ListChecks size={15} /> },
    { key: 'review', label: '财务审核台', icon: <FileSearch size={15} /> },
    { key: 'audit', label: '审计日志', icon: <ScrollText size={15} /> },
    { key: 'settings', label: '财务设置', icon: <Settings size={15} /> },
  ];

  const onNav = (key) => {
    if (key === 'review' && !reviewId) {
      const first = pending[0] || businesses[0];
      if (first) { openReview(first.id, 'queue'); return; }
    }
    setNav(key);
  };

  // 全部业务筛选
  const ownerOptions = useMemo(() => {
    const map = new Map();
    for (const b of businesses) if (b.owner_id) map.set(b.owner_id, b.owner_name);
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [businesses]);
  const filteredAll = useMemo(() => {
    let list = [...businesses];
    const f = allFilters;
    if (f.owner) list = list.filter((b) => b.owner_id === f.owner);
    if (f.status !== 'all') list = list.filter((b) => b.status === f.status);
    if (f.template) list = list.filter((b) => b.finance_template === f.template);
    if (f.minAmount !== '') list = list.filter((b) => Number(b.amount || 0) >= Number(f.minAmount));
    if (f.maxAmount !== '') list = list.filter((b) => Number(b.amount || 0) <= Number(f.maxAmount));
    const q = f.q.trim().toLowerCase();
    if (q) list = list.filter((b) => [b.contract_no, b.buyer_name, b.invoice_no, b.owner_name, b.business_no].some((v) => String(v || '').toLowerCase().includes(q)));
    if (f.from) list = list.filter((b) => (b.submitted_at || b.created_at || '').slice(0, 10) >= f.from);
    if (f.to) list = list.filter((b) => (b.submitted_at || b.created_at || '').slice(0, 10) <= f.to);
    list.sort((a, b) => new Date(b.submitted_at || b.updated_at) - new Date(a.submitted_at || a.updated_at));
    return list;
  }, [businesses, allFilters]);
  useEffect(() => { setSelected((ids) => ids.filter((id) => businesses.some((b) => b.id === id && b.status === 'approved'))); }, [businesses]);
  const selectableApproved = filteredAll.filter((b) => b.status === 'approved');
  const allSelected = selectableApproved.length > 0 && selectableApproved.every((b) => selected.includes(b.id));
  const toggleAll = () => setSelected(allSelected ? [] : selectableApproved.map((b) => b.id));
  const toggleOne = (id) => setSelected((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const runBatchExport = async () => {
    if (!selected.length) return;
    setBatchBusy(true); setLastBatch(null);
    try {
      const r = await api('/api/finance/export-batch', { method: 'POST', body: { businessIds: selected } });
      setLastBatch(r);
      if (r.skipped?.length) toast?.({ type: 'info', title: '部分业务未导出', message: `已跳过 ${r.skipped.length} 笔未审核/不存在的业务：${r.skipped.map((s) => s.reason).join('、')}` });
      await downloadFile(r.download_url, { fallbackName: r.file_name });
      toast?.({ type: 'success', title: '批量 ZIP 已开始下载', message: `${r.file_name} · ${r.business_count} 笔已审核业务 · SHA-256 ${r.sha256.slice(0, 12)}…` });
      loadData({ silent: true });
    } catch (e) {
      if (e.data?.error?.skipped) toast?.({ type: 'error', title: '没有可导出的业务', message: e.message + '：' + e.data.error.skipped.map((s) => `${s.business_no || s.id}（${s.reason}）`).join('、') });
      else toast?.({ type: 'error', title: '批量导出失败', message: e.message });
    } finally { setBatchBusy(false); }
  };

  const forcePw = Boolean(user.mustChangePassword);

  return (
    <div className="app-shell finance-shell">
      <TopBar
        user={user} navItems={navItems} activeNav={nav} onNav={onNav}
        businesses={businesses} currentBusinessId={reviewId} onSelectBusiness={(id) => openReview(id, 'queue')} onOpenBusiness={(id) => openReview(id, 'switcher')}
        notifTick={lastEvent?.at} onLogout={onLogout} onOpenProfile={() => setNav('settings')}
      />
      {forcePw && <FinancePasswordModal force mode="force" onLogout={onLogout} toast={toast} onChanged={async () => { await refreshMe(); await loadSettings(); await loadData({ silent: true }); }} />}

      {nav === 'queue' && (
        <div className="page finance-queue-page">
          <div className="page-head">
            <div><span className="eyebrow">FINANCE REVIEW QUEUE</span><h2>待审核队列</h2><p>所有业务员提交的待审核业务实时汇聚于此。登录为 <strong>Finance Department</strong> · 可跨业务员查看全部结汇资料，业务员之间严格隔离。</p></div>
            <div className="head-actions"><button type="button" className="btn btn-outline" onClick={() => loadData()} disabled={loading}><RefreshCw size={15} className={loading ? 'spin' : ''} />刷新队列</button></div>
          </div>
          <div className="stats-row">
            <StatCard icon={<Inbox size={20} />} label="待审核业务" value={pending.length} hint="业务员提交后实时出现" tone="amber" />
            <StatCard icon={<WalletCards size={20} />} label="待审核金额合计" value={fmtMoney(stats.pendingAmount, 'USD')} hint={`${pending.length} 笔业务 · 多币种按原值汇总`} tone="navy" />
            <StatCard icon={<AlertTriangle size={20} />} label="待处理阻断项" value={stats.blockers} hint="红色阻断项清零后方可审核导出" tone={stats.blockers ? 'red' : 'green'} />
            <StatCard icon={<BadgeCheck size={20} />} label="已审核通过" value={stats.approved} hint="可下载或批量导出 ZIP" tone="green" />
          </div>
          {error && <ErrorBanner error={error} onRetry={() => loadData()} />}
          <div className="card queue-card">
            {loading && businesses.length === 0 ? <div className="modal-loading"><Spinner size={22} />加载待审核队列…</div> : pending.length === 0 ? (
              <EmptyState icon={<CheckCircle2 size={30} />} title="待审核队列已清空" description="业务员提交新业务时会通过实时订阅自动出现在这里，并弹出提醒。" action={<button type="button" className="btn btn-outline" onClick={() => setNav('all')}>查看全部业务</button>} />
            ) : (
              <div className="table-wrap">
                <table className="data-table queue-table">
                  <thead><tr><th>业务员</th><th>客户 / 合同号</th><th>到账金额</th><th>财务抬头模板</th><th>提交时间</th><th>单证 / 版本</th><th>一致性校验</th><th></th></tr></thead>
                  <tbody>
                    {pending.map((b) => (
                      <tr key={b.id} className="clickable" onClick={() => openReview(b.id, 'queue')}>
                        <td>
                          <div className="sales-cell"><span className="mini-avatar"><UserRound size={14} /></span><div><strong>{b.owner_name}</strong><small>{b.owner_phone}</small><small>{b.owner_email}</small></div></div>
                        </td>
                        <td><strong>{b.buyer_name || '未填写买方'}</strong><small className="cell-sub"><code>{b.contract_no || '—'}</code> · {b.business_no}</small></td>
                        <td><strong className="amount-strong">{fmtMoney(b.amount, b.currency)}</strong><small className="cell-sub">到账 {fmtMoney(b.received_amount, b.currency)}</small></td>
                        <td><TemplatePill template={{ template_name: b.template_name, template_color: b.template_color, is_reserved: b.is_reserved }} showReserved /><small className="cell-sub">{b.finance_template}</small></td>
                        <td><span className="nowrap">{fmtDateTime(b.submitted_at)}</span><small className="cell-sub"><WaitBadge submittedAt={b.submitted_at} /></small></td>
                        <td><span className="doc-count-pill"><Layers size={13} />6 份单证</span><small className="cell-sub">共 {b.versions} 个版本</small></td>
                        <td><ValidationBadges b={b} /></td>
                        <td><button type="button" className="btn btn-primary btn-sm" onClick={(e) => { e.stopPropagation(); openReview(b.id, 'queue'); }}>进入审核台<ChevronRight size={15} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="queue-foot-note"><Info size={14} />财务账号不可注册、不可被业务员冒用；登录需账号名严格等于 “Finance Department” 且密码哈希匹配。业务员提交、撤回、财务修改与审核结果均通过实时订阅同步。</div>
        </div>
      )}

      {nav === 'all' && (
        <div className="page finance-all-page">
          <div className="page-head">
            <div><span className="eyebrow">ALL BUSINESSES</span><h2>全部业务</h2><p>按业务员、客户、金额、抬头、状态、日期范围筛选全部业务；勾选已审核通过的多个业务可批量导出 ZIP。</p></div>
            <div className="head-actions">
              <button type="button" className="btn btn-outline" onClick={() => loadData()} disabled={loading}><RefreshCw size={15} className={loading ? 'spin' : ''} />刷新</button>
              <button type="button" className="btn btn-primary" onClick={runBatchExport} disabled={batchBusy || selected.length === 0}><FolderArchive size={16} />{batchBusy ? '打包中…' : `批量导出 ZIP${selected.length ? `（${selected.length}）` : ''}`}</button>
            </div>
          </div>
          {lastBatch && (
            <div className="batch-result-card"><FolderCheck size={18} /><div><strong>最近一次批量导出：{lastBatch.file_name}</strong><span>{lastBatch.business_count} 笔业务 · {lastBatch.sha256.slice(0, 20)}…</span></div><button type="button" className="btn btn-outline btn-sm" onClick={() => downloadFile(lastBatch.download_url, { fallbackName: lastBatch.file_name }).catch((e) => toast?.({ type: 'error', title: '下载失败', message: e.message }))}><Download size={14} />重新下载</button></div>
          )}
          <div className="filter-bar all-filters">
            <Field label="业务员"><select value={allFilters.owner} onChange={(e) => setAllFilters((f) => ({ ...f, owner: e.target.value }))}><option value="">全部业务员</option>{ownerOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
            <Field label="客户 / 合同号 / 发票号"><input value={allFilters.q} onChange={(e) => setAllFilters((f) => ({ ...f, q: e.target.value }))} placeholder="搜索…" /></Field>
            <Field label="最小金额"><input inputMode="decimal" value={allFilters.minAmount} onChange={(e) => setAllFilters((f) => ({ ...f, minAmount: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="0" /></Field>
            <Field label="最大金额"><input inputMode="decimal" value={allFilters.maxAmount} onChange={(e) => setAllFilters((f) => ({ ...f, maxAmount: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="不限" /></Field>
            <Field label="财务抬头模板"><select value={allFilters.template} onChange={(e) => setAllFilters((f) => ({ ...f, template: e.target.value }))}><option value="">全部模板</option>{templates.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
            <Field label="业务状态"><select value={allFilters.status} onChange={(e) => setAllFilters((f) => ({ ...f, status: e.target.value }))}><option value="all">全部状态</option><option value="pending_review">待财务审核</option><option value="returned">财务已打回</option><option value="approved">审核通过</option><option value="draft">草稿</option><option value="voided">已作废</option></select></Field>
            <Field label="提交开始日期"><input type="date" value={allFilters.from} onChange={(e) => setAllFilters((f) => ({ ...f, from: e.target.value }))} /></Field>
            <Field label="提交结束日期"><input type="date" value={allFilters.to} onChange={(e) => setAllFilters((f) => ({ ...f, to: e.target.value }))} /></Field>
            <div className="filter-actions"><button type="button" className="btn btn-ghost" onClick={() => setAllFilters({ owner: '', q: '', minAmount: '', maxAmount: '', template: '', status: 'all', from: '', to: '' })}>重置筛选</button></div>
          </div>
          <div className="stat-strip compact">
            <div className="stat-mini"><span>筛选结果</span><strong>{filteredAll.length}</strong></div>
            <div className="stat-mini"><span>已审核通过</span><strong>{selectableApproved.length}</strong></div>
            <div className="stat-mini"><span>已勾选</span><strong>{selected.length}</strong></div>
            <div className="stat-mini"><span>待审核</span><strong>{filteredAll.filter((b) => b.status === 'pending_review').length}</strong></div>
            <div className="stat-mini"><span>已打回</span><strong>{filteredAll.filter((b) => b.status === 'returned').length}</strong></div>
            <div className="stat-mini"><span>已作废</span><strong>{filteredAll.filter((b) => b.status === 'voided').length}</strong></div>
          </div>
          {error && <ErrorBanner error={error} onRetry={() => loadData()} />}
          <div className="card">
            {loading && businesses.length === 0 ? <div className="modal-loading"><Spinner size={22} />加载业务列表…</div> : filteredAll.length === 0 ? <EmptyState icon={<Filter size={26} />} title="没有符合条件的业务" description="调整筛选条件后再试" /> : (
              <div className="table-wrap">
                <table className="data-table all-biz-table">
                  <thead><tr>
                    <th style={{ width: 44 }}><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="全选已审核通过业务" title="全选已审核通过的筛选结果" /></th>
                    <th>业务 / 合同号</th><th>业务员</th><th>客户</th><th>金额</th><th>财务抬头模板</th><th>状态</th><th>校验</th><th>提交时间</th><th></th>
                  </tr></thead>
                  <tbody>
                    {filteredAll.map((b) => (
                      <tr key={b.id} className="clickable" onClick={() => openReview(b.id, 'all')}>
                        <td onClick={(e) => e.stopPropagation()}>{b.status === 'approved' ? <input type="checkbox" checked={selected.includes(b.id)} onChange={() => toggleOne(b.id)} aria-label={`选择 ${b.contract_no}`} /> : <span className="dash">—</span>}</td>
                        <td><strong>{b.contract_no || '—'}</strong><small className="cell-sub">{b.business_no}{b.export_file_name ? ' · 已导出' : ''}</small></td>
                        <td><strong>{b.owner_name}</strong><small className="cell-sub">{b.owner_phone}</small></td>
                        <td>{b.buyer_name || '—'}<small className="cell-sub">{b.buyer_phone}</small></td>
                        <td><strong>{fmtMoney(b.amount, b.currency)}</strong><small className="cell-sub">到账 {fmtMoney(b.received_amount, b.currency)}</small></td>
                        <td><TemplatePill template={{ template_name: b.template_name, template_color: b.template_color, is_reserved: b.is_reserved }} showReserved /></td>
                        <td><StatusBadge status={b.status} />{b.status === 'voided' && b.void_reason && <small className="cell-sub" title={b.void_reason}>原因：{b.void_reason.slice(0, 14)}…</small>}</td>
                        <td><ValidationBadges b={b} /></td>
                        <td><span className="nowrap">{fmtDateTime(b.submitted_at || b.created_at)}</span></td>
                        <td><button type="button" className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); openReview(b.id, 'all'); }}>查看<ChevronRight size={15} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="subtle-note"><Info size={13} />仅“已审核通过”的业务可勾选批量导出；待审核业务需先逐笔进入财务审核台完成逐份核对、解决阻断项并审核通过。</p>
        </div>
      )}

      {nav === 'review' && (
        reviewId ? <FinanceReview
          user={user} initialBusinessId={reviewId} businesses={businesses} templates={templates} lastEvent={lastEvent}
          onSelectBusiness={(id) => { setReviewId(id); }} onDataChanged={async () => { await loadData({ silent: true }); }}
          toast={toast} origin={reviewOrigin}
        /> : (
          <div className="page"><EmptyState icon={<FileSearch size={28} />} title="请选择一笔业务进入财务审核台" description="可从待审核队列或全部业务中点击进入。" action={<button type="button" className="btn btn-primary" onClick={() => setNav('queue')}>返回待审核队列</button>} /></div>
        )
      )}

      {nav === 'audit' && <AuditLogView />}

      {nav === 'settings' && (
        <div className="page finance-settings-page">
          <div className="page-head"><div><span className="eyebrow">FINANCE SETTINGS</span><h2>财务设置</h2><p>财务固定账号名不可修改；可修改密码、配置是否强制首次修改初始密码。</p></div></div>
          <div className="settings-grid">
            <div className="card settings-card">
              <div className="settings-card-head"><div className="settings-ico"><Building2 size={20} /></div><div><h3>财务账号</h3><p>固定账号 · 不可注册 · 不可改名</p></div></div>
              <div className="settings-account-box"><span className="acc-label">账号名称</span><strong>Finance Department</strong><span className="lock-tag"><LockKeyhole size={12} />账号名称不可修改</span></div>
              <div className="settings-row"><div><strong>首次使用初始密码强制修改</strong><small>默认开启。开启时，财务首次使用初始密码登录后必须先修改密码，未修改前仅可查看、不可审核/修改/导出；关闭后可用于演示。</small></div>
                <button type="button" className={cls('switch', settings?.forceChangeInitial && 'on')} onClick={async () => {
                  if (!settings) return;
                  setSavingForce(true);
                  try {
                    const r = await api('/api/finance/settings', { method: 'PATCH', body: { forceChangeInitial: !settings.forceChangeInitial } });
                    toast?.({ type: 'success', title: r.message });
                    await loadSettings(); await refreshMe();
                  } catch (e) { toast?.({ type: 'error', title: '设置失败', message: e.message }); } finally { setSavingForce(false); }
                }} disabled={savingForce || forcePw} aria-label="切换首次强制修改密码"><span /></button>
              </div>
              <div className="settings-meta-list">
                <div><span>账号状态</span><strong className="ok-text"><CheckCircle2 size={13} />正常启用</strong></div>
                <div><span>密码强度策略</span><strong>至少 10 位 · 大小写 + 数字 + 特殊符号</strong></div>
                <div><span>最近修改密码</span><strong>{settings?.passwordChangedAt ? fmtDateTime(settings.passwordChangedAt) : '—'}</strong></div>
              </div>
              {forcePw && <InfoBanner tone="warn" className="small">当前仍使用初始密码，已进入强制修改流程；修改后方可进行审核与导出。</InfoBanner>}
            </div>
            <div className="card settings-card">
              <div className="settings-card-head"><div className="settings-ico copper"><KeyRound size={20} /></div><div><h3>修改财务密码</h3><p>需验证旧密码 · 旧密码立即失效</p></div></div>
              <InlineFinancePasswordForm toast={toast} onChanged={async () => { await loadSettings(); await refreshMe(); }} disabled={forcePw} />
              <div className="settings-policy">
                <strong><ShieldCheck size={15} />安全说明</strong>
                <ul>
                  <li>密码一律经 bcrypt 加盐哈希存储与校验，任何接口不会回显密码。</li>
                  <li>修改成功后，旧密码立即失效，该财务账号的其他终端会话被注销。</li>
                  <li>修改动作写入审计日志（操作人、角色、时间、IP、设备、是否首次强制修改）。</li>
                  <li>登录账号名称不可修改，始终为 Finance Department；业务员无法注册或冒用财务账号。</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function WaitBadge({ submittedAt }) {
  if (!submittedAt) return null;
  const days = Math.floor((Date.now() - new Date(submittedAt).getTime()) / 86400000);
  if (days <= 0) return <span className="wait-badge"><Timer size={11} />今日提交</span>;
  return <span className={cls('wait-badge', days >= 3 && 'overdue')}><Timer size={11} />已等待 {days} 天</span>;
}

function InlineFinancePasswordForm({ toast, onChanged, disabled }) {
  const [oldPassword, setOldPassword] = useState(''); const [newPassword, setNewPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false); const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setError('');
    if (!oldPassword) return setError('请输入旧密码');
    if (!STRONG_CHECKS.every(([, fn]) => fn(newPassword))) return setError('新密码必须至少 10 位，且同时包含大写字母、小写字母、数字和特殊符号');
    if (newPassword !== confirm) return setError('两次输入的新密码不一致');
    if (newPassword === oldPassword) return setError('新密码不能与旧密码相同');
    setSaving(true);
    try {
      const r = await api('/api/finance/password', { method: 'POST', body: { oldPassword, newPassword } });
      setOldPassword(''); setNewPassword(''); setConfirm('');
      toast?.({ type: 'success', title: '财务密码已更新', message: r.message });
      await onChanged?.();
    } catch (e2) { setError(e2.message); } finally { setSaving(false); }
  };
  return (
    <form className="inline-pw-form" onSubmit={submit}>
      {disabled && <InfoBanner tone="warn" className="small">请先完成上方强制修改初始密码流程。</InfoBanner>}
      {error && <ErrorBanner error={error} />}
      <Field label="旧密码" required><div className="input-icon"><LockKeyhole size={16} /><input type={show ? 'text' : 'password'} value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} autoComplete="current-password" placeholder="验证旧密码" /><button type="button" className="pw-toggle" onClick={() => setShow((v) => !v)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></Field>
      <div className="form-grid-2">
        <Field label="新密码" required><input type={show ? 'text' : 'password'} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" placeholder="至少 10 位强密码" /></Field>
        <Field label="确认新密码" required><input type={show ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" placeholder="再次输入" /></Field>
      </div>
      <div className="pw-strength-grid">{STRONG_CHECKS.map(([label, fn]) => { const ok = fn(newPassword); return <span key={label} className={cls('pw-check', ok && 'ok')}>{ok ? <CheckCircle2 size={14} /> : <X size={14} />}{label}</span>; })}</div>
      <button type="submit" className="btn btn-primary" disabled={saving || disabled}>{saving ? <Spinner size={15} /> : <KeyRound size={15} />}更新财务密码</button>
    </form>
  );
}
