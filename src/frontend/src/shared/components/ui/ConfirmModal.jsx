import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { AlertTriangle, Loader2 } from 'lucide-react';

export function ConfirmModal(props) {
  return props.isOpen ? <OpenConfirmation {...props} /> : null;
}

function OpenConfirmation({ isOpen, onClose, onConfirm, title, message, isDeleting = false, requireInput = false, expectedInput = 'DELETE', confirmText = 'Delete Item' }) {
  const [inputValue, setInputValue] = useState('');


  const isConfirmDisabled = isDeleting || (requireInput && inputValue !== expectedInput);
  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0" onClick={onClose} />

          <motion.div
            className="relative w-full max-w-sm bg-[#0a0514] border border-[#392e4e] rounded-3xl p-6 shadow-2xl overflow-hidden"
            initial={{ scale: 0.95, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.95, y: 20 }}
          >
            <div className="flex flex-col items-center justify-center text-center mt-2">
              <div className="w-16 h-16 bg-rose-500/10 rounded-full flex items-center justify-center mb-6 ring-4 ring-rose-500/5">
                <AlertTriangle className="w-8 h-8 text-rose-500" />
              </div>
              
              <h2 className="text-xl font-bold text-white mb-2">{title}</h2>
              {message && (
                <p className="text-slate-400 text-sm leading-relaxed mb-6 px-2 text-balance">
                  {message}
                </p>
              )}
              {requireInput && (
                <div className="w-full mb-6 relative">
                  <p className="text-sm border border-rose-500/20 bg-rose-500/10 p-2 rounded-lg text-rose-400 mb-2">
                    To confirm, please type <strong className="text-white select-none">{expectedInput}</strong> below:
                  </p>
                  <input
                    type="text"
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    placeholder={expectedInput}
                    className="w-full bg-slate-900 border border-slate-700/50 rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:border-rose-500/50 focus:ring-1 focus:ring-rose-500/50 text-center uppercase tracking-widest"
                  />
                </div>
              )}
              
              <div className="flex gap-4 w-full">
                <button
                  onClick={onClose}
                  disabled={isDeleting}
                  className="flex-1 py-3 rounded-xl bg-slate-800/50 hover:bg-slate-700/80 text-slate-300 font-semibold transition-all shadow-inner disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={onConfirm}
                  disabled={isConfirmDisabled}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-semibold transition-all shadow-[0_0_20px_rgba(244,63,94,0.4)] hover:shadow-[0_0_25px_rgba(244,63,94,0.6)] disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                >
                  {isDeleting ? <Loader2 className="w-5 h-5 animate-spin" /> : confirmText}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
