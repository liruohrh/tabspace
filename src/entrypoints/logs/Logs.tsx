import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, Moon, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { db } from '../../core/db';
import { type CommandResult, call } from '../../core/messages';
import type { LogCat, LogEntry, LogLevel } from '../../core/model';
import { canDiscard } from '../../core/policy';
import { type Settings, loadSettings, onSettingsChanged, saveSettings } from '../../core/settings';
import { Button, Favicon, cn } from '../../ui/primitives';

type Status = CommandResult<'reclaimStatus'>[number];

const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
const CATS: Record<LogCat, string> = {
  boot: '启动',
  reclaim: '回收',
  event: '标签事件',
  cmd: '命令',
  space: 'Space',
  restore: '恢复对应',
  engine: '引擎',
  bridge: '调试桥',
};

function dur(ms: number) {
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 1) return '不到 1 分钟';
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} 小时${m % 60 ? ` ${m % 60} 分钟` : ''}` : `${Math.floor(h / 24)} 天 ${h % 24} 小时`;
}

function nextStep(x: Status): { text: string; tone: 'muted' | 'soon' | 'skip' } {
  switch (x.reason) {
    case 'active':
      return { text: '当前激活的标签，不回收', tone: 'skip' };
    case 'audible':
      return { text: '正在播放声音，不回收', tone: 'skip' };
    case 'pinned':
      return { text: 'Chrome 固定标签，不回收', tone: 'skip' };
    case 'keepAlive':
      return { text: '已保活（条目 / 分组 / Space / 域名规则）', tone: 'skip' };
    case 'not-web':
      return { text: '非网页不休眠' + (x.closeInMs !== null ? `；${dur(x.closeInMs)}后自动关闭` : ''), tone: 'muted' };
    case 'disabled':
      return { text: '自动休眠和自动关闭都未开启', tone: 'muted' };
    case 'discarded':
      return { text: x.closeInMs !== null ? `已休眠；${dur(x.closeInMs)}后自动关闭` : '已休眠', tone: 'muted' };
    case 'due':
      return { text: x.action === 'close' ? '已到期，下次检查时关闭' : '已到期，下次检查时休眠', tone: 'soon' };
    default: {
      const parts = [];
      if (x.discardInMs !== null) parts.push(`${dur(x.discardInMs)}后休眠`);
      if (x.closeInMs !== null) parts.push(`${dur(x.closeInMs)}后关闭`);
      return { text: parts.join('，') || '—', tone: x.discardInMs !== null && x.discardInMs < 5 * 60000 ? 'soon' : 'muted' };
    }
  }
}

function Toggle({ checked, onChange }: { checked: boolean; onChange(v: boolean): void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn('relative h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-indigo-600' : 'bg-zinc-300 dark:bg-zinc-600')}
    >
      <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all', checked ? 'left-4.5' : 'left-0.5')} />
    </button>
  );
}

export function Logs() {
  const [s, setS] = useState<Settings | null>(null);
  const [tab, setTab] = useState<'status' | 'logs'>(() => (location.hash === '#logs' ? 'logs' : 'status'));
  const [status, setStatus] = useState<Status[]>([]);
  const [busy, setBusy] = useState(false);
  const [bridge, setBridge] = useState<{ token: string; connected: boolean } | null>(null);
  const [minLevel, setMinLevel] = useState<LogLevel>('info');
  const [cat, setCat] = useState<LogCat | ''>('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    loadSettings().then(setS);
    return onSettingsChanged(setS);
  }, []);
  useEffect(() => {
    location.hash = tab;
  }, [tab]);

  const refreshStatus = useCallback(async () => {
    setStatus(await call('reclaimStatus'));
  }, []);
  useEffect(() => {
    if (tab !== 'status') return;
    void refreshStatus();
    const t = setInterval(refreshStatus, 5000);
    return () => clearInterval(t);
  }, [tab, refreshStatus]);

  const refreshBridge = useCallback(async () => setBridge(await chrome.runtime.sendMessage({ kind: 'bridge-info' })), []);
  useEffect(() => {
    void refreshBridge();
    const t = setInterval(refreshBridge, 3000);
    return () => clearInterval(t);
  }, [refreshBridge]);

  const logs = useLiveQuery(() => db.logs.orderBy('id').reverse().limit(2000).toArray(), []) ?? [];
  const shown = useMemo(() => {
    const min = LEVELS.indexOf(minLevel);
    const needle = q.trim().toLowerCase();
    return logs.filter(
      (l) =>
        LEVELS.indexOf(l.level) >= min &&
        (!cat || l.cat === cat) &&
        (!needle || l.msg.toLowerCase().includes(needle) || JSON.stringify(l.data ?? '').toLowerCase().includes(needle)),
    );
  }, [logs, minLevel, cat, q]);

  if (!s) return null;

  const counts = {
    open: status.length,
    sleeping: status.filter((x) => x.discarded).length,
    exempt: status.filter((x) => ['active', 'audible', 'pinned', 'keepAlive'].includes(x.reason)).length,
  };

  const exportLogs = () => {
    const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tabspace-logs-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.json`;
    a.click();
  };

  return (
    <div className="min-h-screen bg-zinc-50 px-4 py-6 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <div className="flex items-center gap-3">
          <h1 className="flex-1 text-lg font-semibold">tabspace 日志与调试</h1>
          <label className="flex items-center gap-2 text-[13px]">
            调试模式
            <Toggle checked={s.debugMode} onChange={(v) => void saveSettings({ debugMode: v })} />
          </label>
        </div>

        {/* 调试桥 */}
        <div className="rounded-xl border border-zinc-200 bg-white p-4 text-[13px] dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold">本地调试桥</span>
            <Toggle checked={s.bridgeEnabled} onChange={(v) => void saveSettings({ bridgeEnabled: v })} />
            <span className="text-xs text-zinc-500">端口</span>
            <input
              type="number"
              value={s.bridgePort}
              onChange={(e) => void saveSettings({ bridgePort: Number(e.target.value) || 17373 })}
              className="w-20 rounded-md border border-zinc-300 bg-white px-2 py-0.5 dark:border-zinc-600 dark:bg-zinc-800"
            />
            {s.bridgeEnabled && (
              <span className={cn('rounded px-1.5 py-0.5 text-xs', bridge?.connected ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200' : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800')}>
                {bridge?.connected ? '已连接' : '未连接（每 5 秒重试）'}
              </span>
            )}
          </div>
          <div className="mt-1.5 text-xs text-zinc-500">
            开启后，插件会连接本机 <code>node tools/bridge.mjs serve</code> 启动的服务，让本机工具（比如 Claude Code）读取状态、日志并执行 tabspace 自己的命令。
            只连接 127.0.0.1，每个请求都必须带下面的令牌，且不能执行任意代码。不用时请关掉。
          </div>
          {s.bridgeEnabled && bridge && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-zinc-500">令牌</span>
              <code className="rounded bg-zinc-100 px-1.5 py-0.5 dark:bg-zinc-800">{bridge.token}</code>
              <Button className="px-2 py-0.5 text-xs" onClick={() => void navigator.clipboard.writeText(bridge.token)}>
                <Copy size={12} /> 复制
              </Button>
              <Button
                variant="ghost"
                className="px-2 py-0.5 text-xs"
                onClick={async () => setBridge(await chrome.runtime.sendMessage({ kind: 'bridge-reset-token' }))}
              >
                重新生成
              </Button>
              <span className="text-zinc-500">写入项目根目录的 <code>.bridge-token</code> 文件</span>
            </div>
          )}
        </div>

        <div className="flex gap-1 border-b border-zinc-200 dark:border-zinc-800">
          {(
            [
              ['status', '休眠状态'],
              ['logs', `日志（${logs.length}）`],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={cn('border-b-2 px-3 py-1.5 text-[13px]', tab === k ? 'border-indigo-600 font-semibold' : 'border-transparent text-zinc-500')}
            >
              {l}
            </button>
          ))}
        </div>

        {tab === 'status' ? (
          <>
            <div className="flex flex-wrap items-center gap-3 text-[13px]">
              <span>
                自动休眠：{s.autoDiscard.enabled ? `闲置 ${s.autoDiscard.minutes} 分钟` : '关'} · 自动关闭：
                {s.autoClose.enabled ? `闲置 ${s.autoClose.hours} 小时` : '关'} · 每分钟检查一次
              </span>
              <span className="text-zinc-500">
                已打开 {counts.open}，已休眠 {counts.sleeping}，不回收 {counts.exempt}
              </span>
              <span className="flex-1" />
              <Button onClick={() => void refreshStatus()}>
                <RefreshCw size={13} /> 刷新
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await call('reclaimNow');
                    await refreshStatus();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                立即执行一次回收检查
              </Button>
            </div>
            <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
              <table className="w-full table-fixed text-[13px]">
                <thead className="bg-zinc-50 text-left text-xs text-zinc-500 dark:bg-zinc-800/50">
                  <tr>
                    <th className="px-3 py-2 font-medium">标签</th>
                    <th className="w-20 px-3 py-2 font-medium">状态</th>
                    <th className="w-28 px-3 py-2 font-medium">已闲置</th>
                    <th className="w-[34%] px-3 py-2 font-medium">接下来</th>
                    <th className="w-24 px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {status
                    .slice()
                    .sort((a, b) => Number(a.discarded) - Number(b.discarded) || (a.discardInMs ?? 9e15) - (b.discardInMs ?? 9e15))
                    .map((x) => {
                      const n = nextStep(x);
                      return (
                        <tr key={x.entryId} className="border-t border-zinc-100 dark:border-zinc-800">
                          <td className="max-w-0 px-3 py-1.5">
                            <div className="flex items-center gap-2" title={x.url}>
                              <Favicon url={x.url} />
                              <span className="truncate">{x.title}</span>
                            </div>
                          </td>
                          <td className="px-3 py-1.5">
                            {x.discarded ? (
                              <span className="inline-flex items-center gap-1 text-zinc-500">
                                <Moon size={12} /> 休眠
                              </span>
                            ) : (
                              '运行中'
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-zinc-500">{dur(x.idleMs)}</td>
                          <td className={cn('px-3 py-1.5', n.tone === 'soon' && 'text-amber-600', n.tone === 'skip' && 'text-sky-700 dark:text-sky-400', n.tone === 'muted' && 'text-zinc-500')}>
                            {n.text}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            {!x.discarded && x.reason !== 'active' && canDiscard(x.url) && (
                              <Button
                                className="px-2 py-0.5 text-xs"
                                onClick={async () => {
                                  await call('discardEntries', [x.entryId]);
                                  await refreshStatus();
                                }}
                              >
                                立即休眠
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  {!status.length && (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-zinc-400">
                        没有已打开的标签
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="text-xs text-zinc-500">
              “已闲置”从标签最后一次被激活算起。当前激活、正在播放声音、Chrome 固定的标签和保活的条目不会被回收；about:、chrome:// 等非网页标签不休眠。
              休眠或失败的结果都会写进“日志”。
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <select value={minLevel} onChange={(e) => setMinLevel(e.target.value as LogLevel)} className="rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-600 dark:bg-zinc-800">
                <option value="debug">全部（含调试）</option>
                <option value="info">信息及以上</option>
                <option value="warn">警告及以上</option>
                <option value="error">仅错误</option>
              </select>
              <select value={cat} onChange={(e) => setCat(e.target.value as LogCat | '')} className="rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-600 dark:bg-zinc-800">
                <option value="">全部类别</option>
                {Object.entries(CATS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="筛选…"
                className="min-w-40 flex-1 rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-600 dark:bg-zinc-800"
              />
              <Button onClick={exportLogs}>导出</Button>
              <Button variant="ghost" onClick={() => void call('clearLogs')}>
                清空
              </Button>
            </div>
            {!s.debugMode && <div className="text-xs text-zinc-500">提示：打开右上角“调试模式”后，每个标签事件、每分钟的回收检查都会记录下来。</div>}
            <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white font-mono text-xs dark:border-zinc-800 dark:bg-zinc-900">
              {shown.slice(0, 1000).map((l: LogEntry) => (
                <div key={l.id} className="border-t border-zinc-100 first:border-t-0 dark:border-zinc-800">
                  <button className="flex w-full items-start gap-2 px-3 py-1 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => setOpen(open === l.id ? null : l.id!)}>
                    <span className="shrink-0 text-zinc-400">{new Date(l.ts).toLocaleTimeString('zh-CN', { hour12: false })}</span>
                    <span
                      className={cn(
                        'w-10 shrink-0',
                        l.level === 'error' && 'text-red-600',
                        l.level === 'warn' && 'text-amber-600',
                        l.level === 'info' && 'text-sky-700 dark:text-sky-400',
                        l.level === 'debug' && 'text-zinc-400',
                      )}
                    >
                      {l.level}
                    </span>
                    <span className="w-16 shrink-0 text-zinc-500">{CATS[l.cat] ?? l.cat}</span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-all font-sans text-[13px]">{l.msg}</span>
                  </button>
                  {open === l.id && l.data !== undefined && (
                    <pre className="overflow-x-auto bg-zinc-50 px-3 py-2 text-[11px] dark:bg-zinc-800/50">{JSON.stringify(l.data, null, 2)}</pre>
                  )}
                </div>
              ))}
              {!shown.length && <div className="px-3 py-6 text-center font-sans text-zinc-400">没有日志</div>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
