import { useMarketData, deleteLedgerItem, deleteTransaction, getTotalEquityHistory, getTotalCryptoHistory, getTotalCashHistory } from "../shared/lib/api";
import { WealthDistributionChart } from "../shared/components/WealthDistributionChart";
import { EquityGraph } from "../shared/components/EquityGraph";
import { motion } from "framer-motion";
import { useState, useEffect } from "react";
import { Plus, ChevronDown, ChevronRight, Folder, Edit2, Trash2, ArrowRightLeft, Loader2, CloudDownload } from "lucide-react";
import { AddItemModal } from "../shared/components/ui/AddItemModal";
import { TradeModal } from "../shared/components/ui/TradeModal";
import { BankTradeModal } from "../shared/components/ui/BankTradeModal";
import { ConfirmModal } from "../shared/components/ui/ConfirmModal";
import { useSettings } from "../shared/lib/SettingsContext";
import { useAccounts, deleteAccount } from "../shared/lib/api";
import React from 'react';
import { formatLocalDate } from "../shared/lib/utils";
import { getTransactions } from "../shared/lib/api";
import { AnimatePresence } from "motion/react";

export default function Holdings() {
  const { settings } = useSettings();
  const { data, distribution, refresh } = useMarketData();
  const { accounts, refreshAccounts } = useAccounts();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isTradeModalOpen, setIsTradeModalOpen] = useState(false);
  const [isBankTradeModalOpen, setIsBankTradeModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [selectedRow, setSelectedRow] = useState(null);
  const [selectedAccountRow, setSelectedAccountRow] = useState(null);
  const [deleteTargetType, setDeleteTargetType] = useState(null); 
  const [expandedAccounts, setExpandedAccounts] = useState({});
  const [timeFrame, setTimeFrame] = useState('1M');
  const [historyData, setHistoryData] = useState([]);
  const [filterType, setFilterType] = useState('All');
  const [filterCategory, setFilterCategory] = useState('All');
  const [transactionToDelete, setTransactionToDelete] = useState(null);
  const [isTxDeleteModalOpen, setIsTxDeleteModalOpen] = useState(false);
  const [txListLengthForDelete, setTxListLengthForDelete] = useState(0);

  // Playwright Sync State
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState(null);

  const timeFrames = ['1M', '6M', 'YTD', '1Y', '5Y', '15Y'];


  const useLedger = () => {
    // Helper to fetch transactions for a specific item
    const [transactions, setTransactions] = useState({});
    const [loading, setLoading] = useState({});

    const fetchTransactionsForItem = async (id, force = false) => {
      if (!force && transactions[id]) return; // Already loaded
      setLoading(prev => ({ ...prev, [id]: true }));
      try {
        const res = await getTransactions(id);
        setTransactions(prev => ({ ...prev, [id]: res }));
      } catch (err) {
        console.error("Failed to fetch transactions:", err);
      } finally {
        setLoading(prev => ({ ...prev, [id]: false }));
      }
    };

    return { transactions, loading, fetchTransactionsForItem };
  };

  const { transactions, loading: txLoading, fetchTransactionsForItem } = useLedger();

  const handleTransactionSuccess = (itemId = null) => {
    refresh(); // Refresh overall market data/totals
    if (itemId) fetchTransactionsForItem(itemId, true); // Refresh the specific expanded ledger (pass true to force)
  };

  const triggerDeleteTransaction = (tx, listLength) => {
    setTransactionToDelete(tx);
    setTxListLengthForDelete(listLength);
    setIsTxDeleteModalOpen(true);
  };

  const confirmDeleteTransaction = async () => {
    if (!transactionToDelete) return;
    setIsDeleting(true);
    try {
      await deleteTransaction(transactionToDelete.id);
      handleTransactionSuccess(transactionToDelete.ledger_item_id);
    } catch (err) {
      console.error("Failed to delete transaction:", err);
    } finally {
      setIsDeleting(false);
      setIsTxDeleteModalOpen(false);
      setTransactionToDelete(null);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setHistoryData(null);
    if (!data || !data.items) return;

    Promise.all([
      getTotalEquityHistory(timeFrame), 
      getTotalCryptoHistory(timeFrame),
      getTotalCashHistory(timeFrame)
    ]).then(([resEq, resCr, resCash]) => {
      if (!cancelled && resEq.history && resCr.history && resCash?.history) {
        const now = new Date();
        const nowTime = now.getTime();

        const events = [];
        data.items.filter(i => !['EQUITY', 'CRYPTO', 'CASH_CHECKING', 'CASH_SAVINGS'].includes(i.category)).forEach(item => {
          // Baseline static items to Epoch zero unless manually backdated
          const purchasedTime = item.attributes?.date_purchased 
            ? new Date(item.attributes.date_purchased).getTime() 
            : 0;

          let rate = 0;
          if (item.is_liability) {
            const mp = parseFloat(item.attributes?.monthly_payment) || 0;
            if (mp > 0) rate = mp / (1000 * 60 * 60 * 24 * 30.44); // rate per millisecond
          }
          events.push({
            time: purchasedTime,
            isLiab: item.is_liability,
            value: item.current_value,
            rate
          });
        });

        events.sort((a, b) => a.time - b.time);

        const allDates = Array.from(new Set([
          ...(resEq.history || []).map(h => h.date), 
          ...(resCr.history || []).map(h => h.date),
          ...(resCash.history || []).map(h => h.date)
        ])).sort();

        let eqIdx = 0;
        let crIdx = 0;
        let caIdx = 0;
        const eqHist = resEq.history || [];
        const crHist = resCr.history || [];
        const caHist = resCash.history || [];
        let lastEq = 0;
        let lastCr = 0;
        let lastCa = 0;

        const mergedHistory = allDates.map(dateStr => {
            while (eqIdx < eqHist.length && eqHist[eqIdx].date <= dateStr) {
                lastEq = eqHist[eqIdx].close;
                eqIdx++;
            }
            while (crIdx < crHist.length && crHist[crIdx].date <= dateStr) {
                lastCr = crHist[crIdx].close;
                crIdx++;
            }
            while (caIdx < caHist.length && caHist[caIdx].date <= dateStr) {
              lastCa = caHist[caIdx].close;
              caIdx++;
            }
            return {
                date: dateStr,
                close: lastEq + lastCr + lastCa
            };
        });

        let eIdx = 0;
        let activeAssets = 0;
        let activeLiabBase = 0;
        let activeRate = 0;

        const combined = mergedHistory.map(point => {
          const pTime = new Date(point.date).getTime();

          while (eIdx < events.length && events[eIdx].time <= pTime) {
            const ev = events[eIdx];
            if (ev.isLiab) {
              activeLiabBase += ev.value;
              activeRate += ev.rate;
            } else {
              activeAssets += ev.value;
            }
            eIdx++;
          }

          return {
            date: point.date,
            assets: point.close + activeAssets,
            liabilities: activeLiabBase > 0 ? activeLiabBase + ((nowTime - pTime) * activeRate) : 0
          };
        });

        setHistoryData(combined);
      }
    }).catch(console.error);
    return () => { cancelled = true; };
  }, [timeFrame, data?.items]);

  const allCategories = Array.from(new Set((data?.items || []).map(item => item.category).filter(Boolean)));

  const filteredItems = (data?.items || []).filter(item => {
    const matchType = filterType === 'All'
      ? true
      : filterType === 'Asset'
        ? !item.is_liability
        : item.is_liability;
    const matchCategory = filterCategory === 'All'
      ? true
      : item.category === filterCategory;
    return matchType && matchCategory;
  });

  const selectedItemData = selectedRow ? (data?.items || []).find(i => i.id === selectedRow) : null;

  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value || 0);

  const handleDeleteClick = () => {
    if (selectedRow) {
      setDeleteTargetType('item');
      setIsDeleteModalOpen(true);
    } else if (selectedAccountRow) {
      setDeleteTargetType('account');
      setIsDeleteModalOpen(true);
    }
  };

  const confirmDelete = async () => {
    setIsDeleting(true);
    try {
      if (deleteTargetType === 'item' && selectedRow) {
        await deleteLedgerItem(selectedRow);
        setSelectedRow(null);
        refresh();
      } else if (deleteTargetType === 'account' && selectedAccountRow) {
        await deleteAccount(selectedAccountRow);
        setSelectedAccountRow(null);
        refreshAccounts();
        refresh(); // Refresh items because their account_id was nullified
      }
      setIsDeleteModalOpen(false);
    } catch (e) {
      console.error("Failed to delete", e);
    } finally {
      setIsDeleting(false);
    }
  };

  // Group items by Account
  const { groupedItems, ungroupedItems, closedItems } = React.useMemo(() => {
    const grouped = {};
    const ungrouped = [];
    const closed = [];

    filteredItems.forEach(item => {
      // Archive if Equity or Crypto and holdings are 0
      if ((item.category === 'EQUITY' || item.category === 'CRYPTO') && 
          (item.attributes?.holdings === 0 || item.current_value === 0)) {
        closed.push(item);
        return;
      }

      const accId = item.attributes?.account_id;
      const acc = accounts?.find(a => a.id === accId);
      if (accId && acc) {
        if (!grouped[accId]) {
          grouped[accId] = { account: acc, items: [], total: 0 };
        }
        grouped[accId].items.push(item);
        grouped[accId].total += item.current_value || 0;
      } else {
        ungrouped.push(item);
      }
    });
    
    return { groupedItems: grouped, ungroupedItems: ungrouped, closedItems: closed };
  }, [filteredItems, accounts]);

  const toggleAccountExpand = (accId) => {
    setExpandedAccounts(prev => ({ ...prev, [accId]: !prev[accId] }));
  };

  // Derive sums
  const totalAssets = (data?.items || []).filter(a => !a.is_liability).reduce((acc, curr) => acc + curr.current_value, 0);
  const totalLiabilities = (data?.items || []).filter(a => a.is_liability).reduce((acc, curr) => acc + curr.current_value, 0);
  const netWorth = totalAssets - totalLiabilities;

  const handleBankSync = async () => {
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'}/api/ledger/sync-demo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ headless: false })
      });
      const resData = await response.json();
      if (!response.ok) throw new Error(resData.detail || 'Sync failed');
      
      setSyncMessage(`Successfully synchronized ${resData.account_name}. New Balance: $${resData.balance.toLocaleString()}`);
      refresh();
    } catch (err) {
      setSyncMessage(`Sync Error: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className="max-w-7xl mx-auto pb-20 mt-10 md:mt-24 space-y-8 relative z-10"
    >
      {/* 1. Stats Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-[#060010] border border-[#392e4e] p-6 rounded-2xl flex flex-col items-center justify-center">
          <p className="text-slate-400 text-sm uppercase tracking-wider mb-2">Total Assets</p>
          <p className="text-3xl font-bold text-emerald-400">{formatCurrency(totalAssets)}</p>
        </div>
        <div className="bg-[#060010] border border-[#392e4e] p-6 rounded-2xl flex flex-col items-center justify-center">
          <p className="text-slate-400 text-sm uppercase tracking-wider mb-2">Total Liabilities</p>
          <p className="text-3xl font-bold text-rose-400">{formatCurrency(totalLiabilities)}</p>
        </div>
        <div className="bg-[#060010] border border-[#392e4e] p-6 rounded-2xl flex flex-col items-center justify-center">
          <p className="text-slate-400 text-sm uppercase tracking-wider mb-2">Net Worth</p>
          <p className="text-4xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 to-purple-400">{formatCurrency(netWorth)}</p>
        </div>
      </div>

      {/* 2. Charts Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 h-[400px]">
        <motion.div layoutId="wealth-distribution" className="bg-[#060010] border border-[#392e4e] p-4 rounded-2xl md:col-span-1 flex flex-col">
          <h2 className="text-lg font-semibold mb-4 pl-2">Distribution</h2>
          <div className="flex-1 min-h-0">
            <WealthDistributionChart data={distribution} showLabels={true} />
          </div>
        </motion.div>

        <div className="bg-[#060010] border border-[#392e4e] p-4 rounded-2xl md:col-span-2 flex flex-col">
          <div className="flex justify-between items-center mb-4 pl-2 pr-2">
            <h2 className="text-lg font-semibold">History</h2>
            <div className="flex gap-1 bg-slate-900/50 p-1 rounded-lg border border-[#392e4e]/50">
              {timeFrames.map(tf => (
                <button
                  key={tf}
                  onClick={() => setTimeFrame(tf)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${timeFrame === tf ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'}`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
          <div className="flex-1 min-h-0">
            <EquityGraph historyData={historyData} data={data} timeFrame={timeFrame} showLiabilities={true} />
          </div>
        </div>
      </div>

      {/* 3. Actions & Filters */}
      <div className="flex flex-col xl:flex-row justify-between items-start gap-4 mt-8">
        {/* Filters */}
        <div className="flex gap-4 w-full xl:w-auto">
          <div className="relative flex-1 xl:flex-none">
            <select
              value={filterType}
              onChange={(e) => { setFilterType(e.target.value); setSelectedRow(null); }}
              className="w-full bg-[#060010] border border-[#392e4e] text-slate-300 p-3 pl-4 pr-10 rounded-xl focus:outline-none focus:border-indigo-500 transition-colors h-[50px] cursor-pointer appearance-none"
            >
              <option value="All">All Categories</option>
              <option value="Asset">Asset</option>
              <option value="Liability">Liability</option>
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 pointer-events-none" />
          </div>

          <div className="relative flex-1 xl:flex-none">
            <select
              value={filterCategory}
              onChange={(e) => { setFilterCategory(e.target.value); setSelectedRow(null); }}
              className="w-full bg-[#060010] border border-[#392e4e] text-slate-300 p-3 pl-4 pr-10 rounded-xl focus:outline-none focus:border-indigo-500 transition-colors h-[50px] cursor-pointer capitalize appearance-none"
            >
              <option value="All">All Types</option>
              {allCategories.map(cat => (
                <option key={cat} value={cat}>{cat.replace(/_/g, ' ').toLowerCase()}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 pointer-events-none" />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex justify-end items-start gap-4 w-full xl:w-auto overflow-x-auto pb-2 xl:pb-0">
          <div className="flex flex-col items-center gap-2 whitespace-nowrap">
            <div className="flex gap-4">
              <button
                onClick={handleDeleteClick}
                disabled={!selectedRow && !selectedAccountRow}
                className={`p-3 rounded-xl border transition-all flex items-center gap-2 h-[50px] ${(selectedRow || selectedAccountRow) ? 'bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 border-rose-500/30' : 'bg-slate-800/50 text-slate-500 border-slate-700/50 cursor-not-allowed'}`}
              >
                <Trash2 className="h-5 w-5" /> Delete Selected
              </button>
              <button
                onClick={() => setIsModalOpen(true)}
                disabled={!selectedRow}
                className={`p-3 rounded-xl border transition-all flex items-center gap-2 h-[50px] ${selectedRow ? 'bg-amber-500/20 hover:bg-amber-500/40 text-amber-300 border-amber-500/30' : 'bg-slate-800/50 text-slate-500 border-slate-700/50 cursor-not-allowed'}`}
              >
                <Edit2 className="h-5 w-5" /> Update Selected
              </button>
              {(selectedItemData?.category === 'EQUITY' || selectedItemData?.category === 'CRYPTO') && (
                <button
                  onClick={() => setIsTradeModalOpen(true)}
                  className="p-3 rounded-xl border transition-all flex items-center gap-2 h-[50px] bg-emerald-500/20 hover:bg-emerald-500/40 text-emerald-300 border-emerald-500/30"
                >
                  <ArrowRightLeft className="h-5 w-5" /> Trade
                </button>
              )}
              {(selectedItemData?.category === 'CASH_CHECKING' || selectedItemData?.category === 'CASH_SAVINGS') && (
                <button
                  onClick={() => setIsBankTradeModalOpen(true)}
                  className="p-3 rounded-xl border transition-all flex items-center gap-2 h-[50px] bg-sky-500/20 hover:bg-sky-500/40 text-sky-300 border-sky-500/30"
                >
                  <ArrowRightLeft className="h-5 w-5" /> Deposit / Withdraw
                </button>
              )}
            </div>
            {(!selectedRow && !selectedAccountRow) && (
              <p className="text-xs text-slate-500 text-center mt-1 w-full">Select an entry or account to update or delete.</p>
            )}
          </div>
          <button
            onClick={handleBankSync}
            disabled={isSyncing}
            className="group relative bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 hover:text-white p-3 rounded-xl border border-indigo-500/30 transition-all flex items-center justify-center gap-2 h-[50px] whitespace-nowrap overflow-hidden min-w-[140px]"
          >
            {isSyncing && (
              <div className="absolute inset-0 border-t-2 border-indigo-400 rounded-xl animate-spin" style={{ animationDuration: '3s' }} />
            )}
            {isSyncing ? <Loader2 className="w-5 h-5 animate-spin" /> : <CloudDownload className="w-5 h-5" />}
            <span className="font-semibold">{isSyncing ? 'Syncing...' : 'Web Sync'}</span>
          </button>
          <button
            className="bg-indigo-600/80 hover:bg-indigo-500 text-white p-3 rounded-xl border border-indigo-400/30 shadow-lg shadow-indigo-500/20 transition-all flex items-center gap-2 h-[50px] whitespace-nowrap"
            onClick={() => {
              setSelectedRow(null); // Clear selection for new item
              setIsModalOpen(true);
            }}
          >
            <Plus className="h-5 w-5" /> Add Line Item
          </button>
        </div>
      </div>

      {/* 4. Table */}
      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl overflow-hidden mt-4">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-white/5 border-b border-[#392e4e]">
              <th className="p-4 font-semibold text-slate-300">Name</th>
              <th className="p-4 font-semibold text-slate-300">Category</th>
              <th className="p-4 font-semibold text-slate-300">Type</th>
              <th className="p-4 font-semibold text-slate-300">Value ($)</th>
              <th className="p-4 font-semibold text-slate-300">Date Added</th>
            </tr>
          </thead>
          <tbody>
            {Object.values(groupedItems).map(group => (
              <React.Fragment key={`acc-${group.account.id}`}>
                <tr
                  onClick={() => { 
                    setSelectedAccountRow(group.account.id === selectedAccountRow ? null : group.account.id); 
                    setSelectedRow(null); 
                    toggleAccountExpand(group.account.id);
                  }}
                  className={`border-b border-[#392e4e]/50 cursor-pointer transition-colors ${selectedAccountRow === group.account.id ? 'bg-indigo-500/20' : 'bg-[#0f0a1d] hover:bg-slate-800/50'}`}
                >
                  <td colSpan="3" className="p-4">
                    <div className="flex items-center gap-3">
                      <button className="p-1 hover:bg-white/10 rounded transition-colors">
                        {expandedAccounts[group.account.id] ? <ChevronDown className="w-5 h-5 text-slate-300" /> : <ChevronRight className="w-5 h-5 text-slate-500" />}
                      </button>
                      <Folder className="w-5 h-5 text-indigo-400" />
                      <span className="font-bold text-slate-200">{group.account.name}</span>
                      <span className="text-xs bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded shadow-sm">{group.items.length} items</span>
                    </div>
                  </td>
                  <td className="p-4 font-mono font-bold text-indigo-300">{formatCurrency(group.total)}</td>
                  <td className="p-4"></td>
                </tr>
                <AnimatePresence>
                  {expandedAccounts[group.account.id] && group.items.map((item, index) => (
                    <React.Fragment key={item.id}>
                      <motion.tr
                        key={item.id}
                        initial={{ opacity: 0, y: -5 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -5 }}
                        transition={{ duration: 0.2, delay: index * 0.04 }}
                        onClick={(e) => { 
                          const isSelected = item.id === selectedRow;
                          setSelectedRow(isSelected ? null : item.id); 
                          setSelectedAccountRow(null);
                          if (!isSelected) {
                            fetchTransactionsForItem(item.id);
                          }
                        }}
                        className={`border-b border-[#392e4e]/50 cursor-pointer transition-colors ${selectedRow === item.id ? 'bg-indigo-500/20' : 'hover:bg-white/5'}`}
                      >
                        <td className="p-4 pl-14 flex items-center gap-3">
                          <button className="p-1 hover:bg-white/10 rounded transition-colors">
                            {selectedRow === item.id ? <ChevronDown className="w-4 h-4 text-slate-300" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
                          </button>
                          <div className="w-1.5 h-1.5 rounded-full bg-slate-600"></div>
                          {item.name}
                        </td>
                        <td className="p-4">
                          <span className={`px-2 py-1 rounded text-xs ${item.is_liability ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                            {item.is_liability ? 'Liability' : 'Asset'}
                          </span>
                        </td>
                        <td className="p-4 text-slate-400 capitalize">{item.category?.replace(/_/g, ' ').toLowerCase() || 'N/A'}</td>
                        <td className="p-4 font-mono">{formatCurrency(item.current_value)}</td>
                        <td className="p-4 text-slate-500">
                          {item.attributes?.date_purchased ? formatLocalDate(item.attributes.date_purchased) : (item.created_at ? formatLocalDate(item.created_at) : 'N/A')}
                        </td>
                      </motion.tr>
                      <AnimatePresence>
                        {selectedRow === item.id && (
                          <tr>
                            <td colSpan="5" className="p-0 bg-[#0a0515]/30">
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                className="overflow-hidden"
                              >
                                <TransactionDetailList 
                                  transactions={transactions[item.id] || []} 
                                  isLoading={txLoading[item.id]} 
                                  category={item.category}
                                />
                              </motion.div>
                            </td>
                          </tr>
                        )}
                      </AnimatePresence>
                    </React.Fragment>
                  ))}
                </AnimatePresence>
              </React.Fragment>
            ))}

            {ungroupedItems.map((item) => (
              <React.Fragment key={item.id}>
                <tr
                  key={item.id}
                  onClick={(e) => { 
                    const isSelected = item.id === selectedRow;
                    setSelectedRow(isSelected ? null : item.id); 
                    setSelectedAccountRow(null);
                    if (!isSelected) {
                      fetchTransactionsForItem(item.id);
                    }
                  }}
                  className={`border-b border-[#392e4e]/50 cursor-pointer transition-colors ${selectedRow === item.id ? 'bg-indigo-500/20' : 'hover:bg-white/5'}`}
                >
                  <td className="p-4 flex items-center gap-3">
                    <button className="p-1 hover:bg-white/10 rounded transition-colors">
                      {selectedRow === item.id ? <ChevronDown className="w-4 h-4 text-slate-300" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
                    </button>
                    {item.name}
                    {Object.keys(groupedItems).length > 0 && item.category === 'EQUITY' && (
                      <span className="text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded border border-slate-700">Ungrouped</span>
                    )}
                  </td>
                  <td className="p-4">
                    <span className={`px-2 py-1 rounded text-xs ${item.is_liability ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                      {item.is_liability ? 'Liability' : 'Asset'}
                    </span>
                  </td>
                  <td className="p-4 text-slate-400 capitalize">{item.category?.replace(/_/g, ' ').toLowerCase() || 'N/A'}</td>
                  <td className="p-4 font-mono">{formatCurrency(item.current_value)}</td>
                  <td className="p-4 text-slate-500">
                    {item.attributes?.date_purchased ? formatLocalDate(item.attributes.date_purchased) : (item.created_at ? formatLocalDate(item.created_at) : 'N/A')}
                  </td>
                </tr>
                <AnimatePresence>
                  {selectedRow === item.id && (
                    <tr>
                      <td colSpan="5" className="p-0 bg-[#0a0515]/30">
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden"
                        >
                          <TransactionDetailList 
                            transactions={transactions[item.id] || []} 
                            isLoading={txLoading[item.id]} 
                            category={item.category}
                            onDelete={triggerDeleteTransaction}
                          />
                        </motion.div>
                      </td>
                    </tr>
                  )}
                </AnimatePresence>
              </React.Fragment>
            ))}
            
            {closedItems.length > 0 && (
                <>
                <tr className="bg-[#0f0a1d]/50">
                    <td colSpan="5" className="p-3 px-4 border-y border-[#392e4e]/30">
                        <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Closed Positions Archive</span>
                            <div className="h-px flex-1 bg-[#392e4e]/20" />
                            <span className="text-[10px] text-slate-600 font-mono">{closedItems.length} items</span>
                        </div>
                    </td>
                </tr>
                {closedItems.map(item => (
                  <tr
                    key={item.id}
                    onClick={() => { setSelectedRow(item.id === selectedRow ? null : item.id); setSelectedAccountRow(null); }}
                    className={`border-b border-[#392e4e]/50 cursor-pointer transition-colors opacity-60 hover:opacity-100 ${selectedRow === item.id ? 'bg-indigo-500/20' : 'hover:bg-white/5'}`}
                  >
                    <td className="p-4 flex items-center gap-2 pl-8">
                       <div className="w-1.5 h-1.5 rounded-full bg-slate-700"></div>
                       <span className="italic">{item.name}</span>
                       <span className="text-[10px] bg-slate-800 text-slate-500 px-1.5 py-0.5 rounded ml-2">Closed</span>
                    </td>
                    <td className="p-4">
                      <span className="px-2 py-1 rounded text-xs bg-slate-800 text-slate-500">Archive</span>
                    </td>
                    <td className="p-4 text-slate-500 capitalize">{item.category?.replace(/_/g, ' ').toLowerCase() || 'N/A'}</td>
                    <td className="p-4 font-mono text-slate-500">{formatCurrency(item.current_value)}</td>
                    <td className="p-4 text-slate-600">
                      {item.attributes?.date_purchased ? formatLocalDate(item.attributes.date_purchased) : (item.created_at ? formatLocalDate(item.created_at) : 'N/A')}
                    </td>
                  </tr>
                ))}
                </>
            )}
            {filteredItems.length === 0 && (
              <tr>
                <td colSpan="5" className="p-8 text-center text-slate-500">
                  {(data?.items || []).length === 0 ? "No items found. Add one to get started." : "No items found matching the filters."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <AddItemModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSuccess={() => {
          refresh();
          refreshAccounts();
          setSelectedRow(null);
        }}
        initialData={selectedItemData}
        existingItems={data?.items || []}
        allowDuplicates={settings.allowDuplicates}
      />
      
      <TradeModal 
          isOpen={isTradeModalOpen} 
          onClose={() => setIsTradeModalOpen(false)} 
          onSuccess={() => handleTransactionSuccess(selectedRow)}
          initialData={selectedItemData} 
          showShortcutMessage={true}
      />

      <BankTradeModal
        isOpen={isBankTradeModalOpen}
        onClose={() => setIsBankTradeModalOpen(false)}
        onSuccess={() => handleTransactionSuccess(selectedRow)}
        initialData={selectedItemData}
      />

      <ConfirmModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        onConfirm={confirmDelete}
        title={deleteTargetType === 'account' ? "Ungroup Account" : "Delete Item"}
        message={
          deleteTargetType === 'account'
            ? `Are you sure you want to delete the account "${accounts?.find(a => a.id === selectedAccountRow)?.name}"? Your underlying equities will NOT be deleted, but they will become Ungrouped reverting to their default state.`
            : `Are you sure you want to permanently delete ${selectedItemData?.name || 'this item'}? This action cannot be undone.`
        }
        confirmText={deleteTargetType === 'account' ? 'Ungroup' : 'Delete'}
        isDeleting={isDeleting}
      />

      <ConfirmModal
        isOpen={isTxDeleteModalOpen}
        onClose={() => { setIsTxDeleteModalOpen(false); setTransactionToDelete(null); }}
        onConfirm={confirmDeleteTransaction}
        title="Delete Transaction"
        message={
          txListLengthForDelete === 1
            ? "This is the only transaction for this item. Deleting it will effectively zero out the balance and historical records for this account. Are you sure?"
            : "Are you sure you want to delete this transaction? This will recalculate the account balance and update the historical graph."
        }
        confirmText="Delete"
        isDeleting={isDeleting}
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
function TransactionDetailList({ transactions, isLoading, category, onDelete }) {
  const formatCurrency = (val) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
    }).format(val || 0);

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-10 space-y-3 font-outfit">
        <Loader2 className="w-8 h-8 text-indigo-500 animate-spin opacity-50" />
        <p className="text-xs text-slate-500 font-medium animate-pulse">Synchronizing ledger...</p>
      </div>
    );
  }

  if (!transactions || transactions.length === 0) {
    return (
      <div className="py-10 text-center text-slate-500 text-sm italic font-outfit">
        No transaction history found for this item.
      </div>
    );
  }

  const isCash = category?.startsWith("CASH_");

  // Calculate running balance
  const processedTransactions = [...transactions]
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime() || a.id - b.id)
    .reduce((acc, tx) => {
      const isPositive = ["DEPOSIT", "BUY"].includes(tx.trade_type);
      const amount = tx.shares * tx.price;
      const lastBalance = acc.length > 0 ? acc[acc.length - 1].runningBalance : 0;
      const newBalance = isPositive ? lastBalance + amount : lastBalance - amount;
      
      acc.push({ ...tx, runningBalance: newBalance });
      return acc;
    }, [])
    .reverse();

  return (
    <div className="px-14 py-6 border-l-2 border-indigo-500/20 ml-6 my-2 bg-slate-900/15 rounded-r-2xl overflow-hidden relative font-outfit">
      <div className="absolute top-0 right-0 p-8 opacity-5 pointer-events-none">
        <ArrowRightLeft className="w-24 h-24 text-indigo-500" />
      </div>

      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <div className="bg-indigo-500/20 p-1.5 rounded-lg">
             <ArrowRightLeft className="w-4 h-4 text-indigo-400" />
          </div>
          <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em]">Transaction Ledger</h3>
        </div>
        <span className="text-[9px] font-mono bg-slate-800/50 text-slate-500 px-2 py-1 rounded border border-slate-700/50 uppercase tracking-tighter">
          {transactions.length} Verified Entries
        </span>
      </div>
      
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-slate-500 border-b border-[#392e4e]/50">
            <tr>
              <th className="pb-3 font-semibold text-left uppercase tracking-tighter opacity-70">Date</th>
              <th className="pb-3 font-semibold text-left uppercase tracking-tighter opacity-70">Action</th>
              <th className="pb-3 font-semibold text-right uppercase tracking-tighter opacity-70">{isCash ? "Amount" : "Shares"}</th>
              {!isCash && (
                <th className="pb-3 font-semibold text-right uppercase tracking-tighter opacity-70">Price</th>
              )}
              <th className="pb-3 font-semibold text-right uppercase tracking-tighter opacity-70">Total Value</th>
              <th className="pb-3 font-semibold text-center uppercase tracking-tighter opacity-70 w-10"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#392e4e]/20">
            {processedTransactions.map((tx) => {
              const isPositive = ["DEPOSIT", "BUY"].includes(tx.trade_type);
              const actionColor = isCash
                ? isPositive
                  ? "text-sky-400 bg-sky-500/5"
                  : "text-rose-400 bg-rose-500/5"
                : isPositive
                ? "text-emerald-400 bg-emerald-500/5"
                : "text-rose-400 bg-rose-500/5";

              return (
                <tr key={tx.id} className="group hover:bg-white/5 transition-colors">
                  <td className="py-3 text-slate-400 font-mono tracking-tighter">
                    {formatLocalDate(tx.date)}
                  </td>
                  <td className="py-3">
                    <span className={`px-2 py-0.5 rounded-full font-bold uppercase tracking-tighter text-[9px] border border-current opacity-80 ${actionColor}`}>
                        {tx.trade_type?.replace("_", " ")}
                    </span>
                  </td>
                  <td className="py-3 text-right text-slate-300 font-mono font-medium tracking-tighter">
                    {isPositive ? "+" : "-"}{isCash ? formatCurrency(tx.shares) : Number(tx.shares).toLocaleString()}
                  </td>
                  {!isCash && (
                    <td className="py-3 text-right text-slate-400 font-mono tracking-tighter">
                      {formatCurrency(tx.price)}
                    </td>
                  )}
                  <td className="py-3 text-right font-bold text-slate-100 font-mono tracking-tighter">
                    {formatCurrency(tx.runningBalance)}
                  </td>
                  <td className="py-3 text-center">
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(tx, processedTransactions.length);
                      }} 
                      className="text-slate-500 hover:text-rose-400 transition-colors p-1" 
                      title="Delete Transaction"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
