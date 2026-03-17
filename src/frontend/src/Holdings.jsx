import { useMarketData, deleteLedgerItem } from "./lib/api";
import { WealthDistributionChart } from "./components/WealthDistributionChart";
import { InvestmentGraph } from "./components/InvestmentGraph";
import { motion } from "framer-motion";
import { useState } from "react";
import { Plus, Edit2, Trash2 } from "lucide-react";
import { AddItemModal } from "./components/ui/AddItemModal";

export default function Holdings() {
  const { data, distribution, refresh } = useMarketData();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedRow, setSelectedRow] = useState(null);
  const [timeFrame, setTimeFrame] = useState('1M');
  
  const timeFrames = ['1W', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX'];
  
  const selectedItemData = selectedRow ? data.items.find(i => i.id === selectedRow) : null;

  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value || 0);

  const handleDelete = async () => {
    if (!selectedRow) return;
    if (window.confirm("Are you sure you want to delete this item?")) {
      try {
        await deleteLedgerItem(selectedRow);
        setSelectedRow(null);
        refresh();
      } catch (e) {
        console.error("Failed to delete item", e);
      }
    }
  };

  // Derive sums
  const totalAssets = data.items.filter(a => !a.is_liability).reduce((acc, curr) => acc + curr.current_value, 0);
  const totalLiabilities = data.items.filter(a => a.is_liability).reduce((acc, curr) => acc + curr.current_value, 0);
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
            <InvestmentGraph data={data} timeFrame={timeFrame} showLiabilities={true} />
          </div>
        </div>
      </div>

      {/* 3. Actions */}
      <div className="flex justify-end items-start gap-4 mt-8">
        <div className="flex flex-col items-center gap-2">
          <div className="flex gap-4">
            <button 
              onClick={handleDelete}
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
            <p className="text-xs text-slate-500 text-center mt-1">Select an entry to update or delete.</p>
          )}
        </div>
        <button
          className="bg-indigo-600/80 hover:bg-indigo-500 text-white p-3 rounded-xl border border-indigo-400/30 shadow-lg shadow-indigo-500/20 transition-all flex items-center gap-2 h-[50px]"
          onClick={() => {
            setSelectedRow(null); // Clear selection for new item
            setIsModalOpen(true);
          }}
        >
          <Plus className="h-5 w-5" /> Add Sub-Account Line Item
        </button>
      </div>

      {/* 4. Table */}
      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl overflow-hidden mt-4">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-white/5 border-b border-[#392e4e]">
              <th className="p-4 font-semibold text-slate-300">Name</th>
              <th className="p-4 font-semibold text-slate-300">Category</th>
              <th className="p-4 font-semibold text-slate-300">Type</th>
              <th className="p-4 font-semibold text-slate-300">Value (£)</th>
              <th className="p-4 font-semibold text-slate-300">Date Added</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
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
                <td className="p-4 text-slate-400 capitalize">{item.category?.replace('_', ' ').toLowerCase() || 'N/A'}</td>
                <td className="p-4 font-mono">{formatCurrency(item.current_value)}</td>
                <td className="p-4 text-slate-500">{item.created_at ? new Date(item.created_at).toLocaleDateString() : 'N/A'}</td>
              </tr>
            ))}
            {data.items.length === 0 && (
              <tr>
                <td colSpan="5" className="p-8 text-center text-slate-500">No items found. Add one to get started.</td>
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
      />

    </motion.div>
  );
}