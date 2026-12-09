import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  Archive,
  BarChart3,
  Bell,
  Compass,
  DatabaseBackup,
  HardDrive,
  LayoutDashboard,
  Map as MapIcon,
  Network,
  Power,
  Server,
  ShieldCheck,
  Terminal,
  Workflow,
  Wrench,
} from 'lucide-react';
import { api } from './api';
import type { Host, OverviewData, Service } from './types';
import { HostModal, ServiceModal } from './components/Modals';
import { LoginScreen, SecurityModal } from './components/AuthOverlay';
import { ServiceDrawer } from './components/ServiceDrawer';
import { SystemBackupModal } from './components/SystemBackupModal';
import { TopBar } from './components/TopBar';
const AutomationPage = lazy(() => import('./pages/AutomationPage').then((m) => ({ default: m.AutomationPage })));
const BackupsPage = lazy(() => import('./pages/BackupsPage').then((m) => ({ default: m.BackupsPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const DiscoveryPage = lazy(() => import('./pages/DiscoveryPage').then((m) => ({ default: m.DiscoveryPage })));
const GovernancePage = lazy(() => import('./pages/GovernancePage').then((m) => ({ default: m.GovernancePage })));
const HostsPage = lazy(() => import('./pages/HostsPage').then((m) => ({ default: m.HostsPage })));
const IncidentsPage = lazy(() => import('./pages/IncidentsPage').then((m) => ({ default: m.IncidentsPage })));
const InventoryPage = lazy(() => import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const ResourcesPage = lazy(() => import('./pages/ResourcesPage').then((m) => ({ default: m.ResourcesPage })));
const SlaPage = lazy(() => import('./pages/SlaPage').then((m) => ({ default: m.SlaPage })));
const SnmpPage = lazy(() => import('./pages/SnmpPage').then((m) => ({ default: m.SnmpPage })));
const SshPage = lazy(() => import('./pages/SshPage').then((m) => ({ default: m.SshPage })));
const ToolsPage = lazy(() => import('./pages/ToolsPage').then((m) => ({ default: m.ToolsPage })));
const TopologyPage = lazy(() => import('./pages/TopologyPage').then((m) => ({ default: m.TopologyPage })));

type TabId =
  | 'dashboard'
  | 'resources'
  | 'hosts'
  | 'topology'
  | 'discovery'
  | 'snmp'
  | 'ssh'
  | 'automation'
  | 'backups'
  | 'tools'
  | 'incidents'
  | 'inventory'
  | 'sla'
  | 'notifications'
  | 'governance';

export default function App() {
  const [tab, setTab] = useState<TabId>('dashboard');
  const [resourceFilter, setResourceFilter] = useState<string>('ALL');
  const [globalSearch, setGlobalSearch] = useState('');

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [hosts, setHosts] = useState<Host[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);

  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(null);
  const [sshTargetAddress, setSshTargetAddress] = useState<string>('');
  const [sshAutoConnectSeq, setSshAutoConnectSeq] = useState<number>(0);
  const [showHostModal, setShowHostModal] = useState(false);
  const [showServiceModal, setShowServiceModal] = useState<{ open: boolean; hostId?: number }>({
    open: false,
  });
  const [isDesktopApp, setIsDesktopApp] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('legion_theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    return localStorage.getItem('legion_sound_alerts') !== '0';
  });
  const [authChecked, setAuthChecked] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [authUser, setAuthUser] = useState('admin');
  const [showSecurityModal, setShowSecurityModal] = useState(false);
  const [showSystemBackup, setShowSystemBackup] = useState(false);
  const prevAlertCountRef = useRef<number | null>(null);

  const playAlertChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.14);
        gain.gain.setValueAtTime(0.08, now + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.14);
        osc.stop(now + i * 0.14 + 0.22);
      });
    } catch {
      // ignore audio autoplay restrictions
    }
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      localStorage.setItem('legion_sound_alerts', next ? '1' : '0');
      if (next && 'Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
      return next;
    });
  }, []);

  // Check optional auth state on startup and on any 401 event
  useEffect(() => {
    const checkAuth = () => {
      api
        .getAuthStatus()
        .then((st) => {
          setAuthEnabled(st.enabled);
          setAuthenticated(st.authenticated);
          if (st.username) setAuthUser(st.username);
        })
        .catch(() => {})
        .finally(() => setAuthChecked(true));
    };
    checkAuth();
    const onAuthRequired = () => {
      setAuthEnabled(true);
      setAuthenticated(false);
    };
    window.addEventListener('legion-auth-required', onAuthRequired);
    return () => window.removeEventListener('legion-auth-required', onAuthRequired);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(theme);
    localStorage.setItem('legion_theme', theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const quitDesktopApp = useCallback(() => {
    const bridge = (window as unknown as { pywebview?: { api?: { quit?: () => void } } }).pywebview;
    if (bridge?.api?.quit) {
      bridge.api.quit();
    }
  }, []);

  // Detect pywebview desktop mode & support Ctrl+C to quit when no text is selected
  useEffect(() => {
    const checkBridge = () => {
      const bridge = (window as unknown as { pywebview?: { api?: { quit?: () => void } } }).pywebview;
      if (bridge?.api?.quit) setIsDesktopApp(true);
    };
    checkBridge();
    window.addEventListener('pywebviewready', checkBridge);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
        const activeTag = document.activeElement?.tagName;
        const inTerminal = Boolean(document.activeElement?.closest('.xterm'));
        const hasSelection = Boolean(window.getSelection()?.toString());
        if (!hasSelection && !inTerminal && activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
          const bridge = (window as unknown as { pywebview?: { api?: { quit?: () => void } } }).pywebview;
          if (bridge?.api?.quit) {
            e.preventDefault();
            bridge.api.quit();
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pywebviewready', checkBridge);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [ov, hs, svcs] = await Promise.all([
        api.getOverview(),
        api.listHosts(),
        api.listServices(),
      ]);
      setOverview(ov);
      setHosts(hs);
      setServices(svcs);

      // Trigger subtle NOC chime + desktop toast when new CRITICAL / DOWN alert appears
      const currCrit = (ov.hosts?.DOWN ?? 0) + (ov.services?.unhandled_critical ?? 0);
      if (prevAlertCountRef.current !== null && currCrit > prevAlertCountRef.current && soundEnabled) {
        playAlertChime();
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification('Legion_Network — Alerte Critique', {
            body: `${ov.hosts?.DOWN ?? 0} hôte(s) DOWN · ${ov.services?.unhandled_critical ?? 0} service(s) CRITICAL`,
          });
        }
      }
      prevAlertCountRef.current = currCrit;
    } catch {
      // Keep last known data if backend temporarily restarts
    } finally {
      setRefreshing(false);
    }
  }, [soundEnabled, playAlertChime]);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 15000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  // Live WebSocket subscription
  useEffect(() => {
    if (authEnabled && !authenticated) {
      setWsConnected(false);
      return;
    }
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = localStorage.getItem('legion_auth_token') || '';
      const qs = token ? `?token=${encodeURIComponent(token)}` : '';
      ws = new WebSocket(`${proto}//${window.location.host}/ws${qs}`);
      ws.onopen = () => setWsConnected(true);
      ws.onmessage = () => {
        refreshAll();
      };
      ws.onclose = (ev) => {
        setWsConnected(false);
        if (ev.code === 4401) {
          window.dispatchEvent(new Event('legion-auth-required'));
          return;
        }
        reconnectTimer = setTimeout(connect, 4000);
      };
      ws.onerror = () => {
        ws?.close();
      };
    };
    connect();

    return () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [refreshAll, authEnabled, authenticated]);

  const unhandledCount =
    (overview?.services.unhandled_critical ?? 0) + (overview?.services.unhandled_warning ?? 0);

  const navItems: Array<{ id: TabId; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'dashboard', label: 'Tableau de bord', icon: <LayoutDashboard className="h-4 w-4" /> },
    {
      id: 'resources',
      label: 'Statut Ressources',
      icon: <Activity className="h-4 w-4" />,
      badge: unhandledCount || undefined,
    },
    { id: 'hosts', label: 'Hôtes & Inventaire', icon: <Server className="h-4 w-4" /> },
    { id: 'inventory', label: 'Parc Matériel SNMP', icon: <HardDrive className="h-4 w-4" /> },
    { id: 'topology', label: 'Carte Réseau', icon: <MapIcon className="h-4 w-4" /> },
    { id: 'discovery', label: 'Découverte Réseau', icon: <Compass className="h-4 w-4" /> },
    { id: 'snmp', label: 'Explorateur SNMP', icon: <Network className="h-4 w-4" /> },
    { id: 'ssh', label: 'Console SSH', icon: <Terminal className="h-4 w-4" /> },
    { id: 'automation', label: 'Automatisation', icon: <Workflow className="h-4 w-4" /> },
    { id: 'backups', label: 'Configs & Backups', icon: <Archive className="h-4 w-4" /> },
    { id: 'tools', label: 'Outils & Syslog', icon: <Wrench className="h-4 w-4" /> },
    {
      id: 'incidents',
      label: 'Incidents & Downtime',
      icon: <AlertOctagon className="h-4 w-4" />,
      badge: overview?.services.unhandled_critical || undefined,
    },
    { id: 'sla', label: 'Rapports SLA', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'notifications', label: 'Notifications', icon: <Bell className="h-4 w-4" /> },
    { id: 'governance', label: 'Gouvernance & Audit', icon: <ShieldCheck className="h-4 w-4" /> },
  ];

  const handleQuickFilter = (status: string) => {
    setResourceFilter(status);
    setTab('resources');
  };

  if (authChecked && authEnabled && !authenticated) {
    return (
      <LoginScreen
        onAuthenticated={(u) => {
          setAuthUser(u);
          setAuthenticated(true);
          refreshAll();
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Sidebar (Centreon-inspired navigation) */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-800/90 bg-slate-950 md:flex">
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-4 py-4">
          <img
            src="/favicon.svg"
            alt="Legion_Network"
            className="h-9 w-9 rounded-xl shadow-lg shadow-sky-500/20"
          />
          <div>
            <div className="text-sm font-bold tracking-tight text-white">Legion_Network</div>
            <div className="text-[10px] font-medium uppercase tracking-wider text-sky-400">
              IT & Network Monitor
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-xs font-medium transition ${
                  active
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    : 'text-slate-400 border border-transparent hover:bg-slate-900 hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  {item.label}
                </span>
                {item.badge != null && item.badge > 0 && (
                  <span className="rounded-full bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-400">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-3.5 text-[11px] text-slate-500">
          <div className="font-medium text-slate-400">Moteur Legion_Network v1.0</div>
          <div className="mt-0.5">Ping • TCP • HTTP • SNMP v2c</div>
          <button
            type="button"
            onClick={() => setShowSystemBackup(true)}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-300 transition hover:bg-sky-500/20"
          >
            <DatabaseBackup className="h-3.5 w-3.5" /> Backup / Restore .zip
          </button>
          {isDesktopApp && (
            <button
              onClick={quitDesktopApp}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
            >
              <Power className="h-3.5 w-3.5" /> Quitter (Ctrl+C)
            </button>
          )}
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          overview={overview}
          wsConnected={wsConnected}
          globalSearch={globalSearch}
          onGlobalSearchChange={setGlobalSearch}
          onRefresh={refreshAll}
          refreshing={refreshing}
          onQuickFilter={handleQuickFilter}
          theme={theme}
          onToggleTheme={toggleTheme}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSound}
          authEnabled={authEnabled}
          onOpenSecurity={() => setShowSecurityModal(true)}
        />

        {showSecurityModal && (
          <SecurityModal
            authEnabled={authEnabled}
            currentUsername={authUser}
            onClose={() => setShowSecurityModal(false)}
            onAuthChanged={(en, u) => {
              setAuthEnabled(en);
              setAuthUser(u);
              setAuthenticated(true);
            }}
            onLogout={() => {
              localStorage.removeItem('legion_auth_token');
              setShowSecurityModal(false);
              setAuthenticated(false);
            }}
          />
        )}

        {showSystemBackup && (
          <SystemBackupModal
            onClose={() => setShowSystemBackup(false)}
            onRestored={() => {
              refreshAll();
            }}
          />
        )}

        {/* Mobile Nav */}
        <div className="flex gap-1 overflow-x-auto border-b border-slate-800 bg-slate-900/60 p-2 md:hidden">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                tab === item.id ? 'bg-sky-600 text-white' : 'text-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="mx-auto w-full max-w-[1520px] flex-1 p-5">
          <Suspense
            fallback={
              <div className="flex h-64 items-center justify-center text-xs text-slate-400">
                Chargement du module...
              </div>
            }
          >
          {tab === 'dashboard' && (
            <DashboardPage
              overview={overview}
              onSelectService={setSelectedServiceId}
              onNavigate={(nextTab, filter) => {
                if (filter) setResourceFilter(filter);
                setTab(nextTab as TabId);
              }}
            />
          )}

          {tab === 'resources' && (
            <ResourcesPage
              services={services}
              hosts={hosts}
              initialFilterStatus={resourceFilter}
              globalSearch={globalSearch}
              onSelectService={setSelectedServiceId}
              onOpenAddService={() => setShowServiceModal({ open: true })}
              onRefresh={refreshAll}
            />
          )}

          {tab === 'hosts' && (
            <HostsPage
              hosts={hosts}
              globalSearch={globalSearch}
              onOpenAddHost={() => setShowHostModal(true)}
              onOpenAddServiceForHost={(hostId) => setShowServiceModal({ open: true, hostId })}
              onOpenSsh={(addr) => {
                setSshTargetAddress(addr);
                setSshAutoConnectSeq((n) => n + 1);
                setTab('ssh');
              }}
              onRefresh={refreshAll}
            />
          )}

          {tab === 'topology' && (
            <TopologyPage
              overview={overview}
              onOpenSsh={(addr, autoConnect) => {
                setSshTargetAddress(addr);
                if (autoConnect) setSshAutoConnectSeq((n) => n + 1);
                setTab('ssh');
              }}
              onRefreshGlobal={refreshAll}
            />
          )}

          {tab === 'inventory' && <InventoryPage />}

          {tab === 'discovery' && (
            <DiscoveryPage hosts={hosts} onImported={refreshAll} />
          )}

          {tab === 'snmp' && (
            <SnmpPage services={services} onSelectService={setSelectedServiceId} />
          )}

          {tab === 'ssh' && (
            <SshPage
              hosts={hosts}
              initialHostAddress={sshTargetAddress}
              autoConnectSeq={sshAutoConnectSeq}
            />
          )}

          {tab === 'automation' && <AutomationPage hosts={hosts} />}

          {tab === 'backups' && <BackupsPage hosts={hosts} />}

          {tab === 'tools' && <ToolsPage hosts={hosts} />}

          {tab === 'incidents' && (
            <IncidentsPage
              onSelectService={setSelectedServiceId}
              onRefreshGlobal={refreshAll}
            />
          )}

          {tab === 'sla' && <SlaPage onSelectService={setSelectedServiceId} />}

          {tab === 'notifications' && <NotificationsPage />}

          {tab === 'governance' && <GovernancePage hosts={hosts} services={services} />}
          </Suspense>
        </main>
      </div>

      {/* Centreon-style Slide-Over Resource Details Drawer */}
      <ServiceDrawer
        serviceId={selectedServiceId}
        onClose={() => setSelectedServiceId(null)}
        onChanged={refreshAll}
      />

      {/* Modals */}
      {showHostModal && (
        <HostModal onClose={() => setShowHostModal(false)} onSaved={refreshAll} />
      )}

      {showServiceModal.open && (
        <ServiceModal
          hosts={hosts}
          defaultHostId={showServiceModal.hostId}
          onClose={() => setShowServiceModal({ open: false })}
          onSaved={refreshAll}
        />
      )}
    </div>
  );
}
