import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CalendarClock, Plus, CheckCircle2, AlertCircle, Clock, Wallet, Calculator, Trash2 } from 'lucide-react';
import { getTasks, updateTask, deleteTask, useMarketData } from '../shared/lib/api';
import { AddTaskModal } from '../shared/components/ui/AddTaskModal';
import { ConfirmModal } from '../shared/components/ui/ConfirmModal';

const TaskCard = ({ task, onComplete, onDelete }) => {
  const isOverdue = new Date(task.next_due) < new Date() && !task.completed;
  
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      className={`group relative bg-[#060010] border rounded-2xl p-4 transition-all hover:shadow-lg ${isOverdue ? 'border-rose-500/30 bg-rose-500/5' : 'border-[#392e4e] hover:border-indigo-500/50'}`}
    >
      <div className="flex justify-between items-start mb-3">
        <div className="min-w-0 flex-1">
          <h4 className="font-bold text-white text-sm truncate group-hover:text-indigo-300 transition-colors uppercase tracking-tight">{task.title}</h4>
          {task.description && (
            <p className="text-[11px] text-slate-400 mt-1 line-clamp-2 leading-relaxed">{task.description}</p>
          )}
        </div>
        <div className="flex items-center gap-1.5 ml-3">
          <button 
            onClick={() => onComplete(task)}
            className="p-1.5 rounded-lg bg-indigo-500/10 text-indigo-400 hover:bg-indigo-500 hover:text-white transition-all shadow-sm"
            title="Mark as complete"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[10px]">
        <div className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full font-medium ${isOverdue ? 'bg-rose-500/20 text-rose-400' : 'bg-slate-800 text-slate-400'}`}>
          <Clock className="w-3 h-3" />
          {new Date(task.next_due).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        </div>
        
        {task.amount > 0 && (
          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 font-bold">
            <Wallet className="w-3 h-3" />
            ${task.amount.toLocaleString()}
          </div>
        )}

        <div className="px-2 py-0.5 rounded-full bg-slate-800/50 text-slate-500 font-medium">
          {task.recurrence === 'ONE_TIME' ? 'Once' : task.recurrence.charAt(0) + task.recurrence.slice(1).toLowerCase()}
        </div>
      </div>

      <button
        onClick={() => onDelete(task)}
        className="absolute top-2 right-2 p-1.5 opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-400 transition-all"
      >
        <Trash2 className="w-3 h-3" />
      </button>
    </motion.div>
  );
};

export default function TasksBoard() {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [deleteTaskTarget, setDeleteTaskTarget] = useState(null);
  const { data: marketData } = useMarketData();
  
  const fetchTasksData = async () => {
    try {
      setLoading(true);
      const data = await getTasks(false, 100);
      setTasks(data);
    } catch (err) {
      console.error("Failed to fetch tasks", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTasksData();
  }, []);

  const handleComplete = async (task) => {
    try {
      setTasks(prev => prev.filter(t => t.id !== task.id));
      await updateTask(task.id, { completed: true });
    } catch (err) {
      console.error("Failed to complete task", err);
      fetchTasksData();
    }
  };

  const handleDelete = async () => {
    if (!deleteTaskTarget) return;
    try {
      await deleteTask(deleteTaskTarget.id);
      setTasks(prev => prev.filter(t => t.id !== deleteTaskTarget.id));
      setDeleteTaskTarget(null);
    } catch (err) {
      console.error("Failed to delete task", err);
    }
  };

  const columns = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const tonight = new Date(now);
    tonight.setHours(23, 59, 59, 999);

    return {
      overdue: tasks.filter(t => new Date(t.next_due) < now && !t.completed),
      today: tasks.filter(t => {
        const dueDate = new Date(t.next_due);
        return dueDate >= now && dueDate <= tonight && !t.completed;
      }),
      upcoming: tasks.filter(t => new Date(t.next_due) > tonight && !t.completed)
    };
  }, [tasks]);

  const liquidityImpact = useMemo(() => {
    const now = new Date();
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    
    const monthlyTasks = tasks.filter(t => {
      const dueDate = new Date(t.next_due);
      return dueDate >= now && dueDate <= endOfMonth && !t.completed;
    });

    const totalBills = monthlyTasks.reduce((acc, t) => acc + (t.amount || 0), 0);
    const liquidCash = marketData?.items?.filter(i => 
      ['CASH_CHECKING', 'CASH_SAVINGS'].includes(i.category)
    ).reduce((acc, i) => acc + i.current_value, 0) || 0;

    return {
      totalBills,
      liquidCash,
      remaining: liquidCash - totalBills,
      percentage: liquidCash > 0 ? (totalBills / liquidCash) * 100 : 0
    };
  }, [tasks, marketData]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className="max-w-7xl mx-auto mt-10 md:mt-24 px-4 pb-20 relative z-10"
    >
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-10 gap-6">
        <div>
          <h1 className="text-4xl font-bold tracking-tight text-white flex items-center gap-4">
            <span className="p-3 rounded-2xl bg-indigo-500/10 border border-indigo-500/20">
              <CalendarClock className="w-8 h-8 text-indigo-400" />
            </span>
            Task Center
          </h1>
          <p className="text-slate-400 mt-2 font-medium">Manage your recurring financial obligations and one-time tasks.</p>
        </div>

        <button
          onClick={() => setIsModalOpen(true)}
          className="group flex items-center gap-2 px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-2xl shadow-xl shadow-indigo-900/20 transition-all hover:scale-105 active:scale-95"
        >
          <Plus className="w-5 h-5 group-hover:rotate-90 transition-transform" />
          Add New Task
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-12">
        <div className="lg:col-span-2 bg-gradient-to-br from-indigo-500/10 to-[#060010] border border-indigo-500/20 rounded-3xl p-6 flex flex-col md:flex-row justify-between items-center gap-8 relative overflow-hidden">
          <div className="absolute top-0 right-0 p-8 opacity-5">
            <Calculator className="w-32 h-32" />
          </div>
          
          <div className="relative z-10 text-center md:text-left">
            <h3 className="text-lg font-bold text-white mb-1 flex items-center gap-2 justify-center md:justify-start">
              <Calculator className="w-5 h-5 text-indigo-400" />
              Liquidity Impact
            </h3>
            <p className="text-sm text-slate-400">Total bills vs liquid cash for {new Date().toLocaleString('default', { month: 'long' })}.</p>
          </div>

          <div className="flex gap-12 relative z-10">
            <div className="text-center">
              <p className="text-[10px] uppercase tracking-widest text-slate-500 mb-1 font-bold">Planned Outflow</p>
              <p className="text-2xl font-black text-rose-400">-${liquidityImpact.totalBills.toLocaleString()}</p>
            </div>
            <div className="text-center">
              <p className="text-[10px] uppercase tracking-widest text-slate-500 mb-1 font-bold">Safe-to-Spend</p>
              <p className={`text-2xl font-black ${liquidityImpact.remaining < 0 ? 'text-rose-500' : 'text-emerald-400'}`}>
                ${Math.max(0, liquidityImpact.remaining).toLocaleString()}
              </p>
            </div>
          </div>

          <div className="w-full md:w-48 relative z-10">
            <div className="flex justify-between text-[10px] font-bold mb-2">
              <span className="text-slate-500 uppercase font-black">Reserve Utilization</span>
              <span className={liquidityImpact.percentage > 80 ? 'text-rose-400' : 'text-indigo-400'}>
                {liquidityImpact.percentage.toFixed(1)}%
              </span>
            </div>
            <div className="w-full bg-slate-800/50 rounded-full h-2.5 overflow-hidden border border-white/5">
              <motion.div 
                className="bg-indigo-500 h-full rounded-full"
                initial={{ width: 0 }}
                animate={{ width: `${Math.min(100, liquidityImpact.percentage)}%` }}
                transition={{ duration: 1, ease: "easeOut" }}
              />
            </div>
          </div>
        </div>

        <div className="bg-[#060010] border border-[#392e4e] rounded-3xl p-6 flex flex-col justify-center">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 rounded-xl bg-indigo-500/10 text-indigo-400">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Current Liquidity</p>
              <p className="text-xl font-black text-white">${liquidityImpact.liquidCash.toLocaleString()}</p>
            </div>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed italic">
            *Based on all Checking and Savings accounts.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between px-2">
            <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-rose-500 flex items-center gap-2">
              <AlertCircle className="w-4 h-4" />
              Overdue
            </h3>
            <span className="bg-rose-500/10 text-rose-500 text-[10px] font-black px-2 py-0.5 rounded-full border border-rose-500/20">
              {columns.overdue.length}
            </span>
          </div>
          <div className="flex flex-col gap-4 min-h-[200px] p-2 rounded-3xl bg-rose-500/5 border border-rose-500/10">
            <AnimatePresence mode="popLayout">
              {columns.overdue.map(task => (
                <TaskCard key={task.id} task={task} onComplete={handleComplete} onDelete={setDeleteTaskTarget} />
              ))}
            </AnimatePresence>
            {!loading && columns.overdue.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 opacity-20">
                <CheckCircle2 className="w-12 h-12 text-slate-400" />
                <p className="mt-2 text-xs font-bold uppercase tracking-widest text-slate-400">All caught up</p>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between px-2">
            <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400 flex items-center gap-2">
              <Clock className="w-4 h-4" />
              Due Today
            </h3>
            <span className="bg-amber-400/10 text-amber-400 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-400/20">
              {columns.today.length}
            </span>
          </div>
          <div className="flex flex-col gap-4 min-h-[200px] p-2 rounded-3xl bg-amber-400/5 border border-amber-400/10">
            <AnimatePresence mode="popLayout">
              {columns.today.map(task => (
                <TaskCard key={task.id} task={task} onComplete={handleComplete} onDelete={setDeleteTaskTarget} />
              ))}
            </AnimatePresence>
            {!loading && columns.today.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 opacity-20">
                <Clock className="w-12 h-12 text-slate-400" />
                <p className="mt-2 text-xs font-bold uppercase tracking-widest text-slate-400">Nothing today</p>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between px-2">
            <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-indigo-400 flex items-center gap-2">
              <CalendarClock className="w-4 h-4" />
              Upcoming
            </h3>
            <span className="bg-indigo-400/10 text-indigo-400 text-[10px] font-black px-2 py-0.5 rounded-full border border-indigo-400/20">
              {columns.upcoming.length}
            </span>
          </div>
          <div className="flex flex-col gap-4 min-h-[200px] p-2 rounded-3xl bg-indigo-500/5 border border-indigo-500/10">
            <AnimatePresence mode="popLayout">
              {columns.upcoming.map(task => (
                <TaskCard key={task.id} task={task} onComplete={handleComplete} onDelete={setDeleteTaskTarget} />
              ))}
            </AnimatePresence>
            {!loading && columns.upcoming.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 opacity-20">
                <CalendarClock className="w-12 h-12 text-slate-400" />
                <p className="mt-2 text-xs font-bold uppercase tracking-widest text-slate-400">Clean slate</p>
              </div>
            )}
          </div>
        </div>
      </div>

      <AddTaskModal 
        isOpen={isModalOpen} 
        onClose={() => setIsModalOpen(false)} 
        onSuccess={fetchTasksData} 
      />

      <ConfirmModal
        isOpen={!!deleteTaskTarget}
        onClose={() => setDeleteTaskTarget(null)}
        onConfirm={handleDelete}
        title="Delete Task"
        message={`Are you sure you want to delete "${deleteTaskTarget?.title}"?`}
      />
    </motion.div>
  );
}
