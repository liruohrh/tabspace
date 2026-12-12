import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import type { Entry, Group, Space } from './model';
import type { Settings, SortMode } from './settings';

export const keyAfter = (last: string | null | undefined) => generateKeyBetween(last ?? null, null);
export const keyBefore = (first: string | null | undefined) => generateKeyBetween(null, first ?? null);
export const keyBetween = (a: string | null | undefined, b: string | null | undefined) =>
  generateKeyBetween(a ?? null, b ?? null);
export const keysBetween = (a: string | null | undefined, b: string | null | undefined, n: number) =>
  generateNKeysBetween(a ?? null, b ?? null, n);

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const byOrder = <T extends { order: string }>(a: T, b: T) => cmp(a.order, b.order);

/** 排序设置（Space / 分组 / 条目各自的排序方式，外加临时区的位置） */
export interface SortConfig {
  space: SortMode;
  group: SortMode;
  entry: SortMode;
  tempPosition: 'top' | 'bottom';
}

export const sortConfigOf = (s: Pick<Settings, 'spaceSort' | 'groupSort' | 'entrySort' | 'tempPosition'>): SortConfig => ({
  space: s.spaceSort,
  group: s.groupSort,
  entry: s.entrySort,
  tempPosition: s.tempPosition,
});

/** 名称排序：中文按拼音，数字按大小（「项目 2」排在「项目 10」前面） */
const byName = (a: string, b: string) => a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' });
const byRecent = (a: { lastUsedAt?: number }, b: { lastUsedAt?: number }) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);

export function sortSpaces(spaces: Space[], mode: SortMode = 'custom'): Space[] {
  const list = spaces.slice();
  if (mode === 'name') list.sort((a, b) => byName(a.name, b.name) || byOrder(a, b));
  else if (mode === 'recent') list.sort((a, b) => byRecent(a, b) || byOrder(a, b));
  else list.sort(byOrder);
  return list;
}

/** 一个 Space 内分组的显示顺序：临时区（按设置置顶或置底）、默认分组、其余按排序设置 */
export function sortGroups(groups: Group[], tempPosition: 'top' | 'bottom', mode: SortMode = 'custom'): Group[] {
  const temp = groups.filter((g) => g.kind === 'temp');
  const def = groups.filter((g) => g.kind === 'default');
  const normal = groups.filter((g) => g.kind === 'normal');
  if (mode === 'name') normal.sort((a, b) => byName(a.name, b.name) || byOrder(a, b));
  else if (mode === 'recent') normal.sort((a, b) => byRecent(a, b) || byOrder(a, b));
  else normal.sort(byOrder);
  return tempPosition === 'top' ? [...temp, ...def, ...normal] : [...def, ...normal, ...temp];
}

/** 同一个分组里的条目顺序 */
export function sortEntries(entries: Entry[], mode: SortMode = 'custom'): Entry[] {
  const list = entries.slice();
  if (mode === 'name') list.sort((a, b) => byName(a.title || a.url, b.title || b.url) || byOrder(a, b));
  else if (mode === 'recent') list.sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0) || byOrder(a, b));
  else list.sort(byOrder);
  return list;
}

/**
 * 一个窗口里真实标签应有的顺序（只含绑定在该窗口的条目）：
 * Space 顺序 → 分组显示顺序 → 条目顺序，和侧边栏的显示顺序一致。
 */
export function desiredWindowOrder(entries: Entry[], groups: Group[], spaces: Space[], cfg: SortConfig): Entry[] {
  const spaceRank = new Map(sortSpaces(spaces, cfg.space).map((s, i) => [s.id, i]));
  const groupRank = new Map<string, number>();
  for (const s of spaces) {
    sortGroups(
      groups.filter((g) => g.spaceId === s.id),
      cfg.tempPosition,
      cfg.group,
    ).forEach((g, i) => groupRank.set(g.id, i));
  }
  // 分组内条目的位置：先分组再排序，避免每个条目都过滤一遍全部条目
  const entryRank = new Map<string, number>();
  const byGroup = new Map<string, Entry[]>();
  for (const e of entries) {
    const list = byGroup.get(e.groupId);
    if (list) list.push(e);
    else byGroup.set(e.groupId, [e]);
  }
  for (const list of byGroup.values()) sortEntries(list, cfg.entry).forEach((e, i) => entryRank.set(e.id, i));
  const rank = (e: Entry) => [spaceRank.get(e.spaceId) ?? 1e9, groupRank.get(e.groupId) ?? 1e9, entryRank.get(e.id) ?? 1e9] as const;
  return entries.slice().sort((a, b) => {
    const [as, ag, ae] = rank(a);
    const [bs, bg, be] = rank(b);
    return as - bs || ag - bg || ae - be;
  });
}

export interface TabMove {
  tabId: number;
  index: number;
}

/**
 * 计算把 current（窗口内非固定标签当前顺序）调整为 desired 所需的 move 序列。
 * desired 中不存在于 current 的忽略；current 中不在 desired 的（未绑定的）保持在末尾原相对顺序。
 * offset = 固定标签数量（chrome 的 index 包含固定标签）。
 */
export function computeMoves(current: number[], desired: number[], offset = 0): TabMove[] {
  const curSet = new Set(current);
  const want = desired.filter((id) => curSet.has(id));
  const wantSet = new Set(want);
  const target = [...want, ...current.filter((id) => !wantSet.has(id))];
  const arr = current.slice();
  const moves: TabMove[] = [];
  for (let i = 0; i < target.length; i++) {
    if (arr[i] === target[i]) continue;
    const from = arr.indexOf(target[i]);
    arr.splice(from, 1);
    arr.splice(i, 0, target[i]);
    moves.push({ tabId: target[i], index: i + offset });
  }
  return moves;
}

/**
 * 用户在原生标签栏里拖动了一个标签后，按它在原生栏里同组的新邻居，算出新的 order。
 * nativeGroupOrder：该分组内已打开条目按原生标签栏的顺序排列（含被移动的条目）。
 * groupEntriesByOrder：该分组所有条目（含已关闭）按 order 排序。
 * 返回 null 表示顺序无需改变。
 */
export function reorderFromNative(
  movedId: string,
  nativeGroupOrder: Entry[],
  groupEntriesByOrder: Entry[],
): string | null {
  const i = nativeGroupOrder.findIndex((e) => e.id === movedId);
  if (i < 0) return null;
  const prevOpen = nativeGroupOrder[i - 1];
  const nextOpen = nativeGroupOrder[i + 1];
  const others = groupEntriesByOrder.filter((e) => e.id !== movedId);
  const moved = groupEntriesByOrder.find((e) => e.id === movedId);
  if (!moved) return null;
  // 已经处在两个新邻居之间则不改（避免无谓地改变它与已关闭条目的相对位置）
  if ((!prevOpen || prevOpen.order < moved.order) && (!nextOpen || moved.order < nextOpen.order)) return null;
  if (prevOpen) {
    const pi = others.findIndex((e) => e.id === prevOpen.id);
    return keyBetween(others[pi].order, others[pi + 1]?.order);
  }
  if (nextOpen) {
    const ni = others.findIndex((e) => e.id === nextOpen.id);
    return keyBetween(others[ni - 1]?.order, others[ni].order);
  }
  return null;
}
