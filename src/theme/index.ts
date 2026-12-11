import { saveSettings } from '@/core/settings';
import { type ThemePrefs, applyTheme, cachedTheme } from './boot';
import { withThemeTransition } from './transition';

export { THEMES, type ThemeInfo } from './themes';
export { applyTheme, bootTheme, isDark, type ThemePrefs } from './boot';

/** 用户切换主题 / 明暗：先带过渡地应用到当前页面，再保存（其他页面通过设置变化跟上） */
export function changeTheme(patch: Partial<ThemePrefs>, origin?: { x: number; y: number }) {
  const next = { ...cachedTheme(), ...patch };
  withThemeTransition(() => applyTheme(next), origin);
  void saveSettings(patch);
}
