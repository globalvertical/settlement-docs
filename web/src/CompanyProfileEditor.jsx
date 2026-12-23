import React, { useEffect, useRef, useState } from 'react';
import { Building2, Upload, Save, Image as ImageIcon, Loader2, Check } from 'lucide-react';
import { api } from './api.js';
import { Field, Spinner, ErrorBanner, cls } from './ui.jsx';

const FIELDS = [
  ['name', '卖方中文名称', 1], ['name_en', '卖方英文名称', 1],
  ['address', '卖方地址', 2],
  ['phone', '公司电话', 1], ['default_salesperson', '默认业务员', 1],
  ['bank_name', '开户行', 1], ['swift_code', 'SWIFT', 1], ['cnaps', 'CNAPS', 1], ['postcode', '邮编', 1],
  ['bank_address', '银行地址', 2],
];

export default function CompanyProfileEditor({ profile, onUpdated, toast, readOnly = false, showLogo = true }) {
  const [form, setForm] = useState(profile || {});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [logoVersion, setLogoVersion] = useState(Date.now());
  const fileRef = useRef(null);
  useEffect(() => { setForm(profile || {}); setError(''); }, [profile?.id, profile?.updated_at, profile?.logo_updated_at]);

  if (!profile) return null;
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const save = async () => {
    setSaving(true); setError('');
    try {
      const payload = {};
      for (const [k] of FIELDS) payload[k] = form[k] ?? '';
      const r = await api(`/api/company-profiles/${profile.entity}`, { method: 'PATCH', body: payload });
      onUpdated?.(r.profile);
      toast?.({ type: 'success', title: '公司资料已保存', message: '相关单证将按最新公司抬头与银行信息重新渲染。' });
    } catch (e) { setError(e.message); toast?.({ type: 'error', title: '保存失败', message: e.message }); }
    finally { setSaving(false); }
  };
  const uploadLogo = async (file) => {
    if (!file) return;
    setUploading(true); setError('');
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api(`/api/company-profiles/${profile.entity}/logo`, { method: 'POST', formData: fd });
      onUpdated?.(r.profile);
      setLogoVersion(Date.now());
      toast?.({ type: 'success', title: 'LOGO 已更新', message: '新 LOGO 将显示在所有单证页眉（重新打开预览即可看到）。' });
    } catch (e) { setError(e.message); toast?.({ type: 'error', title: 'LOGO 上传失败', message: e.message }); }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  return (
    <div className="company-profile-editor">
      {error && <ErrorBanner error={error} />}
      {showLogo && (
        <div className="cp-logo-row">
          <div className="cp-logo-box">
            <img src={`/api/company-profiles/${profile.entity}/logo?v=${profile.logo_updated_at || logoVersion}`} alt="公司 LOGO" onError={(e) => { e.currentTarget.src = '/logo.png'; }} />
          </div>
          <div className="cp-logo-info">
            <strong><ImageIcon size={15} />公司 LOGO（所有单证页眉）</strong>
            <small>上传后将存入对象存储（本地运行时保存到 data/uploads/logos），并自动叠加在六份单证的每一页页眉；建议透明底 PNG，比例约 2.7:1。</small>
          </div>
          {!readOnly && (
            <>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={(e) => uploadLogo(e.target.files?.[0])} />
              <button type="button" className="btn btn-outline btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? <Spinner size={14} /> : <Upload size={14} />}{uploading ? '上传中…' : '上传新 LOGO'}</button>
            </>
          )}
        </div>
      )}
      <div className="form-grid-2 cp-grid">
        {FIELDS.map(([key, label, span]) => (
          <Field key={key} label={label} span={span} required={['name', 'name_en', 'address'].includes(key)}>
            {span === 2 ? <textarea rows={2} value={form[key] ?? ''} onChange={(e) => set(key, e.target.value)} disabled={readOnly} /> : <input value={form[key] ?? ''} onChange={(e) => set(key, e.target.value)} disabled={readOnly} />}
          </Field>
        ))}
      </div>
      {!readOnly && (
        <div className="cp-actions">
          <span className="cp-shared-hint"><Building2 size={13} />公司资料为所选收款主体（造谊 / 环球）的共享抬头配置，修改后会影响该主体所有单证与业务。</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={saving}>{saving ? <Spinner size={14} /> : <Save size={14} />}保存公司资料</button>
        </div>
      )}
    </div>
  );
}
