import { useEffect, useRef } from 'react';
import type { Dialogs } from '@/components/app/dialogs';
import { call } from '@/core/messages';
import type { Ask } from '@/core/model';
import type { Settings } from '@/core/settings';
import { ensureFirstAsk } from '../firstAsk';

/**
 * 后台发起的询问（db.asks）：链接新开的标签放哪、重复网址怎么办。
 * 对应设置还没有值时先弹「首次询问」；用户取消过的询问不再反复弹出。
 * 返回需要在侧边栏里逐条提示的重复网址询问（设置为「提示我」时）。
 */
export function useBackgroundAsks(asks: Ask[], settings: Settings | null, windowId: number | null, dialogs: Dialogs) {
  const asking = useRef(false);
  const dismissed = useRef(new Set<string>());
  useEffect(() => {
    if (!settings || windowId === null || asking.current) return;
    const pending = asks.filter((a) => !dismissed.current.has(a.id));
    const link = pending.filter((a) => a.type === 'linkOpenTarget');
    const dups = pending.filter((a) => a.type === 'duplicate');
    if (!link.length && !dups.length) return;
    void (async () => {
      asking.current = true;
      try {
        if (link.length) {
          const v = await ensureFirstAsk('linkOpenTarget', settings, dialogs);
          if (v) await call('resolveLinkOpenAsks', v);
          else link.forEach((a) => dismissed.current.add(a.id));
        }
        if (dups.length && settings.duplicateAction !== 'prompt') {
          const v = await ensureFirstAsk('duplicateAction', settings, dialogs);
          if (v === 'jump') for (const d of dups) await call('resolveDuplicateAsk', d.id, 'jump', windowId);
          else if (!v) dups.forEach((a) => dismissed.current.add(a.id));
        }
      } finally {
        asking.current = false;
      }
    })();
  }, [asks, settings, windowId, dialogs]);

  return settings?.duplicateAction === 'prompt' ? asks.filter((a) => a.type === 'duplicate') : [];
}
