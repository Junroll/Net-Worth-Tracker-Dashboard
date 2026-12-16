import { useState, useCallback, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Settings as SettingsIcon, LayoutDashboard, Wallet, TrendingUp, Bitcoin, LineChart as LineChartIcon, Target, Loader2, CloudDownload } from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import PillNav from '../shared/components/ui/PillNav';
import { useMarketData, deleteLedgerItem } from '../shared/lib/api';
import { useSettings } from '../shared/lib/SettingsContext';
import LeftSidebar from './LeftSidebar';
import CenterConsole from './CenterConsole';
import RightSidebar from './RightSidebar';
import { TradeModal } from '../shared/components/ui/TradeModal';
import { BankTradeModal } from '../shared/components/ui/BankTradeModal';
import { AddItemModal } from '../shared/components/ui/AddItemModal';
import { AddTaskModal } from '../shared/components/ui/AddTaskModal';
import { HoldingsSelector } from './HoldingsSelector';
import { ConfirmModal } from '../shared/components/ui/ConfirmModal';

const DEFAULT_LEFT = 25;
const DEFAULT_RIGHT = 25;
const MIN_LEFT = 15;
const MIN_RIGHT = 15;
const MIN_CENTER = 30;

export default function CommandCenter() {
  const navigate = useNavigate();
  const { settings } = useSettings();
  const { data, distribution, loading, refresh } = useMarketData();

  const [showNav, setShowNav] = useState(false);
  const location = useLocation();
  const isHoldingsSection = location.pathname.startsWith('/holdings');
  const navItems = isHoldingsSection ? [
    { href: '/', label: 'Overview', icon: LayoutDashboard },
    { grouped: [
      { label: 'Holdings', href: '/holdings', icon: Wallet },
      { label: 'Equities', href: '/holdings/equities', icon: TrendingUp },
      { label: 'Crypto', href: '/holdings/crypto', icon: Bitcoin },
    ]},
    { href: '/analytics', label: 'Analytics', icon: LineChartIcon },
    { href: '/goals', label: 'Goals', icon: Target },
  ] : [
    { href: '/', label: 'Overview', icon: LayoutDashboard },
    { href: '/holdings', label: 'Holdings', icon: Wallet },
    { href: '/analytics', label: 'Analytics', icon: LineChartIcon },
    { href: '/goals', label: 'Goals', icon: Target },
  ];

  // Pane sizing (percentages)
  const [leftPct, setLeftPct] = useState(DEFAULT_LEFT);
  const [rightPct, setRightPct] = useState(DEFAULT_RIGHT);
  const containerRef = useRef(null);
  const draggingRef = useRef(null); // 'left' | 'right' | null

  // Shared state
  const [selectedAsset, setSelectedAsset] = useState(null);
  const [isTradeModalOpen, setIsTradeModalOpen] = useState(false);
  const [isBankTradeModalOpen, setIsBankTradeModalOpen] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [isAddTaskModalOpen, setIsAddTaskModalOpen] = useState(false);

  const [isHoldingsSelectorOpen, setIsHoldingsSelectorOpen] = useState(false);
  const [holdingsSelectorConfig, setHoldingsSelectorConfig] = useState(null);
  
  const [isConfirmDeleteOpen, setIsConfirmDeleteOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState(null);

  // Playwright Sync State
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState(null);

  // Mobile tab state
  const [activeTab, setActiveTab] = useState('data');
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 1024);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // Drag resize handlers
  const onMouseDown = useCallback((side) => (e) => {
    e.preventDefault();
    draggingRef.current = side;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, []);

  useEffect(() => {
    const onMouseMove = (e) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const totalWidth = rect.width;
      const x = e.clientX - rect.left;
      const pct = (x / totalWidth) * 100;

      if (draggingRef.current === 'left') {
        const newLeft = Math.max(MIN_LEFT, Math.min(pct, 100 - rightPct - MIN_CENTER));
        setLeftPct(newLeft);
      } else if (draggingRef.current === 'right') {
        const newRight = Math.max(MIN_RIGHT, Math.min(100 - pct, 100 - leftPct - MIN_CENTER));
        setRightPct(newRight);
      }
    };

    const onMouseUp = () => {
      draggingRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
    return () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };
  }, [leftPct, rightPct]);

  const resetPanes = useCallback(() => {
    setLeftPct(DEFAULT_LEFT);
    setRightPct(DEFAULT_RIGHT);
  }, []);

  const centerPct = 100 - leftPct - rightPct;

  const handleMutationSuccess = () => {
    refresh();
    setSelectedAsset(null);
  };

  const openHoldingsSelector = (mode, filterCategories, onSelect) => {
    setHoldingsSelectorConfig({ mode, filterCategories, onSelect });
    setIsHoldingsSelectorOpen(true);
  };

  const handleOpenTrade = () => {
    openHoldingsSelector('select', ['EQUITY', 'CRYPTO'], (item) => {
      setSelectedAsset(item);
      setIsHoldingsSelectorOpen(false);
      setIsTradeModalOpen(true);
    });
  };

  const handleOpenBankTrade = () => {
    openHoldingsSelector('select', ['CASH_CHECKING', 'CASH_SAVINGS'], (item) => {
      setSelectedAsset(item);
      setIsHoldingsSelectorOpen(false);
      setIsBankTradeModalOpen(true);
    });
  };

  const handleOpenUpdateItem = () => {
    openHoldingsSelector('select', null, (item) => {
      setSelectedAsset(item);
      setIsHoldingsSelectorOpen(false);
      setIsUpdateModalOpen(true);
    });
  };

  const handleOpenDelete = () => {
    openHoldingsSelector('delete', null, (item) => {
      setItemToDelete(item);
      setIsHoldingsSelectorOpen(false);
      setIsConfirmDeleteOpen(true);
    });
  };

  const handleDeleteConfirm = async () => {
    if (itemToDelete) {
      await deleteLedgerItem(itemToDelete.id);
      setIsConfirmDeleteOpen(false);
      setItemToDelete(null);
      refresh();
      if (selectedAsset?.id === itemToDelete.id) {
        setSelectedAsset(null);
      }
    }
  };

  const handleBankSync = async () => {
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'}/api/ledger/sync-demo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ headless: false })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Sync failed');
      
      setSyncMessage(`Successfully synchronized ${data.account_name}. New Balance: $${data.balance.toLocaleString()}`);
      refresh();
    } catch (err) {
      setSyncMessage(`Sync Error: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const mobileTabContent = () => {
    switch (activeTab) {
      case 'data':
        return <LeftSidebar data={data} distribution={distribution} loading={loading} onSelectAsset={setSelectedAsset} />;
      case 'chat':
        return <CenterConsole />;
      case 'actions':
        return (
          <RightSidebar
            onOpenTrade={handleOpenTrade}
            onOpenBankTrade={handleOpenBankTrade}
            onOpenAddItem={() => { setSelectedAsset(null); setIsAddModalOpen(true); }}
            onOpenUpdateItem={handleOpenUpdateItem}
            onOpenAddTask={() => setIsAddTaskModalOpen(true)}
            onOpenDelete={handleOpenDelete}
          />
        );
      default:
        return null;
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="w-full h-screen flex flex-col relative z-10"
    >
      {/* Compact Header */}
      <div className="flex items-center justify-between px-5 py-3 shrink-0 border-b border-[#392e4e]/30">
        <div className="flex items-center gap-4 flex-1">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-2 h-2 rounded-full bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.6)]" />
            <span className="text-sm font-bold text-white tracking-tight">Command Center</span>
          </div>
          
          <button
            onClick={() => setShowNav(!showNav)}
            className="text-xs font-medium text-slate-400 hover:text-white transition-colors px-3 py-1.5 rounded-lg border border-slate-700/50 hover:bg-slate-800 shrink-0"
          >
            {showNav ? 'Hide Navigation' : 'Show Navigation'}
          </button>

          <AnimatePresence>
            {showNav && (
              <motion.div
                initial={{ width: 0, opacity: 0, x: -20 }}
                animate={{ width: 'auto', opacity: 1, x: 0 }}
                exit={{ width: 0, opacity: 0, x: -20 }}
                className="overflow-hidden whitespace-nowrap"
              >
                <div className="relative border-none bg-transparent">
                  <PillNav
                    items={navItems}
                    activeHref={location.pathname}
                    inline={true}
                    initialLoadAnimation={false}
                    baseColor="#060010"
                    pillColor="#1e1b4b"
                    hoveredPillTextColor="#a78bfa"
                    pillTextColor="#e2e8f0"
                    activePillBgColor="#4f46e5"
                    activePillTextColor="#ffffff"
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex shrink-0 justify-end gap-3 items-center">
          <button
            onClick={handleBankSync}
            disabled={isSyncing}
            className="group relative flex items-center gap-2 px-3 py-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 hover:text-white transition-all overflow-hidden border border-indigo-500/30"
            title="Auto-Sync Web Data"
          >
            {isSyncing && (
              <div className="absolute inset-0 border-t-2 border-indigo-400 rounded-lg animate-spin" style={{ animationDuration: '3s' }} />
            )}
            {isSyncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudDownload className="w-4 h-4" />}
            <span className="text-xs font-bold uppercase tracking-wider">{isSyncing ? 'Syncing...' : 'Web Sync'}</span>
          </button>

          <button
            onClick={() => navigate('/settings')}
            className="p-2 rounded-lg hover:bg-slate-800/50 text-slate-400 hover:text-white transition-colors"
            title="Settings"
          >
            <SettingsIcon className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Mobile: Tabbed layout */}
      {isMobile ? (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="flex border-b border-[#392e4e]/30 shrink-0">
            {[
              { key: 'data', label: 'Data' },
              { key: 'chat', label: 'Chat' },
              { key: 'actions', label: 'Actions' }
            ].map(tab => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex-1 py-3 text-xs font-semibold uppercase tracking-wider transition-colors ${activeTab === tab.key ? 'text-indigo-400 border-b-2 border-indigo-500' : 'text-slate-500 hover:text-slate-300'}`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-hidden">
            <div className="h-full rounded-xl m-2 border border-[#392e4e] bg-[#060010]/80 backdrop-blur-xl overflow-hidden">
              {mobileTabContent()}
            </div>
          </div>
        </div>
      ) : (
        /* Desktop: Three-pane layout */
        <div
          ref={containerRef}
          className="flex-1 flex overflow-hidden p-2 gap-0"
          style={{ minHeight: 0 }}
        >
          {/* Left Pane */}
          <div
            className="rounded-2xl border border-[#392e4e] bg-[#060010]/80 backdrop-blur-xl shadow-xl overflow-hidden"
            style={{ width: `${leftPct}%`, minWidth: 0 }}
          >
            <LeftSidebar data={data} distribution={distribution} loading={loading} onSelectAsset={setSelectedAsset} />
          </div>

          {/* Left Divider */}
          <div
            className="w-1.5 flex-shrink-0 cursor-col-resize group flex items-center justify-center relative z-10"
            onMouseDown={onMouseDown('left')}
            onDoubleClick={resetPanes}
          >
            <div className="w-0.5 h-12 rounded-full bg-[#392e4e] group-hover:bg-indigo-500 transition-colors group-hover:h-16 group-hover:shadow-[0_0_8px_rgba(99,102,241,0.3)]" />
          </div>

          {/* Center Pane */}
          <div
            className="rounded-2xl border border-[#392e4e] bg-[#060010]/80 backdrop-blur-xl shadow-xl overflow-hidden"
            style={{ width: `${centerPct}%`, minWidth: 0 }}
          >
            <CenterConsole />
          </div>

          {/* Right Divider */}
          <div
            className="w-1.5 flex-shrink-0 cursor-col-resize group flex items-center justify-center relative z-10"
            onMouseDown={onMouseDown('right')}
            onDoubleClick={resetPanes}
          >
            <div className="w-0.5 h-12 rounded-full bg-[#392e4e] group-hover:bg-indigo-500 transition-colors group-hover:h-16 group-hover:shadow-[0_0_8px_rgba(99,102,241,0.3)]" />
          </div>

          {/* Right Pane */}
          <div
            className="rounded-2xl border border-[#392e4e] bg-[#060010]/80 backdrop-blur-xl shadow-xl overflow-hidden"
            style={{ width: `${rightPct}%`, minWidth: 0 }}
          >
            <RightSidebar
              onOpenTrade={handleOpenTrade}
              onOpenBankTrade={handleOpenBankTrade}
              onOpenAddItem={() => { setSelectedAsset(null); setIsAddModalOpen(true); }}
              onOpenUpdateItem={handleOpenUpdateItem}
              onOpenAddTask={() => setIsAddTaskModalOpen(true)}
              onOpenDelete={handleOpenDelete}
            />
          </div>
        </div>
      )}

      {/* Shared Modals */}
      <TradeModal
        isOpen={isTradeModalOpen}
        onClose={() => setIsTradeModalOpen(false)}
        onSuccess={handleMutationSuccess}
        initialData={selectedAsset}
      />

      <AddTaskModal
        isOpen={isAddTaskModalOpen}
        onClose={() => setIsAddTaskModalOpen(false)}
        onSuccess={handleMutationSuccess}
      />

      <BankTradeModal
        isOpen={isBankTradeModalOpen}
        onClose={() => setIsBankTradeModalOpen(false)}
        onSuccess={handleMutationSuccess}
        initialData={selectedAsset}
      />

      <AddItemModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSuccess={handleMutationSuccess}
        initialData={null}
        existingItems={data?.items || []}
        allowDuplicates={settings.allowDuplicates}
      />

      <AddItemModal
        isOpen={isUpdateModalOpen}
        onClose={() => setIsUpdateModalOpen(false)}
        onSuccess={handleMutationSuccess}
        initialData={selectedAsset}
        existingItems={data?.items || []}
        allowDuplicates={settings.allowDuplicates}
      />

      <HoldingsSelector
        isOpen={isHoldingsSelectorOpen}
        onClose={() => setIsHoldingsSelectorOpen(false)}
        items={data?.items || []}
        filterCategories={holdingsSelectorConfig?.filterCategories}
        mode={holdingsSelectorConfig?.mode}
        onSelect={holdingsSelectorConfig?.onSelect || (() => {})}
      />

      <ConfirmModal
        isOpen={isConfirmDeleteOpen}
        onClose={() => setIsConfirmDeleteOpen(false)}
        onConfirm={handleDeleteConfirm}
        title="Delete Line Item"
        message={`Are you sure you want to permanently delete "${itemToDelete?.name}"? All transaction history and ledger data associated with this item will be destroyed.`}
        isDeleting={false}
        requireInput={true}
        expectedInput="DELETE"
        confirmText="Delete Asset"
      />

      {/* Sync Toast Notification */}
      <AnimatePresence>
        {syncMessage && (
          <motion.div
            initial={{ opacity: 0, y: 50, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: 50, x: '-50%' }}
            className="fixed bottom-6 left-1/2 z-[200] px-6 py-3 rounded-xl bg-[#060010] border border-indigo-500/50 shadow-2xl flex items-center gap-3"
          >
            <div className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
            <p className="text-sm font-medium text-white">{syncMessage}</p>
            <button 
              onClick={() => setSyncMessage(null)}
              className="ml-4 text-slate-400 hover:text-white"
            >
              ×
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
