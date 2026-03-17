import React from 'react';

export function ValidatedSelect({ 
  label, 
  value, 
  onChange, 
  error, 
  options, 
  placeholder = "Select an option",
  required,
  ...props 
}) {
  return (
    <div className="flex flex-col w-full mb-4">
      {label && (
        <label className="text-sm font-medium text-slate-300 mb-1 flex items-center gap-1">
          {label} {required && <span className="text-indigo-400">*</span>}
        </label>
      )}
      <div className="relative w-full">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full bg-slate-900 border rounded-xl px-4 py-3 pr-10 text-white focus:outline-none focus:ring-2 transition-all shadow-inner appearance-none ${
            error 
              ? 'border-red-500 focus:ring-red-500/30 bg-red-950/20' 
              : 'border-slate-700/50 focus:border-indigo-500 focus:ring-indigo-500/20'
          }`}
          {...props}
        >
          <option value="" disabled className="text-slate-500">
            {placeholder}
          </option>
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {/* Custom dropdown arrow */}
        <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-4 text-slate-400">
          <svg className="fill-current h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M9.293 12.95l.707.707L15.657 8l-1.414-1.414L10 10.828 5.757 6.586 4.343 8z"/></svg>
        </div>
      </div>
      {error && (
        <p className="text-xs text-red-500 mt-1.5 animate-in fade-in slide-in-from-top-1 font-medium">
          {error}
        </p>
      )}
    </div>
  );
}
