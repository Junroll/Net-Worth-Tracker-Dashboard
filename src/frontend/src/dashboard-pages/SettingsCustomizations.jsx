import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useSettings } from '../shared/lib/SettingsContext';
import { ChevronLeft, RotateCcw, Palette } from 'lucide-react';
import { Link } from 'react-router-dom';

const themes = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'oled-dark', label: 'OLED Dark' }
];

function ThemeSelector({ currentTheme, onChange }) {
  return (
    <div className="flex bg-slate-900/50 p-1 rounded-2xl border border-[#392e4e]/50 max-w-md mx-auto">
      {themes.map((theme) => (
        <button
          key={theme.id}
          onClick={() => onChange(theme.id)}
          className={`relative flex-1 py-3 px-4 text-sm font-medium rounded-xl transition-colors z-10 ${
            currentTheme === theme.id ? 'text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          {currentTheme === theme.id && (
            <motion.div
              layoutId="activeTheme"
              className="absolute inset-0 bg-indigo-500 rounded-xl z-[-1]"
              transition={{ type: "spring", stiffness: 300, damping: 25 }}
            />
          )}
          <span className="relative z-20">{theme.label}</span>
        </button>
      ))}
    </div>
  );
}

function ColorSwatch({ label, value, onChange }) {
  // Strip any alpha from hex if necessary to avoid WebGL crashes
  const safeHex = value && value.length > 7 ? value.substring(0, 7) : value;

  return (
    <div className="relative flex flex-col items-center gap-2 group">
      <div 
        className="w-14 h-14 rounded-2xl shadow-lg border-2 border-slate-700/50 transition-transform group-hover:scale-105 relative overflow-hidden focus-within:ring-2 focus-within:ring-indigo-500"
        style={{ backgroundColor: safeHex }}
      >
        <input 
           type="color" 
           value={safeHex}
           onChange={(e) => onChange(e.target.value)}
           className="absolute inset-0 w-[200%] h-[200%] -translate-x-1/4 -translate-y-1/4 opacity-0 cursor-pointer"
        />
      </div>
      <span className="text-xs text-slate-400 font-medium">{label}</span>
    </div>
  );
}

function LazySlider({ label, value, min, max, step, onChange }) {
  const [localValue, setLocalValue] = useState(value);

  useEffect(() => {
    setLocalValue(value);
  }, [value]);

  return (
    <div className="space-y-2">
      <div className="flex justify-between text-sm">
         <span className="text-slate-400">{label}</span>
         <span className="text-white font-medium">{localValue}</span>
      </div>
      <input 
         type="range"
         min={min} max={max} step={step}
         value={localValue}
         onChange={(e) => setLocalValue(parseFloat(e.target.value))}
         onMouseUp={() => onChange(localValue)}
         onTouchEnd={() => onChange(localValue)}
         className="w-full accent-indigo-500"
      />
    </div>
  );
}

function ToggleRow({ label, value, onChange, description }) {
  return (
    <div className="flex items-center justify-between p-3 rounded-xl hover:bg-white/5 transition-colors">
      <div>
        <h4 className="text-white text-sm font-medium">{label}</h4>
        {description && <p className="text-xs text-slate-500">{description}</p>}
      </div>
      <button
        onClick={() => onChange(!value)}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
          value ? 'bg-indigo-500' : 'bg-slate-700'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
            value ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

export default function SettingsCustomizations() {
  const { settings, updateSetting, overrideUI, baseDefaults } = useSettings();

  const handleReset = () => {
    if (confirm("Are you sure you want to reset all UI customizations to their default state?")) {
      overrideUI(baseDefaults, 'dark');
    }
  };

  const handleGenericEdit = (key, value) => {
     if (settings.theme !== 'dark') updateSetting('theme', 'dark');
     updateSetting(key, value);
  };

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="max-w-4xl mx-auto pb-20 mt-10 md:mt-24 space-y-8 relative z-10"
    >
      <div className="flex items-center gap-4 mb-8">
        <Link to="/settings" className="p-2 hover:bg-white/10 rounded-full transition-colors">
          <ChevronLeft className="w-6 h-6 text-slate-400" />
        </Link>
        <div className="p-3 bg-indigo-500/20 rounded-xl">
          <Palette className="w-8 h-8 text-indigo-400" />
        </div>
        <h1 className="text-3xl font-bold text-white">UI Customizations</h1>
      </div>

      <div className="grid gap-8">
        {/* Preset & Reset Block */}
        <section className="bg-[#060010] border border-[#392e4e] rounded-3xl overflow-hidden p-6 text-center">
            <h2 className="text-lg font-bold text-white mb-6">Theme Preset</h2>
            <ThemeSelector currentTheme={settings.theme} onChange={(id) => updateSetting('theme', id)} />
            
            <button 
               onClick={handleReset}
               className="mt-8 flex items-center justify-center gap-2 mx-auto px-6 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors border border-slate-700/50"
            >
               <RotateCcw className="w-4 h-4" />
               Reset to Default UI
            </button>
        </section>

        {/* Aurora Configuration */}
        <section className="bg-[#060010] border border-[#392e4e] rounded-3xl overflow-hidden">
          <div className="p-6 border-b border-[#392e4e]/50 bg-slate-900/40">
             <h2 className="text-xl font-bold text-white">Aurora Background</h2>
          </div>
          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8">
             <div>
                <h3 className="text-slate-400 text-sm mb-4">Gradient Colors</h3>
                <div className="flex gap-6 items-center justify-start">
                   {settings.ui.aurora.colorStops.map((color, i) => (
                      <ColorSwatch
                         key={i}
                         label={`Color ${i + 1}`}
                         value={color}
                         onChange={(newColor) => {
                            const newStops = [...settings.ui.aurora.colorStops];
                            newStops[i] = newColor;
                            handleGenericEdit('ui.aurora.colorStops', newStops);
                         }}
                      />
                   ))}
                </div>
             </div>
             <div className="space-y-6">
                <LazySlider 
                   label="Amplitude" min={0} max={3} step={0.1}
                   value={settings.ui.aurora.amplitude}
                   onChange={(v) => handleGenericEdit('ui.aurora.amplitude', v)}
                />
                <LazySlider 
                   label="Blend" min={0} max={2} step={0.1}
                   value={settings.ui.aurora.blend}
                   onChange={(v) => handleGenericEdit('ui.aurora.blend', v)}
                />
                <LazySlider 
                   label="Speed" min={0} max={3} step={0.1}
                   value={settings.ui.aurora.speed}
                   onChange={(v) => handleGenericEdit('ui.aurora.speed', v)}
                />
             </div>
          </div>
        </section>

        {/* Interactive Highlights (Bento Grid) */}
        <section className="bg-[#060010] border border-[#392e4e] rounded-3xl overflow-hidden">
          <div className="p-6 border-b border-[#392e4e]/50 bg-slate-900/40">
             <h2 className="text-xl font-bold text-white">Interactive Highlights</h2>
          </div>
          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8">
             <div className="space-y-4">
                 <ToggleRow label="Enable Stars" value={settings.ui.magicBento.enableStars} onChange={(v) => handleGenericEdit('ui.magicBento.enableStars', v)} />
                 <ToggleRow label="Enable Spotlight" value={settings.ui.magicBento.enableSpotlight} onChange={(v) => handleGenericEdit('ui.magicBento.enableSpotlight', v)} />
                 <ToggleRow label="Enable Border Glow" value={settings.ui.magicBento.enableBorderGlow} onChange={(v) => handleGenericEdit('ui.magicBento.enableBorderGlow', v)} />
                 <ToggleRow label="Enable Tilt 3D" value={settings.ui.magicBento.enableTilt} onChange={(v) => handleGenericEdit('ui.magicBento.enableTilt', v)} />
                 <ToggleRow label="Enable Magnetism" value={settings.ui.magicBento.enableMagnetism} onChange={(v) => handleGenericEdit('ui.magicBento.enableMagnetism', v)} />
                 <ToggleRow label="Disable Animations" value={settings.ui.magicBento.disableAnimations} onChange={(v) => handleGenericEdit('ui.magicBento.disableAnimations', v)} />
             </div>
             <div className="space-y-6">
                <LazySlider 
                   label="Spotlight Radius" min={100} max={800} step={50}
                   value={settings.ui.magicBento.spotlightRadius}
                   onChange={(v) => handleGenericEdit('ui.magicBento.spotlightRadius', v)}
                />
                <LazySlider 
                   label="Particle Count" min={0} max={50} step={1}
                   value={settings.ui.magicBento.particleCount}
                   onChange={(v) => handleGenericEdit('ui.magicBento.particleCount', v)}
                />
                <div className="pt-4">
                   <h3 className="text-slate-400 text-sm mb-2">Accent Glow Color (RGB)</h3>
                   <input 
                      type="text" 
                      value={settings.ui.magicBento.glowColor} 
                      onChange={(e) => handleGenericEdit('ui.magicBento.glowColor', e.target.value)} 
                      placeholder="e.g. 132, 0, 255"
                      className="w-full bg-slate-900 border border-slate-700/50 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-indigo-500 transition-colors"
                   />
                </div>
             </div>
          </div>
        </section>

      </div>
    </motion.div>
  );
}
