import React, { useEffect, useRef, useState } from 'react';
import {
  Search, Bell, ChevronDown, LogOut, UserRound, Building2, ShieldCheck, Menu, X, Settings, UserCog,
  CheckCheck, CircleUserRound, BriefcaseBusiness, Sparkles, Github, ArrowRight, Inbox,
} from 'lucide-react';
import { api, fmtDateTime, ROLE_LABEL } from './api.js';
import { cls, Spinner, TemplatePill } from './ui.jsx';

function useClickOutside(onOutside) {
  const ref = useRef(null);
  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) onOutside(); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onOutside]);
  return ref;
}

export default function TopBar({
  user, navItems = [], activeNav, onNav, businesses = [], currentBusinessId, onSelectBusiness, onOpenBusiness,
  notifTick, onLogout, onOpenProfile, onBrandClick,
}) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState(null);
  const [openMenu, setOpenMenu] = useState(null); // search | bell | user
  const [mobileNav, setMobileNav] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unread, setUnread] = useState(0);
  const searchRef = useClickOutside(() => setOpenMenu((m) => (m === 'search' ? null : m)));
  const bellRef = useClickOutside(() => setOpenMenu((m) => (m === 'bell' ? null : m)));
  const userRef = useClickOutside(() => setOpenMenu((m) => (m === 'user' ? null : m)));
  const searchTimer = useRef(null);

  const loadNotifications = async () => {
    try {
      const r = await api('/api/notifications');
      setNotifications(r.notifications || []); setUnread(r.unread || 0);
    } catch { /* ignore */ }
  };
  useEffect(() => { loadNotifications(); }, [notifTick]);
  useEffect(() => {
    const t = setInterval(loadNotifications, 30000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { if (openMenu === 'bell') loadNotifications(); }, [openMenu]);
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  const readNotification = async (n) => {
    try {
      if (!n.is_read) { await api(`/api/notifications/${n.id}/read`, { method: 'POST' }); setNotifications((list) => list.map((x) => (x.id === n.id ? { ...x, is_read: true } : x))); setUnread((c) => Math.max(0, c - 1)); }
    } catch { /* ignore */ }
  };
  const markAllRead = async () => {
    try { await api('/api/notifications/read-all', { method: 'POST' }); setNotifications((list) => list.map((x) => ({ ...x, is_read: true }))); setUnread(0); } catch { /* ignore */ }
  };

  const runSearch = (q) => {
    setQuery(q);
    clearTimeout(searchTimer.current);
    if (!q.trim()) { setResults(null); setSearching(false); return; }
    setSearching(true);
    searchTimer.current = setTimeout(async () => {
      try {
        const r = await api(`/api/search?q=${encodeURIComponent(q.trim())}`);
        setResults(r.results || []);
      } catch { setResults([]); } finally { setSearching(false); }
    }, 220);
  };

  const displayName = user.role === 'finance' ? 'Finance Department' : (user.role === 'admin' ? (user.githubNickname || user.githubUsername || user.name) : user.name);
  const roleLabel = ROLE_LABEL[user.role] || user.role;
  const roleIcon = user.role === 'finance' ? <Building2 size={15} /> : user.role === 'admin' ? <Github size={15} /> : <UserRound size={15} />;
  const current = businesses.find((b) => b.id === currentBusinessId);

  const goResult = (r) => {
    setOpenMenu(null); setQuery(''); setResults(null);
    if (onOpenBusiness) onOpenBusiness(r.id);
  };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="brand" onClick={onBrandClick}>
          <img src="/logo.png" alt="Global vertical" />
          <span className="brand-text">
            <strong>结汇单证自动生成与财务审核系统</strong>
            <small>业务自助开户 · 一次录入 · 全套单证自动生成 · 财务在线审核后导出</small>
          </span>
        </button>
        {navItems.length > 0 && (
          <button type="button" className="mobile-nav-btn icon-btn" onClick={() => setMobileNav((v) => !v)} aria-label="导航菜单">{mobileNav ? <X size={19} /> : <Menu size={19} />}</button>
        )}
      </div>

      {navItems.length > 0 && (
        <nav className={cls('topbar-nav', mobileNav && 'mobile-open')}>
          {navItems.map((item) => (
            <button key={item.key} type="button" className={cls('nav-item', activeNav === item.key && 'active')} onClick={() => { onNav?.(item.key); setMobileNav(false); }}>
              {item.icon}{item.label}
              {item.badge !== undefined && item.badge !== null && Number(item.badge) > 0 && <em className="nav-badge">{item.badge}</em>}
            </button>
          ))}
        </nav>
      )}

      <div className="topbar-right">
        {businesses.length > 0 && user.role !== 'admin' && (
          <div className="biz-switcher" title="当前业务切换器">
            <BriefcaseBusiness size={15} />
            <select value={currentBusinessId || ''} onChange={(e) => onSelectBusiness?.(e.target.value)} aria-label="切换当前业务">
              {!current && <option value="">选择业务…</option>}
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.contract_no || b.business_no} · {b.buyer_name || '未填写客户'} · {b.currency} {b.amount || '—'}{user.role !== 'sales' ? ` · ${b.owner_name}` : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="top-search" ref={searchRef}>
          <div className="top-search-input">
            <Search size={15} />
            <input
              value={query} onChange={(e) => runSearch(e.target.value)} onFocus={() => setOpenMenu('search')}
              placeholder="搜索合同号 / 客户 / 业务员…" aria-label="全局搜索"
            />
            {searching && <Spinner size={14} />}
          </div>
          {openMenu === 'search' && query.trim() && (
            <div className="dropdown search-dropdown">
              <div className="dropdown-head">全局搜索 <span>仅返回您有权查看的业务</span></div>
              {results === null && <div className="dropdown-empty"><Spinner size={14} />检索中…</div>}
              {results && results.length === 0 && <div className="dropdown-empty"><Inbox size={16} />未找到匹配的业务</div>}
              {results && results.map((r) => (
                <button type="button" key={r.id} className="search-result" onClick={() => goResult(r)}>
                  <div><strong>{r.contract_no || '（未命名）'}</strong><span>{r.buyer_name || '未填写客户'}{user.role !== 'sales' ? ` · ${r.owner_name}` : ''}</span></div>
                  <div className="sr-right"><TemplatePill template={{ template_name: r.template_name, template_color: r.template_color }} small /><small>{r.currency} {r.amount}</small></div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="top-notify" ref={bellRef}>
          <button type="button" className={cls('icon-btn top-icon', unread > 0 && 'has-badge')} onClick={() => setOpenMenu((m) => (m === 'bell' ? null : 'bell'))} title="消息提醒" aria-label="消息提醒">
            <Bell size={19} />
            {unread > 0 && <span className="notify-badge">{unread > 99 ? '99+' : unread}</span>}
          </button>
          {openMenu === 'bell' && (
            <div className="dropdown bell-dropdown">
              <div className="dropdown-head">消息提醒 <button type="button" className="text-btn" onClick={markAllRead}><CheckCheck size={14} />全部已读</button></div>
              {notifications.length === 0 && <div className="dropdown-empty"><Bell size={16} />暂无消息</div>}
              <div className="bell-list">
                {notifications.map((n) => (
                  <button type="button" key={n.id} className={cls('bell-item', !n.is_read && 'unread')} onClick={async () => { await readNotification(n); if (n.business_id) onOpenBusiness?.(n.business_id); setOpenMenu(null); }}>
                    <span className="bell-dot" />
                    <div><strong>{n.title}</strong><p>{n.message}</p><small>{fmtDateTime(n.created_at)}</small></div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="top-user" ref={userRef}>
          <button type="button" className="user-chip" onClick={() => setOpenMenu((m) => (m === 'user' ? null : 'user'))}>
            {user.avatarUrl ? <img className="user-avatar" src={user.avatarUrl} alt="" /> : <span className={cls('user-avatar fallback', user.role)}>{roleIcon}</span>}
            <span className="user-meta"><strong>{displayName}</strong><small>{roleLabel}{user.role === 'sales' ? ' · ' + (user.ownerId || '').slice(0, 12) + '…' : ''}</small></span>
            <ChevronDown size={15} />
          </button>
          {openMenu === 'user' && (
            <div className="dropdown user-dropdown">
              <div className="user-card">
                <div className="user-card-name">{displayName}</div>
                <div className="role-chip">{roleIcon}{roleLabel}</div>
                {user.role === 'sales' && <><small>{user.email}</small><small>{user.phone}</small><code>{user.ownerId}</code></>}
                {user.role === 'finance' && <small>固定财务账号 · 跨业务员全量可见</small>}
                {user.role === 'admin' && <small>GitHub 用户名：{user.githubUsername}（白名单管理员）</small>}
              </div>
              {user.role === 'sales' && <button type="button" className="menu-item" onClick={() => { setOpenMenu(null); onOpenProfile?.('profile'); }}><CircleUserRound size={16} />个人资料</button>}
              {user.role === 'sales' && <button type="button" className="menu-item" onClick={() => { setOpenMenu(null); onOpenProfile?.('password'); }}><Settings size={16} />修改六位数字密码</button>}
              {user.role === 'finance' && <button type="button" className="menu-item" onClick={() => { setOpenMenu(null); onNav?.('settings'); }}><Settings size={16} />财务设置</button>}
              <button type="button" className="menu-item danger" onClick={() => { setOpenMenu(null); onLogout?.(); }}><LogOut size={16} />退出登录</button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
