/**
 * 「固定标签页」界面模式（像 OneTab）：把侧边栏的界面开成一个固定标签，钉在每个窗口标签栏的最左边。
 * 这个标签不被引擎当作条目（见 Engine 的 isExcludedUrl）。
 */
import type { Settings } from '../core/settings';

export const UI_PAGE = () => chrome.runtime.getURL('/sidepanel.html');
export const UI_TAB_URL = () => UI_PAGE() + '?mode=tab';
export const isOwnUi = (url: string) => !!url && url.startsWith(UI_PAGE());

const urlOf = (t: chrome.tabs.Tab) => t.url || t.pendingUrl || '';

export async function findUiTab(windowId: number) {
  const tabs = await chrome.tabs.query({ windowId });
  return tabs.find((t) => isOwnUi(urlOf(t)));
}

/** 确保窗口里有界面标签（固定在最左边）；focus 时切换过去 */
export async function ensureUiTab(windowId: number, focus: boolean) {
  let tab = await findUiTab(windowId);
  if (!tab) {
    tab = await chrome.tabs.create({ windowId, url: UI_TAB_URL(), pinned: true, index: 0, active: focus });
  } else {
    if (!tab.pinned) await chrome.tabs.update(tab.id!, { pinned: true });
    if (focus) await chrome.tabs.update(tab.id!, { active: true });
  }
  if (focus) await chrome.windows.update(windowId, { focused: true });
  return tab;
}

/**
 * 按设置应用界面模式：工具栏图标行为、每个窗口的界面标签。
 * prevMode：设置刚从哪个模式改过来。只有从「固定标签页 / 两者」改成「侧边栏」时才收掉界面标签；
 * 后台启动时不传（SW 闲置后会频繁重启，不能每次都关掉用户手动打开的界面标签）。
 */
export async function applyUiMode(s: Pick<Settings, 'uiMode'>, prevMode?: Settings['uiMode']) {
  const panel = s.uiMode !== 'pinnedTab';
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: panel }).catch(() => {});
  const wins = await chrome.windows.getAll({ windowTypes: ['normal'] });
  if (s.uiMode === 'sidepanel') {
    if (!prevMode || prevMode === 'sidepanel') return;
    // 切回纯侧边栏：关掉界面标签（如果它是窗口里唯一的标签就留着，免得关掉整个窗口）
    for (const w of wins) {
      const tabs = await chrome.tabs.query({ windowId: w.id });
      const ui = tabs.filter((t) => isOwnUi(urlOf(t)));
      if (ui.length && tabs.length > ui.length) await chrome.tabs.remove(ui.map((t) => t.id!)).catch(() => {});
    }
  } else {
    for (const w of wins) if (!w.incognito) await ensureUiTab(w.id!, false).catch(() => {});
  }
}
