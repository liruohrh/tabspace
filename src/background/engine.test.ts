import { describe, expect, it } from 'vitest';
import { searchIcons } from '../core/autoStyle';
import { NO_TAB } from '../core/model';
import { parseOneTabHtmlForTest, readFixture } from '../test/fixtures';
import { FakeChrome, makeHarness } from '../test/harness';

async function installed(opts: Parameters<typeof makeHarness>[0] = {}) {
  const fake = opts.chrome ?? new FakeChrome();
  const h = await makeHarness({ ...opts, chrome: fake });
  return h;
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
  async function setup() {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://kept.com', { active: true });
    const h = await installed({ chrome: fake });
    await h.cmd(() => h.engine.boot('install'));
    return h;
  }

  it('Ctrl+T 新开的标签进临时区；在原生栏关闭临时标签 → 移除（进最近移除）', async () => {
    const h = await setup();
    const t = await h.fake.userOpen(1, 'https://temp.com');
    await h.settle();
    const e = (await h.entryByUrl('https://temp.com'))!;
    expect((await h.db.groups.get(e.groupId))!.kind).toBe('temp');
    h.fake.closeTab(t.id!, false);
    await h.settle();
    expect(await h.entryByUrl('https://temp.com')).toBeUndefined();
    expect((await h.db.removed.get(e.id))!.reason).toBe('external');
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
    const w1 = (await h.entryByUrl('https://work1.com'))!;
    expect(w1.tabId).toBe(NO_TAB);
    expect(w1.wasOpen).toBe(true);
    const nt = (await h.entryByUrl('chrome://newtab/'))!;
    expect(nt.spaceId).toBe(personal);

    await h.cmd(() => h.engine.switchSpace(1, work));
    expect(h.fake.urls(1).sort()).toEqual(['https://work1.com', 'https://work2.com']);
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

  it('keep 模式：只切换视图，标签不动', async () => {
    const { h, personal } = await setup('keep');
    await h.cmd(() => h.engine.switchSpace(1, personal));
    expect(h.fake.urls(1)).toEqual(['https://work1.com', 'https://work2.com']);
    expect((await h.db.windows.get(1))!.spaceId).toBe(personal);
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
  it('闲置超时先休眠后关闭；保活跳过', async () => {
    const fake = new FakeChrome();
    fake.seedTab(1, 'https://active.com', { active: true });
    fake.seedTab(1, 'https://idle.com');
    fake.seedTab(1, 'https://music.example.com');
    const h = await installed({
      chrome: fake,
      settings: { keepAliveRules: ['example.com'], autoDiscard: { enabled: true, minutes: 10 }, autoClose: { enabled: true, hours: 2 } },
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
      settings: { keepAliveRules: ['example.com'], autoDiscard: { enabled: true, minutes: 10 }, autoClose: { enabled: true, hours: 2 } },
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
