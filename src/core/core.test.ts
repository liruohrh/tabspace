import { describe, expect, it } from 'vitest';
import { computeMoves, desiredWindowOrder, sortConfigOf, sortEntries, sortGroups, sortSpaces } from './order';
import { effectiveDiscardMinutes, explainReclaim, isKeepAlive, matchKeepAliveRule, planReclaim, sleepCountdowns, urlKey } from './policy';
import { matchTabs } from './reconcile';
import { searchAll, searchEntries } from './search';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings';
import type { Entry, Group, Space } from './model';

const entry = (p: Partial<Entry>): Entry => ({
  id: 'e',
  spaceId: 's',
  groupId: 'g',
  url: '',
  initialUrl: '',
  title: '',
  favIconUrl: '',
  order: 'a0',
  keepAlive: false,
  openerEntryId: null,
  wasOpen: false,
  createdAt: 0,
  lastActiveAt: 0,
  tabId: -1,
  windowId: -1,
  discarded: false,
  audible: false,
  restoreHint: null,
  fresh: false,
  ...p,
});

describe('settings', () => {
  it('首次询问型字段没有默认值', () => {
    const s = normalizeSettings({});
    expect(s.spaceSwitchMode).toBeUndefined();
    expect(s.duplicateAction).toBeUndefined();
    expect(s.autoDiscard).toEqual(DEFAULT_SETTINGS.autoDiscard);
    expect(s.autoDiscard.action).toBe('discard');
    expect(s.externalCloseTemp).toBe('close');
  });
  it('已移除的 linkOpenTarget 不再保留；自动休眠动作做合法化', () => {
    const s = normalizeSettings({ linkOpenTarget: 'opener', autoDiscard: { enabled: true, minutes: 0, action: 'nope' } });
    expect('linkOpenTarget' in s).toBe(false);
    expect(s.autoDiscard).toEqual({ enabled: true, minutes: 0, action: 'discard' });
    expect(normalizeSettings({ autoDiscard: { enabled: true, minutes: -5, action: 'close' } }).autoDiscard).toMatchObject({ minutes: 30, action: 'close' });
  });
  it('导入的值被保留，嵌套对象做合并', () => {
    const s = normalizeSettings({ spaceSwitchMode: 'close', autoClose: { hours: 3 } });
    expect(s.spaceSwitchMode).toBe('close');
    expect(s.autoClose).toEqual({ enabled: true, hours: 3 });
  });
  it('重复网址检查范围默认当前 Space，未知值回到默认', () => {
    expect(normalizeSettings({}).duplicateScope).toBe('space');
    expect(normalizeSettings({ duplicateScope: 'all' }).duplicateScope).toBe('all');
    expect(normalizeSettings({ duplicateScope: 'nope' }).duplicateScope).toBe('space');
  });
  it('主题：默认靛蓝 + 跟随系统，未知值回到默认', () => {
    expect(normalizeSettings({})).toMatchObject({ theme: 'indigo', colorMode: 'system' });
    expect(normalizeSettings({ theme: 'aurora', colorMode: 'dark' })).toMatchObject({ theme: 'aurora', colorMode: 'dark' });
    expect(normalizeSettings({ theme: 'nope', colorMode: 'dim' })).toMatchObject({ theme: 'indigo', colorMode: 'system' });
  });
});

const space = (id: string, name: string, order: string, lastUsedAt = 0): Space => ({
  id,
  name,
  emoji: '📁',
  color: '#000',
  order,
  keepAlive: false,
  createdAt: 0,
  lastUsedAt,
});
const group = (id: string, kind: Group['kind'], name: string, order: string, lastUsedAt = 0, spaceId = 's'): Group => ({
  id,
  spaceId,
  kind,
  name,
  color: '',
  order,
  keepAlive: false,
  collapsed: false,
  lastUsedAt,
});

describe('排序', () => {
  it('排序设置做合法化：固定数量 1–9，未知排序回到自定义', () => {
    expect(normalizeSettings({})).toMatchObject({ spaceSort: 'custom', groupSort: 'custom', entrySort: 'custom', spaceBarLayout: 'scroll', spaceBarFixedMax: 5 });
    expect(normalizeSettings({ spaceBarLayout: 'fixed', spaceBarFixedMax: 0, spaceSort: 'name' })).toMatchObject({ spaceBarLayout: 'fixed', spaceBarFixedMax: 1, spaceSort: 'name' });
    expect(normalizeSettings({ spaceBarFixedMax: 99, groupSort: 'nope' })).toMatchObject({ spaceBarFixedMax: 9, groupSort: 'custom' });
  });
  it('Space 按名称（拼音、数字大小）或最近使用排序', () => {
    const list = [space('a', '项目 10', 'a0', 10), space('b', '项目 2', 'a1', 30), space('c', '读书', 'a2', 20)];
    expect(sortSpaces(list, 'name').map((s) => s.name)).toEqual(['读书', '项目 2', '项目 10']);
    expect(sortSpaces(list, 'recent').map((s) => s.id)).toEqual(['b', 'c', 'a']);
    expect(sortSpaces(list, 'custom').map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });
  it('分组只排普通分组，临时区和默认分组的位置不变', () => {
    const list = [group('t', 'temp', '临时', 'a9'), group('d', 'default', '默认', 'a8'), group('x', 'normal', '乙', 'a1', 5), group('y', 'normal', '甲', 'a2', 9)];
    expect(sortGroups(list, 'top', 'name').map((g) => g.id)).toEqual(['t', 'd', 'y', 'x']);
    expect(sortGroups(list, 'bottom', 'recent').map((g) => g.id)).toEqual(['d', 'y', 'x', 't']);
  });
  it('条目按名称或最近使用排序', () => {
    const list = [entry({ id: 'a', title: 'Beta', lastActiveAt: 10 }), entry({ id: 'b', title: 'Alpha', lastActiveAt: 30 }), entry({ id: 'c', title: 'Gamma', lastActiveAt: 20 })];
    expect(sortEntries(list, 'name').map((e) => e.id)).toEqual(['b', 'a', 'c']);
    expect(sortEntries(list, 'recent').map((e) => e.id)).toEqual(['b', 'c', 'a']);
  });
  it('真实标签顺序跟随排序设置', () => {
    const s = normalizeSettings({ spaceSort: 'name', groupSort: 'name', entrySort: 'name' });
    const groups = [group('d', 'default', '默认', 'a0'), group('t', 'temp', '临时', 'a1'), group('g2', 'normal', 'B 组', 'a2'), group('g1', 'normal', 'A 组', 'a3')];
    const spaces = [space('s2', '乙', 'a1'), space('s1', '甲', 'a0')];
    const entries = [
      entry({ id: 'e1', spaceId: 's1', groupId: 'g1', title: 'b', order: 'a0' }),
      entry({ id: 'e2', spaceId: 's1', groupId: 'g1', title: 'a', order: 'a1' }),
      entry({ id: 'e3', spaceId: 's2', groupId: 'g2', title: 'x', order: 'a0' }),
    ];
    expect(desiredWindowOrder(entries, groups, spaces, sortConfigOf(s)).map((e) => e.id)).toEqual(['e2', 'e1', 'e3']);
  });
});

describe('searchAll', () => {
  const spaces = [space('s1', '读书', 'a0'), space('s2', '工作', 'a1')];
  const groups = [group('g1', 'normal', '读书笔记', 'a0', 0, 's1'), group('g2', 'normal', '工作安排', 'a0', 0, 's2')];
  const entries = [entry({ id: 'e1', spaceId: 's1', groupId: 'g1', title: '读书方法', url: 'https://example.com/read' })];

  it('结果按 Space、分组、条目排序', () => {
    const hits = searchAll(spaces, groups, entries, '读书', { currentSpaceId: 's1' });
    expect(hits.map((h) => h.kind)).toEqual(['space', 'group', 'entry']);
    expect(hits[0].kind === 'space' && hits[0].space.name).toBe('读书');
    expect(hits[1].kind === 'group' && hits[1].group.name).toBe('读书笔记');
    expect(hits[2].kind === 'entry' && hits[2].entry.id).toBe('e1');
  });
  it('按名称开头匹配，空查询没有结果', () => {
    expect(searchAll(spaces, groups, entries, '工作').map((h) => h.kind)).toEqual(['space', 'group']);
    expect(searchAll(spaces, groups, entries, '   ')).toEqual([]);
  });
});

describe('policy', () => {
  it('urlKey 去掉 hash 与根路径斜杠', () => {
    expect(urlKey('https://a.com/#x')).toBe('https://a.com');
    expect(urlKey('https://a.com/p/#x')).toBe('https://a.com/p/');
  });
  it('保活域名规则', () => {
    expect(matchKeepAliveRule('example.com', 'https://music.example.com/x')).toBe(true);
    expect(matchKeepAliveRule('example.com', 'https://example.com')).toBe(true);
    expect(matchKeepAliveRule('*.example.com', 'https://example.com')).toBe(false);
    expect(matchKeepAliveRule('/youtube\\.com\\/watch/', 'https://www.youtube.com/watch?v=1')).toBe(true);
    expect(matchKeepAliveRule('example.com', 'https://notexample.com')).toBe(false);
  });
  it('保活四个层级任一开启即生效', () => {
    const e = entry({ url: 'https://x.com' });
    expect(isKeepAlive(e, { keepAlive: false }, { keepAlive: true }, [])).toBe(true);
    expect(isKeepAlive(e, { keepAlive: true }, undefined, [])).toBe(true);
    expect(isKeepAlive(e, undefined, undefined, ['x.com'])).toBe(true);
    expect(isKeepAlive(e, undefined, undefined, [])).toBe(false);
  });
  it('自动休眠时间 0：即使开关打开也视为关闭；单独设置的休眠时间仍生效', () => {
    const now = 1_000_000_000;
    const tab = { active: false, audible: false, discarded: false, pinned: false };
    const zero = normalizeSettings({ autoDiscard: { enabled: true, minutes: 0, action: 'discard' }, autoClose: { enabled: true, hours: 0 } });
    const e = entry({ id: 'a', tabId: 1, url: 'https://x.com', lastActiveAt: now - 60 * 60_000 });
    expect(explainReclaim([{ entry: e, group: undefined, space: undefined, tab }], zero, now)[0]).toMatchObject({ action: 'none', reason: 'disabled' });
    const own = entry({ ...e, discardMinutes: 5 });
    expect(explainReclaim([{ entry: own, group: undefined, space: undefined, tab }], zero, now)[0].action).toBe('discard');
  });
  it('回收：激活/发声/固定跳过', () => {
    const tab = { active: false, audible: false, discarded: false, pinned: false };
    const plan = planReclaim(
      [
        { entry: entry({ id: '1', tabId: 1 }), group: undefined, space: undefined, tab },
        { entry: entry({ id: '2', tabId: 2 }), group: undefined, space: undefined, tab: { ...tab, audible: true } },
        { entry: entry({ id: '3', tabId: 3, lastActiveAt: 99_000_000 }), group: undefined, space: undefined, tab },
      ],
      DEFAULT_SETTINGS,
      100_000_000,
    );
    expect(plan.close).toEqual(['1']);
    expect(plan.discard).toEqual([]);
  });
});

describe('computeMoves', () => {
  it('得到目标顺序', () => {
    const cur = [1, 2, 3, 4];
    const want = [4, 2, 1, 3];
    const moves = computeMoves(cur, want);
    const arr = cur.slice();
    for (const m of moves) {
      arr.splice(arr.indexOf(m.tabId), 1);
      arr.splice(m.index, 0, m.tabId);
    }
    expect(arr).toEqual(want);
  });
  it('已有顺序不产生移动；未知标签放到末尾', () => {
    expect(computeMoves([1, 2, 3], [1, 2, 3])).toEqual([]);
    expect(computeMoves([9, 1, 2], [1, 2])).toEqual([
      { tabId: 1, index: 0 },
      { tabId: 2, index: 1 },
    ]);
  });
});

describe('matchTabs', () => {
  it('同网址多开按位置对应', () => {
    const m = matchTabs(
      [
        { tabId: 10, windowId: 1, index: 0, url: 'https://x.com' },
        { tabId: 11, windowId: 1, index: 1, url: 'https://y.com' },
        { tabId: 12, windowId: 1, index: 2, url: 'https://x.com' },
      ],
      [
        { id: 'late', url: 'https://x.com', prevWindowId: 5, prevIndex: 2, priority: 0 },
        { id: 'early', url: 'https://x.com', prevWindowId: 5, prevIndex: 0, priority: 0 },
        { id: 'y', url: 'https://y.com', prevWindowId: 5, prevIndex: 1, priority: 0 },
      ],
    );
    expect(m.get(10)).toBe('early');
    expect(m.get(12)).toBe('late');
    expect(m.get(11)).toBe('y');
  });
  it('优先级高的候选优先', () => {
    const m = matchTabs(
      [{ tabId: 1, windowId: 1, index: 0, url: 'https://x.com' }],
      [
        { id: 'removed', url: 'https://x.com', prevWindowId: 5, prevIndex: 0, priority: 1 },
        { id: 'open', url: 'https://x.com', prevWindowId: 5, prevIndex: 3, priority: 0 },
      ],
    );
    expect(m.get(1)).toBe('open');
  });
});

describe('search', () => {
  it('标题、网址、中文子串都能搜到；当前 Space 与已打开优先', () => {
    const list = [
      entry({ id: 'a', title: 'GitHub Pull Request', url: 'https://github.com/x/pull/1', spaceId: 'other' }),
      entry({ id: 'b', title: 'GitHub Issues', url: 'https://github.com/x/issues', spaceId: 'cur', tabId: 5 }),
      entry({ id: 'c', title: '设计文档 v2', url: 'https://docs.example.com/d' }),
    ];
    expect(searchEntries(list, 'github', { currentSpaceId: 'cur' })[0].entry.id).toBe('b');
    expect(searchEntries(list, 'pull').map((h) => h.entry.id)).toEqual(['a']);
    expect(searchEntries(list, '设计').map((h) => h.entry.id)).toEqual(['c']);
    expect(searchEntries(list, 'docs exam').map((h) => h.entry.id)).toEqual(['c']);
  });
});

describe('sleepCountdowns', () => {
  const s = normalizeSettings({ autoDiscard: { enabled: true, minutes: 10, action: 'discard' }, autoClose: { enabled: false, hours: 12 } });
  const tab = { active: false, audible: false, discarded: false, pinned: false };
  const now = 1_000_000_000;
  const item = (id: string, idleMs: number, extra: Partial<typeof tab> = {}) => ({
    entry: entry({ id, tabId: 1, url: 'https://x.com', lastActiveAt: now - idleMs }),
    group: undefined,
    space: undefined,
    tab: { ...tab, ...extra },
  });

  it('到期后在下一次检查时休眠：倒计时指向那次检查', () => {
    // 还差 5 秒到期，下一次检查在 20 秒后 → 20 秒后休眠
    const m = sleepCountdowns([item('a', 10 * 60_000 - 5_000)], s, now, now + 20_000);
    expect(m.get('a')).toBe(20_000);
  });
  it('到期时刻晚于下一次检查 → 要等再下一次', () => {
    // 还差 25 秒到期，下一次检查在 10 秒后 → 70 秒后才休眠，不在 30 秒内
    expect(sleepCountdowns([item('a', 10 * 60_000 - 25_000)], s, now, now + 10_000).has('a')).toBe(false);
    // 下一次检查在 28 秒后 → 28 秒后休眠
    expect(sleepCountdowns([item('a', 10 * 60_000 - 25_000)], s, now, now + 28_000).get('a')).toBe(28_000);
  });
  it('激活、保活、已休眠、非网页、关闭自动休眠时不倒计时', () => {
    const idle = 10 * 60_000;
    expect(sleepCountdowns([item('a', idle, { active: true })], s, now, now + 5_000).size).toBe(0);
    expect(sleepCountdowns([item('a', idle, { audible: true })], s, now, now + 5_000).size).toBe(0);
    expect(sleepCountdowns([{ ...item('a', idle), entry: entry({ id: 'a', tabId: 1, url: 'about:blank', lastActiveAt: now - idle }) }], s, now, now + 5_000).size).toBe(0);
    expect(sleepCountdowns([item('a', idle)], { ...s, autoDiscard: { enabled: false, minutes: 10, action: 'discard' } }, now, now + 5_000).size).toBe(0);
    expect(sleepCountdowns([item('a', idle)], { ...s, autoDiscard: { enabled: true, minutes: 0, action: 'discard' } }, now, now + 5_000).size).toBe(0);
    expect(sleepCountdowns([item('a', idle)], s, now, now + 5_000).get('a')).toBe(5_000);
  });
});

describe('单独的休眠时间', () => {
  const on = normalizeSettings({ autoDiscard: { enabled: true, minutes: 30, action: 'discard' } });
  const off = normalizeSettings({ autoDiscard: { enabled: false, minutes: 30, action: 'discard' }, autoClose: { enabled: false, hours: 12 } });
  it('条目 → 分组 → 全局', () => {
    expect(effectiveDiscardMinutes({}, undefined, on)).toBe(30);
    expect(effectiveDiscardMinutes({}, { discardMinutes: 10 }, on)).toBe(10);
    expect(effectiveDiscardMinutes({ discardMinutes: 5 }, { discardMinutes: 10 }, on)).toBe(5);
    expect(effectiveDiscardMinutes({ discardMinutes: null }, { discardMinutes: 10 }, on)).toBe(10);
  });
  it('全局关闭时，单独设置的仍然生效', () => {
    expect(effectiveDiscardMinutes({}, undefined, off)).toBeNull();
    expect(effectiveDiscardMinutes({}, { discardMinutes: 10 }, off)).toBe(10);
  });
  it('回收判断使用生效的时间；保活优先', () => {
    const now = 1_000_000_000;
    const tab = { active: false, audible: false, discarded: false, pinned: false };
    const e = entry({ id: 'a', tabId: 1, url: 'https://x.com', lastActiveAt: now - 6 * 60_000, discardMinutes: 5 });
    expect(explainReclaim([{ entry: e, group: undefined, space: undefined, tab }], on, now)[0].action).toBe('discard');
    expect(explainReclaim([{ entry: { ...e, discardMinutes: null }, group: undefined, space: undefined, tab }], on, now)[0].reason).toBe('waiting');
    expect(explainReclaim([{ entry: { ...e, keepAlive: true }, group: undefined, space: undefined, tab }], on, now)[0].reason).toBe('keepAlive');
    expect(explainReclaim([{ entry: { ...e, discardMinutes: null }, group: undefined, space: undefined, tab }], off, now)[0].reason).toBe('disabled');
    expect(explainReclaim([{ entry: e, group: undefined, space: undefined, tab }], off, now)[0].action).toBe('discard');
  });
});
