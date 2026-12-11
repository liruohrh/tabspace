import { useEffect, useState } from 'react';
import { NO_TAB } from '@/core/model';

/** 同一个页面既用作侧边栏，也用作「固定标签页」模式下的标签（?mode=tab） */
export const TAB_MODE = new URLSearchParams(location.search).get('mode') === 'tab';

/** 本页面所在的窗口，以及这个窗口当前激活的标签 */
export function useWindowContext() {
  const [windowId, setWindowId] = useState<number | null>(null);
  const [activeTabId, setActiveTabId] = useState(NO_TAB);

  useEffect(() => {
    void chrome.windows.getCurrent().then((w) => setWindowId(w.id ?? null));
  }, []);

  useEffect(() => {
    if (windowId === null) return;
    // 标签页模式下，自己这个标签不算“当前标签”：高亮的是最近一次切到的其他标签
    let selfTabId: number | undefined;
    const refresh = async () => {
      if (TAB_MODE) selfTabId ??= (await chrome.tabs.getCurrent())?.id;
      const [tab] = await chrome.tabs.query({ active: true, windowId });
      if (tab?.id !== selfTabId) setActiveTabId(tab?.id ?? NO_TAB);
    };
    void refresh();
    const onAct = (info: chrome.tabs.OnActivatedInfo) => info.windowId === windowId && info.tabId !== selfTabId && setActiveTabId(info.tabId);
    chrome.tabs.onActivated.addListener(onAct);
    chrome.tabs.onReplaced.addListener(refresh);
    return () => {
      chrome.tabs.onActivated.removeListener(onAct);
      chrome.tabs.onReplaced.removeListener(refresh);
    };
  }, [windowId]);

  return { windowId, activeTabId };
}
