import { useEffect, useMemo, useState } from 'react';
import type { Entry, Group, Space } from '@/core/model';
import { NO_TAB } from '@/core/model';
import { sleepCountdowns } from '@/core/policy';
import type { Settings } from '@/core/settings';

/**
 * 即将休眠的倒计时（条目 id → 剩余毫秒）。
 * 后台每分钟检查一次（闹钟 reclaim），所以标签“到期”后要等到下一次检查才真正休眠。
 * 这里读取闹钟的下一次触发时间，算出每个标签实际被休眠的时刻；判断规则复用后台的 explainReclaim。
 */
export function useSleepSoon(p: { settings: Settings | null; entries: Entry[]; groups: Group[]; space?: Space; activeTabId: number }) {
  const [now, setNow] = useState(() => Date.now());
  const [nextTick, setNextTick] = useState<number | null>(null);
  useEffect(() => {
    const readAlarm = () => chrome.alarms.get('reclaim').then((a) => setNextTick(a?.scheduledTime ?? null));
    void readAlarm();
    let n = 0;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (++n % 5 === 0) void readAlarm();
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const { settings, entries, groups, space, activeTabId } = p;
  return useMemo(() => {
    if (!settings || nextTick === null) return new Map<string, number>();
    const groupById = new Map(groups.map((g) => [g.id, g]));
    const items = entries
      .filter((e) => e.tabId !== NO_TAB && !e.discarded)
      .map((e) => ({
        entry: e,
        group: groupById.get(e.groupId),
        space,
        tab: { active: e.tabId === activeTabId, audible: e.audible, discarded: e.discarded, pinned: false },
      }));
    return sleepCountdowns(items, settings, now, nextTick);
  }, [entries, groups, space, settings, activeTabId, now, nextTick]);
}
