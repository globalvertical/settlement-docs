import React, { useEffect, useState } from 'react';
import { UserRound, KeyRound, Save, ShieldCheck, Eye, EyeOff } from 'lucide-react';
import { api } from './api.js';
import { Modal, Field, Spinner, ErrorBanner, cls } from './ui.jsx';

export default function SalesProfileModal({ user, initialTab = 'profile', onClose, onUserUpdated, toast }) {
  const [tab, setTab] = useState(initialTab);
  const [profile, setProfile] = useState({ name: user.name || '', phone: user.phone || '', email: user.email || '' });
  const [pw, setPw] = useState({ oldPassword: '', newPassword: '', confirm: '' });
  const [showPw, setShowPw] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pwError, setPwError] = useState('');
  useEffect(() => { setTab(initialTab); }, [initialTab]);
  useEffect(() => { setProfile({ name: user.name || '', phone: user.phone || '', email: user.email || '' }); }, [user]);

  const saveProfile = async (e) => {
    e.preventDefault(); setError(''); setSaving(true);
    try {
      const r = await api('/api/auth/profile', { method: 'PUT', body: profile });
      onUserUpdated?.(r.user);
      toast?.({ type: 'success', title: '个人资料已更新', message: '姓名、电话、邮箱均可作为业务员登录账号，且必须保持唯一。' });
    } catch (e2) { setError(e2.message); } finally { setSaving(false); }
  };
  const savePassword = async (e) => {
    e.preventDefault(); setPwError('');
    if (!/^\d{6}$/.test(pw.newPassword)) { setPwError('新密码必须为 6 位纯数字'); return; }
    if (pw.newPassword !== pw.confirm) { setPwError('两次输入的新密码不一致'); return; }
    if (pw.newPassword === pw.oldPassword) { setPwError('新密码不能与旧密码相同'); return; }
    setSaving(true);
    try {
      const r = await api('/api/auth/change-password', { method: 'POST', body: { oldPassword: pw.oldPassword, newPassword: pw.newPassword } });
      setPw({ oldPassword: '', newPassword: '', confirm: '' }); setTab('profile');
      toast?.({ type: 'success', title: '六位数字登录密码已修改', message: '旧密码立即失效，该账号其他终端的登录会话已注销。' });
      onUserUpdated?.(user);
    } catch (e2) {
      if (e2.code === 'OLD_PASSWORD_WRONG') setPwError('旧密码不正确，修改失败已记录审计日志');
      else setPwError(e2.message);
    } finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} title="个人资料与登录密码" subtitle={`业务员 · 独立 owner_id：${user.ownerId || ''}`} size="md">
      <div className="profile-tabs">
        <button type="button" className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}><UserRound size={15} />个人资料</button>
        <button type="button" className={tab === 'password' ? 'active' : ''} onClick={() => setTab('password')}><KeyRound size={15} />修改六位数字密码</button>
      </div>
      {tab === 'profile' && (
        <form onSubmit={saveProfile} className="profile-form">
          {error && <ErrorBanner error={error} />}
          <Field label="真实姓名" required hint="姓名需唯一；若已重名请使用手机号或邮箱登录并联系管理员处理"><input value={profile.name} onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))} maxLength={40} /></Field>
          <div className="form-grid-2">
            <Field label="联系电话" required><input value={profile.phone} onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))} /></Field>
            <Field label="邮箱" required><input type="email" value={profile.email} onChange={(e) => setProfile((p) => ({ ...p, email: e.target.value }))} /></Field>
          </div>
          <div className="profile-id-row"><span>登录账号定位优先级</span><div><code>{user.email}</code><small>邮箱</small></div><div><code>{user.phone}</code><small>电话</small></div><div><code>{user.name}</code><small>姓名</small></div></div>
          <div className="modal-inline-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>关闭</button><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? <Spinner size={15} /> : <Save size={15} />}保存个人资料</button></div>
        </form>
      )}
      {tab === 'password' && (
        <form onSubmit={savePassword} className="profile-form">
          {pwError && <ErrorBanner error={pwError} />}
          <Field label="当前六位数字密码" required><input type={showPw ? 'text' : 'password'} inputMode="numeric" maxLength={6} value={pw.oldPassword} onChange={(e) => setPw((p) => ({ ...p, oldPassword: e.target.value.replace(/\D/g, '').slice(0, 6) }))} autoComplete="current-password" placeholder="请输入旧密码验证身份" /></Field>
          <div className="form-grid-2">
            <Field label="新密码（6 位纯数字）" required><input type={showPw ? 'text' : 'password'} inputMode="numeric" maxLength={6} value={pw.newPassword} onChange={(e) => setPw((p) => ({ ...p, newPassword: e.target.value.replace(/\D/g, '').slice(0, 6) }))} autoComplete="new-password" placeholder="••••••" /></Field>
            <Field label="确认新密码" required><input type={showPw ? 'text' : 'password'} inputMode="numeric" maxLength={6} value={pw.confirm} onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value.replace(/\D/g, '').slice(0, 6) }))} autoComplete="new-password" placeholder="••••••" /></Field>
          </div>
          <label className="check-field inline"><input type="checkbox" checked={showPw} onChange={(e) => setShowPw(e.target.checked)} /><span>显示密码</span></label>
          <div className="profile-pw-note"><ShieldCheck size={14} /><span>修改密码需验证旧密码；新密码仍为 6 位纯数字，后端使用 bcrypt 加盐哈希存储，旧密码立即失效，其他终端会话被注销，修改动作写入审计日志。</span></div>
          <div className="modal-inline-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>关闭</button><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? <Spinner size={15} /> : <KeyRound size={15} />}确认修改密码</button></div>
        </form>
      )}
    </Modal>
  );
}
