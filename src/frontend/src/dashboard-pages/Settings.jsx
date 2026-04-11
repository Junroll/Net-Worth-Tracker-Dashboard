import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Settings as SettingsIcon, AlertTriangle, Trash2, Database, ShieldAlert, Layout } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSettings } from '../shared/lib/SettingsContext';
import { ConfirmModal } from '../shared/components/ui/ConfirmModal';
import { deleteAllLedgerItems } from '../shared/lib/api';

export default function Settings() {
  const { settings, updateSetting } = useSettings();
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isDuplicateWarningOpen, setIsDuplicateWarningOpen] = useState(false);
  const [isAIGuardOpen, setIsAIGuardOpen] = useState(false);

  const handleToggleDuplicates = () => {
    if (settings.allowDuplicates) {
      // Trying to turn it OFF. Warn them.
      setIsDuplicateWarningOpen(true);
    } else {
      // Trying to turn it ON. Always safe.
      updateSetting('allowDuplicates', true);
    }
  };

  const confirmToggleDuplicates = () => {
    updateSetting('allowDuplicates', false);
    setIsDuplicateWarningOpen(false);
  };

  const handleLayoutChange = (mode) => {
    if (mode === 'command-center' && !settings.enableAI) {
      // AI is off, user wants CC — show warning
      setIsAIGuardOpen(true);
      return;
    }
    updateSetting('layoutMode', mode);
  };

  const confirmAIGuard = () => {
    // Enable both AI and CC mode
    updateSetting('enableAI', true);
    updateSetting('layoutMode', 'command-center');
    setIsAIGuardOpen(false);
  };

  const handleDeleteAll = async () => {
    setIsDeleting(true);
    try {
      await deleteAllLedgerItems();
      // Force a hard reload to clear all states and navigate back to dashboard
      window.location.href = '/';
    } catch (err) {
      console.error("Failed to delete all items", err);
      setIsDeleting(false);
      setIsDeleteModalOpen(false);
      alert('Failed to clear ledger. Check console for details.');
    }
  };

  const isCommandCenter = settings.layoutMode === 'command-center';

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className="max-w-4xl mx-auto pb-20 mt-10 md:mt-24 space-y-8 relative z-10"
    >
      <div className="flex items-center gap-3 mb-8">
        <div className="p-3 bg-indigo-500/20 rounded-xl">
          <SettingsIcon className="w-8 h-8 text-indigo-400" />
        </div>
        <h1 className="text-3xl font-bold text-white">Settings</h1>
      </div>

      <div className="grid gap-8">
        {/* App Configuration Settings */}
        <section className="bg-[#060010] border border-[#392e4e] rounded-3xl overflow-hidden">
          <div className="p-6 border-b border-[#392e4e]/50 bg-slate-900/40">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Database className="w-5 h-5 text-indigo-400" />
              App Configuration
            </h2>
            <p className="text-slate-400 mt-1 text-sm">Manage global preferences and behaviors.</p>
          </div>

          <div className="p-6">
            {/* Toggle: Enable AI Features */}
            <div className="flex items-center justify-between p-4 rounded-xl hover:bg-white/5 transition-colors group">
              <div>
                <h3 className="text-white font-medium mb-1">Enable AI Features</h3>
                <p className="text-sm text-slate-400 max-w-lg">
                  Enable or disable AI-powered dashboard summaries and the financial chat assistant.
                </p>
                {isCommandCenter && (
                  <p className="text-xs text-amber-400/80 mt-1">AI features are required for Command Center mode.</p>
                )}
              </div>
              <button
                onClick={() => {
                  if (isCommandCenter) return; // Greyed out
                  updateSetting('enableAI', !settings.enableAI);
                }}
                disabled={isCommandCenter}
                className={`relative inline-flex h-7 w-14 shrink-0 items-center rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 ${isCommandCenter ? 'opacity-50 cursor-not-allowed bg-indigo-500' : settings.enableAI ? 'bg-indigo-500 cursor-pointer' : 'bg-slate-700 cursor-pointer'
                  }`}
                role="switch"
                aria-checked={settings.enableAI}
              >
                <span className="sr-only">Enable AI Features</span>
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${settings.enableAI ? 'translate-x-7' : 'translate-x-0'
                    }`}
                />
              </button>
            </div>

            {/* Toggle: Allow Duplicates */}
            <div className="flex items-center justify-between p-4 rounded-xl hover:bg-white/5 transition-colors group border-t border-[#392e4e]/30">
              <div>
                <h3 className="text-white font-medium mb-1">Allow Duplicate Line Items</h3>
                <p className="text-sm text-slate-400 max-w-lg">
                  Enable this to allow tracking of complex portfolios that may require duplicate Name, Address, or Ticker data entries across different institutions.
                </p>
              </div>
              <button
                onClick={handleToggleDuplicates}
                className={`relative inline-flex h-7 w-14 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 ${settings.allowDuplicates ? 'bg-indigo-500' : 'bg-slate-700'
                  }`}
                role="switch"
                aria-checked={settings.allowDuplicates}
              >
                <span className="sr-only">Allow Duplicate Line Items</span>
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${settings.allowDuplicates ? 'translate-x-7' : 'translate-x-0'
                    }`}
                />
              </button>
            </div>

            {/* Toggle: Enable LaTeX Math Formatting */}
            <div className="flex items-center justify-between p-4 rounded-xl hover:bg-white/5 transition-colors group border-t border-[#392e4e]/30">
              <div>
                <h3 className="text-white font-medium mb-1">Enable LaTeX Math Formatting</h3>
                <p className="text-sm text-slate-400 max-w-lg">
                  Render mathematical formulas in AI responses using LaTeX formatting.
                </p>
                {!settings.enableLatex && (
                  <p className="text-xs text-amber-400/80 mt-1">
                    {"⚠ Responses may contain unrendered LaTeX tokens (e.g., `$\\text{...}$`, `\\frac{...}{...}`)."}
                  </p>
                )}
              </div>
              <button
                onClick={() => updateSetting('enableLatex', !settings.enableLatex)}
                className={`relative inline-flex h-7 w-14 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 ${settings.enableLatex ? 'bg-indigo-500' : 'bg-slate-700'
                  }`}
                role="switch"
                aria-checked={settings.enableLatex}
              >
                <span className="sr-only">Enable LaTeX Math Formatting</span>
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${settings.enableLatex ? 'translate-x-7' : 'translate-x-0'
                    }`}
                />
              </button>
            </div>

            {/* Layout Mode Selector */}
            <div className="flex items-center justify-between p-4 rounded-xl hover:bg-white/5 transition-colors group border-t border-[#392e4e]/30">
              <div>
                <h3 className="text-white font-medium mb-1 flex items-center gap-2">
                  <Layout className="w-4 h-4 text-indigo-400" />
                  Default Layout
                </h3>
                <p className="text-sm text-slate-400 max-w-lg">
                  Choose between the classic Bento dashboard or the AI-powered Command Center view.
                </p>
              </div>
              <div className="flex bg-slate-800 rounded-lg p-1 gap-1">
                <button
                  onClick={() => handleLayoutChange('dashboard')}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-all ${settings.layoutMode === 'dashboard' ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'}`}
                >
                  Dashboard
                </button>
                <button
                  onClick={() => handleLayoutChange('command-center')}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-all ${settings.layoutMode === 'command-center' ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/50'}`}
                >
                  Command Center
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* General Settings */}
        <section className="bg-[#060010] border border-[#392e4e] rounded-3xl overflow-hidden">
          <div className="p-6 border-b border-[#392e4e]/50 bg-slate-900/40">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <SettingsIcon className="w-5 h-5 text-indigo-400" />
              General Settings
            </h2>
          </div>
          <div className="p-6">
            <Link to="/settings/customizations" className="flex items-center justify-between p-4 rounded-xl hover:bg-white/5 transition-colors group cursor-pointer border border-[#392e4e]/50">
              <div>
                <h3 className="text-white font-medium mb-1 group-hover:text-indigo-400 transition-colors">UI Customizations</h3>
                <p className="text-sm text-slate-400 max-w-lg">
                  Personalize dashboard colors, active themes, and interactive animations.
                </p>
              </div>
              <div className="flex items-center justify-center w-8 h-8 rounded-full bg-slate-800 group-hover:bg-indigo-500/20 transition-colors">
                <svg className="w-4 h-4 text-slate-400 group-hover:text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </div>
            </Link>

            <Link to="/settings/alerts" className="flex items-center justify-between p-4 rounded-xl hover:bg-white/5 transition-colors group cursor-pointer border border-[#392e4e]/50 mt-4">
              <div>
                <h3 className="text-white font-medium mb-1 group-hover:text-indigo-400 transition-colors">Alerts Settings</h3>
                <p className="text-sm text-slate-400 max-w-lg">
                  Configure thresholds for balance changes and notification frequency.
                </p>
              </div>
              <div className="flex items-center justify-center w-8 h-8 rounded-full bg-slate-800 group-hover:bg-indigo-500/20 transition-colors">
                <svg className="w-4 h-4 text-slate-400 group-hover:text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </div>
            </Link>
          </div>
        </section>

        {/* Danger Zone */}
        <section className="bg-[#060010] border border-rose-500/20 rounded-3xl overflow-hidden relative">
          <div className="absolute inset-0 bg-rose-500/5 pointer-events-none" />
          <div className="p-6 border-b border-rose-500/20 bg-rose-950/20 relative">
            <h2 className="text-xl font-bold text-rose-500 flex items-center gap-2">
              <ShieldAlert className="w-5 h-5" />
              Danger Zone
            </h2>
            <p className="text-rose-400/80 mt-1 text-sm">Irreversible destructive actions.</p>
          </div>

          <div className="p-6 relative">
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6 p-4 rounded-xl border border-rose-500/20 bg-rose-950/20">
              <div className="flex-1">
                <h3 className="text-rose-300 font-bold mb-2 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" />
                  Erase Entire Ledger
                </h3>
                <p className="text-sm text-rose-400/80">
                  Permanently delete all tracking data, assets, liabilities, and history. This action cannot be undone and will reset the dashboard to a blank slate.
                </p>
              </div>
              <button
                onClick={() => setIsDeleteModalOpen(true)}
                className="px-6 py-3 rounded-xl bg-rose-600/20 hover:bg-rose-500 text-rose-300 hover:text-white border border-rose-500/30 transition-all font-semibold whitespace-nowrap shadow-[0_0_15px_rgba(244,63,94,0.15)] hover:shadow-[0_0_25px_rgba(244,63,94,0.4)]"
              >
                Erase Ledger
              </button>
            </div>
          </div>
        </section>
      </div>

      <ConfirmModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        onConfirm={handleDeleteAll}
        title="Erase Entire Ledger"
        message="You are about to permanently delete EVERY asset and liability currently tracked. Recovery is impossible."
        isDeleting={isDeleting}
        requireInput={true}
        expectedInput="DELETE"
        confirmText="Erase"
      />

      <ConfirmModal
        isOpen={isDuplicateWarningOpen}
        onClose={() => setIsDuplicateWarningOpen(false)}
        onConfirm={confirmToggleDuplicates}
        title="Disable Duplicate Entries?"
        message="WARNING: The 'Accounts' grouping feature natively relies on duplicate line items being enabled in order to correctly hold identical tickers across discrete Accounts (e.g., VOO in a Personal Brokerage vs VOO in a ROTH IRA). Disabling this will prevent tracking the same equity in multiple accounts."
        confirmText="Disable"
      />

      <ConfirmModal
        isOpen={isAIGuardOpen}
        onClose={() => setIsAIGuardOpen(false)}
        onConfirm={confirmAIGuard}
        title="Enable AI Features?"
        message="The Command Center requires AI features to be active (the center pane is an AI chat interface). Switching to Command Center mode will automatically enable AI features."
        confirmText="Enable & Switch"
        cancelText="Cancel"
      />
    </motion.div>
  );
}
