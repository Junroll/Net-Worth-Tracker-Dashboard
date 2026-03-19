import MagicBento from "./components/ui/MagicBento";
import { PieChart as PieIcon, LineChart, TrendingUp, PiggyBank, Briefcase } from "lucide-react";
import { useMarketData, getTotalEquityHistory } from "./lib/api";
import { WealthDistributionChart } from "./components/WealthDistributionChart";
import { EquityGraph } from "./components/EquityGraph";
import { HeroNetWorth } from "./components/ui/HeroNetWorth";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useState, useEffect } from "react";

function Dashboard() {
  const navigate = useNavigate();
  const { data, distribution, loading } = useMarketData();
  const [timeFrame, setTimeFrame] = useState('1M');
  const [historyData, setHistoryData] = useState([]);
  const timeFrames = ['1D', '1W', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX'];

  useEffect(() => {
    let cancelled = false;
    setHistoryData(null);
    getTotalEquityHistory(timeFrame).then(res => {
      if (!cancelled && res.history) {
        setHistoryData(res.history);
      }
    }).catch(console.error);
    return () => { cancelled = true; };
  }, [timeFrame]);

  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value || 0);

  const cashAssets = data.items.filter(a => a.category === 'CASH_SAVINGS' || a.category === 'CASH_CHECKING').reduce((acc, curr) => acc + curr.current_value, 0);
  const realEstateAssets = data.items.filter(a => a.category === 'REAL_ESTATE').reduce((acc, curr) => acc + curr.current_value, 0);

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
      description: "Live tracking of your stock performance.",
      header: (
        <div className="w-full h-full flex flex-col pt-2 relative">
          <div className="absolute top-2 right-4 z-20 flex gap-1 bg-slate-900/50 p-1 rounded-lg border border-[#392e4e]/50 backdrop-blur-sm">
            {timeFrames.map(tf => (
              <button
                key={tf}
                onClick={(e) => { e.stopPropagation(); setTimeFrame(tf); }}
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-all ${timeFrame === tf ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'}`}
              >
                {tf}
              </button>
            ))}
          </div>
          <div className="w-full h-full pb-6">
            <EquityGraph historyData={historyData} data={data} timeFrame={timeFrame} showLiabilities={false} onlyEquities={true} clickable={false} />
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
      header: <div className="flex flex-1 w-full h-full min-h-[6rem] rounded-xl bg-gradient-to-br from-rose-500/20 to-orange-500/20" />,
      icon: <TrendingUp className="h-4 w-4 text-rose-400" />,
      className: "md:col-span-1",
    },
    {
      title: "Total Cash Reserves",
      description: `Liquid assets: ${formatCurrency(cashAssets)}`,
      header: <div className="flex flex-1 w-full h-full min-h-[6rem] rounded-xl bg-gradient-to-br from-cyan-500/20 to-blue-500/20 flex-col items-center justify-center text-2xl font-bold text-cyan-400">{formatCurrency(cashAssets)}</div>,
      icon: <PiggyBank className="h-4 w-4 text-cyan-400" />,
      className: "md:col-span-1",
    },
    {
      title: "Fixed Assets",
      description: `Real estate: ${formatCurrency(realEstateAssets)}`,
      header: <div className="flex flex-1 w-full h-full min-h-[6rem] rounded-xl bg-gradient-to-br from-amber-500/20 to-yellow-500/20 flex-col items-center justify-center text-2xl font-bold text-amber-400">{formatCurrency(realEstateAssets)}</div>,
      icon: <Briefcase className="h-4 w-4 text-amber-400" />,
      className: "md:col-span-1",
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
          enableStars={true}
          enableSpotlight={true}
          enableBorderGlow={true}
          enableTilt={false}
          enableMagnetism={false}
          clickEffect={true}
          spotlightRadius={400}
          particleCount={12}
          glowColor="132, 0, 255"
          disableAnimations={false}
        />
      </div>
    </>
  );
}

export default Dashboard;