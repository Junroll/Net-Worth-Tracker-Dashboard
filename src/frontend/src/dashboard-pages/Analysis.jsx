import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { motion } from 'framer-motion';
import { TrendingUp, TrendingDown, AlertTriangle, Info, Calendar, DollarSign, Percent, Shield, Flame, Zap, ChevronDown } from 'lucide-react';
import { useMarketData, getGoals } from '../shared/lib/api';
import { calculateDebtPaydown, calculateWealthTrajectory, monthToLabel } from '../shared/lib/calculator';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  ComposedChart, Line, ReferenceLine, Legend,
} from 'recharts';

// === Reusable Sub-Components ===

const StrategyToggle = ({ strategy, onChange }) => (
  <div className="flex bg-[#0a0515] rounded-xl p-1 border border-[#392e4e]">
    {['AVALANCHE', 'SNOWBALL'].map(s => (
      <button
        key={s}
        onClick={() => onChange(s)}
        className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${strategy === s
          ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-500/30'
          : 'text-slate-400 hover:text-slate-200'
          }`}
      >
        {s === 'AVALANCHE' ? <Flame className="w-4 h-4" /> : <Zap className="w-4 h-4" />}
        {s === 'AVALANCHE' ? 'Avalanche' : 'Snowball'}
      </button>
    ))}
  </div>
);

const SliderControl = ({ label, value, onChange, min, max, step, formatValue, icon: Icon, unit }) => (
  <div className="flex flex-col gap-2">
    <div className="flex justify-between items-center">
      <div className="flex items-center gap-2 text-sm text-slate-300">
        {Icon && <Icon className="w-4 h-4 text-indigo-400" />}
        <span>{label}</span>
      </div>
      <span className="text-sm font-mono font-bold text-white bg-indigo-500/20 px-3 py-1 rounded-lg border border-indigo-500/30">
        {formatValue ? formatValue(value) : value}{unit || ''}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={e => onChange(Number(e.target.value))}
      className="w-full h-2 bg-[#1a1530] rounded-full appearance-none cursor-pointer
                 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5
                 [&::-webkit-slider-thumb]:bg-indigo-500 [&::-webkit-slider-thumb]:rounded-full
                 [&::-webkit-slider-thumb]:shadow-lg [&::-webkit-slider-thumb]:shadow-indigo-500/50
                 [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:transition-shadow
                 [&::-webkit-slider-thumb]:hover:shadow-indigo-400/80 [&::-webkit-slider-thumb]:hover:shadow-xl"
    />
    <div className="flex justify-between text-[10px] text-slate-600 font-mono">
      <span>{formatValue ? formatValue(min) : min}{unit || ''}</span>
      <span>{formatValue ? formatValue(max) : max}{unit || ''}</span>
    </div>
  </div>
);

const MetricCard = ({ label, value, subValue, icon: Icon, color = 'indigo', highlight = false }) => (
  <div className={`bg-[#060010] border rounded-2xl p-5 flex flex-col gap-2 transition-all ${highlight
    ? 'border-amber-500/50 bg-amber-500/5'
    : 'border-[#392e4e] hover:border-indigo-500/30'
    }`}>
    <div className="flex items-center gap-2 text-xs text-slate-400 uppercase tracking-wider">
      {Icon && <Icon className={`w-4 h-4 text-${color}-400`} />}
      <span>{label}</span>
    </div>
    <p className={`text-2xl font-bold text-${color}-400 font-mono`}>{value}</p>
    {subValue && <p className="text-xs text-slate-500">{subValue}</p>}
  </div>
);

const MissingRateBanner = ({ items }) => {
  if (!items || items.length === 0) return null;
  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex items-start gap-3"
    >
      <AlertTriangle className="w-5 h-5 text-amber-400 mt-0.5 flex-shrink-0" />
      <div>
        <p className="text-sm font-medium text-amber-300">Missing interest rate data</p>
        <p className="text-xs text-amber-400/70 mt-1">
          The following items have no interest/APY rate set, so they're projected at 0% growth.
          Update them on the Holdings page for more accurate forecasts:
        </p>
        <div className="flex flex-wrap gap-1.5 mt-2">
          {items.map((name, i) => (
            <span key={i} className="text-[11px] bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full border border-amber-500/20">
              {name}
            </span>
          ))}
        </div>
      </div>
    </motion.div>
  );
};

const UnderpaymentWarning = ({ items }) => {
  if (!items || items.length === 0) return null;
  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 flex items-start gap-3 mt-4"
    >
      <AlertTriangle className="w-5 h-5 text-rose-400 mt-0.5 flex-shrink-0" />
      <div>
        <p className="text-sm font-medium text-rose-300">Negative Amortization Warning</p>
        <p className="text-xs text-rose-400/70 mt-1">
          The following debts have minimum payments lower than their monthly interest accrual, causing balances to grow even while making payments. 
          To stop your debt from expanding, ensure your "Total Monthly Debt Budget" covers at least the interest charges.
        </p>
        <div className="flex flex-wrap gap-1.5 mt-2">
          {items.map((item, i) => (
            <span key={i} className="text-[11px] bg-rose-500/20 text-rose-300 px-2 py-0.5 rounded-full border border-rose-500/20">
              {item.name}: ${item.minPayment}/mo vs ${item.monthlyInterest}/mo interest
            </span>
          ))}
        </div>
      </div>
    </motion.div>
  );
};

const HORIZON_PRESETS = [
  { label: '5Y', value: 5 },
  { label: '10Y', value: 10 },
  { label: '15Y', value: 15 },
  { label: '30Y', value: 30 },
];

const HorizonSelector = ({ value, onChange, customMode, setCustomMode }) => (
  <div className="flex items-center gap-2">
    <div className="flex bg-[#0a0515] rounded-xl p-1 border border-[#392e4e]">
      {HORIZON_PRESETS.map(p => (
        <button
          key={p.value}
          onClick={() => { onChange(p.value); setCustomMode(false); }}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${!customMode && value === p.value
            ? 'bg-indigo-600 text-white shadow-sm'
            : 'text-slate-400 hover:text-slate-200'
            }`}
        >
          {p.label}
        </button>
      ))}
      <button
        onClick={() => setCustomMode(true)}
        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${customMode
          ? 'bg-indigo-600 text-white shadow-sm'
          : 'text-slate-400 hover:text-slate-200'
          }`}
      >
        Custom
      </button>
    </div>
    {customMode && (
      <input
        type="number"
        min={1}
        max={50}
        value={value}
        onChange={e => onChange(Math.min(50, Math.max(1, parseInt(e.target.value) || 1)))}
        className="w-16 bg-[#0a0515] border border-[#392e4e] text-white text-sm font-mono text-center rounded-lg px-2 py-1.5 focus:outline-none focus:border-indigo-500"
      />
    )}
  </div>
);

// Custom chart tooltip
const ChartTooltip = ({ active, payload, label, prefix = '$' }) => {
  if (!active || !payload || payload.length === 0) return null;
  const sorted = [...payload].sort((a, b) => (b.value || 0) - (a.value || 0));
  return (
    <div className="bg-[#0a0515]/95 border border-[#392e4e] rounded-xl px-4 py-3 shadow-2xl backdrop-blur-sm">
      <p className="text-xs text-slate-400 mb-2 font-medium">{label}</p>
      {sorted.map((entry, i) => (
        <div key={i} className="flex items-center gap-2 text-sm">
          <div className="w-2 h-2 rounded-full" style={{ background: entry.color }} />
          <span className="text-slate-300">{entry.name}:</span>
          <span className="font-mono font-bold text-white">
            {prefix}{Number(entry.value).toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </span>
        </div>
      ))}
    </div>
  );
};


// === Main Page ===

export default function Analysis() {
  const { data, loading } = useMarketData();
  const [goals, setGoals] = useState([]);

  // Controls state
  const [strategy, setStrategy] = useState('AVALANCHE');
  const [expectedReturn, setExpectedReturn] = useState(7);
  const [monthlyContribution, setMonthlyContribution] = useState(0);
  const [projectionYears, setProjectionYears] = useState(10);
  const [customHorizon, setCustomHorizon] = useState(false);
  const [adjustInflation, setAdjustInflation] = useState(false);
  const [budgetOverride, setBudgetOverride] = useState(null); // null = auto (sum of minimums)

  // Tabs
  const [activeTab, setActiveTab] = useState('trajectory'); // 'trajectory' | 'paydown'

  useEffect(() => {
    getGoals().then(res => { if (res) setGoals(res); }).catch(console.error);
  }, []);

  // Split ledger items
  const { assets, liabilities } = useMemo(() => {
    if (!data?.items) return { assets: [], liabilities: [] };
    return {
      assets: data.items.filter(i => !i.is_liability),
      liabilities: data.items.filter(i => i.is_liability),
    };
  }, [data?.items]);

  // Compute sum of miminum payments and derive extra
  const sumMinimums = useMemo(() =>
    liabilities
      .filter(item => (item.value || item.current_value || 0) > 0)
      .reduce((s, item) => s + (parseFloat(item.attributes?.monthly_payment) || 0), 0),
    [liabilities]
  );
  const totalDebtBudget = budgetOverride !== null ? budgetOverride : sumMinimums;
  const extraPayment = Math.max(0, totalDebtBudget - sumMinimums);

  // Debt paydown calculation
  const debtResult = useMemo(() =>
    calculateDebtPaydown(liabilities, strategy, extraPayment),
    [liabilities, strategy, extraPayment]
  );

  // Wealth trajectory calculation
  const trajectoryResult = useMemo(() =>
    calculateWealthTrajectory(assets, liabilities, {
      expectedMarketReturn: expectedReturn,
      monthlyContribution,
      extraDebtPayment: extraPayment,
      strategy,
      projectionYears,
      adjustForInflation: adjustInflation,
    }),
    [assets, liabilities, expectedReturn, monthlyContribution, extraPayment, strategy, projectionYears, adjustInflation]
  );

  // Chart data formatting
  const debtChartData = useMemo(() => {
    if (!debtResult.snapshots || debtResult.snapshots.length === 0) return [];
    // Sample every Nth point to keep chart performant
    const snap = debtResult.snapshots;
    const step = Math.max(1, Math.floor(snap.length / 120));
    const sampled = snap.filter((_, i) => i % step === 0 || i === snap.length - 1);

    return sampled.map(s => {
      const point = { month: monthToLabel(s.month) };
      point['Total Debt'] = s.totalBalance;
      for (const d of s.debts) {
        point[d.name] = d.balance;
      }
      return point;
    });
  }, [debtResult]);

  const trajectoryChartData = useMemo(() => {
    if (!trajectoryResult.snapshots || trajectoryResult.snapshots.length === 0) return [];
    const snap = trajectoryResult.snapshots;
    const step = Math.max(1, Math.floor(snap.length / 120));
    const sampled = snap.filter((_, i) => i % step === 0 || i === snap.length - 1);

    return sampled.map(s => ({
      month: monthToLabel(s.month),
      'Total Assets': s.assets,
      'Liabilities': s.liabilities,
      'Net Worth': s.netWorth,
    }));
  }, [trajectoryResult]);

  // Unique debt names for stacked area
  const debtNames = useMemo(() => {
    if (!debtResult.snapshots || debtResult.snapshots.length === 0) return [];
    return debtResult.snapshots[0].debts.map(d => d.name);
  }, [debtResult]);

  const DEBT_COLORS = ['#f43f5e', '#f97316', '#eab308', '#a855f7', '#ec4899', '#06b6d4'];

  const formatCurrency = (v) => '$' + Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 });

  // Only label the tick on the anniversary month (same month as today), showing just 'YY.
  const currentMonthAbbr = new Date().toLocaleDateString('en-US', { month: 'short' });
  const yearOnlyTick = (label) => {
    if (typeof label !== 'string') return '';
    const [mon, yr] = label.split(' ');
    return mon === currentMonthAbbr ? yr : '';
  };

  const summary = debtResult.summary;
  const interestSaved = summary.totalInterestBaseline - summary.totalInterestPaid;
  const monthsSaved = summary.baselineMonths - summary.monthsToPayoff;

  const finalNetWorth = trajectoryResult.snapshots?.length > 0
    ? trajectoryResult.snapshots[trajectoryResult.snapshots.length - 1].netWorth
    : 0;

  // Detect debts where minimum payment < monthly interest
  const underpayingDebts = useMemo(() => {
    return liabilities
      .map(item => {
        const attrs = item.attributes || {};
        const rate = (parseFloat(attrs.interest_rate) || parseFloat(attrs.interest_rate_apr) || 0) / 100;
        const balance = item.value || item.current_value || 0;
        const monthlyInterest = balance * (rate / 12);
        const minPayment = parseFloat(attrs.monthly_payment) || 0;
        return { name: item.name, minPayment: Math.round(minPayment), monthlyInterest: Math.round(monthlyInterest) };
      })
      .filter(d => d.monthlyInterest > 0 && d.minPayment < d.monthlyInterest);
  }, [liabilities]);


  // Y-axis cap: 1.5x initial total debt to prevent exponential blowup from skewing the chart
  const initialTotalDebt = useMemo(() => {
    return liabilities.reduce((s, item) => s + (item.value || item.current_value || 0), 0);
  }, [liabilities]);
  const yAxisCap = Math.max(initialTotalDebt * 1.5, 10000);

  // Detect if the simulation hit the 50-year cap without fully paying off
  const hitSimulationCap = summary.monthsToPayoff >= 600;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      transition={{ duration: 0.3 }}
      className="max-w-7xl mx-auto mt-10 md:mt-24 px-4 pb-20 relative z-10"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-4xl font-bold tracking-tight text-white flex items-center gap-3">
            <TrendingUp className="w-8 h-8 text-indigo-500" />
            Analytics & Forecasting
          </h1>
          <p className="text-slate-400 mt-2">Interactive projections of your financial future.</p>
        </div>
      </div>

      {/* Missing rate warning */}
      <MissingRateBanner items={trajectoryResult.missingRateItems} />
      <UnderpaymentWarning items={underpayingDebts} />

      {/* Metric Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6">
        <MetricCard
          label="Current Net Worth"
          value={formatCurrency(data?.total_net_worth || 0)}
          icon={DollarSign}
          color="indigo"
        />
        <MetricCard
          label={`Projected @ ${projectionYears}Y`}
          value={formatCurrency(finalNetWorth)}
          subValue={adjustInflation ? 'Inflation-adjusted (3.0%)' : 'Nominal (no inflation adj.)'}
          icon={TrendingUp}
          color="emerald"
        />
        <MetricCard
          label="Interest Saved"
          value={extraPayment > 0 ? formatCurrency(interestSaved) : '—'}
          subValue={extraPayment > 0 ? `${monthsSaved} months saved` : 'Increase debt budget above minimums'}
          icon={Shield}
          color="amber"
          highlight={interestSaved > 1000}
        />
        <MetricCard
          label="Debt Free In"
          value={liabilities.length > 0 ? `${summary.monthsToPayoff} mo` : 'No debt'}
          subValue={liabilities.length > 0 && summary.monthsToPayoff > 0 ? monthToLabel(summary.monthsToPayoff) : null}
          icon={Flame}
          color="rose"
        />
      </div>

      {/* Controls Panel */}
      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl p-6 mt-6 space-y-6">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <h2 className="text-lg font-semibold text-white flex items-center gap-2">
            <Info className="w-5 h-5 text-indigo-400" />
            Projection Controls
          </h2>
          <div className="flex flex-wrap items-center gap-4">
            <HorizonSelector
              value={projectionYears}
              onChange={setProjectionYears}
              customMode={customHorizon}
              setCustomMode={setCustomHorizon}
            />
            {liabilities.length > 0 && (
              <StrategyToggle strategy={strategy} onChange={setStrategy} />
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <SliderControl
            label="Expected Market Return"
            icon={Percent}
            value={expectedReturn}
            onChange={setExpectedReturn}
            min={0}
            max={15}
            step={0.5}
            unit="%"
          />
          <SliderControl
            label="Monthly Investment"
            icon={DollarSign}
            value={monthlyContribution}
            onChange={setMonthlyContribution}
            min={0}
            max={5000}
            step={50}
            formatValue={v => '$' + v.toLocaleString()}
          />
          {liabilities.length > 0 && (
            <div className="flex flex-col gap-2">
              <SliderControl
                label="Total Monthly Debt Budget"
                icon={DollarSign}
                value={totalDebtBudget}
                onChange={(v) => setBudgetOverride(v)}
                min={Math.max(0, Math.floor(sumMinimums / 100) * 100)}
                max={Math.max(sumMinimums + 3000, 5000)}
                step={25}
                formatValue={v => '$' + v.toLocaleString()}
              />
              {sumMinimums > 0 && (
                <div className="flex items-center gap-2 text-[10px] text-slate-500 font-mono pl-1">
                  <span>Minimums: ${sumMinimums.toLocaleString()}</span>
                  <span className="text-slate-700">|</span>
                  <span className={extraPayment > 0 ? 'text-emerald-400' : 'text-slate-500'}>
                    Strategic surplus: ${extraPayment.toLocaleString()}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Inflation toggle */}
        <div className="flex items-center gap-3 pt-2 border-t border-[#392e4e]/50">
          <button
            onClick={() => setAdjustInflation(!adjustInflation)}
            className={`relative w-11 h-6 rounded-full transition-colors ${adjustInflation ? 'bg-indigo-600' : 'bg-slate-700'}`}
          >
            <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform shadow-md ${adjustInflation ? 'translate-x-5' : ''}`} />
          </button>
          <span className="text-sm text-slate-300">Adjust for Inflation</span>
          <span className="text-xs text-slate-500">(Assumed 3.0% annual)</span>
        </div>
      </div>

      {/* Tab Selector */}
      <div className="flex gap-2 mt-8">
        <button
          onClick={() => setActiveTab('trajectory')}
          className={`px-5 py-2.5 rounded-xl text-sm font-medium transition-all ${activeTab === 'trajectory'
            ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-500/20'
            : 'bg-[#060010] border border-[#392e4e] text-slate-400 hover:text-white hover:border-indigo-500/30'
            }`}
        >
          <span className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4" />
            Wealth Trajectory
          </span>
        </button>
        {liabilities.length > 0 && (
          <button
            onClick={() => setActiveTab('paydown')}
            className={`px-5 py-2.5 rounded-xl text-sm font-medium transition-all ${activeTab === 'paydown'
              ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-500/20'
              : 'bg-[#060010] border border-[#392e4e] text-slate-400 hover:text-white hover:border-indigo-500/30'
              }`}
          >
            <span className="flex items-center gap-2">
              <TrendingDown className="w-4 h-4" />
              Debt Paydown
            </span>
          </button>
        )}
      </div>

      {/* Charts */}
      <div className="bg-[#060010] border border-[#392e4e] rounded-2xl p-6 mt-4 min-h-[500px]">
        {activeTab === 'trajectory' ? (
          <>
            <h3 className="text-lg font-semibold text-white mb-1">Net Worth Projection</h3>
            <p className="text-xs text-slate-500 mb-6">
              {adjustInflation ? 'Values adjusted for 3.0% annual inflation' : 'Nominal values (not inflation-adjusted)'}
              {' · '}Market return: {expectedReturn}%
              {monthlyContribution > 0 ? ` · Adding $${monthlyContribution.toLocaleString()}/mo` : ''}
            </p>
            {trajectoryChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height={420}>
                <ComposedChart data={trajectoryChartData} margin={{ top: 10, right: 30, left: 10, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gradAssets" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gradLiab" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gradNet" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e1b4b" />
                  <XAxis dataKey="month" tick={{ fill: '#64748b', fontSize: 11 }} tickFormatter={yearOnlyTick} interval={0} />
                  <YAxis tick={{ fill: '#64748b', fontSize: 11 }} tickFormatter={v => '$' + (v >= 1000000 ? (v / 1000000).toFixed(1) + 'M' : v >= 1000 ? (v / 1000).toFixed(0) + 'K' : v)} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ paddingTop: 16, fontSize: 12, color: '#94a3b8' }} />
                  <Area type="monotone" dataKey="Total Assets" stroke="#4f46e5" fill="url(#gradAssets)" strokeWidth={2} dot={false} />
                  <Area type="monotone" dataKey="Liabilities" stroke="#f43f5e" fill="url(#gradLiab)" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="Net Worth" stroke="#10b981" strokeWidth={2.5} dot={false} strokeDasharray="6 3" />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex flex-col items-center justify-center h-[400px] text-slate-500">
                <TrendingUp className="w-12 h-12 mb-4 opacity-30" />
                <p className="text-sm">No asset data available for projection.</p>
                <p className="text-xs mt-1">Add items on the Holdings page to see your forecast.</p>
              </div>
            )}
          </>
        ) : (
          <>
            <h3 className="text-lg font-semibold text-white mb-1">Debt Paydown — {strategy === 'AVALANCHE' ? 'Avalanche' : 'Snowball'}</h3>
            <p className="text-xs text-slate-500 mb-2">
              {strategy === 'AVALANCHE' ? 'Targeting highest interest first' : 'Targeting smallest balance first'}
              {extraPayment > 0 ? ` · $${extraPayment.toLocaleString()}/mo surplus directed by strategy` : ' · No surplus — increase your debt budget to activate strategy'}
            </p>

            {/* Debt Overview Table */}
            <div className="bg-[#0a0515] border border-[#392e4e]/50 rounded-lg overflow-hidden mb-4">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="text-slate-500 text-left border-b border-[#392e4e]/30">
                    <th className="px-3 py-2 font-medium">Debt</th>
                    <th className="px-3 py-2 font-medium text-right">Balance</th>
                    <th className="px-3 py-2 font-medium text-right">APR</th>
                    <th className="px-3 py-2 font-medium text-right">Min Payment</th>
                    <th className="px-3 py-2 font-medium text-right">Mo. Interest</th>
                    <th className="px-3 py-2 font-medium text-right">Net/mo</th>
                  </tr>
                </thead>
                <tbody>
                  {liabilities.map((item, i) => {
                    const attrs = item.attributes || {};
                    const rate = parseFloat(attrs.interest_rate) || parseFloat(attrs.interest_rate_apr) || 0;
                    const balance = item.value || item.current_value || 0;
                    const moInterest = balance * (rate / 100 / 12);
                    const minPay = parseFloat(attrs.monthly_payment) || 0;
                    const net = minPay - moInterest;
                    return (
                      <tr key={item.id || i} className="border-b border-[#392e4e]/20 last:border-0">
                        <td className="px-3 py-2 text-slate-300 font-medium">{item.name}</td>
                        <td className="px-3 py-2 text-right text-white font-mono">${balance.toLocaleString()}</td>
                        <td className="px-3 py-2 text-right text-slate-400 font-mono">{rate.toFixed(1)}%</td>
                        <td className="px-3 py-2 text-right text-slate-300 font-mono">${minPay.toLocaleString()}</td>
                        <td className="px-3 py-2 text-right text-rose-400 font-mono">${Math.round(moInterest).toLocaleString()}</td>
                        <td className={`px-3 py-2 text-right font-mono font-medium ${net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {net >= 0 ? '+' : ''}${Math.round(net).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="bg-[#060010]">
                    <td className="px-3 py-2 text-slate-400 font-medium">Total</td>
                    <td className="px-3 py-2 text-right text-white font-mono font-medium">${initialTotalDebt.toLocaleString()}</td>
                    <td className="px-3 py-2"></td>
                    <td className="px-3 py-2 text-right text-white font-mono font-medium">${sumMinimums.toLocaleString()}</td>
                    <td className="px-3 py-2"></td>
                    <td className="px-3 py-2"></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="bg-indigo-500/5 border border-indigo-500/15 rounded-lg px-3 py-2 mb-4">
              <p className="text-[11px] text-slate-400">
                <span className="text-indigo-400 font-medium">How it works:</span>{' '}
                Your total monthly debt budget is{' '}
                <span className="text-white font-mono font-medium">${totalDebtBudget.toLocaleString()}/mo</span>.{' '}
                Minimums (<span className="font-mono">${sumMinimums.toLocaleString()}</span>) go to all debts.{' '}
                {extraPayment > 0
                  ? <>The <span className="text-emerald-400 font-mono">${extraPayment.toLocaleString()}</span> surplus is directed to the {strategy === 'AVALANCHE' ? 'highest-interest' : 'smallest-balance'} debt first. </>
                  : <>Increase the budget slider above minimums to create a surplus that gets directed by the strategy. </>
                }
                When a debt is paid off, its minimum rolls into the next target.
              </p>
            </div>
            {hitSimulationCap && (
              <div className="bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2 mb-4 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 mt-0.5 flex-shrink-0" />
                <p className="text-[11px] text-rose-300">
                  <span className="font-medium">Simulation capped at 50 years.</span>{' '}
                  At current payment levels, not all debts will be paid off within the projection window.
                  Interest on underpaid debts compounds exponentially — the Y-axis is capped to keep the chart readable.
                  Increase the debt budget slider or update your minimum payments to see a full payoff timeline.
                </p>
              </div>
            )}
            {debtChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height={420}>
                <AreaChart key={strategy} data={debtChartData} margin={{ top: 10, right: 30, left: 10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e1b4b" />
                  <XAxis dataKey="month" tick={{ fill: '#64748b', fontSize: 11 }} tickFormatter={yearOnlyTick} interval={0} />
                  <YAxis
                    tick={{ fill: '#64748b', fontSize: 11 }}
                    domain={[0, yAxisCap]}
                    allowDataOverflow={true}
                    tickFormatter={v => '$' + (v >= 1000000 ? (v / 1000000).toFixed(1) + 'M' : v >= 1000 ? (v / 1000).toFixed(0) + 'K' : v)}
                  />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ paddingTop: 16, fontSize: 12, color: '#94a3b8' }} />
                  {debtNames.map((name, i) => (
                    <Area
                      key={name}
                      type="monotone"
                      dataKey={name}
                      stroke={DEBT_COLORS[i % DEBT_COLORS.length]}
                      fill={DEBT_COLORS[i % DEBT_COLORS.length]}
                      fillOpacity={0.15}
                      strokeWidth={2}
                      dot={false}
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex flex-col items-center justify-center h-[400px] text-slate-500">
                <Shield className="w-12 h-12 mb-4 opacity-30" />
                <p className="text-sm">No liabilities to visualize.</p>
                <p className="text-xs mt-1">You're debt-free! 🎉</p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Strategy Comparison (only when on paydown tab with debts) */}
      {activeTab === 'paydown' && liabilities.length > 0 && (
        <StrategyComparison liabilities={liabilities} extraPayment={extraPayment} />
      )}
    </motion.div>
  );
}

// Strategy comparison mini-section
function StrategyComparison({ liabilities, extraPayment }) {
  const avalanche = useMemo(() => calculateDebtPaydown(liabilities, 'AVALANCHE', extraPayment), [liabilities, extraPayment]);
  const snowball = useMemo(() => calculateDebtPaydown(liabilities, 'SNOWBALL', extraPayment), [liabilities, extraPayment]);

  const formatCurrency = (v) => '$' + Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 });

  // Find when the first debt hits $0 in each strategy
  const getFirstDebtFreeMonth = (result) => {
    const debtNames = result.snapshots[0]?.debts.map(d => d.name) || [];
    for (let i = 1; i < result.snapshots.length; i++) {
      const snap = result.snapshots[i];
      for (const name of debtNames) {
        const prev = result.snapshots[i - 1].debts.find(d => d.name === name);
        const curr = snap.debts.find(d => d.name === name);
        if (prev && prev.balance > 0 && curr && curr.balance <= 0) {
          return { name, month: snap.month };
        }
      }
    }
    return null;
  };

  const avalancheFirst = getFirstDebtFreeMonth(avalanche);
  const snowballFirst = getFirstDebtFreeMonth(snowball);

  const avalancheWins = avalanche.summary.totalInterestPaid < snowball.summary.totalInterestPaid;
  const snowballFaster = snowballFirst && avalancheFirst && snowballFirst.month < avalancheFirst.month;
  const same = avalanche.summary.totalInterestPaid === snowball.summary.totalInterestPaid;

  return (
    <div className="bg-[#060010] border border-[#392e4e] rounded-2xl p-6 mt-4">
      <h3 className="text-lg font-semibold text-white mb-4 flex items-center gap-2">
        <Zap className="w-5 h-5 text-amber-400" />
        Strategy Comparison
      </h3>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className={`bg-[#0a0515] rounded-xl p-4 border ${avalancheWins ? 'border-indigo-500/40 ring-1 ring-indigo-500/20' : 'border-[#392e4e]/50'}`}>
          <div className="flex items-center gap-2 mb-2">
            <Flame className="w-4 h-4 text-rose-400" />
            <span className="text-sm font-semibold text-white">Avalanche</span>
            {avalancheWins && <span className="text-[9px] text-indigo-400 bg-indigo-500/15 px-1.5 py-0.5 rounded font-medium">BEST FOR INTEREST</span>}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            Pay minimums on all debts, then direct all surplus to the <strong className="text-slate-300">highest-interest</strong> debt.
            This minimizes total interest paid — mathematically optimal.
          </p>
          <div className="grid grid-cols-3 gap-3 text-sm">
            <div>
              <p className="text-slate-500 text-xs">Total Interest</p>
              <p className="font-mono font-bold text-rose-400">{formatCurrency(avalanche.summary.totalInterestPaid)}</p>
            </div>
            <div>
              <p className="text-slate-500 text-xs">Months to Pay Off</p>
              <p className="font-mono font-bold text-white">{avalanche.summary.monthsToPayoff}</p>
            </div>
            <div>
              <p className="text-slate-500 text-xs">First Debt Free</p>
              <p className="font-mono font-bold text-white">
                {avalancheFirst ? `${avalancheFirst.month}mo` : '—'}
              </p>
              {avalancheFirst && <p className="text-[9px] text-slate-600 truncate" title={avalancheFirst.name}>{avalancheFirst.name}</p>}
            </div>
          </div>
        </div>
        <div className={`bg-[#0a0515] rounded-xl p-4 border ${snowballFaster ? 'border-amber-500/40 ring-1 ring-amber-500/20' : 'border-[#392e4e]/50'}`}>
          <div className="flex items-center gap-2 mb-2">
            <Zap className="w-4 h-4 text-amber-400" />
            <span className="text-sm font-semibold text-white">Snowball</span>
            {snowballFaster && <span className="text-[9px] text-amber-400 bg-amber-500/15 px-1.5 py-0.5 rounded font-medium">FASTEST FIRST WIN</span>}
          </div>
          <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
            Pay minimums on all debts, then direct all surplus to the <strong className="text-slate-300">smallest-balance</strong> debt.
            You eliminate debts faster for psychological momentum, but may pay more in interest.
          </p>
          <div className="grid grid-cols-3 gap-3 text-sm">
            <div>
              <p className="text-slate-500 text-xs">Total Interest</p>
              <p className="font-mono font-bold text-rose-400">{formatCurrency(snowball.summary.totalInterestPaid)}</p>
            </div>
            <div>
              <p className="text-slate-500 text-xs">Months to Pay Off</p>
              <p className="font-mono font-bold text-white">{snowball.summary.monthsToPayoff}</p>
            </div>
            <div>
              <p className="text-slate-500 text-xs">First Debt Free</p>
              <p className="font-mono font-bold text-white">
                {snowballFirst ? `${snowballFirst.month}mo` : '—'}
              </p>
              {snowballFirst && <p className="text-[9px] text-slate-600 truncate" title={snowballFirst.name}>{snowballFirst.name}</p>}
            </div>
          </div>
        </div>
      </div>
      {!same && (
        <div className="flex flex-col sm:flex-row justify-center gap-3 mt-3">
          {avalancheWins && (
            <p className="text-xs text-indigo-400/70 text-center">
              Avalanche saves {formatCurrency(snowball.summary.totalInterestPaid - avalanche.summary.totalInterestPaid)} in total interest.
            </p>
          )}
          {snowballFaster && (
            <p className="text-xs text-amber-400/70 text-center">
              Snowball eliminates your first debt {avalancheFirst.month - snowballFirst.month} month{avalancheFirst.month - snowballFirst.month !== 1 ? 's' : ''} sooner.
            </p>
          )}
        </div>
      )}
      {same && (
        <p className="text-[11px] text-amber-400/70 mt-3 text-center">
          {extraPayment === 0
            ? "Both strategies produce identical results when there is no surplus above minimums. Increase your debt budget to see how they differ."
            : "Both strategies currently produce the same outcome because your priority targets are identical (e.g., your highest-interest debt is also your smallest balance)."
          }
        </p>
      )}
    </div>
  );
}
