import { Routes, Route, useLocation, Navigate } from "react-router-dom";
import PillNav from "./shared/components/ui/PillNav";
import Dashboard from './dashboard-pages/Dashboard';
import Holdings from './dashboard-pages/Holdings';
import Equities from './dashboard-pages/Equities';
import Crypto from './dashboard-pages/Crypto';
import Chat from './dashboard-pages/Chat';
import Goals from './dashboard-pages/Goals';
import Settings from './dashboard-pages/Settings';
import SettingsCustomizations from './dashboard-pages/SettingsCustomizations';
import SettingsAlerts from './dashboard-pages/SettingsAlerts';
import Analysis from './dashboard-pages/Analysis';
import CommandCenter from './cc-panes/CommandCenter';
import TasksBoard from './dashboard-pages/TasksBoard';
import DemoBank from './dashboard-pages/DemoBank';
import { AnimatePresence, motion } from "framer-motion";
import { useState, useEffect } from "react";
import { Bell, Settings as SettingsIcon } from "lucide-react";
import Aurora from "./shared/components/ui/Aurora";
import { SettingsProvider, useSettings } from "./shared/lib/SettingsContext";
import { getAlerts, markAlertRead } from "./shared/lib/api";
import { useNavigate } from "react-router-dom";

function AppContent() {
  const location = useLocation();
  const { activeUI, settings } = useSettings();

  const isHoldingsSection = location.pathname.startsWith('/holdings');
  const isGoalsSection = location.pathname.startsWith('/goals');
  const isCommandCenter = settings.layoutMode === 'command-center' && location.pathname === '/';
  const isDemo = location.pathname === '/demo';

  const navItems = (() => {
    const baseItems = isHoldingsSection ? [
      { label: 'Dashboard', href: '/' },
      {
        grouped: [
          { label: 'Holdings', href: '/holdings' },
          { label: 'Equities', href: '/holdings/equities' },
          { label: 'Crypto', href: '/holdings/crypto' },
        ]
      },
      { label: 'Analytics', href: '/analytics' },
      { label: 'Chat', href: '/chat' },
      { label: 'Goals', href: '/goals' }
    ] : isGoalsSection ? [
      { label: 'Dashboard', href: '/' },
      { label: 'Holdings', href: '/holdings' },
      { label: 'Analytics', href: '/analytics' },
      { label: 'Chat', href: '/chat' },
      {
        grouped: [
          { label: 'Goals', href: '/goals' },
          { label: 'Tasks', href: '/goals/tasks' },
        ]
      }
    ] : [
      { label: 'Dashboard', href: '/' },
      { label: 'Holdings', href: '/holdings' },
      { label: 'Analytics', href: '/analytics' },
      { label: 'Chat', href: '/chat' },
      { label: 'Goals', href: '/goals' }
    ];

    if (settings.enableAI === false) {
      return baseItems.map(item => {
        if (item.grouped) {
          return { ...item, grouped: item.grouped.filter(g => !g.href?.includes('/chat') && !g.label?.toLowerCase().includes('chat')) };
        }
        return item;
      }).filter(item => !item.href?.includes('/chat') && !item.label?.toLowerCase().includes('chat'));
    }

    return baseItems;
  })();

  const [alerts, setAlerts] = useState([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    const fetchAlerts = async () => {
      try {
        const data = await getAlerts(5);
        if (!cancelled) setAlerts(data);
      } catch (e) {
        console.error("Failed to fetch alerts", e);
      }
    };
    fetchAlerts();
    const interval = setInterval(fetchAlerts, 60000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  const unreadCount = alerts.filter(a => !a.read).length;

  const handleMarkAsRead = async (id) => {
    await markAlertRead(id);
    setAlerts(prev => prev.map(a => a.id === id ? { ...a, read: true } : a));
  };

  if (isDemo) {
    return (
      <AnimatePresence mode="wait">
        <Routes location={location} key={location.pathname}>
          <Route path="/demo" element={<DemoBank />} />
        </Routes>
      </AnimatePresence>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--color-primary)] text-white p-4 md:p-8 relative overflow-x-hidden">
      <div className="fixed inset-0 z-0 pointer-events-none opacity-50">
        <Aurora
          colorStops={activeUI.aurora.colorStops}
          amplitude={activeUI.aurora.amplitude}
          blend={activeUI.aurora.blend}
          speed={activeUI.aurora.speed}
        />
      </div>

      <div className="relative z-10">
        {/* Navigation and Global Icons Row */}
        {!isCommandCenter && (
          <div className="relative flex justify-center mb-8 z-[50]">
            <PillNav
              items={navItems}
              activeHref={location.pathname}
              baseColor="#060010"
              pillColor="#1e1b4b"
              hoveredPillTextColor="#a78bfa"
              pillTextColor="#e2e8f0"
              activePillBgColor="#4f46e5"
              activePillTextColor="#ffffff"
            />

            {/* Global Header Icons - Aligned horizontally with PillNav */}
            <div className="absolute right-0 top-1/2 -translate-y-1/2 flex items-center gap-4 hidden md:flex">
              <div className="relative">
                <button
                  onClick={() => setShowNotifications(!showNotifications)}
                  className="p-2 rounded-xl bg-slate-900/50 border border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800 transition-all relative"
                >
                  <Bell className="w-5 h-5" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 bg-indigo-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[20px] text-center shadow-lg shadow-indigo-500/20">
                      {unreadCount}
                    </span>
                  )}
                </button>

                <AnimatePresence>
                  {showNotifications && (
                    <motion.div
                      initial={{ opacity: 0, y: 10, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 10, scale: 0.95 }}
                      className="absolute top-full right-0 mt-3 w-80 bg-[#060010] border border-[#392e4e] rounded-2xl shadow-2xl overflow-hidden z-[110]"
                    >
                      <div className="p-4 border-b border-[#392e4e] flex justify-between items-center">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Alerts</h3>
                        <span className="text-[10px] text-slate-500">{unreadCount} New</span>
                      </div>
                      <div className="max-h-96 overflow-y-auto custom-scrollbar">
                        {alerts.length === 0 ? (
                          <div className="p-8 text-center text-slate-500 text-xs">
                            <Bell className="w-8 h-8 mx-auto mb-2 opacity-20" />
                            No alerts at this time.
                          </div>
                        ) : (
                          alerts.map(alert => (
                            <div
                              key={alert.id}
                              className={`p-4 border-b border-[#392e4e]/50 hover:bg-white/5 transition-colors relative cursor-pointer ${!alert.read ? 'bg-indigo-500/5' : ''}`}
                              onClick={() => handleMarkAsRead(alert.id)}
                            >
                              {!alert.read && <div className="absolute top-5 left-2 w-1.5 h-1.5 rounded-full bg-indigo-500" />}
                              <p className="text-xs font-semibold text-white mb-1 pl-2">{alert.title}</p>
                              <p className="text-[10px] text-slate-400 pl-2 leading-relaxed">{alert.message}</p>
                            </div>
                          ))
                        )}
                      </div>
                      {alerts.length > 0 && (
                        <button
                          onClick={() => navigate('/settings/alerts')}
                          className="w-full p-3 text-[10px] font-bold uppercase tracking-widest text-indigo-400 hover:bg-indigo-500/10 transition-colors"
                        >
                          View All History
                        </button>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <button
                onClick={() => navigate('/settings')}
                className="p-2 rounded-xl bg-slate-900/50 border border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800 transition-all"
              >
                <SettingsIcon className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}

          <AnimatePresence mode="wait">
            <Routes location={location} key={location.pathname}>
              <Route path="/" element={
                settings.layoutMode === 'command-center' ? <CommandCenter /> : <Dashboard />
              } />
              <Route path="/holdings" element={<Holdings />} />
              <Route path="/holdings/equities" element={<Equities />} />
              <Route path="/holdings/crypto" element={<Crypto />} />
              <Route path="/analytics" element={<Analysis />} />
              <Route path="/chat" element={settings.enableAI ? <Chat /> : <Navigate to="/" replace />} />
              <Route path="/goals" element={<Goals />} />
              <Route path="/goals/tasks" element={<TasksBoard />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/settings/customizations" element={<SettingsCustomizations />} />
              <Route path="/settings/alerts" element={<SettingsAlerts />} />
            </Routes>
          </AnimatePresence>
        </div>
      </div>
  );
}

function App() {
  return (
    <SettingsProvider>
      <AppContent />
    </SettingsProvider>
  );
}

export default App;
