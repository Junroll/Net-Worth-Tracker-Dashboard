import { Routes, Route, useLocation, Navigate } from "react-router-dom";
import PillNav from "./components/ui/PillNav";
import Dashboard from "./Dashboard";
import Holdings from "./Holdings";
import Equities from "./Equities";
import Crypto from "./Crypto";
import Chat from "./Chat";
import Goals from "./Goals";
import Settings from "./Settings";
import SettingsCustomizations from "./SettingsCustomizations";
import Analysis from "./Analysis";
import { AnimatePresence } from "framer-motion";
import { useMemo } from "react";
import Aurora from "./components/ui/Aurora";
import { SettingsProvider, useSettings } from "./lib/SettingsContext";

function AppContent() {
  const location = useLocation();
  const { activeUI, settings } = useSettings();

  const isHoldingsSection = location.pathname.startsWith('/holdings');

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
      { label: 'Goals', href: '/goals' },
      { label: 'Settings', href: '/settings' }
    ] : [
      { label: 'Dashboard', href: '/' },
      { label: 'Holdings', href: '/holdings' },
      { label: 'Analytics', href: '/analytics' },
      { label: 'Chat', href: '/chat' },
      { label: 'Goals', href: '/goals' },
      { label: 'Settings', href: '/settings' }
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
          <div className="flex justify-center mb-2 z-[50] relative">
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
          </div>

          <AnimatePresence mode="wait">
            <Routes location={location} key={location.pathname}>
              <Route path="/" element={<Dashboard />} />
              <Route path="/holdings" element={<Holdings />} />
              <Route path="/holdings/equities" element={<Equities />} />
              <Route path="/holdings/crypto" element={<Crypto />} />
              <Route path="/analytics" element={<Analysis />} />
              <Route path="/chat" element={settings.enableAI ? <Chat /> : <Navigate to="/" replace />} />
              <Route path="/goals" element={<Goals />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/settings/customizations" element={<SettingsCustomizations />} />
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
