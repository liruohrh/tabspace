// 主题检查：侧边栏 ≡ →「外观」切换配色和明暗；设置页的主题卡片；每个主题的浅色 / 深色截图。
// 用法：pnpm build && node e2e/themes.mjs
// 截图输出到 e2e/themes/（不进仓库，用来人工过一遍各主题的样子）
import fs from 'node:fs';
import http from 'node:http';
import { browserKind, launch } from './launch.mjs';

const THEMES = ['indigo', 'graphite', 'aurora', 'sunset'];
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
fs.mkdirSync('e2e/themes', { recursive: true });

try {
  const { sw, extId } = app;
  await sleep(600);
  for (const n of ['docs', 'board', 'mail']) await (await ctx.newPage()).goto(`${base}/${n}`);
  await sleep(500);

  const pp = ctx.waitForEvent('page');
  await sw.evaluate((u) => chrome.windows.create({ type: 'popup', url: u, width: 360, height: 700 }), `chrome-extension://${extId}/sidepanel.html`);
  const panel = await pp;
  await panel.setViewportSize({ width: 360, height: 560 });
  const normalWin = await sw.evaluate(() => chrome.windows.getAll({ windowTypes: ['normal'] }).then((w) => w[0].id));
  await panel.addInitScript((id) => {
    const orig = chrome.windows.getCurrent.bind(chrome.windows);
    chrome.windows.getCurrent = async () => ({ ...(await orig()), id });
  }, normalWin);
  // 预先回答首次询问，免得弹窗挡住
  await panel.evaluate(() => chrome.storage.sync.set({ settings: { linkOpenTarget: 'temp', spaceSwitchMode: 'keep', duplicateAction: 'prompt' } }));
  await panel.reload();
  await sleep(800);

  const root = () => panel.evaluate(() => ({ theme: document.documentElement.dataset.theme, dark: document.documentElement.classList.contains('dark') }));
  const saved = () => panel.evaluate(() => chrome.storage.sync.get('settings').then((r) => ({ theme: r.settings.theme, colorMode: r.settings.colorMode })));

  check((await root()).theme === 'indigo', '默认主题是靛蓝');

  // 通过侧边栏菜单切换：≡ → 外观 → 极光 / 深色
  const pick = async (label) => {
    await panel.getByRole('button', { name: '菜单', exact: true }).click();
    await panel.locator('[data-menu]').getByText('外观').hover();
    await sleep(200);
    await panel.locator('[data-menu]').getByText(label, { exact: true }).click();
    await sleep(700);
  };
  await pick('极光');
  check((await root()).theme === 'aurora' && (await saved()).theme === 'aurora', '菜单切换配色主题：页面立即变化，并保存到设置');
  await pick('深色');
  check((await root()).dark && (await saved()).colorMode === 'dark', '菜单切换为深色');

  // 其他页面（设置页）跟着变；设置页的主题卡片可以切换
  const opt = await ctx.newPage();
  await opt.setViewportSize({ width: 1000, height: 900 });
  await opt.goto(`chrome-extension://${extId}/options.html`);
  await sleep(1200);
  check(await opt.evaluate(() => document.documentElement.dataset.theme === 'aurora' && document.documentElement.classList.contains('dark')), '设置页使用同一个主题');
  await opt.screenshot({ path: 'e2e/themes/options-aurora-dark.png' });
  await opt.getByRole('radio', { name: /暮光/ }).click();
  await opt.getByRole('tab', { name: '浅色' }).click();
  await sleep(900);
  check((await root()).theme === 'sunset' && !(await root()).dark, '在设置页切换后，侧边栏跟着变（暮光 / 浅色）');
  await opt.screenshot({ path: 'e2e/themes/options-sunset-light.png' });

  // 每个主题的浅色 / 深色截图
  for (const theme of THEMES)
    for (const colorMode of ['light', 'dark']) {
      await panel.evaluate((p) => chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, ...p } })), { theme, colorMode });
      await sleep(500);
      const r = await root();
      check(r.theme === theme && r.dark === (colorMode === 'dark'), `${theme} / ${colorMode} 已应用`);
      await panel.getByText('页面 board').click({ button: 'right' });
      await sleep(250);
      await panel.screenshot({ path: `e2e/themes/panel-${theme}-${colorMode}.png` });
      await panel.keyboard.press('Escape');
      await sleep(150);
    }

  // 网页浮层跟随主题：在扩展页面里加载浮层脚本（真实网页需要额外权限），由后台发消息打开
  {
    const host = await ctx.newPage();
    await host.setViewportSize({ width: 900, height: 600 });
    await host.goto(`chrome-extension://${extId}/help.html`);
    await host.evaluate(() => new Promise((r) => document.head.appendChild(Object.assign(document.createElement('script'), { src: '/content-scripts/palette.js', onload: r }))));
    for (const [theme, colorMode] of [['aurora', 'dark'], ['sunset', 'light']]) {
      await panel.evaluate((p) => chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, ...p } })), { theme, colorMode });
      await sleep(300);
      await sw.evaluate(() => chrome.runtime.sendMessage({ kind: 'toggle-palette' }).catch(() => {}));
      await sleep(400);
      await host.keyboard.type('b');
      await sleep(500);
      check(await host.evaluate(() => [...document.documentElement.children].some((e) => e.shadowRoot === null && e.tagName === 'DIV' && e.style.zIndex === '2147483647')), `浮层打开（${theme} / ${colorMode}）`);
      await host.screenshot({ path: `e2e/themes/palette-${theme}-${colorMode}.png` });
      await host.keyboard.press('Escape');
      await sleep(200);
    }
    await host.close();
  }

  // 重新打开页面不闪默认主题：渲染前就已经应用了缓存的主题
  await panel.evaluate(() => chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...r.settings, theme: 'graphite', colorMode: 'dark' } })));
  await sleep(400);
  await panel.reload({ waitUntil: 'domcontentloaded' });
  const early = await panel.evaluate(() => ({ theme: document.documentElement.dataset.theme, dark: document.documentElement.classList.contains('dark') }));
  check(early.theme === 'graphite' && early.dark, '重新打开时立即使用缓存的主题（不闪默认主题）');
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await app.close();
  server.close();
}
console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
