import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { db } from '@/core/db';
import type { Entry } from '@/core/model';
import { NO_TAB } from '@/core/model';
import { sortEntries, sortGroups, sortSpaces } from '@/core/order';
import type { Settings } from '@/core/settings';

export type Counts = { total: number; running: number; sleeping: number };

function countOf(list: Entry[]): Counts {
  let running = 0;
  let sleeping = 0;
  for (const e of list) if (e.tabId !== NO_TAB) e.discarded ? sleeping++ : running++;
  return { total: list.length, running, sleeping };
}

/** 侧边栏要显示的数据：所有 Space、本窗口当前的 Space 及其分组和条目、统计 */
export function useSpaceData(windowId: number | null, settings: Settings | null, searching: boolean) {
  const rawSpaces = useLiveQuery(() => db.spaces.toArray(), []) ?? [];
  const spaces = useMemo(() => sortSpaces(rawSpaces, settings?.spaceSort ?? 'custom'), [rawSpaces, settings?.spaceSort]);
  const winView = useLiveQuery(() => (windowId === null ? undefined : db.windows.get(windowId)), [windowId]);
  const spaceId = (winView && spaces.find((s) => s.id === winView.spaceId)?.id) ?? spaces[0]?.id ?? '';
  const space = spaces.find((s) => s.id === spaceId);
  const rawGroups = useLiveQuery(() => (spaceId ? db.groups.where('spaceId').equals(spaceId).toArray() : []), [spaceId]) ?? [];
  const groups = useMemo(
    () => sortGroups(rawGroups, settings?.tempPosition ?? 'top', settings?.groupSort ?? 'custom'),
    [rawGroups, settings?.tempPosition, settings?.groupSort],
  );
  const rawEntries = useLiveQuery(() => (spaceId ? db.entries.where('spaceId').equals(spaceId).toArray() : []), [spaceId]) ?? [];
  const entries = useMemo(() => sortEntries(rawEntries, settings?.entrySort ?? 'custom'), [rawEntries, settings?.entrySort]);
  // 搜索范围是所有 Space 的条目；所有分组一直加载，右键「移到分组」要列出其他 Space 的分组
  const allEntries = useLiveQuery(() => (searching ? db.entries.toArray() : []), [searching]) ?? [];
  const allGroups = useLiveQuery(() => db.groups.toArray(), []) ?? [];
  const asks = useLiveQuery(() => db.asks.toArray(), []) ?? [];
  // 所有 Space 的临时区条目总数
  const tempTotal =
    useLiveQuery(async () => {
      const ids = (await db.groups.filter((g) => g.kind === 'temp').toArray()).map((g) => g.id);
      return db.entries.where('groupId').anyOf(ids).count();
    }, []) ?? 0;

  const spaceCounts = useMemo(() => countOf(entries), [entries]);
  const allCounts = useLiveQuery(() => db.entries.toArray().then(countOf), []) ?? { total: 0, running: 0, sleeping: 0 };

  return { spaces, spaceId, space, rawGroups, groups, entries, allEntries, allGroups, asks, tempTotal, spaceCounts, allCounts };
}

export type SpaceData = ReturnType<typeof useSpaceData>;
