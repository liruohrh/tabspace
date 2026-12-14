import { useEffect, useRef } from 'react';
import type { Dialogs } from '@/components/app/dialogs';
import { call } from '@/core/messages';
import type { Ask } from '@/core/model';
import type { Settings } from '@/core/settings';
import { ensureFirstAsk } from '../firstAsk';
import { TAB_MODE } from './useWindowContext';

/**
 * 后台发起的询问（db.asks）：浏览器重启后是否恢复标签、链接新开的标签放哪、重复网址怎么办。
 * 对应设置还没有值时先弹「首次询问」；用户取消过的询问不再反复弹出。
 * 返回需要在侧边栏里逐条提示的重复网址询问（设置为「提示我」时）。
 */
export function useBackgroundAsks(asks: Ask[], settings: Settings | null, windowId: number | null, dialogs: Dialogs) {
  const asking = useRef(false);
  const dismissed = useRef(new Set<string>());
  useEffect(() => {
    if (!settings || windowId === null || asking.current) return;
    const pending = asks.filter((a) => !dismissed.current.has(a.id));
    const startup = pending.filter((a) => a.type === 'startupRestore');
    const link = pending.filter((a) => a.type === 'linkOpenTarget');
    const dups = pending.filter((a) => a.type === 'duplicate');
    if (!startup.length && !link.length && !dups.length) return;
    void (async () => {
      asking.current = true;
      try {
        if (startup.length) {
          // 固定标签页模式下不要把用户带离界面标签（TAB_MODE）
          const opts = { activate: !TAB_MODE };
          if (settings.startupRestore !== undefined) {
            await call('resolveStartupRestore', settings.startupRestore, windowId, opts);
          } else {
            const v = await ensureFirstAsk('startupRestore', settings, dialogs);
            startup.forEach((a) => dismissed.current.add(a.id));
            if (v) await call('resolveStartupRestore', v, windowId, opts);
            else await call('dismissStartupRestore');
          }
        }
        if (link.length) {
          const v = await ensureFirstAsk('linkOpenTarget', settings, dialogs);
          link.forEach((a) => dismissed.current.add(a.id));
          // 关闭询问（不保存设置）：保留在临时区，删掉待回答的询问，下次遇到再问
          await call('resolveLinkOpenAsks', v ?? 'temp');
        }
        if (dups.length && settings.duplicateAction !== 'prompt') {
          const v = await ensureFirstAsk('duplicateAction', settings, dialogs);
          dups.forEach((a) => dismissed.current.add(a.id));
          if (v === 'jump') for (const d of dups) await call('resolveDuplicateAsk', d.id, 'jump', windowId);
          else if (!v) for (const d of dups) await call('resolveDuplicateAsk', d.id, 'keep', windowId);
        }
      } finally {
        asking.current = false;
      }
    })();
  }, [asks, settings, windowId, dialogs]);

  return settings?.duplicateAction === 'prompt' ? asks.filter((a) => a.type === 'duplicate') : [];
}
