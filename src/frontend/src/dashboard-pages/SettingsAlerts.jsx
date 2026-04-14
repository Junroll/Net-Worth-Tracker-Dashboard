import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useSettings } from '../shared/lib/SettingsContext';
import { ChevronLeft, Bell, Zap, Play, History, ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getAlerts } from '../shared/lib/api';

function LazySlider({ label, value, min, max, step, unit = "", onChange }) {
  const [localValue, setLocalValue] = useState(value);

  return (
    <div className="space-y-2">
      <div className="flex justify-between text-sm">
         <span className="text-slate-400">{label}</span>
         <span className="text-white font-medium">{localValue}{unit}</span>
      </div>
      <input 
         type="range"
         min={min} max={max} step={step}
         value={localValue}
         onChange={(e) => setLocalValue(parseFloat(e.target.value))}
         onMouseUp={() => onChange(localValue)}
         className="w-full accent-indigo-500"
      />
    </div>
  );
}

export default function SettingsAlerts() {
  const { settings, updateSetting } = useSettings();
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [isHistoryExpanded, setIsHistoryExpanded] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(25);
  const [pastAlerts, setPastAlerts] = useState([]);

  useEffect(() => {
    if (isHistoryExpanded) {
      getAlerts(historyLimit).then(setPastAlerts).catch(console.error);
    }
  }, [isHistoryExpanded, historyLimit]);

  const handleManualEvaluate = async () => {
    setIsEvaluating(true);
    try {
      await fetch('http://localhost:8000/api/alerts/evaluate', { method: 'POST' });
    } catch (e) {
      console.error(e);
      alert("Failed to trigger evaluation.");
    } finally {
      setIsEvaluating(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="max-w-4xl mx-auto pb-20 mt-10 md:mt-24 space-y-8 relative z-10"
    >
      <div className="flex items-center gap-4 mb-8">
        <Link to="/settings" className="p-2 hover:bg-white/10 rounded-full transition-colors">
          <ChevronLeft className="w-6 h-6 text-slate-400" />
        </Link>
        <div className="p-3 bg-indigo-500/20 rounded-xl">
          <Bell className="w-8 h-8 text-indigo-400" />
        </div>
        <h1 className="text-3xl font-bold text-white">Alerts Settings</h1>
      </div>

      <div className="grid gap-8">
        {/* Core Logic Section */}
        <section className="bg-[#060010] border border-[#392e4e] rounded-3xl overflow-hidden">
          <div className="p-6 border-b border-[#392e4e]/50 bg-slate-900/40">
             <h2 className="text-xl font-bold text-white flex items-center gap-2">
               <Zap className="w-5 h-5 text-amber-400" />
               Notification Rules
             </h2>
             <p className="text-slate-400 mt-1 text-sm">Define when the system should notify you of significant changes.</p>
          </div>
          <div className="p-6 space-y-8">
            <LazySlider 
              label="Balance Change Threshold" 
              min={1} max={50} step={0.5} unit="%"
              value={settings.alert_balance_threshold}
              onChange={(v) => updateSetting('alert_balance_threshold', v)}
            />
            <p className="text-[11px] text-slate-500 -mt-6">Trigger an alert if a cash account balance changes by more than this percentage within 24 hours.</p>

            <LazySlider 
              label="Alert Cooldown Period" 
              min={1} max={168} step={1} unit="h"
              value={settings.alert_cooldown_hours}
              onChange={(v) => updateSetting('alert_cooldown_hours', v)}
            />
            <p className="text-[11px] text-slate-500 -mt-6">Minimum time between alerts for the same condition to avoid noise (e.g. 24h).</p>

            <div className="flex items-center justify-between p-4 rounded-xl bg-slate-900/40 border border-[#392e4e]/30">
               <div>
                 <h3 className="text-white font-medium text-sm">Evaluation Mode</h3>
                 <p className="text-xs text-slate-500">Define when alerts should be calculated.</p>
               </div>
               <select 
                 value={settings.alert_evaluation_mode}
                 onChange={(e) => updateSetting('alert_evaluation_mode', e.target.value)}
                 className="bg-slate-800 border border-[#392e4e] text-white text-xs rounded-lg px-3 py-2 outline-none focus:border-indigo-500 transition-colors"
               >
                 <option value="close">End of Market Day</option>
                 <option value="live">Live/Periodic (5m)</option>
               </select>
            </div>
          </div>
        </section>

        {/* Past Notifications Section */}
        <section className="bg-[#060010] border border-[#392e4e] rounded-3xl overflow-hidden">
          <div 
            className="p-6 border-b border-[#392e4e]/50 bg-slate-900/40 flex justify-between items-center cursor-pointer hover:bg-slate-900/60 transition-colors"
            onClick={() => setIsHistoryExpanded(!isHistoryExpanded)}
          >
             <div>
               <h2 className="text-xl font-bold text-white flex items-center gap-2">
                 <History className="w-5 h-5 text-indigo-400" />
                 Past Notifications
               </h2>
               <p className="text-slate-400 mt-1 text-sm">Review your alert history and system messages.</p>
             </div>
             <ChevronDown className={`w-6 h-6 text-slate-500 transition-transform ${isHistoryExpanded ? 'rotate-180' : ''}`} />
          </div>
          
          <AnimatePresence>
            {isHistoryExpanded && (
              <motion.div 
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                <div className="p-6">
                  <div className="flex items-center justify-between mb-6">
                    <div className="flex gap-2">
                      {[25, 50, 100].map(limit => (
                        <button
                          key={limit}
                          onClick={() => setHistoryLimit(limit)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${historyLimit === limit ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-slate-200'}`}
                        >
                          Last {limit}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-4 max-h-[500px] overflow-y-auto pr-2 custom-scrollbar">
                    {pastAlerts.length === 0 ? (
                      <div className="text-center py-12 text-slate-500 italic text-sm">No historical alerts found.</div>
                    ) : (
                      pastAlerts.map(alert => (
                        <div key={alert.id} className="p-4 rounded-2xl bg-slate-900/30 border border-[#392e4e]/30">
                          <div className="flex justify-between items-start mb-1">
                            <h4 className="text-sm font-bold text-white">{alert.title}</h4>
                            <span className="text-[10px] text-slate-500">{new Date(alert.created_at).toLocaleDateString()}</span>
                          </div>
                          <p className="text-xs text-slate-400 leading-relaxed">{alert.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Developer / Manual Actions */}
        <section className="bg-[#060010] border border-[#392e4e] rounded-3xl overflow-hidden">
          <div className="p-6 border-b border-[#392e4e]/50 bg-slate-900/40">
             <h2 className="text-xl font-bold text-white">Maintenance</h2>
          </div>
          <div className="p-6">
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6 p-4 rounded-xl border border-indigo-500/20 bg-indigo-950/10">
               <div className="flex-1">
                 <h3 className="text-indigo-300 font-bold mb-1">Manual Evaluation</h3>
                 <p className="text-xs text-slate-400">
                   Force the system to run the alert engine immediately. This will check all goals and balance changes.
                 </p>
               </div>
               <button
                 onClick={handleManualEvaluate}
                 disabled={isEvaluating}
                 className="flex items-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white transition-all font-semibold disabled:opacity-50"
               >
                 <Play className={`w-4 h-4 ${isEvaluating ? 'animate-pulse' : ''}`} />
                 {isEvaluating ? 'Evaluating...' : 'Run Now'}
               </button>
            </div>
          </div>
        </section>
      </div>
    </motion.div>
  );
}
