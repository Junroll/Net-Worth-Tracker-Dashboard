import React from 'react';
import { Info } from 'lucide-react';

export function ValidatedInput({
  label,
  value,
  onChange,
  error,
  type = 'text',
  placeholder,
  required,
  info,
  tooltipPosition = "center",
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
          {info && (
            <div className="relative group ml-1 flex items-center">
              <span className="text-slate-400 hover:text-slate-200 cursor-help transition-colors">
                <Info className="w-4 h-4" />
              </span>
              <div className={`absolute bottom-full mb-2 w-64 p-3 bg-slate-800 text-slate-200 text-xs leading-relaxed rounded-xl shadow-xl border border-slate-700 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 pointer-events-none z-[100] ${
                  tooltipPosition === 'left' ? '-left-2' : 
                  tooltipPosition === 'right' ? '-right-2' : 
                  'left-1/2 -translate-x-1/2'
              }`}>
                {info}
                <div className={`absolute top-full -mt-px border-[6px] border-transparent border-t-slate-700 ${
                  tooltipPosition === 'left' ? 'left-[10px]' : 
                  tooltipPosition === 'right' ? 'right-[10px]' : 
                  'left-1/2 -translate-x-1/2'
                }`}></div>
                <div className={`absolute top-full -mt-[2px] border-[5px] border-transparent border-t-slate-800 ${
                  tooltipPosition === 'left' ? 'left-[11px]' : 
                  tooltipPosition === 'right' ? 'right-[11px]' : 
                  'left-1/2 -translate-x-1/2'
                }`}></div>
              </div>
            </div>
          )}
        </label>
      )}
      <input
        type={type === 'number' ? 'text' : type}
        inputMode={type === 'number' ? 'decimal' : undefined}
        value={value}
        onChange={handleChange}
        placeholder={placeholder}
        max={type === 'date' ? '9999-12-31' : undefined}
        className={`w-full bg-slate-900 border rounded-xl px-4 py-3 placeholder-slate-500 focus:outline-none focus:ring-2 transition-all shadow-inner [color-scheme:dark] ${type === 'date' && !value ? 'text-slate-500' : 'text-white'
          } ${error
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
