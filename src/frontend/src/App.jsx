import { Routes, Route, useLocation } from "react-router-dom";
import PillNav from "./components/ui/PillNav";
import Dashboard from "./Dashboard";
import Holdings from "./Holdings";
import Equities from "./Equities";
import Crypto from "./Crypto";
import { AnimatePresence } from "framer-motion";
import { useMemo } from "react";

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
    <div className="min-h-screen bg-[var(--color-primary)] text-white p-4 md:p-8 relative overflow-x-hidden">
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
        </Routes>
      </AnimatePresence>
    </div>
  );
}

export default App;
