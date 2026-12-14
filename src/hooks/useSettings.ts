import { useEffect, useState } from 'react';
import { type Settings, loadSettings, onSettingsChanged } from '@/core/settings';
import { applyLanguage } from '@/i18n';
import { applyTheme } from '@/theme/boot';

/** 读取设置并订阅变化；顺带把主题应用到页面（每个页面都会用到设置，主题跟着走） */
export function useSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    const set = (s: Settings) => {
      applyLanguage(s.language);
      setSettings(s);
      applyTheme({ theme: s.theme, colorMode: s.colorMode });
    };
    void loadSettings().then(set);
    return onSettingsChanged(set);
  }, []);
  return settings;
}
