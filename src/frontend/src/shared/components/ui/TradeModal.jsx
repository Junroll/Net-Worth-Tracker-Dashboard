import { FundingSelect } from './FundingSelect';
import api from '../../lib/api';
import { financialToday } from '../../lib/utils';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, Loader2 } from 'lucide-react';
import { ValidatedInput } from './ValidatedInput';
import { addTransaction } from '../../lib/api';
import { Info, AlertTriangle } from 'lucide-react';
import { ConfirmModal } from './ConfirmModal';

export function TradeModal({ isOpen, onClose, onSuccess, initialData, showShortcutMessage = false }) {
  const [formData, setFormData] = useState({
    trade_type: 'BUY',
    shares: '',
    price: '',
    date: financialToday(),
  });

  const [items, setItems] = useState([]);
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showConfirmClose, setShowConfirmClose] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const controller = new AbortController();
      api.get('/market/portfolio-value', { signal: controller.signal })
        .then(({ data }) => setItems(data.items))
        .catch(err => { if (!controller.signal.aborted) console.error(err); });
      setFormData({
        trade_type: 'BUY',
        shares: '',
        price: '',
        date: financialToday(),
      });
      setErrors({});
      return () => controller.abort();
    }
  }, [isOpen]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const newErrors = {};
    if (!formData.shares || Number(formData.shares) <= 0) newErrors.shares = 'Valid quantity is required.';
    if (!formData.price || Number(formData.price) < 0) newErrors.price = 'Valid price is required.';
    if (!formData.date) newErrors.date = 'Date is required.';

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    // Check if this sale closes the position
    if (formData.trade_type === 'SELL') {
        const currentHoldings = initialData?.attributes?.holdings ?? initialData?.quantity ?? 0;
        const sellQty = Number(formData.shares);
        if (sellQty > currentHoldings) {
            setErrors({ shares: 'The sale exceeds your available quantity.' });
            return;
        }
        if (sellQty === currentHoldings) {
            setShowConfirmClose(true);
            return;
        }
    }

    executeTrade();
  };

  const executeTrade = async () => {
    setIsSubmitting(true);
    try {
      const payload = {
        ledger_item_id: initialData.id,
        trade_type: formData.trade_type,
        shares: formData.shares,
        funding_id: Number(formData.funding_id) || null,
        price: formData.price,
        date: formData.date
      };
      
      await addTransaction(payload);
      onSuccess?.();
      onClose();
    } catch (err) {
      console.error(err);
      const detail = err.response?.data?.detail;
      const message = typeof detail === 'string' ? detail : 
                      (Array.isArray(detail) ? detail[0]?.msg : null);
      
      setErrors({ api: message || err.response?.data?.message || 'Failed to submit trade.' });
    } finally {
      setIsSubmitting(false);
      setShowConfirmClose(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <>
        <motion.div
           className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
           initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0" onClick={onClose} />
          <motion.div
            className="relative max-h-[92vh] overflow-y-auto w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl z-10"
            initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
          >
            <button onClick={onClose} className="absolute top-4 right-4 p-2 text-slate-400 hover:text-white rounded-full transition-colors">
              <X className="w-5 h-5" />
            </button>

            <h2 className="text-xl font-bold text-white mb-1">Trade {initialData?.ticker || initialData?.name}</h2>
            <p className="text-sm text-slate-400 mb-6">Log a subsequent purchase or sale.</p>

            {showShortcutMessage && (
                <div className="mb-6 p-3 bg-indigo-500/10 border border-indigo-500/30 rounded-xl flex items-start gap-3">
                    <Info className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
                    <p className="text-sm text-indigo-200/80">
                        <span className="font-semibold text-indigo-300">Shortcut:</span> You can also quickly access this trade menu directly from the Equities or Crypto dashboard pages by clicking the trade icon next to the asset name.
                    </p>
                </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {errors.api && (
                <div className="p-3 bg-red-500/10 border border-red-500/50 rounded-lg text-red-400 text-sm">
                  {errors.api}
                </div>
              )}

               <div className="flex bg-slate-800 rounded-lg p-1.5 gap-2">
                 <button type="button" onClick={() => setFormData({ ...formData, trade_type: 'BUY', shares: '', price: '' })} className={`flex-1 py-2 px-4 rounded-md text-sm font-medium transition-colors ${formData.trade_type === 'BUY' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'text-slate-400 hover:bg-slate-700/50'}`}>Buy</button>
                 <button type="button" onClick={() => setFormData({ ...formData, trade_type: 'SELL', shares: '', price: '' })} className={`flex-1 py-2 px-4 rounded-md text-sm font-medium transition-colors ${formData.trade_type === 'SELL' ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' : 'text-slate-400 hover:bg-slate-700/50'}`}>Sell</button>
               </div>

              <ValidatedInput label="Quantity" required type="number" min="0.000001" placeholder="10.5" value={formData.shares} onChange={(val) => setFormData(p => ({ ...p, shares: val }))} error={errors.shares} />
              
              <div className="relative">
                 <div className="absolute left-4 top-[37px] text-slate-400 font-bold">$</div>
                 <ValidatedInput label="Execution Price (per share)" required type="number" min="0" placeholder="0.00" className="w-full bg-slate-900 border rounded-xl px-4 py-3 pl-8 text-white placeholder-slate-500 focus:outline-none focus:ring-2 transition-all shadow-inner border-slate-700/50 focus:border-indigo-500 focus:ring-indigo-500/20" value={formData.price} onChange={(val) => setFormData(p => ({...p, price: val }))} error={errors.price} />
              </div>

              <ValidatedInput label="Trade Date" required type="date" max={financialToday()} value={formData.date} onChange={(val) => setFormData(p => ({ ...p, date: val }))} error={errors.date} />

              <FundingSelect items={items} selling={formData.trade_type === 'SELL'}
                value={formData.funding_id} onChange={funding_id => setFormData(prev => ({ ...prev, funding_id }))} />
              <button type="submit" disabled={isSubmitting} className={`w-full mt-6 py-3 px-4 font-medium rounded-xl transition-all flex items-center justify-center border shadow-lg ${isSubmitting ? 'bg-slate-700 text-slate-500 border-transparent cursor-not-allowed' : formData.trade_type === 'BUY' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/40 active:scale-[0.98]' : 'bg-rose-500/20 text-rose-300 border-rose-500/30 hover:bg-rose-500/40 active:scale-[0.98]'}`}>
                {isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : formData.trade_type === 'BUY' ? 'Log Purchase' : 'Log Sale'}
              </button>
            </form>
          </motion.div>
        </motion.div>
        
        <ConfirmModal 
            isOpen={showConfirmClose}
            onClose={() => setShowConfirmClose(false)}
            onConfirm={executeTrade}
            title="Close Position?"
            message={`This sale will leave you with 0 shares of ${initialData?.ticker || initialData?.name}. The holding will be moved to your 'Closed Positions' archive. Your full transaction history will be preserved. Proceed?`}
            confirmText="Yes, Close Position"
            cancelText="Cancel"
            variant="warning"
        />
        </>
      )}
    </AnimatePresence>,
    document.body
  );
}
