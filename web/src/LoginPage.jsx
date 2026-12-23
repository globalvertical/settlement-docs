import React, { useMemo, useState } from 'react';
import {
  UserRound, LockKeyhole, Eye, EyeOff, ArrowRight, Github, Building2, ShieldCheck, FileStack, Sparkles,
  BadgeCheck, ScanLine, UserPlus, LogIn, BadgeInfo, ChevronDown, Database, Clock3, Zap, Layers, CircleAlert, CheckCircle2,
} from 'lucide-react';
import { api, ApiError } from './api.js';
import { Field, Spinner, ErrorBanner, InfoBanner } from './ui.jsx';

const OAUTH_ERRORS = {
  github_not_configured: 'GitHub OAuth 尚未配置：请在 .env 中填写 GITHUB_CLIENT_ID 与 GITHUB_CLIENT_SECRET，并把回调地址加入 GitHub OAuth App。',
  invalid_state: 'GitHub 登录会话校验失败，请重新点击“管理员 GitHub 登录”。',
  expired_state: 'GitHub 登录请求已过期，请重新发起 OAuth 授权。',
  token_exchange_failed: 'GitHub 授权码换取访问令牌失败，请检查 OAuth App 的 Client ID / Client Secret / 回调地址。',
  github_user_failed: '读取 GitHub 用户信息失败，请稍后重试。',
  not_authorized: '该 GitHub 账号不在管理员白名单中。管理员身份仅授予 users 表中的 GitHub 用户名 globalvertical。',
  account_conflict: '管理员账号初始化冲突，请联系系统维护者检查 users 表。',
  oauth_failed: 'GitHub OAuth 登录失败，请稍后重试。',
};

const DEMO_SALES = [
  ['Leila Lee', 'leila@example.com', '+86 173 6573 1302'],
  ['Leann Pan', 'leann@example.com', '+86 15573790986'],
  ['Luna Yuan', 'luna@example.com', '+86 15581248595'],
  ['李琴 Jean Lee', 'jean@example.com', '+86 18373142300'],
];

export default function LoginPage({ config, oauthError, onAuthed, toast }) {
  const [entry, setEntry] = useState('sales'); // sales | finance
  const [salesMode, setSalesMode] = useState('login'); // login | register
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [form, setForm] = useState({
    identifier: '', password: '',
    regName: '', regPhone: '', regEmail: '', regPassword: '', regPassword2: '',
    financeAccount: 'Finance Department', financePassword: '',
  });
  const [showDemo, setShowDemo] = useState(false);

  const oauthMsg = useMemo(() => (oauthError ? (OAUTH_ERRORS[oauthError] || `GitHub 登录失败（${oauthError}）`) : ''), [oauthError]);
  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setFieldErrors((e) => ({ ...e, [k]: undefined })); setError(''); };

  const submitSalesLogin = async (e) => {
    e.preventDefault();
    setError(''); setFieldErrors({});
    if (!form.identifier.trim()) return setError('请输入姓名、联系电话或邮箱');
    if (!/^\d{6}$/.test(form.password)) return setError('请输入 6 位纯数字登录密码');
    setLoading(true);
    try {
      const r = await api('/api/auth/login', { method: 'POST', body: { identifier: form.identifier.trim(), password: form.password } });
      onAuthed(r.user);
    } catch (err) {
      if (err.fields) setFieldErrors(err.fields);
      setError(err.message);
      if (err.code === 'ACCOUNT_LOCKED') setError(err.message + '。连续失败 5 次将锁定 15 分钟，本次锁定已写入审计日志。');
    } finally { setLoading(false); }
  };

  const submitRegister = async (e) => {
    e.preventDefault();
    setError(''); setFieldErrors({});
    const fe = {};
    if (!form.regName.trim()) fe.regName = '请输入真实姓名';
    if (!form.regPhone.trim()) fe.regPhone = '请输入联系电话';
    if (!form.regEmail.trim()) fe.regEmail = '请输入邮箱';
    if (!/^\d{6}$/.test(form.regPassword)) fe.regPassword = '必须为 6 位纯数字';
    if (form.regPassword !== form.regPassword2) fe.regPassword2 = '两次输入的密码不一致';
    if (Object.keys(fe).length) { setFieldErrors(fe); return; }
    setLoading(true);
    try {
      const r = await api('/api/auth/register', { method: 'POST', body: { name: form.regName.trim(), phone: form.regPhone.trim(), email: form.regEmail.trim(), password: form.regPassword } });
      toast?.({ type: 'success', title: '注册成功，已进入您的独立订单管理界面', message: '已为您生成独立 owner_id 与专属业务空间。' });
      onAuthed(r.user);
    } catch (err) {
      const map = { name: 'regName', phone: 'regPhone', email: 'regEmail', password: 'regPassword' };
      if (err.fields) {
        const fe2 = {};
        for (const [k, v] of Object.entries(err.fields)) if (map[k]) fe2[map[k]] = v;
        if (Object.keys(fe2).length) setFieldErrors(fe2);
      }
      setError(err.message);
    } finally { setLoading(false); }
  };

  const submitFinance = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.financePassword) return setError('请输入财务密码');
    setLoading(true);
    try {
      const r = await api('/api/auth/finance/login', { method: 'POST', body: { accountName: 'Finance Department', password: form.financePassword } });
      onAuthed(r.user);
    } catch (err) {
      setError(err.message);
    } finally { setLoading(false); }
  };

  return (
    <div className="login-page">
      <div className="login-bg-orb orb-a" /><div className="login-bg-orb orb-b" />
      <div className="login-shell">
        <section className="login-hero">
          <div className="hero-top">
            <div className="hero-logo"><img src="/logo.png" alt="Global vertical" /></div>
            <span className="hero-eyebrow">GLOBAL VERTICAL · SETTLEMENT DOCS</span>
          </div>
          <h1>结汇单证<br /><span>自动生成与财务审核系统</span></h1>
          <p className="hero-sub">业务自助开户 · 一次录入 · 全套单证自动生成 · 财务在线审核后导出</p>
          <div className="hero-features">
            <div className="hero-feat"><span><UserPlus size={19} /></span><div><strong>业务员自助开户</strong><small>独立 owner_id、独立订单空间与客户台账，数据彼此隔离</small></div></div>
            <div className="hero-feat"><span><Layers size={19} /></span><div><strong>一次录入，六份单证</strong><small>形式发票、销售合同、承诺书、款项性质确认书、提单、装箱单自动套填</small></div></div>
            <div className="hero-feat"><span><ScanLine size={19} /></span><div><strong>四套抬头模板引擎</strong><small>造谊 / 环球 × 公司 / 个人措辞，上传原始版式并保留合并单元格与签章布局</small></div></div>
            <div className="hero-feat"><span><BadgeCheck size={19} /></span><div><strong>财务审核后导出</strong><small>在预览中缩放、翻页、旋转、版本对比、双击改字段，逐份核对后打包 PDF/ZIP</small></div></div>
          </div>
          <div className="hero-badges">
            <span><Database size={13} />真实后端数据库</span>
            <span><ShieldCheck size={13} />行级数据隔离</span>
            <span><Clock3 size={13} />全量审计留痕</span>
            <span><Zap size={13} />多人实时协作</span>
          </div>
          <div className="hero-foot">© 2026 Global Vertical · Settlement Documents Suite</div>
        </section>

        <section className="login-panel">
          <div className="login-card">
            <div className="login-card-head">
              <div>
                <h2>欢迎登录</h2>
                <p>请选择入口进入对应工作台</p>
              </div>
              <div className="entry-switch">
                <button type="button" className={entry === 'sales' ? 'active' : ''} onClick={() => { setEntry('sales'); setError(''); setFieldErrors({}); }}>
                  <UserRound size={16} />业务员入口
                </button>
                <button type="button" className={entry === 'finance' ? 'active' : ''} onClick={() => { setEntry('finance'); setError(''); setFieldErrors({}); }}>
                  <Building2 size={16} />财务入口
                </button>
              </div>
            </div>

            {(oauthMsg || error) && (
              <div className="login-alerts">
                {oauthMsg && <ErrorBanner error={oauthMsg} />}
                {error && !oauthMsg && <ErrorBanner error={error} />}
              </div>
            )}

            {entry === 'sales' && (
              <>
                <div className="mode-tabs">
                  <button type="button" className={salesMode === 'login' ? 'active' : ''} onClick={() => { setSalesMode('login'); setError(''); setFieldErrors({}); }}><LogIn size={15} />业务员登录</button>
                  <button type="button" className={salesMode === 'register' ? 'active' : ''} onClick={() => { setSalesMode('register'); setError(''); setFieldErrors({}); }}><UserPlus size={15} />业务员注册</button>
                </div>
                {salesMode === 'login' ? (
                  <form className="login-form" onSubmit={submitSalesLogin} noValidate>
                    <Field label="姓名 / 联系电话 / 邮箱" required error={fieldErrors.identifier}>
                      <div className="input-icon"><UserRound size={17} /><input autoComplete="username" value={form.identifier} onChange={(e) => set('identifier', e.target.value)} placeholder="任选其一，例如 leila@example.com" /></div>
                    </Field>
                    <Field label="六位数字登录密码" required error={fieldErrors.password} hint="六位数字密码是区分不同业务员订单管理界面的唯一凭证">
                      <div className="input-icon">
                        <LockKeyhole size={17} />
                        <input type={showPw ? 'text' : 'password'} inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="current-password" value={form.password} onChange={(e) => set('password', e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="请输入 6 位纯数字密码" />
                        <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? '隐藏密码' : '显示密码'}>{showPw ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                      </div>
                    </Field>
                    <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={loading}>{loading ? <Spinner /> : <><span>登录我的订单管理平台</span><ArrowRight size={17} /></>}</button>
                    <div className="login-note"><ShieldCheck size={13} />连续 5 次密码错误将锁定 15 分钟，并记录审计日志（设备 / IP / 时间）。</div>
                  </form>
                ) : (
                  <form className="login-form" onSubmit={submitRegister} noValidate>
                    <div className="form-grid-2">
                      <Field label="真实姓名" required error={fieldErrors.regName} className="full">
                        <input value={form.regName} onChange={(e) => set('regName', e.target.value)} placeholder="请填写真实姓名（需唯一）" autoComplete="name" maxLength={40} />
                      </Field>
                      <Field label="联系电话" required error={fieldErrors.regPhone}>
                        <input value={form.regPhone} onChange={(e) => set('regPhone', e.target.value)} placeholder="+86 173 6573 1302" autoComplete="tel" />
                      </Field>
                      <Field label="邮箱" required error={fieldErrors.regEmail}>
                        <input type="email" value={form.regEmail} onChange={(e) => set('regEmail', e.target.value)} placeholder="name@example.com" autoComplete="email" />
                      </Field>
                      <Field label="六位数字登录密码" required error={fieldErrors.regPassword} hint="纯数字，长度严格为 6 位">
                        <input type={showPw ? 'text' : 'password'} inputMode="numeric" pattern="\d{6}" maxLength={6} value={form.regPassword} onChange={(e) => set('regPassword', e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" autoComplete="new-password" />
                      </Field>
                      <Field label="确认登录密码" required error={fieldErrors.regPassword2}>
                        <input type={showPw ? 'text' : 'password'} inputMode="numeric" maxLength={6} value={form.regPassword2} onChange={(e) => set('regPassword2', e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="再次输入 6 位密码" autoComplete="new-password" />
                      </Field>
                    </div>
                    <InfoBanner tone="info" className="small">注册将生成独立的 owner_id 与专属订单管理界面。真实姓名、联系电话、邮箱均需唯一；密码经 bcrypt 加盐哈希后存储，不会明文入库、写入日志或接口回显。</InfoBanner>
                    <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={loading}>{loading ? <Spinner /> : <><span>注册并进入我的订单管理平台</span><ArrowRight size={17} /></>}</button>
                  </form>
                )}
                <div className="demo-box">
                  <button type="button" className="demo-toggle" onClick={() => setShowDemo((v) => !v)}><BadgeInfo size={15} />演示业务员账号（用于验证订单隔离）<ChevronDown size={15} className={showDemo ? 'rot' : ''} /></button>
                  {showDemo && (
                    <div className="demo-list">
                      {DEMO_SALES.map(([name, email, phone]) => (
                        <div key={email} className="demo-row"><strong>{name}</strong><span>{email}</span><span>{phone}</span></div>
                      ))}
                      <small>演示密码由部署环境变量 DEMO_USER_PASSWORD 注入，不在前端或后端源码中硬编码；登录后每个账号仅能看到自己 owner_id 下的业务。</small>
                    </div>
                  )}
                </div>
              </>
            )}

            {entry === 'finance' && (
              <form className="login-form" onSubmit={submitFinance} noValidate>
                <div className="finance-account-card">
                  <div className="finance-avatar"><Building2 size={21} /></div>
                  <div><strong>财务审核台</strong><small>固定账号 · 可跨业务员查看全部结汇资料</small></div>
                  <span className="finance-tag">FINANCE</span>
                </div>
                <Field label="财务账号（固定，不可修改）" required>
                  <div className="input-icon locked"><LockKeyhole size={17} /><input value="Finance Department" readOnly tabIndex={-1} /></div>
                </Field>
                <Field label="财务密码" required>
                  <div className="input-icon">
                    <LockKeyhole size={17} />
                    <input type={showPw ? 'text' : 'password'} autoComplete="current-password" value={form.financePassword} onChange={(e) => set('financePassword', e.target.value)} placeholder="请输入财务密码" />
                    <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)} aria-label="显示或隐藏密码">{showPw ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                  </div>
                </Field>
                <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={loading}>{loading ? <Spinner /> : <><span>进入财务审核台</span><ArrowRight size={17} /></>}</button>
                <InfoBanner tone="warn" className="small">财务账号不可注册、不可被业务员冒用。首次使用初始密码登录时必须修改初始密码，未修改前仅可查看，修改后方可审核、修改与导出。</InfoBanner>
              </form>
            )}

            <div className="login-divider"><span>管理员入口</span></div>
            <div className="oauth-row">
              {config?.githubOauthConfigured ? (
                <a className="btn btn-dark btn-block" href="/api/auth/github/start"><Github size={18} /><span>使用 GitHub OAuth 登录管理后台</span><ArrowRight size={15} /></a>
              ) : (
                <button type="button" className="btn btn-dark btn-block" onClick={() => setError(OAUTH_ERRORS.github_not_configured)} title="需配置 GitHub OAuth App">
                  <Github size={18} /><span>管理员 GitHub 登录（待配置 OAuth）</span>
                </button>
              )}
              <small>仅 GitHub 用户名 <code>globalvertical</code> 经 OAuth 授权并在数据库 users 表白名单中授予 admin 角色；系统不保存 GitHub 账号密码。</small>
            </div>

            <div className="login-foot">
              <span><CheckCircle2 size={13} />多端实时同步</span>
              <span><CheckCircle2 size={13} />单证版本留痕</span>
              <span><CheckCircle2 size={13} />PDF / ZIP 真实导出</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
