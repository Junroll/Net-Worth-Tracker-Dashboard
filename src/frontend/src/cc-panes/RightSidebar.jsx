import { ArrowRightLeft, Plus, Edit2, ArrowUpRight, ArrowDownLeft, Bell, CalendarClock, X, Trash2, List, CheckCircle2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { getAlerts, markAlertRead, getTasks, updateTask } from '../shared/lib/api';

export default function RightSidebar({
  onOpenTrade,
  onOpenBankTrade,
  onOpenAddItem,
  onOpenUpdateItem,
  onOpenDelete,
  onOpenAddTask,
}) {
  const navigate = useNavigate();
  const [alerts, setAlerts] = useState([]);
  const [tasks, setTasks] = useState([]);

  const loadAlerts = async () => {
    try {
      const data = await getAlerts(5);
      setAlerts(data);
    } catch(e) { console.error(e) }
  };

  const loadTasks = async () => {
    try {
      const data = await getTasks(true, 5);
      setTasks(data);
    } catch(e) { console.error(e) }
  };

  useEffect(() => {
    loadAlerts();
    loadTasks();
    const interval = setInterval(() => {
       loadAlerts();
       loadTasks();
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  const handleDismissAlert = async (id) => {
    await markAlertRead(id);
    loadAlerts();
  };

  const handleCompleteTask = async (id) => {
     await updateTask(id, { completed: true });
     loadTasks();
  };

  const unreadAlerts = alerts.filter(a => !a.read);

  return (
    <div className="flex flex-col gap-4 p-4 h-full overflow-y-auto custom-scrollbar">
      {/* Header */}
      <div className="pb-2">
        <h2 className="text-sm font-bold text-white uppercase tracking-wider">Quick Actions</h2>
        <p className="text-[10px] text-slate-500 mt-0.5">Perform financial tasks instantly.</p>
      </div>

      {/* Immediate Actions */}
      <div className="flex flex-col gap-2">
        <h3 className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Immediate Actions</h3>

        {/* Buy / Sell */}
        <button
          onClick={onOpenTrade}
          className="w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
        >
          <div className="p-2 rounded-lg bg-emerald-500/20">
            <ArrowRightLeft className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-semibold">Buy / Sell</p>
            <p className="text-[10px] opacity-70">Trade equities or crypto</p>
          </div>
        </button>

        {/* Deposit / Withdraw */}
        <button
          onClick={onOpenBankTrade}
          className="w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all bg-sky-500/10 border-sky-500/30 text-sky-300 hover:bg-sky-500/20 cursor-pointer"
        >
          <div className="p-2 rounded-lg bg-sky-500/20">
            <div className="flex">
              <ArrowUpRight className="w-3 h-3" />
              <ArrowDownLeft className="w-3 h-3 -ml-1" />
            </div>
          </div>
          <div>
            <p className="text-xs font-semibold">Deposit / Withdraw</p>
            <p className="text-[10px] opacity-70">Manage cash accounts</p>
          </div>
        </button>

        {/* Add Line Item */}
        <button
          onClick={onOpenAddItem}
          className="w-full flex items-center gap-3 p-3 rounded-xl border bg-indigo-500/10 border-indigo-500/30 text-indigo-300 hover:bg-indigo-500/20 transition-all text-left cursor-pointer"
        >
          <div className="p-2 rounded-lg bg-indigo-500/20">
            <Plus className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-semibold">Add Line Item</p>
            <p className="text-[10px] opacity-70">Add a new asset or liability</p>
          </div>
        </button>

        {/* Update Value */}
        <button
          onClick={onOpenUpdateItem}
          className="w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20 cursor-pointer"
        >
          <div className="p-2 rounded-lg bg-amber-500/20">
            <Edit2 className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-semibold">Update Line Item</p>
            <p className="text-[10px] opacity-70">Edit an existing asset</p>
          </div>
        </button>

        {/* Delete Line Item */}
        <button
          onClick={onOpenDelete}
          className="w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all bg-rose-500/10 border-rose-500/30 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
        >
          <div className="p-2 rounded-lg bg-rose-500/20">
            <Trash2 className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-semibold">Delete Line Item</p>
            <p className="text-[10px] opacity-70">Remove an item permanently</p>
          </div>
        </button>
      </div>

      <div className="mt-2">
        <button
          onClick={() => navigate('/holdings')}
          className="w-full flex items-center justify-center gap-2 p-2.5 rounded-xl border bg-transparent border-[#392e4e] text-slate-400 hover:bg-[#392e4e]/30 hover:text-white transition-all text-xs font-medium cursor-pointer"
        >
          <List className="w-4 h-4" />
          View All Holdings
        </button>
      </div>

      {/* Divider */}
      <div className="h-px bg-[#392e4e]/50 my-1" />

      {/* Recent Alerts */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
            <Bell className="w-3 h-3" />
            Recent Alerts
          </h3>
          {unreadAlerts.length > 0 && <span className="text-[8px] bg-rose-500/20 text-rose-300 px-1.5 py-0.5 rounded-full">{unreadAlerts.length}</span>}
        </div>
        
        {unreadAlerts.length === 0 ? (
          <div className="bg-slate-800/20 border border-[#392e4e]/30 rounded-xl p-4 flex flex-col items-center justify-center text-center">
            <Bell className="w-5 h-5 text-slate-600 mb-1.5" />
            <p className="text-[10px] text-slate-500">No new alerts.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
             {unreadAlerts.map(a => (
                <div key={a.id} className={`relative p-3 rounded-xl border ${
                  a.severity === 'critical' ? 'bg-rose-500/10 border-rose-500/30' :
                  a.severity === 'warning' ? 'bg-amber-500/10 border-amber-500/30' :
                  'bg-slate-800/40 border-slate-700/50'
                }`}>
                  <button onClick={() => handleDismissAlert(a.id)} className="absolute top-2 right-2 text-slate-500 hover:text-slate-300"><X className="w-3 h-3" /></button>
                  <p className={`text-xs font-semibold pr-5 ${
                    a.severity === 'critical' ? 'text-rose-300' :
                    a.severity === 'warning' ? 'text-amber-300' :
                    'text-slate-200'
                  }`}>{a.title}</p>
                  <p className="text-[10px] text-slate-400 mt-1">{a.message}</p>
                </div>
             ))}
          </div>
        )}
      </div>

      {/* Scheduled Tasks */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
            <CalendarClock className="w-3 h-3" />
            Scheduled Tasks
          </h3>
          <button onClick={onOpenAddTask} className="text-[10px] flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 transition-colors">
            <Plus className="w-3 h-3" /> Add
          </button>
        </div>

        {tasks.length === 0 ? (
          <div className="bg-slate-800/20 border border-[#392e4e]/30 rounded-xl p-4 flex flex-col items-center justify-center text-center">
            <CalendarClock className="w-5 h-5 text-slate-600 mb-1.5" />
            <p className="text-[10px] text-slate-500">No upcoming tasks.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
             {tasks.map(t => (
                <div key={t.id} className="p-3 rounded-xl border bg-slate-800/40 border-slate-700/50 flex justify-between items-center gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-200">{t.title}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">{new Date(t.next_due).toLocaleDateString()}</p>
                  </div>
                  <button onClick={() => handleCompleteTask(t.id)} className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/20">
                     <CheckCircle2 className="w-4 h-4" />
                  </button>
                </div>
             ))}
          </div>
        )}
      </div>
    </div>
  );
}
