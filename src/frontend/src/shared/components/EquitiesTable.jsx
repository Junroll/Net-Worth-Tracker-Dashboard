import React from 'react';
import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip, CartesianGrid } from 'recharts';
import { ChevronDown, ChevronUp, ChevronRight, TrendingUp, TrendingDown, Folder, ArrowRightLeft } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { generateTickerColor, formatLocalDate } from '../lib/utils';
import { TradeModal } from './ui/TradeModal';
import { TransactionHistoryTable } from './ui/TransactionHistoryTable';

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

export const EquitiesTable = ({ holdings = [], accounts = [], focusedTicker, onTickerFocus, timeFrame = '1M', onRefresh, refreshTrigger }) => {
    const [expandedAccounts, setExpandedAccounts] = React.useState({});
    const [tradeModalItem, setTradeModalItem] = React.useState(null);

    const { groupedItems, ungroupedItems, closedItems } = React.useMemo(() => {
        const grouped = {};
        const ungrouped = [];
        const closed = [];

        holdings.forEach(item => {
            // Check if position is closed
            if (item.quantity <= 0) {
                closed.push(item);
                return;
            }

            const accId = item.account_id;
            const acc = accounts?.find(a => a.id === accId);
            if (accId && acc) {
                if (!grouped[accId]) {
                    grouped[accId] = { account: acc, items: [], totalValue: 0, totalPnl: 0, totalCost: 0 };
                }
                grouped[accId].items.push(item);
                grouped[accId].totalValue += item.value;
                grouped[accId].totalCost += item.cost_basis;
                grouped[accId].totalPnl += item.pnl;
            } else {
                ungrouped.push(item);
            }
        });
        
        return { groupedItems: grouped, ungroupedItems: ungrouped, closedItems: closed };
    }, [holdings, accounts]);

    const renderRow = (h, idx, isGrouped = false) => {
        const isExpanded = focusedTicker === h.id;
        const color = generateTickerColor(h.id || idx);
        const pnlPositive = h.pnl >= 0;
        const totalCost = h.cost_basis;
        const marketValue = h.value;

        return (
            <React.Fragment key={h.id}>
                <tr
                    onClick={() => onTickerFocus(isExpanded ? null : h.id)}
                    className={`border-b border-[#392e4e]/50 cursor-pointer transition-colors ${isExpanded ? 'bg-indigo-500/10' : 'hover:bg-white/5'}`}
                >
                    <td className={`p-4 text-slate-500 ${isGrouped ? 'pl-10' : ''}`}>
                        {isExpanded
                            ? <ChevronUp className="h-4 w-4" />
                            : <ChevronDown className="h-4 w-4" />
                        }
                    </td>
                    <td className="p-4 font-medium flex items-center gap-2">
                        {isGrouped && <div className="w-1.5 h-1.5 rounded-full bg-slate-600 mr-1"></div>}
                        {h.name}
                        {Object.keys(groupedItems).length > 0 && !isGrouped && (
                            <span className="text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded border border-slate-700 ml-2">Ungrouped</span>
                        )}
                        <button 
                            className="ml-auto text-slate-500 hover:text-indigo-400 p-1.5 rounded-md hover:bg-white/5 transition-colors"
                            onClick={(e) => {
                                e.stopPropagation();
                                setTradeModalItem(h);
                            }}
                            title="Trade"
                        >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                        </button>
                    </td>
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
                        <div className="text-xs text-slate-400">Realized {formatCurrency(h.realized_pnl)}</div>
                        {h.needs_review && <div className="text-xs text-amber-300">Review transaction order</div>}
                    </td>
                    <td className="p-4 text-slate-500">
                        {formatLocalDate(h.date_purchased)}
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
                                        <TransactionHistoryTable ledgerItemId={h.id} onSuccess={onRefresh} refreshTrigger={refreshTrigger} />
                                    </div>
                                </motion.div>
                            </td>
                        </tr>
                    )}
                </AnimatePresence>
            </React.Fragment>
        );
    };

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
                        <th className="p-4 font-semibold text-slate-300">Cost Basis</th>
                        <th className="p-4 font-semibold text-slate-300">Market Value</th>
                        <th className="p-4 font-semibold text-slate-300">Unrealized P&amp;L</th>
                        <th className="p-4 font-semibold text-slate-300">Date Purchased</th>
                    </tr>
                </thead>
                <tbody>
                    {Object.values(groupedItems).map(group => {
                        const pnlPositive = group.totalPnl >= 0;
                        const pnlPct = group.totalCost ? ((group.totalPnl / group.totalCost) * 100) : 0;
                        return (
                            <React.Fragment key={`acc-${group.account.id}`}>
                                <tr 
                                    className="border-b border-[#392e4e]/50 cursor-pointer bg-[#0f0a1d] hover:bg-slate-800/50 transition-colors"
                                    onClick={() => setExpandedAccounts(p => ({ ...p, [group.account.id]: !p[group.account.id] }))}
                                >
                                    <td colSpan="6" className="p-4">
                                        <div className="flex items-center gap-3">
                                            <button className="p-1 hover:bg-white/10 rounded transition-colors">
                                                {expandedAccounts[group.account.id] ? <ChevronDown className="w-5 h-5 text-slate-300" /> : <ChevronRight className="w-5 h-5 text-slate-500" />}
                                            </button>
                                            <Folder className="w-5 h-5 text-indigo-400" />
                                            <span className="font-bold text-slate-200">{group.account.name}</span>
                                            <span className="text-xs bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded shadow-sm">{group.items.length} items</span>
                                        </div>
                                    </td>
                                    <td className="p-4 font-mono text-slate-400">{formatCurrency(group.totalCost)}</td>
                                    <td className="p-4 font-mono font-bold text-indigo-300">{formatCurrency(group.totalValue)}</td>
                                    <td className="p-4 font-mono">
                                        <span className={`inline-flex items-center gap-1 ${pnlPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                                            {pnlPositive ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
                                            {formatCurrency(Math.abs(group.totalPnl))}
                                            <span className="text-xs text-slate-500 ml-1">({pnlPositive ? '+' : ''}{pnlPct.toFixed(2)}%)</span>
                                        </span>
                                    </td>
                                    <td className="p-4"></td>
                                </tr>
                                {expandedAccounts[group.account.id] && group.items.map((h, i) => renderRow(h, i, true))}
                            </React.Fragment>
                        );
                    })}

                    {ungroupedItems.map((h, i) => renderRow(h, i, false))}
                    {(ungroupedItems.length === 0 && Object.keys(groupedItems).length === 0) && (
                        <tr>
                            <td colSpan="10" className="p-8 text-center text-slate-500">
                                No active equity holdings found.
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>

            {closedItems.length > 0 && (
                <div className="mt-2 border-t border-[#392e4e]/50">
                    <div className="bg-[#0f0a1d]/50 p-3 px-4 flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-500 uppercase tracking-widest">Closed Positions Archive</span>
                        <div className="h-px flex-1 bg-[#392e4e]/30" />
                        <span className="text-[10px] bg-slate-800 text-slate-500 px-1.5 py-0.5 rounded">{closedItems.length} items</span>
                    </div>
                    <table className="w-full text-left border-collapse opacity-75 hover:opacity-100 transition-opacity">
                        <tbody>
                            {closedItems.map((h, i) => renderRow(h, i, false))}
                        </tbody>
                    </table>
                </div>
            )}
            
            <TradeModal 
                isOpen={!!tradeModalItem} 
                onClose={() => setTradeModalItem(null)} 
                onSuccess={onRefresh}
                initialData={tradeModalItem} 
            />
        </div>
    );
};
