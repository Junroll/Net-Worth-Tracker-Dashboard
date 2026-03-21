import React from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { AlertTriangle, Loader2 } from 'lucide-react';

export function ConfirmModal({ isOpen, onClose, onConfirm, title, message, isDeleting = false }) {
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
              <p className="text-slate-400 mb-8 px-2">{message}</p>
              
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
                  disabled={isDeleting}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-semibold transition-all shadow-[0_0_20px_rgba(244,63,94,0.4)] hover:shadow-[0_0_25px_rgba(244,63,94,0.6)] disabled:opacity-50"
                >
                  {isDeleting ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Delete Item'}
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
