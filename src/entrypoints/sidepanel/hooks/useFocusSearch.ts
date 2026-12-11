import { useEffect } from 'react';
import { useLatest } from '@/hooks/useLatest';

/**
 * 快捷键 Alt+T：后台发消息让侧边栏聚焦搜索。侧边栏刚被打开时消息可能比页面先到，
 * 所以后台也会把时间写进 storage.session，页面加载时看一眼 3 秒内有没有请求。
 * 只响应本窗口的请求（多个窗口都开着侧边栏 / 界面标签时）。
 */
export function useFocusSearch(windowId: number | null, focus: () => void) {
  const focusRef = useLatest(focus);
  const winRef = useLatest(windowId);
  const ready = windowId !== null;
  useEffect(() => {
    if (!ready) return;
    const mine = (w: unknown) => w === undefined || w === winRef.current;
    const run = () => setTimeout(() => focusRef.current(), 0);
    const onMsg = (m: { kind?: string; windowId?: number }) => {
      if (m?.kind === 'focus-search' && mine(m.windowId)) run();
    };
    chrome.runtime.onMessage.addListener(onMsg);
    void chrome.storage.session.get(['focusSearchAt', 'focusSearchWindow']).then((r) => {
      if (Date.now() - Number(r.focusSearchAt ?? 0) < 3000 && mine(r.focusSearchWindow)) run();
    });
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, [ready, focusRef, winRef]);
}
