import type { Entry, Group, GroupKind, Space } from './model';
import { NO_TAB } from './model';
import type { Settings } from './settings';

/** 用于重复检测与重启对应的网址键：去掉 #hash，去掉末尾单独的 / */
export function urlKey(url: string): string {
  if (!url) return '';
  const hash = url.indexOf('#');
  let u = hash >= 0 ? url.slice(0, hash) : url;
  if (u.endsWith('/') && /^[a-z-]+:\/\/[^/]+\/$/i.test(u)) u = u.slice(0, -1);
  return u;
}

/** 不参与重复检测的网址（新标签页、空白页等） */
export function isTrivialUrl(url: string): boolean {
  return (
    !url ||
    url === 'about:blank' ||
    url.startsWith('chrome://newtab') ||
    url.startsWith('chrome://new-tab-page') ||
    url.startsWith('edge://newtab')
  );
}

/**
 * 只有普通网页才休眠：对 about:blank、chrome:// 等页面调用 tabs.discard 没有意义，
 * 而且实测会让部分 Chromium 版本直接崩溃。
 */
export function canDiscard(url: string): boolean {
  return /^(https?|file):/i.test(url);
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * 保活域名规则匹配：
 * - `example.com`：匹配 example.com 及其所有子域名
 * - `*.example.com`：只匹配子域名
 * - `/regex/`：对完整网址做正则匹配
 */
export function matchKeepAliveRule(rule: string, url: string): boolean {
  const r = rule.trim();
  if (!r || r.startsWith('#')) return false;
  if (r.length > 2 && r.startsWith('/') && r.endsWith('/')) {
    try {
      return new RegExp(r.slice(1, -1), 'i').test(url);
    } catch {
      return false;
    }
  }
  const host = hostOf(url);
  if (!host) return false;
  const pat = r.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (pat.startsWith('*.')) {
    const base = pat.slice(2);
    return host.endsWith('.' + base);
  }
  return host === pat || host.endsWith('.' + pat);
}

export function isKeepAlive(
  entry: Pick<Entry, 'keepAlive' | 'url'>,
  group: Pick<Group, 'keepAlive'> | undefined,
  space: Pick<Space, 'keepAlive'> | undefined,
  rules: string[],
): boolean {
  if (entry.keepAlive || group?.keepAlive || space?.keepAlive) return true;
  return rules.some((r) => matchKeepAliveRule(r, entry.url));
}

/** 插件外关闭标签时，条目应该「关闭」还是「移除」 */
export function externalCloseAction(kind: GroupKind, s: Settings): 'close' | 'remove' {
  return kind === 'temp' ? s.externalCloseTemp : s.externalCloseGrouped;
}

/**
 * 📌留下：临时条目应进入哪个分组。
 * 来源条目仍存在且不在临时区 → 来源分组；否则 → 本 Space 的默认分组。
 */
export function keepTargetGroup(
  entry: Pick<Entry, 'spaceId'>,
  openerGroup: Group | undefined,
  defaultGroup: Group,
): string {
  if (openerGroup && openerGroup.kind !== 'temp' && openerGroup.spaceId === entry.spaceId) return openerGroup.id;
  return defaultGroup.id;
}

/** 全局自动休眠是否开启：开关打开且时间大于 0（时间设为 0 也视为关闭） */
export function autoDiscardOn(s: Pick<Settings, 'autoDiscard'>): boolean {
  return s.autoDiscard.enabled && s.autoDiscard.minutes > 0;
}

/** 全局自动关闭是否开启：开关打开且小时数大于 0（设为 0 也视为关闭） */
export function autoCloseOn(s: Pick<Settings, 'autoClose'>): boolean {
  return s.autoClose.enabled && s.autoClose.hours > 0;
}

/**
 * 生效的自动休眠时间（分钟）：条目 → 分组 → 全局。
 * 条目或分组单独设置了时间时，即使全局关闭了自动休眠也照样生效；都没有设置且全局关闭时返回 null。
 */
export function effectiveDiscardMinutes(
  entry: Pick<Entry, 'discardMinutes'>,
  group: Pick<Group, 'discardMinutes'> | undefined,
  s: Pick<Settings, 'autoDiscard'>,
): number | null {
  const own = entry.discardMinutes ?? group?.discardMinutes;
  if (own != null && own > 0) return own;
  return autoDiscardOn(s) ? s.autoDiscard.minutes : null;
}

export interface ReclaimInput {
  entry: Entry;
  group: Group | undefined;
  space: Space | undefined;
  /** 真实标签的状态 */
  tab: { active: boolean; audible: boolean; discarded: boolean; lastAccessed?: number; pinned: boolean };
}

export interface ReclaimPlan {
  discard: number[]; // tabIds
  close: string[]; // entryIds
}

/** 为什么这个标签（不）会被回收 */
export type ReclaimReason =
  | 'active' // 当前激活的标签
  | 'audible' // 正在播放声音
  | 'pinned' // Chrome 固定标签
  | 'keepAlive' // 保活
  | 'not-web' // 非普通网页（about:、chrome:// 等），不休眠
  | 'discarded' // 已休眠，等待自动关闭
  | 'disabled' // 自动休眠和自动关闭都没开
  | 'waiting' // 闲置时间未到
  | 'due'; // 已到期，本次执行

export interface ReclaimExplain {
  entryId: string;
  action: 'discard' | 'close' | 'none';
  reason: ReclaimReason;
  idleMs: number;
  /** 距离自动休眠还有多久（不适用为 null） */
  discardInMs: number | null;
  /** 距离自动关闭还有多久（不适用为 null） */
  closeInMs: number | null;
}

/**
 * 自动回收的逐条解释：闲置超过阈值的标签先休眠，再关闭。保活、激活、发声、固定标签一律跳过。
 */
export function explainReclaim(items: ReclaimInput[], s: Settings, now: number): ReclaimExplain[] {
  const out: ReclaimExplain[] = [];
  for (const { entry, group, space, tab } of items) {
    if (entry.tabId === NO_TAB) continue;
    const last = Math.max(entry.lastActiveAt || 0, tab.lastAccessed || 0);
    const idleMs = Math.max(0, now - last);
    const closeOn = autoCloseOn(s);
    const discardMin = effectiveDiscardMinutes(entry, group, s);
    const discardOn = discardMin !== null && canDiscard(entry.url);
    const closeInMs = closeOn ? s.autoClose.hours * 3600_000 - idleMs : null;
    const discardInMs = discardOn && !tab.discarded ? discardMin * 60_000 - idleMs : null;
    const base = { entryId: entry.id, idleMs, discardInMs, closeInMs };
    const skip = (reason: ReclaimReason) => out.push({ ...base, action: 'none', reason, discardInMs: null, closeInMs: null });
    if (tab.active) skip('active');
    else if (tab.audible) skip('audible');
    else if (tab.pinned) skip('pinned');
    else if (isKeepAlive(entry, group, space, s.keepAliveRules)) skip('keepAlive');
    else if (closeInMs !== null && closeInMs <= 0) out.push({ ...base, action: 'close', reason: 'due' });
    else if (discardInMs !== null && discardInMs <= 0) out.push({ ...base, action: 'discard', reason: 'due' });
    else if (!closeOn && !discardOn)
      out.push({ ...base, action: 'none', reason: !canDiscard(entry.url) && discardMin !== null ? 'not-web' : 'disabled' });
    else
      out.push({
        ...base,
        action: 'none',
        reason: tab.discarded ? 'discarded' : discardInMs === null && discardMin !== null && !canDiscard(entry.url) ? 'not-web' : 'waiting',
      });
  }
  return out;
}

export function planReclaim(items: ReclaimInput[], s: Settings, now: number): ReclaimPlan {
  const plan: ReclaimPlan = { discard: [], close: [] };
  const byId = new Map(items.map((i) => [i.entry.id, i.entry]));
  for (const x of explainReclaim(items, s, now)) {
    if (x.action === 'close') plan.close.push(x.entryId);
    if (x.action === 'discard') plan.discard.push(byId.get(x.entryId)!.tabId);
  }
  return plan;
}

/**
 * 即将被自动休眠的标签：entryId → 剩余毫秒（只返回 windowMs 以内的）。
 * 后台每 60 秒检查一次（nextTick 是下一次检查的时间），标签到期后要等到下一次检查才真正休眠，
 * 所以实际休眠时刻 = 到期之后的第一个检查时刻。
 */
export function sleepCountdowns(items: ReclaimInput[], s: Settings, now: number, nextTick: number, windowMs = 30_000, periodMs = 60_000) {
  const out = new Map<string, number>();
  let tick = nextTick;
  while (tick < now - 1000) tick += periodMs; // 闹钟时间可能刚过、还没刷新
  for (const x of explainReclaim(items, s, now)) {
    if (x.discardInMs === null || (x.action !== 'discard' && x.reason !== 'waiting')) continue;
    const eligibleAt = now + x.discardInMs;
    const dueAt = eligibleAt <= tick ? tick : tick + Math.ceil((eligibleAt - tick) / periodMs) * periodMs;
    const left = dueAt - now;
    if (left <= windowMs) out.set(x.entryId, Math.max(0, left));
  }
  return out;
}
