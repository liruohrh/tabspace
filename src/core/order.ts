import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import type { Entry, Group, Space } from './model';

export const keyAfter = (last: string | null | undefined) => generateKeyBetween(last ?? null, null);
export const keyBefore = (first: string | null | undefined) => generateKeyBetween(null, first ?? null);
export const keyBetween = (a: string | null | undefined, b: string | null | undefined) =>
  generateKeyBetween(a ?? null, b ?? null);
export const keysBetween = (a: string | null | undefined, b: string | null | undefined, n: number) =>
  generateNKeysBetween(a ?? null, b ?? null, n);

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const byOrder = <T extends { order: string }>(a: T, b: T) => cmp(a.order, b.order);

/** 一个 Space 内分组的显示顺序：临时区（按设置置顶或置底）、默认分组、其余按 order */
export function sortGroups(groups: Group[], tempPosition: 'top' | 'bottom'): Group[] {
  const temp = groups.filter((g) => g.kind === 'temp');
  const def = groups.filter((g) => g.kind === 'default');
  const normal = groups.filter((g) => g.kind === 'normal').sort(byOrder);
  return tempPosition === 'top' ? [...temp, ...def, ...normal] : [...def, ...normal, ...temp];
}

/**
 * 一个窗口里真实标签应有的顺序（只含绑定在该窗口的条目）：
 * Space 顺序 → 分组显示顺序 → 条目顺序。
 */
export function desiredWindowOrder(
  entries: Entry[],
  groups: Group[],
  spaces: Space[],
  tempPosition: 'top' | 'bottom',
): Entry[] {
  const spaceRank = new Map(spaces.slice().sort(byOrder).map((s, i) => [s.id, i]));
  const groupRank = new Map<string, number>();
  for (const s of spaces) {
    sortGroups(
      groups.filter((g) => g.spaceId === s.id),
      tempPosition,
    ).forEach((g, i) => groupRank.set(g.id, i));
  }
  const rank = (e: Entry) => [spaceRank.get(e.spaceId) ?? 1e9, groupRank.get(e.groupId) ?? 1e9] as const;
  return entries.slice().sort((a, b) => {
    const [as, ag] = rank(a);
    const [bs, bg] = rank(b);
    return as - bs || ag - bg || cmp(a.order, b.order);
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
