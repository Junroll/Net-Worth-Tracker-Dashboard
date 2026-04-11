import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Loader2 } from 'lucide-react';
import { ValidatedInput } from './ValidatedInput';
import { ValidatedSelect } from './ValidatedSelect';
import { createTask } from '../../lib/api';

export function AddTaskModal({ isOpen, onClose, onSuccess }) {
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    amount: '',
    recurrence: 'ONE_TIME',
    next_due: new Date().toISOString().split('T')[0],
  });

  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFormData({
        title: '',
        description: '',
        amount: '',
        recurrence: 'ONE_TIME',
        next_due: new Date().toISOString().split('T')[0],
      });
      setErrors({});
    }
  }, [isOpen]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const newErrors = {};
    if (!formData.title.trim()) newErrors.title = 'Task title is required.';
    if (!formData.next_due) newErrors.next_due = 'Next due date is required.';

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        title: formData.title,
        description: formData.description || null,
        recurrence: formData.recurrence,
        next_due: `${formData.next_due}T12:00:00Z`
      };

      if (formData.amount) {
        payload.amount = Number(formData.amount);
      }

      await createTask(payload);
      onSuccess?.();
      onClose();
    } catch (err) {
      console.error(err);
      const detail = err.response?.data?.detail;
      const message = typeof detail === 'string' ? detail : 
                      (Array.isArray(detail) ? detail[0]?.msg : null);
      
      setErrors({ api: message || err.response?.data?.message || 'Failed to create task.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    setErrors(prev => ({ ...prev, [name]: undefined, api: undefined }));
  };

  const recurrenceOptions = [
    { value: 'ONE_TIME', label: 'One Time' },
    { value: 'WEEKLY', label: 'Weekly' },
    { value: 'MONTHLY', label: 'Monthly' },
    { value: 'QUARTERLY', label: 'Quarterly' },
    { value: 'YEARLY', label: 'Yearly' }
  ];

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <React.Fragment>
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4">
            <motion.div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={onClose} 
            />
            <motion.div
              className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl z-10"
              initial={{ scale: 0.95, y: 20, opacity: 0 }} animate={{ scale: 1, y: 0, opacity: 1 }} exit={{ scale: 0.95, y: 20, opacity: 0 }}
            >
              <button 
                onClick={onClose} 
                className="absolute top-4 right-4 p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-full transition-colors"
                type="button"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="mb-6 pr-8">
                <h3 className="text-xl font-semibold text-white">Add Task</h3>
                <p className="text-sm text-slate-400 mt-1">Schedule a new financial task.</p>
              </div>

              {errors.api && (
                <div className="mb-4 p-3 bg-red-500/10 border border-red-500/20 text-red-400 text-sm rounded-lg flex items-center gap-2">
                  <span>{errors.api}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <ValidatedInput
                  label="Title"
                  name="title"
                  value={formData.title}
                  onChange={handleChange}
                  error={errors.title}
                  placeholder="e.g. Pay Internet Bill"
                  required
                />

                <ValidatedInput
                  label="Description"
                  name="description"
                  value={formData.description}
                  onChange={handleChange}
                  error={errors.description}
                  placeholder="Optional details..."
                />

                <div className="grid grid-cols-2 gap-4">
                  <ValidatedInput
                    label="Amount ($)"
                    name="amount"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={formData.amount}
                    onChange={handleChange}
                    error={errors.amount}
                  />

                  <ValidatedSelect
                    label="Recurrence"
                    name="recurrence"
                    value={formData.recurrence}
                    onChange={handleChange}
                    options={recurrenceOptions}
                    error={errors.recurrence}
                  />
                </div>

                <ValidatedInput
                  label="Next Due Date"
                  name="next_due"
                  type="date"
                  value={formData.next_due}
                  onChange={handleChange}
                  error={errors.next_due}
                  required
                />

                <div className="pt-4 mt-6 border-t border-slate-800 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-sm text-slate-300 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-500 shadow-md shadow-blue-900/20 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    Add Task
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        </React.Fragment>
      )}
    </AnimatePresence>,
    document.body
  );
}
