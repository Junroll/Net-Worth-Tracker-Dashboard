import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { getEquitiesHistory, useAccounts } from '../shared/lib/api';
import { useScheduledPolling } from '../shared/lib/hooks';
import { DetailedEquityGraph } from '../shared/components/DetailedEquityGraph';
import { EquitiesTable } from '../shared/components/EquitiesTable';
import { TrendingUp, TrendingDown, BarChart3 } from 'lucide-react';

const formatCurrency = (v) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v);

const TIME_FRAMES = ['1D', '1W', '1M', '6M', 'YTD', '1Y', '5Y', '15Y'];

export default function Equities() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [focusedTicker, setFocusedTicker] = useState(null);
    const [timeFrame, setTimeFrame] = useState('1M');
    const [isDynamicSort, setIsDynamicSort] = useState(true);
    const [refreshTrigger, setRefreshTrigger] = useState(0);
    const { accounts } = useAccounts();

    const refreshData = async () => {
        try {
            const result = await getEquitiesHistory(timeFrame);
            setData(result);
            setRefreshTrigger(prev => prev + 1);
        } catch (err) {
            console.error("Failed to fetch equities history", err);
        }
    };

    useEffect(() => {
        let cancelled = false;

        const fetchInitial = async () => {
            setLoading(true);
            try {
                const result = await getEquitiesHistory(timeFrame);
                if (!cancelled) setData(result);
            } catch (err) {
                console.error("Failed to fetch equities history", err);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        fetchInitial();

        return () => { cancelled = true; };
    }, [timeFrame]);

    useScheduledPolling(refreshData, 5 * 60 * 1000, [timeFrame]);

    if (loading && !data) {
        return (
            <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="max-w-7xl mx-auto mt-24 flex items-center justify-center"
            >
                <div className="text-slate-400 text-lg animate-pulse">Loading equities…</div>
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
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
                <div className="bg-[#060010] border border-[#392e4e] p-6 rounded-2xl flex flex-col items-center justify-center">
                    <p className="text-slate-400 text-sm uppercase tracking-wider mb-2">Total Portfolio Value</p>
                    <p className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 to-purple-400">
                        {formatCurrency(summary.total_value || 0)}
                    </p>
                </div>
                <div className="bg-[#060010] border border-[#392e4e] p-6 rounded-2xl flex flex-col items-center justify-center">
                    <p className="text-slate-400 text-sm uppercase tracking-wider mb-2">Unrealized P&L</p>
                    <p className={`text-3xl font-bold flex items-center gap-2 ${pnlPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {pnlPositive ? <TrendingUp className="h-6 w-6" /> : <TrendingDown className="h-6 w-6" />}
                        {formatCurrency(Math.abs(summary.total_pnl || 0))}
                    </p>
                </div>
                <div className="bg-[#060010] border border-[#392e4e] p-6 rounded-2xl flex flex-col items-center justify-center">
                    <p className="text-slate-400 text-sm uppercase tracking-wider mb-2">Realized P&amp;L</p>
                    <p className={`text-3xl font-bold ${summary.realized_pnl < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                        {formatCurrency(summary.realized_pnl ?? 0)}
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
            <div className="bg-[#060010] border border-[#392e4e] p-4 rounded-2xl relative">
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
                        <label className="flex items-center cursor-pointer gap-2" title="Sort tooltip dynamically by price">
                            <span className="text-xs text-slate-500 opacity-80 hover:opacity-100 transition-opacity hidden sm:block mt-0.5">Sort Tooltip Dynamically</span>
                            <div className="relative flex items-center">
                                <input
                                    type="checkbox"
                                    className="sr-only"
                                    checked={isDynamicSort}
                                    onChange={(e) => setIsDynamicSort(e.target.checked)}
                                />
                                <div className={`block w-8 h-4 rounded-full transition-colors ${isDynamicSort ? 'bg-indigo-500' : 'bg-slate-700'}`}></div>
                                <div className={`absolute left-0.5 bg-white w-3 h-3 rounded-full transition-transform ${isDynamicSort ? 'translate-x-4' : ''}`}></div>
                            </div>
                        </label>
                        <TimeFrameSelector />
                    </div>
                </div>
                <div className="h-[350px]">
                    <DetailedEquityGraph holdings={holdings} focusedTicker={focusedTicker} isDynamicSort={isDynamicSort} timeFrame={timeFrame} isEquity={true} />
                </div>

                <div className="flex justify-between items-center mt-3 px-2 text-xs text-slate-500">
                    <div className="flex items-center gap-1.5 opacity-80 hover:opacity-100 transition-opacity">
                        <span className="relative flex h-2 w-2">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500"></span>
                        </span>
                        Data refreshes every 5 mins (during market hours)
                    </div>
                    {summary.last_updated && (
                        <div className="opacity-80 hover:opacity-100 transition-opacity">
                            Last Updated: {new Date(Math.ceil(new Date(summary.last_updated).getTime() / 300000) * 300000).toLocaleString()}
                        </div>
                    )}
                </div>
            </div>

            {/* Table */}
            <div>
                <h2 className="text-lg font-semibold mb-4 px-1">Holdings</h2>
                <EquitiesTable
                    holdings={holdings}
                    accounts={accounts}
                    focusedTicker={focusedTicker}
                    onTickerFocus={setFocusedTicker}
                    timeFrame={timeFrame}
                    onRefresh={refreshData}
                    refreshTrigger={refreshTrigger}
                />
            </div>
        </motion.div>
    );
}
