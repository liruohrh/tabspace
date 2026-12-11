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

  check(await panel.getByText('页面 alpha').isVisible(), '列表显示已打开的页面');

  // 搜索
  await panel.getByPlaceholder('搜索所有条目…').fill('gam');
  await sleep(300);
  check(await panel.getByText('页面 gamma').isVisible(), '搜索 “gam” 命中 gamma');
  check(!(await panel.getByText('页面 alpha').isVisible()), '搜索结果不含 alpha');
  await panel.getByPlaceholder('搜索所有条目…').press('Escape');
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
  check(await panel.locator('span[title="单独设置的休眠时间：15 分钟"]').isVisible(), '条目上显示单独休眠时间的图标');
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
  check(await panel.locator('span[title^="共 "]').first().isVisible(), '分组标题显示总数图标（悬停提示“共 N 个条目”）');
  check(await panel.locator('span[title$="个正在运行"]').first().isVisible(), '分组标题显示运行中数量图标');

  // 悬停临时区标题：操作按钮直接显示
  await panel.locator('button:has(span.italic)').first().hover();
  await sleep(200);
  check(await panel.getByTitle('全部移入新分组…').isVisible(), '临时区标题上直接有「全部移入新分组」按钮');
  check(!(await panel.getByTitle('更多').isVisible()), '分组标题上不再有「更多」按钮');
  await panel.screenshot({ path: 'e2e/ui-group-hover.png' });

  // 一键收起 / 展开
  await panel.getByTitle('全部收起').click();
  await sleep(400);
  check(!(await panel.getByText('页面 alpha').isVisible()), '全部收起后条目被隐藏');
  await panel.getByTitle('全部展开').click();
  await sleep(400);
  check(await panel.getByText('页面 alpha').isVisible(), '全部展开后条目重新显示');

  // 新建分组：名称 + 图标 + 颜色
  await panel.getByTitle('菜单').click();
  await panel.locator('[data-menu]').getByText('新建分组').click();
  await panel.getByLabel('名称', { exact: true }).fill('读书');
  await panel.getByRole('button', { name: '📚' }).click();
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
  await row.getByTitle('留下').click();
  await sleep(400);
  const kind = await panel.evaluate(async () => {
    const r = await chrome.runtime.sendMessage({ kind: 'cmd', name: 'exportData', args: [] });
    const e = r.value.entries.find((x) => x.title === '页面 beta');
    return r.value.groups.find((g) => g.id === e.groupId).kind;
  });
  check(kind === 'default', '点 📌 后 beta 进入默认分组');

  // 只有一个 Space 时不显示 Space 栏
  check(!(await panel.getByTitle('新建 Space').isVisible()), '只有一个 Space 时隐藏 Space 栏');

  // ＋ 新标签页 → 进临时区
  const before = (await panel.evaluate(() => chrome.tabs.query({}))).length;
  await panel.getByRole('button', { name: '新标签页' }).click();
  await sleep(500);
  check((await panel.evaluate(() => chrome.tabs.query({}))).length === before + 1, '「＋ 新标签页」打开了一个新标签');

  // 新建 Space（≡ 菜单 → 新建 Space → 图标编辑器），并切换：首次询问弹窗
  await panel.getByTitle('菜单').click();
  await panel.getByText('新建 Space').click();
  await panel.getByLabel('名称', { exact: true }).fill('个人');
  await panel.getByRole('button', { name: '图标' }).click();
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
  await panel.screenshot({ path: 'e2e/ui-top.png' });

  // 再切回：不再询问
  await panel.locator('button[title^="默认"]').click();
  await sleep(500);
  check(!(await panel.getByText('切换 Space 时，当前 Space 已打开的标签怎么处理？').isVisible()), '第二次切换不再询问');

  // 右键菜单：移到分组 / 移到 Space 分开
  await panel.getByText('页面 alpha').click({ button: 'right' });
  await sleep(200);
  check(await panel.getByText('移到 Space').isVisible(), '右键菜单有「移到 Space」');
  await panel.getByText('移到 Space').hover();
  await sleep(200);
  check(await panel.locator('[data-menu]').getByText('个人').isVisible(), '「移到 Space」子菜单列出其他 Space');
  await panel.keyboard.press('Escape');
  await sleep(200);

  // 拖拽 gamma 到 alpha 之前（同组内排序，确实改变顺序）
  const src = panel.getByText('页面 gamma');
  const dst = panel.getByText('页面 alpha');
  await src.dragTo(dst, { targetPosition: { x: 10, y: 2 } });
  await sleep(500);
  const order = await panel.$$eval('span.truncate', (els) => els.map((e) => e.textContent).filter((x) => x?.startsWith('页面')));
  check(order.indexOf('页面 gamma') < order.indexOf('页面 alpha'), '拖拽排序生效：' + order.join(' / '));
  const tabOrder = await sw.evaluate(() => chrome.tabs.query({ windowType: 'normal' }).then((ts) => ts.sort((a, b) => a.index - b.index).map((t) => t.title)));
  check(tabOrder.indexOf('页面 gamma') < tabOrder.indexOf('页面 alpha'), 'Chrome 真实标签顺序跟随：' + tabOrder.join(' / '));
  await panel.screenshot({ path: 'e2e/ui-final.png' });

  // 帮助页
  const help = await ctx.newPage();
  await help.goto(`chrome-extension://${extId}/help.html`);
  check(await help.getByRole('heading', { name: 'tabspace 使用指南' }).isVisible(), '使用帮助页渲染出文档');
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
