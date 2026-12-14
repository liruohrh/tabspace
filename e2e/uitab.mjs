// 「固定标签页」界面模式检查。用法：pnpm build && node e2e/uitab.mjs
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { browserKind, canDiscard, launch } from './launch.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (c, m) => (console.log(`${c ? '✓' : '✗'} ${m}`), c || failures++);

const pages = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>页面 ${req.url.replace(/\W/g, '')}</title>hi`);
});
await new Promise((r) => pages.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${pages.address().port}`;
const app = await launch({ viewport: { width: 1200, height: 760 } });
const { ctx } = app;
console.log(`浏览器：${browserKind === 'chrome' ? '正式版 Google Chrome' : 'Playwright Chromium'}`);

try {
  const { sw, extId } = app;
  await sleep(600);
  for (const n of ['one', 'two', 'three']) await (await ctx.newPage()).goto(`${base}/${n}`);
  await sleep(300);

  const setMode = (m) =>
    sw.evaluate(async (m) => {
      const got = await chrome.storage.sync.get('settings');
      await chrome.storage.sync.set({ settings: { ...(got.settings ?? {}), uiMode: m } });
    }, m);
  const uiTabs = () =>
    sw.evaluate((id) => chrome.tabs.query({}).then((ts) => ts.filter((t) => (t.url || t.pendingUrl || '').startsWith(`chrome-extension://${id}/sidepanel.html`)).map((t) => ({ windowId: t.windowId, index: t.index, pinned: t.pinned }))), extId);

  // 预先回答首次询问，免得弹窗挡住后面的点击
  await sw.evaluate(async () => {
    const got = await chrome.storage.sync.get('settings');
    await chrome.storage.sync.set({ settings: { ...(got.settings ?? {}), spaceSwitchMode: 'keep', linkOpenTarget: 'temp', duplicateAction: 'prompt' } });
  });
  await setMode('pinnedTab');
  await sleep(800);
  let ui = await uiTabs();
  check(ui.length === 1 && ui[0].pinned && ui[0].index === 0, '切到固定标签页模式：窗口最左边出现固定的 tabspace 标签');

  // 新窗口自动加上
  await sw.evaluate((u) => chrome.windows.create({ url: u }), `${base}/four`);
  await sleep(1000);
  ui = await uiTabs();
  check(ui.length === 2 && ui.every((t) => t.pinned && t.index === 0), '新开的窗口也自动加上固定标签');

  // 界面标签不是条目
  const uiPage = ctx.pages().find((p) => p.url().includes('sidepanel.html?mode=tab'));
  const exported = await uiPage.evaluate(() => chrome.runtime.sendMessage({ kind: 'cmd', name: 'exportData', args: [] }));
  check(!exported.value.entries.some((e) => e.url.includes('sidepanel.html')), '界面标签不会成为条目');
  check(exported.value.entries.some((e) => e.url.endsWith('/two')), '其他页面照常是条目');

  // 标签页模式截图
  await uiPage.bringToFront();
  await sleep(800);
  await uiPage.screenshot({ path: 'e2e/uitab.png' });
  check(await uiPage.getByText('页面 two').isVisible(), '标签页模式下列表正常显示');
  check((await uiPage.title()) === 'tabspace', '界面标签的标题是 tabspace');

  // 在界面标签里切换 Space，不应被带到该 Space 最近用的标签（之前会跳到设置页）
  await uiPage.evaluate(async () => {
    await chrome.runtime.sendMessage({ kind: 'cmd', name: 'createSpace', args: ['个人', '🎮'] });
  });
  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${extId}/options.html`);
  await sleep(500);
  await uiPage.bringToFront();
  await sleep(500);
  const activeTitle = () => sw.evaluate((w) => chrome.tabs.query({ active: true, windowId: w }).then(([t]) => t.title), ui[0].windowId);
  await uiPage.locator('button[aria-label^="个人"]').click();
  await sleep(600);
  await uiPage.locator('button[aria-label^="默认"]').click();
  await sleep(600);
  check((await activeTitle()) === 'tabspace', '在固定标签页里切换 Space 后仍停留在界面标签');

  // 定位当前标签页（固定标签页模式）：停在界面标签上时，切回最近一次内容标签，并把视图切到它所在的 Space、展开分组
  {
    const winId = await uiPage.evaluate(() => chrome.windows.getCurrent().then((w) => w.id));
    const exp = await uiPage.evaluate(() => chrome.runtime.sendMessage({ kind: 'cmd', name: 'exportData', args: [] }));
    const two = exp.value.entries.find((e) => e.url.endsWith('/two'));
    await uiPage.evaluate(async (entryId) => {
      const cmd = (name, ...args) => chrome.runtime.sendMessage({ kind: 'cmd', name, args }).then((r) => r.value);
      const sid = await cmd('createSpace', '定位', '🧭');
      const gid = await cmd('createGroup', sid, '定位组');
      await cmd('moveEntries', [entryId], gid, null);
      await cmd('updateGroup', gid, { collapsed: true });
    }, two.id);
    await sleep(700);
    const twoTab = await uiPage.evaluate((w) => chrome.tabs.query({ windowId: w }).then((ts) => ts.find((t) => (t.url || '').endsWith('/two'))), winId);
    // 先激活内容标签 two（界面标签的 activeTabId 会记住它），再回到界面标签
    await uiPage.evaluate((tabId) => chrome.tabs.update(tabId, { active: true }), twoTab.id);
    await sleep(650);
    await uiPage.bringToFront();
    await sleep(550);
    // 视图切回 默认（此时界面标签在前台；activeTabId 仍是内容标签 two 的 tabId）
    await uiPage.locator('button[aria-label^="默认"]').click();
    await sleep(700);
    // SpaceHeader 的 Space 名称用 BlurSwap 切换：过渡期间新旧两个 span 会同时在 DOM 里，等稳定到只剩一个再断言
    const headerTexts = () => uiPage.evaluate(() => [...document.querySelectorAll('span[data-tip="双击编辑 Space"]')].map((e) => (e.textContent || '').trim()));
    const waitHeader = async (name) => {
      for (let i = 0; i < 40; i++) {
        const arr = await headerTexts();
        if (arr.length === 1 && arr[0] === name) return true;
        await sleep(150);
      }
      return false;
    };
    let beforeOk = false;
    for (let i = 0; i < 30; i++) {
      if ((await waitHeader('默认')) && (await uiPage.getByText('页面 two', { exact: true }).count()) === 0) {
        beforeOk = true;
        break;
      }
      await sleep(150);
    }
    check(beforeOk, '准备：固定标签页模式停在界面标签，视图在「默认」，当前内容标签 two 在折叠的「定位 / 定位组」里');
    await uiPage.locator('button[aria-label="定位当前标签页"]').click();
    let activeAfter = null;
    for (let i = 0; i < 30; i++) {
      const t = await uiPage.evaluate(
        (w) => chrome.tabs.query({ windowId: w, active: true }).then(([x]) => ({ id: x?.id, url: x?.url || x?.pendingUrl || '', title: x?.title })),
        winId,
      );
      if ((t.url || '').endsWith('/two')) {
        activeAfter = t;
        break;
      }
      await sleep(150);
    }
    check(
      !!activeAfter && !activeAfter.url.includes('sidepanel.html'),
      `固定标签页模式点定位：Chrome 激活标签切回最近的内容标签 two（${activeAfter?.url || '未切换'}）`,
    );
    const afterOk = await waitHeader('定位');
    let expanded = null;
    for (let i = 0; i < 30; i++) {
      expanded = await uiPage.locator('button[aria-expanded]').filter({ hasText: '定位组' }).getAttribute('aria-expanded').catch(() => null);
      if (expanded === 'true') break;
      await sleep(150);
    }
    check(afterOk && expanded === 'true', `定位后界面标签的视图切到「定位」，折叠的「定位组」展开（aria-expanded=${expanded}）`);
    for (let i = 0; i < 20 && !(await uiPage.getByText('页面 two', { exact: true }).count()); i++) await sleep(150);
    check((await uiPage.getByText('页面 two', { exact: true }).count()) > 0, '定位后界面标签列表里出现「页面 two」');
    // 返回界面标签（像用户点回固定标签页）后，定位到的条目可见
    await uiPage.bringToFront();
    await sleep(800);
    const activeBack = await uiPage.evaluate((w) => chrome.tabs.query({ windowId: w, active: true }).then(([x]) => ({ url: x?.url || '', pinned: !!x?.pinned })), winId);
    check(activeBack.pinned && activeBack.url.includes('sidepanel.html'), '点回固定标签页后界面标签重新激活');
    check(
      (await uiPage.getByText('页面 two', { exact: true }).isVisible()) && (await uiPage.getByText('定位组', { exact: true }).isVisible()),
      '回到界面标签后定位到的条目和展开的分组可见',
    );
    await uiPage.screenshot({ path: 'e2e/ui-locate-pinnedtab.png' });
    console.log('截图：e2e/ui-locate-pinnedtab.png');
  }

  // 切回纯侧边栏：界面标签被收掉
  await setMode('sidepanel');
  await sleep(800);
  check((await uiTabs()).length === 0, '切回侧边栏模式：固定标签被收掉');
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await app.close();
  pages.close();
}
console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
