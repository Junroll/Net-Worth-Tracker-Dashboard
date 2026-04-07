import MagicBento from "./components/ui/MagicBento";
import { PieChart as PieIcon, LineChart, TrendingUp, PiggyBank, Briefcase, Lock, Unlock, Target } from "lucide-react";
import { useMarketData, getTotalEquityHistory, getTotalCryptoHistory, getGoals } from "./lib/api";
import { WealthDistributionChart } from "./components/WealthDistributionChart";
import { EquityGraph } from "./components/EquityGraph";
import { HeroNetWorth } from "./components/ui/HeroNetWorth";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useState, useEffect } from "react";
import { useScheduledPolling } from "./lib/hooks";
import { useSettings } from "./lib/SettingsContext";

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
  const { activeUI } = useSettings();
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

  const cashAssets = data.items.filter(a => a.category === 'CASH_SAVINGS' || a.category === 'CASH_CHECKING').reduce((acc, curr) => acc + curr.current_value, 0);
  const realEstateAssets = data.items.filter(a => a.category === 'REAL_ESTATE').reduce((acc, curr) => acc + curr.current_value, 0);
  const totalEquities = data.items.filter(a => a.category === 'EQUITY').reduce((acc, curr) => acc + curr.current_value, 0);
  const totalCrypto = data.items.filter(a => a.category === 'CRYPTO').reduce((acc, curr) => acc + curr.current_value, 0);
  const liabilitiesAssets = data.items.filter(a => a.is_liability === 1 || ['MORTGAGE', 'CREDIT_CARD', 'AUTO_LOAN', 'STUDENT_LOAN', 'CUSTOM_LIABILITY'].includes(a.category)).reduce((acc, curr) => acc + curr.current_value, 0);

  const items = [
    {
      title: "Wealth Distribution",
      description: "A comprehensive breakdown of your assets.",
      header: (
        <motion.div layoutId="wealth-distribution" className="w-full h-full flex items-center justify-center">
          <WealthDistributionChart data={distribution} />
        </motion.div>
      ),
      icon: <PieIcon className="h-4 w-4 text-indigo-400" />,
      className: "md:col-span-1",
      onClick: () => navigate("/holdings")
    },
    {
      title: "Equities",
      description: (
        <div className="flex justify-between items-end w-full">
          <span>Live tracking of your stock performance.</span>
          <div className="absolute bottom-0 right-4 text-xs flex flex-col items-end gap-1 translate-y-1">
            <span className="text-slate-500 font-medium">Last Updated: {historyData?.length ? new Date(historyData[historyData.length - 1].date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '...'}</span>
            <span className="text-slate-500 font-medium flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
              Data refreshes every 5 mins (during market hours)
            </span>
          </div>
        </div>
      ),
      header: (
        <div className="w-full h-full flex flex-col pt-2 relative">
          <div className="absolute top-2 right-4 z-20 flex gap-1 bg-slate-900/50 p-1 rounded-lg border border-[#392e4e]/50 backdrop-blur-sm items-center">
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
      className: "md:col-span-2",
      onClick: () => navigate("/holdings/equities")
    },
    {
      title: "Net Worth Trend (Mock)",
      description: "Track your savings rate over time.",
      header: (
        <div className="relative flex flex-1 w-full h-full min-h-[6rem] rounded-xl overflow-hidden p-[2px]">
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 aspect-square w-[250%] bg-[conic-gradient(from_0deg,transparent_75%,rgba(168,85,247,0.9)_100%)] animate-[spin_9s_linear_infinite] z-0 pointer-events-none" />
          <div className="absolute inset-[2px] rounded-[10px] bg-[#060010] z-10 pointer-events-none" />
          <div className="absolute inset-[2px] rounded-[10px] bg-gradient-to-br from-rose-500/20 to-orange-500/20 z-20 pointer-events-none" />
          <div className="absolute inset-0 rounded-xl border border-purple-500/40 shadow-[inset_0_0_20px_rgba(168,85,247,0.8)] animate-pulse z-30 pointer-events-none" />
        </div>
      ),
      icon: <TrendingUp className="h-4 w-4 text-rose-400" />,
      className: "md:col-span-1",
    },
    {
      title: "Cryptocurrencies",
      description: (
        <div className="flex justify-between items-end w-full">
          <span>Live tracking of your crypto portfolio.</span>
          <div className="absolute bottom-0 right-4 text-xs flex flex-col items-end gap-1 translate-y-1">
            <span className="text-slate-500 font-medium">Last Updated: {historyCryptoData?.length ? new Date(historyCryptoData[historyCryptoData.length - 1].date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '...'}</span>
            <span className="text-slate-500 font-medium flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-purple-500"></span>
              </span>
              Data refreshes every 5 mins
            </span>
          </div>
        </div>
      ),
      header: (
        <div className="w-full h-full flex flex-col pt-2 relative">
          <div className="absolute top-2 right-4 z-20 flex gap-1 bg-slate-900/50 p-1 rounded-lg border border-[#392e4e]/50 backdrop-blur-sm items-center">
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
      className: "md:col-span-2",
      onClick: () => navigate("/holdings/crypto")
    },
    {
      title: "At a Glance",
      description: "A quick summary of your current standing.",
      header: (
        <div className="flex flex-1 w-full h-full min-h-[6rem] rounded-xl bg-gradient-to-br from-cyan-500/10 to-blue-500/10 flex-col items-center justify-center p-4">
          <div className="w-full grid grid-cols-2 gap-4 text-sm font-medium">
            <div className="flex flex-col">
              <span className="text-slate-400 mb-1">Liquid Cash</span>
              <span className="text-emerald-400 text-lg">{formatCurrency(cashAssets)}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-slate-400 mb-1">Total Investments</span>
              <span className="text-indigo-400 text-lg">{formatCurrency(totalEquities + totalCrypto)}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-slate-400 mb-1">Real Estate</span>
              <span className="text-amber-400 text-lg">{formatCurrency(realEstateAssets)}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-slate-400 mb-1">Liabilities</span>
              <span className="text-rose-400 text-lg">{formatCurrency(liabilitiesAssets)}</span>
            </div>
          </div>
        </div>
      ),
      icon: <PiggyBank className="h-4 w-4 text-cyan-400" />,
      className: "md:col-span-1",
    },
    {
      title: "Active Goals",
      description: "Summary of your top goals.",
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
      className: "md:col-span-2",
      onClick: () => navigate("/goals")
    },
  ];

  return (
    <>
      <HeroNetWorth amount={data.total_net_worth} loading={loading} />

      <div className="max-w-7xl mx-auto mb-10 flex flex-col md:flex-row justify-between items-start md:items-end gap-4 relative z-10">
        <div>
          <h1 className="text-4xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 to-purple-400 mb-2">
            Net Worth Tracker
          </h1>
          <p className="text-slate-400">Your financial universe at a glance.</p>
        </div>
      </div>

      <div className="relative z-10 pb-20">
        <MagicBento
          items={items}
          textAutoHide={true}
          enableStars={activeUI.magicBento.enableStars}
          enableSpotlight={activeUI.magicBento.enableSpotlight}
          enableBorderGlow={activeUI.magicBento.enableBorderGlow}
          enableTilt={activeUI.magicBento.enableTilt}
          enableMagnetism={activeUI.magicBento.enableMagnetism}
          clickEffect={activeUI.magicBento.clickEffect}
          spotlightRadius={activeUI.magicBento.spotlightRadius}
          particleCount={activeUI.magicBento.particleCount}
          glowColor={activeUI.magicBento.glowColor}
          disableAnimations={activeUI.magicBento.disableAnimations}
        />
      </div>
    </>
  );
}

export default Dashboard;