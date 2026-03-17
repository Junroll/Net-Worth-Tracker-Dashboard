import { Routes, Route, useLocation } from "react-router-dom";
import PillNav from "./components/ui/PillNav";
import Dashboard from "./Dashboard";
import Holdings from "./Holdings";
import { AnimatePresence } from "framer-motion";

function App() {
  const location = useLocation();

  const navItems = [
    { label: 'Dashboard', href: '/' },
    { label: 'Holdings', href: '/holdings' },
    { label: 'Analytics', href: '/analytics' },
    { label: 'Goals', href: '/goals' },
    { label: 'Settings', href: '/settings' }
  ];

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
        />
      </div>

      <AnimatePresence mode="wait">
        <Routes location={location} key={location.pathname}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/holdings" element={<Holdings />} />
        </Routes>
      </AnimatePresence>
    </div>
  );
}

export default App;
