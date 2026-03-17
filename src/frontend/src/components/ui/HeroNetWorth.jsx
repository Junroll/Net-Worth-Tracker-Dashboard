import React from 'react';
import { motion } from 'motion/react';
import ShinyText from './ShinyText';

export function HeroNetWorth({ amount, loading }) {
  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value || 0);

  return (
    <div className="flex flex-col items-center justify-center pt-24 pb-12 relative w-full">
      <p className="text-sm md:text-base text-slate-400 mb-2 tracking-widest uppercase relative z-10 font-semibold">Total Net Worth</p>
      
      <motion.div 
        className="relative z-10 text-5xl md:text-7xl font-bold tracking-tight drop-shadow-xl"
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.8, ease: "easeOut" }}
      >
        {loading ? (
          <span className="animate-pulse text-emerald-500">---</span>
        ) : (
          <ShinyText 
            text={formatCurrency(amount)} 
            disabled={false} 
            speed={6} 
            color="#059669" 
            shineColor="#34d399" 
          />
        )}
      </motion.div>
    </div>
  );
}
