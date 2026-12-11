// 「固定标签页」界面模式检查。用法：pnpm build && node e2e/uitab.mjs
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { chromium } from 'playwright';

const ext = path.resolve('.output/chrome-mv3');
const exe =
  process.env.CHROMIUM ||
  [1255, 1234, 1169].map((r) => path.join(os.homedir(), `.cache/ms-playwright/chromium-${r}/chrome-linux64/chrome`)).find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (c, m) => (console.log(`${c ? '✓' : '✗'} ${m}`), c || failures++);

const pages = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>页面 ${req.url.replace(/\W/g, '')}</title>hi`);
});
await new Promise((r) => pages.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${pages.address().port}`;
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabspace-uitab-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  executablePath: exe,
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  viewport: { width: 1200, height: 760 },
});

try {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  const extId = new URL(sw.url()).host;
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
  await uiPage.locator('button[title^="个人"]').click();
  await sleep(600);
  await uiPage.locator('button[title^="默认"]').click();
  await sleep(600);
  check((await activeTitle()) === 'tabspace', '在固定标签页里切换 Space 后仍停留在界面标签');

  // 切回纯侧边栏：界面标签被收掉
  await setMode('sidepanel');
  await sleep(800);
  check((await uiTabs()).length === 0, '切回侧边栏模式：固定标签被收掉');
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await ctx.close();
  pages.close();
  fs.rmSync(userDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
