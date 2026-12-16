import React, { useState, useEffect } from 'react';
import { getTransactions, deleteTransaction } from '../../lib/api';
import { Loader2, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { ConfirmModal } from './ConfirmModal';

const formatCurrency = (v) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v);

export function TransactionHistoryTable({ ledgerItemId, onSuccess, refreshTrigger }) {
    const [transactions, setTransactions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [transactionToDelete, setTransactionToDelete] = useState(null);
    const [isDeleting, setIsDeleting] = useState(false);
    const [newTransactionId, setNewTransactionId] = useState(null);
    const prevTxsRef = React.useRef([]);

    useEffect(() => {
        const fetchAndTrack = async () => {
            const data = await getTransactions(ledgerItemId);
            
            // Identify if a new transaction was added
            const existingIds = new Set(prevTxsRef.current.map(t => t.id));
            const newTx = data.find(t => !existingIds.has(t.id));
            if (newTx && prevTxsRef.current.length > 0) {
                setNewTransactionId(newTx.id);
                setTimeout(() => setNewTransactionId(null), 3000);
            }
            
            setTransactions(data);
            prevTxsRef.current = data;
            setLoading(false);
        };

        if (ledgerItemId) fetchAndTrack();
    }, [ledgerItemId, refreshTrigger]);

    const triggerDelete = (id) => {
        setTransactionToDelete(id);
        setIsDeleteModalOpen(true);
    };

    const confirmDelete = async () => {
        if (!transactionToDelete) return;
        setIsDeleting(true);
        try {
            await deleteTransaction(transactionToDelete);
            prevTxsRef.current = []; // Clear ref so we don't highlight after deletion
            if (transactions.length > 1) setTransactions(await getTransactions(ledgerItemId));
            if (onSuccess) onSuccess();
        } catch (err) {
            alert(err.response?.data?.detail || "Could not delete transaction.");
        } finally {
            setIsDeleting(false);
            setIsDeleteModalOpen(false);
            setTransactionToDelete(null);
        }
    };

    if (loading) {
        return (
            <div className="flex justify-center p-6">
                <Loader2 className="w-5 h-5 text-slate-500 animate-spin" />
            </div>
        );
    }

    if (transactions.length === 0) {
       return null;
    }

    return (
        <div className="mt-4 border-t border-[#392e4e]/30 pt-4">
            <p className="text-xs text-slate-500 uppercase tracking-wider mb-2">Transaction History</p>
            <div className="bg-[#0f0f1a] rounded-xl border border-[#392e4e]/30 overflow-hidden">
                <table className="w-full text-left text-sm border-collapse">
                    <thead>
                        <tr className="bg-white/5 border-b border-[#392e4e]/30 text-slate-400">
                            <th className="p-3 font-semibold">Date</th>
                            <th className="p-3 font-semibold">Type</th>
                            <th className="p-3 font-semibold">Quantity</th>
                            <th className="p-3 font-semibold">Execution Price</th>
                            <th className="p-3 font-semibold">Total Amount</th>
                            <th className="p-3 font-semibold w-10"></th>
                        </tr>
                    </thead>
                    <tbody>
                        <AnimatePresence>
                            {transactions.map(tx => (
                                <motion.tr 
                                    key={tx.id}
                                    initial={{ opacity: 0, y: 10 }} 
                                    animate={{ 
                                        opacity: 1, 
                                        y: 0,
                                        backgroundColor: newTransactionId === tx.id ? "rgba(16, 185, 129, 0.15)" : "rgba(255, 255, 255, 0)"
                                    }} 
                                    exit={{ opacity: 0 }}
                                    className={`border-b border-[#392e4e]/20 last:border-0 hover:bg-white/5 transition-colors ${newTransactionId === tx.id ? 'ring-1 ring-emerald-500/30' : ''}`}
                                >
                                    <td className="p-3 text-slate-300 font-mono">
                                        {tx.date ? new Date(`${tx.date.split('T')[0]}T00:00:00`).toLocaleDateString() : 'N/A'}
                                    </td>
                                    <td className="p-3">
                                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${tx.trade_type === 'BUY' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'}`}>
                                            {tx.trade_type}{tx.link_id && " · Linked"}
                                        </span>
                                    </td>
                                    <td className="p-3 text-slate-300 font-mono">{tx.shares}</td>
                                    <td className="p-3 text-slate-300 font-mono">{formatCurrency(tx.price)}</td>
                                    <td className="p-3 font-mono font-medium text-slate-200">
                                        {formatCurrency(tx.shares * tx.price)}
                                    </td>
                                    <td className="p-3 text-center">
                                        <button onClick={() => triggerDelete(tx.id)} className="text-slate-500 hover:text-rose-400 transition-colors p-1" title="Delete Trade">
                                            <Trash2 className="w-4 h-4" />
                                        </button>
                                    </td>
                                </motion.tr>
                            ))}
                        </AnimatePresence>
                    </tbody>
                </table>
            </div>

            <ConfirmModal
                isOpen={isDeleteModalOpen}
                onClose={() => { setIsDeleteModalOpen(false); setTransactionToDelete(null); }}
                onConfirm={confirmDelete}
                title="Delete Transaction"
                message={
                    transactions.find(tx => tx.id === transactionToDelete)?.link_id
                        ? "This will also reverse the linked cash entry. Removing the last trade deletes this holding. Continue?"
                        : transactions.length === 1
                        ? "This is the only transaction for this asset. Deleting it will also completely remove the holding from your portfolio. Are you sure?"
                        : "Are you sure you want to delete this transaction? This will recount your total holdings and affect your historical graph."
                }
                confirmText="Delete"
                isDeleting={isDeleting}
            />
        </div>
    );
}
