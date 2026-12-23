import React, { useEffect, useMemo, useState } from 'react';
import {
  ScrollText, Search, RefreshCw, ChevronDown, ChevronRight, UserRound, Clock3, Globe2, MonitorSmartphone,
  ShieldAlert, LogIn, UserPlus, FilePlus2, FilePenLine, Send, Undo2, BadgeCheck, Download, Ban, Trash2, KeyRound, Settings2, Eye, Filter, Database,
} from 'lucide-react';
import { api, fmtDateTime, ROLE_LABEL } from './api.js';
import { Modal, Spinner, EmptyState, ErrorBanner, cls, Field } from './ui.jsx';

export const ACTION_LABELS = {
  register: '业务员注册', login: '登录成功', login_failed: '登录失败', account_locked: '连续失败锁定', login_locked: '锁定期间尝试登录',
  logout: '退出登录', password_change: '业务员修改密码', password_change_failed: '修改密码失败（旧密码错误）',
  profile_update: '更新个人资料', finance_password_change: '财务修改密码', finance_password_change_failed: '财务修改密码失败',
  finance_password_reset: '管理员重置财务密码', finance_settings_update: '财务设置修改', finance_account_update: '财务账号维护',
  sales_password_reset: '管理员重置业务员密码', sales_disable: '禁用业务员', sales_enable: '启用业务员',
  business_create: '新建草稿业务', business_update: '保存草稿', business_delete: '删除草稿', business_submit: '提交财务审核',
  business_withdraw: '撤回审核', business_void: '标记业务作废', business_return: '财务打回业务', finance_manual_edit: '财务手动修改业务资料', finance_approve: '财务审核通过', finance_edit: '财务修改字段',
  retemplate: '切换财务抬头模板', template_switch: '切换财务抬头模板', final_account_select: '确认最终收款账号', review_check: '逐份核对勾选',
  finance_export_zip: '导出整套 ZIP', finance_export_batch: '批量导出 ZIP', finance_download_document: '下载单证 PDF', finance_download_zip: '下载整套 ZIP',
  finance_download_batch: '下载批量 ZIP', sales_download_document: '业务员下载单证', sales_download_zip: '业务员下载 ZIP', download_export: '下载导出文件',
  attachment_upload: '上传附件', attachment_delete: '删除附件', ocr_recognize: 'OCR 识别水单', unauthorized_access: '越权访问被拒绝',
  backup_export: '备份导出', backup_import: '恢复导入', template_upload: '上传模板', template_bind: '设为当前模板', template_rollback: '回滚模板版本',
  template_update: '修改模板配置', company_profile_update: '修改公司资料', company_logo_update: '更新公司 LOGO', oauth_denied: 'GitHub 授权被拒绝',
};

const ACTION_TONE = {
  login_failed: 'warn', account_locked: 'danger', login_locked: 'warn', unauthorized_access: 'danger', business_void: 'danger',
  business_return: 'amber', finance_manual_edit: 'amber', business_delete: 'warn', finance_approve: 'success', business_submit: 'info', finance_edit: 'amber', backup_import: 'amber', backup_export: 'amber',
  finance_password_change: 'success', finance_password_reset: 'amber', sales_password_reset: 'amber', template_switch: 'violet', retemplate: 'violet',
};
const ACTION_ICONS = {
  login: LogIn, register: UserPlus, business_submit: Send, business_withdraw: Undo2, business_return: Undo2, finance_manual_edit: FilePenLine, finance_approve: BadgeCheck, finance_edit: FilePenLine,
  finance_export_zip: Download, business_void: Ban, business_delete: Trash2, password_change: KeyRound, finance_password_change: KeyRound,
  unauthorized_access: ShieldAlert, backup_export: Database, backup_import: Database,
};

export function AuditTimeline({ logs = [], compact = false }) {
  if (!logs.length) return <EmptyState compact title="暂无审计记录" description="该业务的操作记录会实时出现在这里" icon={<ScrollText size={22} />} />;
  return (
    <div className={cls('audit-timeline', compact && 'compact')}>
      {logs.map((l) => {
        const Icon = ACTION_ICONS[l.action] || ScrollText;
        const tone = ACTION_TONE[l.action] || 'default';
        return (
          <div key={l.id} className={cls('audit-item', `tone-${tone}`)}>
            <div className="audit-rail"><span className="audit-ico"><Icon size={14} /></span></div>
            <div className="audit-card">
              <div className="audit-head">
                <strong>{ACTION_LABELS[l.action] || l.action}</strong>
                <span className="audit-time"><Clock3 size={12} />{fmtDateTime(l.created_at)}</span>
              </div>
              <div className="audit-meta">
                <span><UserRound size={12} />{l.actor_name || '系统'} · {ROLE_LABEL[l.actor_role] || l.actor_role || '系统'}</span>
                {l.ip && <span><Globe2 size={12} />{l.ip}</span>}
                {!compact && l.user_agent && <span className="ua" title={l.user_agent}><MonitorSmartphone size={12} />{l.user_agent.slice(0, 48)}</span>}
              </div>
              {l.detail && Object.keys(l.detail).length > 0 && (
                <div className="audit-detail">
                  {Object.entries(l.detail).slice(0, 8).map(([k, v]) => (
                    <span key={k}><em>{k}</em>{typeof v === 'object' ? JSON.stringify(v).slice(0, 120) : String(v).slice(0, 160)}</span>
                  ))}
                </div>
              )}
              {(l.before_json || l.after_json) && (
                <details className="audit-diff">
                  <summary>查看修改前后字段对比</summary>
                  <div className="audit-diff-grid">
                    <div><label>修改前</label><pre>{JSON.stringify(l.before_json, null, 2)}</pre></div>
                    <div><label>修改后</label><pre>{JSON.stringify(l.after_json, null, 2)}</pre></div>
                  </div>
                </details>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function BusinessAuditModal({ businessId, onClose }) {
  const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [logs, setLogs] = useState([]);
  const load = async () => {
    setLoading(true); setError('');
    try { const r = await api(`/api/businesses/${businessId}/audit`); setLogs(r.logs || []); }
    catch (e) { setError(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [businessId]);
  return (
    <Modal open onClose={onClose} size="lg" title="业务审计日志" subtitle="登录、提交、财务修改、审核、导出、下载、作废等全部操作留痕（含操作人、角色、IP、设备与字段对比）">
      {loading ? <div className="modal-loading"><Spinner />加载审计日志…</div> : error ? <ErrorBanner error={error} onRetry={load} /> : <AuditTimeline logs={logs} />}
    </Modal>
  );
}

export function AuditLogView() {
  const [logs, setLogs] = useState([]); const [actions, setActions] = useState([]);
  const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const [filters, setFilters] = useState({ action: '', q: '', from: '', to: '', limit: '300' });
  const [expanded, setExpanded] = useState(null);
  const load = async (f = filters) => {
    setLoading(true); setError('');
    try {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(f)) if (v) qs.set(k, v);
      const r = await api(`/api/audit?${qs.toString()}`);
      setLogs(r.logs || []); setActions(r.actions || []);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load({ action: '', q: '', from: '', to: '', limit: '300' }); }, []);
  const setF = (k, v) => setFilters((f) => ({ ...f, [k]: v }));
  const stats = useMemo(() => {
    const map = {};
    for (const l of logs) map[l.action] = (map[l.action] || 0) + 1;
    return map;
  }, [logs]);
  return (
    <div className="page audit-page">
      <div className="page-head">
        <div><span className="eyebrow">AUDIT TRAIL</span><h2>全量审计日志</h2><p>所有登录、失败锁定、跨业务员越权拒绝、提交、撤回、财务修改、审核、导出、作废、备份恢复与模板操作均可追溯。</p></div>
        <button type="button" className="btn btn-outline" onClick={() => load()} disabled={loading}><RefreshCw size={15} className={loading ? 'spin' : ''} />刷新</button>
      </div>
      <div className="filter-bar audit-filters">
        <Field label="操作类型">
          <select value={filters.action} onChange={(e) => setF('action', e.target.value)}>
            <option value="">全部类型</option>
            {actions.map((a) => <option key={a} value={a}>{ACTION_LABELS[a] || a}</option>)}
          </select>
        </Field>
        <Field label="关键词（操作人 / IP / 详情）"><input value={filters.q} onChange={(e) => setF('q', e.target.value)} placeholder="如 leila、WKJEAN、finance_edit…" onKeyDown={(e) => { if (e.key === 'Enter') load(); }} /></Field>
        <Field label="开始日期"><input type="date" value={filters.from} onChange={(e) => setF('from', e.target.value)} /></Field>
        <Field label="结束日期"><input type="date" value={filters.to} onChange={(e) => setF('to', e.target.value)} /></Field>
        <div className="filter-actions"><button type="button" className="btn btn-primary" onClick={() => load()} disabled={loading}><Search size={15} />查询</button><button type="button" className="btn btn-ghost" onClick={() => { const f = { action: '', q: '', from: '', to: '', limit: '300' }; setFilters(f); load(f); }}>重置</button></div>
      </div>
      <div className="stat-strip compact">
        <div className="stat-mini"><span>当前结果</span><strong>{logs.length}</strong></div>
        {Object.entries(stats).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([a, n]) => <div className="stat-mini" key={a}><span>{ACTION_LABELS[a] || a}</span><strong>{n}</strong></div>)}
      </div>
      {error && <ErrorBanner error={error} onRetry={() => load()} />}
      <div className="card audit-table-card">
        {loading ? <div className="modal-loading"><Spinner />加载审计日志…</div> : logs.length === 0 ? <EmptyState title="没有匹配的审计记录" description="调整筛选条件后重试" /> : (
          <div className="table-wrap">
            <table className="data-table audit-table">
              <thead><tr><th style={{ width: 42 }}></th><th>时间</th><th>操作人 / 角色</th><th>操作类型</th><th>对象</th><th>IP / 设备</th><th>摘要</th></tr></thead>
              <tbody>
                {logs.map((l) => (
                  <React.Fragment key={l.id}>
                    <tr className={cls('clickable', expanded === l.id && 'expanded')} onClick={() => setExpanded(expanded === l.id ? null : l.id)}>
                      <td>{expanded === l.id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</td>
                      <td className="nowrap">{fmtDateTime(l.created_at)}</td>
                      <td><strong>{l.actor_name || '系统'}</strong><small className="cell-sub">{ROLE_LABEL[l.actor_role] || l.actor_role || '系统'}</small></td>
                      <td><span className={cls('action-pill', `tone-${ACTION_TONE[l.action] || 'default'}`)}>{ACTION_LABELS[l.action] || l.action}</span></td>
                      <td><code>{l.target_type || '—'}</code>{l.business_id && <small className="cell-sub">{l.business_id}</small>}</td>
                      <td><small>{l.ip || '—'}</small><small className="cell-sub ua-clip" title={l.user_agent || ''}>{l.user_agent || ''}</small></td>
                      <td><span className="audit-summary">{[l.detail?.contract_no, l.detail?.doc_label, l.detail?.file_name, l.detail?.template, l.detail?.reason].filter(Boolean).join(' · ') || '—'}</span></td>
                    </tr>
                    {expanded === l.id && (
                      <tr className="audit-expand-row"><td colSpan={7}>
                        <div className="audit-expand">
                          <div><label>详情 detail</label><pre>{JSON.stringify(l.detail, null, 2)}</pre></div>
                          <div><label>修改前 before</label><pre>{JSON.stringify(l.before_json, null, 2)}</pre></div>
                          <div><label>修改后 after</label><pre>{JSON.stringify(l.after_json, null, 2)}</pre></div>
                          <div><label>请求信息</label><pre>{JSON.stringify({ ip: l.ip, user_agent: l.user_agent, target_type: l.target_type, target_id: l.target_id, business_id: l.business_id, owner_id: l.owner_id }, null, 2)}</pre></div>
                        </div>
                      </td></tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
