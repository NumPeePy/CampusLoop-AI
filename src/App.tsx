import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  CheckCircle2,
  Compass,
  FileWarning,
  Home,
  LogOut,
  Megaphone,
  MoreHorizontal,
  Package,
  Plus,
  PlusCircle,
  QrCode,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  User,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from './lib/api';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TrustLevelBadge } from './components/ui/Primitives';
import {
  buildAppRoute,
  computeTrustMilestoneProgress,
  parseAppRoute,
  type ParsedAppRoute,
  type PrimaryStudentRoute,
} from './shared/domain';
import { ToastProvider, useFeedback } from './components/ui/ToastProvider';
import { AuthPortal } from './components/AuthPortal';
import { StudentDashboard } from './components/StudentDashboard';
import { ExploreMarketplace } from './components/ExploreMarketplace';
import { ListResourceForm } from './components/ListResourceForm';
import { ActivityCenter } from './components/ActivityCenter';
import { NotificationsView } from './components/NotificationsView';
import { ProfileView } from './components/ProfileView';
import { ResourceDetailModal } from './components/ResourceDetailModal';
import { TransactionDetailModal } from './components/TransactionDetailModal';
import { QrScannerModal } from './components/QrScannerModal';
import { ShareProfileModal } from './components/ShareProfileModal';
import { AssistantDrawer } from './components/AssistantDrawer';
import { AdminPortal, type AdminSection } from './components/AdminPortal';
import type { CategoryRecord, PlatformSettings, UserSummary } from './shared/types';

interface BootstrapPayload {
  user: UserSummary | null;
  demoModeEnabled: boolean;
  adminNeedsBootstrap: boolean;
  requireBootstrapPasscode: boolean;
  settings: PlatformSettings;
  departments: Array<{ id: number; name: string; code: string; default_zone: string }>;
  categories: CategoryRecord[];
  announcements: Array<{ id: number; title: string; body: string; category: string; created_at: string }>;
}

const VALID_ADMIN_SECTIONS: AdminSection[] = [
  'overview',
  'users',
  'resources',
  'transactions',
  'moderation',
  'disputes',
  'fraud',
  'analytics',
  'announcements',
  'settings',
];

function CampusLoopShell() {
  const { pushToast } = useFeedback();
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<UserSummary | null>(null);

  const [route, setRoute] = useState<ParsedAppRoute>(() =>
    parseAppRoute(window.location.pathname, window.location.search)
  );
  const [adminMoreSheetOpen, setAdminMoreSheetOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const [explorePreset, setExplorePreset] = useState<{
    query?: string;
    categoryId?: string;
    location?: string;
    sharingMethod?: string;
    nonce: number;
  } | null>(() => {
    const initial = parseAppRoute(window.location.pathname, window.location.search);
    if (initial.exploreQuery || initial.exploreCategory || initial.exploreMode) {
      return {
        query: initial.exploreQuery,
        categoryId: initial.exploreCategory,
        sharingMethod: initial.exploreMode,
        nonce: Date.now(),
      };
    }
    return null;
  });

  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerMode, setScannerMode] = useState<'transaction' | 'connection'>('transaction');
  const [shareProfileOpen, setShareProfileOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);

  const navigateRoute = (next: Partial<ParsedAppRoute>, options?: { replace?: boolean }) => {
    const merged: ParsedAppRoute = {
      area: next.area ?? 'home',
      ...next,
    };
    const nextUrl = buildAppRoute(merged);
    if (options?.replace) {
      window.history.replaceState({}, '', nextUrl);
    } else if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.pushState({}, '', nextUrl);
    }
    setRoute(parseAppRoute(new URL(nextUrl, window.location.origin).pathname, new URL(nextUrl, window.location.origin).search));
    if (merged.exploreQuery || merged.exploreCategory || merged.exploreMode) {
      setExplorePreset({
        query: merged.exploreQuery,
        categoryId: merged.exploreCategory,
        sharingMethod: merged.exploreMode,
        nonce: Date.now(),
      });
    }
    setAdminMoreSheetOpen(false);
  };

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseAppRoute(window.location.pathname, window.location.search);
      setRoute(parsed);
      if (parsed.exploreQuery || parsed.exploreCategory || parsed.exploreMode) {
        setExplorePreset({
          query: parsed.exploreQuery,
          categoryId: parsed.exploreCategory,
          sharingMethod: parsed.exploreMode,
          nonce: Date.now(),
        });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleDeepLink = (view?: string | null, linkId?: number | null, type?: string | null) => {
    setNotificationsOpen(false);
    const targetView = view || 'activity';
    if (targetView === 'messages') {
      navigateRoute({
        area: 'activity',
        activityTab: 'inbox',
        conversationId: linkId ?? undefined,
      });
      return;
    }
    if (targetView === 'explore') {
      navigateRoute({
        area: 'explore',
        resourceId: linkId ?? undefined,
      });
      return;
    }
    if (targetView === 'saved') {
      navigateRoute({ area: 'explore', exploreSub: 'saved' });
      return;
    }
    if (targetView === 'profile') {
      navigateRoute({ area: 'profile', profileSection: 'overview' });
      return;
    }
    if (targetView === 'support') {
      navigateRoute({ area: 'profile', profileSection: 'support' });
      return;
    }
    if (targetView === 'list') {
      navigateRoute({ area: 'list', listTab: 'mine' });
      return;
    }
    if (type === 'new_request' || type === 'exchange_proposal' || type === 'counteroffer_received') {
      navigateRoute({
        area: 'activity',
        activityTab: 'requests',
        transactionId: linkId ?? undefined,
      });
      return;
    }
    navigateRoute({
      area: 'activity',
      activityTab: 'borrowing',
      transactionId: linkId ?? undefined,
    });
  };

  const refreshUnread = async () => {
    try {
      const [n, conv] = await Promise.all([
        apiFetch<{ unreadCount: number }>('/api/notifications'),
        apiFetch<{ conversations: Array<{ unread_count: number }> }>('/api/conversations'),
      ]);
      setUnreadNotifications(n.unreadCount);
      setUnreadMessages(conv.conversations.reduce((s, c) => s + Number(c.unread_count || 0), 0));
    } catch {
      // Ignore background unread fetch errors
    }
  };

  const loadBootstrap = async (allowAutostart = false) => {
    try {
      let data = await apiFetch<BootstrapPayload>('/api/bootstrap');
      if (allowAutostart && !data.user && data.demoModeEnabled && route.autostart) {
        try {
          await apiFetch<{ user: UserSummary }>('/api/auth/demo-login', {
            method: 'POST',
            body: { email: 'arjun.mehta@campusloop.edu' },
          });
          data = await apiFetch<BootstrapPayload>('/api/bootstrap');
        } catch {
          // Fall back cleanly to AuthPortal
        }
      }
      setBootstrap(data);
      setUser(data.user);
      if (data.user) {
        await refreshUnread();
        if (window.location.pathname === '/' || window.location.pathname === '/login') {
          navigateRoute(
            data.user.role === 'student' ? { area: 'home' } : { area: 'admin', adminSection: 'overview' },
            { replace: true }
          );
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBootstrap(true);
  }, []);

  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(window.location.search);
    const connectCode = params.get('connect');
    if (connectCode && connectCode.toUpperCase().startsWith('CLID-')) {
      apiFetch<{ ok: boolean; alreadyConnected: boolean; connection: { fullName: string } }>(
        '/api/connections/connect',
        {
          method: 'POST',
          body: { codeOrPayload: connectCode },
        }
      )
        .then((res) => {
          pushToast(
            res.alreadyConnected
              ? `${res.connection.fullName} is already in your connections.`
              : `Connected with ${res.connection.fullName}!`,
            'success'
          );
          navigateRoute({ area: 'profile', profileSection: 'connections' }, { replace: true });
        })
        .catch((err) => {
          pushToast(err instanceof Error ? err.message : 'Could not connect via link.', 'error');
        });
    }
  }, [user?.id]);

  useEffect(() => {
    if (!adminMoreSheetOpen && !notificationsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAdminMoreSheetOpen(false);
        setNotificationsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [adminMoreSheetOpen, notificationsOpen]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session state even if server session already expired
    } finally {
      setUser(null);
      setUnreadNotifications(0);
      setUnreadMessages(0);
      setExplorePreset(null);
      setAssistantOpen(false);
      setShareProfileOpen(false);
      setScannerOpen(false);
      setAdminMoreSheetOpen(false);
      setNotificationsOpen(false);
      navigateRoute({ area: 'login' }, { replace: true });
    }
  };

  if (loading || !bootstrap) {
    return (
      <div className="min-h-screen bg-campus-canvas flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-9 h-9 rounded-full border-2 border-indigo-200 border-t-indigo-700 animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600">Loading CampusLoop AI...</p>
        </div>
      </div>
    );
  }

  if (route.area === 'not_found') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4 shadow-xs">
          <p className="text-xs font-bold uppercase tracking-wider text-indigo-700">404 · Page Not Found</p>
          <h1 className="text-2xl font-bold text-slate-900">We couldn&apos;t find that CampusLoop page</h1>
          <p className="text-sm text-slate-600">
            The route <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">{route.unknownPath}</code> does not exist.
          </p>
          <button
            type="button"
            onClick={() => navigateRoute(user ? (user.role === 'student' ? { area: 'home' } : { area: 'admin' }) : { area: 'login' }, { replace: true })}
            className="w-full py-2.5 px-4 bg-indigo-700 text-white text-sm font-semibold rounded-lg hover:bg-indigo-800"
          >
            {user ? 'Back to Home' : 'Go to Sign In'}
          </button>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthPortal
        departments={bootstrap.departments}
        categories={bootstrap.categories}
        demoModeEnabled={bootstrap.demoModeEnabled}
        adminNeedsBootstrap={bootstrap.adminNeedsBootstrap}
        requireBootstrapPasscode={bootstrap.requireBootstrapPasscode}
        onAuthenticated={(u) => {
          setUser(u);
          navigateRoute(
            u.role === 'student' ? { area: 'home' } : { area: 'admin', adminSection: 'overview' },
            { replace: true }
          );
          void loadBootstrap(false);
        }}
      />
    );
  }

  if (user.role === 'student' && !user.onboardingCompleted && !route.autostart) {
    return (
      <AuthPortal
        departments={bootstrap.departments}
        categories={bootstrap.categories}
        demoModeEnabled={bootstrap.demoModeEnabled}
        showOnboardingForUser={user}
        onAuthenticated={(u) => setUser(u)}
        onOnboardingDone={(u) => {
          setUser(u);
          navigateRoute({ area: 'home' }, { replace: true });
        }}
      />
    );
  }

  const isStaffPortal = user.role !== 'student';
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';

  const activeStudentArea: PrimaryStudentRoute =
    route.area === 'explore' ||
    route.area === 'list' ||
    route.area === 'activity' ||
    route.area === 'profile'
      ? route.area
      : 'home';

  const adminSection: AdminSection = VALID_ADMIN_SECTIONS.includes(route.adminSection as AdminSection)
    ? (route.adminSection as AdminSection)
    : 'overview';

  const studentNav: Array<{ id: PrimaryStudentRoute; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'home', label: 'Home', icon: <Home className="w-4 h-4" /> },
    { id: 'explore', label: 'Explore', icon: <Compass className="w-4 h-4" /> },
    { id: 'list', label: 'List Resource', icon: <PlusCircle className="w-4 h-4" /> },
    { id: 'activity', label: 'Activity', icon: <Activity className="w-4 h-4" />, badge: unreadMessages },
    { id: 'profile', label: 'Profile', icon: <User className="w-4 h-4" /> },
  ];

  const staffNav: Array<{ id: AdminSection; label: string; icon: React.ReactNode; group: 'ops' | 'mod' | 'cfg' }> = [
    { id: 'overview', label: 'Overview', icon: <Home className="w-4 h-4" />, group: 'ops' },
    { id: 'users', label: 'Users', icon: <Users className="w-4 h-4" />, group: 'ops' },
    { id: 'resources', label: 'Resources', icon: <Package className="w-4 h-4" />, group: 'ops' },
    { id: 'transactions', label: 'Transactions', icon: <Activity className="w-4 h-4" />, group: 'ops' },
    { id: 'moderation', label: 'Moderation', icon: <FileWarning className="w-4 h-4" />, group: 'mod' },
    { id: 'disputes', label: 'Disputes', icon: <ShieldAlert className="w-4 h-4" />, group: 'mod' },
    { id: 'fraud', label: 'Fraud Alerts', icon: <ShieldAlert className="w-4 h-4" />, group: 'mod' },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" />, group: 'cfg' },
    { id: 'announcements', label: 'Announcements', icon: <Megaphone className="w-4 h-4" />, group: 'cfg' },
    ...(isAdmin
      ? [{ id: 'settings' as AdminSection, label: 'Settings & Logs', icon: <Settings className="w-4 h-4" />, group: 'cfg' as const }]
      : []),
  ];

  const mobileAdminMoreActive = !['overview', 'users', 'transactions', 'analytics'].includes(adminSection);

  return (
    <div className="min-h-screen bg-campus-canvas flex flex-col">
      {/* Compact Sticky Top Bar: mobile total sticky surface <= 15% */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200/90 px-4 sm:px-6 h-12 lg:h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() =>
              navigateRoute(
                isStaffPortal ? { area: 'admin', adminSection: 'overview' } : { area: 'home' }
              )
            }
            className="flex items-center gap-2 text-base lg:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-900 to-indigo-700 text-white text-xs font-extrabold inline-flex items-center justify-center shadow-xs">
              CL
            </span>
            <span>CampusLoop AI</span>
          </button>
        </div>

        <div className="hidden md:flex items-center gap-4 text-xs font-medium text-slate-600">
          <span className="whitespace-nowrap shrink-0 tabular-nums">
            {isStaffPortal
              ? `${user.role === 'moderator' ? 'Moderator Portal' : 'Administrator Portal'} · ${user.fullName}`
              : `${user.fullName} · ${user.departmentName}`}
          </span>
          {user.isDemo && <span className="text-indigo-700 font-semibold whitespace-nowrap shrink-0">Demo</span>}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isStaffPortal ? (
            <>
              <button
                type="button"
                onClick={() => setNotificationsOpen((prev) => !prev)}
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
                className={`relative px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 min-h-[36px] transition-colors ${
                  notificationsOpen
                    ? 'bg-indigo-50 text-indigo-900'
                    : 'text-slate-600 hover:text-indigo-900 hover:bg-slate-100'
                }`}
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 tabular-nums leading-none">
                    {unreadNotifications}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setAssistantOpen(true)}
                className="px-3 py-1.5 text-xs font-semibold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 min-h-[36px]"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">AI Assistant</span>
                <span className="sm:hidden">AI</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 flex max-w-[1440px] w-full mx-auto">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex flex-col justify-between w-64 shrink-0 bg-white border-r border-slate-200 p-4 gap-4">
          <div className="space-y-5">
            {/* Sidebar User Profile Card */}
            {(() => {
              const milestone = computeTrustMilestoneProgress(
                user.trustScore,
                user.completedTransactionsCount
              );
              return (
                <div
                  data-testid="sidebar-profile-card"
                  className="p-4 rounded-xl bg-gradient-to-br from-indigo-50/90 via-white to-slate-50 border border-indigo-200/80 shadow-xs space-y-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-900 to-indigo-700 text-white text-xs font-bold flex items-center justify-center shrink-0 shadow-xs">
                      {user.fullName
                        .split(/\s+/)
                        .map((p) => p[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-slate-900 truncate">{user.fullName}</p>
                      <p className="text-[11px] text-slate-600 inline-flex items-center gap-1 max-w-full">
                        {user.verificationStatus === 'verified' ? (
                          <ShieldCheck className="w-3 h-3 text-emerald-700 shrink-0" />
                        ) : (
                          <ShieldAlert className="w-3 h-3 text-amber-600 shrink-0" />
                        )}
                        <span className="truncate">
                          {isStaffPortal ? user.role.replace('_', ' ') : user.departmentName}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <TrustLevelBadge level={user.level} isNewMember={!user.hasSufficientTrustData} />
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-950 tabular-nums whitespace-nowrap">
                      <TrendingUp className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                      <span>Trust {user.trustScore}/100</span>
                    </span>
                  </div>

                  {!isStaffPortal && (
                    <div className="pt-2.5 border-t border-indigo-200/60 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>Completed</span>
                        </span>
                        <span
                          data-testid="sidebar-completed-tx-count"
                          className="font-bold text-slate-900 tabular-nums"
                        >
                          {user.completedTransactionsCount}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-valuenow={milestone.progressPct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={`Activity progress toward ${milestone.nextMilestoneLabel} milestone`}
                        className="w-full h-1.5 rounded-full bg-slate-200/80 overflow-hidden"
                      >
                        <div
                          data-testid="sidebar-activity-progress-bar"
                          className="h-full rounded-full bg-gradient-to-r from-indigo-700 to-indigo-500 transition-all duration-300"
                          style={{ width: `${milestone.progressPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600 tabular-nums">
                        <span className="truncate">
                          {milestone.currentTx}/{milestone.targetTx} toward {milestone.nextMilestoneLabel}
                        </span>
                        <span className="font-semibold text-indigo-800 shrink-0">{milestone.progressPct}%</span>
                      </div>
                    </div>
                  )}

                  {!isStaffPortal && (
                    <div className="space-y-2 pt-2.5 border-t border-indigo-200/60">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => navigateRoute({ area: 'profile', profileSection: 'overview' })}
                          className="text-[11px] font-semibold text-slate-700 hover:text-indigo-900 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <User className="w-3.5 h-3.5 text-indigo-700" />
                          <span>My Profile</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShareProfileOpen(true)}
                          aria-label="Share my profile"
                          title="Share my profile QR"
                          className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-indigo-200 text-indigo-900 rounded-md hover:bg-indigo-50 inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                        >
                          <Share2 className="w-3 h-3" />
                          Share
                        </button>
                      </div>
                      <button
                        type="button"
                        data-testid="sidebar-card-scan-qr"
                        onClick={() => {
                          setScannerMode('transaction');
                          setScannerOpen(true);
                        }}
                        className="w-full py-2 px-3 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shadow-xs"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>Scan QR</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {!isStaffPortal ? (
              <nav className="space-y-1" aria-label="Student sidebar navigation">
                <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Navigation
                </p>
                {studentNav.map((item) => {
                  const active = activeStudentArea === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigateRoute({ area: item.id })}
                      className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-indigo-900 text-white'
                          : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        {item.icon}
                        <span>{item.label}</span>
                      </span>
                      {typeof item.badge === 'number' && item.badge > 0 && (
                        <span
                          className={`text-[11px] font-bold px-1.5 py-0.5 rounded tabular-nums ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            ) : (
              <nav className="space-y-4" aria-label="Staff sidebar navigation">
                {(
                  [
                    ['ops', 'Operations'],
                    ['mod', 'Safety & Moderation'],
                    ['cfg', 'Insights & Config'],
                  ] as const
                ).map(([groupKey, groupTitle]) => (
                  <div key={groupKey} className="space-y-1">
                    <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      {groupTitle}
                    </p>
                    {staffNav
                      .filter((i) => i.group === groupKey)
                      .map((item) => {
                        const active = adminSection === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => navigateRoute({ area: 'admin', adminSection: item.id })}
                            className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-indigo-900 text-white'
                                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            {item.icon}
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                  </div>
                ))}
              </nav>
            )}
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-2">
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-slate-50 rounded-lg"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </aside>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-12 min-w-0">
          {isStaffPortal ? (
            <AdminPortal
              user={user}
              section={adminSection}
              demoModeEnabled={bootstrap.demoModeEnabled}
              categories={bootstrap.categories}
              settings={bootstrap.settings}
              onSectionChange={(s) => navigateRoute({ area: 'admin', adminSection: s })}
              onSettingsUpdated={(s) => setBootstrap({ ...bootstrap, settings: s })}
              onRefreshBootstrap={() => void loadBootstrap(false)}
            />
          ) : activeStudentArea === 'home' ? (
            <StudentDashboard
              user={user}
              unreadNotifications={unreadNotifications}
              onOpenNotifications={() => setNotificationsOpen(true)}
              onSearch={(q) => navigateRoute({ area: 'explore', exploreQuery: q })}
              onNavigate={(area, extra) => {
                if (area === 'explore') {
                  navigateRoute({ area: 'explore', ...extra });
                } else if (area === 'list') {
                  navigateRoute({ area: 'list', ...extra });
                } else if (area === 'activity') {
                  navigateRoute({ area: 'activity', ...extra });
                } else if (area === 'profile') {
                  navigateRoute({ area: 'profile', ...extra });
                } else {
                  navigateRoute({ area: 'home' });
                }
              }}
              onOpenResource={(id) => navigateRoute({ area: 'explore', resourceId: id })}
              onOpenTransaction={(txId) => navigateRoute({ area: 'activity', transactionId: txId })}
            />
          ) : activeStudentArea === 'explore' ? (
            <ExploreMarketplace
              categories={bootstrap.categories}
              departments={bootstrap.departments}
              searchPreset={explorePreset}
              initialSubTab={route.exploreSub ?? 'browse'}
              onSubTabChange={(sub) => navigateRoute({ area: 'explore', exploreSub: sub })}
              onOpenResource={(id) => navigateRoute({ area: 'explore', resourceId: id })}
            />
          ) : activeStudentArea === 'list' ? (
            <ListResourceForm
              user={user}
              categories={bootstrap.categories}
              settings={bootstrap.settings}
              initialSubTab={route.listTab}
              onOpenResource={(id) => navigateRoute({ area: 'explore', resourceId: id })}
              onCreated={() => void loadBootstrap(false)}
            />
          ) : activeStudentArea === 'activity' ? (
            <ActivityCenter
              user={user}
              initialTab={route.activityTab}
              initialFilter={route.activityFilter}
              initialConversationId={route.conversationId ?? null}
              unreadMessages={unreadMessages}
              onTabChange={(tab) => navigateRoute({ area: 'activity', activityTab: tab })}
              onUnreadUpdated={refreshUnread}
              onOpenTransaction={(txId) => navigateRoute({ area: 'activity', transactionId: txId })}
              onOpenScanner={() => {
                setScannerMode('transaction');
                setScannerOpen(true);
              }}
              onUpdated={() => void loadBootstrap(false)}
            />
          ) : (
            <ProfileView
              departments={bootstrap.departments}
              initialSection={route.profileSection}
              onSectionChange={(sec) => navigateRoute({ area: 'profile', profileSection: sec })}
              onUserUpdated={(u) => setUser(u)}
              onOpenShareProfile={() => setShareProfileOpen(true)}
              onOpenConnectScanner={() => {
                setScannerMode('connection');
                setScannerOpen(true);
              }}
              onOpenConversation={(convId) =>
                navigateRoute({ area: 'activity', activityTab: 'inbox', conversationId: convId })
              }
              onNavigate={(area, extra) => navigateRoute({ area: area as PrimaryStudentRoute, ...extra })}
              onLogout={handleLogout}
            />
          )}
        </main>
      </div>

      {/* Notifications Popover / Slide-Over Drawer */}
      {notificationsOpen && !isStaffPortal && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/35 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Notifications"
          onClick={() => setNotificationsOpen(false)}
        >
          <div
            className="w-full max-w-2xl bg-white h-full overflow-y-auto p-5 sm:p-6 shadow-xl border-l border-slate-200 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-indigo-700" />
                <span className="text-sm font-bold text-slate-900">CampusLoop Alerts</span>
              </div>
              <button
                type="button"
                onClick={() => setNotificationsOpen(false)}
                aria-label="Close notifications"
                className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <NotificationsView
              onNavigate={(t, linkId, type) => handleDeepLink(t, linkId, type)}
              onReadChanged={() => void refreshUnread()}
            />
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation — Student (Fixed 5 Destinations: Home, Explore, List, Activity, Profile) */}
      {!isStaffPortal ? (
        <nav
          aria-label="Student mobile bottom navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 safe-bottom"
        >
          <div className="grid grid-cols-5 h-14 items-center">
            <button
              type="button"
              onClick={() => navigateRoute({ area: 'home' })}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium ${
                activeStudentArea === 'home' ? 'text-indigo-900 font-semibold' : 'text-slate-500'
              }`}
            >
              <Home className="w-4 h-4" />
              <span>Home</span>
            </button>
            <button
              type="button"
              onClick={() => navigateRoute({ area: 'explore' })}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium ${
                activeStudentArea === 'explore' ? 'text-indigo-900 font-semibold' : 'text-slate-500'
              }`}
            >
              <Compass className="w-4 h-4" />
              <span>Explore</span>
            </button>
            <div className="flex items-center justify-center">
              <button
                type="button"
                aria-label="List Resource"
                onClick={() => navigateRoute({ area: 'list' })}
                className={`-mt-4 w-12 h-12 rounded-xl flex items-center justify-center shadow-md border-2 border-white transition-transform active:scale-95 ${
                  activeStudentArea === 'list' ? 'bg-indigo-950 text-white' : 'bg-indigo-700 text-white'
                }`}
              >
                <Plus className="w-5 h-5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => navigateRoute({ area: 'activity' })}
              className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium ${
                activeStudentArea === 'activity' ? 'text-indigo-900 font-semibold' : 'text-slate-500'
              }`}
            >
              <Activity className="w-4 h-4" />
              <span>Activity</span>
              {unreadMessages > 0 && (
                <span className="absolute top-1.5 right-3 w-2 h-2 rounded-full bg-indigo-700" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => navigateRoute({ area: 'profile' })}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium ${
                activeStudentArea === 'profile' ? 'text-indigo-900 font-semibold' : 'text-slate-500'
              }`}
            >
              <User className="w-4 h-4" />
              <span>Profile</span>
            </button>
          </div>
        </nav>
      ) : (
        /* Mobile Bottom Navigation — Admin / Moderator */
        <nav
          aria-label="Admin mobile bottom navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 safe-bottom"
        >
          <div className="grid grid-cols-5 h-14 items-center">
            {(
              [
                { id: 'overview', label: 'Overview', icon: <Home className="w-4 h-4" /> },
                { id: 'users', label: 'Users', icon: <Users className="w-4 h-4" /> },
                { id: 'transactions', label: 'Txns', icon: <Activity className="w-4 h-4" /> },
                { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" /> },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setAdminMoreSheetOpen(false);
                  navigateRoute({ area: 'admin', adminSection: item.id });
                }}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium ${
                  adminSection === item.id ? 'text-indigo-900 font-semibold' : 'text-slate-500'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setAdminMoreSheetOpen(true)}
              aria-expanded={adminMoreSheetOpen}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium ${
                mobileAdminMoreActive || adminMoreSheetOpen ? 'text-indigo-900 font-semibold' : 'text-slate-500'
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
              <span>More</span>
            </button>
          </div>
        </nav>
      )}

      {/* Admin Mobile "More" Bottom Sheet */}
      {adminMoreSheetOpen && isStaffPortal && (
        <div
          className="lg:hidden fixed inset-0 z-40 bg-slate-950/45 flex items-end"
          role="dialog"
          aria-modal="true"
          aria-label="Staff navigation options"
          onClick={() => setAdminMoreSheetOpen(false)}
        >
          <div
            className="w-full bg-white rounded-t-2xl border-t border-slate-200 p-5 pb-8 space-y-4 max-h-[82vh] overflow-y-auto safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <p className="text-sm font-bold text-slate-900">{user.fullName}</p>
                <p className="text-xs text-slate-500">{user.role.replace('_', ' ')}</p>
              </div>
              <button
                type="button"
                onClick={() => setAdminMoreSheetOpen(false)}
                aria-label="Close menu"
                className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {staffNav
                .filter((i) => !['overview', 'users', 'transactions', 'analytics'].includes(i.id))
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigateRoute({ area: 'admin', adminSection: item.id });
                      setAdminMoreSheetOpen(false);
                    }}
                    className={`flex items-center gap-2 p-3 rounded-xl border text-left text-xs font-semibold min-h-[48px] ${
                      adminSection === item.id
                        ? 'bg-indigo-900 text-white border-indigo-900'
                        : 'bg-slate-50 text-slate-800 border-slate-200'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full py-3 text-xs font-semibold text-red-700 border border-red-200 bg-red-50 rounded-xl inline-flex items-center justify-center gap-2 min-h-[44px]"
            >
              <LogOut className="w-4 h-4" /> Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Modals & Drawers */}
      <ResourceDetailModal
        resourceId={route.resourceId ?? null}
        user={user}
        onClose={() => navigateRoute({ area: 'explore', exploreSub: route.exploreSub ?? 'browse' })}
        onOpenResource={(id) => navigateRoute({ area: 'explore', resourceId: id })}
        onManageOwnListings={() => navigateRoute({ area: 'list', listTab: 'mine' })}
        onOpenConversation={(convId) =>
          navigateRoute({ area: 'activity', activityTab: 'inbox', conversationId: convId })
        }
        onActionSuccess={(msg) => {
          pushToast(msg, 'success');
          void loadBootstrap(false);
        }}
      />

      <TransactionDetailModal
        txId={route.transactionId ?? null}
        user={user}
        onClose={() => navigateRoute({ area: 'activity', activityTab: route.activityTab ?? 'borrowing' })}
        onOpenScanner={() => {
          setScannerMode('transaction');
          setScannerOpen(true);
        }}
        onUpdated={() => void loadBootstrap(false)}
      />

      <QrScannerModal
        open={scannerOpen}
        initialMode={scannerMode}
        onClose={() => setScannerOpen(false)}
        onVerified={(res) => {
          pushToast(`QR verified (${res.purpose}): transaction status updated.`, 'success');
          void loadBootstrap(false);
          navigateRoute({ area: 'activity', transactionId: res.txId });
        }}
        onConnected={(peer) => {
          pushToast(`Connected with ${peer.fullName} (${peer.level})!`, 'success');
          void refreshUnread();
        }}
      />

      <ShareProfileModal
        open={shareProfileOpen}
        user={user}
        onClose={() => setShareProfileOpen(false)}
        onOpenConnectScanner={() => {
          setScannerMode('connection');
          setScannerOpen(true);
        }}
      />

      <AssistantDrawer
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        onOpenResource={(id) => {
          setAssistantOpen(false);
          navigateRoute({ area: 'explore', resourceId: id });
        }}
        onNavigate={(tab) => {
          setAssistantOpen(false);
          handleDeepLink(tab);
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <CampusLoopShell />
      </ToastProvider>
    </ErrorBoundary>
  );
}
