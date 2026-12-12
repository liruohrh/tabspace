import { pickColor, pickIcon, spaceIconOf } from '../core/autoStyle';
import type { TabspaceDB } from '../core/db';
import { getMeta, setMeta } from '../core/db';
import type { LinkImportData, LinkImportLink } from '../core/linkImport';
import type { Ask, Entry, Group, GroupKind, LogCat, LogLevel, RemoveReason, RemovedEntry, Space } from '../core/model';
import { NO_TAB, isOpen } from '../core/model';
import { byOrder, computeMoves, desiredWindowOrder, keyAfter, keyBetween, reorderFromNative, sortConfigOf, sortGroups } from '../core/order';
import { type ReclaimExplain, type ReclaimInput, canDiscard, explainReclaim, externalCloseAction, isTrivialUrl, keepTargetGroup, urlKey } from '../core/policy';
import { type Candidate, inferWindowSpace, matchTabs } from '../core/reconcile';
import type { Settings } from '../core/settings';

type Tab = chrome.tabs.Tab;

/** 引擎用到的 chrome API 子集（便于测试时替换） */
export interface ChromeLike {
  tabs: {
    query(q: chrome.tabs.QueryInfo): Promise<Tab[]>;
    get(id: number): Promise<Tab>;
    create(p: chrome.tabs.CreateProperties): Promise<Tab>;
    update(id: number, p: chrome.tabs.UpdateProperties): Promise<Tab | undefined>;
    remove(ids: number | number[]): Promise<void>;
    move(id: number, p: chrome.tabs.MoveProperties): Promise<Tab | Tab[]>;
    discard(id: number): Promise<Tab | undefined>;
  };
  windows: {
    getAll(q?: chrome.windows.QueryOptions): Promise<chrome.windows.Window[]>;
    get(id: number): Promise<chrome.windows.Window>;
    update(id: number, p: chrome.windows.UpdateInfo): Promise<chrome.windows.Window>;
  };
  tabGroups?: { get(id: number): Promise<chrome.tabGroups.TabGroup> };
}

const label = (e: Pick<Entry, 'title' | 'url'>) => e.title || e.url;

const RESTORE_HINT_MS = 10 * 60_000; // 插件外关闭后 10 分钟内重新打开（如 Ctrl+Shift+T）可对应回原条目
const BOOT_GRACE_MS = 2 * 60_000; // 浏览器启动后 2 分钟内恢复的标签都尝试对应
const WINDOW_REMOVED_MATCH_MS = 7 * 86400_000;

export type BootKind = 'install' | 'startup' | 'wake';

export interface EngineHooks {
  /** 需要防抖安排一次窗口顺序同步（后台用 setTimeout；测试中可同步执行） */
  scheduleOrderSync?: (windowId: number) => void;
  now?: () => number;
  uuid?: () => string;
  /** 不纳入管理的网址（tabspace 自己的界面标签页） */
  isExcludedUrl?: (url: string) => boolean;
}

export class Engine {
  private queue: Promise<unknown> = Promise.resolve();
  private suppressMovesUntil = new Map<number, number>();
  private discardWhenReady = new Set<number>();
  /** 插件正在关闭的标签：忽略它们迟到的事件，避免生成幽灵条目 */
  private closingTabs = new Set<number>();
  private windowTypes = new Map<number, string>();
  private now: () => number;
  private uuid: () => string;

  constructor(
    private db: TabspaceDB,
    private c: ChromeLike,
    private getSettings: () => Promise<Settings>,
    private hooks: EngineHooks = {},
  ) {
    this.now = hooks.now ?? (() => Date.now());
    this.uuid = hooks.uuid ?? (() => crypto.randomUUID());
  }

  /** 所有事件与命令串行执行，避免并发写导致的竞态 */
  run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch((e) => {
      console.error('[tabspace]', e);
      void this.log('error', 'engine', String((e as Error)?.stack ?? e));
    });
    return p;
  }

  // ======================================================================
  // 日志
  // ======================================================================

  private logWrites = 0;
  private static readonly LOG_KEEP = 5000;

  /** 写日志。debug 级别只在调试模式下记录。日志写入失败不影响主流程。 */
  async log(level: LogLevel, cat: LogCat, msg: string, data?: unknown) {
    try {
      if (level === 'debug' && !(await this.getSettings()).debugMode) return;
      const clean = data === undefined ? undefined : JSON.parse(JSON.stringify(data));
      await this.db.logs.add({ ts: this.now(), level, cat, msg, data: clean });
      if (++this.logWrites % 200 === 0) {
        const n = await this.db.logs.count();
        if (n > Engine.LOG_KEEP) {
          const cut = await this.db.logs.orderBy('id').offset(n - Engine.LOG_KEEP).first();
          if (cut?.id !== undefined) await this.db.logs.where('id').below(cut.id).delete();
        }
      }
    } catch (e) {
      console.warn('[tabspace] log failed', e);
    }
  }

  async clearLogs() {
    await this.db.logs.clear();
  }

  // ======================================================================
  // 基础查询
  // ======================================================================

  private async entryByTab(tabId: number) {
    if (tabId === NO_TAB) return undefined;
    return this.db.entries.where('tabId').equals(tabId).first();
  }

  private async groupOfKind(spaceId: string, kind: 'temp' | 'default') {
    const g = await this.db.groups.where('[spaceId+kind]').equals([spaceId, kind]).first();
    if (g) return g;
    // 自愈：缺失时补建
    const ng = this.makeGroup(spaceId, kind, kind === 'temp' ? '临时' : '默认', 'a0');
    await this.db.groups.add(ng);
    return ng;
  }

  private makeGroup(spaceId: string, kind: GroupKind, name: string, order: string, color = ''): Group {
    return { id: this.uuid(), spaceId, kind, name, color, order, keepAlive: false, collapsed: false, lastUsedAt: this.now() };
  }

  /** 给同一个 Space 里的新分组挑图标和颜色：避开已有分组用过的 */
  private autoGroupStyle(groupsInSpace: Pick<Group, 'icon' | 'color'>[], name: string) {
    return {
      icon: pickIcon('lucide', name, groupsInSpace.map((g) => g.icon)),
      color: pickColor(groupsInSpace.map((g) => g.color)),
    };
  }

  private async lastEntryOrder(groupId: string) {
    const list = await this.db.entries.where('groupId').equals(groupId).toArray();
    return list.sort(byOrder).at(-1)?.order ?? null;
  }

  private async isNormalWindow(windowId: number): Promise<boolean> {
    let t = this.windowTypes.get(windowId);
    if (!t) {
      try {
        const w = await this.c.windows.get(windowId);
        t = w.incognito ? 'incognito' : (w.type ?? 'normal');
      } catch {
        return false;
      }
      this.windowTypes.set(windowId, t);
    }
    return t === 'normal';
  }

  private async managedTab(tab: Tab) {
    if (this.hooks.isExcludedUrl?.(tab.url || tab.pendingUrl || '')) return false;
    return !tab.incognito && tab.id !== undefined && tab.id !== NO_TAB && (await this.isNormalWindow(tab.windowId));
  }

  async ensureSpace(): Promise<Space> {
    const first = (await this.db.spaces.toArray()).sort(byOrder)[0];
    if (first) return first;
    return this.createSpaceInternal('默认', '🏠');
  }

  /** 新建 Space；不给图标 / 颜色时自动挑，和其他 Space 不重复 */
  private async createSpaceInternal(name: string, emoji?: string, color?: string): Promise<Space> {
    const all = (await this.db.spaces.toArray()).sort(byOrder);
    const auto = emoji ? null : pickIcon('emoji', name, all.map(spaceIconOf));
    const space: Space = {
      id: this.uuid(),
      name,
      emoji: emoji ?? auto!.value,
      ...(auto ? { icon: auto } : {}),
      color: color || pickColor(all.map((s) => s.color)),
      order: keyAfter(all.at(-1)?.order),
      keepAlive: false,
      createdAt: this.now(),
      pinned: false,
      lastUsedAt: this.now(),
    };
    await this.db.spaces.add(space);
    await this.db.groups.bulkAdd([
      this.makeGroup(space.id, 'temp', '临时', 'a0'),
      this.makeGroup(space.id, 'default', '默认', 'a0'),
    ]);
    return space;
  }

  /** 窗口当前显示的 Space；未设置时用最近使用的 Space */
  async viewSpaceId(windowId: number): Promise<string> {
    const v = await this.db.windows.get(windowId);
    if (v && (await this.db.spaces.get(v.spaceId))) return v.spaceId;
    let sid = await getMeta<string | null>('lastSpaceId', null, this.db);
    if (!sid || !(await this.db.spaces.get(sid))) sid = (await this.ensureSpace()).id;
    await this.db.windows.put({ windowId, spaceId: sid });
    return sid;
  }

  private async setView(windowId: number, spaceId: string) {
    await this.db.windows.put({ windowId, spaceId });
    await setMeta('lastSpaceId', spaceId, this.db);
  }

  private requestOrderSync(windowId: number) {
    if (windowId === NO_TAB) return;
    this.hooks.scheduleOrderSync?.(windowId);
  }

  // ======================================================================
  // 条目生命周期
  // ======================================================================

  private async createEntryForTab(tab: Tab): Promise<Entry | undefined> {
    if (!(await this.managedTab(tab))) return;
    const tabId = tab.id!;
    const url = tab.url || tab.pendingUrl || '';
    const settings = await this.getSettings();
    const opener = tab.openerTabId !== undefined ? await this.entryByTab(tab.openerTabId) : undefined;
    const openerGroup = opener ? await this.db.groups.get(opener.groupId) : undefined;
    const spaceId = opener?.spaceId ?? (await this.viewSpaceId(tab.windowId));

    let group: Group;
    let order: string;
    let ask = false;
    if (openerGroup && openerGroup.kind !== 'temp' && settings.linkOpenTarget === 'opener') {
      group = openerGroup;
      // 放在来源条目之后
      const siblings = (await this.db.entries.where('groupId').equals(group.id).toArray()).sort(byOrder);
      const i = siblings.findIndex((e) => e.id === opener!.id);
      order = keyBetween(siblings[i]?.order, siblings[i + 1]?.order);
    } else {
      group = await this.groupOfKind(spaceId, 'temp');
      order = keyAfter(await this.lastEntryOrder(group.id));
      ask = !!(openerGroup && openerGroup.kind !== 'temp' && settings.linkOpenTarget === undefined);
    }

    const entry: Entry = {
      id: this.uuid(),
      spaceId,
      groupId: group.id,
      url,
      initialUrl: url,
      title: tab.title || url,
      favIconUrl: tab.favIconUrl || '',
      order,
      keepAlive: false,
      openerEntryId: opener?.id ?? null,
      wasOpen: false,
      createdAt: this.now(),
      lastActiveAt: this.now(),
      tabId,
      windowId: tab.windowId,
      discarded: !!tab.discarded,
      audible: !!tab.audible,
      restoreHint: null,
      fresh: true,
    };
    await this.db.entries.add(entry);
    if (ask) await this.db.asks.add({ id: this.uuid(), type: 'linkOpenTarget', entryId: entry.id, createdAt: this.now() });
    this.requestOrderSync(tab.windowId);
    return entry;
  }

  /** 把条目移入「最近移除」 */
  private async removeEntryRows(entries: Entry[], reason: RemoveReason) {
    if (!entries.length) return;
    const now = this.now();
    const rows: RemovedEntry[] = entries.map((e) => ({
      id: e.id,
      entry: {
        ...e,
        tabId: NO_TAB,
        windowId: reason === 'window' || reason === 'external' ? e.windowId : NO_TAB,
        discarded: false,
        audible: false,
      },
      removedAt: now,
      reason,
    }));
    await this.db.transaction('rw', this.db.entries, this.db.removed, this.db.asks, async () => {
      await this.db.removed.bulkPut(rows);
      await this.db.entries.bulkDelete(entries.map((e) => e.id));
      const ids = new Set(entries.map((e) => e.id));
      const asks = await this.db.asks.toArray();
      await this.db.asks.bulkDelete(
        asks.filter((a) => ids.has(a.entryId) || (a.type === 'duplicate' && ids.has(a.existingEntryId))).map((a) => a.id),
      );
    });
  }

  /**
   * 关闭真实标签。先解绑再关，这样随后到来的 onRemoved 找不到条目，自然不会被当作「插件外关闭」。
   * 如果会把某个窗口的标签全部关掉，先在那个窗口开一个新标签页，避免窗口（和侧边栏）消失。
   */
  private async closeTabs(tabIds: number[]) {
    const ids = tabIds.filter((t) => t !== NO_TAB);
    if (!ids.length) return;
    const closing = new Set(ids);
    ids.forEach((id) => this.closingTabs.add(id));
    const tabs = await this.c.tabs.query({});
    const byWindow = new Map<number, Tab[]>();
    for (const t of tabs) (byWindow.get(t.windowId) ?? byWindow.set(t.windowId, []).get(t.windowId)!).push(t);
    for (const [wid, wt] of byWindow) {
      if (wt.some((t) => closing.has(t.id!)) && wt.every((t) => closing.has(t.id!))) {
        await this.c.tabs.create({ windowId: wid, active: true });
      }
    }
    try {
      await this.c.tabs.remove(ids);
    } catch (e) {
      // 某些标签可能已经不存在
      for (const id of ids) await this.c.tabs.remove(id).catch(() => {});
    }
  }

  private async unbind(entries: Entry[], patch: Partial<Entry> = {}) {
    await this.db.entries.bulkUpdate(
      entries.map((e) => ({
        key: e.id,
        changes: { tabId: NO_TAB, windowId: NO_TAB, discarded: false, audible: false, ...patch },
      })),
    );
  }

  // ======================================================================
  // Chrome 事件
  // ======================================================================

  async onTabCreated(tab: Tab) {
    if (tab.id === undefined || this.closingTabs.has(tab.id)) return;
    await this.log('debug', 'event', `标签创建 #${tab.id}`, { url: tab.url || tab.pendingUrl, opener: tab.openerTabId, windowId: tab.windowId });
    if (await this.entryByTab(tab.id)) return; // 插件自己打开的，已绑定
    if (!(await this.managedTab(tab))) return;
    // 浏览器恢复 / Ctrl+Shift+T：尝试对应回原条目
    if (tab.openerTabId === undefined && (tab.url || tab.pendingUrl)) {
      if (await this.tryRestoreMatch(tab, tab.url || tab.pendingUrl || '')) return;
    }
    await this.createEntryForTab(tab);
  }

  async onTabUpdated(tabId: number, change: chrome.tabs.OnUpdatedInfo, tab: Tab) {
    if (this.closingTabs.has(tabId)) return;
    let entry = await this.entryByTab(tabId);
    if (!entry) {
      if (!tab.id) return;
      entry = await this.createEntryForTab(tab);
      if (!entry) return;
    }
    const patch: Partial<Entry> = {};
    if (change.title !== undefined) patch.title = change.title;
    if (change.favIconUrl !== undefined) patch.favIconUrl = change.favIconUrl;
    if (change.discarded !== undefined) patch.discarded = change.discarded;
    if (change.audible !== undefined) patch.audible = change.audible;
    if (change.url !== undefined && change.url !== entry.url) {
      patch.url = change.url;
      if (isTrivialUrl(entry.initialUrl) && !isTrivialUrl(change.url)) patch.initialUrl = change.url;
      if (!patch.title && tab.title) patch.title = tab.title;
    }
    if (Object.keys(patch).length) await this.db.entries.update(entry.id, patch);

    if (this.discardWhenReady.has(tabId) && change.status === 'complete') {
      this.discardWhenReady.delete(tabId);
      if (!tab.active && canDiscard(tab.url ?? '')) await this.discardTab(tabId, label(entry), '以休眠方式打开');
    }

    // 新标签第一次导航到实际网页：先看是否是恢复/重开，再做重复检测
    if (entry.fresh && change.url && !isTrivialUrl(change.url)) {
      await this.db.entries.update(entry.id, { fresh: false });
      const fresh = { ...entry, ...patch, fresh: false };
      if (!entry.openerEntryId && (await this.tryRestoreMatch(tab, change.url, fresh))) return;
      await this.checkDuplicate(fresh, tab);
    }
  }

  async onTabRemoved(tabId: number, info: chrome.tabs.OnRemovedInfo) {
    this.discardWhenReady.delete(tabId);
    this.closingTabs.delete(tabId);
    const entry = await this.entryByTab(tabId);
    if (!entry) return; // 插件自己关闭的标签已提前解绑
    const group = await this.db.groups.get(entry.groupId);
    const settings = await this.getSettings();
    const action = externalCloseAction(group?.kind ?? 'temp', settings);
    const reason: RemoveReason = info.isWindowClosing ? 'window' : 'external';
    await this.log('info', 'event', `在插件外关闭：${label(entry)} → ${action === 'remove' ? '移除' : '关闭（保留条目）'}`, {
      tabId,
      group: group?.kind,
      windowClosing: info.isWindowClosing,
    });
    if (action === 'remove') {
      await this.removeEntryRows([entry], reason);
    } else {
      const order = (await this.windowTabIndex(entry)) ?? 0;
      await this.unbind([entry], {
        restoreHint: { windowId: entry.windowId, index: order, until: this.now() + RESTORE_HINT_MS },
      });
    }
  }

  private async windowTabIndex(entry: Entry) {
    const inWindow = await this.db.entries.where('windowId').equals(entry.windowId).toArray();
    const groups = await this.db.groups.toArray();
    const spaces = await this.db.spaces.toArray();
    const s = await this.getSettings();
    const i = desiredWindowOrder(inWindow, groups, spaces, sortConfigOf(s)).findIndex((e) => e.id === entry.id);
    return i < 0 ? undefined : i;
  }

  async onTabActivated(info: chrome.tabs.OnActivatedInfo) {
    const entry = await this.entryByTab(info.tabId);
    if (!entry) return;
    await this.log('debug', 'event', `激活：${label(entry)}`, { tabId: info.tabId });
    const now = this.now();
    await this.db.entries.update(entry.id, { lastActiveAt: now });
    // 分组 / Space 的「最近使用」跟着条目走（按最近使用排序用）
    await this.db.groups.update(entry.groupId, { lastUsedAt: now });
    await this.db.spaces.update(entry.spaceId, { lastUsedAt: now });
    const v = await this.db.windows.get(info.windowId);
    if (!v || v.spaceId !== entry.spaceId) await this.setView(info.windowId, entry.spaceId);
  }

  async onTabAttached(tabId: number, info: chrome.tabs.OnAttachedInfo) {
    const entry = await this.entryByTab(tabId);
    if (!entry) return;
    await this.db.entries.update(entry.id, { windowId: info.newWindowId });
    if (!(await this.db.windows.get(info.newWindowId))) await this.setView(info.newWindowId, entry.spaceId);
    this.requestOrderSync(info.newWindowId);
  }

  async onTabMoved(tabId: number, info: chrome.tabs.OnMovedInfo) {
    if ((this.suppressMovesUntil.get(info.windowId) ?? 0) > this.now()) return;
    const s = await this.getSettings();
    if (!s.syncTabOrder || s.entrySort !== 'custom') return;
    const entry = await this.entryByTab(tabId);
    if (!entry) return;
    // 原生栏里拖动：同分组内反向同步顺序；跨分组拖动则复原
    const tabs = (await this.c.tabs.query({ windowId: info.windowId })).sort((a, b) => a.index - b.index);
    const groupEntries = (await this.db.entries.where('groupId').equals(entry.groupId).toArray()).sort(byOrder);
    const byTab = new Map(groupEntries.filter(isOpen).map((e) => [e.tabId, e]));
    const native = tabs.map((t) => byTab.get(t.id!)).filter((e): e is Entry => !!e && e.windowId === info.windowId);
    const newOrder = reorderFromNative(entry.id, native, groupEntries);
    await this.log('debug', 'event', `原生栏拖动：${label(entry)}${newOrder ? '（同步顺序）' : '（复原）'}`);
    if (newOrder) await this.db.entries.update(entry.id, { order: newOrder });
    this.requestOrderSync(info.windowId);
  }

  async onTabReplaced(addedTabId: number, removedTabId: number) {
    const entry = await this.entryByTab(removedTabId);
    if (entry) await this.db.entries.update(entry.id, { tabId: addedTabId });
  }

  async onWindowCreated(w: chrome.windows.Window) {
    if (w.id === undefined) return;
    this.windowTypes.set(w.id, w.incognito ? 'incognito' : (w.type ?? 'normal'));
    if (w.type !== 'normal' || w.incognito) return;
    if (!(await this.db.windows.get(w.id))) {
      const last = await getMeta<string | null>('lastSpaceId', null, this.db);
      if (last && (await this.db.spaces.get(last))) await this.db.windows.put({ windowId: w.id, spaceId: last });
    }
  }

  async onWindowRemoved(windowId: number) {
    this.windowTypes.delete(windowId);
    await this.db.windows.delete(windowId);
  }

  async onWindowFocusChanged(windowId: number) {
    const v = await this.db.windows.get(windowId);
    if (v) await setMeta('lastSpaceId', v.spaceId, this.db);
  }

  // ======================================================================
  // 重启 / 恢复对应
  // ======================================================================

  /**
   * 未知的新标签：如果网址与「最近在插件外关闭的条目」或「启动时待恢复的条目」一致，
   * 就把它重新绑定到原条目（而不是新建临时条目）。
   * fresh：该标签已经有了一个刚建的临时条目（首次导航时调用），对应成功则删掉它。
   */
  private async tryRestoreMatch(tab: Tab, url: string, fresh?: Entry): Promise<boolean> {
    const now = this.now();
    const graceUntil = await getMeta<number>('bootGraceUntil', 0, this.db);
    const inGrace = graceUntil > now;
    const key = urlKey(url);
    if (!key || isTrivialUrl(url)) return false;
    const entries = (await this.db.entries.where('url').equals(url).toArray()).concat(
      key !== url ? await this.db.entries.filter((e) => urlKey(e.url) === key && e.url !== url).toArray() : [],
    );
    const cands = entries.filter((e) => !isOpen(e) && e.restoreHint && (inGrace || e.restoreHint.until > now));
    let target: Entry | undefined = cands.sort((a, b) => (b.restoreHint!.until ?? 0) - (a.restoreHint!.until ?? 0))[0];
    let fromRemoved: RemovedEntry | undefined;
    if (!target) {
      const since = now - (inGrace ? WINDOW_REMOVED_MATCH_MS : RESTORE_HINT_MS);
      const removed = await this.db.removed.where('removedAt').above(since).toArray();
      fromRemoved = removed
        .filter((r) => (r.reason === 'window' || r.reason === 'external') && urlKey(r.entry.url) === key)
        .sort((a, b) => b.removedAt - a.removedAt)[0];
      if (!fromRemoved) return false;
    }
    if (fresh) await this.db.entries.delete(fresh.id);
    if (fromRemoved) target = await this.reviveRemoved(fromRemoved);
    await this.log('info', 'restore', `重新打开的标签对应回原条目：${label(target!)}${fromRemoved ? '（从最近移除恢复）' : ''}`, { tabId: tab.id });
    await this.db.entries.update(target!.id, {
      tabId: tab.id!,
      windowId: tab.windowId,
      discarded: !!tab.discarded,
      restoreHint: null,
      wasOpen: false,
      lastActiveAt: now,
    });
    this.requestOrderSync(tab.windowId);
    return true;
  }

  /** 把「最近移除」里的条目放回原分组（原分组不在则放进所在 Space 的默认分组） */
  private async reviveRemoved(r: RemovedEntry): Promise<Entry> {
    let group = await this.db.groups.get(r.entry.groupId);
    let spaceId = r.entry.spaceId;
    if (!(await this.db.spaces.get(spaceId))) spaceId = (await this.ensureSpace()).id;
    if (!group || group.spaceId !== spaceId) group = await this.groupOfKind(spaceId, 'default');
    const entry: Entry = {
      ...r.entry,
      spaceId,
      groupId: group.id,
      tabId: NO_TAB,
      windowId: NO_TAB,
      restoreHint: null,
      fresh: false,
    };
    const clash = await this.db.entries.where('groupId').equals(group.id).filter((e) => e.order === entry.order).first();
    if (clash) entry.order = keyAfter(await this.lastEntryOrder(group.id));
    await this.db.transaction('rw', this.db.entries, this.db.removed, async () => {
      await this.db.entries.put(entry);
      await this.db.removed.delete(r.id);
    });
    return entry;
  }

  /**
   * SW 启动时调用。
   * - install：首次安装，导入现有标签
   * - startup：浏览器刚启动（tabId 全部失效），把恢复回来的标签按网址重新对应
   * - wake：同一浏览器会话内 SW 被唤醒，校正绑定
   */
  async boot(kind: BootKind) {
    await this.ensureSpace();
    if (kind === 'install') {
      await this.importCurrentTabs();
      await this.log('info', 'boot', `首次安装：已导入 ${await this.db.entries.count()} 个标签`);
      return;
    }
    const allTabs = await this.c.tabs.query({});
    const tabs: Tab[] = [];
    for (const t of allTabs) if (await this.managedTab(t)) tabs.push(t);
    const now = this.now();

    // 扩展重新加载/更新时 storage.session 会被清空，看起来像「浏览器刚启动」，但 tabId 其实仍然有效。
    // 如果绝大多数绑定还能按 tabId + 网址对上，就按同一会话处理，避免无谓地全部重新匹配。
    if (kind === 'startup') {
      const bound = await this.db.entries.where('tabId').notEqual(NO_TAB).toArray();
      const live = new Map(tabs.map((t) => [t.id!, t]));
      const same = bound.filter((e) => {
        const t = live.get(e.tabId);
        return t && urlKey(t.url || t.pendingUrl || '') === urlKey(e.url);
      }).length;
      if (bound.length > 0 && same / bound.length >= 0.8) kind = 'wake';
    }
    await this.log(kind === 'startup' ? 'info' : 'debug', 'boot', kind === 'startup' ? `浏览器启动：重新对应 ${tabs.length} 个标签` : `后台唤醒：校正 ${tabs.length} 个标签的绑定`);

    if (kind === 'startup') {
      await setMeta('bootGraceUntil', now + BOOT_GRACE_MS, this.db);
      await this.db.windows.clear();
      // 上次还开着的条目全部失效
      const bound = await this.db.entries.where('tabId').notEqual(NO_TAB).toArray();
      const hints = new Map<string, number>();
      {
        const groups = await this.db.groups.toArray();
        const spaces = await this.db.spaces.toArray();
        const s = await this.getSettings();
        const byWin = new Map<number, Entry[]>();
        for (const e of bound) (byWin.get(e.windowId) ?? byWin.set(e.windowId, []).get(e.windowId)!).push(e);
        for (const list of byWin.values())
          desiredWindowOrder(list, groups, spaces, sortConfigOf(s)).forEach((e, i) => hints.set(e.id, i));
      }
      await this.db.entries.bulkUpdate(
        bound.map((e) => ({
          key: e.id,
          changes: {
            tabId: NO_TAB,
            windowId: NO_TAB,
            discarded: false,
            audible: false,
            restoreHint: { windowId: e.windowId, index: hints.get(e.id) ?? 0, until: now + RESTORE_HINT_MS },
          },
        })),
      );
      const withHint = await this.db.entries.filter((e) => !!e.restoreHint).toArray();
      const removed = (await this.db.removed.where('removedAt').above(now - WINDOW_REMOVED_MATCH_MS).toArray()).filter(
        (r) => r.reason === 'window',
      );
      const cands: Candidate[] = [
        ...withHint.map((e) => ({
          id: e.id,
          url: e.url,
          prevWindowId: e.restoreHint!.windowId,
          prevIndex: e.restoreHint!.index,
          priority: 0,
        })),
        ...removed.map((r) => ({ id: 'removed:' + r.id, url: r.entry.url, prevWindowId: r.entry.windowId, prevIndex: 0, priority: 1 })),
      ];
      const match = matchTabs(
        tabs.map((t) => ({ tabId: t.id!, windowId: t.windowId, index: t.index, url: t.url || t.pendingUrl || '' })),
        cands,
      );
      const removedById = new Map(removed.map((r) => [r.id, r]));
      const winSpaces = new Map<number, string[]>();
      for (const t of tabs) {
        let id = match.get(t.id!);
        if (!id) continue;
        if (id.startsWith('removed:')) id = (await this.reviveRemoved(removedById.get(id.slice(8))!)).id;
        await this.db.entries.update(id, {
          tabId: t.id!,
          windowId: t.windowId,
          discarded: !!t.discarded,
          restoreHint: null,
          fresh: false,
        });
        const e = await this.db.entries.get(id);
        if (e) (winSpaces.get(t.windowId) ?? winSpaces.set(t.windowId, []).get(t.windowId)!).push(e.spaceId);
      }
      for (const [wid, sids] of winSpaces) {
        const sid = inferWindowSpace(sids);
        if (sid) await this.setView(wid, sid);
      }
      for (const t of tabs) if (!match.has(t.id!)) await this.createEntryForTab(t);
    } else {
      // wake：同一会话，tabId 依然有效
      const live = new Map(tabs.map((t) => [t.id!, t]));
      const bound = await this.db.entries.where('tabId').notEqual(NO_TAB).toArray();
      const dead = bound.filter((e) => !live.has(e.tabId));
      await this.unbind(dead);
      for (const e of bound) {
        const t = live.get(e.tabId);
        if (t && (t.windowId !== e.windowId || !!t.discarded !== e.discarded))
          await this.db.entries.update(e.id, { windowId: t.windowId, discarded: !!t.discarded });
      }
      const boundIds = new Set(bound.map((e) => e.tabId));
      for (const t of tabs) if (!boundIds.has(t.id!)) await this.createEntryForTab(t);
      const wins = new Set(tabs.map((t) => t.windowId));
      const views = await this.db.windows.toArray();
      await this.db.windows.bulkDelete(views.filter((v) => !wins.has(v.windowId)).map((v) => v.windowId));
    }
    for (const wid of new Set(tabs.map((t) => t.windowId))) this.requestOrderSync(wid);
  }

  /** 首次安装：现有标签进「默认」分组；Chrome 原生分组导入为同名分组（仅此一次） */
  private async importCurrentTabs() {
    const space = await this.ensureSpace();
    const def = await this.groupOfKind(space.id, 'default');
    const allTabs = await this.c.tabs.query({});
    const tabs: Tab[] = [];
    for (const t of allTabs) if (await this.managedTab(t)) tabs.push(t);
    tabs.sort((a, b) => a.windowId - b.windowId || a.index - b.index);
    const nativeGroups = new Map<number, Group>();
    let gOrder: string | null = null;
    let lastOrder = await this.lastEntryOrder(def.id);
    const groupLast = new Map<string, string | null>();
    for (const t of tabs) {
      if (await this.entryByTab(t.id!)) continue;
      let group = def;
      if (t.groupId !== undefined && t.groupId !== -1 && this.c.tabGroups) {
        let g = nativeGroups.get(t.groupId);
        if (!g) {
          const ng = await this.c.tabGroups.get(t.groupId).catch(() => undefined);
          gOrder = keyAfter(gOrder);
          const title = ng?.title || '未命名分组';
          // 图标自动挑（同一 Space 里不重复）；颜色沿用 Chrome 分组自己的颜色
          const style = this.autoGroupStyle(await this.db.groups.where('spaceId').equals(space.id).toArray(), title);
          g = { ...this.makeGroup(space.id, 'normal', title, gOrder, ng?.color || style.color), icon: style.icon };
          await this.db.groups.add(g);
          nativeGroups.set(t.groupId, g);
        }
        group = g;
      }
      let order: string;
      if (group === def) order = lastOrder = keyAfter(lastOrder);
      else {
        order = keyAfter(groupLast.get(group.id) ?? null);
        groupLast.set(group.id, order);
      }
      const url = t.url || t.pendingUrl || '';
      await this.db.entries.add({
        id: this.uuid(),
        spaceId: space.id,
        groupId: group.id,
        url,
        initialUrl: url,
        title: t.title || url,
        favIconUrl: t.favIconUrl || '',
        order,
        keepAlive: false,
        openerEntryId: null,
        wasOpen: false,
        createdAt: this.now(),
        lastActiveAt: t.lastAccessed ?? this.now(),
        tabId: t.id!,
        windowId: t.windowId,
        discarded: !!t.discarded,
        audible: !!t.audible,
        restoreHint: null,
        fresh: false,
      });
    }
    for (const wid of new Set(tabs.map((t) => t.windowId))) await this.setView(wid, space.id);
  }

  // ======================================================================
  // 真实标签顺序同步
  // ======================================================================

  async syncOrder(windowId: number) {
    const s = await this.getSettings();
    if (!s.syncTabOrder) return;
    let tabs: Tab[];
    try {
      tabs = (await this.c.tabs.query({ windowId })).sort((a, b) => a.index - b.index);
    } catch {
      return;
    }
    const pinned = tabs.filter((t) => t.pinned).length;
    const current = tabs.filter((t) => !t.pinned).map((t) => t.id!);
    const entries = (await this.db.entries.where('windowId').equals(windowId).toArray()).filter(isOpen);
    const pinnedIds = new Set(tabs.filter((t) => t.pinned).map((t) => t.id));
    const desired = desiredWindowOrder(
      entries.filter((e) => !pinnedIds.has(e.tabId)),
      await this.db.groups.toArray(),
      await this.db.spaces.toArray(),
      sortConfigOf(s),
    ).map((e) => e.tabId);
    const moves = computeMoves(current, desired, pinned);
    if (!moves.length) return;
    this.suppressMovesUntil.set(windowId, this.now() + 1500);
    for (const m of moves) await this.c.tabs.move(m.tabId, { index: m.index }).catch(() => {});
    this.suppressMovesUntil.set(windowId, this.now() + 1500);
  }

  // ======================================================================
  // 自动回收
  // ======================================================================

  /** 收集所有已打开条目的回收判断 */
  private async reclaimInputs(): Promise<{ items: ReclaimInput[]; s: Settings; now: number }> {
    const s = await this.getSettings();
    const now = this.now();
    const tabs = await this.c.tabs.query({});
    const tabById = new Map(tabs.map((t) => [t.id!, t]));
    const bound = await this.db.entries.where('tabId').notEqual(NO_TAB).toArray();
    const groups = new Map((await this.db.groups.toArray()).map((g) => [g.id, g]));
    const spaces = new Map((await this.db.spaces.toArray()).map((sp) => [sp.id, sp]));
    const items = bound
      .filter((e) => tabById.has(e.tabId))
      .map((e) => {
        const t = tabById.get(e.tabId)!;
        return {
          entry: e,
          group: groups.get(e.groupId),
          space: spaces.get(e.spaceId),
          tab: { active: !!t.active, audible: !!t.audible, discarded: !!t.discarded, lastAccessed: t.lastAccessed, pinned: !!t.pinned },
        };
      });
    return { items, s, now };
  }

  /** 休眠一个标签，并把结果（含失败原因）写进日志 */
  private async discardTab(tabId: number, name: string, why: string): Promise<boolean> {
    try {
      const r = await this.c.tabs.discard(tabId);
      if (!r) {
        await this.log('warn', 'reclaim', `Chrome 拒绝休眠：${name}（${why}）`, { tabId });
        return false;
      }
      if (r.id !== undefined && r.id !== tabId) await this.onTabReplaced(r.id, tabId);
      await this.log('info', 'reclaim', `已休眠：${name}（${why}）`, { tabId });
      return true;
    } catch (e) {
      await this.log('error', 'reclaim', `休眠失败：${name}（${why}）：${(e as Error)?.message ?? e}`, { tabId });
      return false;
    }
  }

  async reclaimTick(opts: { manual?: boolean } = {}) {
    const s0 = await this.getSettings();
    const now0 = this.now();
    if (s0.purgeRemoved.enabled && s0.purgeRemoved.days > 0) {
      const n = await this.db.removed.where('removedAt').below(now0 - s0.purgeRemoved.days * 86400_000).delete();
      if (n) await this.log('info', 'reclaim', `清理「最近移除」中超过 ${s0.purgeRemoved.days} 天的 ${n} 个条目`);
    }
    // 过期的 restoreHint 清掉，避免无限增长的候选
    const grace = await getMeta<number>('bootGraceUntil', 0, this.db);
    if (grace < now0) {
      const stale = await this.db.entries.filter((e) => !!e.restoreHint && e.restoreHint.until < now0).toArray();
      if (stale.length) await this.db.entries.bulkUpdate(stale.map((e) => ({ key: e.id, changes: { restoreHint: null } })));
    }
    if (!s0.autoDiscard.enabled && !s0.autoClose.enabled) {
      if (opts.manual) await this.log('info', 'reclaim', '自动休眠和自动关闭都未开启');
      return;
    }
    const { items, s, now } = await this.reclaimInputs();
    const ex = explainReclaim(items, s, now);
    const byId = new Map(items.map((i) => [i.entry.id, i.entry]));
    const mins = (ms: number) => Math.round(ms / 60000);
    let discarded = 0;
    for (const x of ex.filter((x) => x.action === 'discard')) {
      const e = byId.get(x.entryId)!;
      if (await this.discardTab(e.tabId, label(e), `闲置 ${mins(x.idleMs)} 分钟`)) discarded++;
    }
    const closeIds = ex.filter((x) => x.action === 'close').map((x) => x.entryId);
    if (closeIds.length) {
      const close = closeIds.map((id) => byId.get(id)!);
      for (const e of close) await this.log('info', 'reclaim', `自动关闭：${label(e)}（闲置 ${mins(ex.find((x) => x.entryId === e.id)!.idleMs)} 分钟）`);
      await this.closeEntriesInternal(close, 'auto');
    }
    const waiting = ex.filter((x) => x.action === 'none' && x.discardInMs !== null && x.discardInMs > 0);
    const next = waiting.sort((a, b) => a.discardInMs! - b.discardInMs!)[0];
    await this.log(
      opts.manual ? 'info' : 'debug',
      'reclaim',
      `回收检查：已打开 ${ex.length} 个，休眠 ${discarded}，关闭 ${closeIds.length}` +
        (next ? `；最近一个将在约 ${Math.max(1, mins(next.discardInMs!))} 分钟后休眠：${label(byId.get(next.entryId)!)}` : ''),
    );
  }

  /** 手动触发一次回收检查（调试用） */
  async reclaimNow() {
    await this.reclaimTick({ manual: true });
  }

  /** 每个已打开标签的回收状态，供「日志与调试」页面展示 */
  async reclaimStatus(): Promise<(ReclaimExplain & { title: string; url: string; discarded: boolean; windowId: number })[]> {
    const { items, s, now } = await this.reclaimInputs();
    const byId = new Map(items.map((i) => [i.entry.id, i]));
    return explainReclaim(items, s, now).map((x) => {
      const i = byId.get(x.entryId)!;
      return { ...x, title: label(i.entry), url: i.entry.url, discarded: i.tab.discarded, windowId: i.entry.windowId };
    });
  }

  /** 立即休眠指定条目（右键菜单 / 调试页） */
  async discardEntries(ids: string[]) {
    const entries = (await this.db.entries.bulkGet(ids)).filter((e): e is Entry => !!e && isOpen(e));
    let ok = 0;
    for (const e of entries) {
      if (!canDiscard(e.url)) {
        await this.log('warn', 'reclaim', `不能休眠非网页标签：${label(e)}`);
        continue;
      }
      const [active] = await this.c.tabs.query({ active: true, windowId: e.windowId });
      if (active?.id === e.tabId) {
        await this.log('warn', 'reclaim', `不能休眠当前激活的标签：${label(e)}`);
        continue;
      }
      if (await this.discardTab(e.tabId, label(e), '手动')) ok++;
    }
    return ok;
  }

  // ======================================================================
  // 命令（侧边栏调用）
  // ======================================================================

  async openEntry(entryId: string, windowId: number, opts: { active?: boolean } = {}) {
    const active = opts.active ?? true;
    const e = await this.db.entries.get(entryId);
    if (!e) return;
    const s = await this.getSettings();
    if (isOpen(e)) {
      let targetWindow = e.windowId;
      if (e.windowId !== windowId && s.crossWindowClick === 'move') {
        await this.c.tabs.move(e.tabId, { windowId, index: -1 });
        await this.db.entries.update(e.id, { windowId });
        targetWindow = windowId;
        this.requestOrderSync(windowId);
      }
      if (active) {
        await this.c.tabs.update(e.tabId, { active: true });
        if (targetWindow !== windowId) await this.c.windows.update(targetWindow, { focused: true });
      }
    } else {
      const tab = await this.c.tabs.create({ windowId, url: e.url, active });
      await this.db.entries.update(e.id, {
        tabId: tab.id!,
        windowId,
        discarded: false,
        wasOpen: false,
        restoreHint: null,
        lastActiveAt: this.now(),
      });
      if (!active) this.discardWhenReady.add(tab.id!);
      this.requestOrderSync(windowId);
    }
    if (active) {
      await this.db.entries.update(e.id, { lastActiveAt: this.now() });
      const v = await this.db.windows.get(windowId);
      if (!v || v.spaceId !== e.spaceId) await this.setView(windowId, e.spaceId);
    }
  }

  private async closeEntriesInternal(entries: Entry[], reason: RemoveReason) {
    const open = entries.filter(isOpen);
    const groups = new Map((await this.db.groups.bulkGet([...new Set(open.map((e) => e.groupId))])).filter(Boolean).map((g) => [g!.id, g!]));
    const temp = open.filter((e) => groups.get(e.groupId)?.kind === 'temp');
    const grouped = open.filter((e) => groups.get(e.groupId)?.kind !== 'temp');
    await this.unbind(grouped);
    await this.removeEntryRows(temp, reason);
    await this.closeTabs(open.map((e) => e.tabId));
  }

  /** 关闭：分组条目只释放真实标签；临时区条目关闭即移除 */
  async closeEntries(ids: string[]) {
    const entries = (await this.db.entries.bulkGet(ids)).filter((e): e is Entry => !!e);
    await this.closeEntriesInternal(entries, 'user');
  }

  /** 移除：删除条目（进入「最近移除」），已打开的同时关闭标签 */
  async removeEntries(ids: string[], reason: RemoveReason = 'user') {
    const entries = (await this.db.entries.bulkGet(ids)).filter((e): e is Entry => !!e);
    const tabIds = entries.filter(isOpen).map((e) => e.tabId);
    await this.removeEntryRows(entries, reason);
    await this.closeTabs(tabIds);
    return entries.map((e) => e.id);
  }

  async restoreRemoved(ids: string[]) {
    const rows = (await this.db.removed.bulkGet(ids)).filter((r): r is RemovedEntry => !!r);
    for (const r of rows) await this.reviveRemoved(r);
  }

  async purgeRemovedNow(ids?: string[]) {
    if (ids) await this.db.removed.bulkDelete(ids);
    else await this.db.removed.clear();
  }

  /** 📌留下：临时条目转入分组（默认：来源分组 → 本 Space 默认分组） */
  async keepEntries(ids: string[], targetGroupId?: string) {
    const entries = (await this.db.entries.bulkGet(ids)).filter((e): e is Entry => !!e);
    for (const e of entries) {
      const g = await this.db.groups.get(e.groupId);
      if (g?.kind !== 'temp' && !targetGroupId) continue;
      let target = targetGroupId ? await this.db.groups.get(targetGroupId) : undefined;
      if (!target) {
        const opener = e.openerEntryId ? await this.db.entries.get(e.openerEntryId) : undefined;
        const openerGroup = opener ? await this.db.groups.get(opener.groupId) : undefined;
        const def = await this.groupOfKind(e.spaceId, 'default');
        target = (await this.db.groups.get(keepTargetGroup(e, openerGroup, def)))!;
      }
      await this.db.entries.update(e.id, {
        groupId: target.id,
        spaceId: target.spaceId,
        order: keyAfter(await this.lastEntryOrder(target.id)),
        initialUrl: e.url,
      });
      await this.db.asks.where('type').equals('linkOpenTarget').filter((a) => a.entryId === e.id).delete();
      if (isOpen(e)) this.requestOrderSync(e.windowId);
    }
  }

  /** 拖拽：把条目移到某分组，放在 beforeEntryId 之前（null = 末尾） */
  async moveEntries(ids: string[], groupId: string, beforeEntryId: string | null) {
    const group = await this.db.groups.get(groupId);
    if (!group) return;
    const moving = new Set(ids);
    const siblings = (await this.db.entries.where('groupId').equals(groupId).toArray())
      .filter((e) => !moving.has(e.id))
      .sort(byOrder);
    const bi = beforeEntryId ? siblings.findIndex((e) => e.id === beforeEntryId) : -1;
    const after = bi >= 0 ? siblings[bi - 1]?.order : siblings.at(-1)?.order;
    const before = bi >= 0 ? siblings[bi].order : null;
    const entries = (await this.db.entries.bulkGet(ids)).filter((e): e is Entry => !!e);
    // 保持被拖条目之间原有的相对顺序（侧边栏里的显示顺序由调用方传入的 ids 顺序决定）
    let prev = after ?? null;
    const windows = new Set<number>();
    for (const e of entries) {
      const order = keyBetween(prev, before);
      prev = order;
      await this.db.entries.update(e.id, { groupId, spaceId: group.spaceId, order });
      if (isOpen(e)) windows.add(e.windowId);
    }
    await this.db.asks.where('type').equals('linkOpenTarget').filter((a) => moving.has(a.entryId)).delete();
    windows.forEach((w) => this.requestOrderSync(w));
  }

  /** 拖到 Space 图标上：临时条目 → 目标临时区，其余 → 目标默认分组 */
  async moveEntriesToSpace(ids: string[], spaceId: string) {
    const entries = (await this.db.entries.bulkGet(ids)).filter((e): e is Entry => !!e);
    const temp = await this.groupOfKind(spaceId, 'temp');
    const def = await this.groupOfKind(spaceId, 'default');
    for (const e of entries) {
      if (e.spaceId === spaceId) continue;
      const g = await this.db.groups.get(e.groupId);
      const target = g?.kind === 'temp' ? temp : def;
      await this.moveEntries([e.id], target.id, null);
    }
  }

  async setKeepAlive(kind: 'entry' | 'group' | 'space', ids: string[], value: boolean) {
    const table = kind === 'entry' ? this.db.entries : kind === 'group' ? this.db.groups : this.db.spaces;
    await (table as typeof this.db.groups).bulkUpdate(ids.map((id) => ({ key: id, changes: { keepAlive: value } })));
  }

  /** 单独设置条目 / 分组的自动休眠时间（分钟）；null = 跟随上一级 */
  async setDiscardMinutes(kind: 'entry' | 'group', ids: string[], minutes: number | null) {
    const m = minutes === null ? null : Math.max(1, Math.round(minutes));
    const table = kind === 'entry' ? this.db.entries : this.db.groups;
    await (table as typeof this.db.groups).bulkUpdate(ids.map((id) => ({ key: id, changes: { discardMinutes: m } })));
    await this.log('info', 'reclaim', `设置${kind === 'entry' ? '条目' : '分组'}的休眠时间：${m === null ? '跟随上一级' : m + ' 分钟'}（${ids.length} 个）`);
  }

  async resetToInitial(entryId: string) {
    const e = await this.db.entries.get(entryId);
    if (!e || !e.initialUrl) return;
    if (isOpen(e)) await this.c.tabs.update(e.tabId, { url: e.initialUrl });
    else await this.db.entries.update(e.id, { url: e.initialUrl });
  }

  /**
   * 新建分组。颜色为空、图标为 undefined 时自动挑，和同一个 Space 里的其他分组不重复；
   * 图标传 null 表示明确不要图标。
   */
  async createGroup(spaceId: string, name: string, color?: string | null, icon?: Group['icon']) {
    const all = await this.db.groups.where('spaceId').equals(spaceId).toArray();
    const groups = all.filter((g) => g.kind === 'normal').sort(byOrder);
    const style = this.autoGroupStyle(all, name);
    const g = {
      ...this.makeGroup(spaceId, 'normal', name, keyAfter(groups.at(-1)?.order), color || style.color),
      icon: icon === undefined ? style.icon : icon,
    };
    await this.db.groups.add(g);
    return g.id;
  }

  async updateGroup(groupId: string, patch: Partial<Pick<Group, 'name' | 'color' | 'icon' | 'collapsed' | 'keepAlive'>>) {
    const g = await this.db.groups.get(groupId);
    // 临时区和默认分组的名字固定
    if (g && g.kind !== 'normal' && 'name' in patch) patch = { ...patch, name: g.name };
    await this.db.groups.update(groupId, patch);
  }

  /** 删除分组：其中条目移入「最近移除」（已打开的关闭） */
  async deleteGroup(groupId: string) {
    const g = await this.db.groups.get(groupId);
    if (!g || g.kind !== 'normal') return;
    const entries = await this.db.entries.where('groupId').equals(groupId).toArray();
    await this.removeEntries(entries.map((e) => e.id), 'group-deleted');
    await this.db.groups.delete(groupId);
  }

  async reorderGroup(groupId: string, beforeGroupId: string | null) {
    const g = await this.db.groups.get(groupId);
    if (!g || g.kind !== 'normal') return;
    const list = (await this.db.groups.where('spaceId').equals(g.spaceId).toArray())
      .filter((x) => x.kind === 'normal' && x.id !== groupId)
      .sort(byOrder);
    const bi = beforeGroupId ? list.findIndex((x) => x.id === beforeGroupId) : -1;
    const order = bi >= 0 ? keyBetween(list[bi - 1]?.order, list[bi].order) : keyAfter(list.at(-1)?.order);
    await this.db.groups.update(groupId, { order });
    await this.syncWindowsOfSpace(g.spaceId);
  }

  private async syncWindowsOfSpace(spaceId: string) {
    const ws = new Set((await this.db.entries.where('spaceId').equals(spaceId).toArray()).filter(isOpen).map((e) => e.windowId));
    ws.forEach((w) => this.requestOrderSync(w));
  }

  /**
   * 把一个分组（通常是临时区）里的全部条目移到另一个分组；
   * target 为 { newGroupName } 时先新建分组。返回目标分组 id。
   */
  async moveAllEntries(fromGroupId: string, target: { groupId: string } | { newGroupName: string }) {
    const from = await this.db.groups.get(fromGroupId);
    if (!from) return null;
    const toId = 'groupId' in target ? target.groupId : await this.createGroup(from.spaceId, target.newGroupName);
    const ids = (await this.db.entries.where('groupId').equals(fromGroupId).toArray()).sort(byOrder).map((e) => e.id);
    if (ids.length) await this.moveEntries(ids, toId, null);
    return toId;
  }

  /** 一键展开 / 收起某个 Space 的所有分组 */
  async setGroupsCollapsed(spaceId: string, collapsed: boolean) {
    const groups = await this.db.groups.where('spaceId').equals(spaceId).toArray();
    await this.db.groups.bulkUpdate(groups.map((g) => ({ key: g.id, changes: { collapsed } })));
  }

  /** 以休眠方式打开整组（不激活） */
  async openGroup(groupId: string, windowId: number) {
    await this.db.groups.update(groupId, { lastUsedAt: this.now() });
    const entries = (await this.db.entries.where('groupId').equals(groupId).toArray()).sort(byOrder).filter((e) => !isOpen(e));
    for (const e of entries) await this.openEntry(e.id, windowId, { active: false });
  }

  async closeGroup(groupId: string) {
    const entries = (await this.db.entries.where('groupId').equals(groupId).toArray()).filter(isOpen);
    await this.closeEntriesInternal(entries, 'user');
  }

  async clearTemp(spaceId: string) {
    const temp = await this.groupOfKind(spaceId, 'temp');
    const entries = await this.db.entries.where('groupId').equals(temp.id).toArray();
    return this.removeEntries(entries.map((e) => e.id));
  }

  async createSpace(name: string, emoji: string, color?: string, icon?: Space['icon']) {
    const sp = await this.createSpaceInternal(name, emoji, color);
    if (icon) await this.db.spaces.update(sp.id, { icon, emoji: icon.kind === 'emoji' ? icon.value : emoji });
    return sp.id;
  }

  async updateSpace(spaceId: string, patch: Partial<Pick<Space, 'name' | 'emoji' | 'icon' | 'color' | 'keepAlive' | 'pinned'>>) {
    if (patch.icon?.kind === 'emoji') patch = { ...patch, emoji: patch.icon.value };
    await this.db.spaces.update(spaceId, patch);
  }

  /**
   * 新开一个空白标签页。不指定分组 → 由 onCreated 放进当前 Space 的临时区；
   * 指定分组 → 直接作为该分组的条目（关闭后保留）。
   */
  async newTab(windowId: number, groupId?: string) {
    const group = groupId ? await this.db.groups.get(groupId) : undefined;
    const tab = await this.c.tabs.create({ windowId, active: true });
    if (!group || group.kind === 'temp') return;
    const url = tab.url || tab.pendingUrl || 'chrome://newtab/';
    await this.db.entries.add({
      id: this.uuid(),
      spaceId: group.spaceId,
      groupId: group.id,
      url,
      initialUrl: url,
      title: '新标签页',
      favIconUrl: '',
      order: keyAfter(await this.lastEntryOrder(group.id)),
      keepAlive: false,
      openerEntryId: null,
      wasOpen: false,
      createdAt: this.now(),
      lastActiveAt: this.now(),
      tabId: tab.id!,
      windowId,
      discarded: false,
      audible: false,
      restoreHint: null,
      fresh: true,
    });
    const v = await this.db.windows.get(windowId);
    if (!v || v.spaceId !== group.spaceId) await this.setView(windowId, group.spaceId);
    this.requestOrderSync(windowId);
  }

  /** 删除 Space：条目移入「最近移除」；显示它的窗口切到另一个 Space。至少保留一个 Space。 */
  async deleteSpace(spaceId: string) {
    const spaces = (await this.db.spaces.toArray()).sort(byOrder);
    if (spaces.length <= 1) throw new Error('至少需要保留一个 Space');
    const fallback = spaces.find((s) => s.id !== spaceId)!;
    const views = await this.db.windows.where('spaceId').equals(spaceId).toArray();
    for (const v of views) await this.setView(v.windowId, fallback.id);
    if ((await getMeta('lastSpaceId', null, this.db)) === spaceId) await setMeta('lastSpaceId', fallback.id, this.db);
    const entries = await this.db.entries.where('spaceId').equals(spaceId).toArray();
    await this.removeEntries(entries.map((e) => e.id), 'space-deleted');
    await this.db.groups.where('spaceId').equals(spaceId).delete();
    await this.db.spaces.delete(spaceId);
  }

  async reorderSpace(spaceId: string, beforeSpaceId: string | null) {
    const list = (await this.db.spaces.toArray()).filter((s) => s.id !== spaceId).sort(byOrder);
    const bi = beforeSpaceId ? list.findIndex((s) => s.id === beforeSpaceId) : -1;
    const order = bi >= 0 ? keyBetween(list[bi - 1]?.order, list[bi].order) : keyAfter(list.at(-1)?.order);
    await this.db.spaces.update(spaceId, { order });
  }

  /**
   * 在窗口里切换 Space。
   * close 模式：关闭本窗口内不属于新 Space 的标签（记 wasOpen），恢复新 Space 上次开着的条目（休眠）。
   * keep 模式：只切换视图，激活新 Space 在本窗口最近使用的标签。
   */
  async switchSpace(windowId: number, spaceId: string, opts: { activate?: boolean } = {}) {
    // activate=false：调用方是「固定标签页」界面，切换后应留在界面里，不把用户带到别的标签
    const activate = opts.activate ?? true;
    const s = await this.getSettings();
    const old = await this.viewSpaceId(windowId);
    if (old === spaceId || !(await this.db.spaces.get(spaceId))) return;
    await this.setView(windowId, spaceId);
    await this.db.spaces.update(spaceId, { lastUsedAt: this.now() });
    const newName = (await this.db.spaces.get(spaceId))?.name;
    await this.log('info', 'space', `窗口 ${windowId} 切换到 Space「${newName}」（${s.spaceSwitchMode === 'close' ? '关闭旧标签' : '只切换视图'}）`);
    const inWindow = (await this.db.entries.where('windowId').equals(windowId).toArray()).filter(isOpen);
    const mine = inWindow.filter((e) => e.spaceId === spaceId);

    if (s.spaceSwitchMode !== 'close') {
      const recent = mine.sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
      if (recent && activate) await this.c.tabs.update(recent.tabId, { active: true });
      return;
    }

    const leaving = inWindow.filter((e) => e.spaceId !== spaceId);
    const toRestore = (await this.db.entries.where('spaceId').equals(spaceId).toArray()).filter((e) => e.wasOpen && !isOpen(e));
    const activateTarget = activate ? [...mine, ...toRestore].sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0] : undefined;
    const groups = await this.db.groups.toArray();
    const spaces = await this.db.spaces.toArray();
    for (const e of desiredWindowOrder(toRestore, groups, spaces, sortConfigOf(s))) {
      const isTarget = e.id === activateTarget?.id;
      const tab = await this.c.tabs.create({ windowId, url: e.url, active: isTarget });
      await this.db.entries.update(e.id, { tabId: tab.id!, windowId, wasOpen: false, discarded: false, restoreHint: null });
      if (!isTarget) this.discardWhenReady.add(tab.id!);
    }
    if (activateTarget && isOpen(activateTarget)) await this.c.tabs.update(activateTarget.tabId, { active: true });
    if (!activateTarget && activate) await this.c.tabs.create({ windowId, active: true }); // 空 Space：开一个新标签页
    await this.unbind(leaving, { wasOpen: true });
    await this.closeTabs(leaving.map((e) => e.tabId));
    this.requestOrderSync(windowId);
  }

  /** 首次询问（链接新开）回答后：若选「直接进来源分组」，把之前临时放进临时区的条目移过去 */
  async resolveLinkOpenAsks(choice: 'temp' | 'opener') {
    const asks = (await this.db.asks.where('type').equals('linkOpenTarget').toArray()) as Extract<Ask, { type: 'linkOpenTarget' }>[];
    if (choice === 'opener') {
      for (const a of asks) {
        const e = await this.db.entries.get(a.entryId);
        if (!e?.openerEntryId) continue;
        const g = await this.db.groups.get(e.groupId);
        if (g?.kind !== 'temp') continue;
        const opener = await this.db.entries.get(e.openerEntryId);
        const og = opener ? await this.db.groups.get(opener.groupId) : undefined;
        if (og && og.kind !== 'temp') await this.moveEntries([e.id], og.id, null);
      }
    }
    await this.db.asks.bulkDelete(asks.map((a) => a.id));
  }

  // ---- 重复检测 ----

  private async findDuplicate(entry: Entry): Promise<Entry | undefined> {
    const key = urlKey(entry.url);
    if (!key) return;
    const same = (await this.db.entries.where('url').equals(entry.url).toArray()).filter((e) => e.id !== entry.id);
    const loose = same.length
      ? same
      : await this.db.entries.filter((e) => e.id !== entry.id && urlKey(e.url) === key).toArray();
    return loose.sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.lastActiveAt - a.lastActiveAt)[0];
  }

  private async checkDuplicate(entry: Entry, tab: Tab) {
    const dup = await this.findDuplicate(entry);
    if (!dup) return;
    const s = await this.getSettings();
    await this.log('info', 'event', `重复网址：${label(entry)}（${s.duplicateAction === 'jump' ? '跳到已有条目' : '等待用户选择'}）`);
    if (s.duplicateAction === 'jump') {
      await this.jumpToExisting(entry, dup, tab.windowId);
    } else {
      await this.db.asks.add({ id: this.uuid(), type: 'duplicate', entryId: entry.id, existingEntryId: dup.id, createdAt: this.now() });
    }
  }

  private async jumpToExisting(fresh: Entry, existing: Entry, windowId: number) {
    const tabId = fresh.tabId;
    await this.removeEntryRows([fresh], 'duplicate');
    await this.openEntry(existing.id, windowId);
    if (tabId !== NO_TAB) await this.closeTabs([tabId]);
  }

  /** 处理一条重复提示：jump = 关掉新标签并跳到已有条目；keep = 保留两个 */
  async resolveDuplicateAsk(askId: string, action: 'jump' | 'keep', windowId: number) {
    const a = await this.db.asks.get(askId);
    if (!a || a.type !== 'duplicate') return;
    await this.db.asks.delete(askId);
    if (action === 'keep') return;
    const fresh = await this.db.entries.get(a.entryId);
    const existing = await this.db.entries.get(a.existingEntryId);
    if (fresh && existing) await this.jumpToExisting(fresh, existing, isOpen(fresh) ? fresh.windowId : windowId);
  }

  /** 合并重复：同一网址的条目只保留一个（优先已打开、分组内、最近使用），其余移除 */
  async mergeDuplicates(spaceId?: string) {
    const all = spaceId ? await this.db.entries.where('spaceId').equals(spaceId).toArray() : await this.db.entries.toArray();
    const groups = new Map((await this.db.groups.toArray()).map((g) => [g.id, g]));
    const byKey = new Map<string, Entry[]>();
    for (const e of all) {
      if (isTrivialUrl(e.url)) continue;
      const k = urlKey(e.url);
      (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(e);
    }
    const remove: string[] = [];
    for (const list of byKey.values()) {
      if (list.length < 2) continue;
      list.sort(
        (a, b) =>
          Number(isOpen(b)) - Number(isOpen(a)) ||
          Number(groups.get(b.groupId)?.kind !== 'temp') - Number(groups.get(a.groupId)?.kind !== 'temp') ||
          b.lastActiveAt - a.lastActiveAt,
      );
      remove.push(...list.slice(1).map((e) => e.id));
    }
    await this.removeEntries(remove, 'duplicate');
    return remove;
  }

  // ---- 导入导出 ----

  async exportData() {
    return {
      format: 'tabspace',
      version: 1,
      exportedAt: new Date(this.now()).toISOString(),
      spaces: await this.db.spaces.toArray(),
      groups: await this.db.groups.toArray(),
      entries: (await this.db.entries.toArray()).map((e) => ({
        ...e,
        tabId: NO_TAB,
        windowId: NO_TAB,
        discarded: false,
        audible: false,
        restoreHint: null,
        fresh: false,
        wasOpen: e.wasOpen || isOpen(e),
      })),
    };
  }

  /**
   * 导入数据。
   * merge：按 id 合并（已存在的 Space/分组/条目跳过）；replace：清空后导入（当前开着的标签保留为临时条目）。
   */
  async importData(data: Awaited<ReturnType<Engine['exportData']>>, mode: 'merge' | 'replace') {
    if (!data || data.format !== 'tabspace' || !Array.isArray(data.spaces)) throw new Error('不是有效的 tabspace 数据文件');
    const strip = (e: Entry): Entry => ({
      ...e,
      tabId: NO_TAB,
      windowId: NO_TAB,
      discarded: false,
      audible: false,
      restoreHint: null,
      fresh: false,
    });
    if (mode === 'replace') {
      const open = await this.db.entries.where('tabId').notEqual(NO_TAB).toArray();
      await this.db.transaction('rw', [this.db.spaces, this.db.groups, this.db.entries, this.db.windows, this.db.asks], async () => {
        await this.db.spaces.clear();
        await this.db.groups.clear();
        await this.db.entries.clear();
        await this.db.windows.clear();
        await this.db.asks.clear();
        await this.db.spaces.bulkAdd(data.spaces);
        await this.db.groups.bulkAdd(data.groups);
        await this.db.entries.bulkAdd(data.entries.map(strip));
      });
      // 当前开着的标签：网址能对上导入条目的就绑定，否则放进临时区
      const sp = await this.ensureSpace();
      for (const o of open) {
        const match = await this.db.entries.filter((e) => !isOpen(e) && urlKey(e.url) === urlKey(o.url)).first();
        if (match) {
          await this.db.entries.update(match.id, { tabId: o.tabId, windowId: o.windowId, wasOpen: false });
        } else {
          const temp = await this.groupOfKind(sp.id, 'temp');
          await this.db.entries.add({ ...o, spaceId: sp.id, groupId: temp.id, order: keyAfter(await this.lastEntryOrder(temp.id)) });
        }
      }
      const wins = new Set(open.map((o) => o.windowId));
      for (const w of wins) {
        await this.setView(w, sp.id);
        this.requestOrderSync(w);
      }
    } else {
      const haveSpaces = new Set((await this.db.spaces.toArray()).map((s) => s.id));
      const haveGroups = new Set((await this.db.groups.toArray()).map((g) => g.id));
      const haveEntries = new Set((await this.db.entries.toArray()).map((e) => e.id));
      await this.db.spaces.bulkAdd(data.spaces.filter((s) => !haveSpaces.has(s.id)));
      // 已有 Space 的 temp/default 分组只保留一份
      const newGroups = data.groups.filter((g) => !haveGroups.has(g.id));
      const remap = new Map<string, string>();
      for (const g of newGroups) {
        if (g.kind !== 'normal' && haveSpaces.has(g.spaceId)) {
          remap.set(g.id, (await this.groupOfKind(g.spaceId, g.kind)).id);
        } else await this.db.groups.add(g);
      }
      await this.db.entries.bulkAdd(
        data.entries
          .filter((e) => !haveEntries.has(e.id))
          .map((e) => strip({ ...e, groupId: remap.get(e.groupId) ?? e.groupId })),
      );
    }
    return { spaces: data.spaces.length, groups: data.groups.length, entries: data.entries.length };
  }

  /**
   * 导入简单结构的链接（OneTab 导出的 HTML 等）。
   * 同名的 Space / 分组直接复用；同一个网址（按 urlKey，忽略 #hash）只保留先遇到的那条，
   * 已有条目不移动、不改动。直接挂在记录下的链接放进默认分组。
   */
  async importLinks(data: LinkImportData) {
    if (!data || !Array.isArray(data.spaces)) throw new Error('不是有效的链接导入数据');
    const seen = new Set((await this.db.entries.toArray()).map((e) => urlKey(e.url)).filter(Boolean));
    const spacesByName = new Map((await this.db.spaces.toArray()).map((s) => [s.name.trim(), s]));
    const lastByGroup = new Map<string, string | null>();
    const rows: Entry[] = [];
    let spaces = 0;
    let groups = 0;
    let skipped = 0;

    const ensureSpace = async (name: string) => {
      const hit = spacesByName.get(name);
      if (hit) return hit;
      const created = await this.createSpaceInternal(name);
      spacesByName.set(name, created);
      spaces++;
      return created;
    };

    const ensureGroup = async (spaceId: string, name: string) => {
      const groupsInSpace = await this.db.groups.where('spaceId').equals(spaceId).toArray();
      const hit = groupsInSpace.find((g) => g.name.trim() === name);
      if (hit) return hit;
      const id = await this.createGroup(spaceId, name);
      groups++;
      return (await this.db.groups.get(id))!;
    };

    /** 先过滤掉已有 / 本次已出现的网址，避免为了一份全是重复链接的记录新建空 Space */
    const takeNewLinks = (links: LinkImportData['spaces'][number]['links']) => {
      const out: { url: string; title: string }[] = [];
      for (const raw of links ?? []) {
        const link: Partial<LinkImportLink> = typeof raw === 'string' ? { url: raw } : (raw ?? {});
        const url = typeof link.url === 'string' ? link.url.trim() : '';
        if (!url || isTrivialUrl(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url)) continue;
        const key = urlKey(url);
        if (seen.has(key)) {
          skipped++;
          continue;
        }
        seen.add(key);
        out.push({ url, title: (typeof link.title === 'string' && link.title.trim()) || url });
      }
      return out;
    };

    const append = async (spaceId: string, group: Group, links: { url: string; title: string }[]) => {
      let last = lastByGroup.get(group.id);
      if (last === undefined) last = await this.lastEntryOrder(group.id);
      for (const { url, title } of links) {
        last = keyAfter(last);
        rows.push({
          id: this.uuid(),
          spaceId,
          groupId: group.id,
          url,
          initialUrl: url,
          title,
          favIconUrl: '',
          order: last,
          keepAlive: false,
          openerEntryId: null,
          wasOpen: false,
          createdAt: this.now(),
          lastActiveAt: this.now(),
          tabId: NO_TAB,
          windowId: NO_TAB,
          discarded: false,
          audible: false,
          restoreHint: null,
          fresh: false,
        });
      }
      lastByGroup.set(group.id, last);
    };

    for (const input of data.spaces) {
      const name = typeof input?.name === 'string' ? input.name.trim() : '';
      if (!name) continue;
      const direct = takeNewLinks(input.links);
      const inputGroups: { name: string; links: { url: string; title: string }[] }[] = [];
      for (const g of input.groups ?? []) {
        const groupName = typeof g?.name === 'string' ? g.name.trim() : '';
        const links = takeNewLinks(g.links);
        if (groupName && links.length) inputGroups.push({ name: groupName, links });
      }
      if (!direct.length && !inputGroups.length) continue;
      const sp = await ensureSpace(name);
      const def = await this.groupOfKind(sp.id, 'default');
      await append(sp.id, def, direct);
      for (const g of inputGroups) await append(sp.id, await ensureGroup(sp.id, g.name), g.links);
    }
    if (rows.length) await this.db.entries.bulkAdd(rows);
    return { spaces, groups, entries: rows.length, skipped };
  }

  /** 快捷键：留下当前窗口的激活标签 */
  async keepActiveTab(windowId: number) {
    const [tab] = await this.c.tabs.query({ active: true, windowId });
    if (!tab?.id) return;
    const e = await this.entryByTab(tab.id);
    if (e) await this.keepEntries([e.id]);
  }

  /** 侧边栏工具：显示顺序下的分组（含临时区位置） */
  async groupsInDisplayOrder(spaceId: string) {
    const s = await this.getSettings();
    return sortGroups(await this.db.groups.where('spaceId').equals(spaceId).toArray(), s.tempPosition, s.groupSort);
  }
}
