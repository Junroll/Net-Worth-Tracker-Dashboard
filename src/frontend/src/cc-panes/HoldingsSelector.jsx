import { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Search, Trash2 } from 'lucide-react';

export function HoldingsSelector({
  isOpen,
  onClose,
  items = [],
  filterCategories = [],
  onSelect,
  mode = 'select'
}) {
  const [searchTerm, setSearchTerm] = useState('');

  const filteredItems = useMemo(() => {
    let result = items;
    if (filterCategories && filterCategories.length > 0) {
      result = result.filter(item => filterCategories.includes(item.category));
    }
    if (searchTerm) {
      const lower = searchTerm.toLowerCase();
      result = result.filter(
        item => 
          item.name.toLowerCase().includes(lower) || 
          (item.symbol && item.symbol.toLowerCase().includes(lower))
      );
    }
    return result;
  }, [items, filterCategories, searchTerm]);

  const formatCurrency = (val) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(val || 0);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <motion.div
            initial={{ scale: 0.95, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 20 }}
            className="relative w-full max-w-2xl bg-[#0a0616] border border-[#392e4e] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-[#392e4e]/50 bg-[#060010]/50 sticky top-0 z-10 shrink-0">
              <div>
                <h2 className="text-xl font-bold text-white">
                  {mode === 'delete' ? 'Delete Line Item' : 'Select an Asset'}
                </h2>
                <p className="text-sm text-slate-400 mt-1">
                  {mode === 'delete' 
                    ? 'Choose an item to permanently remove from your ledger.' 
                    : 'Choose an item for your action.'}
                </p>
              </div>
              <button
                onClick={onClose}
                className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search */}
            <div className="p-4 border-b border-[#392e4e]/30 shrink-0">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search assets..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full bg-[#110c1e] text-white pl-10 pr-4 py-2.5 rounded-xl border border-[#392e4e] focus:outline-none focus:border-indigo-500 transition-colors"
                />
              </div>
            </div>

            {/* List */}
            <div className="overflow-y-auto p-2 min-h-0 flex-1 custom-scrollbar">
              {filteredItems.length === 0 ? (
                <div className="p-8 text-center text-slate-500">
                  <p>No matching items found.</p>
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  {filteredItems.map(item => (
                    <button
                      key={item.id}
                      onClick={() => onSelect(item)}
                      className={`w-full flex items-center justify-between p-3 rounded-xl border border-transparent transition-colors text-left
                        ${mode === 'delete' 
                          ? 'hover:bg-rose-500/10 hover:border-rose-500/30 group' 
                          : 'hover:bg-indigo-500/10 hover:border-indigo-500/30'
                        }`}
                    >
                      <div className="flex items-center justify-between flex-1">
                        <div>
                          <p className={`font-semibold text-sm ${mode === 'delete' ? 'group-hover:text-rose-300' : 'text-white'}`}>
                            {item.name}
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            {item.symbol && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 tracking-wider">
                                {item.symbol}
                              </span>
                            )}
                            <span className="text-[10px] text-slate-500 capitalize tracking-wider">
                              {item.category.replace(/_/g, ' ').toLowerCase()}
                            </span>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className={`font-semibold text-sm ${mode === 'delete' ? 'group-hover:text-rose-300' : 'text-white'}`}>
                            {formatCurrency(item.current_value)}
                          </p>
                          <p className="text-[10px] text-slate-500 mt-1">
                            {item.is_liability ? 'Liability' : 'Asset'}
                          </p>
                        </div>
                      </div>
                      
                      {mode === 'delete' && (
                        <div className="ml-4 opacity-0 group-hover:opacity-100 transition-opacity text-rose-500 shrink-0">
                          <Trash2 className="w-4 h-4" />
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
