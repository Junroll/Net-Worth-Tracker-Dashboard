import React from 'react';
import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip, CartesianGrid } from 'recharts';
import { ChevronDown, ChevronUp, TrendingUp, TrendingDown } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { generateTickerColor } from '../lib/utils';

const formatCurrency = (v) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v);

const StockPerformanceGraph = ({ history, color, timeFrame = '1M', isEquity = true }) => {
    if (!history?.length) return null;

    const timeSpanHours = history.length > 1
        ? (new Date(history[history.length - 1].date) - new Date(history[0].date)) / (1000 * 60 * 60)
        : 0;
    const isIntraday = timeSpanHours <= 48;

    const formatDate = (d) => {
        const date = new Date(d);
        if (isIntraday) {
            return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
        }
        if (timeSpanHours > 8760) {
            return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
        }
        return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    };

    const activeData = history.map(h => ({
        ...h,
        date: new Date(h.date).getTime()
    }));

    const getUniqueDayTicks = (data) => {
        if (!data || data.length === 0 || isIntraday || timeSpanHours > 168) return undefined;
        const ticks = [];
        const seenDays = new Set();
        data.forEach(d => {
            const dateObj = new Date(d.date);
            const dayStr = dateObj.toLocaleDateString();
            if (!seenDays.has(dayStr)) {
                seenDays.add(dayStr);
                ticks.push(d.date);
            }
        });
        return ticks;
    };

    let xDomain = ['dataMin', 'dataMax'];
    let intradayTicks = undefined;
    if (isEquity && timeFrame === '1D' && activeData.length > 0) {
        const lastDateObj = new Date(activeData[activeData.length - 1].date);
        const openTime = new Date(lastDateObj);
        openTime.setHours(9, 15, 0, 0);
        const closeTime = new Date(lastDateObj);
        closeTime.setHours(16, 15, 0, 0);
        xDomain = [openTime.getTime(), closeTime.getTime()];

        intradayTicks = [10, 11, 12, 13, 14, 15, 16].map(h => {
            const t = new Date(lastDateObj);
            t.setHours(h, 0, 0, 0);
            return t.getTime();
        });
    }

    const isCategoryScale = isEquity && timeFrame === '1W';

    return (
        <div className="w-full h-[180px]">
            <ResponsiveContainer width="100%" height="100%">
                <LineChart data={activeData} margin={{ top: 10, right: 20, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" vertical={false} />
                    <XAxis
                        dataKey="date"
                        type={isCategoryScale ? "category" : "number"}
                        domain={xDomain}
                        scale={isCategoryScale ? "auto" : "time"}
                        stroke="#475569"
                        fontSize={10}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={formatDate}
                        ticks={intradayTicks || getUniqueDayTicks(activeData)}
                        minTickGap={50}
                    />
                    <YAxis
                        stroke="#475569"
                        fontSize={10}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => `$${v.toFixed(0)}`}
                        domain={['dataMin', 'dataMax']}
                        padding={{ top: 10, bottom: 10 }}
                        width={50}
                    />
                    <Tooltip
                        contentStyle={{
                            backgroundColor: '#0f0f1a',
                            border: '1px solid rgba(255,255,255,0.08)',
                            borderRadius: '6px',
                            fontSize: '11px',
                        }}
                        labelStyle={{ color: '#94a3b8' }}
                        labelFormatter={formatDate}
                        formatter={(v) => [formatCurrency(v), 'Close']}
                    />
                    <Line
                        type="monotone"
                        dataKey="close"
                        stroke={color}
                        strokeWidth={2}
                        dot={false}
                        activeDot={{ r: 4, fill: color, stroke: '#0f0f1a', strokeWidth: 2 }}
                    />
                </LineChart>
            </ResponsiveContainer>
        </div>
    );
};

export const EquitiesTable = ({ holdings = [], focusedTicker, onTickerFocus, timeFrame = '1M' }) => {
    return (
        <div className="bg-[#060010] border border-[#392e4e] rounded-2xl overflow-hidden">
            <table className="w-full text-left border-collapse">
                <thead>
                    <tr className="bg-white/5 border-b border-[#392e4e]">
                        <th className="p-4 font-semibold text-slate-300 w-8"></th>
                        <th className="p-4 font-semibold text-slate-300">Name</th>
                        <th className="p-4 font-semibold text-slate-300">Ticker</th>
                        <th className="p-4 font-semibold text-slate-300">Qty</th>
                        <th className="p-4 font-semibold text-slate-300">Purchase Price</th>
                        <th className="p-4 font-semibold text-slate-300">Current Price</th>
                        <th className="p-4 font-semibold text-slate-300">Total Cost</th>
                        <th className="p-4 font-semibold text-slate-300">Market Value</th>
                        <th className="p-4 font-semibold text-slate-300">P&L</th>
                        <th className="p-4 font-semibold text-slate-300">Date Purchased</th>
                    </tr>
                </thead>
                <tbody>
                    {holdings.map((h, idx) => {
                        const isExpanded = focusedTicker === h.ticker;
                        const color = generateTickerColor(idx);
                        const pnlPositive = h.pnl >= 0;
                        const totalCost = h.quantity * h.purchase_price;
                        const marketValue = h.quantity * h.current_price;

                        return (
                            <React.Fragment key={h.ticker}>
                                <tr
                                    onClick={() => onTickerFocus(isExpanded ? null : h.ticker)}
                                    className={`border-b border-[#392e4e]/50 cursor-pointer transition-colors ${isExpanded ? 'bg-indigo-500/10' : 'hover:bg-white/5'}`}
                                >
                                    <td className="p-4 text-slate-500">
                                        {isExpanded
                                            ? <ChevronUp className="h-4 w-4" />
                                            : <ChevronDown className="h-4 w-4" />
                                        }
                                    </td>
                                    <td className="p-4 font-medium">{h.name}</td>
                                    <td className="p-4">
                                        <span
                                            className="px-2 py-1 rounded text-xs font-mono font-bold"
                                            style={{ backgroundColor: `${color}20`, color }}
                                        >
                                            {h.ticker}
                                        </span>
                                    </td>
                                    <td className="p-4 text-slate-300 font-mono">{h.quantity}</td>
                                    <td className="p-4 font-mono text-slate-400">{formatCurrency(h.purchase_price)}</td>
                                    <td className="p-4 font-mono">{formatCurrency(h.current_price)}</td>
                                    <td className="p-4 font-mono text-slate-400">{formatCurrency(totalCost)}</td>
                                    <td className="p-4 font-mono">{formatCurrency(marketValue)}</td>
                                    <td className="p-4 font-mono">
                                        <span className={`inline-flex items-center gap-1 ${pnlPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                                            {pnlPositive
                                                ? <TrendingUp className="h-3.5 w-3.5" />
                                                : <TrendingDown className="h-3.5 w-3.5" />
                                            }
                                            {formatCurrency(Math.abs(h.pnl))}
                                            <span className="text-xs text-slate-500 ml-1">({pnlPositive ? '+' : ''}{h.pnl_pct}%)</span>
                                        </span>
                                    </td>
                                    <td className="p-4 text-slate-500">
                                        {h.date_purchased ? new Date(h.date_purchased.includes('T') ? h.date_purchased : `${h.date_purchased}T00:00:00`).toLocaleDateString() : 'N/A'}
                                    </td>
                                </tr>
                                <AnimatePresence>
                                    {isExpanded && (
                                        <tr>
                                            <td colSpan="10" className="p-0">
                                                <motion.div
                                                    initial={{ height: 0, opacity: 0 }}
                                                    animate={{ height: 'auto', opacity: 1 }}
                                                    exit={{ height: 0, opacity: 0 }}
                                                    transition={{ duration: 0.3, ease: 'easeInOut' }}
                                                    className="overflow-hidden"
                                                >
                                                    <div className="px-6 py-4 bg-[#0a0a18] border-b border-[#392e4e]/30">
                                                        <p className="text-xs text-slate-500 uppercase tracking-wider mb-2">
                                                            {h.ticker} — Performance
                                                        </p>
                                                        <StockPerformanceGraph history={h.history} color={color} timeFrame={timeFrame} isEquity={true} />
                                                    </div>
                                                </motion.div>
                                            </td>
                                        </tr>
                                    )}
                                </AnimatePresence>
                            </React.Fragment>
                        );
                    })}
                    {holdings.length === 0 && (
                        <tr>
                            <td colSpan="10" className="p-8 text-center text-slate-500">
                                No equity holdings found.
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
};
