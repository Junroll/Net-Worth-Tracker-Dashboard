import { useEffect, useState } from 'react';
import api from './api';

import { SettingsContext } from './useSettings';
const defaults = {
  allowDuplicates: true,
  alert_balance_threshold: 5,
  alert_cooldown_hours: 24,
  alert_evaluation_mode: 'close',
};

function preferences(source) {
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) =>
    [key, source?.[key] ?? fallback]));
}

function readLocal() {
  try {
    const saved = localStorage.getItem('lumen_settings') ?? localStorage.getItem('networth_settings');
    return preferences(JSON.parse(saved));
  } catch {
    return defaults;
  }
}

export function SettingsProvider({ children }) {
  const [saved, setSaved] = useState(readLocal);
  const [changes, setChanges] = useState({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.get('/settings/', { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      setSaved(prev => preferences({ ...prev, ...data }));
      if (!Object.keys(data).length) setChanges(prev => ({ ...readLocal(), ...prev }));
      setLoaded(true);
    }).catch(error => {
      if (!controller.signal.aborted) console.error('Loading settings failed', error);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const settings = { ...saved, ...changes };
    localStorage.setItem('lumen_settings', JSON.stringify(settings));
    if (!loaded || !Object.keys(changes).length) return;
    const timeout = setTimeout(() => {
      api.post('/settings/', { settings }).catch(error => console.error('Saving settings failed', error));
    }, 500);
    return () => clearTimeout(timeout);
  }, [saved, changes, loaded]);

  function updateSetting(key, value) {
    if (Object.hasOwn(defaults, key)) setChanges(prev => ({ ...prev, [key]: value }));
  }

  return (
    <SettingsContext.Provider value={{ settings: { ...saved, ...changes }, updateSetting }}>
      {children}
    </SettingsContext.Provider>
  );
}
