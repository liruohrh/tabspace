import { useMemo } from 'react';
import type { Entry, Group } from '@/core/model';
import { NO_TAB } from '@/core/model';

/** 列表里的一行：分组标题、条目、空分组占位 */
export type Row =
  | { kind: 'group'; key: string; group: Group; count: number; openCount: number; sleepCount: number }
  | { kind: 'entry'; key: string; entry: Entry; group: Group }
  | { kind: 'empty'; key: string; group: Group };

export type GroupAction = 'toggle' | 'open' | 'close' | 'newtab' | 'keepAlive' | 'rename' | 'delete' | 'clearTemp' | 'tempToDefault' | 'tempToNewGroup';

export type EntryAction = 'keep' | 'close' | 'remove';

export interface EntryListHandle {
  scrollToEntry(id: string): void;
  scrollToGroup(id: string): void;
  scrollToTop(): void;
}

/** 两种列表实现共用的属性 */
export interface EntryListProps {
  groups: Group[]; // 已按显示顺序
  entries: Entry[];
  onlyOpen: boolean;
  windowId: number;
  activeTabId: number;
  selected: Set<string>;
  /** 所有 Space 的临时条目总数（只有多个 Space 时传入） */
  tempTotal?: number;
  /** 即将（30 秒内）被自动休眠的条目 → 剩余毫秒 */
  sleepSoon: Map<string, number>;
  /** 自动休眠到期时是否关闭标签页（用于倒计时文案） */
  sleepClosesTab: boolean;
  onEntryClick(e: React.MouseEvent, entry: Entry, visibleEntryIds: string[]): void;
  onEntryMenu(e: React.MouseEvent, entry: Entry): void;
  onGroupMenu(e: React.MouseEvent, group: Group): void;
  onAction(action: EntryAction, entry: Entry): void;
  onGroupAction(action: GroupAction, group: Group): void;
  onDropEntries(ids: string[], groupId: string, beforeEntryId: string | null): void;
  onDropGroup(groupId: string, beforeGroupId: string | null): void;
  /** 是否可以拖动分组换顺序（排序设置不是自定义时不行；自动排序下分组仍可拖去合并 / 移到别的 Space） */
  canReorderGroups: boolean;
  /** 拖到顶部 Space 图标上（拖拽库模式下由列表统一处理） */
  onDropToSpace(ids: string[], spaceId: string): void;
  /** 拖分组到顶部 Space 图标上：把分组移到该 Space（独立分组）；拖拽库模式下由列表统一处理 */
  onDropGroupToSpace(groupId: string, spaceId: string): void;
  /** 拖分组到另一分组（标题行中间 / 该组条目 / 空组占位 / 其他 Space / 临时区 / 默认分组）= 合并进目标分组 */
  onMergeGroup(sourceGroupId: string, targetGroupId: string): void;
}

/** 行高（虚拟滚动按这个估算；普通列表用作最小高度） */
export const ROW_H = { group: 30, entry: 28, empty: 24 } as const;

/** 把分组和条目展开成显示用的行 */
export function useRows(p: Pick<EntryListProps, 'groups' | 'entries' | 'onlyOpen'>) {
  const byGroup = useMemo(() => {
    const m = new Map<string, Entry[]>();
    // entries 已经按排序设置排好序，这里保持传入顺序
    for (const e of p.entries) (m.get(e.groupId) ?? m.set(e.groupId, []).get(e.groupId)!).push(e);
    return m;
  }, [p.entries]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const g of p.groups) {
      const all = byGroup.get(g.id) ?? [];
      const open = all.filter((e) => e.tabId !== NO_TAB);
      // 只看已打开时隐藏空的普通分组
      if (p.onlyOpen && !open.length && g.kind === 'normal') continue;
      const sleepCount = open.filter((e) => e.discarded).length;
      out.push({ kind: 'group', key: 'g:' + g.id, group: g, count: all.length, openCount: open.length - sleepCount, sleepCount });
      if (g.collapsed) continue;
      const shown = p.onlyOpen ? open : all;
      if (!shown.length) out.push({ kind: 'empty', key: 'x:' + g.id, group: g });
      for (const e of shown) out.push({ kind: 'entry', key: 'e:' + e.id, entry: e, group: g });
    }
    return out;
  }, [p.groups, byGroup, p.onlyOpen]);

  const visibleEntryIds = useMemo(() => rows.flatMap((r) => (r.kind === 'entry' ? [r.entry.id] : [])), [rows]);
  return { rows, byGroup, visibleEntryIds };
}
