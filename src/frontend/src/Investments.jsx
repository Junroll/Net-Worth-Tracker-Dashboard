import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { getInvestmentsHistory } from './lib/api';
import { DetailedInvestmentGraph } from './components/DetailedInvestmentGraph';
import { InvestmentsTable } from './components/InvestmentsTable';
import { TrendingUp, TrendingDown, BarChart3 } from 'lucide-react';

const formatCurrency = (v) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v);

const TIME_FRAMES = ['1D', '1W', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX'];

export default function Investments() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [focusedTicker, setFocusedTicker] = useState(null);
    const [timeFrame, setTimeFrame] = useState('1M');

    useEffect(() => {
        let cancelled = false;
        const fetchData = async () => {
            setLoading(true);
            try {
                const result = await getInvestmentsHistory(timeFrame);
                if (!cancelled) setData(result);
            } catch (err) {
                console.error('Failed to fetch investments history:', err);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        fetchData();
        return () => { cancelled = true; };
    }, [timeFrame]);

    if (loading && !data) {
        return (
            <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="max-w-7xl mx-auto mt-24 flex items-center justify-center"
            >
                <div className="text-slate-400 text-lg animate-pulse">Loading investments…</div>
            </motion.div>
        );
    }

    const summary = data?.summary || {};
    const holdings = data?.holdings || [];
    const pnlPositive = (summary.total_pnl || 0) >= 0;

    const TimeFrameSelector = ({ className = '' }) => (
        <div className={`flex gap-1 bg-slate-900/50 p-1 rounded-lg border border-[#392e4e]/50 ${className}`}>
            {TIME_FRAMES.map(tf => (
                <button
                    key={tf}
                    onClick={() => setTimeFrame(tf)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${timeFrame === tf ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'}`}
                >
                    {tf}
                </button>
            ))}
        </div>
    );

    return (
        <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="max-w-7xl mx-auto pb-20 mt-10 md:mt-24 space-y-8 relative z-10"
        >
            {/* Summary cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="bg-[#060010] border border-[#392e4e] p-6 rounded-2xl flex flex-col items-center justify-center">
                    <p className="text-slate-400 text-sm uppercase tracking-wider mb-2">Total Portfolio Value</p>
                    <p className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 to-purple-400">
                        {formatCurrency(summary.total_value || 0)}
                    </p>
                </div>
                <div className="bg-[#060010] border border-[#392e4e] p-6 rounded-2xl flex flex-col items-center justify-center">
                    <p className="text-slate-400 text-sm uppercase tracking-wider mb-2">Total P&L</p>
                    <p className={`text-3xl font-bold flex items-center gap-2 ${pnlPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {pnlPositive ? <TrendingUp className="h-6 w-6" /> : <TrendingDown className="h-6 w-6" />}
                        {formatCurrency(Math.abs(summary.total_pnl || 0))}
                    </p>
                </div>
                <div className="bg-[#060010] border border-[#392e4e] p-6 rounded-2xl flex flex-col items-center justify-center">
                    <p className="text-slate-400 text-sm uppercase tracking-wider mb-2">Holdings</p>
                    <p className="text-3xl font-bold text-slate-200 flex items-center gap-2">
                        <BarChart3 className="h-6 w-6 text-indigo-400" />
                        {summary.total_holdings || 0}
                    </p>
                </div>
            </div>

            {/* Multi-line chart */}
            <div className="bg-[#060010] border border-[#392e4e] p-4 rounded-2xl">
                <div className="flex justify-between items-center mb-2 px-2">
                    <h2 className="text-lg font-semibold">Portfolio Performance</h2>
                    <div className="flex items-center gap-3">
                        {focusedTicker && (
                            <button
                                onClick={() => setFocusedTicker(null)}
                                className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors px-3 py-1 rounded-lg bg-indigo-500/10 border border-indigo-500/20"
                            >
                                Clear Focus
                            </button>
                        )}
                        <TimeFrameSelector />
                    </div>
                </div>
                <div className="h-[350px]">
                    <DetailedInvestmentGraph holdings={holdings} focusedTicker={focusedTicker} />
                </div>
            </div>

            {/* Table */}
            <div>
                <h2 className="text-lg font-semibold mb-4 px-1">Holdings</h2>
                <InvestmentsTable
                    holdings={holdings}
                    focusedTicker={focusedTicker}
                    onTickerFocus={setFocusedTicker}
                />
            </div>
        </motion.div>
    );
}
