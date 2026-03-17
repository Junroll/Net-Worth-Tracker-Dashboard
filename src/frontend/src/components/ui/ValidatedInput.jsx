import React from 'react';

export function ValidatedInput({ 
  label, 
  value, 
  onChange, 
  error, 
  type = 'text', 
  placeholder, 
  required,
  ...props 
}) {
  const handleChange = (e) => {
    let val = e.target.value;
    if (type === 'number') {
      // Allow empty, digits, and one decimal point
      val = val.replace(/[^0-9.]/g, '');
      const parts = val.split('.');
      if (parts.length > 2) {
        val = parts[0] + '.' + parts.slice(1).join('');
      }
    }
    onChange(val);
  };

  return (
    <div className="flex flex-col w-full mb-4">
      {label && (
        <label className="text-sm font-medium text-slate-300 mb-1 flex items-center gap-1">
          {label} {required && <span className="text-indigo-400">*</span>}
        </label>
      )}
      <input
        type={type === 'number' ? 'text' : type}
        inputMode={type === 'number' ? 'decimal' : undefined}
        value={value}
        onChange={handleChange}
        placeholder={placeholder}
        className={`w-full bg-slate-900 border rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 transition-all shadow-inner ${
          error 
            ? 'border-red-500 focus:ring-red-500/30 bg-red-950/20' 
            : 'border-slate-700/50 focus:border-indigo-500 focus:ring-indigo-500/20'
        }`}
        {...props}
      />
      {error && (
        <p className="text-xs text-red-500 mt-1.5 animate-in fade-in slide-in-from-top-1 font-medium">
          {error}
        </p>
      )}
    </div>
  );
}
