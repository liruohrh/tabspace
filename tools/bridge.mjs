#!/usr/bin/env node
// tabspace 本地调试桥。
//
//   node tools/bridge.mjs serve                 启动服务（插件在设置里开启「调试桥」后会自动连上）
//   node tools/bridge.mjs <方法> [JSON 参数]      调用插件，例如：
//       node tools/bridge.mjs status
//       node tools/bridge.mjs logs '{"limit":50,"level":"info"}'
//       node tools/bridge.mjs reclaimStatus
//       node tools/bridge.mjs discardEntries '[["<entryId>"]]'
//       node tools/bridge.mjs reload             重新加载插件（重新构建后）
//
// 令牌：在插件「日志与调试」页复制，写入项目根目录的 .bridge-token（已被 .gitignore 忽略），
// 或设置环境变量 TABSPACE_BRIDGE_TOKEN。
// 安全：只监听 127.0.0.1；WebSocket 只接受 chrome-extension:// 来源；HTTP 请求必须带令牌头，
// 网页无法跨站伪造（自定义头会触发预检，而本服务不响应预检）。令牌由插件校验。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.TABSPACE_BRIDGE_PORT || 17373);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readToken() {
  if (process.env.TABSPACE_BRIDGE_TOKEN) return process.env.TABSPACE_BRIDGE_TOKEN.trim();
  try {
    return fs.readFileSync(path.join(root, '.bridge-token'), 'utf8').trim();
  } catch {
    return '';
  }
}

function serve() {
  let ext = null; // { ws, hello }
  let seq = 0;
  const pending = new Map();

  const server = http.createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body, null, 2));
    };
    const token = req.headers['x-tabspace-token'];
    if (!token) return send(401, { ok: false, error: '缺少 X-Tabspace-Token' });
    if (req.method === 'GET' && req.url === '/status') {
      return send(200, { ok: true, connected: !!ext, hello: ext?.hello ?? null });
    }
    if (req.method !== 'POST' || req.url !== '/rpc') return send(404, { ok: false, error: 'not found' });
    let body = '';
    for await (const c of req) body += c;
    let msg;
    try {
      msg = JSON.parse(body);
    } catch {
      return send(400, { ok: false, error: 'JSON 无效' });
    }
    if (!ext) return send(503, { ok: false, error: '插件未连接（确认已在插件设置里开启调试桥）' });
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      send(504, { ok: false, error: '插件响应超时' });
    }, 60_000);
    pending.set(id, (reply) => {
      clearTimeout(timer);
      send(reply.ok ? 200 : 500, reply);
    });
    ext.ws.send(JSON.stringify({ id, token, method: msg.method, params: msg.params }));
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin || '';
    if (!origin.startsWith('chrome-extension://')) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (data) => {
        let m;
        try {
          m = JSON.parse(String(data));
        } catch {
          return;
        }
        if (m.type === 'hello') {
          ext = { ws, hello: { ...m, origin, at: new Date().toISOString() } };
          console.log(`[bridge] 插件已连接：${m.extId} v${m.version}`);
        } else if (m.id !== undefined && pending.has(m.id)) {
          pending.get(m.id)(m);
          pending.delete(m.id);
        }
      });
      ws.on('close', () => {
        if (ext?.ws === ws) {
          ext = null;
          console.log('[bridge] 插件已断开');
        }
      });
    });
  });

  server.listen(PORT, '127.0.0.1', () => console.log(`[bridge] 监听 127.0.0.1:${PORT}，等待插件连接…`));
}

async function callRemote(method, params) {
  const token = readToken();
  if (!token) {
    console.error('没有令牌：把插件「日志与调试」页里的令牌写入 .bridge-token，或设置 TABSPACE_BRIDGE_TOKEN');
    process.exit(2);
  }
  const headers = { 'x-tabspace-token': token, 'content-type': 'application/json' };
  let res;
  try {
    res =
      method === 'status'
        ? await fetch(`http://127.0.0.1:${PORT}/status`, { headers })
        : await fetch(`http://127.0.0.1:${PORT}/rpc`, { method: 'POST', headers, body: JSON.stringify({ method, params }) });
  } catch {
    console.error(`连不上 127.0.0.1:${PORT}：先运行 node tools/bridge.mjs serve`);
    process.exit(2);
  }
  const json = await res.json();
  console.log(JSON.stringify(json.result ?? json, null, 2));
  process.exit(json.ok ? 0 : 1);
}

const [cmd, arg] = process.argv.slice(2);
if (!cmd || cmd === 'help' || cmd === '-h') {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
} else if (cmd === 'serve') serve();
else callRemote(cmd, arg ? JSON.parse(arg) : undefined);
