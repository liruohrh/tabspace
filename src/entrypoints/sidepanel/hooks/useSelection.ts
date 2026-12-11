import { useCallback, useEffect, useState } from 'react';
import type { Entry } from '@/core/model';

/**
 * 条目多选：Ctrl/⌘ 点击切换单个，Shift 点击选中一段（从上次点的条目到这次），普通点击清空选择并打开。
 * 切换 Space 时清空选择；已经不存在（被移除、移到别的 Space）的条目自动剔除。
 */
export function useSelection(spaceId: string, entries: Entry[], open: (e: Entry) => void) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const clear = useCallback(() => setSelected(new Set()), []);

  useEffect(() => {
    setSelected(new Set());
  }, [spaceId]);

  useEffect(() => {
    setSelected((s) => {
      if (!s.size) return s;
      const alive = new Set(entries.map((e) => e.id));
      const next = new Set([...s].filter((id) => alive.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [entries]);

  const onEntryClick = useCallback(
    (ev: React.MouseEvent, e: Entry, visible: string[]) => {
      if (ev.ctrlKey || ev.metaKey) {
        setSelected((s) => {
          const n = new Set(s);
          n.has(e.id) ? n.delete(e.id) : n.add(e.id);
          return n;
        });
        setAnchor(e.id);
      } else if (ev.shiftKey && anchor) {
        const a = visible.indexOf(anchor);
        const b = visible.indexOf(e.id);
        if (a >= 0 && b >= 0) setSelected(new Set(visible.slice(Math.min(a, b), Math.max(a, b) + 1)));
      } else {
        setSelected(new Set());
        setAnchor(e.id);
        open(e);
      }
    },
    [anchor, open],
  );

  /** 操作的对象：点的条目在选择里就是整个选择，否则只是它 */
  const targetsOf = useCallback((id: string) => (selected.has(id) ? [...selected] : [id]), [selected]);

  return { selected, clear, onEntryClick, targetsOf };
}
