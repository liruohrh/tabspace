import { useLiveQuery } from 'dexie-react-hooks';
import { Activity, Copy, Download, Eraser, Moon, Plug, RefreshCw, ScrollText, Search } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Favicon } from '@/components/app/favicon';
import { ChoiceSelect } from '@/components/app/setting-row';
import { RollingNumber } from '@/components/motion/RollingNumber';
import { SegmentedTabs } from '@/components/motion/SegmentedTabs';
import { spring } from '@/components/motion/springs';
import { usePageEntrance } from '@/components/motion/usePageEntrance';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { db } from '@/core/db';
import { type CommandResult, call } from '@/core/messages';
import type { LogCat, LogEntry, LogLevel } from '@/core/model';
import { canDiscard } from '@/core/policy';
import { saveSettings } from '@/core/settings';
import { useSettings } from '@/hooks/useSettings';
import { cn } from '@/lib/utils';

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
const LEVEL_CLS: Record<LogLevel, string> = {
  error: 'text-destructive',
  warn: 'text-warning',
  info: 'text-info',
  debug: 'text-muted-foreground',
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

/** 顶部统计卡片里的一项 */
function Metric({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <RollingNumber value={value} className={cn('text-2xl font-semibold tracking-tight', tone)} />
    </div>
  );
}

export function Logs() {
  const s = useSettings();
  const [tab, setTab] = useState<'status' | 'logs'>(() => (location.hash === '#logs' ? 'logs' : 'status'));
  const [status, setStatus] = useState<Status[]>([]);
  const [busy, setBusy] = useState(false);
  const [bridge, setBridge] = useState<{ token: string; connected: boolean } | null>(null);
  const [minLevel, setMinLevel] = useState<LogLevel>('info');
  const [cat, setCat] = useState<LogCat | ''>('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const scope = useRef<HTMLDivElement>(null);
  usePageEntrance(scope, [!!s]);

  useEffect(() => {
    location.hash = tab;
  }, [tab]);

  const refreshStatus = useCallback(async () => {
    setStatus(await call('reclaimStatus'));
  }, []);
  useEffect(() => {
    if (tab !== 'status') return;
    void refreshStatus();
    const timer = setInterval(refreshStatus, 5000);
    return () => clearInterval(timer);
  }, [tab, refreshStatus]);

  const refreshBridge = useCallback(async () => setBridge(await chrome.runtime.sendMessage({ kind: 'bridge-info' })), []);
  useEffect(() => {
    void refreshBridge();
    const timer = setInterval(refreshBridge, 3000);
    return () => clearInterval(timer);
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
    <div ref={scope} className="min-h-screen bg-surface/60 px-4 py-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <header data-enter className="flex items-center gap-3">
          <img src="/icon/48.png" alt="" className="size-9 rounded-xl shadow-soft" />
          <div className="flex-1">
            <h1 className="text-lg font-semibold tracking-tight">tabspace 日志与调试</h1>
            <p className="text-xs text-muted-foreground">每个标签离自动休眠还有多久、为什么不被回收，以及后台的全部日志。</p>
          </div>
          <label className="flex items-center gap-2 text-[13px]">
            调试模式
            <Switch checked={s.debugMode} onCheckedChange={(v) => void saveSettings({ debugMode: v })} />
          </label>
        </header>

        {/* 调试桥 */}
        <Card data-enter className="gap-3 shadow-soft">
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-3 text-sm">
              <span className="flex size-6 items-center justify-center rounded-md bg-accent text-accent-foreground">
                <Plug className="size-3.5" />
              </span>
              本地调试桥
              <Switch checked={s.bridgeEnabled} onCheckedChange={(v) => void saveSettings({ bridgeEnabled: v })} />
              <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                端口
                <Input
                  type="number"
                  value={s.bridgePort}
                  onChange={(e) => void saveSettings({ bridgePort: Number(e.target.value) || 17373 })}
                  className="h-7 w-20 tabular-nums"
                />
              </span>
              {s.bridgeEnabled && (
                <Badge variant={bridge?.connected ? 'default' : 'secondary'} className={cn('gap-1.5', bridge?.connected && 'bg-success text-white')}>
                  <span className={cn('size-1.5 rounded-full', bridge?.connected ? 'animate-pulse bg-white' : 'bg-muted-foreground')} />
                  {bridge?.connected ? '已连接' : '未连接（每 5 秒重试）'}
                </Badge>
              )}
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              开启后，插件会连接本机 <code className="rounded bg-muted px-1">node tools/bridge.mjs serve</code> 启动的服务，让本机工具（比如 Claude Code）读取状态、日志并执行 tabspace 自己的命令。
              只连接 127.0.0.1，每个请求都必须带下面的令牌，且不能执行任意代码。不用时请关掉。
            </CardDescription>
          </CardHeader>
          {s.bridgeEnabled && bridge && (
            <CardContent className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">令牌</span>
              <code className="rounded-md bg-muted px-2 py-1 font-mono">{bridge.token}</code>
              <Button size="xs" variant="outline" onClick={() => void navigator.clipboard.writeText(bridge.token)}>
                <Copy data-icon="inline-start" /> 复制
              </Button>
              <Button size="xs" variant="ghost" onClick={async () => setBridge(await chrome.runtime.sendMessage({ kind: 'bridge-reset-token' }))}>
                重新生成
              </Button>
              <span className="text-muted-foreground">
                写入项目根目录的 <code className="rounded bg-muted px-1">.bridge-token</code> 文件
              </span>
            </CardContent>
          )}
        </Card>

        <div data-enter>
          <SegmentedTabs<'status' | 'logs'>
            size="md"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'status', label: <><Activity /> 休眠状态</> },
              { value: 'logs', label: <><ScrollText /> {`日志（${logs.length}）`}</> },
            ]}
          />
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.1 } }}
            transition={spring.soft}
            className="flex flex-col gap-4"
          >
            {tab === 'status' ? (
              <>
                <Card className="flex-row flex-wrap items-center gap-8 px-5 py-4 shadow-soft">
                  <Metric label="已打开" value={counts.open} />
                  <Metric label="已休眠" value={counts.sleeping} tone="text-info" />
                  <Metric label="不回收" value={counts.exempt} tone="text-success" />
                  <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                    <span>自动休眠：{s.autoDiscard.enabled ? `闲置 ${s.autoDiscard.minutes} 分钟` : '关'}</span>
                    <span>自动关闭：{s.autoClose.enabled ? `闲置 ${s.autoClose.hours} 小时` : '关'} · 每分钟检查一次</span>
                  </div>
                  <span className="flex-1" />
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => void refreshStatus()}>
                      <RefreshCw data-icon="inline-start" /> 刷新
                    </Button>
                    <Button
                      size="sm"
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
                      <RefreshCw data-icon="inline-start" className={cn(busy && 'animate-spin')} />
                      立即执行一次回收检查
                    </Button>
                  </div>
                </Card>
                <Card className="overflow-hidden py-0 shadow-soft">
                  <Table className="table-fixed text-[13px]">
                    <TableHeader className="bg-muted/50">
                      <TableRow>
                        <TableHead className="px-4">标签</TableHead>
                        <TableHead className="w-20">状态</TableHead>
                        <TableHead className="w-28">已闲置</TableHead>
                        <TableHead className="w-[34%]">接下来</TableHead>
                        <TableHead className="w-24" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {status
                        .slice()
                        .sort((a, b) => Number(a.discarded) - Number(b.discarded) || (a.discardInMs ?? 9e15) - (b.discardInMs ?? 9e15))
                        .map((x) => {
                          const n = nextStep(x);
                          return (
                            <TableRow key={x.entryId}>
                              <TableCell className="max-w-0 px-4">
                                <div className="flex items-center gap-2" title={x.url}>
                                  <Favicon url={x.url} />
                                  <span className="truncate">{x.title}</span>
                                </div>
                              </TableCell>
                              <TableCell>
                                {x.discarded ? (
                                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                                    <Moon size={12} /> 休眠
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="size-1.5 rounded-full bg-success" /> 运行中
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="text-muted-foreground tabular-nums">{dur(x.idleMs)}</TableCell>
                              <TableCell className={cn('truncate', n.tone === 'soon' && 'text-warning', n.tone === 'skip' && 'text-info', n.tone === 'muted' && 'text-muted-foreground')}>
                                {n.text}
                              </TableCell>
                              <TableCell className="text-right">
                                {!x.discarded && x.reason !== 'active' && canDiscard(x.url) && (
                                  <Button
                                    size="xs"
                                    variant="outline"
                                    onClick={async () => {
                                      await call('discardEntries', [x.entryId]);
                                      await refreshStatus();
                                    }}
                                  >
                                    立即休眠
                                  </Button>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      {!status.length && (
                        <TableRow>
                          <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                            没有已打开的标签
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </Card>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  “已闲置”从标签最后一次被激活算起。当前激活、正在播放声音、Chrome 固定的标签和保活的条目不会被回收；about:、chrome:// 等非网页标签不休眠。
                  休眠或失败的结果都会写进“日志”。
                </p>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <ChoiceSelect<LogLevel>
                    value={minLevel}
                    onChange={(v) => setMinLevel(v ?? 'info')}
                    options={[
                      ['debug', '全部（含调试）'],
                      ['info', '信息及以上'],
                      ['warn', '警告及以上'],
                      ['error', '仅错误'],
                    ]}
                  />
                  <ChoiceSelect<LogCat> value={cat || undefined} onChange={(v) => setCat(v ?? '')} options={[['', '全部类别'], ...(Object.entries(CATS) as [LogCat, string][])]} />
                  <label className="flex h-7 min-w-40 flex-1 items-center gap-1.5 rounded-lg border border-input bg-card px-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 dark:bg-input/30">
                    <Search className="size-3.5 text-muted-foreground" />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="筛选…" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground" />
                  </label>
                  <Button variant="outline" size="sm" onClick={exportLogs}>
                    <Download data-icon="inline-start" /> 导出
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void call('clearLogs')}>
                    <Eraser data-icon="inline-start" /> 清空
                  </Button>
                </div>
                {!s.debugMode && <p className="text-xs text-muted-foreground">提示：打开右上角“调试模式”后，每个标签事件、每分钟的回收检查都会记录下来。</p>}
                <Card className="gap-0 overflow-hidden py-0 font-mono text-xs shadow-soft">
                  {shown.slice(0, 1000).map((l: LogEntry) => (
                    <div key={l.id} className="border-t first:border-t-0">
                      <button className="flex w-full items-start gap-2 px-4 py-1.5 text-left transition-colors hover:bg-muted/60" onClick={() => setOpen(open === l.id ? null : l.id!)}>
                        <span className="shrink-0 text-muted-foreground tabular-nums">{new Date(l.ts).toLocaleTimeString('zh-CN', { hour12: false })}</span>
                        <span className={cn('w-10 shrink-0', LEVEL_CLS[l.level])}>{l.level}</span>
                        <span className="w-16 shrink-0 text-muted-foreground">{CATS[l.cat] ?? l.cat}</span>
                        <span className="min-w-0 flex-1 font-sans text-[13px] break-all whitespace-pre-wrap">{l.msg}</span>
                      </button>
                      <AnimatePresence initial={false}>
                        {open === l.id && l.data !== undefined && (
                          <motion.pre
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={spring.soft}
                            className="overflow-hidden bg-muted/50 text-[11px]"
                          >
                            <div className="overflow-x-auto px-4 py-2">{JSON.stringify(l.data, null, 2)}</div>
                          </motion.pre>
                        )}
                      </AnimatePresence>
                    </div>
                  ))}
                  {!shown.length && <div className="px-4 py-8 text-center font-sans text-muted-foreground">没有日志</div>}
                </Card>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
