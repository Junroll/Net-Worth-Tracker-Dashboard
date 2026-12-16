import { financialToday } from '../../lib/utils';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, Loader2, ArrowUpRight, ArrowDownLeft } from 'lucide-react';
import { ValidatedInput } from './ValidatedInput';
import { addTransaction } from '../../lib/api';

export function BankTradeModal({ isOpen, onClose, onSuccess, initialData }) {
  const [formData, setFormData] = useState({
    trade_type: 'DEPOSIT',
    amount: '',
    date: financialToday(),
  });

  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFormData({
        trade_type: 'DEPOSIT',
        amount: '',
        date: financialToday(),
      });
      setErrors({});
    }
  }, [isOpen]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const newErrors = {};
    if (!formData.amount || Number(formData.amount) <= 0) newErrors.amount = 'Valid amount is required.';
    if (!formData.date) newErrors.date = 'Date is required.';

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        ledger_item_id: initialData.id,
        trade_type: formData.trade_type,
        shares: formData.amount, // Map amount to 'shares' column
        price: 1.0,                     // Price is constant 1.0 for cash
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
      
      setErrors({ api: message || 'Failed to submit transaction.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
           className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
           initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0" onClick={onClose} />
          <motion.div
            className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl z-10"
            initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
          >
            <button onClick={onClose} className="absolute top-4 right-4 p-2 text-slate-400 hover:text-white rounded-full transition-colors">
              <X className="w-5 h-5" />
            </button>

            <h2 className="text-xl font-bold text-white mb-1">Manage {initialData?.name}</h2>
            <p className="text-sm text-slate-400 mb-6">Record a deposit or withdrawal for this account.</p>

            <form onSubmit={handleSubmit} className="space-y-4">
              {errors.api && (
                <div className="p-3 bg-red-500/10 border border-red-500/50 rounded-lg text-red-400 text-sm">
                  {errors.api}
                </div>
              )}

               <div className="flex bg-slate-800 rounded-lg p-1.5 gap-2">
                 <button 
                   type="button" 
                   onClick={() => setFormData({ ...formData, trade_type: 'DEPOSIT' })} 
                   className={`flex-1 py-2 px-4 rounded-md text-sm font-medium transition-all flex items-center justify-center gap-2 ${formData.trade_type === 'DEPOSIT' ? 'bg-sky-500/20 text-sky-300 shadow-sm border border-sky-500/30' : 'text-slate-400 hover:bg-slate-700/50'}`}
                 >
                   <ArrowUpRight className="w-4 h-4" />
                   Deposit
                 </button>
                 <button 
                   type="button" 
                   onClick={() => setFormData({ ...formData, trade_type: 'WITHDRAW' })} 
                   className={`flex-1 py-2 px-4 rounded-md text-sm font-medium transition-all flex items-center justify-center gap-2 ${formData.trade_type === 'WITHDRAW' ? 'bg-rose-500/20 text-rose-300 shadow-sm border border-rose-500/30' : 'text-slate-400 hover:bg-slate-700/50'}`}
                 >
                   <ArrowDownLeft className="w-4 h-4" />
                   Withdraw
                 </button>
               </div>

              <div className="relative">
                 <div className="absolute left-4 top-[37px] text-slate-400 font-bold">$</div>
                 <ValidatedInput 
                    label="Transaction Amount" 
                    required 
                    type="number" 
                    min="0.01" 
                    placeholder="0.00" 
                    className="w-full bg-slate-900 border rounded-xl px-4 py-3 pl-8 text-white placeholder-slate-500 focus:outline-none focus:ring-2 transition-all shadow-inner border-slate-700/50 focus:border-indigo-500 focus:ring-indigo-500/20" 
                    value={formData.amount} 
                    onChange={(val) => setFormData(p => ({ ...p, amount: val }))} 
                    error={errors.amount} 
                 />
              </div>

              <ValidatedInput 
                label="Transaction Date" 
                required 
                type="date" max={financialToday()}
                value={formData.date} 
                onChange={(val) => setFormData(p => ({ ...p, date: val }))} 
                error={errors.date} 
              />

              <button 
                type="submit" 
                disabled={isSubmitting} 
                className={`w-full mt-6 py-3 px-4 font-medium rounded-xl transition-all flex items-center justify-center shadow-lg border ${isSubmitting ? 'bg-slate-700 text-slate-500 border-transparent cursor-not-allowed' : formData.trade_type === 'DEPOSIT' ? 'bg-sky-500/20 text-sky-300 border-sky-500/30 hover:bg-sky-500/40 active:scale-[0.98]' : 'bg-rose-500/20 text-rose-300 border-rose-500/30 hover:bg-rose-500/40 active:scale-[0.98]'}`}
              >
                {isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : formData.trade_type === 'DEPOSIT' ? 'Confirm Deposit' : 'Confirm Withdrawal'}
              </button>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
