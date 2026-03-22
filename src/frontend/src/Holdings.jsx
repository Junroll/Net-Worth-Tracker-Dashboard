import { useMarketData, deleteLedgerItem, getTotalEquityHistory, getTotalCryptoHistory } from "./lib/api";
import { WealthDistributionChart } from "./components/WealthDistributionChart";
import { EquityGraph } from "./components/EquityGraph";
import { motion } from "framer-motion";
import { useState, useEffect } from "react";
import { Plus, Edit2, Trash2, ChevronDown } from "lucide-react";
import { AddItemModal } from "./components/ui/AddItemModal";
import { ConfirmModal } from "./components/ui/ConfirmModal";
import { useSettings } from "./lib/SettingsContext";

export default function Holdings() {
  const { settings } = useSettings();
  const { data, distribution, refresh } = useMarketData();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [selectedRow, setSelectedRow] = useState(null);
  const [timeFrame, setTimeFrame] = useState('1M');
  const [historyData, setHistoryData] = useState([]);
  const [filterType, setFilterType] = useState('All');
  const [filterCategory, setFilterCategory] = useState('All');

  const timeFrames = ['1M', '6M', 'YTD', '1Y', '5Y', '15Y'];

  useEffect(() => {
    let cancelled = false;
    setHistoryData(null);
    if (!data || !data.items) return;

    Promise.all([getTotalEquityHistory(timeFrame), getTotalCryptoHistory(timeFrame)]).then(([resEq, resCr]) => {
      if (!cancelled && resEq.history && resCr.history) {
        const now = new Date();
        const nowTime = now.getTime();

        const events = [];
        data.items.filter(i => i.category !== 'EQUITY' && i.category !== 'CRYPTO').forEach(item => {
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
          ...(resCr.history || []).map(h => h.date)
        ])).sort();

        let eqIdx = 0;
        let crIdx = 0;
        const eqHist = resEq.history || [];
        const crHist = resCr.history || [];
        let lastEq = 0;
        let lastCr = 0;

        const mergedHistory = allDates.map(dateStr => {
            while (eqIdx < eqHist.length && eqHist[eqIdx].date <= dateStr) {
                lastEq = eqHist[eqIdx].close;
                eqIdx++;
            }
            while (crIdx < crHist.length && crHist[crIdx].date <= dateStr) {
                lastCr = crHist[crIdx].close;
                crIdx++;
            }
            return {
                date: dateStr,
                close: lastEq + lastCr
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
    if (!selectedRow) return;
    setIsDeleteModalOpen(true);
  };

  const confirmDelete = async () => {
    if (!selectedRow) return;
    setIsDeleting(true);
    try {
      await deleteLedgerItem(selectedRow);
      setSelectedRow(null);
      refresh();
      setIsDeleteModalOpen(false);
    } catch (e) {
      console.error("Failed to delete item", e);
    } finally {
      setIsDeleting(false);
    }
  };

  // Derive sums
  const totalAssets = (data?.items || []).filter(a => !a.is_liability).reduce((acc, curr) => acc + curr.current_value, 0);
  const totalLiabilities = (data?.items || []).filter(a => a.is_liability).reduce((acc, curr) => acc + curr.current_value, 0);
  const netWorth = totalAssets - totalLiabilities;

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
                disabled={!selectedRow}
                className={`p-3 rounded-xl border transition-all flex items-center gap-2 h-[50px] ${selectedRow ? 'bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 border-rose-500/30' : 'bg-slate-800/50 text-slate-500 border-slate-700/50 cursor-not-allowed'}`}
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
            </div>
            {!selectedRow && (
              <p className="text-xs text-slate-500 text-center mt-1 w-full">Select an entry to update or delete.</p>
            )}
          </div>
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
            {filteredItems.map((item) => (
              <tr
                key={item.id}
                onClick={() => setSelectedRow(item.id === selectedRow ? null : item.id)}
                className={`border-b border-[#392e4e]/50 cursor-pointer transition-colors ${selectedRow === item.id ? 'bg-indigo-500/20' : 'hover:bg-white/5'}`}
              >
                <td className="p-4">{item.name}</td>
                <td className="p-4">
                  <span className={`px-2 py-1 rounded text-xs ${item.is_liability ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                    {item.is_liability ? 'Liability' : 'Asset'}
                  </span>
                </td>
                <td className="p-4 text-slate-400 capitalize">{item.category?.replace(/_/g, ' ').toLowerCase() || 'N/A'}</td>
                <td className="p-4 font-mono">{formatCurrency(item.current_value)}</td>
                <td className="p-4 text-slate-500">
                  {item.attributes?.date_purchased 
                    ? new Date(item.attributes.date_purchased.includes('T') ? item.attributes.date_purchased : `${item.attributes.date_purchased}T00:00:00`).toLocaleDateString() 
                    : (item.created_at ? new Date(item.created_at).toLocaleDateString() : 'N/A')}
                </td>
              </tr>
            ))}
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
          setSelectedRow(null);
        }}
        initialData={selectedItemData}
        existingItems={data?.items || []}
        allowDuplicates={settings.allowDuplicates}
      />

      <ConfirmModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        onConfirm={confirmDelete}
        title="Delete Item"
        message={`Are you sure you want to permanently delete ${selectedItemData?.name || 'this item'}? This action cannot be undone.`}
        isDeleting={isDeleting}
      />

    </motion.div>
  );
}