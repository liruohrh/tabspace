/**
 * 本地调试桥（默认关闭）。
 *
 * 开启后，插件主动连接 ws://127.0.0.1:<端口>（由 tools/bridge.mjs 提供），
 * 本机工具可以通过它读取状态、日志，并执行 tabspace 自己的命令。
 * - 每个请求都必须带上插件生成的令牌，否则拒绝；
 * - 只能调用白名单里的方法，没有执行任意代码的能力。
 */
import type { Settings } from '../core/settings';
import { t } from '../i18n/runtime';

const TOKEN_KEY = 'bridgeToken';

export async function getBridgeToken(): Promise<string> {
  const got = await chrome.storage.local.get(TOKEN_KEY);
  if (typeof got[TOKEN_KEY] === 'string') return got[TOKEN_KEY] as string;
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  await chrome.storage.local.set({ [TOKEN_KEY]: token });
  return token;
}

export async function resetBridgeToken() {
  await chrome.storage.local.remove(TOKEN_KEY);
  return getBridgeToken();
}

type Handler = (method: string, params: unknown) => Promise<unknown>;
type Logger = (level: 'info' | 'warn' | 'error', msg: string) => Promise<void>;

export class Bridge {
  private ws: WebSocket | null = null;
  private port = 0;
  private enabled = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private ping: ReturnType<typeof setInterval> | undefined;
  private wasConnected = false;

  constructor(
    private handle: Handler,
    private log: Logger,
  ) {}

  /** 按设置启用/停用；被闹钟周期性调用以便 SW 休眠后重连 */
  sync(s: Pick<Settings, 'bridgeEnabled' | 'bridgePort'>) {
    const portChanged = s.bridgePort !== this.port;
    this.enabled = s.bridgeEnabled;
    this.port = s.bridgePort;
    if (!this.enabled || portChanged) this.close();
    if (this.enabled && !this.ws) this.connect();
  }

  get connected() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  private close() {
    clearTimeout(this.retry);
    clearInterval(this.ping);
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }

  private connect() {
    clearTimeout(this.retry);
    let ws: WebSocket;
    try {
      ws = new WebSocket(`ws://127.0.0.1:${this.port}`);
    } catch {
      return this.scheduleRetry();
    }
    this.ws = ws;
    ws.onopen = async () => {
      this.wasConnected = true;
      ws.send(JSON.stringify({ type: 'hello', extId: chrome.runtime.id, version: chrome.runtime.getManifest().version }));
      // 定期发消息：Chrome 116+ 中 WebSocket 活动会让 service worker 保持存活
      this.ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: 'ping' })), 20_000);
      await this.log('info', t.backgroundLogs.bridgeConnected(this.port));
    };
    ws.onmessage = async (ev) => {
      let msg: { id?: number; token?: string; method?: string; params?: unknown };
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.id === undefined || !msg.method) return;
      const reply = (body: object) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ id: msg.id, ...body }));
      if (msg.token !== (await getBridgeToken())) {
        await this.log('warn', t.backgroundLogs.bridgeBadToken(msg.method));
        return reply({ ok: false, error: t.errors.tokenInvalid });
      }
      try {
        reply({ ok: true, result: (await this.handle(msg.method, msg.params)) ?? null });
      } catch (e) {
        reply({ ok: false, error: String((e as Error)?.message ?? e) });
      }
    };
    ws.onclose = () => {
      clearInterval(this.ping);
      this.ws = null;
      if (this.wasConnected) {
        this.wasConnected = false;
        void this.log('info', t.backgroundLogs.bridgeDisconnected);
      }
      this.scheduleRetry();
    };
    ws.onerror = () => {
      /* onclose 会接着触发 */
    };
  }

  private scheduleRetry() {
    clearTimeout(this.retry);
    if (this.enabled) this.retry = setTimeout(() => this.enabled && !this.ws && this.connect(), 5000);
  }
}
