import { PieChart as PieIcon, LineChart, PiggyBank, Lock, Unlock, Target } from "lucide-react";
import { useMarketData, getTotalEquityHistory, getTotalCryptoHistory, getGoals } from "../shared/lib/api";
import { WealthDistributionChart } from "../shared/components/WealthDistributionChart";
import { EquityGraph } from "../shared/components/EquityGraph";
import { HeroNetWorth } from "../shared/components/ui/HeroNetWorth";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useState, useEffect } from "react";
import { useScheduledPolling } from "../shared/lib/hooks";

const CompactGoalCard = ({ goal }) => {
  return (
    <div className="w-full flex-1 bg-[#060010] border border-[#392e4e] hover:border-indigo-500/50 rounded-2xl p-4 flex flex-col gap-2 transition-colors pointer-events-none">
      <div className="flex justify-between items-start mb-2">
        <div>
          <h3 className="text-lg font-bold text-white truncate max-w-[150px]">{goal.title}</h3>
          <p className="text-xs text-slate-400">Target: ${goal.target_amount.toLocaleString()}</p>
        </div>
        <div className="bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap">
          {goal.term_length === 'SHORT_TERM' ? 'Short Term' : 'Long Term'}
        </div>
      </div>

      <div className="mb-1 flex justify-between text-xs">
        <span className="text-slate-300">Progress</span>
        <span className="font-semibold text-white">{goal.progress_percentage}%</span>
      </div>
      <div className="w-full bg-slate-700/50 rounded-full h-2 mb-2 overflow-hidden">
        <motion.div
          className="bg-indigo-500 h-2 rounded-full"
          initial={{ width: 0 }}
          animate={{ width: `${goal.progress_percentage}%` }}
          transition={{ duration: 1, ease: "easeOut" }}
        />
      </div>

      <div className="text-xs text-slate-400 flex justify-between">
        <span>Rem: ${parseFloat(goal.remaining_amount).toLocaleString()}</span>
        <span>By {new Date(goal.target_date).toLocaleDateString()}</span>
      </div>
    </div>
  );
};

function Dashboard() {
  const navigate = useNavigate();
  const { data, distribution, loading } = useMarketData();
  const [equityTimeFrame, setEquityTimeFrame] = useState('1M');
  const [cryptoTimeFrame, setCryptoTimeFrame] = useState('1M');
  const [isSynced, setIsSynced] = useState(true);
  const [historyData, setHistoryData] = useState([]);
  const [historyCryptoData, setHistoryCryptoData] = useState([]);
  const [goals, setGoals] = useState([]);
  const timeFrames = ['1D', '1W', '1M', '6M', 'YTD', '1Y', '5Y', '15Y'];


  useEffect(() => {
    let cancelled = false;
    getTotalEquityHistory(equityTimeFrame).then(res => {
      if (!cancelled && res.history) setHistoryData(res.history);
    }).catch(console.error);
    return () => { cancelled = true; };
  }, [equityTimeFrame]);

  useScheduledPolling(() => {
    getTotalEquityHistory(equityTimeFrame).then(res => {
      if (res.history) setHistoryData(res.history);
    }).catch(console.error);
  }, 5 * 60 * 1000, [equityTimeFrame]);

  useEffect(() => {
    let cancelled = false;
    getTotalCryptoHistory(cryptoTimeFrame).then(res => {
      if (!cancelled && res.history) setHistoryCryptoData(res.history);
    }).catch(console.error);
    return () => { cancelled = true; };
  }, [cryptoTimeFrame]);

  useScheduledPolling(() => {
    getTotalCryptoHistory(cryptoTimeFrame).then(res => {
      if (res.history) setHistoryCryptoData(res.history);
    }).catch(console.error);
  }, 5 * 60 * 1000, [cryptoTimeFrame]);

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

  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value || 0);

  const byCategory = Object.fromEntries(distribution.map(({ name, value }) => [name, value]));
  const cashAssets = (byCategory.CASH_CHECKING ?? 0) + (byCategory.CASH_SAVINGS ?? 0);
  const investments = (byCategory.EQUITY ?? 0) + (byCategory.CRYPTO ?? 0);

  const items = [
    {
      id: "wealth-distribution",
      title: "Wealth Distribution",
      header: (
        <motion.div layoutId="wealth-distribution" className="w-full h-full flex items-center justify-center">
          <WealthDistributionChart data={distribution} />
        </motion.div>
      ),
      icon: <PieIcon className="h-4 w-4 text-indigo-400" />,
      className: "lg:col-span-1",
      onClick: () => navigate("/holdings")
    },
    {
      id: "equities",
      title: "Equities",
      header: (
        <div className="w-full h-full flex flex-col pt-2 relative">
          <div className="relative self-end max-w-full overflow-x-auto z-20 flex gap-1 bg-slate-900/50 p-1 rounded-lg border border-[#392e4e]/50 backdrop-blur-sm items-center">
            <button
              onClick={(e) => { e.stopPropagation(); setIsSynced(!isSynced); if (!isSynced) setCryptoTimeFrame(equityTimeFrame); }}
              className="group relative px-2 py-0.5 active:scale-90 transition-transform duration-200"
            >
              {isSynced ? <Lock className="w-3 h-3 text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.8)]" /> : <Unlock className="w-3 h-3 text-slate-500" />}
              <div className="absolute top-full right-0 mt-1 hidden group-hover:block bg-slate-800 text-xs text-slate-200 px-2 py-1 rounded whitespace-nowrap z-50">
                {isSynced ? "Unlock to view different timeframes" : "Lock to sync timeframes"}
              </div>
            </button>
            <div className="w-px h-3 bg-slate-700 mx-1"></div>
            {timeFrames.map(tf => (
              <button
                key={tf}
                onClick={(e) => {
                  e.stopPropagation();
                  setEquityTimeFrame(tf);
                  if (isSynced) setCryptoTimeFrame(tf);
                }}
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-all ${equityTimeFrame === tf ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'}`}
              >
                {tf}
              </button>
            ))}
          </div>
          <div className="w-full h-full pb-6">
            <EquityGraph historyData={historyData || []} data={data} timeFrame={equityTimeFrame} showLiabilities={false} onlyEquities={true} clickable={false} isEquity={true} />
          </div>
        </div>
      ),
      icon: <LineChart className="h-4 w-4 text-emerald-400" />,
      className: "lg:col-span-2",
      onClick: () => navigate("/holdings/equities")
    },
    {
      id: "crypto",
      title: "Cryptocurrencies",
      header: (
        <div className="w-full h-full flex flex-col pt-2 relative">
          <div className="relative self-end max-w-full overflow-x-auto z-20 flex gap-1 bg-slate-900/50 p-1 rounded-lg border border-[#392e4e]/50 backdrop-blur-sm items-center">
            <button
              onClick={(e) => { e.stopPropagation(); setIsSynced(!isSynced); if (!isSynced) setEquityTimeFrame(cryptoTimeFrame); }}
              className="group relative px-2 py-0.5 active:scale-90 transition-transform duration-200"
            >
              {isSynced ? <Lock className="w-3 h-3 text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.8)]" /> : <Unlock className="w-3 h-3 text-slate-500" />}
              <div className="absolute top-full right-0 mt-1 hidden group-hover:block bg-slate-800 text-xs text-slate-200 px-2 py-1 rounded whitespace-nowrap z-50">
                {isSynced ? "Unlock to view different timeframes" : "Lock to sync timeframes"}
              </div>
            </button>
            <div className="w-px h-3 bg-slate-700 mx-1"></div>
            {timeFrames.map(tf => (
              <button
                key={tf}
                onClick={(e) => {
                  e.stopPropagation();
                  setCryptoTimeFrame(tf);
                  if (isSynced) setEquityTimeFrame(tf);
                }}
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-all ${cryptoTimeFrame === tf ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'}`}
              >
                {tf}
              </button>
            ))}
          </div>
          <div className="w-full h-full pb-6">
            <EquityGraph historyData={historyCryptoData || []} data={data} timeFrame={cryptoTimeFrame} showLiabilities={false} onlyEquities={true} clickable={false} isEquity={false} />
          </div>
        </div>
      ),
      icon: <LineChart className="h-4 w-4 text-purple-400" />,
      className: "lg:col-span-2",
      onClick: () => navigate("/holdings/crypto")
    },
    {
      id: "at-a-glance",
      title: "At a Glance",
      header: (
        <div className="flex flex-1 w-full h-full min-h-[6rem] rounded-xl bg-gradient-to-br from-cyan-500/10 to-blue-500/10 flex-col items-center justify-center p-4">
          <div className="w-full grid grid-cols-2 gap-4 text-sm font-medium">
            <div className="flex flex-col">
              <span className="text-slate-400 mb-1">Liquid Cash</span>
              <span className="text-emerald-400 text-lg">{formatCurrency(cashAssets)}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-slate-400 mb-1">Total Investments</span>
              <span className="text-indigo-400 text-lg">{formatCurrency(investments)}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-slate-400 mb-1">Real Estate</span>
              <span className="text-amber-400 text-lg">{formatCurrency(byCategory.REAL_ESTATE)}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-slate-400 mb-1">Liabilities</span>
              <span className="text-rose-400 text-lg">{formatCurrency(data.total_liabilities)}</span>
            </div>
          </div>
        </div>
      ),
      icon: <PiggyBank className="h-4 w-4 text-cyan-400" />,
      className: "lg:col-span-1",
    },
    {
      id: "active-goals",
      title: "Active Goals",
      header: (
        <div className="w-full h-full min-h-[6rem] rounded-xl bg-gradient-to-br from-indigo-500/10 to-purple-500/10 flex flex-col md:flex-row justify-center gap-4 p-4 overflow-hidden cursor-pointer" onClick={() => navigate("/goals")}>
          {goals.filter(g => g.progress_percentage < 100).length > 0 ? (
            goals.filter(g => g.progress_percentage < 100).slice(0, 3).map(goal => (
              <CompactGoalCard key={goal.id} goal={goal} />
            ))
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 text-sm">
              <Target className="w-6 h-6 mb-2 opacity-50" />
              <span>No active goals</span>
            </div>
          )}
        </div>
      ),
      icon: <Target className="h-4 w-4 text-indigo-400" />,
      className: "lg:col-span-3",
      onClick: () => navigate("/goals")
    }
  ];

  return (
    <>
      <HeroNetWorth amount={data.total_net_worth} loading={loading} />

      <div className="max-w-7xl mx-auto mb-10 flex flex-col md:flex-row justify-between items-start md:items-end gap-4 relative z-10">
        <div>
          <h1 className="text-4xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 to-purple-400 mb-2">
            Lumen
          </h1>
          <p className="text-slate-400">Portfolio overview</p>
        </div>
      </div>

      <div className="max-w-7xl mx-auto grid gap-5 lg:grid-cols-3 pb-20">
        {items.map(item => (
          <section key={item.id} className={`min-w-0 rounded-2xl border border-slate-800 bg-slate-900/50 p-5 ${item.className}`}>
            <h2 className="flex items-center gap-2 font-semibold mb-3">
              {item.icon}
              {item.onClick
                ? <button className="hover:underline" onClick={item.onClick}>{item.title} →</button>
                : item.title}
            </h2>
            <div className="h-64 min-w-0 overflow-auto">{item.header}</div>
          </section>
        ))}
      </div>
    </>
  );
}

export default Dashboard;