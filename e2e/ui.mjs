// 侧边栏界面交互检查：首次询问弹窗、搜索、右键菜单、拖拽。
// 用法：pnpm build && node e2e/ui.mjs
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { browserKind, canDiscard, launch } from './launch.mjs';

const server = http.createServer((req, res) => {
  const name = req.url.replace(/\W/g, '') || 'root';
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>页面 ${name}</title><h1>${name}</h1>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const app = await launch();
const { ctx } = app;
console.log(`浏览器：${browserKind === 'chrome' ? '正式版 Google Chrome' : 'Playwright Chromium'}`);
let failures = 0;
const check = (c, m) => (console.log(`${c ? '✓' : '✗'} ${m}`), c || failures++);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const { sw, extId } = app;
  await sleep(600);
  for (const n of ['alpha', 'beta', 'gamma']) await (await ctx.newPage()).goto(`${base}/${n}`);
  await sleep(500);

  // 侧边栏开在 popup 窗口里（引擎不管理 popup 窗口，面板本身不会成为条目）
  const pp = ctx.waitForEvent('page');
  await sw.evaluate((u) => chrome.windows.create({ type: 'popup', url: u, width: 360, height: 700 }), `chrome-extension://${extId}/sidepanel.html`);
  const panel = await pp;
  await panel.setViewportSize({ width: 360, height: 640 });
  // popup 窗口没有自己的视图，指定它显示普通窗口的 Space：面板里的 windowId 换成普通窗口
  const normalWin = await sw.evaluate(() => chrome.windows.getAll({ windowTypes: ['normal'] }).then((w) => w[0].id));
  await panel.addInitScript((id) => {
    const orig = chrome.windows.getCurrent.bind(chrome.windows);
    chrome.windows.getCurrent = async () => ({ ...(await orig()), id });
  }, normalWin);
  await panel.reload();
  await sleep(800);

  /** 关掉残留的提示条（同 Space 移动/排序现在会弹带「撤销」的 toast，避免遮挡后续断言/截图） */
  const clearToasts = async () => {
    for (let i = 0; i < 6; i++) {
      if (!(await panel.locator('[data-sonner-toast]').count())) return;
      const btn = panel.locator('[data-sonner-toast] [data-close-button]').first();
      if (await btn.count()) await btn.click({ timeout: 1500 }).catch(() => {});
      await sleep(250);
    }
  };

  check(await panel.getByText('页面 alpha').isVisible(), '列表显示已打开的页面');

  // 后台可能正在弹「首次询问」（链接新开的标签放哪已移除，这里兜底其他首次询问）：对话框是模态的，先关掉再操作列表
  await sleep(300);
  if (await panel.getByRole('dialog').isVisible()) {
    console.log('  （关掉首次询问：' + (await panel.getByRole('dialog').getByRole('heading').innerText()) + '）');
    await panel.keyboard.press('Escape');
    await sleep(300);
  }

  // 搜索
  await panel.getByPlaceholder('搜索 Space、分组、条目…').fill('gam');
  await sleep(300);
  check(await panel.getByText('页面 gamma').isVisible(), '搜索 “gam” 命中 gamma');
  check(!(await panel.getByText('页面 alpha').isVisible()), '搜索结果不含 alpha');
  await panel.getByPlaceholder('搜索 Space、分组、条目…').press('Escape');
  await sleep(200);

  // 右键菜单
  await panel.getByText('页面 beta').click({ button: 'right' });
  await sleep(200);
  check(await panel.getByText('保活此域名').isVisible(), '右键菜单出现“保活此域名”');
  await panel.screenshot({ path: 'e2e/ui-menu.png' });
  // 单独设置休眠时间
  await panel.locator('[data-menu]').getByText('休眠时间').hover();
  await sleep(200);
  await panel.locator('[data-menu]').getByText('15 分钟').click();
  await sleep(400);
  const dm = await panel.evaluate(() => chrome.runtime.sendMessage({ kind: 'cmd', name: 'exportData', args: [] }).then((r) => r.value.entries.find((e) => e.title === '页面 beta').discardMinutes));
  check(dm === 15, '右键「休眠时间 → 15 分钟」保存到条目');
  await panel.mouse.move(5, 630);
  await sleep(200);
  check(await panel.locator('[data-tip="单独设置的休眠时间：15 分钟"]').isVisible(), '条目上显示单独休眠时间的图标');
  await panel.keyboard.press('Escape');

  // 分组 / 临时区的右键菜单里没有「新建分组」
  await panel.locator('button:has(span.italic)').first().click({ button: 'right' });
  await sleep(200);
  check(!(await panel.locator('[data-menu]').getByText('新建分组').isVisible()), '临时区右键菜单里没有「新建分组」');
  check(await panel.locator('[data-menu]').getByText('全部移到默认分组').isVisible(), '临时区右键菜单有「全部移到默认分组」');
  await panel.keyboard.press('Escape');
  await sleep(200);

  // 数量用图标 + 提示（悬停时让位给操作按钮，所以先把鼠标移开）
  await panel.mouse.move(5, 630);
  await sleep(200);
  check(await panel.locator('[data-tip^="共 "]').first().isVisible(), '分组标题显示总数图标（悬停提示“共 N 个条目”）');
  check(await panel.locator('[data-tip$="个正在运行"]').first().isVisible(), '分组标题显示运行中数量图标');

  // 悬停临时区标题：操作按钮直接显示
  await panel.locator('button:has(span.italic)').first().hover();
  await sleep(200);
  check(await panel.getByRole('button', { name: '全部移入新分组…' }).isVisible(), '临时区标题上直接有「全部移入新分组」按钮');
  check(!(await panel.getByRole('button', { name: '更多', exact: true }).isVisible()), '分组标题上不再有「更多」按钮');
  await panel.screenshot({ path: 'e2e/ui-group-hover.png' });

  // 一键收起 / 展开
  await panel.getByRole('button', { name: '全部收起' }).click();
  await sleep(400);
  check(!(await panel.getByText('页面 alpha').isVisible()), '全部收起后条目被隐藏');
  await panel.getByRole('button', { name: '全部展开' }).click();
  await sleep(400);
  check(await panel.getByText('页面 alpha').isVisible(), '全部展开后条目重新显示');

  // 新建分组：名称 + 图标 + 颜色
  await panel.getByRole('button', { name: '菜单', exact: true }).click();
  await panel.locator('[data-menu]').getByText('新建分组').click();
  await panel.getByLabel('名称', { exact: true }).fill('读书');
  // 图标搜索
  await panel.getByLabel('搜索图标').fill('读书');
  const results = panel.getByTestId('icon-search-results');
  check(await results.getByRole('button', { name: '📚' }).isVisible(), '搜索「读书」能找到 📚');
  check(!(await results.getByRole('button', { name: '🎮' }).isVisible()), '搜索结果里没有不相关的图标');
  await results.getByRole('button', { name: '📚' }).click();
  await panel.getByRole('button', { name: '#10b981' }).click();
  await panel.screenshot({ path: 'e2e/ui-group-editor.png' });
  await panel.getByRole('button', { name: '确定' }).click();
  await sleep(400);
  const g = await panel.evaluate(() => chrome.runtime.sendMessage({ kind: 'cmd', name: 'exportData', args: [] }).then((r) => r.value.groups.find((x) => x.name === '读书')));
  check(g?.icon?.value === '📚' && g.color === '#10b981', '新建分组保存了图标和颜色');
  check(await panel.locator('button:has-text("读书")').getByText('📚').isVisible(), '分组标题显示图标');

  // 📌留下（hover 按钮）
  const row = panel.locator('div[title^="页面 beta"]');
  await row.hover();
  await row.getByRole('button', { name: '留下' }).click();
  await sleep(400);
  const kind = await panel.evaluate(async () => {
    const r = await chrome.runtime.sendMessage({ kind: 'cmd', name: 'exportData', args: [] });
    const e = r.value.entries.find((x) => x.title === '页面 beta');
    return r.value.groups.find((g) => g.id === e.groupId).kind;
  });
  check(kind === 'default', '点 📌 后 beta 进入默认分组');

  // 只有一个 Space 时不显示 Space 栏
  check(!(await panel.getByRole('button', { name: '新建 Space' }).isVisible()), '只有一个 Space 时隐藏 Space 栏');

  // ＋ 新标签页 → 进临时区
  const before = (await panel.evaluate(() => chrome.tabs.query({}))).length;
  check(!(await panel.getByRole('button', { name: '新标签页' }).isVisible()), '列表里不再有单独一行的「＋ 新标签页」');
  await panel.locator('button:has(span.italic)').first().hover();
  await panel.locator('[aria-label="在此分组新开标签页"]').first().click();
  await sleep(500);
  check((await panel.evaluate(() => chrome.tabs.query({}))).length === before + 1, '临时区标题上的 ＋ 打开了一个新标签');
  // 标题行统计（本 Space；悬停提示里有全部 Space 的合计）
  await panel.mouse.move(5, 630);
  check(await panel.locator('[data-tip^="本 Space 共 "]').isVisible(), 'Space 标题行显示总条目数');
  check(await panel.locator('[data-tip*="个正在运行（全部 Space"]').isVisible(), 'Space 标题行显示运行中数量');
  check(await panel.locator('[data-tip*="个休眠中（全部 Space"]').isVisible(), 'Space 标题行显示休眠中数量');

  // 新建 Space（≡ 菜单 → 新建 Space → 图标编辑器），并切换：首次询问弹窗
  await panel.getByRole('button', { name: '菜单', exact: true }).click();
  await panel.getByText('新建 Space').click();
  // 预填的图标和已有 Space（默认 🏠）不同
  const preset = (await panel.getByTestId('icon-preview').innerText()).trim();
  check(preset && preset !== '🏠', `新建 Space 预填的图标（${preset}）和已有 Space 的 🏠 不同`);
  await panel.getByLabel('名称', { exact: true }).fill('个人');
  await panel.getByRole('tab', { name: '图标' }).click();
  await panel.getByTitle('Gamepad2').click();
  await panel.getByRole('button', { name: '#ec4899' }).click();
  await panel.screenshot({ path: 'e2e/ui-space-editor.png' });
  await panel.getByRole('button', { name: '确定' }).click();
  await sleep(400);
  check(await panel.getByText('切换 Space 时，当前 Space 已打开的标签怎么处理？').isVisible(), '首次切换 Space 弹出首次询问');
  await panel.screenshot({ path: 'e2e/ui-firstask.png' });
  await panel.getByText('保持打开，只切换侧边栏').click();
  await sleep(600);
  check(await panel.getByText('个人').first().isVisible(), '已切换到新 Space（顶部胶囊显示名字）');
  const mode = await panel.evaluate(() => chrome.storage.sync.get('settings').then((r) => r.settings.spaceSwitchMode));
  check(mode === 'keep', '选择被保存为设置');
  const icon = await panel.evaluate(() => chrome.runtime.sendMessage({ kind: 'cmd', name: 'exportData', args: [] }).then((r) => r.value.spaces.find((s) => s.name === '个人').icon));
  check(icon?.kind === 'lucide' && icon.value === 'Gamepad2', 'Space 图标保存为内置 SVG 图标');
  await panel.mouse.move(5, 630);
  await panel.screenshot({ path: 'e2e/ui-top.png' });

  // 再切回：不再询问
  await panel.locator('button[aria-label^="默认"]').click();
  await sleep(500);
  check(!(await panel.getByText('切换 Space 时，当前 Space 已打开的标签怎么处理？').isVisible()), '第二次切换不再询问');

  // Space 栏：非当前 Space 默认显示「图标 + 名字」，当前 Space 只显示图标
  // 只看名字标签（emoji 图标本身也是文字，不能直接取整个按钮的文字）
  const barText = async (name) => {
    const label = panel.locator(`button[aria-label^="${name}"]`).first().locator('span.truncate');
    return (await label.count()) ? (await label.innerText()).trim() : '';
  };
  check((await barText('个人')) === '个人', 'Space 栏默认显示图标 + 名字');
  check((await barText('默认')) === '', '当前 Space 在 Space 栏只显示图标');
  const setLabel = (v) => panel.evaluate((v) => chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, spaceBarLabel: v } })), v);
  await setLabel('initial');
  await sleep(300);
  check((await barText('个人')) === '个', 'Space 栏可设为图标 + 第一个字');
  await setLabel('none');
  await sleep(300);
  check((await barText('个人')) === '', 'Space 栏可设为只显示图标');
  await setLabel('name');
  await sleep(300);

  // 右键菜单：旧的「移到分组 / 移到 Space」子菜单合并成「移动…」+ 带搜索的选择器
  await panel.getByText('页面 alpha').click({ button: 'right' });
  await sleep(200);
  check(await panel.locator('[data-menu]').getByText('移动…', { exact: true }).isVisible(), '右键菜单有「移动…」');
  check((await panel.locator('[data-menu]').getByText('移到 Space', { exact: true }).count()) === 0, '右键菜单不再有「移到 Space」子菜单');
  await sleep(200); // 右键菜单 250ms 防误触
  await panel.locator('[data-menu]').getByText('移动…', { exact: true }).click();
  const picker = panel.locator('[data-move-picker]');
  await picker.waitFor({ state: 'visible', timeout: 3000 });
  check(await panel.getByLabel('搜索目标 Space 或分组').isVisible(), '「移动…」打开带搜索框的选择器');
  check(await picker.locator('[data-move-kind="space"][aria-disabled="true"]').isVisible(), '选择器里当前 Space 标题不可选');
  check((await picker.locator('[data-move-option][data-move-kind="space"]').filter({ hasText: '移到这个 Space' }).count()) > 0, '选择器列出其他 Space（移到这个 Space）');
  await panel.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
  await sleep(200);

  const titles = () => panel.$$eval('span.truncate', (els) => els.map((e) => e.textContent).filter((x) => x?.startsWith('页面')));
  const tabTitles = () => sw.evaluate(() => chrome.tabs.query({ windowType: 'normal' }).then((ts) => ts.sort((a, b) => a.index - b.index).map((t) => t.title)));

  // 默认（不用虚拟滚动）：dnd-kit，用逐步移动的鼠标拖（它靠指针事件，不是原生拖放）
  const dragKit = async (from, to, dy) => {
    const a = await panel.getByText(from).boundingBox();
    const b = await panel.getByText(to).boundingBox();
    await panel.mouse.move(a.x + 10, a.y + a.height / 2);
    await panel.mouse.down();
    await panel.mouse.move(a.x + 10, a.y + a.height / 2 + (dy > 0 ? 8 : -8), { steps: 4 });
    await panel.mouse.move(b.x + 10, b.y + b.height / 2 + dy, { steps: 12 });
    await sleep(150);
    await panel.mouse.up();
    await sleep(600);
  };
  await dragKit('页面 gamma', '页面 alpha', -4);
  let order = await titles();
  check(order.indexOf('页面 gamma') < order.indexOf('页面 alpha'), '拖拽（dnd-kit）排序生效：' + order.join(' / '));
  let tabOrder = await tabTitles();
  check(tabOrder.indexOf('页面 gamma') < tabOrder.indexOf('页面 alpha'), 'Chrome 真实标签顺序跟随：' + tabOrder.join(' / '));
  // 拖到默认分组里
  await dragKit('页面 alpha', '页面 beta', 4);
  const alphaGroup = await panel.evaluate(() =>
    chrome.runtime.sendMessage({ kind: 'cmd', name: 'exportData', args: [] }).then((r) => {
      const e = r.value.entries.find((x) => x.title === '页面 alpha');
      return r.value.groups.find((g) => g.id === e.groupId).kind;
    }),
  );
  check(alphaGroup === 'default', '拖拽（dnd-kit）跨分组：alpha 进入默认分组');
  await clearToasts();

  // 拖到顶部 Space 图标上 → 跨 Space 移动现在先弹确认
  {
    const src = await panel.getByText('页面 beta').boundingBox();
    const dst = await panel.locator('button[aria-label^="个人"]').boundingBox();
    await panel.mouse.move(src.x + 10, src.y + src.height / 2);
    await panel.mouse.down();
    await panel.mouse.move(src.x + 10, src.y + src.height / 2 - 8, { steps: 4 });
    await panel.mouse.move(dst.x + dst.width / 2, dst.y + dst.height / 2, { steps: 15 });
    await sleep(150);
    await panel.mouse.up();
    const dlg = panel.getByRole('dialog');
    await dlg.waitFor({ state: 'visible', timeout: 4000 });
    check((await dlg.getByRole('heading').innerText()).includes('把 1 个条目移到「个人」？'), '拖到其他 Space 图标先弹确认弹窗');
    await dlg.getByRole('button', { name: '确定', exact: true }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 4000 });
    await sleep(700);
    const sp = await panel.evaluate(() =>
      chrome.runtime.sendMessage({ kind: 'cmd', name: 'exportData', args: [] }).then((r) => {
        const e = r.value.entries.find((x) => x.title === '页面 beta');
        return r.value.spaces.find((s) => s.id === e.spaceId).name;
      }),
    );
    check(sp === '个人', '拖拽（dnd-kit）到 Space 图标：确认后 beta 移到「个人」');
    await clearToasts();
  }

  // 虚拟滚动模式：原生拖放
  await panel.evaluate(async () => {
    const got = await chrome.storage.sync.get('settings');
    await chrome.storage.sync.set({ settings: { ...(got.settings ?? {}), virtualList: true } });
  });
  await sleep(500);
  await panel.getByText('页面 alpha').dragTo(panel.getByText('页面 gamma'), { targetPosition: { x: 10, y: 2 } });
  await sleep(600);
  order = await titles();
  check(order.indexOf('页面 alpha') < order.indexOf('页面 gamma'), '虚拟滚动模式下原生拖拽排序生效：' + order.join(' / '));
  await clearToasts();
  await panel.screenshot({ path: 'e2e/ui-final.png' });

  // Space 栏放不下时能滚动：鼠标只有竖直滚轮，也要能横向滚；滚动时不要顺手切换 Space
  await panel.evaluate(async () => {
    const cmd = (name, args) => chrome.runtime.sendMessage({ kind: 'cmd', name, args });
    for (const n of ['工作项目 A', '工作项目 B', '阅读收藏', '影音娱乐', '学习资料']) await cmd('createSpace', [n, '📁']);
  });
  await sleep(600);
  const barBox = await panel.getByTestId('space-bar').boundingBox();
  const barState = () =>
    panel.evaluate(() => {
      const el = document.querySelector('[data-testid="space-bar"]');
      return { left: el.scrollLeft, overflow: el.scrollWidth > el.clientWidth, width: el.clientWidth };
    });
  const resetBar = () => panel.evaluate(() => (document.querySelector('[data-testid="space-bar"]').scrollLeft = 0));
  // Space 栏里当前 Space 的按钮带 aria-current
  const currentSpace = () => panel.evaluate(() => document.querySelector('[data-testid="space-bar"] button[aria-current="true"]')?.getAttribute('aria-label').split('（')[0] ?? '');
  const bs = await barState();
  check(bs.overflow, `Space 多到栏里放不下（可见 ${bs.width}px）`);
  check((await currentSpace()) === '默认', 'Space 栏溢出时当前 Space 仍是「默认」');
  await panel.mouse.move(barBox.x + barBox.width / 2, barBox.y + barBox.height / 2);
  // 鼠标只有竖直滚轮
  await panel.mouse.wheel(0, 240);
  await sleep(400);
  const bs2 = await barState();
  check(bs2.left > 0, `竖直滚轮把 Space 栏横向滚动（0 → ${Math.round(bs2.left)}）`);
  check((await currentSpace()) === '默认', '滚 Space 栏不会顺带切换 Space');
  // macOS 上慢转一格滚轮 deltaY 可能只有几像素，离散的刻度也要滚得动
  await resetBar();
  for (let i = 0; i < 3; i++) {
    await panel.mouse.wheel(0, 4);
    await sleep(100);
  }
  const bs3 = await barState();
  check(bs3.left >= 100, `小刻度的滚轮也能滚 Space 栏（3 格 → ${Math.round(bs3.left)}px）`);
  check((await currentSpace()) === '默认', '小刻度滚动也不会切换 Space');
  // 触控板左右滑
  await resetBar();
  await panel.mouse.wheel(120, 0);
  await sleep(400);
  const bs4 = await barState();
  check(bs4.left > 0, `触控板左右滑也滚 Space 栏（0 → ${Math.round(bs4.left)}）`);
  check((await currentSpace()) === '默认', '左右滑 Space 栏只滚动、不切换 Space');
  await panel.screenshot({ path: 'e2e/ui-spacebar-scroll.png' });

  // 固定布局：只显示固定的 Space，右侧「更多」可以搜索、切换、开关固定
  const setSettings = (patch) =>
    panel.evaluate((p) => chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, ...p } })), patch);
  const headerSpace = () => panel.locator('span[data-tip="双击编辑 Space"]').innerText();
  await panel.evaluate(async () => {
    const cmd = (name, args) => chrome.runtime.sendMessage({ kind: 'cmd', name, args });
    const spaces = (await cmd('exportData', [])).value.spaces;
    for (const n of ['阅读收藏', '影音娱乐', '学习资料', '工作项目 A', '工作项目 B']) await cmd('updateSpace', [spaces.find((s) => s.name === n).id, { pinned: true }]);
  });
  await setSettings({ spaceBarLayout: 'fixed', spaceBarFixedMax: 5 });
  await sleep(500);
  const fixedBox = await panel.getByTestId('space-bar').boundingBox();
  check((await panel.locator('[data-testid="space-bar"] [data-space-id]').count()) === 5, '固定布局只显示固定的 5 个 Space');
  check(fixedBox.height > 60, `固定布局是多行网格（${Math.round(fixedBox.height)}px 高）`);
  check((await headerSpace()) === '默认' && !(await panel.locator('[data-testid="space-bar"] [aria-current="true"]').count()), '没固定的当前 Space 不占栏里的位置');
  await panel.mouse.move(5, 630);
  await sleep(250);
  await panel.screenshot({ path: 'e2e/ui-spacebar-grid.png' });
  await panel.getByRole('button', { name: '所有 Space（搜索、固定、新建）' }).click();
  await sleep(300);
  const pop = panel.locator('[data-slot="popover-content"]');
  check(await pop.getByPlaceholder('搜索 Space…').isVisible(), '「更多」面板可以搜索 Space');
  await pop.getByPlaceholder('搜索 Space…').fill('影音');
  await sleep(300);
  check((await pop.locator('[data-space-id]').count()) === 1, '「更多」里按名字过滤 Space');
  await pop.locator('[data-space-id]').first().locator('button').first().click();
  await sleep(800);
  check((await headerSpace()) === '影音娱乐', '从「更多」里切换 Space');
  await panel.getByRole('button', { name: '所有 Space（搜索、固定、新建）' }).click();
  await sleep(300);
  const pop2 = panel.locator('[data-slot="popover-content"]');
  await pop2.locator('[data-space-id]').filter({ hasText: '影音娱乐' }).getByRole('button', { name: '取消固定' }).click();
  await sleep(500);
  check((await panel.locator('[data-testid="space-bar"] [data-space-id]').count()) === 4, '「更多」里取消固定后栏里少一个');
  // 切回默认并恢复滚动布局
  await pop2.locator('[data-space-id]').filter({ hasText: '默认' }).locator('button').first().click();
  await sleep(800);
  check((await headerSpace()) === '默认', '从「更多」切回默认 Space');
  await setSettings({ spaceBarLayout: 'scroll' });
  await sleep(400);
  check((await panel.locator('[data-testid="space-bar"] [data-space-id]').count()) === 7, '滚动布局显示全部 7 个 Space');

  // Space 按名称排序（中文按拼音）
  await setSettings({ spaceSort: 'name' });
  await sleep(400);
  const nameOrder = await panel.$$eval('[data-testid="space-bar"] [data-space-id]', (els) => els.map((el) => el.getAttribute('aria-label').split('（')[0]));
  check(nameOrder[0] === '个人' && nameOrder.at(-1) === '阅读收藏', `Space 栏按名称排序（${nameOrder.join(' / ')}）`);
  await setSettings({ spaceSort: 'custom' });
  await sleep(400);

  // 分组按名称排序：临时区、默认分组位置不变，只排普通分组
  await panel.evaluate(async () => {
    const cmd = (name, args) => chrome.runtime.sendMessage({ kind: 'cmd', name, args });
    const def = (await cmd('exportData', [])).value.spaces.find((s) => s.name === '默认');
    await cmd('createGroup', [def.id, '乙组']);
    await cmd('createGroup', [def.id, '甲组']);
  });
  await setSettings({ groupSort: 'name' });
  await sleep(500);
  const groupNames = await panel.$$eval('button[aria-expanded] span.truncate', (els) => els.map((e) => e.textContent));
  check(groupNames.slice(0, 2).join(',') === '临时,默认' && groupNames.slice(2).join(',') === '读书,甲组,乙组', `分组按名称排序（${groupNames.join(' / ')}）`);
  await setSettings({ groupSort: 'custom' });
  await sleep(400);

  // 搜索：Space、分组、标签页一起搜，结果按 Space > 分组 > 标签页
  await panel.evaluate(async () => {
    const cmd = (name, args) => chrome.runtime.sendMessage({ kind: 'cmd', name, args });
    const spaceId = await cmd('createSpace', ['页面', '📄']);
    const def = (await cmd('exportData', [])).value.spaces.find((s) => s.name === '默认');
    await cmd('createGroup', [def.id, '页面']);
    await cmd('switchSpace', [(await chrome.windows.getCurrent()).id, spaceId, { activate: false }]);
  });
  await sleep(800);
  const searchBox = panel.getByPlaceholder('搜索 Space、分组、条目…');
  const kinds = () => panel.$$eval('[data-search-kind]', (els) => els.map((e) => e.dataset.searchKind));
  await searchBox.fill('页面');
  await sleep(300);
  const searchKinds = await kinds();
  check(searchKinds[0] === 'space' && searchKinds[1] === 'group' && searchKinds[2] === 'entry', `搜索结果按 Space > 分组 > 标签页排序（${searchKinds.join(' / ')}）`);
  await panel.screenshot({ path: 'e2e/ui-search-all.png' });
  await panel.locator('[data-search-kind="group"]').first().click();
  await sleep(1000);
  check((await headerSpace()) === '默认', '点分组结果会切到它所在的 Space');
  check(await panel.getByText('页面').first().isVisible(), '分组结果跳到分组');
  await searchBox.fill('页面');
  await sleep(300);
  await panel.locator('[data-search-kind="space"]').first().click();
  await sleep(800);
  check((await headerSpace()) === '页面', '点 Space 结果切到该 Space');
  await setSettings({ spaceSort: 'custom', groupSort: 'custom', entrySort: 'custom', spaceBarLayout: 'scroll' });

  // 帮助页
  const help = await ctx.newPage();
  await help.goto(`chrome-extension://${extId}/help.html`);
  check(await help.getByRole('heading', { name: 'tabspace 使用指南' }).isVisible(), '使用帮助页渲染出文档');
  await help.setViewportSize({ width: 900, height: 900 });
  const helpToc = help.locator('nav.help-toc');
  check(await helpToc.isVisible(), '帮助页显示左侧大纲');
  check((await helpToc.locator('a').count()) >= 13, `大纲列出二级和三级标题（${await helpToc.locator('a').count()} 项）`);
  const helpCurrent = async () => (await helpToc.locator('a[aria-current="true"]').getAttribute('aria-label')) ?? '';
  await help.evaluate(() => window.scrollTo(0, 1200));
  await sleep(300);
  const helpTocBox = await helpToc.boundingBox();
  check(!!helpTocBox && Math.abs(helpTocBox.y - 40) < 2, `滚动帮助文档时大纲吸顶（y=${helpTocBox?.y}）`);
  check((await helpToc.locator('a[aria-current="true"]').count()) === 1, '帮助页当前章节有高亮');
  await helpToc.locator('a').last().click();
  // 帮助文档很长，平滑滚动要几秒才到底；等滚动停下再断言
  for (let i = 0; i < 40 && !(await help.evaluate(() => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2)); i++) await sleep(200);
  await sleep(300);
  check((await helpCurrent()) === '常见问题', `点击大纲最后一项高亮它（${await helpCurrent()}）`);
  await help.evaluate(() => window.scrollTo(0, 0));
  await sleep(300);
  check((await helpCurrent()) === '核心概念', `滚回顶部高亮大纲第一项（${await helpCurrent()}）`);
  await help.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await sleep(300);
  check((await helpCurrent()) === '常见问题', `滚到底部高亮大纲最后一项（${await helpCurrent()}）`);
  await help.evaluate(() => window.scrollTo(0, 0));
  await help.setViewportSize({ width: 520, height: 640 });
  const narrowHelpToc = await helpToc.boundingBox();
  check(!!narrowHelpToc && narrowHelpToc.width <= 50, `窄窗口帮助大纲收成序号栏（宽 ${narrowHelpToc?.width}）`);
  await help.setViewportSize({ width: 900, height: 900 });
  await help.screenshot({ path: 'e2e/help.png' });
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await app.close();
  server.close();
}
console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
