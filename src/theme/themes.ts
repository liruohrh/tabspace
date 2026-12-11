import type { ThemeId } from '@/core/settings';

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  desc: string;
  /** 预览色：[浅色底, 浅色强调, 深色底, 深色强调] */
  swatch: [string, string, string, string];
}

/** 配色主题列表（变量在 src/styles/themes.css） */
export const THEMES: ThemeInfo[] = [
  { id: 'indigo', name: '靛蓝', desc: '冷灰底，靛蓝强调', swatch: ['oklch(0.984 0.003 274)', 'oklch(0.52 0.22 277)', 'oklch(0.175 0.012 275)', 'oklch(0.7 0.16 277)'] },
  { id: 'graphite', name: '石墨', desc: '纯中性灰，黑白强调', swatch: ['oklch(0.985 0 0)', 'oklch(0.205 0 0)', 'oklch(0.16 0 0)', 'oklch(0.93 0 0)'] },
  { id: 'aurora', name: '极光', desc: '青绿强调，深海蓝绿底', swatch: ['oklch(0.985 0.006 195)', 'oklch(0.58 0.12 185)', 'oklch(0.17 0.022 225)', 'oklch(0.8 0.13 178)'] },
  { id: 'sunset', name: '暮光', desc: '暖米色底，橙红强调', swatch: ['oklch(0.982 0.008 80)', 'oklch(0.63 0.19 38)', 'oklch(0.18 0.014 45)', 'oklch(0.76 0.15 52)'] },
];
