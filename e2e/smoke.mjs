// 端到端冒烟测试：在真实 Chromium 中加载扩展，验证关闭≠移除、留下、Space 切换、截图。
// 用法：pnpm build && node e2e/smoke.mjs（E2E_BROWSER=chromium 改用 Playwright 的 Chromium）
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { browserKind, canDiscard, launch } from './launch.mjs';


const server = http.createServer((req, res) => {
  const name = req.url.replace(/\W/g, '') || 'root';
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>页面 ${name}</title><h1>${name}</h1><a id="link" href="/child-of-${name}" target="_blank">child</a>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await launch({ viewport: { width: 1200, height: 800 } });
const { ctx } = app;
console.log(`浏览器：${browserKind === 'chrome' ? '正式版 Google Chrome' : 'Playwright Chromium'}`);

let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const { sw, extId } = app;
  const swErrors = [];
  const watchSw = (w) => w.on('console', (m) => m.type() === 'error' && swErrors.push(m.text()));
  watchSw(sw);
  ctx.on('serviceworker', (w) => {
    console.log('  (service worker 重新启动)');
    watchSw(w);
  });
  await sleep(800);

  // 扩展页面：用来调用后台命令、读数据
  // 控制页开在 popup 窗口里：引擎只管理普通窗口，所以 Space 切换不会把它关掉
  const ctlP = ctx.waitForEvent('page');
  await sw.evaluate((u) => chrome.windows.create({ type: 'popup', url: u }), `chrome-extension://${extId}/options.html`);
  const ctl = await ctlP;
  await ctl.waitForLoadState();
  const cmd = (name, ...args) =>
    ctl.evaluate(([n, a]) => chrome.runtime.sendMessage({ kind: 'cmd', name: n, args: a }), [name, args]).then((r) => {
      if (!r?.ok) throw new Error(`${name}: ${r?.error}`);
      return r.value;
    });
  const data = () => cmd('exportData');
  const findEntry = async (frag) => (await data()).entries.find((e) => e.url.includes(frag));
  const groupKind = async (e) => (await data()).groups.find((g) => g.id === e.groupId)?.kind;
  const liveUrls = () => ctl.evaluate(() => chrome.tabs.query({}).then((ts) => ts.map((t) => t.url || t.pendingUrl)));
  const activeUrl = () => ctl.evaluate(() => chrome.tabs.query({}).then((ts) => ts.find((t) => t.active)?.url || ''));
  const winId = await sw.evaluate(() => chrome.windows.getAll({ windowTypes: ['normal'] }).then((ws) => ws[0].id));

  // 1. 新开的标签进临时区
  const a = await ctx.newPage();
  await a.goto(`${base}/a`);
  const b = await ctx.newPage();
  await b.goto(`${base}/b`);
  await sleep(500);
  let ea = await findEntry('/a');
  check(ea && (await groupKind(ea)) === 'temp', '新开的标签进入临时区');

  // 2. 留下 → 默认分组；之后在插件外关闭 → 条目保留
  await cmd('keepEntries', [ea.id]);
  ea = await findEntry('/a');
  check((await groupKind(ea)) === 'default', '📌留下后进入默认分组');
  await a.close();
  await sleep(500);
  const exported = await data();
  const eaClosed = exported.entries.find((e) => e.id === ea.id);
  check(!!eaClosed, '在插件外关闭分组标签：条目仍在');
  check(!(await liveUrls()).some((u) => u.endsWith('/a')), '真实标签已关闭');

  // 3. 临时标签在插件外关闭 → 默认保留条目；设为移除后可在「最近移除」恢复
  const eb = await findEntry('/b');
  await b.close();
  await sleep(500);
  check(!!(await findEntry('/b')), '在插件外关闭临时标签：默认保留条目');
  await sw.evaluate(async () => {
    const got = await chrome.storage.sync.get('settings');
    await chrome.storage.sync.set({ settings: { ...(got.settings ?? {}), externalCloseTemp: 'remove' } });
  });
  const c = await ctx.newPage();
  await c.goto(`${base}/c`);
  await sleep(500);
  const ec = await findEntry('/c');
  await c.close();
  await sleep(500);
  check(!(await findEntry('/c')), '临时区关闭设为移除时：在插件外关闭临时标签 → 移除');
  await cmd('restoreRemoved', [ec.id]);
  check(!!(await findEntry('/c')), '「最近移除」可以恢复');

  // 4. 在插件里重新打开已关闭条目：同一条目，无重复
  await cmd('openEntry', ea.id, winId);
  await sleep(800);
  const all = (await data()).entries.filter((e) => e.url.endsWith('/a'));
  check(all.length === 1, '重新打开后没有产生重复条目');
  check((await liveUrls()).some((u) => u.endsWith('/a')), '重新打开了真实标签');

  // 5. Space 切换（关闭模式）
  await ctl.evaluate(async () => {
    const got = await chrome.storage.sync.get('settings');
    await chrome.storage.sync.set({ settings: { ...(got.settings ?? {}), spaceSwitchMode: 'close' } });
  });
  const sp = await cmd('createSpace', '个人', '🏡');
  const first = (await data()).spaces.find((s) => s.id !== sp);
  await cmd('switchSpace', winId, sp);
  await sleep(800);
  const urlsAfter = await liveUrls();
  check(!urlsAfter.some((u) => u.endsWith('/a')), '切换 Space 后旧 Space 的标签被关闭');
  check((await findEntry('/a'))?.wasOpen === true, '旧 Space 条目记住了“切走前开着”');
  check((await activeUrl()).startsWith('chrome://newtab'), 'close 模式切换 Space 会激活目标 Space 的标签（空 Space 新开一个）');
  await cmd('switchSpace', winId, first.id);
  await sleep(1200);
  check((await liveUrls()).some((u) => u.endsWith('/a')), '切回后自动恢复');
  check((await activeUrl()).endsWith('/a'), 'close 模式切回后激活目标 Space 最近使用的标签');

  // 6. 休眠：正式版 Chrome 下测试；Playwright 自带的 Chromium 构建调用 tabs.discard 会崩溃，跳过
  if (canDiscard) {
  const bEntry = await findEntry('/b');
  await cmd('openEntry', bEntry.id, winId, { active: false });
  await sleep(1500);
  const bTab = await ctl.evaluate(() => chrome.tabs.query({}).then((ts) => ts.find((t) => t.url?.endsWith('/b'))));
  check(bTab?.discarded === true, '以休眠方式打开：页面加载后被休眠');
  } else console.log('- 跳过休眠检查（当前浏览器不支持；用正式版 Chrome 或设置 E2E_DISCARD=1）');

  // 7. 截图侧边栏（以普通标签形式渲染，宽 360）
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 360, height: 640 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await sleep(1200);
  await panel.screenshot({ path: 'e2e/sidepanel.png' });
  const text = await panel.textContent('body');
  check(text.includes('临时') && text.includes('默认'), '侧边栏渲染出临时区与默认分组');
  console.log('截图：e2e/sidepanel.png');
  check(swErrors.length === 0, '后台无报错' + (swErrors.length ? '：' + swErrors.join(' | ') : ''));
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await app.close();
  server.close();
}
console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
