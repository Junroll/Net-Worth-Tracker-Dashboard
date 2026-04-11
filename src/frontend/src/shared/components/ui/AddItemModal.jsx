import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, WalletCards, TrendingDown, Loader2, ChevronDown } from 'lucide-react';
import Stepper, { Step } from './Stepper';
import { ValidatedInput } from './ValidatedInput';
import { ValidatedSelect } from './ValidatedSelect';
import { addLedgerItem, updateLedgerItem, useAccounts, createAccount } from '../../lib/api';

// Schema definitions for mapping
const CATEGORIES = {
  asset: [
    { value: 'CASH_CHECKING', label: 'Checking Account' },
    { value: 'CASH_SAVINGS', label: 'Savings Account' },
    { value: 'REAL_ESTATE', label: 'Real Estate' },
    { value: 'EQUITY', label: 'Equities' },
    { value: 'CRYPTO', label: 'Crypto' },
    { value: 'CUSTOM_ASSET', label: 'Other Asset' }
  ],
  liability: [
    { value: 'MORTGAGE', label: 'Mortgage' },
    { value: 'AUTO_LOAN', label: 'Car Loan' },
    { value: 'CREDIT_CARD', label: 'Credit Card' },
    { value: 'CUSTOM_LIABILITY', label: 'Other Liability' }
  ]
};

export function AddItemModal({ isOpen, onClose, onSuccess, initialData = null, existingItems = [], allowDuplicates = false }) {
  const isEditing = !!initialData;

  const [formData, setFormData] = useState({
    name: '',
    value: '',
    baseType: '', // 'asset' or 'liability'
    category: '',
    // Dynamic fields
    institution: '',
    apy: '',
    address: '',
    property_tax_annual: '',
    ticker: '',
    holdings: '',
    purchase_price: '',
    date_purchased: '',
    interest_rate: '',
    original_loan_amount: '',
    monthly_payment: '',
    interest_rate_apr: '',
    account_selection: ''
  });

  const { accounts, refreshAccounts } = useAccounts();
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAccountDropdownOpen, setIsAccountDropdownOpen] = useState(false);

  const filteredAccounts = accounts?.filter(acc => acc.name.toLowerCase().includes(formData.account_selection.toLowerCase())) || [];

  useEffect(() => {
    if ((formData.category === 'EQUITY' || formData.category === 'CRYPTO') && formData.purchase_price && formData.holdings) {
      setFormData(prev => ({
        ...prev,
        value: (Number(prev.purchase_price) * Number(prev.holdings)).toFixed(2)
      }));
    }
  }, [formData.purchase_price, formData.holdings, formData.category]);

  // Reset form when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      refreshAccounts();
      if (initialData) {
        setFormData({
        name: initialData.name || '',
        value: initialData.current_value || '',
        baseType: initialData.is_liability ? 'liability' : 'asset',
        category: initialData.category || '',
        institution: initialData.attributes?.institution || '',
        apy: initialData.attributes?.apy || '',
        address: initialData.attributes?.address || '',
        property_tax_annual: initialData.attributes?.property_tax_annual || '',
        ticker: initialData.attributes?.ticker || '',
        holdings: initialData.attributes?.holdings || '',
        purchase_price: initialData.attributes?.purchase_price || '',
        date_purchased: initialData.attributes?.date_purchased || '',
        interest_rate: initialData.attributes?.interest_rate || '',
        original_loan_amount: initialData.attributes?.original_loan_amount || '',
        monthly_payment: initialData.attributes?.monthly_payment || '',
        interest_rate_apr: initialData.attributes?.interest_rate_apr || '',
        account_selection: accounts?.find(a => a.id === initialData.attributes?.account_id)?.name || ''
      });
      setErrors({});
      }
    } else if (!isOpen) {
      setFormData({
        name: '', value: '', baseType: '', category: '', institution: '', apy: '', address: '', property_tax_annual: '', ticker: '', holdings: '', purchase_price: '', date_purchased: '', interest_rate: '', original_loan_amount: '', monthly_payment: '', interest_rate_apr: '', account_selection: ''
      });
      setErrors({});
    }
  }, [isOpen, initialData]);

  const validateStep = (step) => {
    const newErrors = {};
    if (step === 1) {
      if (!formData.baseType) newErrors.baseType = 'Please select a type.';
    } else if (step === 2) {
      if (!formData.category) newErrors.category = 'Please select a category.';
    } else if (step === 3) {
      if (formData.date_purchased) {
        const [year, month, day] = formData.date_purchased.split('-');
        const selectedDate = new Date(year, month - 1, day);
        const today = new Date();
        today.setHours(23, 59, 59, 999);
        if (selectedDate > today) {
          newErrors.date_purchased = 'Date cannot be in the future.';
        }
      }

      if (!formData.name.trim()) {
        newErrors.name = 'Name is required.';
      } else {
        const isDuplicateName = !allowDuplicates && existingItems.some(item => 
          item.name.toLowerCase() === formData.name.trim().toLowerCase() && 
          (!isEditing || item.id !== initialData.id)
        );
        if (isDuplicateName) newErrors.name = 'Item already exists.';
      }
      
      if (!formData.value || Number(formData.value) <= 0) newErrors.value = 'Valid amount is required.';

      // Category specific
      switch (formData.category) {
        case 'REAL_ESTATE':
          if (!formData.address.trim()) {
            newErrors.address = 'Address is required.';
          } else {
            const isDuplicateAddress = !allowDuplicates && existingItems.some(item => 
              item.attributes?.address?.toLowerCase() === formData.address.trim().toLowerCase() && 
              (!isEditing || item.id !== initialData.id)
            );
            if (isDuplicateAddress) newErrors.address = 'Item already exists.';
          }
          break;
        case 'EQUITY':
        case 'CRYPTO':
          if (!formData.ticker) {
            newErrors.ticker = 'Ticker is required.';
          } else {
            const isDuplicateTicker = !allowDuplicates && existingItems.some(item => 
              item.attributes?.ticker?.toLowerCase() === formData.ticker.trim().toLowerCase() && 
              // Need to allow same ticker in different accounts even if allowDuplicates is false?
              // The Setting says "Allow Duplicate Line Items". If false, we strictly enforce it globally.
              (!isEditing || item.id !== initialData.id)
            );
            if (isDuplicateTicker) newErrors.ticker = 'Item already exists.';
          }
          if (!formData.holdings) newErrors.holdings = formData.category === 'CRYPTO' ? 'Quantity is required.' : 'Holdings is required.';
          if (!formData.purchase_price) newErrors.purchase_price = 'Purchase price is required.';
          if (!formData.date_purchased) newErrors.date_purchased = 'Purchase date is required.';
          break;
        case 'MORTGAGE':
        case 'AUTO_LOAN':
          if (!formData.interest_rate) newErrors.interest_rate = 'Interest rate is required.';
          if (!formData.original_loan_amount) newErrors.original_loan_amount = 'Original loan amount is required.';
          break;
        case 'CREDIT_CARD':
          if (!formData.interest_rate_apr) newErrors.interest_rate_apr = 'APR is required.';
          break;
      }
    }

    setErrors(newErrors);

    if (Object.keys(newErrors).length > 0) {
      return false;
    }
    return true;
  };

  const handleStepChange = (newStep, currentStep, proceed) => {
    // Only validate if moving forward
    if (newStep > currentStep) {
      if (validateStep(currentStep)) {
        proceed();
      }
    } else {
      // If going backwards from step 2 to 1 and changing baseType, we should clear category
      proceed();
    }
  };

  const handleComplete = async () => {
    if (!validateStep(3)) return;

    setIsSubmitting(true);
    try {
      const payload = {
        name: formData.name,
        value: Number(formData.value),
        is_liability: formData.baseType === 'liability',
        attributes: {
          type: formData.category,
        }
      };

      if (['CASH_CHECKING', 'CASH_SAVINGS'].includes(formData.category)) {
        if (formData.institution) payload.attributes.institution = formData.institution;
        if (formData.apy) payload.attributes.apy = Number(formData.apy);
      } else if (formData.category === 'REAL_ESTATE') {
        payload.attributes.address = formData.address;
        if (formData.property_tax_annual) payload.attributes.property_tax_annual = Number(formData.property_tax_annual);
      } else if (formData.category === 'EQUITY' || formData.category === 'CRYPTO') {
        payload.attributes.ticker = formData.ticker;
        payload.attributes.holdings = Number(formData.holdings);
        payload.attributes.purchase_price = Number(formData.purchase_price);
        payload.attributes.date_purchased = formData.date_purchased;

        if (formData.account_selection && formData.account_selection.trim().toLowerCase() !== 'uncategorized') {
          const accName = formData.account_selection.trim();
          const existingAcc = accounts.find(a => a.name.toLowerCase() === accName.toLowerCase());
          if (existingAcc) {
            payload.attributes.account_id = existingAcc.id;
          } else {
            // Create new account
            const newAccParams = { name: accName, type: formData.category === 'EQUITY' ? 'BROKERAGE' : 'CRYPTO_WALLET' };
            const newAcc = await createAccount(newAccParams);
            payload.attributes.account_id = newAcc.id;
            refreshAccounts();
          }
        } else {
          payload.attributes.account_id = null; // Uncategorized
        }
      } else if (formData.category === 'MORTGAGE' || formData.category === 'AUTO_LOAN') {
        payload.attributes.interest_rate = Number(formData.interest_rate);
        payload.attributes.original_loan_amount = Number(formData.original_loan_amount);
        if (formData.monthly_payment) payload.attributes.monthly_payment = Number(formData.monthly_payment);
      } else if (formData.category === 'CREDIT_CARD') {
        payload.attributes.interest_rate_apr = Number(formData.interest_rate_apr);
        if (formData.monthly_payment) payload.attributes.monthly_payment = Number(formData.monthly_payment);
      } else if (['CUSTOM_ASSET', 'CUSTOM_LIABILITY'].includes(formData.category)) {
        payload.attributes.metadata = {};
      }

      if (formData.category !== 'EQUITY' && formData.category !== 'CRYPTO' && formData.date_purchased) {
        payload.attributes.date_purchased = formData.date_purchased;
      }

      if (isEditing) {
        await updateLedgerItem(initialData.id, payload);
      } else {
        await addLedgerItem(payload);
      }
      onSuccess?.();
      // Allow the Stepper's success animation to play before closing
      setTimeout(onClose, 1500);
    } catch (err) {
      console.error(err);
      setErrors({ api: err.response?.data?.detail?.[0]?.msg || err.response?.data?.detail || `Failed to ${isEditing ? 'update' : 'add'} item.` });
      throw err; // Notify stepper of failure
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
            className="relative w-full max-w-2xl w-full"
            initial={{ scale: 0.95, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.95, y: 20 }}
          >
            {/* Close button */}
            <button
              onClick={onClose}
              className="absolute top-4 right-4 z-[99] p-2 text-slate-400 hover:text-white hover:bg-slate-800/60 rounded-full transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div>
              {errors.api && (
                <div className="mx-8 mt-6 p-3 bg-red-500/10 border border-red-500/50 rounded-lg text-red-400 text-sm text-center">
                  {errors.api}
                </div>
              )}
              <Stepper
                initialStep={1}
                onValidateStep={validateStep}
                onFinalStepCompleted={handleComplete}
                backButtonText="Back"
                nextButtonText={isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : "Continue"}
                nextButtonProps={{ disabled: isSubmitting }}
                stepCircleContainerClassName="bg-slate-900/90 border border-slate-800"
                renderStepIndicator={({ step, currentStep, onStepClick }) => {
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
                {/* Step 1: Base Type */}
                <Step>
                  <div className="py-6">
                    <h2 className="text-2xl font-bold text-white mb-2">{isEditing ? 'What are you updating?' : 'What are you adding?'}</h2>
                    <p className="text-slate-400 mb-8">{isEditing ? 'Modify whether this item...' : 'Select whether this item adds to or detracts from your net worth.'}</p>

                    <div className="grid grid-cols-2 gap-4">
                      <button
                        onClick={() => { setFormData(prev => ({ ...prev, baseType: 'asset', category: prev.baseType === 'asset' ? prev.category : '' })); setErrors({}); }}
                        className={`p-6 rounded-2xl border-2 transition-all flex flex-col items-center justify-center gap-3 ${formData.baseType === 'asset'
                          ? 'bg-emerald-500/10 border-emerald-500 shadow-[0_0_20px_rgba(16,185,129,0.15)]'
                          : 'bg-slate-800/50 border-slate-700/50 hover:border-slate-600'
                          }`}
                      >
                        <div className={`p-3 rounded-full ${formData.baseType === 'asset' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-700 text-slate-300'}`}>
                          <WalletCards className="w-8 h-8" />
                        </div>
                        <span className={`text-lg font-bold ${formData.baseType === 'asset' ? 'text-emerald-400' : 'text-slate-300'}`}>Asset</span>
                      </button>

                      <button
                        onClick={() => { setFormData(prev => ({ ...prev, baseType: 'liability', category: prev.baseType === 'liability' ? prev.category : '' })); setErrors({}); }}
                        className={`p-6 rounded-2xl border-2 transition-all flex flex-col items-center justify-center gap-3 ${formData.baseType === 'liability'
                          ? 'bg-rose-500/10 border-rose-500 shadow-[0_0_20px_rgba(244,63,94,0.15)]'
                          : 'bg-slate-800/50 border-slate-700/50 hover:border-slate-600'
                          }`}
                      >
                        <div className={`p-3 rounded-full ${formData.baseType === 'liability' ? 'bg-rose-500/20 text-rose-400' : 'bg-slate-700 text-slate-300'}`}>
                          <TrendingDown className="w-8 h-8" />
                        </div>
                        <span className={`text-lg font-bold ${formData.baseType === 'liability' ? 'text-rose-400' : 'text-slate-300'}`}>Liability</span>
                      </button>
                    </div>
                    {errors.baseType && <p className="text-red-500 mt-4 text-center">{errors.baseType}</p>}
                  </div>
                </Step>

                {/* Step 2: Category */}
                <Step>
                  <div className="py-6">
                    <h2 className="text-2xl font-bold text-white mb-2">{isEditing ? 'Update Category' : 'Select a Category'}</h2>
                    <p className="text-slate-400 mb-8">This determines what specific details we need to collect.</p>

                    <ValidatedSelect
                      label="Account Category"
                      required
                      value={formData.category}
                      onChange={(val) => { setFormData(prev => ({ ...prev, category: val })); setErrors(prev => ({ ...prev, category: null })); }}
                      error={errors.category}
                      options={formData.baseType ? CATEGORIES[formData.baseType] : []}
                    />
                  </div>
                </Step>

                {/* Step 3: Details */}
                <Step>
                  <div className="py-6 max-h-[75vh] overflow-y-auto pr-2 custom-scrollbar">
                    <h2 className="text-2xl font-bold text-white mb-6">{isEditing ? 'Update Details' : 'Enter Details'}</h2>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4">
                      <div className="col-span-1 md:col-span-2">
                        <ValidatedInput
                          label={`${formData.baseType === 'asset' ? 'Asset' : 'Liability'} Name`}
                          required
                          placeholder="e.g., Chase Checking, Home Mortgage"
                          value={formData.name}
                          onChange={(val) => { setFormData(prev => ({ ...prev, name: val })); setErrors(prev => ({ ...prev, name: null })); }}
                          error={errors.name}
                        />
                      </div>

                      {formData.category !== 'EQUITY' && formData.category !== 'CRYPTO' ? (
                        <div className="col-span-1 md:col-span-2 relative">
                          <div className="absolute left-4 top-[37px] text-slate-400 font-bold">$</div>
                          <ValidatedInput
                            label={['CASH_CHECKING', 'CASH_SAVINGS'].includes(formData.category) ? (isEditing ? 'Current Balance' : 'Initial Balance') : 'Current Value'}
                            required
                            type="number"
                            placeholder="0.00"
                            className="w-full bg-slate-900 border rounded-xl px-4 py-3 pl-8 text-white placeholder-slate-500 focus:outline-none focus:ring-2 transition-all shadow-inner border-slate-700/50 focus:border-indigo-500 focus:ring-indigo-500/20 disabled:opacity-50"
                            value={formData.value}
                            disabled={formData.category === 'EQUITY' || formData.category === 'CRYPTO' || (isEditing && ['CASH_CHECKING', 'CASH_SAVINGS'].includes(formData.category))}
                            onChange={(val) => { setFormData(prev => ({ ...prev, value: val })); setErrors(prev => ({ ...prev, value: null })); }}
                            error={errors.value}
                            info={isEditing && ['CASH_CHECKING', 'CASH_SAVINGS'].includes(formData.category) 
                              ? "To adjust the balance of a bank account, please use the 'Deposit / Withdraw' tools on the main Holdings dashboard." 
                              : ['CASH_CHECKING', 'CASH_SAVINGS'].includes(formData.category) 
                                ? "Enter your starting balance. You can enter your first ever deposit to recreate your full history, or simply enter your current balance now to track future changes."
                                : null}
                          />
                        </div>
                      ) : (
                        <div className="col-span-1 md:col-span-2 relative">
                          <div className="absolute left-4 top-[37px] text-slate-400 font-bold">$</div>
                          <ValidatedInput
                            label="Purchase Price"
                            required
                            type="number"
                            placeholder="0.00"
                            className="w-full bg-slate-900 border rounded-xl px-4 py-3 pl-8 text-white placeholder-slate-500 focus:outline-none focus:ring-2 transition-all shadow-inner border-slate-700/50 focus:border-indigo-500 focus:ring-indigo-500/20 "
                            value={formData.purchase_price}
                            onChange={(val) => { setFormData(prev => ({ ...prev, purchase_price: val })); setErrors(prev => ({ ...prev, purchase_price: null })); }}
                            error={errors.purchase_price}
                          />
                        </div>
                      )}

                      {/* Dynamic Fields */}
                      {['CASH_CHECKING', 'CASH_SAVINGS'].includes(formData.category) && (
                        <>
                          <ValidatedInput label="Institution (Optional)" placeholder="e.g., Chase" value={formData.institution} onChange={(val) => setFormData(p => ({ ...p, institution: val }))} />
                          <ValidatedInput label="APY % (Optional)" type="number" placeholder="2.5" value={formData.apy} onChange={(val) => setFormData(p => ({ ...p, apy: val }))} />
                        </>
                      )}

                      {formData.category === 'REAL_ESTATE' && (
                        <>
                          <div className="col-span-1 md:col-span-2">
                            <ValidatedInput label="Property Address" required placeholder="123 Main St, City, ST" value={formData.address} onChange={(val) => { setFormData(p => ({ ...p, address: val })); setErrors(p => ({ ...p, address: null })); }} error={errors.address} />
                          </div>
                          <ValidatedInput label="Annual Property Tax (Optional)" type="number" placeholder="4500" value={formData.property_tax_annual} onChange={(val) => setFormData(p => ({ ...p, property_tax_annual: val }))} info="Providing your expected annual property tax enables enhanced portfolio analytics and forecasting." tooltipPosition="left" />
                        </>
                      )}

                      {(formData.category === 'EQUITY' || formData.category === 'CRYPTO') && (
                        <>
                          <div className="col-span-1 md:col-span-2 mb-4 relative z-50">
                            <label className="block text-sm font-medium text-slate-300 mb-1 flex items-center gap-1">
                              Account Assignment (Optional)
                            </label>
                            <div className="relative">
                              <input 
                                type="text"
                                value={formData.account_selection}
                                onChange={(e) => {
                                  setFormData(p => ({ ...p, account_selection: e.target.value }));
                                  setIsAccountDropdownOpen(true);
                                }}
                                onFocus={() => setIsAccountDropdownOpen(true)}
                                onBlur={() => setTimeout(() => setIsAccountDropdownOpen(false), 150)}
                                placeholder="Select or type to create new..."
                                className="w-full bg-slate-900 border rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 border-slate-700/50 focus:border-indigo-500 transition-all shadow-inner [color-scheme:dark]"
                              />
                              <ChevronDown className={`absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 transition-transform pointer-events-none ${isAccountDropdownOpen ? 'rotate-180' : ''}`} />
                            </div>
                            
                            <AnimatePresence>
                              {isAccountDropdownOpen && (
                                <motion.div
                                  initial={{ opacity: 0, y: -10 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, y: -10 }}
                                  className="absolute top-[82px] left-0 w-full bg-slate-800 border border-slate-700/80 rounded-xl shadow-[0_10px_40px_-10px_rgba(0,0,0,0.5)] overflow-hidden max-h-60 overflow-y-auto custom-scrollbar z-50 divide-y divide-slate-700/50"
                                >
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => {
                                      setFormData(p => ({ ...p, account_selection: 'Uncategorized' }));
                                      setIsAccountDropdownOpen(false);
                                    }}
                                    className="w-full text-left px-4 py-3 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
                                  >
                                    Uncategorized
                                  </button>
                                  {filteredAccounts.map(acc => (
                                    <button
                                      key={acc.id}
                                      type="button"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => {
                                        setFormData(p => ({ ...p, account_selection: acc.name }));
                                        setIsAccountDropdownOpen(false);
                                      }}
                                      className="w-full text-left px-4 py-3 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
                                    >
                                      {acc.name}
                                    </button>
                                  ))}
                                  {formData.account_selection && !filteredAccounts.some(a => a.name.toLowerCase() === formData.account_selection.trim().toLowerCase()) && formData.account_selection.toLowerCase() !== 'uncategorized' && (
                                    <div className="px-4 py-3 text-slate-400 italic bg-slate-800/80">
                                      Create new account: <span className="font-semibold text-white">"{formData.account_selection}"</span>
                                    </div>
                                  )}
                                </motion.div>
                              )}
                            </AnimatePresence>
                            <p className="text-xs text-slate-500 mt-1.5 pl-1">Group assets together. If the name doesn't exist, we'll create it.</p>
                          </div>
                          
                          <ValidatedInput label="Ticker" required placeholder={formData.category === 'CRYPTO' ? "e.g., BTC" : "e.g., VOO"} value={formData.ticker} onChange={(val) => { setFormData(p => ({ ...p, ticker: val })); setErrors(p => ({ ...p, ticker: null })); }} error={errors.ticker} />
                          <ValidatedInput label={formData.category === 'CRYPTO' ? "Quantity" : "Number of Shares"} required type="number" placeholder="10.5" value={formData.holdings} onChange={(val) => { setFormData(p => ({ ...p, holdings: val })); setErrors(p => ({ ...p, holdings: null })) }} error={errors.holdings} />

                          <ValidatedInput label="Date Purchased" required type="date" value={formData.date_purchased} onChange={(val) => { setFormData(p => ({ ...p, date_purchased: val })); setErrors(p => ({ ...p, date_purchased: null })) }} error={errors.date_purchased} />
                        </>
                      )}

                      {(formData.category === 'MORTGAGE' || formData.category === 'AUTO_LOAN') && (
                        <>
                          <ValidatedInput label="Interest Rate %" required type="number" placeholder="4.25" value={formData.interest_rate} onChange={(val) => { setFormData(p => ({ ...p, interest_rate: val })); setErrors(p => ({ ...p, interest_rate: null })); }} error={errors.interest_rate} />
                          <ValidatedInput label="Original Loan Amount" required type="number" placeholder={formData.category === 'AUTO_LOAN' ? '35000' : '350000'} value={formData.original_loan_amount} onChange={(val) => { setFormData(p => ({ ...p, original_loan_amount: val })); setErrors(p => ({ ...p, original_loan_amount: null })); }} error={errors.original_loan_amount} />
                          <ValidatedInput label="Minimum Required Payment" type="number" placeholder={formData.category === 'AUTO_LOAN' ? '550' : '2500'} value={formData.monthly_payment} onChange={(val) => setFormData(p => ({ ...p, monthly_payment: val }))} info="Enter the minimum payment your lender requires (found on your statement). This is used for debt paydown projections on the Analysis page." tooltipPosition="left" />
                        </>
                      )}

                      {formData.category === 'CREDIT_CARD' && (
                        <>
                          <ValidatedInput label="APR %" required type="number" placeholder="19.99" value={formData.interest_rate_apr} onChange={(val) => { setFormData(p => ({ ...p, interest_rate_apr: val })); setErrors(p => ({ ...p, interest_rate_apr: null })); }} error={errors.interest_rate_apr} />
                          <ValidatedInput label="Minimum Required Payment" type="number" placeholder="150" value={formData.monthly_payment} onChange={(val) => setFormData(p => ({ ...p, monthly_payment: val }))} info="Enter the minimum payment your lender requires (found on your statement). This is used for debt paydown projections on the Analysis page." tooltipPosition="right" />
                        </>
                      )}

                      {!(formData.category === 'EQUITY' || formData.category === 'CRYPTO') && (
                          <ValidatedInput label="Date Added (Optional)" type="date" value={formData.date_purchased} onChange={(val) => { setFormData(p => ({ ...p, date_purchased: val })); setErrors(p => ({ ...p, date_purchased: null })); }} error={errors.date_purchased} info="Leave blank to use today's date." tooltipPosition="left" />
                      )}
                    </div>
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
