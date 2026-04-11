import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, Target, TrendingDown, Loader2 } from 'lucide-react';
import Stepper, { Step } from './ui/Stepper';
import { ValidatedInput } from './ui/ValidatedInput';
import { ValidatedSelect } from './ui/ValidatedSelect';

const TERM_LENGTHS = [
  { value: 'SHORT_TERM', label: 'Short Term Goal' },
  { value: 'LONG_TERM', label: 'Long Term Goal' }
];

export function CreateGoalModal({ isOpen, onClose, onSuccess, initialData = null }) {
  const isEditing = !!initialData;

  const [formData, setFormData] = useState({
    goal_type: '',
    title: '',
    target_amount: '',
    target_date: '',
    term_length: '',
    group_name: '',
    linked_item_id: '',
    linked_metric: ''
  });

  const [ledgerItems, setLedgerItems] = useState([]);
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      if (initialData) {
        setFormData({
          goal_type: initialData.goal_type || '',
          title: initialData.title || '',
          target_amount: initialData.target_amount ? initialData.target_amount.toString() : '',
          target_date: initialData.target_date ? initialData.target_date.split('T')[0] : '',
          term_length: initialData.term_length || '',
          group_name: initialData.group_name || '',
          linked_item_id: initialData.linked_item_id ? initialData.linked_item_id.toString() : '',
          linked_metric: initialData.linked_metric || ''
        });
      } else {
        setFormData({
          goal_type: '', title: '', target_amount: '', target_date: '', term_length: '', group_name: '', linked_item_id: '', linked_metric: ''
        });
      }
      setErrors({});
      fetch('http://localhost:8000/api/ledger/')
        .then(res => res.json())
        .then(data => setLedgerItems(data))
        .catch(err => console.error('Failed to load ledger items', err));
    }
  }, [isOpen, initialData]);

  const ledgerOptions = ledgerItems.map(item => ({
    value: item.id.toString(),
    label: `${item.name} ($${item.value.toLocaleString()})`
  }));
  
  ledgerOptions.unshift(
    { value: '', label: 'No Link (Track Manually)' },
    { value: 'METRIC:TOTAL_ASSETS', label: 'Global: Total Assets' },
    { value: 'METRIC:TOTAL_LIABILITIES', label: 'Global: Total Liabilities' },
    { value: 'METRIC:NET_WORTH', label: 'Global: Net Worth' }
  );

  const combinedLinkValue = formData.linked_metric 
    ? `METRIC:${formData.linked_metric}` 
    : (formData.linked_item_id ? formData.linked_item_id.toString() : '');

  const handleLinkChange = (val) => {
    if (val.startsWith('METRIC:')) {
      setFormData(p => ({ ...p, linked_metric: val.replace('METRIC:', ''), linked_item_id: '' }));
    } else {
      setFormData(p => ({ ...p, linked_metric: '', linked_item_id: val }));
    }
  };

  const validateStep = (step) => {
    const newErrors = {};
    if (step === 1) {
      if (!formData.goal_type) newErrors.goal_type = 'Please select a goal type.';
    } else if (step === 2) {
      if (!formData.title.trim()) newErrors.title = 'Title is required.';
      if (!formData.target_amount || Number(formData.target_amount) <= 0) newErrors.target_amount = 'Valid target amount is required.';
      if (!formData.target_date) newErrors.target_date = 'Target date is required.';
      if (!formData.term_length) newErrors.term_length = 'Term length is required.';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleComplete = async () => {
    if (!validateStep(3)) return;

    setIsSubmitting(true);
    try {
      const payload = {
        title: formData.title,
        goal_type: formData.goal_type,
        term_length: formData.term_length,
        group_name: formData.group_name || null,
        target_amount: Number(formData.target_amount),
        target_date: new Date(formData.target_date).toISOString(),
        linked_item_id: formData.linked_item_id ? Number(formData.linked_item_id) : null,
        linked_metric: formData.linked_metric || null
      };

      const url = isEditing 
        ? `http://localhost:8000/api/goals/${initialData.id}` 
        : 'http://localhost:8000/api/goals/';
      
      const method = isEditing ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
      
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.detail || `Failed to ${isEditing ? 'update' : 'create'} goal`);
      }

      onSuccess?.();
      onClose();
    } catch (err) {
      console.error(err);
      setErrors({ api: err.message || 'Failed to add item.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0" onClick={onClose} />

          <motion.div
            className="relative w-full max-w-2xl"
            initial={{ scale: 0.95, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.95, y: 20 }}
          >
            <button
              onClick={onClose}
              className="absolute top-4 right-4 z-[99] p-2 text-slate-400 hover:text-white hover:bg-slate-800/60 rounded-full transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div>
              <Stepper
                initialStep={isEditing ? 2 : 1}
                onValidateStep={validateStep}
                onFinalStepCompleted={handleComplete}
                backButtonText="Back"
                nextButtonText={isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : (isEditing ? "Update" : "Continue")}
                nextButtonProps={{ disabled: isSubmitting }}
                stepCircleContainerClassName="bg-[#060010] border border-[#392e4e]"
                renderStepIndicator={({ step, currentStep }) => {
                  const isActive = step === currentStep;
                  const isComplete = step < currentStep;
                  return (
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium transition-colors ${isActive ? 'bg-indigo-500 text-white' :
                      isComplete ? 'bg-emerald-500 text-white' : 'bg-slate-800 text-slate-400'
                      }`}>
                      {step}
                    </div>
                  );
                }}
              >
                {errors.api && (
                  <div className="mx-8 mt-6 p-3 bg-red-500/10 border border-red-500/50 rounded-lg text-red-400 text-sm text-center">
                    {errors.api}
                  </div>
                )}
                
                {/* Step 1: Goal Type */}
                <Step>
                  <div className="py-6">
                    <h2 className="text-2xl font-bold text-white mb-2">{isEditing ? 'Update Goal Type' : 'What kind of goal is this?'}</h2>
                    <p className="text-slate-400 mb-8">Select whether you are saving up for an asset or paying down a liability.</p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <button
                        onClick={() => { setFormData(prev => ({ ...prev, goal_type: 'TARGET_BALANCE' })); setErrors({}); }}
                        className={`p-6 rounded-2xl border-2 transition-all flex flex-col items-center justify-center gap-3 ${formData.goal_type === 'TARGET_BALANCE'
                          ? 'bg-emerald-500/10 border-emerald-500 shadow-[0_0_20px_rgba(16,185,129,0.15)]'
                          : 'bg-[#060010] border-[#392e4e] hover:border-slate-600'
                          }`}
                      >
                        <div className={`p-3 rounded-full ${formData.goal_type === 'TARGET_BALANCE' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-700 text-slate-300'}`}>
                          <Target className="w-8 h-8" />
                        </div>
                        <span className={`text-lg font-bold ${formData.goal_type === 'TARGET_BALANCE' ? 'text-emerald-400' : 'text-slate-300'}`}>Target Balance</span>
                      </button>

                      <button
                        onClick={() => { setFormData(prev => ({ ...prev, goal_type: 'LIABILITY_PAYDOWN' })); setErrors({}); }}
                        className={`p-6 rounded-2xl border-2 transition-all flex flex-col items-center justify-center gap-3 ${formData.goal_type === 'LIABILITY_PAYDOWN'
                          ? 'bg-rose-500/10 border-rose-500 shadow-[0_0_20px_rgba(244,63,94,0.15)]'
                          : 'bg-[#060010] border-[#392e4e] hover:border-slate-600'
                          }`}
                      >
                        <div className={`p-3 rounded-full ${formData.goal_type === 'LIABILITY_PAYDOWN' ? 'bg-rose-500/20 text-rose-400' : 'bg-slate-700 text-slate-300'}`}>
                          <TrendingDown className="w-8 h-8" />
                        </div>
                        <span className={`text-lg font-bold ${formData.goal_type === 'LIABILITY_PAYDOWN' ? 'text-rose-400' : 'text-slate-300'}`}>Liability Paydown</span>
                      </button>
                    </div>
                    {errors.goal_type && <p className="text-red-500 mt-4 text-center">{errors.goal_type}</p>}
                  </div>
                </Step>

                {/* Step 2: Core Details */}
                <Step>
                  <div className="py-6 max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar">
                    <h2 className="text-2xl font-bold text-white mb-6">Goal Details</h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4">
                      
                      <div className="col-span-1 md:col-span-2">
                        <ValidatedInput
                          label="Goal Title"
                          required
                          placeholder="e.g., Hawaii Vacation Fund"
                          value={formData.title}
                          onChange={(val) => { setFormData(p => ({ ...p, title: val })); setErrors(p => ({ ...p, title: null })); }}
                          error={errors.title}
                        />
                      </div>
                      
                      <div className="col-span-1 md:col-span-2 relative">
                        <div className="absolute left-4 top-[37px] text-slate-400 font-bold">$</div>
                        <ValidatedInput
                          label="Target Amount"
                          required
                          type="number"
                          placeholder="0.00"
                          className="w-full bg-[#060010] border border-[#392e4e] rounded-xl px-4 py-3 pl-8 text-white placeholder-slate-500 focus:outline-none focus:ring-2 transition-all shadow-inner focus:border-indigo-500 focus:ring-indigo-500/20 disabled:opacity-50"
                          value={formData.target_amount}
                          onChange={(val) => { setFormData(p => ({ ...p, target_amount: val })); setErrors(p => ({ ...p, target_amount: null })); }}
                          error={errors.target_amount}
                        />
                      </div>

                      <ValidatedInput 
                        label="Target Date" 
                        required 
                        type="date" 
                        value={formData.target_date} 
                        onChange={(val) => { setFormData(p => ({ ...p, target_date: val })); setErrors(p => ({ ...p, target_date: null })) }} 
                        error={errors.target_date} 
                      />

                      <ValidatedSelect
                        label="Term Length"
                        required
                        value={formData.term_length}
                        onChange={(val) => { setFormData(p => ({ ...p, term_length: val })); setErrors(p => ({ ...p, term_length: null })); }}
                        error={errors.term_length}
                        options={TERM_LENGTHS}
                      />

                      <div className="col-span-1 md:col-span-2">
                        <ValidatedInput
                          label="Group Name (Optional)"
                          placeholder="e.g., Travel, Debt Free"
                          value={formData.group_name}
                          onChange={(val) => { setFormData(p => ({ ...p, group_name: val })); }}
                        />
                      </div>

                    </div>
                  </div>
                </Step>

                {/* Step 3: Asset Linking */}
                <Step>
                  <div className="py-6">
                    <h2 className="text-2xl font-bold text-white mb-2">Link to Account or Metric</h2>
                    <p className="text-slate-400 mb-8">Automatically track progress by linking an existing item or global metric.</p>

                    <ValidatedSelect
                      label="Linked Item or Metric"
                      value={combinedLinkValue}
                      onChange={handleLinkChange}
                      options={ledgerOptions}
                    />
                  </div>
                </Step>

              </Stepper>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
