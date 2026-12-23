import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { ToastHost, Spinner } from './ui.jsx';
import LoginPage from './LoginPage.jsx';
import SalesApp from './SalesApp.jsx';
import FinanceApp from './FinanceApp.jsx';
import AdminApp from './AdminApp.jsx';

let toastSeq = 0;
const EVENT_TOAST = {
  business_submitted: { type: 'info' }, business_approved: { type: 'success' }, finance_edited: { type: 'info' },
  business_voided: { type: 'error' }, business_withdrawn: { type: 'info' }, business_created: { type: 'info' },
  business_returned: { type: 'error' },
};

export default function App() {
  const [user, setUser] = useState(null);
  const [config, setConfig] = useState({ githubOauthConfigured: false, financeForceChangeInitial: true });
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState([]);
  const [lastEvent, setLastEvent] = useState(null);
  const [oauthError, setOauthError] = useState('');
  const esRef = useRef(null);
  const oauthToastShown = useRef(false);

  const pushToast = useCallback((t) => {
    const id = ++toastSeq;
    const item = { id, type: 'info', ...t };
    setToasts((list) => [...list.slice(-2), item]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), item.type === 'error' ? 7500 : 4600);
    return id;
  }, []);
  const dismissToast = (id) => setToasts((list) => list.filter((t) => t.id !== id));

  const loadMe = useCallback(async () => {
    try {
      const r = await api('/api/auth/me');
      setUser(r.user || null);
      setConfig(r.config || {});
      return r;
    } catch (e) {
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get('oauth_error'); const ok = params.get('oauth');
    if (err) { setOauthError(err); window.history.replaceState({}, '', window.location.pathname); }
    loadMe().finally(() => {
      setLoading(false);
      if (ok && !oauthToastShown.current) {
        oauthToastShown.current = true;
        window.history.replaceState({}, '', window.location.pathname);
        setTimeout(() => pushToast({ type: 'success', title: '管理员 GitHub OAuth 登录成功', message: '已通过 GitHub 用户名白名单验证，进入管理员控制台。' }), 200);
      }
    });
  }, [loadMe, pushToast]);

  // 实时订阅（登录后自动建立，后端按用户/角色推送）
  useEffect(() => {
    if (!user) {
      if (esRef.current) { esRef.current.close(); esRef.current = null; }
      return undefined;
    }
    if (!('EventSource' in window)) return undefined;
    const es = new EventSource('/api/events', { withCredentials: true });
    esRef.current = es;
    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (!data?.type) return;
        setLastEvent({ ...data, at: data.at || new Date().toISOString() });
        if (EVENT_TOAST[data.type] && data.title) {
          const tone = EVENT_TOAST[data.type].type;
          pushToast({ type: tone, title: data.title, message: data.message });
        }
      } catch { /* ignore */ }
    };
    es.onerror = () => { /* 浏览器会自动重连 */ };
    return () => { es.close(); if (esRef.current === es) esRef.current = null; };
  }, [user?.id, user?.role, pushToast]);

  const onAuthed = async (u, financeSettings) => {
    setUser(u); setOauthError('');
    loadMe();
  };
  const doLogout = async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    if (esRef.current) { esRef.current.close(); esRef.current = null; }
    setUser(null); setLastEvent(null);
    window.history.replaceState({}, '', window.location.pathname);
    pushToast({ type: 'info', title: '已安全退出登录' });
  };
  const refreshMe = useCallback(async () => {
    const r = await loadMe();
    return r?.user || null;
  }, [loadMe]);

  if (loading) {
    return (
      <div className="splash-screen">
        <div className="splash-card">
          <img src="/logo.png" alt="Global vertical" />
          <h1>结汇单证自动生成与财务审核系统</h1>
          <p>正在连接后端数据库与工作台…</p>
          <Spinner size={22} />
        </div>
      </div>
    );
  }
  if (!user) {
    return (
      <>
        <LoginPage config={config} oauthError={oauthError} onAuthed={onAuthed} toast={pushToast} />
        <ToastHost toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }
  return (
    <>
      {user.role === 'sales' && <SalesApp user={user} lastEvent={lastEvent} onLogout={doLogout} refreshMe={refreshMe} toast={pushToast} />}
      {user.role === 'finance' && <FinanceApp user={user} lastEvent={lastEvent} onLogout={doLogout} refreshMe={refreshMe} toast={pushToast} />}
      {user.role === 'admin' && <AdminApp user={user} lastEvent={lastEvent} onLogout={doLogout} refreshMe={refreshMe} toast={pushToast} />}
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
