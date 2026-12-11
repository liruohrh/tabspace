// 调试桥端到端检查 + 日志页截图。用法：pnpm build && node e2e/bridge.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { chromium } from 'playwright';
import WebSocket from 'ws';

const ext = path.resolve('.output/chrome-mv3');
const exe =
  process.env.CHROMIUM ||
  [1255, 1234, 1169].map((r) => path.join(os.homedir(), `.cache/ms-playwright/chromium-${r}/chrome-linux64/chrome`)).find((p) => fs.existsSync(p));
const PORT = 17000 + Math.floor(Math.random() * 900);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (c, m) => (console.log(`${c ? '✓' : '✗'} ${m}`), c || failures++);

const pages = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>页面 ${req.url.replace(/\W/g, '')}</title>hi`);
});
await new Promise((r) => pages.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${pages.address().port}`;

const server = spawn(process.execPath, ['tools/bridge.mjs', 'serve'], { env: { ...process.env, TABSPACE_BRIDGE_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => server.stdout.once('data', r));

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabspace-bridge-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  executablePath: exe,
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});

const rpc = async (method, params, token) => {
  const res = await fetch(`http://127.0.0.1:${PORT}/rpc`, {
    method: 'POST',
    headers: { 'x-tabspace-token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ method, params }),
  });
  return res.json();
};

try {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  const extId = new URL(sw.url()).host;
  await sleep(600);
  for (const n of ['one', 'two']) await (await ctx.newPage()).goto(`${base}/${n}`);

  // 打开日志页并开启调试桥
  const logsPage = await ctx.newPage();
  await logsPage.setViewportSize({ width: 1000, height: 760 });
  await logsPage.goto(`chrome-extension://${extId}/logs.html`);
  await logsPage.evaluate(async (port) => {
    const got = await chrome.storage.sync.get('settings');
    await chrome.storage.sync.set({ settings: { ...(got.settings ?? {}), bridgeEnabled: true, bridgePort: port, debugMode: true } });
  }, PORT);
  let info;
  for (let i = 0; i < 30; i++) {
    info = await logsPage.evaluate(() => chrome.runtime.sendMessage({ kind: 'bridge-info' }));
    if (info.connected) break;
    await sleep(300);
  }
  check(info.connected, '插件连上了调试桥');
  const token = info.token;

  const st = await (await fetch(`http://127.0.0.1:${PORT}/status`, { headers: { 'x-tabspace-token': token } })).json();
  check(st.connected && st.hello.extId === extId, 'status 显示插件 id');

  const state = await rpc('state', undefined, token);
  check(state.ok && state.result.entries.some((e) => e.url.endsWith('/one')), 'state 能读到条目');

  const rs = await rpc('reclaimStatus', [], token);
  check(rs.ok && rs.result.length >= 2, 'reclaimStatus 可调用');

  const bad = await rpc('state', undefined, 'wrong-token');
  check(!bad.ok && /令牌/.test(bad.error), '错误令牌被插件拒绝');

  const none = await fetch(`http://127.0.0.1:${PORT}/rpc`, { method: 'POST', body: '{"method":"state"}' });
  check(none.status === 401, '没有令牌头的 HTTP 请求被拒绝');

  const evil = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { headers: { origin: 'https://evil.example' } });
    ws.on('open', () => resolve('opened'));
    ws.on('error', () => resolve('rejected'));
    ws.on('unexpected-response', () => resolve('rejected'));
  });
  check(evil === 'rejected', '非 chrome-extension 来源的 WebSocket 被拒绝');

  const unknown = await rpc('eval', ['1+1'], token);
  check(!unknown.ok, '白名单外的方法被拒绝');

  await rpc('reclaimNow', [], token);
  const logs = await rpc('logs', { limit: 50 }, token);
  check(logs.ok && logs.result.some((l) => l.msg.startsWith('回收检查：')), '日志里有回收检查记录');
  check(logs.result.some((l) => l.cat === 'bridge' && l.msg.includes('调试桥已连接')), '日志里有调试桥连接记录');

  // 截图：休眠状态 + 日志
  await logsPage.reload();
  await sleep(1200);
  await logsPage.screenshot({ path: 'e2e/logs-status.png' });
  await logsPage.getByRole('button', { name: /^日志（/ }).click();
  await sleep(500);
  await logsPage.screenshot({ path: 'e2e/logs-list.png' });
  check(await logsPage.getByText('回收检查：').first().isVisible(), '日志页显示日志');
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await ctx.close();
  server.kill();
  pages.close();
  fs.rmSync(userDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
