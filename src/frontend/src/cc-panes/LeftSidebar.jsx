import { useState, useEffect, useMemo } from 'react';
import { motion } from 'framer-motion';
import { Target, PiggyBank, TrendingUp, Presentation } from 'lucide-react';
import { WealthDistributionChart } from '../shared/components/WealthDistributionChart';
import { EquityGraph } from '../shared/components/EquityGraph';
import { DetailedEquityGraph } from '../shared/components/DetailedEquityGraph';
import { getTotalEquityHistory, getTotalCryptoHistory, getTotalCashHistory, getGoals } from '../shared/lib/api';
import { useScheduledPolling } from '../shared/lib/hooks';
import { LineChart, Line, ResponsiveContainer, YAxis, ComposedChart, Area, Tooltip } from 'recharts';
import { calculateWealthTrajectory, monthToLabel } from '../shared/lib/calculator';

const CompactGoalCard = ({ goal }) => (
  <div className="w-full bg-[#060010] border border-[#392e4e] hover:border-indigo-500/50 rounded-xl p-3 flex flex-col gap-1.5 transition-colors">
    <div className="flex justify-between items-start">
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-bold text-white truncate">{goal.title}</h3>
        <p className="text-[10px] text-slate-400">Target: ${goal.target_amount.toLocaleString()}</p>
      </div>
      <div className="bg-indigo-500/20 text-indigo-300 px-1.5 py-0.5 rounded-full text-[9px] font-semibold whitespace-nowrap ml-2">
        {goal.term_length === 'SHORT_TERM' ? 'Short' : 'Long'}
      </div>
    </div>
    <div className="flex justify-between text-[10px]">
      <span className="text-slate-300">Progress</span>
      <span className="font-semibold text-white">{goal.progress_percentage}%</span>
    </div>
    <div className="w-full bg-slate-700/50 rounded-full h-1.5 overflow-hidden">
      <motion.div
        className="bg-indigo-500 h-1.5 rounded-full"
        initial={{ width: 0 }}
        animate={{ width: `${goal.progress_percentage}%` }}
        transition={{ duration: 1, ease: "easeOut" }}
      />
    </div>
  </div>
);

export default function LeftSidebar({ data, distribution, loading, onSelectAsset }) {
  const [timeFrame, setTimeFrame] = useState('1Y');
  const [projectionYears, setProjectionYears] = useState(10);
  const [monthlyContribution, setMonthlyContribution] = useState(0);
  const [extraDebtPayment, setExtraDebtPayment] = useState(0);
  const [isProjectionExpanded, setIsProjectionExpanded] = useState(false);
  const [historyData, setHistoryData] = useState([]);
  const [cryptoHistory, setCryptoHistory] = useState([]);
  const [equitiesHistory, setEquitiesHistory] = useState([]);
  const [goals, setGoals] = useState([]);
  const timeFrames = ['1M', '6M', '1Y', '5Y', '15Y'];
  // Shared holdings timeframe (Equities + Crypto) — compact dashboard-style
  const holdingsTimeFrames = ['1D', '1W', '1M', '6M', 'YTD', '1Y'];
  const [holdingsTimeFrame, setHoldingsTimeFrame] = useState('1M');

  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value || 0);

  // Fetch performance history (Performance card) — combined total assets (equities + crypto + cash) and liabilities
  useEffect(() => {
    let cancelled = false;
    if (!data || !data.items) return;

    Promise.all([
      getTotalEquityHistory(timeFrame),
      getTotalCryptoHistory(timeFrame),
      getTotalCashHistory(timeFrame)
    ]).then(([resEq, resCr, resCash]) => {
      if (!cancelled && resEq.history && resCr.history && resCash?.history) {
        const now = new Date();
        const nowTime = now.getTime();

        const events = [];
        data.items.filter(i => !['EQUITY', 'CRYPTO', 'CASH_CHECKING', 'CASH_SAVINGS'].includes(i.category)).forEach(item => {
          const purchasedTime = item.attributes?.date_purchased ? new Date(item.attributes.date_purchased).getTime() : 0;

          let rate = 0;
          if (item.is_liability) {
            const mp = parseFloat(item.attributes?.monthly_payment) || 0;
            if (mp > 0) rate = mp / (1000 * 60 * 60 * 24 * 30.44);
          }
          events.push({
            time: purchasedTime,
            isLiab: item.is_liability,
            value: item.current_value,
            rate
          });
        });

        events.sort((a, b) => a.time - b.time);

        const allDates = Array.from(new Set([
          ...(resEq.history || []).map(h => h.date),
          ...(resCr.history || []).map(h => h.date),
          ...(resCash.history || []).map(h => h.date)
        ])).sort();

        let eqIdx = 0;
        let crIdx = 0;
        let caIdx = 0;
        const eqHist = resEq.history || [];
        const crHist = resCr.history || [];
        const caHist = resCash.history || [];
        let lastEq = 0;
        let lastCr = 0;
        let lastCa = 0;

        const mergedHistory = allDates.map(dateStr => {
          while (eqIdx < eqHist.length && eqHist[eqIdx].date <= dateStr) {
            lastEq = eqHist[eqIdx].close;
            eqIdx++;
          }
          while (crIdx < crHist.length && crHist[crIdx].date <= dateStr) {
            lastCr = crHist[crIdx].close;
            crIdx++;
          }
          while (caIdx < caHist.length && caHist[caIdx].date <= dateStr) {
            lastCa = caHist[caIdx].close;
            caIdx++;
          }
          return {
            date: dateStr,
            close: lastEq + lastCr + lastCa
          };
        });

        let eIdx = 0;
        let activeAssets = 0;
        let activeLiabBase = 0;
        let activeRate = 0;

        const combined = mergedHistory.map(point => {
          const pTime = new Date(point.date).getTime();

          while (eIdx < events.length && events[eIdx].time <= pTime) {
            const ev = events[eIdx];
            if (ev.isLiab) {
              activeLiabBase += ev.value;
              activeRate += ev.rate;
            } else {
              activeAssets += ev.value;
            }
            eIdx++;
          }

          return {
            date: point.date,
            assets: point.close + activeAssets,
            liabilities: activeLiabBase > 0 ? activeLiabBase + ((nowTime - pTime) * activeRate) : 0
          };
        });

        setHistoryData(combined);
      }
    }).catch(console.error);

    return () => { cancelled = true; };
  }, [timeFrame, data?.items]);

  // Fetch holdings histories (Equities & Crypto standalone cards)
  useEffect(() => {
    let cancelled = false;
    getTotalEquityHistory(holdingsTimeFrame).then(res => {
      if (!cancelled && res.history) setEquitiesHistory(res.history);
    }).catch(console.error);

    getTotalCryptoHistory(holdingsTimeFrame).then(res => {
      if (!cancelled && res.history) setCryptoHistory(res.history);
    }).catch(console.error);

    return () => { cancelled = true; };
  }, [holdingsTimeFrame]);

  // Scheduled polling: performance (refresh combined history)
  useScheduledPolling(() => {
    if (!data || !data.items) return;
    return Promise.all([
      getTotalEquityHistory(timeFrame),
      getTotalCryptoHistory(timeFrame),
      getTotalCashHistory(timeFrame)
    ]).then(([resEq, resCr, resCash]) => {
      if (resEq.history && resCr.history && resCash?.history) {
        const now = new Date();
        const nowTime = now.getTime();

        const events = [];
        data.items.filter(i => !['EQUITY', 'CRYPTO', 'CASH_CHECKING', 'CASH_SAVINGS'].includes(i.category)).forEach(item => {
          const purchasedTime = item.attributes?.date_purchased ? new Date(item.attributes.date_purchased).getTime() : 0;
          let rate = 0;
          if (item.is_liability) {
            const mp = parseFloat(item.attributes?.monthly_payment) || 0;
            if (mp > 0) rate = mp / (1000 * 60 * 60 * 24 * 30.44);
          }
          events.push({ time: purchasedTime, isLiab: item.is_liability, value: item.current_value, rate });
        });

        events.sort((a, b) => a.time - b.time);

        const allDates = Array.from(new Set([
          ...(resEq.history || []).map(h => h.date),
          ...(resCr.history || []).map(h => h.date),
          ...(resCash.history || []).map(h => h.date)
        ])).sort();

        let eqIdx = 0;
        let crIdx = 0;
        let caIdx = 0;
        const eqHist = resEq.history || [];
        const crHist = resCr.history || [];
        const caHist = resCash.history || [];
        let lastEq = 0;
        let lastCr = 0;
        let lastCa = 0;

        const mergedHistory = allDates.map(dateStr => {
          while (eqIdx < eqHist.length && eqHist[eqIdx].date <= dateStr) {
            lastEq = eqHist[eqIdx].close;
            eqIdx++;
          }
          while (crIdx < crHist.length && crHist[crIdx].date <= dateStr) {
            lastCr = crHist[crIdx].close;
            crIdx++;
          }
          while (caIdx < caHist.length && caHist[caIdx].date <= dateStr) {
            lastCa = caHist[caIdx].close;
            caIdx++;
          }
          return { date: dateStr, close: lastEq + lastCr + lastCa };
        });

        let eIdx = 0;
        let activeAssets = 0;
        let activeLiabBase = 0;
        let activeRate = 0;

        const combined = mergedHistory.map(point => {
          const pTime = new Date(point.date).getTime();
          while (eIdx < events.length && events[eIdx].time <= pTime) {
            const ev = events[eIdx];
            if (ev.isLiab) {
              activeLiabBase += ev.value;
              activeRate += ev.rate;
            } else {
              activeAssets += ev.value;
            }
            eIdx++;
          }
          return { date: point.date, assets: point.close + activeAssets, liabilities: activeLiabBase > 0 ? activeLiabBase + ((nowTime - pTime) * activeRate) : 0 };
        });

        setHistoryData(combined);
      }
    }).catch(console.error);
  }, 5 * 60 * 1000, [timeFrame, data?.items]);

  // Scheduled polling: holdings
  useScheduledPolling(() => {
    getTotalEquityHistory(holdingsTimeFrame).then(res => {
      if (res.history) setEquitiesHistory(res.history);
    }).catch(console.error);

    getTotalCryptoHistory(holdingsTimeFrame).then(res => {
      if (res.history) setCryptoHistory(res.history);
    }).catch(console.error);
  }, 5 * 60 * 1000, [holdingsTimeFrame]);

  // Fetch goals
  useEffect(() => {
    let cancelled = false;
    getGoals().then(res => {
      if (!cancelled && res) setGoals(res);
    }).catch(console.error);
    return () => { cancelled = true; };
  }, []);

  useScheduledPolling(() => {
    getGoals().then(res => {
      if (res) setGoals(res);
    }).catch(console.error);
  }, 5 * 60 * 1000, []);

  const cashAssets = data.items.filter(a => a.category === 'CASH_SAVINGS' || a.category === 'CASH_CHECKING').reduce((acc, curr) => acc + curr.current_value, 0);
  const realEstateAssets = data.items.filter(a => a.category === 'REAL_ESTATE').reduce((acc, curr) => acc + curr.current_value, 0);
  const totalEquities = data.items.filter(a => a.category === 'EQUITY').reduce((acc, curr) => acc + curr.current_value, 0);
  const totalCrypto = data.items.filter(a => a.category === 'CRYPTO').reduce((acc, curr) => acc + curr.current_value, 0);
  const liabilities = data.items.filter(a => a.is_liability === 1 || ['MORTGAGE', 'CREDIT_CARD', 'AUTO_LOAN', 'STUDENT_LOAN', 'CUSTOM_LIABILITY'].includes(a.category)).reduce((acc, curr) => acc + curr.current_value, 0);
const projectionData = useMemo(() => {
    if (!data?.items) return [];
    const assetsList = data.items.filter(i => !i.is_liability && !['MORTGAGE', 'CREDIT_CARD', 'AUTO_LOAN', 'STUDENT_LOAN', 'CUSTOM_LIABILITY'].includes(i.category));
    const liabsList = data.items.filter(i => i.is_liability === 1 || ['MORTGAGE', 'CREDIT_CARD', 'AUTO_LOAN', 'STUDENT_LOAN', 'CUSTOM_LIABILITY'].includes(i.category));
    const result = calculateWealthTrajectory(assetsList, liabsList, {
      expectedMarketReturn: 7,
      monthlyContribution: monthlyContribution,
      extraDebtPayment: extraDebtPayment,
      strategy: 'AVALANCHE',
      projectionYears: projectionYears,
    });
    return result.snapshots.map(s => ({
      ...s,
      label: monthToLabel(s.month)
    }));
  }, [data, monthlyContribution, extraDebtPayment, projectionYears]);

  
  const activeGoals = goals.filter(g => g.progress_percentage < 100).slice(0, 2);

  return (
    <div className="flex flex-col gap-4 p-4 h-full overflow-y-auto custom-scrollbar">
      {/* Net Worth Hero */}
      <div className="text-center py-3">
        <p className="text-xs text-slate-400 uppercase tracking-wider mb-1">Net Worth</p>
        <p className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 to-purple-400">
          {loading ? '...' : formatCurrency(data.total_net_worth)}
        </p>
      </div>

      {/* Net Worth Performance */}
      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl p-3 flex flex-col">
        <div className="flex justify-between items-center mb-2">
          <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Performance</h3>
          <div className="flex gap-0.5 bg-slate-900/50 p-0.5 rounded-md border border-[#392e4e]/50">
            {timeFrames.map(tf => (
              <button
                key={tf}
                onClick={() => setTimeFrame(tf)}
                className={`px-1.5 py-0.5 rounded text-[9px] font-medium transition-all ${timeFrame === tf ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>
        <div className="h-[160px]">
          <EquityGraph historyData={historyData || []} data={data} timeFrame={timeFrame} showLiabilities={true} onlyEquities={false} clickable={false} isEquity={true} />
        </div>
      </div>

      {/* Equities & Crypto Standalone Dashboards (shared holdings selector) */}
      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl p-3 flex flex-col gap-3">
        {/* Shared time selector for Equities + Crypto */}
        <div className="flex justify-end mb-1">
          <div className="flex gap-1 bg-slate-900/50 p-0.5 rounded-md border border-[#392e4e]/50">
            {holdingsTimeFrames.map(tf => (
              <button
                key={tf}
                onClick={(e) => { e.stopPropagation(); setHoldingsTimeFrame(tf); }}
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-all ${holdingsTimeFrame === tf ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'}`}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>

        {/* Equities Card */}
        {equitiesHistory?.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5 mb-1">
              <TrendingUp className="w-3 h-3 text-emerald-400" />
              Equities
            </span>
            <div className="h-[140px] bg-slate-900/40 rounded-lg p-2">
              <EquityGraph
                historyData={equitiesHistory || []}
                data={data}
                timeFrame={holdingsTimeFrame}
                showLiabilities={false}
                onlyEquities={true}
                clickable={false}
                isEquity={true}
              />
            </div>
          </div>
        )}

        {/* Crypto Card */}
        {cryptoHistory?.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5 mb-1 bg-slate-900/20">
              <TrendingUp className="w-3 h-3 text-purple-400" />
              Cryptocurrencies
            </span>
            <div className="h-[140px] bg-slate-900/40 rounded-lg p-2">
              <EquityGraph
                historyData={cryptoHistory || []}
                data={data}
                timeFrame={holdingsTimeFrame}
                showLiabilities={false}
                onlyEquities={false}
                clickable={false}
                isEquity={false}
              />
            </div>
          </div>
        )}
      </div>

      {/* At a Glance */}
      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl p-3">
        <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-3">At a Glance</h3>
        <div className="grid grid-cols-2 gap-3 text-xs">
          <button onClick={() => {
            const cashItem = data.items.find(a => a.category === 'CASH_SAVINGS' || a.category === 'CASH_CHECKING');
            if (cashItem) onSelectAsset?.(cashItem);
          }} className="flex flex-col text-left hover:bg-white/5 rounded-lg p-1.5 transition-colors">
            <span className="text-slate-400 mb-0.5">Liquid Cash</span>
            <span className="text-emerald-400 font-semibold text-sm">{formatCurrency(cashAssets)}</span>
          </button>
          <div className="flex flex-col">
            <span className="text-slate-400 mb-0.5">Investments</span>
            <span className="text-indigo-400 font-semibold text-sm">{formatCurrency(totalEquities + totalCrypto)}</span>
          </div>
          <button onClick={() => {
            const reItem = data.items.find(a => a.category === 'REAL_ESTATE');
            if (reItem) onSelectAsset?.(reItem);
          }} className="flex flex-col text-left hover:bg-white/5 rounded-lg p-1.5 transition-colors">
            <span className="text-slate-400 mb-0.5">Real Estate</span>
            <span className="text-amber-400 font-semibold text-sm">{formatCurrency(realEstateAssets)}</span>
          </button>
          <div className="flex flex-col">
            <span className="text-slate-400 mb-0.5">Liabilities</span>
            <span className="text-rose-400 font-semibold text-sm">{formatCurrency(liabilities)}</span>
          </div>
        </div>
      </div>

      {/* Wealth Distribution */}
      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl p-3">
        <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Distribution</h3>
        <div className="h-[180px]">
          <WealthDistributionChart data={distribution} />
        </div>
      </div>

      {/* Active Goals */}
      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl p-3">
        <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2 flex items-center gap-1.5">
          <Target className="w-3 h-3 text-indigo-400" />
          Active Goals
        </h3>
        {activeGoals.length > 0 ? (
          <div className="flex flex-col gap-2">
            {activeGoals.map(goal => (
              <CompactGoalCard key={goal.id} goal={goal} />
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-4 text-slate-500 text-xs">
            <Target className="w-5 h-5 mb-1.5 opacity-50" />
            <span>No active goals</span>
          </div>
        )}
      </div>

      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl p-3 flex flex-col gap-3">

        {/* Wealth Trajectory mini projection */}
        <div className="flex flex-col gap-1 mt-2">
          <div
            className="flex justify-between items-center cursor-pointer group"
            onClick={() => setIsProjectionExpanded(!isProjectionExpanded)}
          >
            <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5 group-hover:text-indigo-400 transition-colors">
              <TrendingUp className="w-3.5 h-3.5" />
              Mini Projection
            </span>
            <span className="text-[10px] bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded hover:bg-slate-700 transition-colors">
              {isProjectionExpanded ? 'Hide' : 'Controls'}
            </span>
          </div>

          {isProjectionExpanded && (
            <div className="flex flex-col gap-3 bg-slate-900/40 border border-slate-800/60 rounded-xl p-2.5 my-1">
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] text-slate-400 font-medium">Time Horizon</span>
                <div className="flex gap-1 border border-slate-700/50 rounded-lg p-0.5 bg-slate-900">
                  {[5, 10, 15, 30].map(yr => (
                    <button
                      key={yr}
                      onClick={() => setProjectionYears(yr)}
                      className={`flex-1 text-[10px] py-1 rounded-md font-medium transition-colors ${projectionYears === yr ? 'bg-indigo-500/20 text-indigo-300' : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'}`}
                    >
                      {yr}Y
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between items-center text-[10px]">
                  <span className="text-slate-400 font-medium whitespace-nowrap">Monthly Inv.</span>
                  <span className="text-indigo-300 font-semibold">${monthlyContribution.toLocaleString()}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="5000"
                  step="50"
                  value={monthlyContribution}
                  onChange={(e) => setMonthlyContribution(Number(e.target.value))}
                  className="w-full accent-indigo-500 h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between items-center text-[10px]">
                  <span className="text-slate-400 font-medium whitespace-nowrap">Extra Debt Pmt.</span>
                  <span className="text-rose-300 font-semibold">${extraDebtPayment.toLocaleString()}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="2000"
                  step="25"
                  value={extraDebtPayment}
                  onChange={(e) => setExtraDebtPayment(Number(e.target.value))}
                  className="w-full accent-rose-500 h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer"
                />
              </div>
            </div>
          )}

          <div className="h-28 bg-slate-900/40 rounded-lg p-1.5 mt-1">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={projectionData}>
                <Tooltip
                  contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', fontSize: '11px', borderRadius: '8px', padding: '8px' }}
                  itemStyle={{ fontSize: '11px', padding: '2px 0' }}
                  labelStyle={{ color: '#94a3b8', marginBottom: '4px', fontSize: '10px' }}
                  formatter={(value) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value)}
                  labelFormatter={(lbl, entries) => entries.length > 0 ? entries[0].payload.label : lbl}
                />
                <Area type="monotone" dataKey="assets" name="Assets" fill="#3b82f6" fillOpacity={0.1} stroke="none" isAnimationActive={true} tooltipType="none" />
                <Line type="monotone" dataKey="assets" name="Assets" stroke="#3b82f6" strokeWidth={1.5} dot={false} isAnimationActive={true} />
                <Line type="monotone" dataKey="liabilities" name="Liabilities" stroke="#ef4444" strokeWidth={1.5} strokeDasharray="3 3" dot={false} isAnimationActive={true} />
                <Line type="monotone" dataKey="netWorth" name="Net Worth" stroke="#10b981" strokeWidth={2} dot={false} isAnimationActive={true} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
