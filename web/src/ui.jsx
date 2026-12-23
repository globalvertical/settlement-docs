import React, { useEffect, useRef, useState } from 'react';
import { X, Check, Copy, AlertTriangle, Info, CircleAlert, ChevronDown, ChevronRight, Loader2, ShieldCheck, Inbox } from 'lucide-react';
import { STATUS_LABEL } from './api.js';

export function cls(...a) { return a.filter(Boolean).join(' '); }

export function Spinner({ size = 16, className = '' }) {
  return <Loader2 size={size} className={cls('spin', className)} />;
}

export function Modal({ open, title, subtitle, onClose, children, footer, size = 'md', closable = true, className = '' }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && closable && onClose) onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose, closable]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && closable && onClose) onClose(); }}>
      <div className={cls('modal-card', `modal-${size}`, className)} role="dialog" aria-modal="true">
        {(title || closable) && (
          <div className="modal-head">
            <div>
              {title && <h3>{title}</h3>}
              {subtitle && <p className="modal-sub">{subtitle}</p>}
            </div>
            {closable && <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button>}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, required, error, hint, children, className = '', span = 1 }) {
  return (
    <label className={cls('field', error && 'has-error', className)} style={span ? { gridColumn: `span ${span}` } : undefined}>
      <span className="field-label">{label}{required && <i className="req">*</i>}</span>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function StatusBadge({ status, label }) {
  const text = label || STATUS_LABEL[status] || status;
  return <span className={cls('status-badge', `status-${status}`)}><i />{text}</span>;
}

export function TemplatePill({ template, small = false, showReserved = false }) {
  if (!template) return <span className="tpl-pill muted">未选择模板</span>;
  const color = template.template_color || template.color || '#64748b';
  const name = template.template_name || template.name;
  return (
    <span className={cls('tpl-pill', small && 'sm')} title={name} style={{ '--tpl': color }}>
      <span className="tpl-dot" style={{ background: color }} />
      <span className="tpl-name">{name}</span>
      {showReserved && (template.is_reserved || template.isReserved) && <em>预留</em>}
    </span>
  );
}

export function ErrorBanner({ error, onRetry, className = '' }) {
  if (!error) return null;
  const msg = typeof error === 'string' ? error : error.message || '操作失败';
  return (
    <div className={cls('banner banner-error', className)}>
      <CircleAlert size={16} />
      <span>{msg}</span>
      {onRetry && <button type="button" className="text-btn" onClick={onRetry}>重试</button>}
    </div>
  );
}
export function InfoBanner({ children, tone = 'info', className = '' }) {
  return <div className={cls('banner', `banner-${tone}`, className)}>{tone === 'warn' ? <AlertTriangle size={16} /> : <Info size={16} />}<div>{children}</div></div>;
}

export function Section({ title, icon, subtitle, defaultOpen = true, right, children, className = '', open: openProp, onToggle, id }) {
  const [internal, setInternal] = useState(defaultOpen);
  const open = openProp === undefined ? internal : openProp;
  const toggle = () => { if (onToggle) onToggle(!open); else setInternal(!open); };
  return (
    <section className={cls('section-card', open && 'open', className)} id={id}>
      <button type="button" className="section-head" onClick={toggle} aria-expanded={open}>
        <span className="section-chevron">{open ? <ChevronDown size={17} /> : <ChevronRight size={17} />}</span>
        {icon && <span className="section-ico">{icon}</span>}
        <span className="section-titles"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
        {right && <span className="section-right" onClick={(e) => e.stopPropagation()}>{right}</span>}
      </button>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

export function EmptyState({ icon, title, description, action, compact = false }) {
  return (
    <div className={cls('empty-state', compact && 'compact')}>
      <div className="empty-ico">{icon || <Inbox size={24} />}</div>
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function ToastHost({ toasts, onDismiss }) {
  return (
    <div className="toast-host" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cls('toast', `toast-${t.type || 'info'}`)}>
          <span className="toast-ico">{t.type === 'success' ? <Check size={15} /> : t.type === 'error' ? <CircleAlert size={15} /> : <Info size={15} />}</span>
          <div className="toast-text"><strong>{t.title || (t.type === 'success' ? '操作成功' : t.type === 'error' ? '操作失败' : '提示')}</strong>{t.message && <span>{t.message}</span>}</div>
          <button type="button" className="icon-btn ghost" onClick={() => onDismiss(t.id)} aria-label="关闭提示"><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}

export function CopyButton({ text, label = '复制', small = true }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className={cls('btn', small && 'btn-xs', 'btn-outline')} onClick={async () => {
      try { await navigator.clipboard.writeText(String(text ?? '')); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* ignore */ }
    }}><Copy size={13} />{copied ? '已复制' : label}</button>
  );
}

export function UsageHint({ children }) {
  return <span className="usage-hint"><ShieldCheck size={13} />{children}</span>;
}

// 简易确认框 Hook：await confirm({ title, message, requireText: { label, min } }) -> boolean | { confirmed, text }
export function useConfirm() {
  const [state, setState] = useState(null);
  const [text, setText] = useState('');
  const confirm = (opts) => new Promise((resolve) => { setText(''); setState({ ...opts, resolve }); });
  const close = (confirmed) => {
    const s = state;
    setState(null);
    if (!s) return;
    if (s.requireText) s.resolve({ confirmed: Boolean(confirmed), text: text.trim() });
    else s.resolve(Boolean(confirmed));
  };
  const req = state?.requireText;
  const canSubmit = !req || text.trim().length >= (req.min || 2);
  const confirmNode = (
    <Modal open={!!state} title={state?.title || '请确认'} size="sm" onClose={() => close(false)}
      footer={<><button type="button" className="btn btn-ghost" onClick={() => close(false)}>取消</button><button type="button" className={cls('btn', state?.danger ? 'btn-danger' : 'btn-primary')} disabled={!canSubmit} onClick={() => close(true)}>{state?.okText || '确认'}</button></>}>
      <div className="confirm-body">
        {state?.message && <p>{state.message}</p>}
        {req && (
          <div className="confirm-extra">
            <Field label={req.label} required hint={req.hint}>
              <textarea rows={req.rows || 3} value={text} onChange={(e) => setText(e.target.value)} placeholder={req.placeholder || ''} maxLength={500} />
            </Field>
          </div>
        )}
      </div>
    </Modal>
  );
  return { confirm, confirmNode };
}
