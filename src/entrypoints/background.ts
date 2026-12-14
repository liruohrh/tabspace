import { defineBackground } from '#imports';
import { db, getMeta, setMeta } from '../core/db';
import { COMMANDS, type CommandMessage, type CommandResponse } from '../core/messages';
import { searchEntries } from '../core/search';
import { DEFAULT_SETTINGS, type Settings, loadSettings, onSettingsChanged, saveSettings } from '../core/settings';
import { Engine, type BootKind, type ChromeLike } from '../background/engine';
import { syncPaletteRegistration } from '../background/palette';
import { Bridge, getBridgeToken, resetBridgeToken } from '../background/bridge';
import { applyUiMode, ensureUiTab, isOwnUi } from '../background/uiTab';
import { applyLanguage, t } from '../i18n/runtime';

export default defineBackground({
  type: 'module',
  main() {
    let settings: Settings = DEFAULT_SETTINGS;
    const settingsReady = loadSettings().then((s) => {
      settings = s;
      applyLanguage(s.language);
      return s;
    });
    onSettingsChanged((s) => {
      const prev = settings;
      settings = s;
      applyLanguage(s.language);
      if (s.uiMode !== prev.uiMode) void applyUiMode(s, prev.uiMode);
      void syncPaletteRegistration(s.paletteEnabled);
      bridge.sync(s);
      // 排序设置变了：Chrome 标签栏的顺序也要重新排一遍
      if (s.spaceSort !== prev.spaceSort || s.groupSort !== prev.groupSort || s.entrySort !== prev.entrySort || s.tempPosition !== prev.tempPosition) {
        void chrome.tabs.query({}).then((tabs) => {
          for (const wid of new Set(tabs.filter((t) => !t.incognito).map((t) => t.windowId))) void engine.run(() => engine.syncOrder(wid));
        });
      }
    });

    const timers = new Map<number, ReturnType<typeof setTimeout>>();
    const engine = new Engine(db, chrome as unknown as ChromeLike, async () => (await settingsReady, settings), {
      scheduleOrderSync(windowId) {
        clearTimeout(timers.get(windowId));
        timers.set(
          windowId,
          setTimeout(() => {
            timers.delete(windowId);
            void engine.run(() => engine.syncOrder(windowId));
          }, 300),
        );
      },
      isExcludedUrl: isOwnUi,
    });

    // ---- 本地调试桥（默认关闭） ----
    const allowedCmds = new Set<string>(COMMANDS);
    const bridge = new Bridge(
      async (method, params) => {
        const p = (params ?? {}) as Record<string, unknown>;
        switch (method) {
          case 'ping':
            return 'pong';
          case 'state':
            return {
              settings,
              spaces: await db.spaces.toArray(),
              groups: await db.groups.toArray(),
              windows: await db.windows.toArray(),
              asks: await db.asks.toArray(),
              entries: (await db.entries.toArray()).map((e) => ({
                id: e.id, title: e.title, url: e.url, spaceId: e.spaceId, groupId: e.groupId, tabId: e.tabId,
                windowId: e.windowId, discarded: e.discarded, keepAlive: e.keepAlive, lastActiveAt: e.lastActiveAt, order: e.order,
              })),
              removedCount: await db.removed.count(),
            };
          case 'tabs':
            return (await chrome.tabs.query({})).map((t) => ({
              id: t.id, windowId: t.windowId, index: t.index, url: t.url || t.pendingUrl, title: t.title,
              active: t.active, discarded: t.discarded, audible: t.audible, pinned: t.pinned, lastAccessed: t.lastAccessed,
            }));
          case 'logs': {
            const limit = Math.min(Number(p.limit ?? 200), 2000);
            let rows = await db.logs.where('id').above(Number(p.sinceId ?? 0)).toArray();
            if (p.cat) rows = rows.filter((r) => r.cat === p.cat);
            if (p.level) {
              const order = ['debug', 'info', 'warn', 'error'];
              rows = rows.filter((r) => order.indexOf(r.level) >= order.indexOf(String(p.level)));
            }
            return rows.slice(-limit);
          }
          case 'settings.get':
            return settings;
          case 'settings.set':
            return saveSettings(p as Partial<Settings>);
          case 'reload':
            setTimeout(() => chrome.runtime.reload(), 200);
            return 'reloading';
          default: {
            if (!allowedCmds.has(method)) throw new Error(t.errors.unknownMethod(method));
            const args = Array.isArray(params) ? params : [];
            const fn = (engine as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[method];
            await engine.log('info', 'bridge', t.backgroundLogs.bridgeCommand(method), args);
            return engine.run(() => fn.apply(engine, args));
          }
        }
      },
      (level, msg) => engine.log(level, 'bridge', msg),
    );
    void settingsReady.then((s) => bridge.sync(s));

    // ---- 启动：先于任何事件进入队列 ----
    void engine.run(async () => {
      const session = await chrome.storage.session.get('booted');
      const installed = await getMeta<boolean>('installed', false);
      let kind: BootKind = 'wake';
      if (!installed) kind = 'install';
      else if (!session.booted) kind = 'startup';
      await engine.boot(kind);
      await setMeta('installed', true);
      await chrome.storage.session.set({ booted: true });
    });

    // 界面模式：侧边栏 / 固定标签页 / 两者
    void settingsReady.then((s) => applyUiMode(s));
    chrome.action.onClicked.addListener((tab) => {
      // 只有在「固定标签页」模式（不由点击图标打开侧边栏）时才会触发
      if (tab.windowId !== undefined) void ensureUiTab(tab.windowId, true);
    });
    chrome.windows.onCreated.addListener((w) => {
      if (settings.uiMode !== 'sidepanel' && w.type === 'normal' && !w.incognito && w.id !== undefined) {
        void ensureUiTab(w.id, false).catch(() => {});
      }
    });
    chrome.alarms.create('reclaim', { periodInMinutes: 1 });
    chrome.alarms.onAlarm.addListener((a) => {
      if (a.name === 'reclaim') {
        void engine.run(() => engine.reclaimTick());
        bridge.sync(settings);
      }
    });

    // ---- Chrome 事件 ----
    chrome.tabs.onCreated.addListener((tab) => void engine.run(() => engine.onTabCreated(tab)));
    chrome.tabs.onUpdated.addListener((id, change, tab) => void engine.run(() => engine.onTabUpdated(id, change, tab)));
    chrome.tabs.onRemoved.addListener((id, info) => void engine.run(() => engine.onTabRemoved(id, info)));
    chrome.tabs.onActivated.addListener((info) => void engine.run(() => engine.onTabActivated(info)));
    chrome.tabs.onAttached.addListener((id, info) => void engine.run(() => engine.onTabAttached(id, info)));
    chrome.tabs.onMoved.addListener((id, info) => void engine.run(() => engine.onTabMoved(id, info)));
    chrome.tabs.onReplaced.addListener((added, removed) => void engine.run(() => engine.onTabReplaced(added, removed)));
    chrome.windows.onCreated.addListener((w) => void engine.run(() => engine.onWindowCreated(w)));
    chrome.windows.onRemoved.addListener((id) => void engine.run(() => engine.onWindowRemoved(id)));
    chrome.windows.onFocusChanged.addListener((id) => {
      if (id !== chrome.windows.WINDOW_ID_NONE) void engine.run(() => engine.onWindowFocusChanged(id));
    });

    // ---- 侧边栏 / 设置页命令 ----
    const allowed = new Set<string>(COMMANDS);
    chrome.runtime.onMessage.addListener((msg: CommandMessage, sender, sendResponse) => {
      if (msg?.kind !== 'cmd' || sender.id !== chrome.runtime.id) return;
      if (!allowed.has(msg.name)) {
        sendResponse({ ok: false, error: t.errors.unknownCommand(msg.name) } satisfies CommandResponse);
        return;
      }
      const fn = (engine as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[msg.name];
      void engine.log('debug', 'cmd', t.backgroundLogs.command(msg.name), msg.args);
      engine
        .run(() => fn.apply(engine, msg.args))
        .then(
          (value) => sendResponse({ ok: true, value } satisfies CommandResponse),
          (e) => sendResponse({ ok: false, error: String(e?.message ?? e) } satisfies CommandResponse),
        );
      return true;
    });

    // ---- 快捷键 ----
    chrome.commands.onCommand.addListener((command, tab) => {
      const windowId = tab?.windowId;
      if (command === 'focus-search' && windowId !== undefined) {
        if (settings.uiMode === 'pinnedTab') {
          void ensureUiTab(windowId, true);
        } else {
          // 必须在用户手势的同步调用栈中打开侧边栏
          chrome.sidePanel.open({ windowId }).catch(() => {});
        }
        void chrome.storage.session.set({ focusSearchAt: Date.now(), focusSearchWindow: windowId });
        chrome.runtime.sendMessage({ kind: 'focus-search', windowId }).catch(() => {});
      } else if (command === 'keep-current' && windowId !== undefined) {
        void engine.run(() => engine.keepActiveTab(windowId));
      } else if (command === 'toggle-palette' && tab?.id !== undefined && settings.paletteEnabled) {
        chrome.tabs.sendMessage(tab.id, { kind: 'toggle-palette' }).catch(() => {});
      }
    });

    // ---- 地址栏：输入 t + 空格 ----
    const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
    chrome.omnibox.setDefaultSuggestion({ description: t.errors.omniboxHint });
    chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
      const entries = await db.entries.toArray();
      const hits = searchEntries(entries, text, { limit: 8 });
      suggest(
        hits.map(({ entry }) => ({
          content: 'tabspace:' + entry.id,
          description: `${entry.tabId !== -1 ? '● ' : '○ '}${escapeXml(entry.title || entry.url)} <url>${escapeXml(entry.url)}</url>`,
        })),
      );
    });
    chrome.omnibox.onInputEntered.addListener(async (text) => {
      const win = await chrome.windows.getLastFocused();
      let id = text.startsWith('tabspace:') ? text.slice(9) : undefined;
      if (!id) id = searchEntries(await db.entries.toArray(), text, { limit: 1 })[0]?.entry.id;
      if (id && win.id !== undefined) void engine.run(() => engine.openEntry(id!, win.id!));
    });

    // ---- 调试桥信息（设置页 / 日志页显示） ----
    chrome.runtime.onMessage.addListener((msg: { kind?: string }, sender, sendResponse) => {
      if (sender.id !== chrome.runtime.id) return;
      if (msg?.kind === 'bridge-info') {
        void getBridgeToken().then((token) => sendResponse({ token, connected: bridge.connected }));
        return true;
      }
      if (msg?.kind === 'open-ui-tab') {
        const wid = (msg as { windowId?: number }).windowId;
        if (wid !== undefined) void ensureUiTab(wid, true).then(() => sendResponse(true));
        return true;
      }
      if (msg?.kind === 'bridge-reset-token') {
        void resetBridgeToken().then((token) => sendResponse({ token, connected: bridge.connected }));
        return true;
      }
    });

    // ---- 浮层面板（可选，默认关闭） ----
    chrome.runtime.onMessage.addListener((msg: { kind?: string; query?: string; id?: string }, sender, sendResponse) => {
      if (msg?.kind === 'palette-search') {
        void db.entries.toArray().then((all) => {
          const hits = searchEntries(all, msg.query ?? '', { limit: 12 });
          sendResponse(hits.map((h) => ({ id: h.entry.id, title: h.entry.title, url: h.entry.url, open: h.entry.tabId !== -1, favIconUrl: h.entry.favIconUrl })));
        });
        return true;
      }
      if (msg?.kind === 'palette-open' && msg.id && sender.tab?.windowId !== undefined) {
        const wid = sender.tab.windowId;
        void engine.run(() => engine.openEntry(msg.id!, wid));
      }
    });
    void settingsReady.then((s) => syncPaletteRegistration(s.paletteEnabled));
  },
});
