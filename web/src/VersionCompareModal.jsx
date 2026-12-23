import React, { useEffect, useMemo, useState } from 'react';
import {
  GitCompareArrows, History, ArrowRight, FileText, FileSignature, BadgeCheck, ClipboardCheck, Ship, Package, UserRound, RefreshCw, AlertCircle,
} from 'lucide-react';
import { api, fmtDateTime, DOC_META, DOC_ORDER, ROLE_LABEL } from './api.js';
import { Modal, Spinner, EmptyState, cls, ErrorBanner } from './ui.jsx';

const DOC_ICONS = {
  invoice: FileText, contract: FileSignature, commitment: BadgeCheck, confirmation: ClipboardCheck, bill_of_lading: Ship, packing_list: Package,
};
const CHANGE_LABEL = {
  initial: '初始版本', finance_edit: '财务修改', retemplate: '切换抬头模板', final_account: '确认最终收款账号', set_active: '模板绑定', draft: '草稿保存',
};
const IGNORE_KEYS = new Set(['template_code', 'template_name', 'final_receipt_account']);

export default function VersionCompareModal({ businessId, initialDoc = 'invoice', onClose, toast }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [versions, setVersions] = useState([]);
  const [activeDoc, setActiveDoc] = useState(initialDoc);
  const [vA, setVA] = useState('');
  const [vB, setVB] = useState('');
  const [detailA, setDetailA] = useState(null);
  const [detailB, setDetailB] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const load = async () => {
    setLoading(true); setError('');
    try {
      const r = await api(`/api/businesses/${businessId}/versions`);
      setVersions(r.versions || []);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [businessId]);

  const docVersions = useMemo(() => versions.filter((v) => v.doc_type === activeDoc).sort((a, b) => b.version_no - a.version_no), [versions, activeDoc]);
  const docCounts = useMemo(() => {
    const map = {};
    for (const v of versions) map[v.doc_type] = (map[v.doc_type] || 0) + 1;
    return map;
  }, [versions]);
  const latestByDoc = useMemo(() => {
    const map = {};
    for (const v of versions) if (!map[v.doc_type] || v.version_no > map[v.doc_type].version_no) map[v.doc_type] = v;
    return map;
  }, [versions]);

  const selectDoc = (dt) => {
    setActiveDoc(dt); setVA(''); setVB(''); setDetailA(null); setDetailB(null);
  };
  useEffect(() => {
    if (!docVersions.length) { setVA(''); setVB(''); return; }
    const latest = docVersions[0];
    const prev = docVersions[1];
    if (prev) { setVA(prev.id); setVB(latest.id); } else { setVA(latest.id); setVB(latest.id); }
  }, [activeDoc, versions.length]);

  useEffect(() => {
    let cancelled = false;
    if (!vA || !vB) { setDetailA(null); setDetailB(null); return undefined; }
    setLoadingDetail(true);
    Promise.all([api(`/api/versions/${vA}`), api(`/api/versions/${vB}`)]).then(([a, b]) => {
      if (cancelled) return;
      setDetailA(a.version); setDetailB(b.version);
    }).catch((e) => { if (!cancelled) toast?.({ type: 'error', title: '版本详情加载失败', message: e.message }); })
      .finally(() => { if (!cancelled) setLoadingDetail(false); });
    return () => { cancelled = true; };
  }, [vA, vB]);

  const diffs = useMemo(() => {
    if (!detailA || !detailB) return [];
    const fa = detailA.field_values || {}; const fb = detailB.field_values || {};
    const labels = { ...(detailA.labels || {}), ...(detailB.labels || {}) };
    const keys = Array.from(new Set([...Object.keys(fa), ...Object.keys(fb)])).filter((k) => !IGNORE_KEYS.has(k));
    return keys.filter((k) => String(fa[k] ?? '') !== String(fb[k] ?? '')).map((k) => ({
      token: k, label: labels[k] || k, before: fa[k] ?? '', after: fb[k] ?? '',
    }));
  }, [detailA, detailB]);

  const renderVersion = (label, v) => (
    <div className="cmp-version">
      <div className="cmp-version-head">
        <span className="cmp-version-tag">{label}</span>
        <strong>v{v.version_no}</strong>
        <span className={cls('cmp-change-badge', v.change_type)}>{CHANGE_LABEL[v.change_type] || v.change_type}</span>
      </div>
      <div className="cmp-version-meta">
        <span><UserRound size={13} />{v.created_by_name || '系统'}（{ROLE_LABEL[v.created_by_role] || v.created_by_role || '系统'}）</span>
        <span>{fmtDateTime(v.created_at)}</span>
      </div>
      {v.comment && <p className="cmp-version-comment">{v.comment}</p>}
      <div className="cmp-changed">
        {(v.changed_fields || []).length === 0 && <small>无字段级变更记录</small>}
        {(v.changed_fields || []).slice(0, 8).map((c) => (
          <div key={c.token} className="cmp-changed-row">
            <span>{c.label || c.token}</span>
            <code title={String(c.before)}>{String(c.before ?? '').slice(0, 26) || '∅'}</code>
            <ArrowRight size={12} />
            <code title={String(c.after)}>{String(c.after ?? '').slice(0, 26) || '∅'}</code>
          </div>
        ))}
        {(v.changed_fields || []).length > 8 && <small>另有 {v.changed_fields.length - 8} 项字段变更…</small>}
      </div>
    </div>
  );

  return (
    <Modal open onClose={onClose} size="xl" title="版本记录与差异对比" subtitle="所有财务修改、抬头切换、最终账号确认均生成不可变版本；选择任意两个版本对比字段差异"
      className="version-modal">
      {loading ? <div className="modal-loading"><Spinner size={22} />正在加载版本记录…</div> : error ? <ErrorBanner error={error} onRetry={load} /> : (
        <div className="version-compare-layout">
          <aside className="vc-docs">
            <div className="vc-side-title"><History size={15} />单证版本</div>
            {DOC_ORDER.map((dt) => {
              const Icon = DOC_ICONS[dt]; const last = latestByDoc[dt];
              return (
                <button type="button" key={dt} className={cls('vc-doc-btn', activeDoc === dt && 'active')} onClick={() => selectDoc(dt)}>
                  <Icon size={16} />
                  <span><strong>{DOC_META[dt].label}</strong><small>{docCounts[dt] ? `${docCounts[dt]} 个版本 · 当前 v${last?.version_no}` : '暂无版本'}</small></span>
                </button>
              );
            })}
            <div className="vc-side-note"><GitCompareArrows size={14} />版本快照保存完整上下文；查看历史版本不修改当前审核状态。</div>
          </aside>
          <main className="vc-main">
            {!docVersions.length ? <EmptyState title="该单证暂无版本记录" /> : (
              <>
                <div className="vc-selectors">
                  <label><span>基准版本 A</span>
                    <select value={vA} onChange={(e) => setVA(e.target.value)}>
                      {docVersions.map((v) => <option key={v.id} value={v.id}>v{v.version_no} · {CHANGE_LABEL[v.change_type] || v.change_type} · {fmtDateTime(v.created_at)}</option>)}
                    </select>
                  </label>
                  <ArrowRight size={18} />
                  <label><span>对比版本 B（当前查看）</span>
                    <select value={vB} onChange={(e) => setVB(e.target.value)}>
                      {docVersions.map((v) => <option key={v.id} value={v.id}>v{v.version_no} · {CHANGE_LABEL[v.change_type] || v.change_type} · {fmtDateTime(v.created_at)}</option>)}
                    </select>
                  </label>
                  {docVersions.length === 1 && <em className="vc-hint">仅有一个版本（初始版本），暂无历史版本可对比</em>}
                </div>
                {loadingDetail ? <div className="modal-loading"><Spinner size={20} />读取版本快照…</div> : detailA && detailB ? (
                  <>
                    <div className="vc-versions-grid">{renderVersion('A 基准', detailA)}{renderVersion('B 对比', detailB)}</div>
                    <div className="vc-diff-head"><GitCompareArrows size={16} /><strong>字段差异</strong><span>{diffs.length ? `${diffs.length} 个字段发生变化` : '两个版本的字段内容完全一致'}</span></div>
                    {diffs.length === 0 ? <EmptyState compact title="无字段差异" description="两个所选版本的套填数据相同" /> : (
                      <div className="table-wrap">
                        <table className="data-table diff-table">
                          <thead><tr><th style={{ width: '22%' }}>字段</th><th style={{ width: '9%' }}>占位符</th><th>版本 A（修改前）</th><th>版本 B（修改后）</th></tr></thead>
                          <tbody>
                            {diffs.map((d) => (
                              <tr key={d.token}>
                                <td><strong>{d.label}</strong></td>
                                <td><code>{d.token}</code></td>
                                <td><span className="diff-before">{d.before === '' ? '（空）' : String(d.before)}</span></td>
                                <td><span className="diff-after">{d.after === '' ? '（空）' : String(d.after)}</span></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                ) : <div className="modal-loading"><Spinner size={20} />请选择要对比的版本…</div>}
              </>
            )}
          </main>
        </div>
      )}
    </Modal>
  );
}
