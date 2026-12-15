import { describe, expect, it } from 'vitest';
import { searchIcons } from '../core/autoStyle';
import { NO_TAB } from '../core/model';
import type { Settings } from '../core/settings';
import { parseOneTabHtmlForTest, readFixture } from '../test/fixtures';
import { FakeChrome, makeHarness } from '../test/harness';

type Harness = Awaited<ReturnType<typeof makeHarness>>;

async function installed(opts: Parameters<typeof makeHarness>[0] = {}) {
  const fake = opts.chrome ?? new FakeChrome();
  const h = await makeHarness({ ...opts, chrome: fake });
  return h;
}

/**
 * 模拟浏览器重启：换一个新的 FakeChrome（tabId / windowId 全变），沿用同一个 DB 和同一份设置。
 * seed 里放 Chrome 自己恢复回来的标签；剩下的由 engine.boot('startup') 处理。
 */
async function restart(h: Harness, seed: (fake: FakeChrome) => void, settings: Partial<Settings> = {}) {
  const fake2 = new FakeChrome();
  fake2.nextTabId = 100;
  fake2.nextWinId = 50;
  seed(fake2);
  const h2 = await makeHarness({ chrome: fake2, dbName: h.db.name, settings });
  return { h2, fake2 };
}

/** 读出待恢复快照（meta 里存的是 JSON 字符串） */
async function pendingSnapshot(h: Harness) {
  const row = await h.db.meta.get('pendingStartupRestore');
  if (!row) return null;
  return JSON.parse(String(row.value)) as {
    entries: { entryId: string; windowId: number }[];
    windowMap: Record<string, number>;
    windowSpaces: Record<string, string>;
  };
}

describe('首次安装', () => {
  it('现有标签进默认分组，原生分组导入为同名分组', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com');
    fake.seedTab(1, 'https://b.com', { groupId: 7 });
    fake.seedTab(1, 'https://c.com', { groupId: 7 });
    fake.nativeGroups.set(7, { title: '项目A', color: 'blue' });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const groups = await h.db.groups.toArray();
    const a = await h.entryByUrl('https://a.com');
    const b = await h.entryByUrl('https://b.com');
    expect(groups.find((g) => g.id === a!.groupId)!.kind).toBe('default');
    expect(groups.find((g) => g.id === b!.groupId)!.name).toBe('项目A');
    expect(a!.tabId).not.toBe(NO_TAB);
    expect(await h.db.windows.get(1)).toBeTruthy();
  });
});

describe('关闭 ≠ 移除', () => {
  async function setup(settings: Partial<Settings> = {}) {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://kept.com', { active: true });
    const h = await installed({ chrome: fake, settings });
    await h.cmd(() => h.engine.boot('install'));
    return h;
  }

  it('Ctrl+T 新开的标签进临时区；在原生栏关闭临时标签 → 默认关闭（保留条目）', async () => {
    const h = await setup();
    const t = await h.fake.userOpen(1, 'https://temp.com');
    await h.settle();
    const e = (await h.entryByUrl('https://temp.com'))!;
    expect((await h.db.groups.get(e.groupId))!.kind).toBe('temp');
    h.fake.closeTab(t.id!, false);
    await h.settle();
    const after = (await h.db.entries.get(e.id))!;
    expect(after.tabId).toBe(NO_TAB);
    expect(await h.db.removed.get(e.id)).toBeUndefined();
  });

  it('临时区关闭设为移除时：原生栏关闭临时标签 → 移除', async () => {
    const h = await setup({ externalCloseTemp: 'remove' });
    const t = await h.fake.userOpen(1, 'https://temp.com');
    await h.settle();
    const e = (await h.entryByUrl('https://temp.com'))!;
    h.fake.closeTab(t.id!, false);
    await h.settle();
    expect(await h.entryByUrl('https://temp.com')).toBeUndefined();
    expect((await h.db.removed.get(e.id))!.reason).toBe('external');
  });

  it('插件内关闭临时条目：默认保留，设为移除时删除', async () => {
    const keep = await setup();
    await keep.fake.userOpen(1, 'https://temp.com');
    await keep.settle();
    const e1 = (await keep.entryByUrl('https://temp.com'))!;
    await keep.cmd(() => keep.engine.closeEntries([e1.id]));
    expect((await keep.db.entries.get(e1.id))!.tabId).toBe(NO_TAB);
    expect(await keep.db.removed.get(e1.id)).toBeUndefined();

    const remove = await setup({ externalCloseTemp: 'remove' });
    await remove.fake.userOpen(1, 'https://temp.com');
    await remove.settle();
    const e2 = (await remove.entryByUrl('https://temp.com'))!;
    await remove.cmd(() => remove.engine.closeEntries([e2.id]));
    expect(await remove.db.entries.get(e2.id)).toBeUndefined();
    expect((await remove.db.removed.get(e2.id))!.reason).toBe('user');
  });

  it('在原生栏关闭分组标签 → 条目保留为已关闭', async () => {
    const h = await setup();
    const e = (await h.entryByUrl('https://kept.com'))!;
    h.fake.seedTab(1, 'https://other.com'); // 防止窗口被关掉
    h.fake.closeTab(e.tabId, false);
    await h.settle();
    const after = (await h.db.entries.get(e.id))!;
    expect(after.tabId).toBe(NO_TAB);
  });

  it('在插件里关闭再打开：同一条目，没有幽灵条目', async () => {
    const h = await setup();
    await h.fake.userOpen(1, 'https://x.com');
    await h.settle();
    const e = (await h.entryByUrl('https://kept.com'))!;
    await h.cmd(() => h.engine.closeEntries([e.id]));
    expect((await h.db.entries.get(e.id))!.tabId).toBe(NO_TAB);
    expect(h.fake.urls(1)).not.toContain('https://kept.com');
    await h.cmd(() => h.engine.openEntry(e.id, 1));
    const reopened = (await h.db.entries.get(e.id))!;
    expect(reopened.tabId).not.toBe(NO_TAB);
    expect((await h.entries()).filter((x) => x.url === 'https://kept.com')).toHaveLength(1);
  });

  it('关闭窗口里最后一个标签时自动补一个新标签页，窗口不消失', async () => {
    const h = await setup();
    const e = (await h.entryByUrl('https://kept.com'))!;
    await h.cmd(() => h.engine.closeEntries([e.id]));
    expect(h.fake.windowsMap.has(1)).toBe(true);
    expect(h.fake.urls(1)).toEqual(['chrome://newtab/']);
  });

  it('移除后可撤销', async () => {
    const h = await setup();
    const e = (await h.entryByUrl('https://kept.com'))!;
    h.fake.seedTab(1, 'https://other.com');
    await h.cmd(() => h.engine.removeEntries([e.id]));
    expect(await h.db.entries.get(e.id)).toBeUndefined();
    await h.cmd(() => h.engine.restoreRemoved([e.id]));
    const back = (await h.db.entries.get(e.id))!;
    expect(back.groupId).toBe(e.groupId);
    expect(back.tabId).toBe(NO_TAB);
  });
});

describe('📌留下与链接新开', () => {
  async function setupWithGroup(settings = {}) {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://src.com', { active: true, groupId: 3 });
    fake.nativeGroups.set(3, { title: '项目A', color: 'red' });
    const h = await installed({ chrome: fake, settings });
    await h.cmd(() => h.engine.boot('install'));
    const src = (await h.entryByUrl('https://src.com'))!;
    return { h, src };
  }

  it('未设置时：链接新开进临时区并生成首次询问；选「来源分组」后被移过去', async () => {
    const { h, src } = await setupWithGroup();
    await h.fake.userOpen(1, 'https://child.com', src.tabId);
    await h.settle();
    const child = (await h.entryByUrl('https://child.com'))!;
    expect((await h.db.groups.get(child.groupId))!.kind).toBe('temp');
    expect(await h.db.asks.where('type').equals('linkOpenTarget').count()).toBe(1);
    await h.cmd(() => h.engine.resolveLinkOpenAsks('opener'));
    expect((await h.db.entries.get(child.id))!.groupId).toBe(src.groupId);
    expect(await h.db.asks.count()).toBe(0);
  });

  it('temp 模式：留下时归入来源分组；无来源归入默认分组', async () => {
    const { h, src } = await setupWithGroup({ linkOpenTarget: 'temp' });
    await h.fake.userOpen(1, 'https://child.com', src.tabId);
    await h.fake.userOpen(1, 'https://lone.com');
    await h.settle();
    const child = (await h.entryByUrl('https://child.com'))!;
    const lone = (await h.entryByUrl('https://lone.com'))!;
    await h.cmd(() => h.engine.keepEntries([child.id, lone.id]));
    expect((await h.db.entries.get(child.id))!.groupId).toBe(src.groupId);
    const def = await h.groupOf(src.spaceId, 'default');
    expect((await h.db.entries.get(lone.id))!.groupId).toBe(def.id);
  });

  it('opener 模式：直接进来源分组，并排在来源条目之后', async () => {
    const { h, src } = await setupWithGroup({ linkOpenTarget: 'opener' });
    await h.fake.userOpen(1, 'https://child.com', src.tabId);
    await h.settle();
    const child = (await h.entryByUrl('https://child.com'))!;
    expect(child.groupId).toBe(src.groupId);
    expect(child.order > src.order).toBe(true);
  });
});

describe('Space 切换', () => {
  async function setup(mode: 'close' | 'keep') {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://work1.com', { active: true });
    fake.seedTab(1, 'https://work2.com');
    const h = await installed({ chrome: fake, settings: { spaceSwitchMode: mode } });
    await h.cmd(() => h.engine.boot('install'));
    const work = (await h.db.spaces.toArray())[0];
    const personal = await h.cmd(() => h.engine.createSpace('个人', '🏡'));
    return { h, work: work.id, personal };
  }

  it('close 模式：切走关闭旧标签（条目保留），切回恢复', async () => {
    const { h, work, personal } = await setup('close');
    await h.cmd(() => h.engine.switchSpace(1, personal));
    expect(h.fake.urls(1)).toEqual(['chrome://newtab/']);
    // close 模式会关闭旧标签并切到目标 Space 的标签（空 Space 会新开一个激活标签）
    expect(h.fake.tabList.find((t) => t.active)!.url).toBe('chrome://newtab/');
    const w1 = (await h.entryByUrl('https://work1.com'))!;
    expect(w1.tabId).toBe(NO_TAB);
    expect(w1.wasOpen).toBe(true);
    const nt = (await h.entryByUrl('chrome://newtab/'))!;
    expect(nt.spaceId).toBe(personal);

    await h.cmd(() => h.engine.switchSpace(1, work));
    expect(h.fake.urls(1).sort()).toEqual(['https://work1.com', 'https://work2.com']);
    // 切回工作后激活的是目标 Space 里最近使用的标签
    expect(h.fake.tabList.find((t) => t.active)!.url).toMatch(/^https:\/\/work[12]\.com$/);
    expect((await h.entryByUrl('https://work1.com'))!.tabId).not.toBe(NO_TAB);
    // 个人 Space 的新标签页条目被记为 wasOpen，没有丢
    expect((await h.db.entries.get(nt.id))!.wasOpen).toBe(true);
  });

  it('不激活（固定标签页界面）：两种模式都不把用户带到别的标签', async () => {
    for (const mode of ['keep', 'close'] as const) {
      const { h, work, personal } = await setup(mode);
      const ui = h.fake.seedTab(1, 'chrome-extension://tabspace/sidepanel.html?mode=tab', { pinned: true });
      h.fake.activate(ui.id!);
      await h.settle();
      await h.cmd(() => h.engine.switchSpace(1, personal, { activate: false }));
      await h.cmd(() => h.engine.switchSpace(1, work, { activate: false }));
      expect(h.fake.tabList.find((t) => t.active)!.id).toBe(ui.id);
      expect(h.fake.urls(1).filter((u) => u?.startsWith('chrome://newtab'))).toHaveLength(0);
      if (mode === 'close') expect(h.fake.urls(1).sort()).toEqual([ui.url, 'https://work1.com', 'https://work2.com'].sort());
    }
  });

  it('keep 模式：只切换侧边栏视图，不关闭也不激活任何标签', async () => {
    const { h, work, personal } = await setup('keep');
    const work1 = (await h.entryByUrl('https://work1.com'))!;
    const work2 = (await h.entryByUrl('https://work2.com'))!;
    const active = () => h.fake.tabList.find((t) => t.active)!;

    // 切到空的「个人」：当前激活标签仍是「工作」里的 work1（不新建、不激活）
    await h.cmd(() => h.engine.switchSpace(1, personal));
    expect((await h.db.windows.get(1))!.spaceId).toBe(personal);
    expect(active().id).toBe(work1.tabId);
    expect(h.fake.urls(1)).toEqual(['https://work1.com', 'https://work2.com']);

    // 在「个人」里新开一个标签并让它激活
    await h.fake.userOpen(1, 'https://me.com');
    await h.settle();
    const me = (await h.entryByUrl('https://me.com'))!;
    expect(me.spaceId).toBe(personal);
    expect(active().id).toBe(me.tabId);

    // 切回「工作」：不能像旧实现那样切到「工作」最近使用的 work1，当前标签仍是 me
    await h.cmd(() => h.engine.switchSpace(1, work));
    expect((await h.db.windows.get(1))!.spaceId).toBe(work);
    expect(active().id).toBe(me.tabId);

    // 激活「工作」里的 work2，再切到「个人」：不能切到「个人」的 me，当前标签仍是 work2
    h.fake.activate(work2.tabId);
    await h.settle();
    expect(active().id).toBe(work2.tabId);
    await h.cmd(() => h.engine.switchSpace(1, personal));
    expect((await h.db.windows.get(1))!.spaceId).toBe(personal);
    expect(active().id).toBe(work2.tabId);

    // 两个 Space 的标签都保持打开，绑定没丢
    expect(h.fake.urls(1)).toEqual(['https://work1.com', 'https://work2.com', 'https://me.com']);
    expect((await h.entryByUrl('https://work1.com'))!.tabId).not.toBe(NO_TAB);
    expect((await h.entryByUrl('https://me.com'))!.tabId).not.toBe(NO_TAB);
  });
});

describe('多窗口', () => {
  it('在另一个窗口点击已打开的条目：移到当前窗口', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    fake.seedTab(2, 'https://c.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const b = (await h.entryByUrl('https://b.com'))!;
    await h.cmd(() => h.engine.openEntry(b.id, 2));
    expect(h.fake.urls(2)).toContain('https://b.com');
    expect((await h.db.entries.get(b.id))!.windowId).toBe(2);
  });
});

describe('Chrome 重启', () => {
  it('按网址重新对应，包括同网址多开；对不上的进临时区', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://dup.com', { active: true });
    fake.seedTab(1, 'https://dup.com');
    fake.seedTab(1, 'https://a.com');
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const before = await h.entries();

    // 模拟重启：所有标签换了新 id、新窗口 id，另外多了一个新标签
    const fake2 = new FakeChrome();
    fake2.nextTabId = 100;
    fake2.seedTab(9, 'https://dup.com', { active: true });
    fake2.seedTab(9, 'https://dup.com');
    fake2.seedTab(9, 'https://a.com');
    fake2.seedTab(9, 'https://brand-new.com');
    const h2 = await makeHarness({ chrome: fake2, dbName: h.db.name });
    await h2.cmd(() => h2.engine.boot('startup'));
    const after = await h2.entries();
    for (const e of before) {
      const a = after.find((x) => x.id === e.id)!;
      expect(a.tabId).toBeGreaterThanOrEqual(100);
      expect(a.windowId).toBe(9);
    }
    expect(new Set(after.map((e) => e.tabId)).size).toBe(4);
    const nw = after.find((e) => e.url === 'https://brand-new.com')!;
    expect((await h2.db.groups.get(nw.groupId))!.kind).toBe('temp');
  });

  it('扩展重新加载（看似启动，但 tabId 仍有效）→ 绑定保持不变', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://a.com');
    fake.seedTab(1, 'https://b.com');
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const before = new Map((await h.entries()).map((e) => [e.id, e.tabId]));
    await h.cmd(() => h.engine.boot('startup'));
    const after = await h.entries();
    expect(after).toHaveLength(3);
    for (const e of after) expect(e.tabId).toBe(before.get(e.id));
  });

  it('Ctrl+Shift+T 重开刚在原生栏关掉的分组标签 → 对应回原条目', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const b = (await h.entryByUrl('https://b.com'))!;
    h.fake.closeTab(b.tabId, false);
    await h.settle();
    await h.fake.userOpen(1, 'https://b.com'); // 重开（无 opener）
    await h.settle();
    const all = (await h.entries()).filter((e) => e.url === 'https://b.com');
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(b.id);
    expect(all[0].tabId).not.toBe(NO_TAB);
  });
});

describe('自动回收与保活', () => {
  it('自动休眠选择关闭标签页：释放标签但保留条目（临时区也不移除），不计入自动关闭', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://active.com', { active: true });
    fake.seedTab(1, 'https://idle.com');
    const h = await installed({
      chrome: fake,
      settings: { autoDiscard: { enabled: true, minutes: 10, action: 'close' }, autoClose: { enabled: true, hours: 2 } },
    });
    await h.cmd(() => h.engine.boot('install'));
    const active = (await h.entryByUrl('https://active.com'))!;
    await h.fake.userOpen(1, 'https://temp.com');
    await h.settle();
    const temp = (await h.entryByUrl('https://temp.com'))!;
    fake.activate(active.tabId);
    fake.clock.now += 11 * 60_000;
    await h.cmd(() => h.engine.reclaimTick());
    expect((await h.entryByUrl('https://idle.com'))!.tabId).toBe(NO_TAB);
    expect((await h.entryByUrl('https://idle.com'))!.discarded).toBe(false);
    expect((await h.entryByUrl('https://temp.com'))!.tabId).toBe(NO_TAB);
    expect(await h.db.entries.get(temp.id)).toBeTruthy();
    expect(await h.db.removed.get(temp.id)).toBeUndefined();
    expect(h.fake.urls(1)).not.toContain('https://idle.com');
    expect(h.fake.urls(1)).not.toContain('https://temp.com');
    const logs = await h.db.logs.toArray();
    expect(logs.some((l) => l.msg.startsWith('自动休眠（关闭标签页）：') && l.msg.includes('idle.com'))).toBe(true);
  });

  it('自动休眠 / 自动关闭时间设为 0：都不自动回收；单独设置的休眠时间仍生效', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://active.com', { active: true });
    fake.seedTab(1, 'https://idle.com');
    fake.seedTab(1, 'https://own.com');
    const h = await installed({
      chrome: fake,
      settings: { autoDiscard: { enabled: true, minutes: 0, action: 'discard' }, autoClose: { enabled: true, hours: 0 } },
    });
    await h.cmd(() => h.engine.boot('install'));
    const own = (await h.entryByUrl('https://own.com'))!;
    await h.db.entries.update(own.id, { discardMinutes: 5 });
    fake.clock.now += 10 * 60_000;
    await h.cmd(() => h.engine.reclaimTick());
    expect((await h.entryByUrl('https://idle.com'))!.discarded).toBe(false);
    expect((await h.entryByUrl('https://own.com'))!.discarded).toBe(true);
  });

  it('闲置超时先休眠后关闭；保活跳过', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://active.com', { active: true });
    fake.seedTab(1, 'https://idle.com');
    fake.seedTab(1, 'https://music.example.com');
    const h = await installed({
      chrome: fake,
      settings: { keepAliveRules: ['example.com'], autoDiscard: { enabled: true, minutes: 10, action: 'discard' }, autoClose: { enabled: true, hours: 2 } },
    });
    await h.cmd(() => h.engine.boot('install'));
    fake.clock.now += 11 * 60_000;
    await h.cmd(() => h.engine.reclaimTick());
    expect((await h.entryByUrl('https://idle.com'))!.discarded).toBe(true);
    expect((await h.entryByUrl('https://music.example.com'))!.discarded).toBe(false);
    expect((await h.entryByUrl('https://active.com'))!.discarded).toBe(false);
    fake.clock.now += 3 * 3600_000;
    await h.cmd(() => h.engine.reclaimTick());
    expect((await h.entryByUrl('https://idle.com'))!.tabId).toBe(NO_TAB);
    expect((await h.entryByUrl('https://music.example.com'))!.tabId).not.toBe(NO_TAB);
  });
});

describe('重复检测', () => {
  it('jump 模式：新开已存在的网址 → 关掉新标签并跳到已有条目', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    const h = await installed({ chrome: fake, settings: { duplicateAction: 'jump' } });
    await h.cmd(() => h.engine.boot('install'));
    const a = (await h.entryByUrl('https://a.com'))!;
    await h.fake.userOpen(1, 'https://a.com/#x', 2);
    await h.settle();
    expect((await h.entries()).filter((e) => e.url.startsWith('https://a.com'))).toHaveLength(1);
    expect(h.fake.urls(1)).toHaveLength(2);
    expect(fake.tabList.find((t) => t.id === a.tabId)!.active).toBe(true);
  });

  it('keep 模式：新开已存在的网址 → 保留两个，不生成询问', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake, settings: { duplicateAction: 'keep' } });
    await h.cmd(() => h.engine.boot('install'));
    await h.fake.userOpen(1, 'https://a.com/#x', 2);
    await h.settle();
    expect((await h.entries()).filter((e) => e.url.startsWith('https://a.com'))).toHaveLength(2);
    expect(await h.db.asks.where('type').equals('duplicate').count()).toBe(0);
  });

  it('jump 模式：跳到已有会合并范围内所有重复条目', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake, settings: { duplicateAction: 'keep' } });
    await h.cmd(() => h.engine.boot('install'));
    await h.fake.userOpen(1, 'https://a.com/#x', 2);
    await h.fake.userOpen(1, 'https://a.com/#y', 3);
    await h.settle();
    expect((await h.entries()).filter((e) => e.url.startsWith('https://a.com'))).toHaveLength(3);
    h.setSettings({ duplicateAction: 'jump' });
    await h.fake.userOpen(1, 'https://a.com/#z', 4);
    await h.settle();
    expect((await h.entries()).filter((e) => e.url.startsWith('https://a.com'))).toHaveLength(1);
    expect(await h.db.asks.where('type').equals('duplicate').count()).toBe(0);
  });

  it('提示里的「跳到已有」也会合并所有已有重复', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake, settings: { duplicateAction: 'keep', duplicateScope: 'space' } });
    await h.cmd(() => h.engine.boot('install'));
    await h.fake.userOpen(1, 'https://a.com/#x', 2);
    await h.fake.userOpen(1, 'https://a.com/#y', 3);
    await h.settle();
    h.setSettings({ duplicateAction: 'prompt' });
    await h.fake.userOpen(1, 'https://a.com/#z', 4);
    await h.settle();
    const ask = (await h.db.asks.where('type').equals('duplicate').toArray())[0];
    expect(ask).toBeTruthy();
    await h.cmd(() => h.engine.resolveDuplicateAsk(ask.id, 'jump', 1));
    expect((await h.entries()).filter((e) => e.url.startsWith('https://a.com'))).toHaveLength(1);
    expect(await h.db.asks.where('type').equals('duplicate').count()).toBe(0);
  });

  it('duplicateScope=space 只比较当前 Space，all 才比较所有 Space', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake, settings: { duplicateAction: 'keep', duplicateScope: 'space' } });
    await h.cmd(() => h.engine.boot('install'));
    await h.fake.userOpen(1, 'https://a.com/#x', 2);
    await h.settle();
    const other = await h.cmd(() => h.engine.createSpace('其他', '📁'));
    const moveAway = async () => {
      const ids = (await h.entries()).filter((e) => e.url.startsWith('https://a.com')).map((e) => e.id);
      await h.cmd(() => h.engine.moveEntriesToSpace(ids, other));
    };
    await moveAway();
    // 当前 Space 没有 a.com：scope=space 不生成询问
    await h.fake.userOpen(1, 'https://a.com', 3);
    await h.settle();
    expect(await h.db.asks.where('type').equals('duplicate').count()).toBe(0);
    await moveAway();
    // 改成所有 Space 后，当前 Space 新开的 a.com 会和另一个 Space 的条目算重复
    h.setSettings({ duplicateAction: 'prompt', duplicateScope: 'all' });
    await h.fake.userOpen(1, 'https://a.com/#y', 4);
    await h.settle();
    expect(await h.db.asks.where('type').equals('duplicate').count()).toBe(1);
  });

  it('合并重复条目按 duplicateScope 决定是否跨 Space', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake, settings: { duplicateAction: 'keep', duplicateScope: 'space' } });
    await h.cmd(() => h.engine.boot('install'));
    await h.fake.userOpen(1, 'https://a.com/#x', 2);
    await h.settle();
    const other = await h.cmd(() => h.engine.createSpace('其他', '📁'));
    const all = (await h.entries()).filter((e) => e.url.startsWith('https://a.com'));
    const defaultSpaceId = all[0].spaceId;
    await h.cmd(() => h.engine.moveEntriesToSpace([all[1].id], other));
    // 当前 Space 只有一条，all 范围里还有另一 Space 的一条：不该动别 Space
    const removedSpace = await h.cmd(() => h.engine.mergeDuplicates(defaultSpaceId));
    expect(removedSpace).toHaveLength(0);
    expect((await h.entries()).filter((e) => e.url.startsWith('https://a.com'))).toHaveLength(2);
    h.setSettings({ duplicateScope: 'all' });
    const removedAll = await h.cmd(() => h.engine.mergeDuplicates(defaultSpaceId));
    expect(removedAll).toHaveLength(1);
    expect((await h.entries()).filter((e) => e.url.startsWith('https://a.com'))).toHaveLength(1);
  });
  it('未设置时生成询问', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    await h.fake.userOpen(1, 'https://a.com', 1);
    await h.settle();
    expect(await h.db.asks.where('type').equals('duplicate').count()).toBe(1);
  });
});

describe('真实标签顺序跟随侧边栏', () => {
  it('拖拽后真实标签被重排；临时区在最前', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    fake.seedTab(1, 'https://c.com');
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const c = (await h.entryByUrl('https://c.com'))!;
    const a = (await h.entryByUrl('https://a.com'))!;
    await h.cmd(() => h.engine.moveEntries([c.id], c.groupId, a.id));
    expect(h.fake.urls(1)).toEqual(['https://c.com', 'https://a.com', 'https://b.com']);
    await h.fake.userOpen(1, 'https://t.com');
    await h.settle();
    expect(h.fake.urls(1)[0]).toBe('https://t.com');
  });

  it('在原生栏里拖动：同组内顺序反向同步', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    fake.seedTab(1, 'https://c.com');
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    fake.clock.now += 10_000;
    const a = (await h.entryByUrl('https://a.com'))!;
    await fake.tabs.move(a.tabId, { index: 2 });
    await h.settle();
    const sorted = (await h.entries()).sort((x, y) => (x.order < y.order ? -1 : 1)).map((e) => e.url);
    expect(sorted).toEqual(['https://b.com', 'https://c.com', 'https://a.com']);
    expect(h.fake.urls(1)).toEqual(['https://b.com', 'https://c.com', 'https://a.com']);
  });
});

describe('导入导出', () => {
  it('导出后 replace 导入到新库，结构保持', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    await h.cmd(() => h.engine.createSpace('学习', '📚'));
    const data = await h.cmd(() => h.engine.exportData());
    const h2 = await makeHarness({ chrome: new FakeChrome() });
    await h2.cmd(() => h2.engine.importData(JSON.parse(JSON.stringify(data)), 'replace'));
    expect(await h2.db.spaces.count()).toBe(2);
    expect((await h2.entryByUrl('https://a.com'))!.wasOpen).toBe(true);
  });

  it('importLinks：同名 Space / 分组复用，重复网址跳过', async () => {
    const h = await makeHarness();
    const first = await h.cmd(() =>
      h.engine.importLinks({
        spaces: [
          { name: '工作', links: ['https://a.com', { url: 'https://a.com/#x', title: 'A' }] },
          { name: '学习', links: ['https://b.com'], groups: [{ name: '文档', links: ['https://c.com', 'https://c.com'] }] },
        ],
      }),
    );
    expect(first).toEqual({ spaces: 2, groups: 1, entries: 3, skipped: 2 });

    const work = (await h.db.spaces.toArray()).find((s) => s.name === '工作')!;
    const study = (await h.db.spaces.toArray()).find((s) => s.name === '学习')!;
    const workEntries = await h.db.entries.where('spaceId').equals(work.id).toArray();
    const workDefault = await h.groupOf(work.id, 'default');
    expect(workEntries).toHaveLength(1);
    expect(workEntries[0].groupId).toBe(workDefault.id);
    expect(workEntries[0].title).toBe('https://a.com');
    expect(workEntries[0].tabId).toBe(NO_TAB);

    const doc = (await h.db.groups.where('spaceId').equals(study.id).toArray()).find((g) => g.name === '文档')!;
    expect(doc.kind).toBe('normal');
    expect((await h.db.entries.where('groupId').equals(doc.id).toArray())).toHaveLength(1);

    // 再导入一次：复用同名 Space / 分组，只加新的网址
    const second = await h.cmd(() =>
      h.engine.importLinks({
        spaces: [
          { name: '工作', links: ['https://d.com'] },
          { name: '学习', groups: [{ name: '文档', links: ['https://e.com'] }] },
        ],
      }),
    );
    expect(second).toEqual({ spaces: 0, groups: 0, entries: 2, skipped: 0 });
    expect(await h.db.spaces.count()).toBe(2);
    expect(await h.db.groups.where('spaceId').equals(study.id).filter((g) => g.name === '文档').count()).toBe(1);
  });

  it('importLinks：已有条目（包括开着的标签）的网址保持原样', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const before = (await h.entryByUrl('https://a.com'))!;
    const r = await h.cmd(() =>
      h.engine.importLinks({ spaces: [{ name: '导入', links: [{ url: 'https://a.com/#x', title: '别的标题' }] }] }),
    );
    expect(r).toEqual({ spaces: 0, groups: 0, entries: 0, skipped: 1 });
    const after = (await h.db.entries.get(before.id))!;
    expect(after.tabId).toBe(before.tabId);
    expect(after.title).toBe(before.title);
    expect(await h.db.spaces.count()).toBe(1);
  });

  it('importLinks：导入 OneTab 页面，记录变 Space、嵌套记录变分组、跨记录的重复网址跳过', async () => {
    const h = await makeHarness();
    const r = await h.cmd(() => h.engine.importLinks(parseOneTabHtmlForTest(readFixture('onetab.html'))));
    expect(r).toEqual({ spaces: 2, groups: 2, entries: 6, skipped: 1 });

    const fe = (await h.db.spaces.toArray()).find((s) => s.name === '前端')!;
    const groups = await h.db.groups.where('spaceId').equals(fe.id).toArray();
    const urlsOf = async (groupId: string) =>
      (await h.db.entries.where('groupId').equals(groupId).sortBy('order')).map((e) => e.url);
    expect(await urlsOf((await h.groupOf(fe.id, 'default')).id)).toEqual(['https://www.example.com/start', 'http://127.0.0.1:8080/']);
    expect(await urlsOf(groups.find((g) => g.name === '文档')!.id)).toEqual(['https://docs.example.org/guide#intro', 'https://docs.example.org/api']);
    expect(await urlsOf(groups.find((g) => g.name === '工具')!.id)).toEqual(['https://tools.example.net/']);

    const read = (await h.db.spaces.toArray()).find((s) => s.name === '阅读')!;
    expect(await urlsOf((await h.groupOf(read.id, 'default')).id)).toEqual(['https://blog.example.com/post/1']);
    expect((await h.db.entries.toArray()).every((e) => e.tabId === NO_TAB)).toBe(true);
  });
});

describe('自动图标和颜色', () => {
  it('导入时：不同 Space 的图标、颜色不同；同一 Space 的分组图标、颜色不同，并尽量和名字相关', async () => {
    const h = await makeHarness();
    await h.cmd(() => h.engine.ensureSpace());
    await h.cmd(() =>
      h.engine.importLinks({
        spaces: ['A', 'B', 'C', '游戏'].map((name, i) => ({
          name,
          links: [`https://s${i}.example.com/`],
          groups: name === 'A' ? ['娱乐', 'chat', 'doc', 'x', 'y'].map((g, j) => ({ name: g, links: [`https://g${j}.example.com/`] })) : [],
        })),
      }),
    );
    const spaces = await h.db.spaces.toArray();
    expect(spaces).toHaveLength(5);
    const icons = spaces.map((s) => s.icon?.value ?? s.emoji);
    expect(new Set(icons).size).toBe(5);
    expect(new Set(spaces.map((s) => s.color)).size).toBe(5);
    // 和名字相关（🎮 可能已被前面名字无关的 Space 按默认顺序用掉，这时换成别的游戏图标）
    expect(searchIcons('游戏', 'emoji')).toContain(spaces.find((s) => s.name === '游戏')!.icon?.value);

    const a = spaces.find((s) => s.name === 'A')!;
    const groups = (await h.db.groups.where('spaceId').equals(a.id).toArray()).filter((g) => g.kind === 'normal');
    expect(groups).toHaveLength(5);
    expect(new Set(groups.map((g) => g.icon?.value)).size).toBe(5);
    expect(new Set(groups.map((g) => g.color)).size).toBe(5);
    const byName = Object.fromEntries(groups.map((g) => [g.name, g.icon?.value]));
    expect(byName.chat).toBe('MessageCircle');
    expect(byName.doc).toBe('FileText');
  });

  it('一键新建分组时避开已有分组的图标和颜色；明确选择“无图标”时保持无图标', async () => {
    const h = await makeHarness();
    const sp = await h.cmd(() => h.engine.ensureSpace());
    const first = await h.cmd(() => h.engine.createGroup(sp.id, '甲'));
    const temp = await h.groupOf(sp.id, 'temp');
    const second = await h.cmd(() => h.engine.moveAllEntries(temp.id, { newGroupName: '乙' }));
    const [g1, g2] = await Promise.all([h.db.groups.get(first), h.db.groups.get(second!)]);
    expect(g1!.icon).toBeTruthy();
    expect(g2!.icon).toBeTruthy();
    expect(g2!.icon).not.toEqual(g1!.icon);
    expect(g2!.color).not.toBe(g1!.color);

    const plain = await h.cmd(() => h.engine.createGroup(sp.id, '丙', '#ef4444', null));
    const g3 = await h.db.groups.get(plain);
    expect(g3!.icon).toBeNull();
    expect(g3!.color).toBe('#ef4444');
  });
});

describe('日志与调试', () => {
  async function setup() {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://active.com', { active: true });
    fake.seedTab(1, 'https://idle.com');
    fake.seedTab(1, 'https://keep.example.com');
    fake.seedTab(1, 'chrome://newtab/');
    const h = await installed({
      chrome: fake,
      settings: { keepAliveRules: ['example.com'], autoDiscard: { enabled: true, minutes: 10, action: 'discard' }, autoClose: { enabled: true, hours: 2 } },
    });
    await h.cmd(() => h.engine.boot('install'));
    return h;
  }

  it('reclaimStatus 给出每个标签的原因与剩余时间', async () => {
    const h = await setup();
    h.fake.clock.now += 4 * 60_000;
    const st = await h.cmd(() => h.engine.reclaimStatus());
    const by = (u: string) => st.find((x) => x.url === u)!;
    expect(by('https://active.com').reason).toBe('active');
    expect(by('https://keep.example.com').reason).toBe('keepAlive');
    expect(by('chrome://newtab/').reason).toBe('not-web');
    expect(by('https://idle.com').reason).toBe('waiting');
    expect(Math.round(by('https://idle.com').discardInMs! / 60_000)).toBe(6);
  });

  it('休眠成功与失败都写进日志', async () => {
    const h = await setup();
    h.fake.clock.now += 11 * 60_000;
    await h.cmd(() => h.engine.reclaimNow());
    let logs = await h.db.logs.toArray();
    expect(logs.some((l) => l.cat === 'reclaim' && l.msg.startsWith('已休眠：') && l.msg.includes('idle.com'))).toBe(true);
    expect(logs.some((l) => l.msg.startsWith('回收检查：'))).toBe(true);

    // 模拟 Chrome 报错
    const idle = (await h.entryByUrl('https://idle.com'))!;
    h.fake.tabList.find((t) => t.id === idle.tabId)!.discarded = false;
    await h.db.entries.update(idle.id, { discarded: false });
    h.fake.tabs.discard = async () => {
      throw new Error('boom');
    };
    await h.cmd(() => h.engine.discardEntries([idle.id]));
    logs = await h.db.logs.toArray();
    expect(logs.some((l) => l.level === 'error' && l.msg.includes('休眠失败') && l.msg.includes('boom'))).toBe(true);
  });

  it('debug 级别日志只在调试模式下记录', async () => {
    const h = await setup();
    await h.cmd(() => h.engine.log('debug', 'event', 'x'));
    expect(await h.db.logs.filter((l) => l.msg === 'x').count()).toBe(0);
    h.setSettings({ debugMode: true });
    await h.cmd(() => h.engine.log('debug', 'event', 'x'));
    expect(await h.db.logs.filter((l) => l.msg === 'x').count()).toBe(1);
  });
});

describe('新标签页', () => {
  it('不指定分组 → 临时区；指定分组 → 直接属于该分组', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const a = (await h.entryByUrl('https://a.com'))!;
    await h.cmd(() => h.engine.newTab(1));
    const gid = await h.cmd(() => h.engine.createGroup(a.spaceId, '项目'));
    await h.cmd(() => h.engine.newTab(1, gid));
    const nts = (await h.entries()).filter((e) => e.url.startsWith('chrome://newtab'));
    expect(nts).toHaveLength(2);
    const kinds = await Promise.all(nts.map(async (e) => (await h.db.groups.get(e.groupId))!.kind));
    expect(kinds.sort()).toEqual(['normal', 'temp']);
    expect(nts.every((e) => e.tabId !== NO_TAB)).toBe(true);
  });
});

describe('tabspace 自己的界面标签', () => {
  it('固定的界面标签页不会成为条目', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'chrome-extension://tabspace/sidepanel.html?mode=tab', { pinned: true });
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    await h.fake.userOpen(1, 'chrome-extension://tabspace/sidepanel.html?mode=tab');
    await h.settle();
    const urls = (await h.entries()).map((e) => e.url);
    expect(urls).toEqual(['https://a.com']);
  });
});

describe('临时区一键整理', () => {
  it('全部移到默认分组 / 移入新分组；一键收起展开', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    await h.fake.userOpen(1, 'https://t1.com');
    await h.fake.userOpen(1, 'https://t2.com');
    await h.settle();
    const t1 = (await h.entryByUrl('https://t1.com'))!;
    const sid = t1.spaceId;
    const temp = await h.groupOf(sid, 'temp');
    const def = await h.groupOf(sid, 'default');
    const gid = await h.cmd(() => h.engine.moveAllEntries(temp.id, { newGroupName: '整理' }));
    const moved = (await h.entries()).filter((e) => e.url.startsWith('https://t'));
    expect(moved.every((e) => e.groupId === gid)).toBe(true);
    expect((await h.db.groups.get(gid!))!.name).toBe('整理');
    expect(moved.map((e) => e.url).sort((a, b) => (a < b ? -1 : 1))).toEqual(['https://t1.com', 'https://t2.com']);
    await h.cmd(() => h.engine.moveAllEntries(gid!, { groupId: def.id }));
    expect((await h.entries()).filter((e) => e.groupId === def.id)).toHaveLength(3);
    await h.cmd(() => h.engine.setGroupsCollapsed(sid, true));
    expect((await h.db.groups.where('spaceId').equals(sid).toArray()).every((g) => g.collapsed)).toBe(true);
  });
});

describe('跨 Space 移动分组', () => {
  async function setup() {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://g1.com');
    fake.seedTab(1, 'https://g2.com');
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const work = (await h.db.spaces.toArray())[0].id;
    const target = await h.cmd(() => h.engine.createSpace('归档', '📦'));
    const group = await h.cmd(() => h.engine.createGroup(work, '项目'));
    const existing = await h.cmd(() => h.engine.createGroup(target, '已有'));
    // 让目标 Space 排在源 Space 前面，这样分组移过去后真实标签顺序会变
    await h.cmd(() => h.engine.reorderSpace(target, work));
    const g1 = (await h.entryByUrl('https://g1.com'))!;
    const g2 = (await h.entryByUrl('https://g2.com'))!;
    await h.cmd(() => h.engine.moveEntries([g1.id, g2.id], group, null));
    await h.cmd(() => h.engine.closeEntries([g2.id]));
    return { h, work, target, group, existing, g1, g2 };
  }

  it('普通分组移到目标 Space 末尾：条目一起移动，order / 绑定不变，窗口视图不动，真实标签顺序重排', async () => {
    const { h, work, target, group, existing, g1, g2 } = await setup();
    const g1Before = (await h.db.entries.get(g1.id))!;
    const g2Before = (await h.db.entries.get(g2.id))!;
    const groupBefore = (await h.db.groups.get(group))!;
    await h.cmd(() => h.engine.moveGroup(group, target));
    const moved = (await h.db.groups.get(group))!;
    expect(moved.spaceId).toBe(target);
    expect(moved.kind).toBe('normal');
    expect(moved.name).toBe('项目');
    expect(moved.icon).toEqual(groupBefore.icon);
    expect(moved.color).toBe(groupBefore.color);
    const targetNormals = (await h.db.groups.where('spaceId').equals(target).toArray())
      .filter((g) => g.kind === 'normal')
      .sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(targetNormals.map((g) => g.id)).toEqual([existing, group]);
    expect(moved.order > (await h.db.groups.get(existing))!.order).toBe(true);

    const g1After = (await h.db.entries.get(g1.id))!;
    const g2After = (await h.db.entries.get(g2.id))!;
    expect(g1After.spaceId).toBe(target);
    expect(g1After.groupId).toBe(group);
    expect(g1After.order).toBe(g1Before.order);
    expect(g1After.tabId).toBe(g1Before.tabId);
    expect(g1After.windowId).toBe(g1Before.windowId);
    expect(g1After.windowId).toBe(1);
    expect(g2After.spaceId).toBe(target);
    expect(g2After.order).toBe(g2Before.order);
    expect(g2After.tabId).toBe(NO_TAB);
    // 窗口仍显示原来的 Space，不跟着切走
    expect((await h.db.windows.get(1))!.spaceId).toBe(work);
    // 已打开条目的窗口重新同步了真实标签顺序：目标 Space 排在前，g1 挪到 a 前面
    expect(h.fake.urls(1)).toEqual(['https://g1.com', 'https://a.com']);
    const logs = await h.db.logs.toArray();
    expect(logs.some((l) => l.cat === 'space' && l.level === 'info' && l.msg.includes('移到 Space'))).toBe(true);
  });

  it('临时区 / 默认分组、同 Space、目标或分组不存在都不动', async () => {
    const { h, work, target, group } = await setup();
    const temp = await h.groupOf(work, 'temp');
    const def = await h.groupOf(work, 'default');
    const orderBefore = (await h.db.groups.get(group))!.order;
    await h.cmd(() => h.engine.moveGroup(temp.id, target));
    await h.cmd(() => h.engine.moveGroup(def.id, target));
    await h.cmd(() => h.engine.moveGroup(group, work));
    await h.cmd(() => h.engine.moveGroup(group, 'missing-space'));
    await h.cmd(() => h.engine.moveGroup('missing-group', target));
    expect((await h.db.groups.get(temp.id))!.spaceId).toBe(work);
    expect((await h.db.groups.get(def.id))!.spaceId).toBe(work);
    expect((await h.db.groups.get(group))!.spaceId).toBe(work);
    expect((await h.db.groups.get(group))!.order).toBe(orderBefore);
    expect((await h.entryByUrl('https://g1.com'))!.spaceId).toBe(work);
  });
});

describe('编辑条目与刷新', () => {
  async function setup() {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const a = (await h.entryByUrl('https://a.com'))!;
    const b = (await h.entryByUrl('https://b.com'))!;
    return { h, a, b };
  }

  it('改已关闭条目的标题和网址：trim、补 https://、初始页跟随、fresh 清掉', async () => {
    const { h, b } = await setup();
    await h.cmd(() => h.engine.closeEntries([b.id]));
    await h.db.entries.update(b.id, { fresh: true, initialUrl: 'https://old.example/' });
    await h.cmd(() => h.engine.updateEntry(b.id, { title: '新标题', url: '  example.com/path  ' }));
    let e = (await h.db.entries.get(b.id))!;
    expect(e.title).toBe('新标题');
    expect(e.url).toBe('https://example.com/path');
    expect(e.initialUrl).toBe('https://example.com/path');
    expect(e.fresh).toBe(false);
    // 已有协议头的不再补
    await h.cmd(() => h.engine.updateEntry(b.id, { url: 'http://plain.example/x' }));
    e = (await h.db.entries.get(b.id))!;
    expect(e.url).toBe('http://plain.example/x');
    expect(e.initialUrl).toBe('http://plain.example/x');
    // 只改标题不动网址 / 初始页
    await h.cmd(() => h.engine.updateEntry(b.id, { title: '只改标题' }));
    e = (await h.db.entries.get(b.id))!;
    expect(e.title).toBe('只改标题');
    expect(e.url).toBe('http://plain.example/x');
    expect(e.initialUrl).toBe('http://plain.example/x');
  });

  it('改已打开条目的网址：标签跟着导航；只改标题不动网址', async () => {
    const { h, a } = await setup();
    await h.db.entries.update(a.id, { fresh: true });
    await h.cmd(() => h.engine.updateEntry(a.id, { title: '只改标题' }));
    let e = (await h.db.entries.get(a.id))!;
    expect(e.title).toBe('只改标题');
    expect(e.url).toBe('https://a.com');
    expect(e.initialUrl).toBe('https://a.com');

    await h.cmd(() => h.engine.updateEntry(a.id, { title: '改后标题', url: 'example.org/new' }));
    e = (await h.db.entries.get(a.id))!;
    expect(e.url).toBe('https://example.org/new');
    expect(e.initialUrl).toBe('https://example.org/new');
    expect(e.fresh).toBe(false);
    expect(e.tabId).toBe(a.tabId);
    expect(h.fake.tabList.find((t) => t.id === a.tabId)!.url).toBe('https://example.org/new');
  });

  it('reloadEntry：已打开才刷新；未打开返回 false 且不抛错', async () => {
    const { h, a, b } = await setup();
    await h.cmd(() => h.engine.closeEntries([b.id]));
    expect(await h.cmd(() => h.engine.reloadEntry(a.id))).toBe(true);
    expect(h.fake.reloads).toEqual([a.tabId]);
    expect(await h.cmd(() => h.engine.reloadEntry(b.id))).toBe(false);
    expect(await h.cmd(() => h.engine.reloadEntry('no-such-entry'))).toBe(false);
    expect(h.fake.reloads).toEqual([a.tabId]);
    // Chrome 报错时也不抛错
    const reload = h.fake.tabs.reload;
    h.fake.tabs.reload = async () => {
      throw new Error('boom');
    };
    expect(await h.cmd(() => h.engine.reloadEntry(a.id))).toBe(false);
    h.fake.tabs.reload = reload;
  });
});

describe('在条目下方新开标签页', () => {
  it('新条目紧跟在 entry 后面写进同一分组，绑定新标签；不产生临时幽灵条目', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    fake.seedTab(1, 'https://c.com');
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const b = (await h.entryByUrl('https://b.com'))!;
    await h.cmd(() => h.engine.newTabAfterEntry(b.id, 1));
    const all = await h.entries();
    const created = all.filter((e) => e.url.startsWith('chrome://newtab'));
    expect(created).toHaveLength(1);
    const n = created[0];
    expect(n.title).toBe('新标签页');
    expect(n.fresh).toBe(true);
    expect(n.groupId).toBe(b.groupId);
    expect(n.spaceId).toBe(b.spaceId);
    expect(n.windowId).toBe(1);
    expect(n.tabId).not.toBe(NO_TAB);
    const c = (await h.entryByUrl('https://c.com'))!;
    expect(n.order > b.order).toBe(true);
    expect(n.order < c.order).toBe(true);
    const inGroup = all.filter((e) => e.groupId === b.groupId).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(inGroup.map((e) => e.url)).toEqual(['https://a.com', 'https://b.com', 'chrome://newtab/', 'https://c.com']);
    // 真实标签顺序同步，新标签紧跟在 b 后面，且是激活的
    expect(h.fake.urls(1)).toEqual(['https://a.com', 'https://b.com', 'chrome://newtab/', 'https://c.com']);
    expect(h.fake.tabList.find((t) => t.id === n.tabId)!.active).toBe(true);
    // 临时区没有多出幽灵条目
    const temp = await h.groupOf(b.spaceId, 'temp');
    expect(await h.db.entries.where('groupId').equals(temp.id).count()).toBe(0);
  });

  it('临时区条目也在它后面新开，仍留在临时区', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    await h.fake.userOpen(1, 'https://t1.com');
    await h.fake.userOpen(1, 'https://t2.com');
    await h.settle();
    const t1 = (await h.entryByUrl('https://t1.com'))!;
    const t2 = (await h.entryByUrl('https://t2.com'))!;
    const temp = await h.groupOf(t1.spaceId, 'temp');
    await h.cmd(() => h.engine.newTabAfterEntry(t1.id, 1));
    const created = (await h.entries()).filter((e) => e.url.startsWith('chrome://newtab'));
    expect(created).toHaveLength(1);
    const n = created[0];
    expect(n.groupId).toBe(temp.id);
    expect(n.spaceId).toBe(t1.spaceId);
    expect(n.order > t1.order).toBe(true);
    expect(n.order < t2.order).toBe(true);
    expect(n.fresh).toBe(true);
    const tempEntries = (await h.db.entries.where('groupId').equals(temp.id).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(tempEntries.map((e) => e.url)).toEqual(['https://t1.com', 'chrome://newtab/', 'https://t2.com']);
    expect(h.fake.tabList.find((t) => t.id === n.tabId)!.active).toBe(true);
  });

  it('当前窗口显示的是别的 Space 时切回条目所在的 Space', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const a = (await h.entryByUrl('https://a.com'))!;
    const others = await h.cmd(() => h.engine.createSpace('个人', '🏡'));
    await h.cmd(() => h.engine.switchSpace(1, others, { activate: false }));
    expect((await h.db.windows.get(1))!.spaceId).toBe(others);
    await h.cmd(() => h.engine.newTabAfterEntry(a.id, 1));
    const n = (await h.entries()).find((e) => e.url.startsWith('chrome://newtab'))!;
    expect(n.groupId).toBe(a.groupId);
    expect(n.spaceId).toBe(a.spaceId);
    expect((await h.db.windows.get(1))!.spaceId).toBe(a.spaceId);
    expect(h.fake.tabList.find((t) => t.id === n.tabId)!.active).toBe(true);
  });
});

describe('Space 转为分组', () => {
  it('merge：源 Space 全部条目并入新分组（保持显示顺序），绑定与字段保留，源 Space 删除，视图切到目标', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://default.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const work = (await h.db.spaces.toArray())[0];
    await h.cmd(() =>
      h.engine.updateSpace(work.id, { name: '工作', emoji: '💼', icon: { kind: 'lucide', value: 'Briefcase' }, color: '#123456' }),
    );
    const docGroup = await h.cmd(() => h.engine.createGroup(work.id, '文档'));
    const emptyGroup = await h.cmd(() => h.engine.createGroup(work.id, '空组'));
    await h.fake.userOpen(1, 'https://doc1.com');
    await h.fake.userOpen(1, 'https://doc2.com');
    await h.settle();
    const doc1 = (await h.entryByUrl('https://doc1.com'))!;
    const doc2 = (await h.entryByUrl('https://doc2.com'))!;
    await h.cmd(() => h.engine.moveEntries([doc1.id, doc2.id], docGroup, null));
    await h.cmd(() => h.engine.closeEntries([doc2.id]));
    await h.fake.userOpen(1, 'https://temp.com');
    await h.settle();
    // 目标 Space + 已有分组 + 已有条目
    await h.cmd(() =>
      h.engine.importLinks({
        spaces: [{ name: '归档', groups: [{ name: '已有', links: [{ url: 'https://old.com', title: '旧条目' }] }] }],
      }),
    );
    const target = (await h.db.spaces.toArray()).find((s) => s.name === '归档')!;
    const existing = (await h.db.groups.where('spaceId').equals(target.id).toArray()).find((g) => g.name === '已有')!;

    const before = new Map((await h.entries()).map((e) => [e.id, e]));
    const t1 = (await h.entryByUrl('https://temp.com'))!;
    const d1 = (await h.entryByUrl('https://default.com'))!;
    const r = await h.cmd(() => h.engine.convertSpaceToGroup(work.id, { target: { spaceId: target.id }, innerGroups: 'merge' }));

    expect(r.targetSpaceId).toBe(target.id);
    expect(r.targetSpaceName).toBe('归档');
    expect(r.movedEntries).toBe(4);
    expect(r.createdGroups).toBe(1); // 新分组「工作」；目标已有「已有」不新建

    const main = (await h.db.groups.get(r.groupId))!;
    expect(main.kind).toBe('normal');
    expect(main.spaceId).toBe(target.id);
    expect(main.name).toBe('工作');
    expect(main.icon).toEqual({ kind: 'lucide', value: 'Briefcase' });
    expect(main.color).toBe('#123456');
    const targetNormals = (await h.db.groups.where('spaceId').equals(target.id).toArray())
      .filter((g) => g.kind === 'normal')
      .sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(targetNormals.map((g) => g.name)).toEqual(['已有', '工作']);
    expect(targetNormals[0].id).toBe(existing.id);

    // 条目：全部进新分组，保持源 Space 的显示顺序（临时区 → 默认分组 → 文档组）
    for (const id of [t1.id, d1.id, doc1.id, doc2.id]) {
      const e = (await h.db.entries.get(id))!;
      expect(e.spaceId).toBe(target.id);
      expect(e.groupId).toBe(r.groupId);
      expect(e.tabId).toBe(before.get(id)!.tabId);
      expect(e.windowId).toBe(before.get(id)!.windowId);
    }
    const inMain = (await h.db.entries.where('groupId').equals(r.groupId).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(inMain.map((e) => e.url)).toEqual(['https://temp.com', 'https://default.com', 'https://doc1.com', 'https://doc2.com']);
    expect((await h.db.entries.get(doc1.id))!.tabId).not.toBe(NO_TAB);
    expect((await h.db.entries.get(doc2.id))!.tabId).toBe(NO_TAB);
    expect((await h.db.entries.get(doc1.id))!.initialUrl).toBe('https://doc1.com');

    // 源 Space / 分组删除
    expect(await h.db.spaces.get(work.id)).toBeUndefined();
    expect(await h.db.groups.where('spaceId').equals(work.id).count()).toBe(0);
    expect((await h.db.spaces.toArray()).map((s) => s.name)).toEqual(['归档']);
    expect(await h.db.groups.get(docGroup)).toBeUndefined();
    expect(await h.db.groups.get(emptyGroup)).toBeUndefined();

    // 显示源 Space 的窗口切到目标 Space，lastSpaceId 跟着改
    expect((await h.db.windows.get(1))!.spaceId).toBe(target.id);
    expect((await h.db.meta.get('lastSpaceId'))!.value).toBe(target.id);
    // 真实标签顺序按新分组同步
    expect(h.fake.urls(1)).toEqual(['https://temp.com', 'https://default.com', 'https://doc1.com']);
    const logs = await h.db.logs.toArray();
    expect(
      logs.some((l) => l.cat === 'space' && l.level === 'info' && l.msg.includes('Space「工作」转为 Space「归档」里的分组「工作」')),
    ).toBe(true);
  });

  it('split：临时区 / 默认分组进新分组，普通分组各建「Space名-分组名」并保留图标颜色（空分组也保留）', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://default.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const work = (await h.db.spaces.toArray())[0];
    await h.cmd(() => h.engine.updateSpace(work.id, { name: '工作', emoji: '💼', color: '#111111' }));
    const docGroup = await h.cmd(() => h.engine.createGroup(work.id, '文档'));
    await h.cmd(() => h.engine.updateGroup(docGroup, { icon: { kind: 'lucide', value: 'FileText' }, color: '#abcdef', keepAlive: true }));
    await h.cmd(() => h.engine.createGroup(work.id, '空组'));
    const toolGroup = await h.cmd(() => h.engine.createGroup(work.id, '工具'));
    await h.fake.userOpen(1, 'https://doc1.com');
    await h.fake.userOpen(1, 'https://doc2.com');
    await h.fake.userOpen(1, 'https://tool.com');
    await h.settle();
    const doc1 = (await h.entryByUrl('https://doc1.com'))!;
    const doc2 = (await h.entryByUrl('https://doc2.com'))!;
    const tool = (await h.entryByUrl('https://tool.com'))!;
    await h.cmd(() => h.engine.moveEntries([doc1.id, doc2.id], docGroup, null));
    await h.cmd(() => h.engine.moveEntries([tool.id], toolGroup, null));
    await h.cmd(() => h.engine.closeEntries([doc2.id]));
    await h.fake.userOpen(1, 'https://temp.com');
    await h.settle();
    const target = await h.cmd(() => h.engine.createSpace('归档', '📦'));
    const r = await h.cmd(() => h.engine.convertSpaceToGroup(work.id, { target: { spaceId: target }, innerGroups: 'split' }));

    expect(r.targetSpaceId).toBe(target);
    expect(r.targetSpaceName).toBe('归档');
    expect(r.movedEntries).toBe(5); // temp + default + doc1 + doc2 + tool
    expect(r.createdGroups).toBe(4); // 工作 + 工作-文档 + 工作-空组 + 工作-工具
    const targetNormals = (await h.db.groups.where('spaceId').equals(target).toArray())
      .filter((g) => g.kind === 'normal')
      .sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(targetNormals.map((g) => g.name)).toEqual(['工作', '工作-文档', '工作-空组', '工作-工具']);
    const main = targetNormals.find((g) => g.name === '工作')!;
    expect(main.id).toBe(r.groupId);
    expect(main.color).toBe('#111111');
    expect(main.icon).toEqual({ kind: 'emoji', value: '💼' });
    const docTarget = targetNormals.find((g) => g.name === '工作-文档')!;
    expect(docTarget.icon).toEqual({ kind: 'lucide', value: 'FileText' });
    expect(docTarget.color).toBe('#abcdef');
    expect(docTarget.keepAlive).toBe(true);
    const emptyTarget = targetNormals.find((g) => g.name === '工作-空组')!;
    expect(emptyTarget.kind).toBe('normal');
    expect(await h.db.entries.where('groupId').equals(emptyTarget.id).count()).toBe(0);
    // 临时区 / 默认分组进主分组；普通分组条目仍在各自分组
    const inMain = (await h.db.entries.where('groupId').equals(main.id).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(inMain.map((e) => e.url)).toEqual(['https://temp.com', 'https://default.com']);
    const inDoc = (await h.db.entries.where('groupId').equals(docTarget.id).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(inDoc.map((e) => e.url)).toEqual(['https://doc1.com', 'https://doc2.com']);
    expect(inDoc.every((e) => e.spaceId === target)).toBe(true);
    expect(inDoc[0].tabId).not.toBe(NO_TAB);
    expect(inDoc[1].tabId).toBe(NO_TAB);
    expect(await h.db.groups.where('spaceId').equals(work.id).count()).toBe(0);
    expect(await h.db.spaces.get(work.id)).toBeUndefined();
    expect((await h.db.windows.get(1))!.spaceId).toBe(target);
  });

  it('目标可以新建 Space；groupName 覆盖分组名；主分组沿用源 Space 图标 / 颜色', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const src = (await h.db.spaces.toArray())[0];
    await h.cmd(() =>
      h.engine.updateSpace(src.id, { name: '项目', emoji: '🧪', icon: { kind: 'lucide', value: 'FlaskConical' }, color: '#654321' }),
    );
    await h.fake.userOpen(1, 'https://b.com');
    await h.settle();
    const r = await h.cmd(() =>
      h.engine.convertSpaceToGroup(src.id, { target: { newSpaceName: '归档' }, groupName: '旧项目', innerGroups: 'merge' }),
    );
    expect(r.targetSpaceName).toBe('归档');
    expect(r.movedEntries).toBe(2);
    expect(r.createdGroups).toBe(1);
    const target = (await h.db.spaces.get(r.targetSpaceId))!;
    expect(target.name).toBe('归档');
    expect(target.icon).toBeTruthy();
    expect(target.color).toBeTruthy();
    expect(await h.db.spaces.get(src.id)).toBeUndefined();
    const main = (await h.db.groups.get(r.groupId))!;
    expect(main.name).toBe('旧项目');
    expect(main.icon).toEqual({ kind: 'lucide', value: 'FlaskConical' });
    expect(main.color).toBe('#654321');
    const entries = (await h.db.entries.where('spaceId').equals(target.id).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(entries.map((e) => e.url)).toEqual(['https://b.com', 'https://a.com']);
    expect((await h.db.windows.get(1))!.spaceId).toBe(target.id);
  });

  it('目标 Space 已有同名普通分组时复用，条目追加在后面，不重复建组', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const src = (await h.db.spaces.toArray())[0];
    await h.cmd(() => h.engine.updateSpace(src.id, { name: '工作' }));
    const srcDoc = await h.cmd(() => h.engine.createGroup(src.id, '文档'));
    await h.fake.userOpen(1, 'https://b.com');
    await h.settle();
    const b = (await h.entryByUrl('https://b.com'))!;
    await h.cmd(() => h.engine.moveEntries([b.id], srcDoc, null));
    await h.cmd(() =>
      h.engine.importLinks({
        spaces: [
          {
            name: '归档',
            groups: [
              { name: '工作', links: [{ url: 'https://old-main.com', title: '旧主' }] },
              { name: '工作-文档', links: [{ url: 'https://old-doc.com', title: '旧文档' }] },
            ],
          },
        ],
      }),
    );
    const target = (await h.db.spaces.toArray()).find((s) => s.name === '归档')!;
    const targetGroups = (await h.db.groups.where('spaceId').equals(target.id).toArray()).filter((g) => g.kind === 'normal');
    const existMain = targetGroups.find((g) => g.name === '工作')!;
    const existDoc = targetGroups.find((g) => g.name === '工作-文档')!;
    const mainStyle = { icon: existMain.icon, color: existMain.color };
    const r = await h.cmd(() => h.engine.convertSpaceToGroup(src.id, { target: { spaceId: target.id }, innerGroups: 'split' }));

    expect(r.groupId).toBe(existMain.id);
    expect(r.movedEntries).toBe(2);
    expect(r.createdGroups).toBe(0);
    expect(await h.db.groups.where('spaceId').equals(target.id).filter((g) => g.kind === 'normal').count()).toBe(2);
    const ordered = async (gid: string) =>
      (await h.db.entries.where('groupId').equals(gid).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1)).map((e) => e.url);
    expect(await ordered(existMain.id)).toEqual(['https://old-main.com', 'https://a.com']);
    expect(await ordered(existDoc.id)).toEqual(['https://old-doc.com', 'https://b.com']);
    // 复用的分组保持原来的名字和样式
    const mainAfter = (await h.db.groups.get(existMain.id))!;
    expect(mainAfter.name).toBe('工作');
    expect(mainAfter.icon).toEqual(mainStyle.icon);
    expect(mainAfter.color).toBe(mainStyle.color);
    expect((await h.db.entries.get(b.id))!.groupId).toBe(existDoc.id);
    expect((await h.db.entries.get(b.id))!.spaceId).toBe(target.id);
    expect((await h.db.entries.get(b.id))!.tabId).not.toBe(NO_TAB);
  });

  it('merge 按当前排序设置保持源 Space 的显示顺序（sortGroups + sortEntries）', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://d.com', { active: true });
    const h = await installed({ chrome: fake, settings: { groupSort: 'name', entrySort: 'name' } });
    await h.cmd(() => h.engine.boot('install'));
    const src = (await h.db.spaces.toArray())[0];
    const gYi = await h.cmd(() => h.engine.createGroup(src.id, '乙'));
    const gJia = await h.cmd(() => h.engine.createGroup(src.id, '甲'));
    await h.fake.userOpen(1, 'https://t.com');
    await h.settle();
    await h.fake.userOpen(1, 'https://y.com');
    await h.settle();
    const y = (await h.entryByUrl('https://y.com'))!;
    await h.cmd(() => h.engine.moveEntries([y.id], gYi, null));
    await h.fake.userOpen(1, 'https://z.com');
    await h.fake.userOpen(1, 'https://a.com');
    await h.settle();
    const z = (await h.entryByUrl('https://z.com'))!;
    const a = (await h.entryByUrl('https://a.com'))!;
    // 自定义顺序：z 在前、a 在后；按名称排序后应是 a 在前
    await h.cmd(() => h.engine.moveEntries([z.id, a.id], gJia, null));
    await h.cmd(() => h.engine.updateEntry(z.id, { title: 'B 页' }));
    await h.cmd(() => h.engine.updateEntry(a.id, { title: 'A 页' }));
    await h.cmd(() => h.engine.updateEntry(y.id, { title: 'Y 页' }));
    const target = await h.cmd(() => h.engine.createSpace('归档', '📦'));
    const r = await h.cmd(() => h.engine.convertSpaceToGroup(src.id, { target: { spaceId: target }, innerGroups: 'merge' }));
    const inMain = (await h.db.entries.where('groupId').equals(r.groupId).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    // 临时区 → 默认分组 → 普通分组按名称（甲、乙）；甲组内按标题（A 页、B 页）
    expect(inMain.map((e) => e.url)).toEqual(['https://t.com', 'https://d.com', 'https://a.com', 'https://z.com', 'https://y.com']);
  });

  it('目标不能是源自身 / 目标不存在 / 新 Space 名称为空时拒绝，不改动数据', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const src = (await h.db.spaces.toArray())[0];
    await expect(
      h.cmd(() => h.engine.convertSpaceToGroup(src.id, { target: { spaceId: src.id }, innerGroups: 'merge' })),
    ).rejects.toThrow('目标 Space 不能是源 Space 本身');
    await expect(
      h.cmd(() => h.engine.convertSpaceToGroup(src.id, { target: { spaceId: 'missing' }, innerGroups: 'merge' })),
    ).rejects.toThrow('目标 Space 不存在');
    await expect(
      h.cmd(() => h.engine.convertSpaceToGroup(src.id, { target: { newSpaceName: '   ' }, innerGroups: 'merge' })),
    ).rejects.toThrow('新 Space 名称不能为空');
    await expect(
      h.cmd(() => h.engine.convertSpaceToGroup('missing', { target: { newSpaceName: '归档' }, innerGroups: 'merge' })),
    ).rejects.toThrow('源 Space 不存在');
    expect(await h.db.spaces.count()).toBe(1);
    expect((await h.entries()).map((e) => e.url)).toEqual(['https://a.com']);
  });
});

describe('重启恢复（startupRestore）', () => {
  async function installThree(settings: Partial<Settings> = {}) {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    fake.seedTab(1, 'https://c.com');
    const h = await installed({ chrome: fake, settings });
    await h.cmd(() => h.engine.boot('install'));
    const a = (await h.entryByUrl('https://a.com'))!;
    const b = (await h.entryByUrl('https://b.com'))!;
    const c = (await h.entryByUrl('https://c.com'))!;
    await h.db.entries.update(a.id, { lastActiveAt: 300 });
    await h.db.entries.update(b.id, { lastActiveAt: 900 });
    await h.db.entries.update(c.id, { lastActiveAt: 100 });
    return { h, a, b, c, spaceId: a.spaceId };
  }

  it('restore：立即补开 Chrome 没恢复的条目（休眠、激活最新、顺序、视图），Chrome 已恢复的不重复', async () => {
    const { h, a, b, c, spaceId } = await installThree({ startupRestore: 'restore' });
    const { h2, fake2 } = await restart(h, (f) => f.seedTab(9, 'https://a.com', { active: true }), {
      startupRestore: 'restore',
    });
    await h2.cmd(() => h2.engine.boot('startup'));
    const after = await h2.entries();
    expect(after).toHaveLength(3);
    const got = Object.fromEntries(after.map((e) => [e.url, e]));
    // Chrome 自己恢复的 a 不重复打开
    expect(got['https://a.com'].id).toBe(a.id);
    expect(fake2.tabList).toHaveLength(3);
    expect(fake2.urls(9).sort()).toEqual(['https://a.com', 'https://b.com', 'https://c.com']);
    // 未对应的 b、c 补开在映射到的窗口 9，绑定新标签
    expect(got['https://b.com'].id).toBe(b.id);
    expect(got['https://c.com'].id).toBe(c.id);
    expect(got['https://b.com'].windowId).toBe(9);
    expect(got['https://c.com'].windowId).toBe(9);
    expect(got['https://b.com'].tabId).not.toBe(NO_TAB);
    expect(got['https://c.com'].tabId).not.toBe(NO_TAB);
    expect(got['https://b.com'].restoreHint).toBeNull();
    expect(got['https://c.com'].restoreHint).toBeNull();
    expect(got['https://c.com'].fresh).toBe(false);
    // 每窗口选 lastActiveAt 最新的 b 作为激活项；c 加载完成后休眠
    const tabById = new Map(fake2.tabList.map((t) => [t.id!, t]));
    expect(tabById.get(got['https://b.com'].tabId)!.active).toBe(true);
    expect(tabById.get(got['https://c.com'].tabId)!.discarded).toBe(true);
    // 保留条目顺序，真实标签顺序同步
    expect(fake2.urls(9)).toEqual(['https://a.com', 'https://b.com', 'https://c.com']);
    // 视图恢复为重启前窗口显示的 Space
    expect((await h2.db.windows.get(9))!.spaceId).toBe(spaceId);
    // 不产生首次询问 / 待恢复快照
    expect(await h2.db.asks.count()).toBe(0);
    expect(await pendingSnapshot(h2)).toBeNull();
    const logs = await h2.db.logs.toArray();
    expect(logs.some((l) => l.cat === 'restore' && l.level === 'info' && l.msg.includes('补开 2 个'))).toBe(true);
  });

  it('none：不额外恢复；旧条目的 restoreHint 保留，晚到的 Chrome 恢复标签仍能对应回原条目', async () => {
    const { h, b } = await installThree({ startupRestore: 'none' });
    const { h2, fake2 } = await restart(h, (f) => f.seedTab(9, 'https://a.com', { active: true }), {
      startupRestore: 'none',
    });
    await h2.cmd(() => h2.engine.boot('startup'));
    expect(fake2.tabList).toHaveLength(1);
    const bAfter = (await h2.db.entries.get(b.id))!;
    expect(bAfter.tabId).toBe(NO_TAB);
    expect(bAfter.restoreHint).not.toBeNull();
    expect(bAfter.restoreHint!.windowId).toBe(1);
    expect(await h2.db.asks.count()).toBe(0);
    expect(await pendingSnapshot(h2)).toBeNull();
    // 晚到的 Chrome 恢复标签（Ctrl+Shift+T / 慢恢复）仍对应回原条目，不生成新条目
    await h2.fake.userOpen(9, 'https://b.com');
    await h2.settle();
    const all = (await h2.entries()).filter((e) => e.url === 'https://b.com');
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(b.id);
    expect(all[0].tabId).not.toBe(NO_TAB);
    expect(all[0].restoreHint).toBeNull();
    expect(fake2.tabList).toHaveLength(2);
  });

  it('未设置：生成 startupRestore 询问与待恢复快照；resolve(restore) 后恢复并列进日志', async () => {
    const { h, a, b, c, spaceId } = await installThree();
    const { h2, fake2 } = await restart(h, (f) => f.seedTab(9, 'https://a.com', { active: true }));
    await h2.cmd(() => h2.engine.boot('startup'));
    // 本次不恢复
    expect(fake2.tabList).toHaveLength(1);
    expect((await h2.db.entries.get(b.id))!.tabId).toBe(NO_TAB);
    const asks = await h2.db.asks.where('type').equals('startupRestore').toArray();
    expect(asks).toHaveLength(1);
    const snap = (await pendingSnapshot(h2))!;
    expect(snap.entries.map((x) => x.entryId).sort()).toEqual([b.id, c.id].sort());
    expect(snap.entries.every((x) => x.windowId === 1)).toBe(true);
    expect(snap.windowMap).toEqual({ '1': 9 });
    expect(snap.windowSpaces).toEqual({ '1': spaceId });
    // 回答「恢复」
    const r = await h2.cmd(() => h2.engine.resolveStartupRestore('restore', 9));
    expect(r).toEqual({ restored: 2 });
    expect(await h2.db.asks.count()).toBe(0);
    expect(await pendingSnapshot(h2)).toBeNull();
    const got = Object.fromEntries((await h2.entries()).map((e) => [e.url, e]));
    expect(got['https://a.com'].id).toBe(a.id);
    expect(got['https://b.com'].tabId).not.toBe(NO_TAB);
    expect(got['https://c.com'].tabId).not.toBe(NO_TAB);
    expect(got['https://b.com'].windowId).toBe(9);
    expect(fake2.urls(9)).toEqual(['https://a.com', 'https://b.com', 'https://c.com']);
    const tabById = new Map(fake2.tabList.map((t) => [t.id!, t]));
    expect(tabById.get(got['https://b.com'].tabId)!.active).toBe(true);
    expect(tabById.get(got['https://c.com'].tabId)!.discarded).toBe(true);
    expect((await h2.db.windows.get(9))!.spaceId).toBe(spaceId);
    const logs = await h2.db.logs.toArray();
    expect(logs.some((l) => l.cat === 'restore' && l.level === 'info' && l.msg.includes('恢复上次打开的标签：2 个'))).toBe(true);
  });

  it('未设置且 Chrome 已恢复全部标签：仍然询问配置；resolve(restore) 不重复打开标签', async () => {
    const { h } = await installThree();
    const { h2, fake2 } = await restart(h, (f) => {
      f.seedTab(9, 'https://a.com', { active: true });
      f.seedTab(9, 'https://b.com');
      f.seedTab(9, 'https://c.com');
    });
    await h2.cmd(() => h2.engine.boot('startup'));
    expect(fake2.tabList).toHaveLength(3);
    // 上次还开着的条目都被 Chrome 恢复了，仍然要给用户一次配置以后行为的机会
    expect(await h2.db.asks.where('type').equals('startupRestore').count()).toBe(1);
    const snap = (await pendingSnapshot(h2))!;
    expect(snap.entries).toEqual([]);
    expect(snap.windowMap).toEqual({ '1': 9 });
    const r = await h2.cmd(() => h2.engine.resolveStartupRestore('restore', 9));
    expect(r).toEqual({ restored: 0 });
    expect(await h2.db.asks.count()).toBe(0);
    expect(await pendingSnapshot(h2)).toBeNull();
    expect(fake2.tabList).toHaveLength(3);
    const logs = await h2.db.logs.toArray();
    expect(logs.some((l) => l.cat === 'restore' && l.msg.includes('已由 Chrome 恢复'))).toBe(true);
  });

  it('resolve(none)：清理询问与快照，不恢复；dismiss：清理询问与快照', async () => {
    {
      const { h, b } = await installThree();
      const { h2, fake2 } = await restart(h, (f) => f.seedTab(9, 'https://a.com', { active: true }));
      await h2.cmd(() => h2.engine.boot('startup'));
      expect(await h2.db.asks.where('type').equals('startupRestore').count()).toBe(1);
      const r = await h2.cmd(() => h2.engine.resolveStartupRestore('none', 9));
      expect(r).toEqual({ restored: 0 });
      expect(await h2.db.asks.count()).toBe(0);
      expect(await pendingSnapshot(h2)).toBeNull();
      expect((await h2.db.entries.get(b.id))!.tabId).toBe(NO_TAB);
      expect(fake2.tabList).toHaveLength(1);
      const logs = await h2.db.logs.toArray();
      expect(logs.some((l) => l.cat === 'restore' && l.level === 'info' && l.msg.includes('不恢复'))).toBe(true);
    }
    {
      const { h } = await installThree();
      const { h2, fake2 } = await restart(h, (f) => f.seedTab(9, 'https://a.com', { active: true }));
      await h2.cmd(() => h2.engine.boot('startup'));
      expect(await h2.db.asks.where('type').equals('startupRestore').count()).toBe(1);
      await h2.cmd(() => h2.engine.dismissStartupRestore());
      expect(await h2.db.asks.count()).toBe(0);
      expect(await pendingSnapshot(h2)).toBeNull();
      expect(fake2.tabList).toHaveLength(1);
    }
  });

  it('视图恢复：旧窗口显示的 Space 与恢复条目所属 Space 不同时，仍恢复为重启前的 Space（Chrome 已恢复部分 / 全部标签）', async () => {
    const make = async () => {
      const fake = new FakeChrome();
      fake.seedTab(1, 'https://w1.com', { active: true });
      fake.seedTab(1, 'https://w2.com');
      const h = await installed({ chrome: fake, settings: { startupRestore: 'restore', spaceSwitchMode: 'keep' } });
      await h.cmd(() => h.engine.boot('install'));
      const work = (await h.db.spaces.toArray())[0];
      const personal = await h.cmd(() => h.engine.createSpace('个人', '🏡'));
      await h.cmd(() => h.engine.switchSpace(1, personal, { activate: false }));
      expect((await h.db.windows.get(1))!.spaceId).toBe(personal);
      return { h, work, personal };
    };
    // 部分标签由 Chrome 恢复：只补未对应的，视图恢复为重启前的「个人」
    {
      const { h, personal } = await make();
      const w2 = (await h.entryByUrl('https://w2.com'))!;
      await h.db.entries.update(w2.id, { lastActiveAt: 999 });
      const { h2, fake2 } = await restart(h, (f) => f.seedTab(9, 'https://w1.com', { active: true }), {
        startupRestore: 'restore',
        spaceSwitchMode: 'keep',
      });
      await h2.cmd(() => h2.engine.boot('startup'));
      expect(fake2.tabList).toHaveLength(2);
      expect(fake2.urls(9)).toEqual(['https://w1.com', 'https://w2.com']);
      expect((await h2.db.windows.get(9))!.spaceId).toBe(personal);
      // 自动激活的恢复标签在别的 Space，但不应把窗口视图从重启前的 Space 切走
      expect(fake2.tabList.find((t) => t.active)!.url).toBe('https://w2.com');
    }
    // Chrome 已恢复全部标签：仍把窗口视图恢复为重启前的 Space
    {
      const { h, personal } = await make();
      const { h2, fake2 } = await restart(
        h,
        (f) => {
          f.seedTab(9, 'https://w1.com', { active: true });
          f.seedTab(9, 'https://w2.com');
        },
        { startupRestore: 'restore', spaceSwitchMode: 'keep' },
      );
      await h2.cmd(() => h2.engine.boot('startup'));
      expect(fake2.tabList).toHaveLength(2);
      expect((await h2.db.windows.get(9))!.spaceId).toBe(personal);
    }
  });

  it('旧窗口映射不到时进当前/第一个普通窗口，并按旧窗口恢复视图', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://w1.com', { active: true });
    fake.seedTab(1, 'https://w2.com');
    const h = await installed({ chrome: fake, settings: { startupRestore: 'restore', spaceSwitchMode: 'keep' } });
    await h.cmd(() => h.engine.boot('install'));
    const personal = await h.cmd(() => h.engine.createSpace('个人', '🏡'));
    await h.cmd(() => h.engine.switchSpace(1, personal, { activate: false }));
    const w2 = (await h.entryByUrl('https://w2.com'))!;
    await h.db.entries.update(w2.id, { lastActiveAt: 1_000_500 });
    // 重启后只有一个新窗口（窗口 9），里面是 Chrome 打开的全新标签（对应不上旧窗口）
    const { h2, fake2 } = await restart(h, (f) => f.seedTab(9, 'https://brand-new.com', { active: true }), {
      startupRestore: 'restore',
      spaceSwitchMode: 'keep',
    });
    await h2.cmd(() => h2.engine.boot('startup'));
    const got = Object.fromEntries((await h2.entries()).map((e) => [e.url, e]));
    expect(got['https://w1.com'].windowId).toBe(9);
    expect(got['https://w2.com'].windowId).toBe(9);
    expect(got['https://brand-new.com'].spaceId).toBe(personal);
    expect((await h2.db.windows.get(9))!.spaceId).toBe(personal);
    expect(fake2.tabList.find((t) => t.active)!.url).toBe('https://w2.com');
    expect(fake2.urls(9)).toEqual(['https://w1.com', 'https://w2.com', 'https://brand-new.com']);
  });

  it('resolve(restore) 优先使用仍存在的旧窗口映射，而不是传入的 windowId', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    fake.seedTab(2, 'https://c.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const b = (await h.entryByUrl('https://b.com'))!;
    // 窗口 9 对应旧窗口 1，窗口 10 对应旧窗口 2；旧窗口 1 的 b 未对应
    const { h2, fake2 } = await restart(h, (f) => {
      f.seedTab(9, 'https://a.com', { active: true });
      f.seedTab(10, 'https://c.com', { active: true });
    });
    await h2.cmd(() => h2.engine.boot('startup'));
    expect((await pendingSnapshot(h2))!.windowMap).toEqual({ '1': 9, '2': 10 });
    const r = await h2.cmd(() => h2.engine.resolveStartupRestore('restore', 10));
    expect(r).toEqual({ restored: 1 });
    expect((await h2.db.entries.get(b.id))!.windowId).toBe(9);
    expect(fake2.urls(9)).toContain('https://b.com');
    expect(fake2.urls(10)).not.toContain('https://b.com');
  });

  it('resolve(restore) 的映射窗口已关闭时落到传入的 windowId', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://a.com', { active: true });
    fake.seedTab(1, 'https://b.com');
    fake.seedTab(2, 'https://c.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const b = (await h.entryByUrl('https://b.com'))!;
    const { h2, fake2 } = await restart(h, (f) => {
      f.seedTab(9, 'https://a.com', { active: true });
      f.seedTab(10, 'https://c.com', { active: true });
    });
    await h2.cmd(() => h2.engine.boot('startup'));
    fake2.closeWindow(9);
    await h2.settle();
    expect((await pendingSnapshot(h2))!.windowMap).toEqual({ '1': 9, '2': 10 });
    const r = await h2.cmd(() => h2.engine.resolveStartupRestore('restore', 10));
    expect(r).toEqual({ restored: 1 });
    expect((await h2.db.entries.get(b.id))!.windowId).toBe(10);
    expect(fake2.urls(10)).toContain('https://b.com');
    expect(fake2.urls(10)).toContain('https://c.com');
  });

  it('resolve(restore) 跳过已经通过晚到标签对应上的条目', async () => {
    const { h, b, c } = await installThree();
    const { h2, fake2 } = await restart(h, (f) => f.seedTab(9, 'https://a.com', { active: true }));
    await h2.cmd(() => h2.engine.boot('startup'));
    // 用户此时用 Ctrl+Shift+T / Chrome 晚恢复打开了 b
    await h2.fake.userOpen(9, 'https://b.com');
    await h2.settle();
    expect((await h2.db.entries.get(b.id))!.tabId).not.toBe(NO_TAB);
    const r = await h2.cmd(() => h2.engine.resolveStartupRestore('restore', 9));
    expect(r).toEqual({ restored: 1 });
    const bs = (await h2.entries()).filter((e) => e.url === 'https://b.com');
    expect(bs).toHaveLength(1);
    expect(bs[0].tabId).not.toBe(NO_TAB);
    expect((await h2.db.entries.get(c.id))!.tabId).not.toBe(NO_TAB);
    expect(fake2.tabList).toHaveLength(3); // a + 晚到的 b + 恢复的 c，没有重复打开
    expect(await h2.db.asks.count()).toBe(0);
    expect(await pendingSnapshot(h2)).toBeNull();
  });

  it('resolve(restore, { activate: false })：固定标签页模式下恢复的标签全部非激活，界面标签保持激活', async () => {
    const { h } = await installThree();
    const { h2, fake2 } = await restart(h, (f) => {
      f.seedTab(9, 'chrome-extension://tabspace/sidepanel.html?mode=tab', { pinned: true, active: true });
      f.seedTab(9, 'https://a.com');
    });
    await h2.cmd(() => h2.engine.boot('startup'));
    // 界面标签是激活的；a 对应回原条目；b、c 待回答
    const ui = fake2.tabList.find((t) => (t.url ?? '').startsWith('chrome-extension://'))!;
    expect(fake2.tabList.find((t) => t.active)!.id).toBe(ui.id);
    expect(await h2.db.asks.where('type').equals('startupRestore').count()).toBe(1);
    const r = await h2.cmd(() => h2.engine.resolveStartupRestore('restore', 9, { activate: false }));
    expect(r).toEqual({ restored: 2 });
    // 界面标签仍保持激活，恢复的标签没有激活
    expect(fake2.tabList.find((t) => t.active)!.id).toBe(ui.id);
    const got = Object.fromEntries((await h2.entries()).map((e) => [e.url, e]));
    const bTab = fake2.tabList.find((t) => t.id === got['https://b.com'].tabId)!;
    const cTab = fake2.tabList.find((t) => t.id === got['https://c.com'].tabId)!;
    expect(got['https://b.com'].tabId).not.toBe(NO_TAB);
    expect(got['https://c.com'].tabId).not.toBe(NO_TAB);
    expect(bTab.active).toBe(false);
    expect(cTab.active).toBe(false);
    // 全部按非激活处理：加载完成后休眠
    expect(bTab.discarded).toBe(true);
    expect(cTab.discarded).toBe(true);
    // 视图仍恢复到重启前窗口的 Space
    expect((await h2.db.windows.get(9))!.spaceId).toBe(got['https://a.com'].spaceId);
  });

  it('扩展重载被识别为 wake 时不动待恢复快照 / 询问，也不重新恢复', async () => {
    const { h, b } = await installThree();
    const { h2, fake2 } = await restart(h, (f) => f.seedTab(9, 'https://a.com', { active: true }));
    await h2.cmd(() => h2.engine.boot('startup'));
    expect(await h2.db.asks.where('type').equals('startupRestore').count()).toBe(1);
    // 同一批标签仍在：boot('startup') 会被识别成 wake（扩展重新加载）
    await h2.cmd(() => h2.engine.boot('startup'));
    expect(await h2.db.asks.where('type').equals('startupRestore').count()).toBe(1);
    expect(await pendingSnapshot(h2)).not.toBeNull();
    expect((await h2.db.entries.get(b.id))!.tabId).toBe(NO_TAB);
    expect(fake2.tabList).toHaveLength(1);
  });

  it('新的启动会清掉旧的 startupRestore 询问 / 快照并重新计算', async () => {
    const { h, a, b, c } = await installThree();
    const { h2 } = await restart(h, (f) => f.seedTab(9, 'https://a.com', { active: true }));
    await h2.cmd(() => h2.engine.boot('startup'));
    const first = (await pendingSnapshot(h2))!;
    expect(first.entries.map((x) => x.entryId).sort()).toEqual([b.id, c.id].sort());
    // 还没回答就再次重启：b、c 仍没被 Chrome 恢复；上次绑定着的 a 这次没对应上
    const fake3 = new FakeChrome();
    fake3.nextTabId = 200;
    fake3.seedTab(20, 'https://x.com', { active: true });
    const h3 = await makeHarness({ chrome: fake3, dbName: h.db.name });
    await h3.cmd(() => h3.engine.boot('startup'));
    const asks = await h3.db.asks.where('type').equals('startupRestore').toArray();
    expect(asks).toHaveLength(1);
    const snap = (await pendingSnapshot(h3))!;
    // 旧快照里的 b、c 已清掉；这次只有上次绑定着的 a 待恢复
    expect(snap.entries.map((x) => x.entryId)).toEqual([a.id]);
    expect(snap.entries[0].windowId).toBe(9);
    expect((await h3.db.entries.get(b.id))!.tabId).toBe(NO_TAB);
    expect((await h3.db.entries.get(c.id))!.tabId).toBe(NO_TAB);
    expect((await h3.db.entries.toArray()).some((e) => e.url === 'https://x.com')).toBe(true);
  });
});

describe('分组并入分组', () => {
  async function setup(settings: Partial<Settings> = {}) {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://d.com', { active: true });
    const h = await installed({ chrome: fake, settings });
    await h.cmd(() => h.engine.boot('install'));
    const work = (await h.db.spaces.toArray())[0];
    const target = await h.cmd(() => h.engine.createGroup(work.id, '目标组'));
    const source = await h.cmd(() => h.engine.createGroup(work.id, '源组'));
    const d = (await h.entryByUrl('https://d.com'))!;
    return { h, work, target, source, d };
  }

  it('同 Space：源分组条目追加到目标分组之后，order / 绑定 / 字段保留，源分组删除，清对应询问，写日志', async () => {
    const { h, work, target, source } = await setup();
    await h.fake.userOpen(1, 'https://t0.com');
    await h.fake.userOpen(1, 'https://s1.com');
    await h.fake.userOpen(1, 'https://s2.com');
    await h.fake.userOpen(1, 'https://s3.com');
    await h.settle();
    const t0 = (await h.entryByUrl('https://t0.com'))!;
    const s1 = (await h.entryByUrl('https://s1.com'))!;
    const s2 = (await h.entryByUrl('https://s2.com'))!;
    const s3 = (await h.entryByUrl('https://s3.com'))!;
    await h.cmd(() => h.engine.moveEntries([t0.id], target, null));
    await h.cmd(() => h.engine.moveEntries([s1.id, s2.id, s3.id], source, null));
    await h.cmd(() => h.engine.closeEntries([s2.id]));
    // 源条目留一个陈旧的「链接新开」询问；目标条目的询问不应被误删
    await h.db.asks.add({ id: 'ask-s1', type: 'linkOpenTarget', entryId: s1.id, createdAt: 1 });
    await h.db.asks.add({ id: 'ask-t0', type: 'linkOpenTarget', entryId: t0.id, createdAt: 1 });
    await h.db.entries.update(s1.id, { keepAlive: true, discardMinutes: 7 });
    const before = new Map((await h.entries()).map((e) => [e.id, e]));
    const targetBefore = (await h.db.entries.get(t0.id))!;

    await h.cmd(() => h.engine.mergeGroup(source, target));

    expect(await h.db.groups.get(source)).toBeUndefined();
    expect(await h.db.groups.get(target)).toBeTruthy();
    const inTarget = (await h.db.entries.where('groupId').equals(target).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(inTarget.map((e) => e.url)).toEqual(['https://t0.com', 'https://s1.com', 'https://s2.com', 'https://s3.com']);
    for (const e of [s1, s2, s3]) {
      const a = (await h.db.entries.get(e.id))!;
      expect(a.groupId).toBe(target);
      expect(a.spaceId).toBe(work.id);
      expect(a.tabId).toBe(before.get(e.id)!.tabId);
      expect(a.windowId).toBe(before.get(e.id)!.windowId);
      expect(a.order > targetBefore.order).toBe(true);
    }
    // 其他字段保留
    const s1After = (await h.db.entries.get(s1.id))!;
    expect(s1After.keepAlive).toBe(true);
    expect(s1After.discardMinutes).toBe(7);
    expect(s1After.tabId).not.toBe(NO_TAB);
    expect((await h.db.entries.get(s2.id))!.tabId).toBe(NO_TAB);
    // 只清掉被并入条目的询问
    expect((await h.db.asks.toArray()).map((a) => a.id)).toEqual(['ask-t0']);
    // 窗口视图不变
    expect((await h.db.windows.get(1))!.spaceId).toBe(work.id);
    // 真实标签顺序：d → t0 → s1 → s3
    expect(h.fake.urls(1)).toEqual(['https://d.com', 'https://t0.com', 'https://s1.com', 'https://s3.com']);
    const logs = await h.db.logs.toArray();
    expect(logs.some((l) => l.cat === 'space' && l.level === 'info' && l.msg === '分组「源组」并入分组「目标组」（3 个条目）')).toBe(true);
  });

  it('跨 Space 并入目标默认分组：spaceId 跟着改、追加在目标条目之后、真实标签顺序重排、窗口视图不动', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://d.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const work = (await h.db.spaces.toArray())[0];
    const archive = await h.cmd(() => h.engine.createSpace('归档', '📦'));
    const archiveDef = await h.groupOf(archive, 'default');
    // 归档默认分组里先放一个条目 a0
    await h.cmd(() => h.engine.switchSpace(1, archive, { activate: false }));
    await h.fake.userOpen(1, 'https://a0.com');
    await h.settle();
    const a0 = (await h.entryByUrl('https://a0.com'))!;
    await h.cmd(() => h.engine.moveEntries([a0.id], archiveDef.id, null));
    await h.cmd(() => h.engine.switchSpace(1, work.id, { activate: false }));
    // work 里的源分组
    const source = await h.cmd(() => h.engine.createGroup(work.id, '源组'));
    await h.fake.userOpen(1, 'https://s1.com');
    await h.fake.userOpen(1, 'https://s2.com');
    await h.settle();
    const s1 = (await h.entryByUrl('https://s1.com'))!;
    const s2 = (await h.entryByUrl('https://s2.com'))!;
    await h.cmd(() => h.engine.moveEntries([s1.id, s2.id], source, null));
    // 合并前真实标签顺序：work 的 d、s1、s2，然后是归档的 a0
    expect(h.fake.urls(1)).toEqual(['https://d.com', 'https://s1.com', 'https://s2.com', 'https://a0.com']);

    await h.cmd(() => h.engine.mergeGroup(source, archiveDef.id));

    for (const e of [s1, s2]) {
      const a = (await h.db.entries.get(e.id))!;
      expect(a.groupId).toBe(archiveDef.id);
      expect(a.spaceId).toBe(archive);
      expect(a.tabId).toBe(e.tabId);
      expect(a.windowId).toBe(1);
      expect(a.order > a0.order).toBe(true);
    }
    const inDef = (await h.db.entries.where('groupId').equals(archiveDef.id).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(inDef.map((e) => e.url)).toEqual(['https://a0.com', 'https://s1.com', 'https://s2.com']);
    expect(await h.db.groups.get(source)).toBeUndefined();
    // 窗口仍显示 work，不跟着切到归档
    expect((await h.db.windows.get(1))!.spaceId).toBe(work.id);
    // 真实标签顺序重排：work 的 d 在前，归档的 a0 → s1 → s2 在后
    expect(h.fake.urls(1)).toEqual(['https://d.com', 'https://a0.com', 'https://s1.com', 'https://s2.com']);
  });

  it('并入目标临时区：跨 Space 条目成为临时区条目，源分组删除', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://d.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const work = (await h.db.spaces.toArray())[0];
    const archive = await h.cmd(() => h.engine.createSpace('归档', '📦'));
    const archiveTemp = await h.groupOf(archive, 'temp');
    await h.cmd(() => h.engine.switchSpace(1, archive, { activate: false }));
    await h.fake.userOpen(1, 'https://t0.com');
    await h.settle();
    const t0 = (await h.entryByUrl('https://t0.com'))!;
    await h.cmd(() => h.engine.switchSpace(1, work.id, { activate: false }));
    const source = await h.cmd(() => h.engine.createGroup(work.id, '源组'));
    await h.fake.userOpen(1, 'https://s1.com');
    await h.fake.userOpen(1, 'https://s2.com');
    await h.settle();
    const s1 = (await h.entryByUrl('https://s1.com'))!;
    const s2 = (await h.entryByUrl('https://s2.com'))!;
    await h.cmd(() => h.engine.moveEntries([s1.id, s2.id], source, null));
    expect(h.fake.urls(1)).toEqual(['https://d.com', 'https://s1.com', 'https://s2.com', 'https://t0.com']);

    await h.cmd(() => h.engine.mergeGroup(source, archiveTemp.id));

    expect(await h.db.groups.get(source)).toBeUndefined();
    expect((await h.db.groups.get(archiveTemp.id))!.kind).toBe('temp');
    const inTemp = (await h.db.entries.where('groupId').equals(archiveTemp.id).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(inTemp.map((e) => e.url)).toEqual(['https://t0.com', 'https://s1.com', 'https://s2.com']);
    for (const e of [s1, s2]) {
      const a = (await h.db.entries.get(e.id))!;
      expect(a.spaceId).toBe(archive);
      expect(a.groupId).toBe(archiveTemp.id);
      expect(a.tabId).toBe(e.tabId);
      expect(a.order > t0.order).toBe(true);
    }
    // 视图不跟着切到归档
    expect((await h.db.windows.get(1))!.spaceId).toBe(work.id);
    expect(h.fake.urls(1)).toEqual(['https://d.com', 'https://t0.com', 'https://s1.com', 'https://s2.com']);
  });

  it('临时区 / 默认分组作源、同组、源或目标不存在都是 no-op', async () => {
    const { h, work, target, source, d } = await setup();
    await h.fake.userOpen(1, 'https://t.com');
    await h.settle();
    const t = (await h.entryByUrl('https://t.com'))!;
    const temp = await h.groupOf(work.id, 'temp');
    const def = await h.groupOf(work.id, 'default');
    const logsBefore = (await h.db.logs.toArray()).filter((l) => l.msg.includes('并入分组')).length;

    await h.cmd(() => h.engine.mergeGroup(temp.id, target));
    await h.cmd(() => h.engine.mergeGroup(def.id, target));
    await h.cmd(() => h.engine.mergeGroup(source, source));
    await h.cmd(() => h.engine.mergeGroup('missing-group', target));
    await h.cmd(() => h.engine.mergeGroup(source, 'missing-group'));

    expect(await h.db.groups.get(temp.id)).toBeTruthy();
    expect(await h.db.groups.get(def.id)).toBeTruthy();
    expect(await h.db.groups.get(source)).toBeTruthy();
    expect((await h.db.entries.get(d.id))!.groupId).toBe(def.id);
    expect((await h.db.entries.get(t.id))!.groupId).toBe(temp.id);
    expect((await h.db.entries.get(d.id))!.spaceId).toBe(work.id);
    expect((await h.db.windows.get(1))!.spaceId).toBe(work.id);
    expect((await h.db.logs.toArray()).filter((l) => l.msg.includes('并入分组')).length).toBe(logsBefore);
  });

  it('源分组内按当前 entrySort 的显示顺序追加（name 排序）', async () => {
    const { h, target, source } = await setup({ entrySort: 'name' });
    await h.fake.userOpen(1, 'https://t0.com');
    await h.fake.userOpen(1, 'https://z.com');
    await h.fake.userOpen(1, 'https://a.com');
    await h.settle();
    const t0 = (await h.entryByUrl('https://t0.com'))!;
    const z = (await h.entryByUrl('https://z.com'))!;
    const a = (await h.entryByUrl('https://a.com'))!;
    await h.cmd(() => h.engine.moveEntries([t0.id], target, null));
    await h.cmd(() => h.engine.moveEntries([z.id, a.id], source, null));
    await h.cmd(() => h.engine.updateEntry(z.id, { title: 'B 页' }));
    await h.cmd(() => h.engine.updateEntry(a.id, { title: 'A 页' }));

    await h.cmd(() => h.engine.mergeGroup(source, target));

    const inTarget = (await h.db.entries.where('groupId').equals(target).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    // 目标原有条目在前，源条目按标题名称顺序（A 页、B 页）追加
    expect(inTarget.map((e) => e.url)).toEqual(['https://t0.com', 'https://a.com', 'https://z.com']);
  });
});

describe('Space 转为分组（二轮扩展）', () => {
  async function baseSetup(settings: Partial<Settings> = {}) {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://d.com', { active: true });
    const h = await installed({ chrome: fake, settings });
    await h.cmd(() => h.engine.boot('install'));
    const src = (await h.db.spaces.toArray())[0];
    return { h, src };
  }

  it('merge：主分组可自定义 groupName / groupIcon / groupColor', async () => {
    const { h, src } = await baseSetup();
    await h.cmd(() =>
      h.engine.updateSpace(src.id, { name: '工作', emoji: '💼', icon: { kind: 'lucide', value: 'Briefcase' }, color: '#123456' }),
    );
    await h.fake.userOpen(1, 'https://b.com');
    await h.settle();
    const target = await h.cmd(() => h.engine.createSpace('归档', '📦'));
    const r = await h.cmd(() =>
      h.engine.convertSpaceToGroup(src.id, {
        target: { spaceId: target },
        groupName: ' 自定义组 ',
        groupIcon: { kind: 'lucide', value: 'Star' },
        groupColor: '#ff0000',
        innerGroups: 'merge',
      }),
    );
    const main = (await h.db.groups.get(r.groupId))!;
    expect(main.name).toBe('自定义组');
    expect(main.icon).toEqual({ kind: 'lucide', value: 'Star' });
    expect(main.color).toBe('#ff0000');
    expect(r.targetSpaceName).toBe('归档');
    const entries = (await h.db.entries.where('groupId').equals(r.groupId).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(entries.map((e) => e.url)).toEqual(['https://b.com', 'https://d.com']);
    expect((await h.db.windows.get(1))!.spaceId).toBe(target);
  });

  it('merge：groupIcon=null 明确不要图标；groupColor / groupName 为空时沿用源 Space', async () => {
    const { h, src } = await baseSetup();
    await h.cmd(() =>
      h.engine.updateSpace(src.id, { name: '工作', emoji: '💼', icon: { kind: 'lucide', value: 'Briefcase' }, color: '#123456' }),
    );
    const target = await h.cmd(() => h.engine.createSpace('归档', '📦'));
    const r = await h.cmd(() =>
      h.engine.convertSpaceToGroup(src.id, {
        target: { spaceId: target },
        groupName: '   ',
        groupIcon: null,
        groupColor: '   ',
        innerGroups: 'merge',
      }),
    );
    const main = (await h.db.groups.get(r.groupId))!;
    expect(main.name).toBe('工作');
    expect(main.icon).toBeNull();
    expect(main.color).toBe('#123456');
  });

  it('split：每个源普通分组可自定义名字 / 图标 / 颜色 / 目标 Space；未配置的跟主目标', async () => {
    const { h, src } = await baseSetup();
    await h.cmd(() =>
      h.engine.updateSpace(src.id, { name: '工作', emoji: '💼', icon: { kind: 'lucide', value: 'Briefcase' }, color: '#123456' }),
    );
    const gDoc = await h.cmd(() => h.engine.createGroup(src.id, '文档'));
    const gTool = await h.cmd(() => h.engine.createGroup(src.id, '工具'));
    const gEmpty = await h.cmd(() => h.engine.createGroup(src.id, '空组'));
    const gOther = await h.cmd(() => h.engine.createGroup(src.id, '其他'));
    await h.cmd(() => h.engine.updateGroup(gEmpty, { icon: { kind: 'lucide', value: 'Inbox' }, color: '#aaaaaa' }));
    await h.cmd(() => h.engine.updateGroup(gOther, { icon: { kind: 'lucide', value: 'MoreHorizontal' }, color: '#bbbbbb' }));
    await h.fake.userOpen(1, 'https://doc1.com');
    await h.fake.userOpen(1, 'https://doc2.com');
    await h.fake.userOpen(1, 'https://tool.com');
    await h.fake.userOpen(1, 'https://other.com');
    await h.settle();
    const doc1 = (await h.entryByUrl('https://doc1.com'))!;
    const doc2 = (await h.entryByUrl('https://doc2.com'))!;
    const tool = (await h.entryByUrl('https://tool.com'))!;
    const other = (await h.entryByUrl('https://other.com'))!;
    await h.cmd(() => h.engine.moveEntries([doc1.id, doc2.id], gDoc, null));
    await h.cmd(() => h.engine.moveEntries([tool.id], gTool, null));
    await h.cmd(() => h.engine.moveEntries([other.id], gOther, null));
    await h.cmd(() => h.engine.closeEntries([doc2.id]));
    await h.fake.userOpen(1, 'https://temp.com');
    await h.settle();
    const mainTarget = await h.cmd(() => h.engine.createSpace('归档', '📦'));
    const docTargetSpace = await h.cmd(() => h.engine.createSpace('资料', '📚'));

    const r = await h.cmd(() =>
      h.engine.convertSpaceToGroup(src.id, {
        target: { spaceId: mainTarget },
        groupName: '工作主',
        groupIcon: { kind: 'lucide', value: 'Folder' },
        groupColor: '#010101',
        innerGroups: 'split',
        split: [
          {
            sourceGroupId: gDoc,
            target: { spaceId: docTargetSpace },
            name: '文档资料',
            icon: { kind: 'lucide', value: 'BookOpen' },
            color: '#111111',
          },
          { sourceGroupId: gTool, name: '常用工具', icon: null, color: '#222222' },
          { sourceGroupId: gEmpty, target: { spaceId: docTargetSpace }, name: '空组资料' },
        ],
      }),
    );
    expect(r.targetSpaceId).toBe(mainTarget);
    expect(r.targetSpaceName).toBe('归档');
    expect(r.movedEntries).toBe(6); // t + d + doc1 + doc2 + tool + other
    expect(r.createdGroups).toBe(5); // 工作主 + 文档资料 + 常用工具 + 空组资料 + 工作-其他
    const mainGroup = (await h.db.groups.get(r.groupId))!;
    expect(mainGroup.spaceId).toBe(mainTarget);
    expect(mainGroup.name).toBe('工作主');
    expect(mainGroup.icon).toEqual({ kind: 'lucide', value: 'Folder' });
    expect(mainGroup.color).toBe('#010101');

    const mainNormals = (await h.db.groups.where('spaceId').equals(mainTarget).toArray())
      .filter((g) => g.kind === 'normal')
      .sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(mainNormals.map((g) => g.name)).toEqual(['工作主', '常用工具', '工作-其他']);
    const gToolTarget = mainNormals.find((g) => g.name === '常用工具')!;
    expect(gToolTarget.icon).toBeNull();
    expect(gToolTarget.color).toBe('#222222');
    const gOtherTarget = mainNormals.find((g) => g.name === '工作-其他')!;
    expect(gOtherTarget.icon).toEqual({ kind: 'lucide', value: 'MoreHorizontal' });
    expect(gOtherTarget.color).toBe('#bbbbbb');

    const docNormals = (await h.db.groups.where('spaceId').equals(docTargetSpace).toArray())
      .filter((g) => g.kind === 'normal')
      .sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(docNormals.map((g) => g.name)).toEqual(['文档资料', '空组资料']);
    const gDocTarget = docNormals.find((g) => g.name === '文档资料')!;
    expect(gDocTarget.icon).toEqual({ kind: 'lucide', value: 'BookOpen' });
    expect(gDocTarget.color).toBe('#111111');
    const gEmptyTarget = docNormals.find((g) => g.name === '空组资料')!;
    expect(gEmptyTarget.icon).toEqual({ kind: 'lucide', value: 'Inbox' });
    expect(gEmptyTarget.color).toBe('#aaaaaa');
    expect(await h.db.entries.where('groupId').equals(gEmptyTarget.id).count()).toBe(0);

    const ordered = async (gid: string) =>
      (await h.db.entries.where('groupId').equals(gid).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1)).map((e) => e.url);
    expect(await ordered(mainGroup.id)).toEqual(['https://temp.com', 'https://d.com']);
    expect(await ordered(gToolTarget.id)).toEqual(['https://tool.com']);
    expect(await ordered(gOtherTarget.id)).toEqual(['https://other.com']);
    expect(await ordered(gDocTarget.id)).toEqual(['https://doc1.com', 'https://doc2.com']);
    const doc1After = (await h.db.entries.get(doc1.id))!;
    expect(doc1After.spaceId).toBe(docTargetSpace);
    expect(doc1After.groupId).toBe(gDocTarget.id);
    expect(doc1After.tabId).not.toBe(NO_TAB);
    expect((await h.db.entries.get(doc2.id))!.tabId).toBe(NO_TAB);
    expect((await h.db.entries.get(tool.id))!.spaceId).toBe(mainTarget);

    expect(await h.db.spaces.get(src.id)).toBeUndefined();
    expect(await h.db.groups.where('spaceId').equals(src.id).count()).toBe(0);
    // 视图只切到主目标，不会切到拆分目标
    expect((await h.db.windows.get(1))!.spaceId).toBe(mainTarget);
    expect((await h.db.meta.get('lastSpaceId'))!.value).toBe(mainTarget);
    // 受影响窗口同步真实标签顺序：主目标在前（临时区 → 默认 → 主分组 → 常用工具 → 工作-其他），资料在后
    expect(h.fake.urls(1)).toEqual(['https://temp.com', 'https://d.com', 'https://tool.com', 'https://other.com', 'https://doc1.com']);
  });

  it('split：同名复用按各自目标 Space 独立判断，复用分组不覆盖原样式，条目各自追加在后面', async () => {
    const { h, src } = await baseSetup();
    await h.cmd(() => h.engine.updateSpace(src.id, { name: '工作' }));
    const gDoc = await h.cmd(() => h.engine.createGroup(src.id, '文档'));
    const gTool = await h.cmd(() => h.engine.createGroup(src.id, '工具'));
    await h.fake.userOpen(1, 'https://doc.com');
    await h.fake.userOpen(1, 'https://tool.com');
    await h.settle();
    const doc = (await h.entryByUrl('https://doc.com'))!;
    const tool = (await h.entryByUrl('https://tool.com'))!;
    await h.cmd(() => h.engine.moveEntries([doc.id], gDoc, null));
    await h.cmd(() => h.engine.moveEntries([tool.id], gTool, null));

    // 目标的三个已有同名分组：主目标的「工作」「常用工具」，资料 Space 的「文档资料」
    await h.cmd(() =>
      h.engine.importLinks({
        spaces: [
          {
            name: '归档',
            groups: [
              { name: '工作', links: [{ url: 'https://old-main.com', title: '旧主' }] },
              { name: '常用工具', links: [{ url: 'https://old-tool.com', title: '旧工具' }] },
            ],
          },
          { name: '资料', groups: [{ name: '文档资料', links: [{ url: 'https://old-doc.com', title: '旧文档' }] }] },
        ],
      }),
    );
    const archive = (await h.db.spaces.toArray()).find((s) => s.name === '归档')!;
    const extra = (await h.db.spaces.toArray()).find((s) => s.name === '资料')!;
    const archiveGroups = (await h.db.groups.where('spaceId').equals(archive.id).toArray()).filter((g) => g.kind === 'normal');
    const existMain = archiveGroups.find((g) => g.name === '工作')!;
    const existTool = archiveGroups.find((g) => g.name === '常用工具')!;
    const existDoc = (await h.db.groups.where('spaceId').equals(extra.id).toArray()).find((g) => g.name === '文档资料')!;
    const oldStyle = { icon: { kind: 'lucide' as const, value: 'Archive' }, color: '#abcabc' };
    await h.cmd(() => h.engine.updateGroup(existMain.id, { ...oldStyle, keepAlive: true }));
    await h.cmd(() => h.engine.updateGroup(existTool.id, { icon: { kind: 'lucide', value: 'Wrench' }, color: '#defdef' }));
    await h.cmd(() => h.engine.updateGroup(existDoc.id, { icon: { kind: 'lucide', value: 'BookOpen' }, color: '#123123' }));

    const r = await h.cmd(() =>
      h.engine.convertSpaceToGroup(src.id, {
        target: { spaceId: archive.id },
        groupName: '工作',
        groupIcon: { kind: 'lucide', value: 'Star' },
        groupColor: '#999999',
        innerGroups: 'split',
        split: [
          {
            sourceGroupId: gDoc,
            target: { spaceId: extra.id },
            name: '文档资料',
            icon: { kind: 'lucide', value: 'Star' },
            color: '#333333',
          },
          { sourceGroupId: gTool, name: '常用工具', icon: { kind: 'lucide', value: 'Star' }, color: '#444444' },
        ],
      }),
    );
    expect(r.targetSpaceId).toBe(archive.id);
    expect(r.groupId).toBe(existMain.id);
    expect(r.movedEntries).toBe(3); // d + doc + tool
    expect(r.createdGroups).toBe(0);
    // 各目标 Space 的普通分组数量不变（都是复用）
    expect(
      (await h.db.groups.where('spaceId').equals(archive.id).toArray()).filter((g) => g.kind === 'normal').length,
    ).toBe(2);
    expect((await h.db.groups.where('spaceId').equals(extra.id).toArray()).filter((g) => g.kind === 'normal').length).toBe(1);
    // 复用分组保留原样式
    const mainAfter = (await h.db.groups.get(existMain.id))!;
    expect(mainAfter.name).toBe('工作');
    expect(mainAfter.icon).toEqual(oldStyle.icon);
    expect(mainAfter.color).toBe(oldStyle.color);
    expect(mainAfter.keepAlive).toBe(true);
    expect((await h.db.groups.get(existTool.id))!.icon).toEqual({ kind: 'lucide', value: 'Wrench' });
    expect((await h.db.groups.get(existTool.id))!.color).toBe('#defdef');
    expect((await h.db.groups.get(existDoc.id))!.icon).toEqual({ kind: 'lucide', value: 'BookOpen' });
    expect((await h.db.groups.get(existDoc.id))!.color).toBe('#123123');
    // 条目各自追加在目标分组原有条目之后
    const ordered = async (gid: string) =>
      (await h.db.entries.where('groupId').equals(gid).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1)).map((e) => e.url);
    expect(await ordered(existMain.id)).toEqual(['https://old-main.com', 'https://d.com']);
    expect(await ordered(existTool.id)).toEqual(['https://old-tool.com', 'https://tool.com']);
    expect(await ordered(existDoc.id)).toEqual(['https://old-doc.com', 'https://doc.com']);
    expect((await h.db.entries.get(doc.id))!.spaceId).toBe(extra.id);
    expect((await h.db.entries.get(tool.id))!.spaceId).toBe(archive.id);
    expect(await h.db.spaces.get(src.id)).toBeUndefined();
    // 视图切到主目标
    expect((await h.db.windows.get(1))!.spaceId).toBe(archive.id);
  });

  it('主目标为新建 Space，split 可放到其他已有 Space，未配置的跟主目标', async () => {
    const { h, src } = await baseSetup();
    await h.cmd(() =>
      h.engine.updateSpace(src.id, { name: '工作', emoji: '💼', icon: { kind: 'lucide', value: 'Briefcase' }, color: '#123456' }),
    );
    const gDoc = await h.cmd(() => h.engine.createGroup(src.id, '文档'));
    const gTool = await h.cmd(() => h.engine.createGroup(src.id, '工具'));
    const gOther = await h.cmd(() => h.engine.createGroup(src.id, '其他'));
    await h.fake.userOpen(1, 'https://doc.com');
    await h.fake.userOpen(1, 'https://tool.com');
    await h.fake.userOpen(1, 'https://other.com');
    await h.settle();
    const doc = (await h.entryByUrl('https://doc.com'))!;
    const tool = (await h.entryByUrl('https://tool.com'))!;
    const other = (await h.entryByUrl('https://other.com'))!;
    await h.cmd(() => h.engine.moveEntries([doc.id], gDoc, null));
    await h.cmd(() => h.engine.moveEntries([tool.id], gTool, null));
    await h.cmd(() => h.engine.moveEntries([other.id], gOther, null));
    await h.fake.userOpen(1, 'https://temp.com');
    await h.settle();
    const extra = await h.cmd(() => h.engine.createSpace('资料', '📚'));

    const r = await h.cmd(() =>
      h.engine.convertSpaceToGroup(src.id, {
        target: { newSpaceName: '归档' },
        groupName: '归档主',
        groupIcon: { kind: 'lucide', value: 'Star' },
        groupColor: '#fedcba',
        innerGroups: 'split',
        split: [
          {
            sourceGroupId: gDoc,
            target: { spaceId: extra },
            name: '文档新',
            icon: { kind: 'lucide', value: 'BookOpen' },
            color: '#123123',
          },
          { sourceGroupId: gTool, name: '工具新' },
        ],
      }),
    );
    expect(r.targetSpaceName).toBe('归档');
    expect(r.movedEntries).toBe(5); // temp + d + doc + tool + other
    expect(r.createdGroups).toBe(4); // 归档主 + 工具新 + 工作-其他 + 文档新
    const archive = (await h.db.spaces.get(r.targetSpaceId))!;
    expect(archive.name).toBe('归档');
    expect(archive.icon).toBeTruthy();
    expect(archive.color).toBeTruthy();
    expect(await h.db.spaces.get(src.id)).toBeUndefined();
    expect((await h.db.spaces.toArray()).map((s) => s.name).sort()).toEqual(['归档', '资料'].sort());

    const main = (await h.db.groups.get(r.groupId))!;
    expect(main.spaceId).toBe(archive.id);
    expect(main.name).toBe('归档主');
    expect(main.icon).toEqual({ kind: 'lucide', value: 'Star' });
    expect(main.color).toBe('#fedcba');
    const archiveNormals = (await h.db.groups.where('spaceId').equals(archive.id).toArray())
      .filter((g) => g.kind === 'normal')
      .sort((x, y) => (x.order < y.order ? -1 : 1));
    expect(archiveNormals.map((g) => g.name)).toEqual(['归档主', '工具新', '工作-其他']);
    const gToolTarget = archiveNormals.find((g) => g.name === '工具新')!;
    const gOtherTarget = archiveNormals.find((g) => g.name === '工作-其他')!;
    const extraNormals = (await h.db.groups.where('spaceId').equals(extra).toArray()).filter((g) => g.kind === 'normal');
    expect(extraNormals.map((g) => g.name)).toEqual(['文档新']);
    const gDocTarget = extraNormals[0];
    expect(gDocTarget.icon).toEqual({ kind: 'lucide', value: 'BookOpen' });
    expect(gDocTarget.color).toBe('#123123');

    const ordered = async (gid: string) =>
      (await h.db.entries.where('groupId').equals(gid).toArray()).sort((x, y) => (x.order < y.order ? -1 : 1)).map((e) => e.url);
    expect(await ordered(main.id)).toEqual(['https://temp.com', 'https://d.com']);
    expect(await ordered(gToolTarget.id)).toEqual(['https://tool.com']);
    expect(await ordered(gOtherTarget.id)).toEqual(['https://other.com']);
    expect(await ordered(gDocTarget.id)).toEqual(['https://doc.com']);
    expect((await h.db.entries.get(doc.id))!.spaceId).toBe(extra);
    expect((await h.db.entries.get(tool.id))!.spaceId).toBe(archive.id);
    // 视图切到新建的主目标；lastSpaceId 也指向它
    expect((await h.db.windows.get(1))!.spaceId).toBe(archive.id);
    expect((await h.db.meta.get('lastSpaceId'))!.value).toBe(archive.id);
    // 真实标签顺序：资料（文档新）在前，新建的归档在后
    expect(h.fake.urls(1)).toEqual(['https://doc.com', 'https://temp.com', 'https://d.com', 'https://tool.com', 'https://other.com']);
  });

  it('split 目标为源 Space 本身 / 不存在时抛中文 Error，且不改动数据', async () => {
    const { h, src } = await baseSetup();
    await h.cmd(() => h.engine.updateSpace(src.id, { name: '工作' }));
    const gDoc = await h.cmd(() => h.engine.createGroup(src.id, '文档'));
    await h.fake.userOpen(1, 'https://doc.com');
    await h.settle();
    const doc = (await h.entryByUrl('https://doc.com'))!;
    await h.cmd(() => h.engine.moveEntries([doc.id], gDoc, null));
    const archive = await h.cmd(() => h.engine.createSpace('归档', '📦'));

    await expect(
      h.cmd(() =>
        h.engine.convertSpaceToGroup(src.id, {
          target: { spaceId: archive },
          innerGroups: 'split',
          split: [{ sourceGroupId: gDoc, target: { spaceId: src.id } }],
        }),
      ),
    ).rejects.toThrow('目标 Space 不能是源 Space 本身');
    await expect(
      h.cmd(() =>
        h.engine.convertSpaceToGroup(src.id, {
          target: { spaceId: archive },
          innerGroups: 'split',
          split: [{ sourceGroupId: gDoc, target: { spaceId: 'missing-space' } }],
        }),
      ),
    ).rejects.toThrow('目标 Space 不存在');
    // 主目标新建 + split 目标不存在：报错且不会留下新建的 Space
    await expect(
      h.cmd(() =>
        h.engine.convertSpaceToGroup(src.id, {
          target: { newSpaceName: '新归档' },
          innerGroups: 'split',
          split: [{ sourceGroupId: gDoc, target: { spaceId: 'missing-space' } }],
        }),
      ),
    ).rejects.toThrow('目标 Space 不存在');

    expect(await h.db.spaces.get(src.id)).toBeTruthy();
    expect(await h.db.groups.get(gDoc)).toBeTruthy();
    expect((await h.db.entries.get(doc.id))!.spaceId).toBe(src.id);
    expect((await h.db.entries.get(doc.id))!.groupId).toBe(gDoc);
    expect((await h.db.spaces.toArray()).map((s) => s.name).sort()).toEqual(['工作', '归档'].sort());
    expect((await h.db.groups.where('spaceId').equals(archive).toArray()).filter((g) => g.kind === 'normal')).toHaveLength(0);
    expect((await h.db.windows.get(1))!.spaceId).toBe(src.id);
  });
});

describe('撤销（applyUndo）', () => {
  it('合并分组后撤销：源分组与条目原顺序 / 绑定恢复，目标分组保留', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://u.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    const work = (await h.db.spaces.toArray())[0];
    const target = await h.cmd(() => h.engine.createGroup(work.id, '目标组'));
    const source = await h.cmd(() => h.engine.createGroup(work.id, '源组'));
    await h.fake.userOpen(1, 'https://u1.com');
    await h.fake.userOpen(1, 'https://u2.com');
    await h.settle();
    const u1 = (await h.entryByUrl('https://u1.com'))!;
    const u2 = (await h.entryByUrl('https://u2.com'))!;
    await h.cmd(() => h.engine.moveEntries([u1.id, u2.id], source, null));
    const oldGroup = (await h.db.groups.get(source))!;
    const oldEntries = await h.db.entries.where('groupId').equals(source).toArray();
    const tabsBefore = new Map(oldEntries.map((e) => [e.id, e.tabId]));

    await h.cmd(() => h.engine.mergeGroup(source, target));
    expect(await h.db.groups.get(source)).toBeUndefined();
    expect((await h.db.entries.get(u1.id))!.groupId).toBe(target);

    await h.cmd(() => h.engine.applyUndo({ groups: [oldGroup], entries: oldEntries }));

    expect((await h.db.groups.get(source))!.name).toBe('源组');
    expect((await h.db.groups.get(target))!.name).toBe('目标组');
    const restored = (await h.db.entries.where('groupId').equals(source).toArray()).sort((a, b) => (a.order < b.order ? -1 : 1));
    expect(restored.map((e) => e.url)).toEqual(['https://u1.com', 'https://u2.com']);
    for (const e of restored) {
      expect(e.order).toBe(oldEntries.find((x) => x.id === e.id)!.order);
      expect(e.tabId).toBe(tabsBefore.get(e.id));
    }
    // 目标组只剩原本的条目（这里没有）
    expect(await h.db.entries.where('groupId').equals(target).count()).toBe(0);
    // 真实标签顺序恢复：默认组的 u.com，再是恢复回源组的 u1 / u2
    expect(h.fake.urls(1)).toEqual(['https://u.com', 'https://u1.com', 'https://u2.com']);
    const logs = await h.db.logs.toArray();
    expect(logs.some((l) => l.cat === 'cmd' && l.msg === '撤销上一次操作')).toBe(true);
  });

  it('转分组后撤销：删掉新建分组、恢复源 Space / 分组 / 条目 / 窗口视图 / lastSpaceId', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://home.com', { active: true });
    const h = await installed({ chrome: fake, settings: { spaceSwitchMode: 'keep' } });
    await h.cmd(() => h.engine.boot('install'));
    const target = await h.cmd(() => h.engine.createSpace('目标', '🎯', '#111111'));
    const src = await h.cmd(() => h.engine.createSpace('源', '📦', '#222222'));
    await h.cmd(() => h.engine.switchSpace(1, src, { activate: false }));
    await h.fake.userOpen(1, 'https://s1.com');
    await h.fake.userOpen(1, 'https://s2.com');
    await h.settle();
    const s1 = (await h.entryByUrl('https://s1.com'))!;
    const s2 = (await h.entryByUrl('https://s2.com'))!;
    const g = await h.cmd(() => h.engine.createGroup(src, '文档'));
    await h.cmd(() => h.engine.moveEntries([s2.id], g, null));

    const sourceSpace = (await h.db.spaces.get(src))!;
    const sourceGroups = await h.db.groups.where('spaceId').equals(src).toArray();
    const sourceEntries = await h.db.entries.where('spaceId').equals(src).toArray();
    const sourceViews = await h.db.windows.where('spaceId').equals(src).toArray();
    const beforeSpaceIds = new Set((await h.db.spaces.toArray()).map((x) => x.id));
    const beforeGroupIds = new Set((await h.db.groups.toArray()).map((x) => x.id));
    const prevLastSpace = (await h.db.meta.get('lastSpaceId'))?.value;

    const res = await h.cmd(() =>
      h.engine.convertSpaceToGroup(src, { target: { spaceId: target }, groupName: '并入', innerGroups: 'split', split: [{ sourceGroupId: g, name: '源-文档' }] }),
    );
    expect(res.targetSpaceId).toBe(target);
    expect(await h.db.spaces.get(src)).toBeUndefined();
    expect((await h.db.entries.get(s1.id))!.spaceId).toBe(target);
    expect((await h.db.entries.get(s2.id))!.spaceId).toBe(target);
    expect((await h.db.windows.get(1))!.spaceId).toBe(target);

    const createdGroups = (await h.db.groups.toArray()).filter((x) => !beforeGroupIds.has(x.id)).map((x) => x.id);
    const createdSpaces = (await h.db.spaces.toArray()).filter((x) => !beforeSpaceIds.has(x.id)).map((x) => x.id);
    expect(createdGroups.length).toBeGreaterThan(0);
    await h.cmd(() =>
      h.engine.applyUndo({
        spaces: [sourceSpace],
        groups: sourceGroups,
        entries: sourceEntries,
        windows: sourceViews,
        deleteGroups: createdGroups,
        deleteSpaces: createdSpaces,
        ...(prevLastSpace == null ? { deleteMeta: ['lastSpaceId'] } : { meta: { lastSpaceId: prevLastSpace } }),
      }),
    );

    expect((await h.db.spaces.get(src))?.name).toBe('源');
    expect((await h.db.spaces.get(target))?.name).toBe('目标');
    expect((await h.db.groups.where('spaceId').equals(target).toArray()).filter((x) => x.kind === 'normal')).toHaveLength(0);
    expect((await h.db.groups.get(g))?.spaceId).toBe(src);
    expect((await h.db.entries.get(s1.id))!.spaceId).toBe(src);
    expect((await h.db.entries.get(s2.id))!.groupId).toBe(g);
    expect((await h.db.entries.get(s2.id))!.order).toBe(sourceEntries.find((x) => x.id === s2.id)!.order);
    expect((await h.db.windows.get(1))!.spaceId).toBe(src);
    expect((await h.db.meta.get('lastSpaceId'))?.value).toBe(prevLastSpace);
  });
});
