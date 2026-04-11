import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Target, Plus, Edit2, Trash2, ChevronDown } from 'lucide-react';
import { CreateGoalModal } from '../shared/components/CreateGoalModal';
import { ConfirmModal } from '../shared/components/ui/ConfirmModal';

const GoalCard = ({ goal, isSelected, onClick }) => {
  return (
    <motion.div
      onClick={onClick}
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className={`rounded-2xl p-6 border transition-colors cursor-pointer ${isSelected ? 'border-indigo-500 bg-indigo-500/10' : 'bg-[#060010] border-[#392e4e] hover:border-indigo-500/50'}`}
    >
      <div className="flex justify-between items-start mb-4">
        <div>
          <h3 className="text-xl font-bold text-white">{goal.title}</h3>
          <p className="text-sm text-slate-400">Target: ${goal.target_amount.toLocaleString()}</p>
        </div>
        <div className="bg-indigo-500/20 text-indigo-300 px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap">
          {goal.term_length === 'SHORT_TERM' ? 'Short Term' : 'Long Term'}
        </div>
      </div>
      
      <div className="mb-2 flex justify-between text-sm">
        <span className="text-slate-300">Progress</span>
        <span className="font-semibold text-white">{goal.progress_percentage}%</span>
      </div>
      <div className="w-full bg-slate-700/50 rounded-full h-3 mb-4 overflow-hidden">
        <motion.div 
          className={goal.progress_percentage >= 100 ? "bg-emerald-500 h-3 rounded-full" : "bg-indigo-500 h-3 rounded-full"}
          initial={{ width: 0 }}
          animate={{ width: `${goal.progress_percentage}%` }}
          transition={{ duration: 1, ease: "easeOut" }}
        />
      </div>
      
      <div className="text-sm text-slate-400 flex justify-between">
        <span>Rem: ${parseFloat(goal.remaining_amount).toLocaleString()}</span>
        <span>By {new Date(goal.target_date).toLocaleDateString()}</span>
      </div>
      {goal.original_loan_amount !== null && goal.original_loan_amount !== undefined && goal.goal_type === 'LIABILITY_PAYDOWN' && (
        <div className="text-sm text-slate-500 mt-1 flex justify-between">
          <span>Started at: ${parseFloat(goal.original_loan_amount).toLocaleString()}</span>
        </div>
      )}
      {(goal.linked_item_id || goal.linked_metric) && (
        <div className="mt-4 pt-4 border-t border-[#392e4e] text-xs text-slate-500">
          Linked: {goal.linked_metric ? goal.linked_metric.replace('_', ' ') : goal.linked_item_name}
        </div>
      )}
    </motion.div>
  );
};

export default function Goals() {
  const [goals, setGoals] = useState([]);
  const [termFilter, setTermFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedGoalId, setSelectedGoalId] = useState(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchGoals = async () => {
    try {
      const res = await fetch('http://localhost:8000/api/goals/');
      const data = await res.json();
      setGoals(data);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchGoals();
  }, []);

  const groups = useMemo(() => {
    const uniqueGroups = new Set(goals.map(g => g.group_name).filter(Boolean));
    return ['ALL', ...Array.from(uniqueGroups)];
  }, [goals]);

  const filteredGoals = useMemo(() => {
    return goals.filter(g => {
      const matchTerm = termFilter === 'ALL' || g.term_length === termFilter;
      const matchGroup = groupFilter === 'ALL' || g.group_name === groupFilter;
      return matchTerm && matchGroup;
    });
  }, [goals, termFilter, groupFilter]);

  const activeGoals = filteredGoals.filter(g => g.progress_percentage < 100);
  const completedGoals = filteredGoals.filter(g => g.progress_percentage >= 100);

  const selectedGoalData = selectedGoalId ? goals.find(g => g.id === selectedGoalId) : null;

  const handleDeleteClick = () => {
    if (!selectedGoalId) return;
    setIsDeleteModalOpen(true);
  };

  const confirmDelete = async () => {
    if (!selectedGoalId) return;
    setIsDeleting(true);
    try {
      await fetch(`http://localhost:8000/api/goals/${selectedGoalId}`, { method: 'DELETE' });
      setSelectedGoalId(null);
      fetchGoals();
      setIsDeleteModalOpen(false);
    } catch (err) {
      console.error("Failed to delete goal", err);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      transition={{ duration: 0.3 }}
      className="max-w-7xl mx-auto mt-10 md:mt-24 px-4 pb-20 relative z-10"
    >
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-4xl font-bold tracking-tight text-white flex items-center gap-3">
            <Target className="w-8 h-8 text-indigo-500" />
            Financial Goals
          </h1>
          <p className="text-slate-400 mt-2">Track and achieve your milestones.</p>
        </div>
      </div>

      {goals.length > 0 && (
        <div className="flex flex-col xl:flex-row justify-between items-start gap-4 mb-8">
          {/* Filters styling identical to Holdings.jsx */}
          <div className="flex gap-4 w-full xl:w-auto">
            <div className="relative flex-1 xl:flex-none">
              <select 
                className="w-full bg-[#060010] border border-[#392e4e] text-slate-300 p-3 pl-4 pr-10 rounded-xl focus:outline-none focus:border-indigo-500 transition-colors h-[50px] cursor-pointer appearance-none"
                value={termFilter}
                onChange={(e) => { setTermFilter(e.target.value); setSelectedGoalId(null); }}
              >
                <option value="ALL">All Terms</option>
                <option value="SHORT_TERM">Short Term</option>
                <option value="LONG_TERM">Long Term</option>
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 pointer-events-none" />
            </div>
            
            <div className="relative flex-1 xl:flex-none">
              <select 
                className="w-full bg-[#060010] border border-[#392e4e] text-slate-300 p-3 pl-4 pr-10 rounded-xl focus:outline-none focus:border-indigo-500 transition-colors h-[50px] cursor-pointer appearance-none"
                value={groupFilter}
                onChange={(e) => { setGroupFilter(e.target.value); setSelectedGoalId(null); }}
              >
                <option value="ALL">All Groups</option>
                {groups.filter(g => g !== 'ALL').map(g => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 pointer-events-none" />
            </div>
          </div>

          <div className="flex justify-end items-start gap-4 w-full xl:w-auto overflow-x-auto pb-2 xl:pb-0">
            <div className="flex flex-col items-center gap-2 whitespace-nowrap">
              <div className="flex gap-4">
                <button
                  onClick={handleDeleteClick}
                  disabled={!selectedGoalId}
                  className={`p-3 rounded-xl border transition-all flex items-center gap-2 h-[50px] ${selectedGoalId ? 'bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 border-rose-500/30' : 'bg-slate-800/50 text-slate-500 border-slate-700/50 cursor-not-allowed'}`}
                >
                  <Trash2 className="h-5 w-5" /> Delete Selected
                </button>
                <button
                  onClick={() => setIsModalOpen(true)}
                  disabled={!selectedGoalId}
                  className={`p-3 rounded-xl border transition-all flex items-center gap-2 h-[50px] ${selectedGoalId ? 'bg-amber-500/20 hover:bg-amber-500/40 text-amber-300 border-amber-500/30' : 'bg-slate-800/50 text-slate-500 border-slate-700/50 cursor-not-allowed'}`}
                >
                  <Edit2 className="h-5 w-5" /> Update Selected
                </button>
              </div>
              {!selectedGoalId && (
                <p className="text-xs text-slate-500 text-center mt-1 w-full">Select a goal to update or delete.</p>
              )}
            </div>
            
            <button
              onClick={() => {
                setSelectedGoalId(null);
                setIsModalOpen(true);
              }}
              className="bg-indigo-600/80 hover:bg-indigo-500 text-white p-3 rounded-xl border border-indigo-400/30 shadow-lg shadow-indigo-500/20 transition-all flex items-center gap-2 h-[50px] whitespace-nowrap"
            >
              <Plus className="h-5 w-5" />
              New Goal
            </button>
          </div>
        </div>
      )}

      {goals.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 bg-[#060010] rounded-3xl border border-[#392e4e] mt-12">
          <div className="bg-indigo-500/20 p-6 rounded-full mb-6">
            <Target className="w-16 h-16 text-indigo-400" />
          </div>
          <h2 className="text-2xl font-bold text-white mb-4">No Goals Yet</h2>
          <p className="text-slate-400 text-center max-w-md mb-8">
            Setting clear financial targets increases your chances of reaching them. Start by creating a target balance or debt paydown goal.
          </p>
          <button
            onClick={() => { setSelectedGoalId(null); setIsModalOpen(true); }}
            className="bg-indigo-600 hover:bg-indigo-700 text-white px-8 py-3 rounded-full font-bold transition-all hover:scale-105"
          >
            Create First Goal
          </button>
        </div>
      ) : (
        <div className="space-y-12">
          {activeGoals.length > 0 && (
            <div>
              <h2 className="text-2xl font-bold text-white mb-6 border-b border-[#392e4e] pb-2">Active Goals</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {activeGoals.map(goal => (
                  <GoalCard 
                    key={goal.id} 
                    goal={goal} 
                    isSelected={selectedGoalId === goal.id}
                    onClick={() => setSelectedGoalId(selectedGoalId === goal.id ? null : goal.id)}
                  />
                ))}
              </div>
            </div>
          )}

          {completedGoals.length > 0 && (
            <div>
              <h2 className="text-2xl font-bold text-white mb-6 border-b border-[#392e4e] pb-2 text-emerald-400">Completed Goals</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {completedGoals.map(goal => (
                  <div key={goal.id} className="opacity-75">
                    <GoalCard 
                      goal={goal} 
                      isSelected={selectedGoalId === goal.id}
                      onClick={() => setSelectedGoalId(selectedGoalId === goal.id ? null : goal.id)}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {isModalOpen && (
        <CreateGoalModal 
          isOpen={isModalOpen} 
          onClose={() => setIsModalOpen(false)} 
          onSuccess={() => {
            fetchGoals();
            setSelectedGoalId(null);
          }}
          initialData={selectedGoalData}
        />
      )}

      <ConfirmModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        onConfirm={confirmDelete}
        title="Delete Goal"
        message={`Are you sure you want to permanently delete "${selectedGoalData?.title || 'this goal'}"? This action cannot be undone.`}
        isDeleting={isDeleting}
      />
    </motion.div>
  );
}
