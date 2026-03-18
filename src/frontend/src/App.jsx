import { Routes, Route, useLocation } from "react-router-dom";
import PillNav from "./components/ui/PillNav";
import Dashboard from "./Dashboard";
import Holdings from "./Holdings";
import Investments from "./Investments";
import { AnimatePresence } from "framer-motion";
import { useMemo } from "react";

function App() {
  const location = useLocation();

  const navItems = useMemo(() => {
    const isHoldingsSection = location.pathname.startsWith('/holdings');

    if (isHoldingsSection) {
      return [
        { label: 'Dashboard', href: '/' },
        {
          grouped: [
            { label: 'Holdings', href: '/holdings' },
            { label: 'Investments', href: '/holdings/investments' },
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
  }, [location.pathname]);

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
          <Route path="/holdings/investments" element={<Investments />} />
        </Routes>
      </AnimatePresence>
    </div>
  );
}

export default App;
