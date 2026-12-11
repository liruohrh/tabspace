/**
 * 自动给 Space / 分组挑图标和颜色。
 *
 * 只管“自动设置”的情况（导入、首次安装、一键新建分组，以及新建对话框里预填的建议）：
 * 不同 Space 的图标、颜色尽量不同；同一个 Space 里不同分组的图标、颜色尽量不同。
 * 用户自己选的可以重复，这里不干涉。
 */
import { EMOJI_KEYWORDS, LUCIDE_KEYWORDS } from './iconKeywords';
import type { Space, SpaceIcon } from './model';

/** 可选颜色（自动分配时按这个顺序挑） */
export const PALETTE = ['#6366f1', '#3b82f6', '#06b6d4', '#10b981', '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#64748b', '#78716c'];

/** Chrome 原生分组的颜色名 → 色值；用户分组直接存色值 */
const CHROME_GROUP_COLORS: Record<string, string> = {
  grey: '#9ca3af',
  blue: '#3b82f6',
  red: '#ef4444',
  yellow: '#eab308',
  green: '#22c55e',
  pink: '#ec4899',
  purple: '#a855f7',
  cyan: '#06b6d4',
  orange: '#f97316',
};

export function colorOf(c: string) {
  return CHROME_GROUP_COLORS[c] ?? c;
}

/** Space 的图标（旧数据只有 emoji 字段） */
export function spaceIconOf(space: Pick<Space, 'icon' | 'emoji' | 'name'>): SpaceIcon {
  if (space.icon) return space.icon;
  return { kind: 'emoji', value: space.emoji || space.name.slice(0, 1) };
}

/** 名字里找不到合适图标时，按顺序挑没用过的 */
export const SPACE_DEFAULTS = ['🏠', '💼', '📚', '🎮', '🛒', '🎵', '🎬', '✈️', '💡', '⭐', '🔥', '🚀', '🎯', '🌱', '🧪', '🎨', '📷', '🧩', '🍀', '🌙', '☕', '🏀', '🐱', '🌈', '💎', '🎁', '🔔', '🌊'];
export const GROUP_DEFAULTS = ['Folder', 'Bookmark', 'Star', 'Tag', 'Lightbulb', 'Rocket', 'Target', 'Flag', 'Layers', 'Code', 'BookOpen', 'Briefcase', 'Heart', 'Zap', 'Compass', 'Globe', 'Puzzle', 'Gem', 'Sparkles', 'Coffee', 'Music', 'Leaf', 'Bell', 'Key'];

type IconKind = 'emoji' | 'lucide';

const table = (kind: IconKind) => (kind === 'emoji' ? EMOJI_KEYWORDS : LUCIDE_KEYWORDS);
const iconKey = (i: SpaceIcon) => `${i.kind}:${i.value}`;
const isCjk = (s: string) => /[㐀-鿿]/.test(s);

/**
 * 按用户输入搜索图标：图标名或任一关键词包含输入即命中，按表里的顺序返回。
 * 例如「游戏」「game」「code」「笔记」。
 */
export function searchIcons(query: string, kind: IconKind): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return Object.keys(table(kind));
  return Object.entries(table(kind))
    .filter(([name, kw]) => (kind === 'lucide' && name.toLowerCase().includes(q)) || kw.split(' ').some((k) => k.includes(q)))
    .map(([name]) => name);
}

/**
 * 和名字相关的图标：名字里出现了某个关键词。
 * 中文关键词直接看名字是否包含；英文按单词比较（避免 education 命中 cat）。
 */
export function iconsForName(name: string, kind: IconKind): string[] {
  const n = name.trim().toLowerCase();
  if (!n) return [];
  const words = n.split(/[^a-z0-9]+/).filter(Boolean);
  const hit = (k: string) =>
    isCjk(k) ? n.includes(k) : words.some((w) => w === k || w === k + 's' || (k.length >= 4 && w.startsWith(k)));
  return Object.entries(table(kind))
    .filter(([icon, kw]) => (kind === 'lucide' && words.includes(icon.toLowerCase())) || kw.split(' ').some(hit))
    .map(([icon]) => icon);
}

/**
 * 自动挑一个图标：优先和名字相关、且还没被用过的；其次按默认顺序挑没用过的；
 * 全都用过了，就挑用得最少的。
 */
export function pickIcon(kind: IconKind, name: string, used: readonly (SpaceIcon | null | undefined)[]): SpaceIcon {
  const count = new Map<string, number>();
  for (const u of used) if (u) count.set(iconKey(u), (count.get(iconKey(u)) ?? 0) + 1);
  const n = (value: string) => count.get(iconKey({ kind, value })) ?? 0;
  const defaults = kind === 'emoji' ? SPACE_DEFAULTS : GROUP_DEFAULTS;
  const free = [...iconsForName(name, kind), ...defaults].find((v) => n(v) === 0);
  if (free) return { kind, value: free };
  // 全都用过了：在默认列表里挑用得最少的（同样少时取靠前的）
  let best = defaults[0];
  for (const v of defaults) if (n(v) < n(best)) best = v;
  return { kind, value: best };
}

/** 自动挑一个颜色：没用过的里取第一个；全都用过就取用得最少的 */
export function pickColor(used: readonly (string | null | undefined)[]): string {
  const count = new Map<string, number>();
  for (const u of used) {
    if (!u) continue;
    const c = colorOf(u).toLowerCase();
    count.set(c, (count.get(c) ?? 0) + 1);
  }
  let best = PALETTE[0];
  for (const c of PALETTE) if ((count.get(c) ?? 0) < (count.get(best) ?? 0)) best = c;
  return best;
}
