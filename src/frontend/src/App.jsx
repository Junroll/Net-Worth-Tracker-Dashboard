import { Routes, Route, useLocation } from "react-router-dom";
import PillNav from "./components/ui/PillNav";
import Dashboard from "./Dashboard";
import Holdings from "./Holdings";
import Equities from "./Equities";
import Crypto from "./Crypto";
import Goals from "./Goals";
import Settings from "./Settings";
import { AnimatePresence } from "framer-motion";
import { useMemo } from "react";
import Aurora from "./components/ui/Aurora";
import { SettingsProvider } from "./lib/SettingsContext";

function App() {
  const location = useLocation();

  const isHoldingsSection = location.pathname.startsWith('/holdings');

  const navItems = useMemo(() => {
    if (isHoldingsSection) {
      return [
        { label: 'Dashboard', href: '/' },
        {
          grouped: [
            { label: 'Holdings', href: '/holdings' },
            { label: 'Equities', href: '/holdings/equities' },
            { label: 'Crypto', href: '/holdings/crypto' },
          ]
        },
        { label: 'Analytics', href: '/analytics' },
        { label: 'Goals', href: '/goals' },
        { label: 'Settings', href: '/settings' }
      ];
    }

    return [
      { label: 'Dashboard', href: '/' },
      { label: 'Holdings', href: '/holdings' },
      { label: 'Analytics', href: '/analytics' },
      { label: 'Goals', href: '/goals' },
      { label: 'Settings', href: '/settings' }
    ];
  }, [isHoldingsSection]);

  return (
    <SettingsProvider>
    <div className="min-h-screen bg-[var(--color-primary)] text-white p-4 md:p-8 relative overflow-x-hidden">
      <div className="fixed inset-0 z-0 pointer-events-none opacity-50">
        <Aurora
          colorStops={['#35a55e', '#3b82f6', '#8d47ce']}
          amplitude={1.2}
          blend={0.5}
          speed={0.7}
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
            <Route path="/goals" element={<Goals />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </AnimatePresence>
      </div>
    </div>
    </SettingsProvider>
  );
}

export default App;
