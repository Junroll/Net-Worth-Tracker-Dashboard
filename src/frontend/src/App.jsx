import MagicBento from "./components/ui/MagicBento";
import { PieChart as PieIcon, LineChart, TrendingUp, PiggyBank, Briefcase } from "lucide-react";
import { useMarketData } from "./lib/api";
import { WealthDistributionChart } from "./components/WealthDistributionChart";
import { InvestmentGraph } from "./components/InvestmentGraph";

function App() {
  const { data, distribution, loading } = useMarketData();

  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value || 0);

  // Group assets manually for the cards matching new LedgerItemType categories
  const cashAssets = data.items.filter(a => a.category === 'CASH_SAVINGS' || a.category === 'CASH_CHECKING').reduce((acc, curr) => acc + curr.current_value, 0);
  const realEstateAssets = data.items.filter(a => a.category === 'REAL_ESTATE').reduce((acc, curr) => acc + curr.current_value, 0);

  const items = [
    {
      title: "Wealth Distribution",
      description: "A comprehensive breakdown of your assets.",
      header: <WealthDistributionChart data={distribution} />,
      icon: <PieIcon className="h-4 w-4 text-indigo-400" />,
      className: "md:col-span-1",
    },
    {
      title: "Investment Portfolio",
      description: "Live tracking of your stock performance.",
      header: <InvestmentGraph data={data} />,
      icon: <LineChart className="h-4 w-4 text-emerald-400" />,
      className: "md:col-span-2",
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
    <div className="min-h-screen bg-[var(--color-primary)] text-white p-4 md:p-8">
      <div className="max-w-7xl mx-auto mb-10 flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
        <div>
          <h1 className="text-4xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 to-purple-400 mb-2">
            Net Worth Tracker
          </h1>
          <p className="text-slate-400">Your financial universe at a glance.</p>
        </div>
        <div className="bg-secondary/50 p-4 rounded-2xl border border-white/5 backdrop-blur">
          <p className="text-sm text-slate-400 mb-1">Total Net Worth</p>
          <p className="text-3xl font-bold text-emerald-400">
            {loading ? "Calculating..." : formatCurrency(data.total_net_worth)}
          </p>
        </div>
      </div>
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
  );
}

export default App;
