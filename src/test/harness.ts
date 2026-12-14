import 'fake-indexeddb/auto';
import { TabspaceDB } from '../core/db';
import { DEFAULT_SETTINGS, type Settings, normalizeSettings } from '../core/settings';
import { Engine, type ChromeLike } from '../background/engine';

type Tab = chrome.tabs.Tab;
type Win = chrome.windows.Window;

let uid = 0;

/**
 * 内存版 Chrome：维护窗口/标签，并像真实浏览器一样把事件异步派发给 Engine（经由 engine.run 串行化）。
 */
export class FakeChrome implements ChromeLike {
  windowsMap = new Map<number, Win>();
  tabList: Tab[] = [];
  nativeGroups = new Map<number, { title: string; color: string }>();
  nextTabId = 1;
  nextWinId = 1;
  engine!: Engine;
  pending = 0;
  clock = { now: 1_000_000 };
  /** 调用过 reload 的 tabId（按顺序） */
  reloads: number[] = [];

  private dispatch(fn: () => Promise<unknown>) {
    this.pending++;
    void this.engine.run(fn).finally(() => this.pending--);
  }

  private reindex(windowId: number) {
    this.tabList
      .filter((t) => t.windowId === windowId)
      .sort((a, b) => a.index - b.index)
      .forEach((t, i) => (t.index = i));
  }

  private inWindow(windowId: number) {
    return this.tabList.filter((t) => t.windowId === windowId).sort((a, b) => a.index - b.index);
  }

  addWindow(): number {
    const id = this.nextWinId++;
    const w = { id, type: 'normal', incognito: false, focused: true, alwaysOnTop: false, state: 'normal' } as Win;
    this.windowsMap.set(id, w);
    if (this.engine) this.dispatch(() => this.engine.onWindowCreated(w));
    return id;
  }

  /** 不派发事件地直接放入标签（用于模拟安装前/重启后已存在的标签） */
  seedTab(windowId: number, url: string, extra: Partial<Tab> = {}): Tab {
    if (!this.windowsMap.has(windowId)) this.windowsMap.set(windowId, { id: windowId, type: 'normal', incognito: false } as Win);
    const t = {
      id: this.nextTabId++,
      windowId,
      index: this.inWindow(windowId).length,
      url,
      title: 'T ' + url,
      active: false,
      pinned: false,
      discarded: false,
      audible: false,
      incognito: false,
      highlighted: false,
      selected: false,
      groupId: -1,
      lastAccessed: this.clock.now,
      ...extra,
    } as Tab;
    this.tabList.push(t);
    return t;
  }

  tabs: ChromeLike['tabs'] = {
    query: async (q) =>
      this.tabList
        .filter((t) => (q.windowId === undefined || t.windowId === q.windowId) && (q.active === undefined || t.active === q.active))
        .map((t) => ({ ...t })),
    get: async (id) => {
      const t = this.tabList.find((x) => x.id === id);
      if (!t) throw new Error('No tab ' + id);
      return { ...t };
    },
    create: async (p) => {
      const windowId = p.windowId ?? [...this.windowsMap.keys()][0];
      const url = p.url ?? 'chrome://newtab/';
      const t = this.seedTab(windowId, url, { openerTabId: p.openerTabId, title: p.url ? '' : '新标签页' });
      t.url = '';
      (t as Tab).pendingUrl = url;
      const snapshot = { ...t };
      this.dispatch(() => this.engine.onTabCreated(snapshot));
      t.url = url;
      delete (t as Tab).pendingUrl;
      t.title = p.url ? 'T ' + url : '新标签页';
      const s2 = { ...t };
      this.dispatch(() => this.engine.onTabUpdated(t.id!, { url, status: 'loading' }, s2));
      this.dispatch(() => this.engine.onTabUpdated(t.id!, { title: s2.title }, s2));
      if (p.active !== false) this.activate(t.id!);
      // 加载完成：和真实 Chrome 一样派发 status: 'complete'（以休眠方式打开的标签靠它触发 discardWhenReady）
      const s3 = { ...t };
      this.dispatch(() => this.engine.onTabUpdated(t.id!, { status: 'complete' }, s3));
      return { ...t };
    },
    reload: async (id) => {
      const t = this.tabList.find((x) => x.id === id);
      if (!t) throw new Error('No tab ' + id);
      this.reloads.push(id);
    },
    update: async (id, p) => {
      const t = this.tabList.find((x) => x.id === id);
      if (!t) throw new Error('No tab ' + id);
      if (p.url) this.navigate(id, p.url);
      if (p.active) this.activate(id);
      return { ...t };
    },
    remove: async (ids) => {
      for (const id of Array.isArray(ids) ? ids : [ids]) this.closeTab(id, false);
    },
    move: async (id, p) => {
      const t = this.tabList.find((x) => x.id === id);
      if (!t) throw new Error('No tab ' + id);
      const fromWin = t.windowId;
      const toWin = p.windowId ?? fromWin;
      const list = this.inWindow(toWin).filter((x) => x.id !== id);
      const idx = p.index === -1 || p.index >= list.length ? list.length : p.index;
      list.splice(idx, 0, t);
      t.windowId = toWin;
      list.forEach((x, i) => (x.index = i));
      if (fromWin !== toWin) {
        this.reindex(fromWin);
        this.dispatch(() => this.engine.onTabAttached(id, { newWindowId: toWin, newPosition: t.index }));
        if (!this.inWindow(fromWin).length) this.removeWindow(fromWin);
      } else {
        this.dispatch(() => this.engine.onTabMoved(id, { windowId: toWin, fromIndex: 0, toIndex: t.index }));
      }
      return { ...t };
    },
    discard: async (id) => {
      const t = this.tabList.find((x) => x.id === id);
      if (!t || t.active) throw new Error('cannot discard');
      t.discarded = true;
      this.dispatch(() => this.engine.onTabUpdated(id, { discarded: true }, { ...t }));
      return { ...t };
    },
  };

  windows: ChromeLike['windows'] = {
    getAll: async () => [...this.windowsMap.values()],
    get: async (id) => {
      const w = this.windowsMap.get(id);
      if (!w) throw new Error('No window ' + id);
      return w;
    },
    update: async (id) => this.windowsMap.get(id)!,
  };

  tabGroups = {
    get: async (id: number) => ({ id, title: this.nativeGroups.get(id)?.title ?? '', color: this.nativeGroups.get(id)?.color ?? 'grey' }) as chrome.tabGroups.TabGroup,
  };

  // ---- 模拟用户在 Chrome 原生界面上的操作 ----

  activate(id: number) {
    const t = this.tabList.find((x) => x.id === id)!;
    for (const x of this.tabList) if (x.windowId === t.windowId) x.active = false;
    t.active = true;
    t.discarded = false;
    t.lastAccessed = this.clock.now;
    this.dispatch(() => this.engine.onTabActivated({ tabId: id, windowId: t.windowId }));
  }

  navigate(id: number, url: string) {
    const t = this.tabList.find((x) => x.id === id)!;
    t.url = url;
    t.title = 'T ' + url;
    const s = { ...t };
    this.dispatch(() => this.engine.onTabUpdated(id, { url, status: 'loading' }, s));
    this.dispatch(() => this.engine.onTabUpdated(id, { title: s.title }, s));
  }

  /** Ctrl+T 或点链接新开 */
  userOpen(windowId: number, url: string, openerTabId?: number) {
    return this.tabs.create({ windowId, url, openerTabId, active: true });
  }

  closeTab(id: number, isWindowClosing: boolean) {
    const t = this.tabList.find((x) => x.id === id);
    if (!t) return;
    this.tabList = this.tabList.filter((x) => x.id !== id);
    this.reindex(t.windowId);
    this.dispatch(() => this.engine.onTabRemoved(id, { windowId: t.windowId, isWindowClosing }));
    if (!isWindowClosing && !this.inWindow(t.windowId).length) this.removeWindow(t.windowId);
  }

  closeWindow(windowId: number) {
    for (const t of this.inWindow(windowId)) this.closeTab(t.id!, true);
    this.removeWindow(windowId);
  }

  private removeWindow(windowId: number) {
    this.windowsMap.delete(windowId);
    this.dispatch(() => this.engine.onWindowRemoved(windowId));
  }

  urls(windowId: number) {
    return this.inWindow(windowId).map((t) => t.url);
  }
}

export async function makeHarness(opts: { settings?: Partial<Settings>; dbName?: string; chrome?: FakeChrome } = {}) {
  const fake = opts.chrome ?? new FakeChrome();
  const db = new TabspaceDB(opts.dbName ?? 'test-' + ++uid + '-' + Math.random());
  let settings: Settings = normalizeSettings({ ...DEFAULT_SETTINGS, ...opts.settings });
  const syncQueue = new Set<number>();
  let n = 0;
  const engine = new Engine(db, fake, async () => settings, {
    now: () => fake.clock.now,
    uuid: () => 'id' + ++n,
    scheduleOrderSync: (w) => syncQueue.add(w),
    isExcludedUrl: (u) => u.startsWith('chrome-extension://tabspace/sidepanel.html'),
  });
  fake.engine = engine;

  /** 等待所有已派发的事件与顺序同步处理完毕 */
  async function settle() {
    for (let i = 0; i < 50; i++) {
      await engine.run(async () => {});
      if (syncQueue.size) {
        const ws = [...syncQueue];
        syncQueue.clear();
        for (const w of ws) fake.pending++, void engine.run(() => engine.syncOrder(w)).finally(() => fake.pending--);
        continue;
      }
      if (fake.pending === 0) return;
    }
    throw new Error('settle: 未能稳定');
  }

  return {
    fake,
    db,
    engine,
    settle,
    setSettings: (p: Partial<Settings>) => (settings = normalizeSettings({ ...settings, ...p })),
    /** 执行一个命令（与侧边栏一样经由串行队列） */
    cmd: async <T>(fn: () => Promise<T>) => {
      const r = await engine.run(fn);
      await settle();
      return r;
    },
    entries: () => db.entries.toArray(),
    entryByUrl: async (url: string) => (await db.entries.toArray()).find((e) => e.url === url),
    groupOf: async (spaceId: string, kind: 'temp' | 'default') =>
      (await db.groups.where('[spaceId+kind]').equals([spaceId, kind]).first())!,
  };
}
