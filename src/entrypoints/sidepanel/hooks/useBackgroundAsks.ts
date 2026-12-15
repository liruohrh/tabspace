import { useEffect, useRef } from 'react';
import type { Dialogs } from '@/components/app/dialogs';
import { call } from '@/core/messages';
import type { Ask } from '@/core/model';
import type { Settings } from '@/core/settings';
import { t } from '@/i18n';
import { ensureFirstAsk, rememberFirstAsk } from '../firstAsk';
import { TAB_MODE } from './useWindowContext';

/**
 * 后台发起的询问（db.asks）：浏览器重启后是否恢复标签、链接新开的标签放哪、重复网址怎么办。
 * 首次询问型设置还没有值时先弹窗；用户取消过的询问不再反复弹出。
 * 重复网址不用首次询问弹窗：没有值或为「提示」时直接显示底部的「跳到已有 / 保留两个」，
 * 点完再问要不要把这次选择设为默认（见 rememberFirstAsk）。
 * 返回需要在侧边栏里逐条提示的重复网址询问和它们的处理函数。
 */
export function useBackgroundAsks(asks: Ask[], settings: Settings | null, windowId: number | null, dialogs: Dialogs) {
  const asking = useRef(false);
  const dismissed = useRef(new Set<string>());
  const resolvingDup = useRef(false);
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
        // 重复网址：设置已经是自动处理时，把残留的询问直接按设置处理；
        // 未设置或「提示」时保留询问，交给底部的 DupAsks 显示。
        const dupAction = settings.duplicateAction;
        if (dups.length && (dupAction === 'jump' || dupAction === 'keep')) {
          for (const d of dups) await call('resolveDuplicateAsk', d.id, dupAction, windowId);
        }
      } finally {
        asking.current = false;
      }
    })();
  }, [asks, settings, windowId, dialogs]);

  /** 在底部重复网址提示里点了「跳到已有 / 保留两个」：先执行，再决定要不要设为默认 */
  const resolveDuplicate = async (ask: Ask, action: 'jump' | 'keep') => {
    if (windowId === null || resolvingDup.current) return;
    resolvingDup.current = true;
    try {
      await call('resolveDuplicateAsk', ask.id, action, windowId);
      if (!settings) return;
      await rememberFirstAsk('duplicateAction', action, 'prompt', settings, dialogs, {
        title: t.dupRememberTitle,
        yes: t.dupRememberDefault,
        yesDesc: action === 'jump' ? t.dupRememberJumpDesc : t.dupRememberKeepDesc,
        yesTip: t.dupRememberYesTip,
        no: t.dupRememberPrompt,
        noDesc: t.dupRememberPromptDesc,
        noTip: t.dupRememberNoTip,
        note: t.dupRememberNote,
      });
    } finally {
      resolvingDup.current = false;
    }
  };

  const showDupAsks = settings?.duplicateAction === 'prompt' || settings?.duplicateAction === undefined;
  return { dupAsks: showDupAsks ? asks.filter((a) => a.type === 'duplicate') : [], resolveDuplicate };
}
