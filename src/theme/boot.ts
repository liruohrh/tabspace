import type { Settings } from '@/core/settings';

/**
 * 主题的应用与缓存。设置在 chrome.storage 里，要异步读取；为了打开页面时不先闪一下默认主题，
 * 把最近一次的主题缓存在 localStorage，页面渲染前同步应用（各页面 main.tsx 调用 bootTheme）。
 */
export type ThemePrefs = Pick<Settings, 'theme' | 'colorMode'>;

const KEY = 'tabspace-theme';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export function isDark(mode: ThemePrefs['colorMode']) {
  return mode === 'dark' || (mode === 'system' && media().matches);
}

export function applyTheme(p: ThemePrefs) {
  const root = document.documentElement;
  root.dataset.theme = p.theme;
  root.classList.toggle('dark', isDark(p.colorMode));
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // 存不了缓存也不影响使用
  }
}

export function cachedTheme(): ThemePrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (v?.theme && v?.colorMode) return v;
  } catch {
    // 忽略损坏的缓存
  }
  return { theme: 'indigo', colorMode: 'system' };
}

/** 页面渲染前调用：先用缓存的主题；系统明暗变化时跟着变（只在「跟随系统」时生效） */
export function bootTheme() {
  applyTheme(cachedTheme());
  media().addEventListener('change', () => applyTheme(cachedTheme()));
}
