import type { Settings } from '@/core/settings';
import { en } from './en';
import { type Dictionary, zh } from './zh';

export type Lang = 'zh' | 'en';
export type LanguagePref = Settings['language'];

const DICTS: Record<Lang, Dictionary> = { zh, en };

/** 浏览器偏好语言里第一个认识的那个：中文（zh-*）→ zh，英文（en-*）→ en；都不认识时用英文。 */
export function detectLanguage(): Lang {
  const candidates: string[] = [];
  if (typeof navigator !== 'undefined') {
    if (navigator.languages?.length) candidates.push(...navigator.languages);
    else if (navigator.language) candidates.push(navigator.language);
  }
  try {
    const ui = chrome.i18n.getUILanguage();
    if (ui) candidates.push(ui);
  } catch {
    // 非扩展环境（比如单测）没有 chrome.i18n
  }
  for (const raw of candidates) {
    const l = raw.toLowerCase();
    if (l === 'zh' || l.startsWith('zh-') || l.startsWith('zh_')) return 'zh';
    if (l === 'en' || l.startsWith('en-') || l.startsWith('en_')) return 'en';
  }
  return 'en';
}

export function resolveLanguage(pref: LanguagePref | undefined): Lang {
  return pref === 'zh' || pref === 'en' ? pref : detectLanguage();
}

const inExtension = typeof chrome !== 'undefined' && !!chrome?.i18n;
let current: Lang = inExtension ? detectLanguage() : 'zh';
const listeners = new Set<() => void>();

/** 语言变化时通知订阅者（React 组件用 useLanguage 订阅） */
function syncDocumentLang() {
  // 只在扩展自己的页面改 <html lang>；内容脚本跑在网页里，不能改宿主页面的语言标记
  if (typeof document === 'undefined' || typeof location === 'undefined' || location.protocol !== 'chrome-extension:') return;
  document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'en';
}

export function setLanguage(lang: Lang) {
  if (lang === current) {
    syncDocumentLang();
    return;
  }
  current = lang;
  syncDocumentLang();
  for (const l of listeners) l();
}

/** 把设置里的语言偏好应用到界面；auto 时跟随浏览器 */
export function applyLanguage(pref: LanguagePref | undefined) {
  setLanguage(resolveLanguage(pref));
}

export function getLanguage(): Lang {
  return current;
}

/** 当前语言的 BCP 47 标签，给 toLocaleTimeString 之类的格式化用 */
export function getLocale(): string {
  return current === 'zh' ? 'zh-CN' : 'en-US';
}

export function subscribeLanguage(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export const t: Dictionary = new Proxy({} as Dictionary, {
  get(_target, key) {
    return (DICTS[current] as unknown as Record<PropertyKey, unknown>)[key];
  },
});
