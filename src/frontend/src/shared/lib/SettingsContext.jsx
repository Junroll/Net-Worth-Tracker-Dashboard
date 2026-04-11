import React, { createContext, useContext, useEffect, useState } from 'react';

const SettingsContext = createContext();

// Base Defaults (extracted from current runtime parameters)
const baseDefaults = {
    aurora: {
        colorStops: ['#35a55e', '#3b82f6', '#8d47ce'],
        amplitude: 1.2,
        blend: 0.5,
        speed: 0.7
    },
    magicBento: {
        enableStars: true,
        particleCount: 12,
        enableSpotlight: true,
        spotlightRadius: 400,
        enableBorderGlow: true,
        glowColor: "132, 0, 255",
        enableTilt: false,
        enableMagnetism: false,
        clickEffect: true,
        disableAnimations: false
    }
};

const lightTheme = {
    aurora: {
        colorStops: ['#6ee7b7', '#3b82f6', '#9333ea'],
        amplitude: 1.0,
        blend: 0.8,
        speed: 0.5
    },
    magicBento: {
        ...baseDefaults.magicBento,
        glowColor: "59, 130, 246",
        enableStars: false
    }
};

// OLED theme forces black background CSS natively and uses sharp high-contrast accents
const oledDarkTheme = {
    aurora: {
        colorStops: ['#00ff00', '#0000ff', '#ff00ff'],
        amplitude: 1.5,
        blend: 0.2,
        speed: 0.8
    },
    magicBento: {
        ...baseDefaults.magicBento,
        glowColor: "255, 0, 128",
        enableSpotlight: false, // Turn off spotlight for truer blacks
        enableBorderGlow: true
    }
};

const getThemeDict = (themeName) => {
    if (themeName === 'light') return lightTheme;
    if (themeName === 'oled-dark') return oledDarkTheme;
    return baseDefaults;
};

export function SettingsProvider({ children }) {
    const [settings, setSettings] = useState(() => {
        const stored = localStorage.getItem('networth_settings');
        let parsed = null;
        if (stored) {
            try {
                parsed = JSON.parse(stored);
            } catch (e) {
                console.error("Failed to parse settings from localStorage:", e);
            }
        }
        return {
            allowDuplicates: parsed?.allowDuplicates ?? true,
            enableAI: parsed?.enableAI ?? true,
            enableLatex: parsed?.enableLatex ?? true,
            layoutMode: parsed?.layoutMode || 'dashboard', // 'dashboard' or 'command-center'
            theme: parsed?.theme || 'dark', // 'light', 'dark', 'oled-dark'
            ui: parsed?.ui || baseDefaults
        };
    });

    useEffect(() => {
        localStorage.setItem('networth_settings', JSON.stringify(settings));
        
        // Safely mutate root CSS to execute OLED background or revert back
        if (settings.theme === 'oled-dark') {
            document.documentElement.style.setProperty('--color-primary', '#000000');
        } else if (settings.theme === 'light') {
            document.documentElement.style.setProperty('--color-primary', '#1e1b4b'); // Faux light backdrop for contrast
        } else {
            // Restore origin hex code
            document.documentElement.style.setProperty('--color-primary', '#060010');
        }
    }, [settings]);

    const updateSetting = (keyPath, value) => {
        setSettings(prev => {
            const keys = keyPath.split('.');
            if (keys.length === 1) {
                return { ...prev, [keys[0]]: value };
            } else if (keys.length === 2 && keys[0] === 'ui') {
                 return { ...prev, ui: { ...prev.ui, [keys[1]]: value } }
            } else if (keys.length === 3 && keys[0] === 'ui') {
                return {
                    ...prev,
                    ui: {
                        ...prev.ui,
                        [keys[1]]: {
                            ...prev.ui[keys[1]],
                            [keys[2]]: value
                        }
                    }
                };
            }
            return prev;
        });
    };

    const overrideUI = (newUIDict, newTheme = null) => {
        setSettings(prev => ({
            ...prev,
            ui: newUIDict,
            ...(newTheme ? { theme: newTheme } : {})
        }));
    };

    // Calculate active UI config combining manual overrides and forced themes
    const activeUI = settings.theme === 'dark' ? settings.ui : getThemeDict(settings.theme);

    return (
        <SettingsContext.Provider value={{ settings, activeUI, updateSetting, overrideUI, baseDefaults, getThemeDict }}>
            {children}
        </SettingsContext.Provider>
    );
}

export function useSettings() {
    const context = useContext(SettingsContext);
    if (!context) {
        throw new Error("useSettings must be used within a SettingsProvider");
    }
    return context;
}
