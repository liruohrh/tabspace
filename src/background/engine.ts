import { pickColor, pickIcon, spaceIconOf } from '../core/autoStyle';
import type { TabspaceDB } from '../core/db';
import { getMeta, setMeta } from '../core/db';
import type { LinkImportData, LinkImportLink } from '../core/linkImport';
import type { Ask, Entry, Group, GroupKind, LogCat, LogLevel, RemoveReason, RemovedEntry, Space } from '../core/model';
import { NO_TAB, isOpen } from '../core/model';
import {
  byOrder,
  computeMoves,
  desiredWindowOrder,
  keyAfter,
  keyBetween,
  reorderFromNative,
  sortConfigOf,
  sortEntries,
  sortGroups,
} from '../core/order';
import { type ReclaimExplain, type ReclaimInput, autoCloseOn, autoDiscardOn, canDiscard, explainReclaim, externalCloseAction, isTrivialUrl, keepTargetGroup, urlKey } from '../core/policy';
import { type Candidate, inferWindowSpace, matchTabs } from '../core/reconcile';
import type { DuplicateScope, Settings } from '../core/settings';
import type { UndoPatch } from '../core/undo';
import { t } from '../i18n/runtime';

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
    reload(id: number): Promise<void>;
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
const PENDING_STARTUP_RESTORE_KEY = 'pendingStartupRestore';

/** 浏览器重启后、等待用户决定是否恢复的快照（存 meta，JSON 序列化） */
interface PendingStartupRestore {
  /** 上次还开着、但没被 Chrome 恢复的标签对应回原条目的条目（附重启前所在窗口） */
  entries: { entryId: string; windowId: number }[];
  /** 重启前的窗口 → 现在的窗口（由已对应上的标签推断） */
  windowMap: Record<string, number>;
  /** 重启前各窗口显示的 Space */
  windowSpaces: Record<string, string>;
}

/** 编辑条目时把网址规范化：去空白；没有协议头时补 https:// */
function normalizeEntryUrl(raw: string): string {
  const url = raw.trim();
  if (!url) return '';
  return /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
}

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
  /** 重启恢复时「激活标签但不改变窗口视图」：自动激活的恢复标签不要把视图从重启前的 Space 切走 */
  private keepViewOnActivate = new Set<number>();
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
    const ng = this.makeGroup(spaceId, kind, kind === 'temp' ? t.temp : t.default, 'a0');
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
    return this.createSpaceInternal(t.default, '🏠');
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
      this.makeGroup(space.id, 'temp', t.temp, 'a0'),
      this.makeGroup(space.id, 'default', t.default, 'a0'),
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
        asks
          .filter((a) => a.type !== 'startupRestore' && (ids.has(a.entryId) || (a.type === 'duplicate' && ids.has(a.existingEntryId))))
          .map((a) => a.id),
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
    await this.log('debug', 'event', t.engineLogs.tagCreated(tab.id!), { url: tab.url || tab.pendingUrl, opener: tab.openerTabId, windowId: tab.windowId });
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
      if (!tab.active && canDiscard(tab.url ?? '')) await this.discardTab(tabId, label(entry), t.engineLogs.whyOpenAsleep);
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
    this.keepViewOnActivate.delete(tabId);
    const entry = await this.entryByTab(tabId);
    if (!entry) return; // 插件自己关闭的标签已提前解绑
    const group = await this.db.groups.get(entry.groupId);
    const settings = await this.getSettings();
    const action = externalCloseAction(group?.kind ?? 'temp', settings);
    const reason: RemoveReason = info.isWindowClosing ? 'window' : 'external';
    await this.log('info', 'event', t.engineLogs.externalClose(label(entry), action === 'remove'), {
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
    await this.log('debug', 'event', t.engineLogs.activated(label(entry)), { tabId: info.tabId });
    const now = this.now();
    await this.db.entries.update(entry.id, { lastActiveAt: now });
    // 分组 / Space 的「最近使用」跟着条目走（按最近使用排序用）
    await this.db.groups.update(entry.groupId, { lastUsedAt: now });
    await this.db.spaces.update(entry.spaceId, { lastUsedAt: now });
    // 重启恢复时自动激活的标签：保留刚恢复的窗口视图（重启前该窗口的 Space）
    if (this.keepViewOnActivate.delete(info.tabId)) return;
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
    await this.log('debug', 'event', t.engineLogs.nativeMoved(label(entry), !!newOrder));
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
    await this.log('info', 'restore', t.engineLogs.tabRestored(label(target!), !!fromRemoved), { tabId: tab.id });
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

  // ---- 浏览器重启恢复 ----

  /** 当前所有普通（非无痕）窗口 */
  private async normalWindows(): Promise<chrome.windows.Window[]> {
    try {
      const wins = await this.c.windows.getAll({ windowTypes: ['normal'] });
      return wins.filter((w) => w.id !== undefined && w.type === 'normal' && !w.incognito);
    } catch {
      return [];
    }
  }

  /** 重启恢复的兜底窗口：当前聚焦的普通窗口，否则第一个普通窗口 */
  private async pickRestoreWindow(): Promise<number | undefined> {
    const wins = await this.normalWindows();
    return (wins.find((w) => w.focused) ?? wins[0])?.id;
  }

  private async readPendingStartupRestore(): Promise<PendingStartupRestore | null> {
    const raw = await getMeta<unknown>(PENDING_STARTUP_RESTORE_KEY, null, this.db);
    if (raw === null || raw === undefined || raw === '') return null;
    try {
      const v = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<PendingStartupRestore> | null;
      if (!v || !Array.isArray(v.entries)) return null;
      return {
        entries: v.entries.filter(
          (x): x is { entryId: string; windowId: number } =>
            !!x && typeof x.entryId === 'string' && typeof x.windowId === 'number',
        ),
        windowMap: v.windowMap && typeof v.windowMap === 'object' ? v.windowMap : {},
        windowSpaces: v.windowSpaces && typeof v.windowSpaces === 'object' ? v.windowSpaces : {},
      };
    } catch {
      return null;
    }
  }

  /** 清掉待恢复快照和 startupRestore 询问（boot 重新计算、resolve、dismiss 时用） */
  private async clearStartupRestoreState() {
    await this.db.meta.delete(PENDING_STARTUP_RESTORE_KEY);
    await this.db.asks.where('type').equals('startupRestore').delete();
  }

  /**
   * 按快照恢复上次还开着、Chrome 没恢复的条目：
   * 旧窗口能映射到仍存在的窗口就进那个窗口，否则进 fallbackWindowId；
   * 每窗口选 lastActiveAt 最新的作为激活项（activate=false 时全部非激活，加载后休眠）；
   * 同时把能对应上的窗口视图恢复为重启前该窗口的 Space。
   */
  private async restoreStartupSnapshot(
    snapshot: PendingStartupRestore,
    fallbackWindowId: number | undefined,
    opts: { activate?: boolean } = {},
  ): Promise<number> {
    const activate = opts.activate ?? true;
    const existing = new Set((await this.normalWindows()).map((w) => w.id!));
    const oldWindowByEntry = new Map<string, number>();
    for (const row of snapshot.entries) if (!oldWindowByEntry.has(row.entryId)) oldWindowByEntry.set(row.entryId, row.windowId);
    const entries = (await this.db.entries.bulkGet([...oldWindowByEntry.keys()])).filter((e): e is Entry => !!e && !isOpen(e));
    const spaces = await this.db.spaces.toArray();
    const spaceIds = new Set(spaces.map((sp) => sp.id));
    const groups = await this.db.groups.toArray();
    const s = await this.getSettings();

    // 重启前窗口 → 新窗口的视图（能对应到仍存在的窗口时）
    const viewToSet = new Map<number, string>();
    for (const [oldKey, newW] of Object.entries(snapshot.windowMap)) {
      if (!existing.has(newW) || viewToSet.has(newW)) continue;
      const sid = snapshot.windowSpaces[String(Number(oldKey))];
      if (sid && spaceIds.has(sid)) viewToSet.set(newW, sid);
    }

    const byWindow = new Map<number, { entry: Entry; oldWindowId: number }[]>();
    for (const e of entries) {
      const oldWindowId = oldWindowByEntry.get(e.id)!;
      const mapped = snapshot.windowMap[String(oldWindowId)];
      const target = mapped !== undefined && existing.has(mapped) ? mapped : fallbackWindowId;
      if (target === undefined) continue;
      (byWindow.get(target) ?? byWindow.set(target, []).get(target)!).push({ entry: e, oldWindowId });
    }

    const touched = new Set<number>();
    const activeTabByWindow = new Map<number, { tabId: number; spaceId: string }>();
    let restored = 0;
    for (const [target, list] of byWindow) {
      const ordered = desiredWindowOrder(list.map((x) => x.entry), groups, spaces, sortConfigOf(s));
      // 每窗口选 lastActiveAt 最新的作为激活项；activate=false 时全部按非激活处理
      let activeId: string | undefined;
      if (activate) {
        let best = -Infinity;
        for (const e of ordered) {
          if (e.lastActiveAt > best) {
            best = e.lastActiveAt;
            activeId = e.id;
          }
        }
      }
      for (const e of ordered) {
        const isTarget = e.id === activeId;
        const tab = await this.c.tabs.create({ windowId: target, url: e.url, active: isTarget });
        await this.db.entries.update(e.id, {
          tabId: tab.id!,
          windowId: target,
          discarded: false,
          audible: false,
          wasOpen: false,
          restoreHint: null,
          fresh: false,
        });
        if (isTarget) activeTabByWindow.set(target, { tabId: tab.id!, spaceId: e.spaceId });
        else this.discardWhenReady.add(tab.id!);
        restored++;
      }
      touched.add(target);
      // 落到兜底窗口的条目：没有映射视图时，按这些条目重启前所在窗口的 Space 恢复视图
      if (!viewToSet.has(target)) {
        const votes = new Map<string, number>();
        for (const x of list) {
          const v = snapshot.windowSpaces[String(x.oldWindowId)];
          if (v && spaceIds.has(v)) votes.set(v, (votes.get(v) ?? 0) + 1);
        }
        let bestView: string | undefined;
        let bestN = 0;
        for (const [v, n] of votes)
          if (n > bestN) {
            bestN = n;
            bestView = v;
          }
        if (bestView) viewToSet.set(target, bestView);
      }
    }
    for (const [w, sid] of viewToSet) {
      await this.setView(w, sid);
      // 自动激活的恢复标签若属于别的 Space，不要让它的激活事件把刚恢复的视图切走
      const active = activeTabByWindow.get(w);
      if (active && active.spaceId !== sid) this.keepViewOnActivate.add(active.tabId);
    }
    touched.forEach((w) => this.requestOrderSync(w));
    return restored;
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
      await this.clearStartupRestoreState();
      await this.importCurrentTabs();
      await this.log('info', 'boot', t.engineLogs.installed(await this.db.entries.count()));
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
    await this.log(kind === 'startup' ? 'info' : 'debug', 'boot', kind === 'startup' ? t.engineLogs.bootStartup(tabs.length) : t.engineLogs.bootWake(tabs.length));

    if (kind === 'startup') {
      // 上一次启动留下的待恢复询问 / 快照已经过时，本次启动会重新计算
      await this.clearStartupRestoreState();
      // 清空窗口视图 / 解绑之前，先记下上次还开着的条目和上次各窗口显示的 Space
      const bound = await this.db.entries.where('tabId').notEqual(NO_TAB).toArray();
      const prevViews = await this.db.windows.toArray();
      const prevWindowByEntry = new Map(bound.map((e) => [e.id, e.windowId]));
      await setMeta('bootGraceUntil', now + BOOT_GRACE_MS, this.db);
      await this.db.windows.clear();
      // 上次还开着的条目全部失效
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
      const matchedIds = new Set<string>();
      // 旧窗口 → 新窗口的投票：已对应上的条目（重启前开在哪个窗口、现在在哪个窗口）
      const windowVotes = new Map<number, Map<number, number>>();
      const vote = (oldWindowId: number, newWindowId: number) => {
        const m = windowVotes.get(oldWindowId) ?? windowVotes.set(oldWindowId, new Map()).get(oldWindowId)!;
        m.set(newWindowId, (m.get(newWindowId) ?? 0) + 1);
      };
      for (const t of tabs) {
        let id = match.get(t.id!);
        if (!id) continue;
        let oldWindowId: number | undefined;
        if (id.startsWith('removed:')) {
          const r = removedById.get(id.slice(8))!;
          oldWindowId = r.entry.windowId;
          id = (await this.reviveRemoved(r)).id;
        } else {
          oldWindowId = prevWindowByEntry.get(id);
        }
        matchedIds.add(id);
        if (oldWindowId !== undefined) vote(oldWindowId, t.windowId);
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

      // 旧窗口 → 新窗口：同一旧窗口对应到已匹配标签最多的那个新窗口
      const windowMap = new Map<number, number>();
      for (const [oldW, counts] of windowVotes) {
        let bestNew: number | undefined;
        let bestN = 0;
        for (const [nw, n] of counts)
          if (n > bestN) {
            bestN = n;
            bestNew = nw;
          }
        if (bestNew !== undefined) windowMap.set(oldW, bestNew);
      }
      const snapshot: PendingStartupRestore = {
        entries: bound
          .filter((e) => !matchedIds.has(e.id))
          .map((e) => ({ entryId: e.id, windowId: prevWindowByEntry.get(e.id) ?? e.windowId })),
        windowMap: Object.fromEntries([...windowMap].map(([o, n]) => [String(o), n])),
        windowSpaces: Object.fromEntries(prevViews.map((v) => [String(v.windowId), v.spaceId])),
      };
      const s = await this.getSettings();
      if (s.startupRestore === 'restore') {
        if (snapshot.entries.length || Object.keys(snapshot.windowMap).length) {
          const fallback = await this.pickRestoreWindow();
          const restored = await this.restoreStartupSnapshot(snapshot, fallback, { activate: true });
          const data = { restored, unresolved: snapshot.entries.length, windows: Object.keys(snapshot.windowMap).length };
          if (restored > 0) await this.log('info', 'restore', t.engineLogs.reopenRestored(restored), data);
          else if (snapshot.entries.length) await this.log('warn', 'restore', t.engineLogs.reopenUnrestored(snapshot.entries.length), data);
          else await this.log('debug', 'restore', t.engineLogs.reopenMatched, data);
        }
      } else if (s.startupRestore === 'none') {
        if (snapshot.entries.length)
          await this.log('info', 'restore', t.engineLogs.reopenSkipped(snapshot.entries.length));
      } else if (s.startupRestore === undefined && bound.length > 0) {
        // 首次询问：本次先不恢复，存下快照并生成询问，侧边栏回答后调用 resolveStartupRestore / dismissStartupRestore。
        // 即使 Chrome 已经把标签都恢复回来了也询问一次，否则用户可能永远没机会配置以后的重启行为。
        await setMeta(PENDING_STARTUP_RESTORE_KEY, JSON.stringify(snapshot), this.db);
        await this.db.asks.add({ id: this.uuid(), type: 'startupRestore', createdAt: now });
        await this.log(
          'info',
          'restore',
          snapshot.entries.length ? t.engineLogs.reopenPending(snapshot.entries.length) : t.engineLogs.reopenPendingAll,
          {
            unresolved: snapshot.entries.length,
            matched: bound.length - snapshot.entries.length,
            windows: Object.keys(snapshot.windowMap).length,
          },
        );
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
    for (const tab of tabs) {
      if (await this.entryByTab(tab.id!)) continue;
      let group = def;
      if (tab.groupId !== undefined && tab.groupId !== -1 && this.c.tabGroups) {
        let g = nativeGroups.get(tab.groupId);
        if (!g) {
          const ng = await this.c.tabGroups.get(tab.groupId).catch(() => undefined);
          gOrder = keyAfter(gOrder);
          const title = ng?.title || t.errors.untitledGroup;
          // 图标自动挑（同一 Space 里不重复）；颜色沿用 Chrome 分组自己的颜色
          const style = this.autoGroupStyle(await this.db.groups.where('spaceId').equals(space.id).toArray(), title);
          g = { ...this.makeGroup(space.id, 'normal', title, gOrder, ng?.color || style.color), icon: style.icon };
          await this.db.groups.add(g);
          nativeGroups.set(tab.groupId, g);
        }
        group = g;
      }
      let order: string;
      if (group === def) order = lastOrder = keyAfter(lastOrder);
      else {
        order = keyAfter(groupLast.get(group.id) ?? null);
        groupLast.set(group.id, order);
      }
      const url = tab.url || tab.pendingUrl || '';
      await this.db.entries.add({
        id: this.uuid(),
        spaceId: space.id,
        groupId: group.id,
        url,
        initialUrl: url,
        title: tab.title || url,
        favIconUrl: tab.favIconUrl || '',
        order,
        keepAlive: false,
        openerEntryId: null,
        wasOpen: false,
        createdAt: this.now(),
        lastActiveAt: tab.lastAccessed ?? this.now(),
        tabId: tab.id!,
        windowId: tab.windowId,
        discarded: !!tab.discarded,
        audible: !!tab.audible,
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
        await this.log('warn', 'reclaim', t.engineLogs.discardRejected(name, why), { tabId });
        return false;
      }
      if (r.id !== undefined && r.id !== tabId) await this.onTabReplaced(r.id, tabId);
      await this.log('info', 'reclaim', t.engineLogs.discarded(name, why), { tabId });
      return true;
    } catch (e) {
      await this.log('error', 'reclaim', t.engineLogs.discardFailed(name, why, String((e as Error)?.message ?? e)), { tabId });
      return false;
    }
  }

  async reclaimTick(opts: { manual?: boolean } = {}) {
    const s0 = await this.getSettings();
    const now0 = this.now();
    if (s0.purgeRemoved.enabled && s0.purgeRemoved.days > 0) {
      const n = await this.db.removed.where('removedAt').below(now0 - s0.purgeRemoved.days * 86400_000).delete();
      if (n) await this.log('info', 'reclaim', t.engineLogs.purged(s0.purgeRemoved.days, n));
    }
    // 过期的 restoreHint 清掉，避免无限增长的候选
    const grace = await getMeta<number>('bootGraceUntil', 0, this.db);
    if (grace < now0) {
      const stale = await this.db.entries.filter((e) => !!e.restoreHint && e.restoreHint.until < now0).toArray();
      if (stale.length) await this.db.entries.bulkUpdate(stale.map((e) => ({ key: e.id, changes: { restoreHint: null } })));
    }
    const { items, s, now } = await this.reclaimInputs();
    // 全局都关、也没有任何分组 / 条目单独设了休眠时间时，才整体跳过；
    // 单独设置的休眠时间即使全局关闭也要继续生效（见 effectiveDiscardMinutes）。
    const customSleep = items.some((i) => (i.entry.discardMinutes ?? i.group?.discardMinutes ?? 0) > 0);
    if (!autoDiscardOn(s) && !autoCloseOn(s) && !customSleep) {
      if (opts.manual) await this.log('info', 'reclaim', t.engineLogs.reclaimDisabled);
      return;
    }
    const ex = explainReclaim(items, s, now);
    const byId = new Map(items.map((i) => [i.entry.id, i.entry]));
    const mins = (ms: number) => Math.round(ms / 60000);
    const sleepClosesTab = s.autoDiscard.action === 'close';
    let discarded = 0;
    let sleepClosed = 0;
    for (const x of ex.filter((x) => x.action === 'discard')) {
      const e = byId.get(x.entryId)!;
      const why = t.engineLogs.whyIdle(mins(x.idleMs));
      if (sleepClosesTab) {
        await this.log('info', 'reclaim', t.engineLogs.sleepClosed(label(e), why));
        await this.closeTabsKeepEntries([e]);
        sleepClosed++;
      } else if (await this.discardTab(e.tabId, label(e), why)) {
        discarded++;
      }
    }
    const closeIds = ex.filter((x) => x.action === 'close').map((x) => x.entryId);
    if (closeIds.length) {
      const close = closeIds.map((id) => byId.get(id)!);
      for (const e of close) await this.log('info', 'reclaim', t.engineLogs.autoClosed(label(e), mins(ex.find((x) => x.entryId === e.id)!.idleMs)));
      // 自动关闭是清理：临时区条目始终移除（手动关闭的设置只影响手动 / 插件外关闭）
      await this.closeEntriesInternal(close, 'auto', { temp: 'remove' });
    }
    const waiting = ex.filter((x) => x.action === 'none' && x.discardInMs !== null && x.discardInMs > 0);
    const next = waiting.sort((a, b) => a.discardInMs! - b.discardInMs!)[0];
    await this.log(
      opts.manual ? 'info' : 'debug',
      'reclaim',
      t.engineLogs.reclaimCheck(ex.length, discarded, closeIds.length + sleepClosed) +
        (next
          ? (sleepClosesTab ? t.engineLogs.reclaimNextClose : t.engineLogs.reclaimNext)(Math.max(1, mins(next.discardInMs!)), label(byId.get(next.entryId)!))
          : ''),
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
        await this.log('warn', 'reclaim', t.engineLogs.cannotDiscardNonWeb(label(e)));
        continue;
      }
      const [active] = await this.c.tabs.query({ active: true, windowId: e.windowId });
      if (active?.id === e.tabId) {
        await this.log('warn', 'reclaim', t.engineLogs.cannotDiscardActive(label(e)));
        continue;
      }
      if (await this.discardTab(e.tabId, label(e), t.engineLogs.whyManual)) ok++;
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

  /**
   * 关闭标签。分组条目只释放真实标签；临时区条目按设置保留或移除（默认保留）。
   * opts.temp='remove' 用于自动关闭：临时条目始终移除，不受手动关闭设置影响。
   */
  private async closeEntriesInternal(entries: Entry[], reason: RemoveReason, opts: { temp?: 'setting' | 'remove' } = {}) {
    const open = entries.filter(isOpen);
    const s = await this.getSettings();
    const groups = new Map((await this.db.groups.bulkGet([...new Set(open.map((e) => e.groupId))])).filter(Boolean).map((g) => [g!.id, g!]));
    const temp = open.filter((e) => groups.get(e.groupId)?.kind === 'temp');
    const grouped = open.filter((e) => groups.get(e.groupId)?.kind !== 'temp');
    const tempAction = opts.temp === 'remove' ? 'remove' : s.externalCloseTemp;
    const tempKeep = tempAction === 'close' ? temp : [];
    const tempRemove = tempAction === 'remove' ? temp : [];
    await this.unbind([...grouped, ...tempKeep]);
    await this.removeEntryRows(tempRemove, reason);
    await this.closeTabs(open.map((e) => e.tabId));
  }

  /** 关闭标签页但保留条目（自动休眠选择「关闭标签页」时使用） */
  private async closeTabsKeepEntries(entries: Entry[]) {
    const open = entries.filter(isOpen);
    await this.unbind(open);
    await this.closeTabs(open.map((e) => e.tabId));
  }

  /** 关闭：分组条目只释放真实标签；临时区条目按设置保留（默认）或移除 */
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
      await this.db.asks
        .where('type')
        .equals('linkOpenTarget')
        .filter((a) => a.type === 'linkOpenTarget' && a.entryId === e.id)
        .delete();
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
    await this.db.asks
      .where('type')
      .equals('linkOpenTarget')
      .filter((a) => a.type === 'linkOpenTarget' && moving.has(a.entryId))
      .delete();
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

  /**
   * 把普通分组移到另一个 Space 的末尾，分组里的条目一起移动。
   * 临时区 / 默认分组、同一个 Space、目标不存在都是 no-op；不改窗口当前显示的 Space（UI 负责提示 / 前往）。
   */
  async moveGroup(groupId: string, targetSpaceId: string) {
    const g = await this.db.groups.get(groupId);
    if (!g || g.kind !== 'normal' || g.spaceId === targetSpaceId) return;
    const target = await this.db.spaces.get(targetSpaceId);
    if (!target) return;
    const normals = (await this.db.groups.where('spaceId').equals(targetSpaceId).toArray())
      .filter((x) => x.kind === 'normal' && x.id !== groupId)
      .sort(byOrder);
    const order = keyAfter(normals.at(-1)?.order);
    const entries = await this.db.entries.where('groupId').equals(groupId).toArray();
    await this.db.transaction('rw', this.db.groups, this.db.entries, async () => {
      if (entries.length)
        await this.db.entries.bulkUpdate(entries.map((e) => ({ key: e.id, changes: { spaceId: targetSpaceId } })));
      await this.db.groups.update(groupId, { spaceId: targetSpaceId, order });
    });
    // 已打开条目的绑定不变，但顺序分组变了，需要重新同步真实标签顺序
    new Set(entries.filter(isOpen).map((e) => e.windowId)).forEach((w) => this.requestOrderSync(w));
    await this.log('info', 'space', t.engineLogs.groupMoved(g.name, target.name, entries.length), {
      groupId,
      fromSpaceId: g.spaceId,
      toSpaceId: targetSpaceId,
    });
  }

  /**
   * 把普通分组里的全部条目并入目标分组（「组移动到组里就是合并进去」）：
   * 条目追加在目标分组现有条目之后，保留源分组的显示顺序；源分组记录删除。
   * 目标可以是默认分组 / 普通分组，甚至临时区（条目随之成为临时区条目）；
   * 源分组不存在 / 目标不存在 / 两者相同 / 源不是普通分组（临时区、默认分组）都是 no-op；不改窗口视图。
   */
  async mergeGroup(sourceGroupId: string, targetGroupId: string) {
    if (sourceGroupId === targetGroupId) return;
    const source = await this.db.groups.get(sourceGroupId);
    if (!source || source.kind !== 'normal') return;
    const target = await this.db.groups.get(targetGroupId);
    if (!target) return;
    const s = await this.getSettings();
    const entries = sortEntries(await this.db.entries.where('groupId').equals(sourceGroupId).toArray(), s.entrySort);
    await this.db.transaction('rw', [this.db.groups, this.db.entries, this.db.asks], async () => {
      if (entries.length) {
        let last = await this.lastEntryOrder(targetGroupId);
        const changes = entries.map((e) => {
          last = keyAfter(last);
          return { key: e.id, changes: { groupId: targetGroupId, spaceId: target.spaceId, order: last } };
        });
        await this.db.entries.bulkUpdate(changes);
        // 条目已离开临时区：清掉对应的「链接新开」首次询问
        const ids = new Set(entries.map((e) => e.id));
        const asks = (await this.db.asks.where('type').equals('linkOpenTarget').toArray()) as Extract<Ask, { type: 'linkOpenTarget' }>[];
        const stale = asks.filter((a) => ids.has(a.entryId)).map((a) => a.id);
        if (stale.length) await this.db.asks.bulkDelete(stale);
      }
      await this.db.groups.delete(sourceGroupId);
    });
    // 已打开条目保持绑定，但分组 / Space 变了，涉及窗口重新同步真实标签顺序
    new Set(entries.filter(isOpen).map((e) => e.windowId)).forEach((w) => this.requestOrderSync(w));
    await this.log('info', 'space', t.engineLogs.groupMerged(source.name, target.name, entries.length), {
      sourceGroupId,
      targetGroupId,
      fromSpaceId: source.spaceId,
      toSpaceId: target.spaceId,
      movedEntries: entries.length,
    });
  }

  /**
   * 撤销一次移动 / 合并 / 转分组：界面在操作前拍下原记录，撤销时把原记录写回、删掉新建的分组 / Space。
   * 只恢复快照里涉及的记录：条目、分组、Space、窗口视图和 meta；已打开的标签保持绑定，随后重新同步标签顺序。
   */
  async applyUndo(patch: UndoPatch) {
    if (!patch || typeof patch !== 'object') return;
    // 快照到撤销之间标签 / 窗口可能已经变了：绑定仍存活的标签才写回，已关闭的不要留下失效 tabId；
    // 快照之后才打开的标签则保留当前绑定，避免撤销把已开的标签变成孤儿。
    const liveTabs = new Map((await this.c.tabs.query({})).filter((t) => t.id !== undefined).map((t) => [t.id!, t]));
    const liveWindows = new Set((await this.c.windows.getAll()).map((w) => w.id).filter((id): id is number => id !== undefined));
    const currentEntries = new Map(
      (await this.db.entries.bulkGet(patch.entries?.map((e) => e.id) ?? [])).filter((e): e is Entry => !!e).map((e) => [e.id, e]),
    );
    const restoreEntries = patch.entries?.map((e) => {
      const current = currentEntries.get(e.id);
      const snapTab = e.tabId !== NO_TAB ? liveTabs.get(e.tabId) : undefined;
      const curTab = current && current.tabId !== NO_TAB ? liveTabs.get(current.tabId) : undefined;
      const tab = snapTab ?? curTab;
      if (!tab) return { ...e, tabId: NO_TAB, windowId: NO_TAB, discarded: false, audible: false };
      return { ...e, tabId: tab.id!, windowId: tab.windowId, discarded: !!tab.discarded, audible: !!tab.audible };
    });
    const restoreWindows = patch.windows?.filter((w) => liveWindows.has(w.windowId));
    await this.db.transaction('rw', [this.db.spaces, this.db.groups, this.db.entries, this.db.windows, this.db.meta], async () => {
      if (patch.deleteEntries?.length) await this.db.entries.bulkDelete(patch.deleteEntries);
      if (patch.deleteGroups?.length) await this.db.groups.bulkDelete(patch.deleteGroups);
      if (patch.deleteSpaces?.length) await this.db.spaces.bulkDelete(patch.deleteSpaces);
      if (patch.spaces?.length) await this.db.spaces.bulkPut(patch.spaces);
      if (patch.groups?.length) await this.db.groups.bulkPut(patch.groups);
      if (restoreEntries?.length) await this.db.entries.bulkPut(restoreEntries);
      if (restoreWindows?.length) await this.db.windows.bulkPut(restoreWindows);
      for (const [key, value] of Object.entries(patch.meta ?? {})) {
        if (value === null || value === undefined) await this.db.meta.delete(key);
        else await setMeta(key, value, this.db);
      }
      for (const key of patch.deleteMeta ?? []) await this.db.meta.delete(key);
    });
    const windows = new Set<number>();
    for (const e of restoreEntries ?? []) if (isOpen(e)) windows.add(e.windowId);
    for (const w of restoreWindows ?? []) windows.add(w.windowId);
    // 分组顺序 / Space 顺序也可能被恢复：同步这些 Space 里已打开的标签
    if (patch.groups?.length || patch.spaces?.length) {
      for (const e of await this.db.entries.toArray()) if (isOpen(e)) windows.add(e.windowId);
    }
    windows.forEach((w) => this.requestOrderSync(w));
    await this.log('info', 'cmd', t.engineLogs.undo, {
      entries: patch.entries?.length ?? 0,
      groups: patch.groups?.length ?? 0,
      spaces: patch.spaces?.length ?? 0,
      deleteGroups: patch.deleteGroups?.length ?? 0,
      deleteSpaces: patch.deleteSpaces?.length ?? 0,
    });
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
    await this.log('info', 'reclaim', t.engineLogs.discardMinutes(kind, m === null ? t.discardFollow(t.discardNever) : `${m} min`, ids.length));
  }

  async resetToInitial(entryId: string) {
    const e = await this.db.entries.get(entryId);
    if (!e || !e.initialUrl) return;
    if (isOpen(e)) await this.c.tabs.update(e.tabId, { url: e.initialUrl });
    else await this.db.entries.update(e.id, { url: e.initialUrl });
  }

  /**
   * 编辑条目：改标题 / 网址。网址 trim，没写协议头时补 https://；
   * 改网址时把初始页也设为新网址、清掉 fresh，条目已打开则让标签导航到新网址。
   */
  async updateEntry(entryId: string, patch: { title?: string; url?: string }) {
    const e = await this.db.entries.get(entryId);
    if (!e) return;
    const changes: Partial<Entry> = {};
    let newUrl: string | undefined;
    if (patch.url !== undefined) {
      const u = normalizeEntryUrl(patch.url);
      if (u && u !== e.url) {
        newUrl = u;
        changes.url = u;
        changes.initialUrl = u;
        changes.fresh = false;
      }
    }
    if (patch.title !== undefined) changes.title = patch.title;
    if (!Object.keys(changes).length) return;
    await this.db.entries.update(e.id, changes);
    if (newUrl && isOpen(e)) await this.c.tabs.update(e.tabId, { url: newUrl });
  }

  /** 刷新已打开条目对应的标签；未打开返回 false（不抛错） */
  async reloadEntry(entryId: string): Promise<boolean> {
    const e = await this.db.entries.get(entryId);
    if (!e || !isOpen(e)) return false;
    try {
      await this.c.tabs.reload(e.tabId);
      return true;
    } catch (err) {
      await this.log('warn', 'cmd', t.engineLogs.reloadFailed(label(e), String((err as Error)?.message ?? err)), { tabId: e.tabId });
      return false;
    }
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
      title: t.newTab,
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

  /**
   * 在条目所在分组里紧跟着它新开一个空白标签页（active）：
   * 新条目直接写入 DB 并绑定新 tabId（避免 onCreated 生成临时幽灵条目），
   * 放在 entry 的 group / space，排序紧挨在 entry 后面；临时区也一样。
   */
  async newTabAfterEntry(entryId: string, windowId: number) {
    const e = await this.db.entries.get(entryId);
    if (!e) return;
    const group = await this.db.groups.get(e.groupId);
    if (!group) return;
    const siblings = (await this.db.entries.where('groupId').equals(group.id).toArray()).sort(byOrder);
    const i = siblings.findIndex((x) => x.id === e.id);
    const order = i >= 0 ? keyBetween(siblings[i].order, siblings[i + 1]?.order) : keyAfter(await this.lastEntryOrder(group.id));
    const tab = await this.c.tabs.create({ windowId, active: true });
    const url = tab.url || tab.pendingUrl || 'chrome://newtab/';
    await this.db.entries.add({
      id: this.uuid(),
      spaceId: group.spaceId,
      groupId: group.id,
      url,
      initialUrl: url,
      title: t.newTab,
      favIconUrl: '',
      order,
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
    if (spaces.length <= 1) throw new Error(t.errors.lastSpace);
    const fallback = spaces.find((s) => s.id !== spaceId)!;
    const views = await this.db.windows.where('spaceId').equals(spaceId).toArray();
    for (const v of views) await this.setView(v.windowId, fallback.id);
    if ((await getMeta('lastSpaceId', null, this.db)) === spaceId) await setMeta('lastSpaceId', fallback.id, this.db);
    const entries = await this.db.entries.where('spaceId').equals(spaceId).toArray();
    await this.removeEntries(entries.map((e) => e.id), 'space-deleted');
    await this.db.groups.where('spaceId').equals(spaceId).delete();
    await this.db.spaces.delete(spaceId);
  }

  /**
   * 把一个 Space 转成目标 Space 里的一个分组：
   * - 主分组：名称默认源 Space 名（groupName 覆盖），图标默认沿用源 Space（groupIcon=null 明确无图标），颜色默认沿用源 Space（groupColor 覆盖）；
   * - 源临时区和默认分组的条目进主分组；源普通分组按 innerGroups 合并进主分组，
   *   或各自建成一个分组（名字默认「源Space名-分组名」，split 里可按源分组单独指定名字 / 图标 / 颜色 / 目标 Space）；
   * - 每个目标 Space 独立维护普通分组顺序与同名复用；条目追加在目标分组现有条目之后；
   * - 显示源 Space 的窗口切到主目标 Space，删除源 Space。
   */
  async convertSpaceToGroup(
    spaceId: string,
    opts: {
      target: { spaceId: string } | { newSpaceName: string };
      groupName?: string;
      /** undefined = 沿用源 Space 图标；null = 明确不要图标 */
      groupIcon?: Group['icon'] | null;
      /** undefined / 空 = 沿用源 Space 颜色 */
      groupColor?: string;
      innerGroups: 'merge' | 'split';
      /** split 模式下按源普通分组单独配置；未出现的源普通分组按旧默认处理 */
      split?: {
        sourceGroupId: string;
        /** 不传 = 跟主目标；传了则放到该 Space */
        target?: { spaceId: string };
        /** 不传 = `${源Space名}-${分组名}` */
        name?: string;
        /** undefined = 沿用源分组图标；null = 明确无图标 */
        icon?: Group['icon'] | null;
        /** 不传 / 空 = 沿用源分组颜色 */
        color?: string;
      }[];
    },
  ): Promise<{ targetSpaceId: string; groupId: string; targetSpaceName: string; movedEntries: number; createdGroups: number }> {
    const src = await this.db.spaces.get(spaceId);
    if (!src) throw new Error(t.errors.sourceSpaceMissing);
    const targetInput = opts?.target;
    if (!targetInput) throw new Error(t.errors.targetSpaceMissing);
    const targetExistingId = 'spaceId' in targetInput ? targetInput.spaceId : undefined;
    const newSpaceName = 'newSpaceName' in targetInput ? String(targetInput.newSpaceName ?? '').trim() : '';
    if (targetExistingId !== undefined) {
      if (targetExistingId === spaceId) throw new Error(t.errors.targetSpaceSame);
      if (!(await this.db.spaces.get(targetExistingId))) throw new Error(t.errors.targetSpaceUnknown);
    } else if (!newSpaceName) {
      throw new Error(t.errors.newSpaceNameEmpty);
    }
    const mainName = (opts.groupName ?? '').trim() || src.name;
    const mainIcon: Group['icon'] = opts.groupIcon === undefined ? spaceIconOf(src) : opts.groupIcon;
    const mainColor = (opts.groupColor ?? '').trim() || src.color;
    const innerMode: 'merge' | 'split' = opts.innerGroups === 'split' ? 'split' : 'merge';
    const s = await this.getSettings();

    // 读源 Space 的分组与条目（按 groupId 和 spaceId 各取一次再取并集，容忍数据不一致）
    const srcGroups = await this.db.groups.where('spaceId').equals(spaceId).toArray();
    const srcGroupIds = srcGroups.map((g) => g.id);
    const byGroup = srcGroupIds.length ? await this.db.entries.where('groupId').anyOf(srcGroupIds).toArray() : [];
    const bySpace = await this.db.entries.where('spaceId').equals(spaceId).toArray();
    const srcEntries = [...new Map([...byGroup, ...bySpace].map((e) => [e.id, e])).values()];
    const srcGroupById = new Map(srcGroups.map((g) => [g.id, g]));
    const orderedSrcGroups = sortGroups(srcGroups, s.tempPosition, s.groupSort);
    const srcNormalGroups = orderedSrcGroups.filter((g) => g.kind === 'normal');
    const entriesOf = (groupId: string) => sortEntries(srcEntries.filter((e) => e.groupId === groupId), s.entrySort);
    const dangling = sortEntries(srcEntries.filter((e) => !srcGroupById.has(e.groupId)), s.entrySort);
    const movedWindows = new Set(srcEntries.filter(isOpen).map((e) => e.windowId));

    // split 配置按 sourceGroupId 索引；只对实际存在的源普通分组生效
    const splitConfig = new Map((opts.split ?? []).map((c) => [c.sourceGroupId, c] as const));
    // split 目标 Space 校验（分别是已有 Space，不能是源 Space 自身）
    if (innerMode === 'split') {
      for (const g of srcNormalGroups) {
        const cfg = splitConfig.get(g.id);
        if (!cfg?.target) continue;
        const tid = cfg.target.spaceId;
        if (tid === spaceId) throw new Error(t.errors.targetSpaceSame);
        if (!(await this.db.spaces.get(tid))) throw new Error(t.errors.targetSpaceUnknown);
      }
    }

    const result = await this.db.transaction(
      'rw',
      [this.db.spaces, this.db.groups, this.db.entries, this.db.windows, this.db.asks, this.db.meta],
      async () => {
        const target =
          targetExistingId !== undefined ? (await this.db.spaces.get(targetExistingId))! : await this.createSpaceInternal(newSpaceName);

        // 每个目标 Space 独立维护普通分组的同名复用与末尾追加顺序（split 可以分到不同 Space）
        const spaceStates = new Map<string, { byName: Map<string, Group>; lastOrder: string | null }>();
        const stateOf = async (targetSpaceId: string) => {
          let st = spaceStates.get(targetSpaceId);
          if (!st) {
            const normals = (await this.db.groups.where('spaceId').equals(targetSpaceId).toArray())
              .filter((x) => x.kind === 'normal')
              .sort(byOrder);
            st = { byName: new Map(normals.map((x) => [x.name.trim(), x])), lastOrder: normals.at(-1)?.order ?? null };
            spaceStates.set(targetSpaceId, st);
          }
          return st;
        };
        let createdGroups = 0;

        /** 在指定目标 Space 里取同名普通分组；没有就新建并追加在该 Space 普通分组末尾 */
        const ensureGroup = async (
          targetSpaceId: string,
          name: string,
          style: { icon?: Group['icon']; color: string; keepAlive?: boolean; discardMinutes?: number | null },
        ): Promise<Group> => {
          const st = await stateOf(targetSpaceId);
          const key = name.trim();
          const hit = st.byName.get(key);
          if (hit) return hit;
          const g: Group = {
            ...this.makeGroup(targetSpaceId, 'normal', name, keyAfter(st.lastOrder), style.color),
            ...(style.icon !== undefined ? { icon: style.icon } : {}),
            ...(style.keepAlive !== undefined ? { keepAlive: style.keepAlive } : {}),
            ...(style.discardMinutes !== undefined ? { discardMinutes: style.discardMinutes } : {}),
          };
          await this.db.groups.add(g);
          st.byName.set(key, g);
          st.lastOrder = g.order;
          createdGroups++;
          return g;
        };

        /** 把条目追加到目标分组现有条目之后；条目其他字段（打开状态、order 之外的字段）保持不变 */
        const lastByGroup = new Map<string, string | null>();
        const appendTo = async (group: Group, entries: Entry[]) => {
          if (!entries.length) return;
          if (!lastByGroup.has(group.id)) lastByGroup.set(group.id, await this.lastEntryOrder(group.id));
          let last = lastByGroup.get(group.id) ?? null;
          const changes: { key: string; changes: Partial<Entry> }[] = [];
          for (const e of entries) {
            last = keyAfter(last);
            changes.push({ key: e.id, changes: { spaceId: group.spaceId, groupId: group.id, order: last } });
          }
          lastByGroup.set(group.id, last);
          await this.db.entries.bulkUpdate(changes);
        };

        const mainGroup = await ensureGroup(target.id, mainName, {
          icon: mainIcon,
          color: mainColor,
          keepAlive: src.keepAlive,
        });
        if (innerMode === 'merge') {
          // 全部条目进主分组，保持源 Space 里的显示顺序（sortGroups + sortEntries）
          const merged = [...orderedSrcGroups.flatMap((g) => entriesOf(g.id)), ...dangling];
          await appendTo(mainGroup, merged);
        } else {
          // 临时区 / 默认分组的条目进主分组
          const mainEntries = [...orderedSrcGroups.filter((g) => g.kind !== 'normal').flatMap((g) => entriesOf(g.id)), ...dangling];
          await appendTo(mainGroup, mainEntries);
          // 每个源普通分组各自建成（或复用）一个分组；未在 split 里配置的按旧默认，目标跟主目标
          for (const g of srcNormalGroups) {
            const cfg = splitConfig.get(g.id);
            const targetSpaceId = cfg?.target?.spaceId ?? target.id;
            const name = (cfg?.name ?? '').trim() || `${src.name}-${g.name}`;
            const icon = cfg?.icon === undefined ? g.icon : cfg.icon;
            const color = (cfg?.color ?? '').trim() || g.color;
            const ng = await ensureGroup(targetSpaceId, name, {
              icon,
              color,
              keepAlive: g.keepAlive,
              discardMinutes: g.discardMinutes,
            });
            await appendTo(ng, entriesOf(g.id));
          }
        }

        // 条目已离开临时区：清掉对应的「链接新开」首次询问
        if (srcEntries.length) {
          const ids = new Set(srcEntries.map((e) => e.id));
          const asks = (await this.db.asks.where('type').equals('linkOpenTarget').toArray()) as Extract<Ask, { type: 'linkOpenTarget' }>[];
          const stale = asks.filter((a) => ids.has(a.entryId)).map((a) => a.id);
          if (stale.length) await this.db.asks.bulkDelete(stale);
        }

        // 正在显示源 Space 的窗口切到主目标 Space；lastSpaceId 若为源则改主目标（其他 split 目标只接收分组和条目）
        const views = await this.db.windows.where('spaceId').equals(spaceId).toArray();
        for (const v of views) await this.db.windows.put({ windowId: v.windowId, spaceId: target.id });
        if ((await getMeta<string | null>('lastSpaceId', null, this.db)) === spaceId) {
          await setMeta('lastSpaceId', target.id, this.db);
        }

        // 删除源 Space 的分组与记录（条目已经全部移走）
        await this.db.groups.where('spaceId').equals(spaceId).delete();
        await this.db.spaces.delete(spaceId);

        return {
          targetSpaceId: target.id,
          groupId: mainGroup.id,
          targetSpaceName: target.name,
          movedEntries: srcEntries.length,
          createdGroups,
        };
      },
    );

    movedWindows.forEach((w) => this.requestOrderSync(w));
    await this.log(
      'info',
      'space',
      t.engineLogs.converted(src.name, result.targetSpaceName, mainName, innerMode === 'split'),
      {
        spaceId,
        targetSpaceId: result.targetSpaceId,
        groupId: result.groupId,
        movedEntries: result.movedEntries,
        createdGroups: result.createdGroups,
        innerGroups: innerMode,
      },
    );
    return result;
  }

  async reorderSpace(spaceId: string, beforeSpaceId: string | null) {
    const list = (await this.db.spaces.toArray()).filter((s) => s.id !== spaceId).sort(byOrder);
    const bi = beforeSpaceId ? list.findIndex((s) => s.id === beforeSpaceId) : -1;
    const order = bi >= 0 ? keyBetween(list[bi - 1]?.order, list[bi].order) : keyAfter(list.at(-1)?.order);
    await this.db.spaces.update(spaceId, { order });
  }

  /**
   * 在窗口里切换 Space。
   * close 模式：关闭本窗口内不属于新 Space 的标签（记 wasOpen），恢复新 Space 上次开着的条目（休眠），并激活目标 Space 最近使用的标签。
   * keep 模式：只切换侧边栏视图，不关闭、不激活任何标签；当前激活标签可以仍属于别的 Space（由 spaceSwitchMode 决定）。
   */
  async switchSpace(windowId: number, spaceId: string, opts: { activate?: boolean } = {}) {
    // activate=false：调用方是「固定标签页」界面，close 模式下切换后不激活内容标签、留在界面里；keep 模式始终不激活标签
    const activate = opts.activate ?? true;
    const s = await this.getSettings();
    const old = await this.viewSpaceId(windowId);
    if (old === spaceId || !(await this.db.spaces.get(spaceId))) return;
    await this.setView(windowId, spaceId);
    await this.db.spaces.update(spaceId, { lastUsedAt: this.now() });
    const newName = (await this.db.spaces.get(spaceId))?.name ?? '';
    await this.log('info', 'space', t.engineLogs.spaceSwitched(windowId, newName, s.spaceSwitchMode === 'close'));
    const inWindow = (await this.db.entries.where('windowId').equals(windowId).toArray()).filter(isOpen);
    const mine = inWindow.filter((e) => e.spaceId === spaceId);

    if (s.spaceSwitchMode !== 'close') {
      // 保持打开：只切换侧边栏（设置文案承诺「只切换侧边栏」），当前 Chrome 标签保持不动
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

  /**
   * 回答「重启后是否恢复上次还开着的标签」的首次询问：
   * 清掉询问与待恢复快照；choice='restore' 时恢复当前仍存在且仍未打开的待恢复条目
   * （优先按旧窗口映射到仍存在的窗口，否则落到 windowId）。
   * opts.activate=false：恢复的标签全部非激活（加载后休眠），供固定标签页模式使用，避免把用户带离界面标签。
   */
  async resolveStartupRestore(
    choice: 'restore' | 'none',
    windowId: number,
    opts: { activate?: boolean } = {},
  ): Promise<{ restored: number }> {
    const snapshot = await this.readPendingStartupRestore();
    await this.clearStartupRestoreState();
    if (choice !== 'restore') {
      await this.log('info', 'restore', t.engineLogs.restoreDeclined);
      return { restored: 0 };
    }
    const activate = opts.activate ?? true;
    const restored = snapshot ? await this.restoreStartupSnapshot(snapshot, windowId, { activate }) : 0;
    await this.log('info', 'restore', t.engineLogs.restoreDone(restored), { restored, windowId, activate });
    return { restored };
  }

  /** 关闭「重启后是否恢复」的首次询问（用户取消，不保存设置）：清掉待恢复快照与询问 */
  async dismissStartupRestore(): Promise<void> {
    await this.clearStartupRestoreState();
    await this.log('info', 'restore', t.engineLogs.restoreDismissed);
  }

  // ---- 重复检测 ----

  /** 同一网址（忽略 #hash）的候选条目；scope 决定只比较当前 Space 还是所有 Space */
  private async duplicateCandidates(entry: Entry, scope: DuplicateScope): Promise<Entry[]> {
    const key = urlKey(entry.url);
    if (!key) return [];
    const rows = await this.db.entries.where('url').startsWith(key).toArray();
    return rows.filter((e) => e.id !== entry.id && urlKey(e.url) === key && (scope === 'all' || e.spaceId === entry.spaceId));
  }

  /** 重复条目保留优先级：已打开 > 非临时分组 > 最近使用（和手动「合并重复条目」一致） */
  private async sortDuplicates(entries: Entry[]): Promise<Entry[]> {
    if (entries.length < 2) return entries;
    const groups = new Map(
      (await this.db.groups.bulkGet([...new Set(entries.map((e) => e.groupId))])).filter((g): g is Group => !!g).map((g) => [g.id, g]),
    );
    return [...entries].sort(
      (a, b) =>
        Number(isOpen(b)) - Number(isOpen(a)) ||
        Number(groups.get(b.groupId)?.kind !== 'temp') - Number(groups.get(a.groupId)?.kind !== 'temp') ||
        b.lastActiveAt - a.lastActiveAt,
    );
  }

  private async findDuplicate(entry: Entry, scope: DuplicateScope): Promise<Entry | undefined> {
    return (await this.sortDuplicates(await this.duplicateCandidates(entry, scope)))[0];
  }

  private async checkDuplicate(entry: Entry, tab: Tab) {
    const s = await this.getSettings();
    const dup = await this.findDuplicate(entry, s.duplicateScope);
    if (!dup) return;
    await this.log('info', 'event', t.engineLogs.duplicate(label(entry), s.duplicateAction ?? 'prompt'));
    if (s.duplicateAction === 'jump') {
      await this.jumpToExisting(entry, dup, tab.windowId);
    } else if (s.duplicateAction !== 'keep') {
      // 未设置或「提示」：等用户在侧边栏选择；「保留两个」则什么都不用做
      await this.db.asks.add({ id: this.uuid(), type: 'duplicate', entryId: entry.id, existingEntryId: dup.id, createdAt: this.now() });
    }
  }

  /**
   * 跳到已有：把范围内所有相同网址的条目都合并到保留的那个（包括以前就存在的重复），
   * 关掉新标签和其他重复条目的标签，再打开保留的条目。
   */
  private async jumpToExisting(fresh: Entry, preferred: Entry | undefined, windowId: number) {
    const s = await this.getSettings();
    const sorted = await this.sortDuplicates(await this.duplicateCandidates(fresh, s.duplicateScope));
    const keep = sorted.find((e) => e.id === preferred?.id) ?? sorted[0];
    if (!keep) return;
    const removeIds = [fresh.id, ...sorted.filter((e) => e.id !== keep.id).map((e) => e.id)];
    // 先打开保留的条目再关重复标签，避免新标签是窗口里最后一个时把窗口关掉
    await this.openEntry(keep.id, windowId);
    await this.removeEntries(removeIds, 'duplicate');
  }

  /** 处理一条重复提示：jump = 合并范围内相同网址的条目并跳到保留的那个；keep = 全部保留 */
  async resolveDuplicateAsk(askId: string, action: 'jump' | 'keep', windowId: number) {
    const a = await this.db.asks.get(askId);
    if (!a || a.type !== 'duplicate') return;
    await this.db.asks.delete(askId);
    if (action === 'keep') return;
    const fresh = await this.db.entries.get(a.entryId);
    const existing = await this.db.entries.get(a.existingEntryId);
    if (fresh) await this.jumpToExisting(fresh, existing, isOpen(fresh) ? fresh.windowId : windowId);
  }

  /** 合并重复：同一网址的条目只保留一个（优先已打开、非临时分组、最近使用），范围跟随 duplicateScope */
  async mergeDuplicates(spaceId?: string) {
    const { duplicateScope } = await this.getSettings();
    const targetSpaceId = duplicateScope === 'all' ? undefined : spaceId;
    const all = targetSpaceId ? await this.db.entries.where('spaceId').equals(targetSpaceId).toArray() : await this.db.entries.toArray();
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
    if (!data || data.format !== 'tabspace' || !Array.isArray(data.spaces)) throw new Error(t.errors.invalidDataFile);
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
      await this.db.transaction('rw', [this.db.spaces, this.db.groups, this.db.entries, this.db.windows, this.db.asks, this.db.meta], async () => {
        await this.db.spaces.clear();
        await this.db.groups.clear();
        await this.db.entries.clear();
        await this.db.windows.clear();
        await this.db.asks.clear();
        // 待恢复快照属于被替换掉的旧数据，一并清掉
        await this.db.meta.delete(PENDING_STARTUP_RESTORE_KEY);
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
    if (!data || !Array.isArray(data.spaces)) throw new Error(t.errors.invalidLinksFile);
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
