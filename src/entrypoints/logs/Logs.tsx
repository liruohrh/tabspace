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
import { autoCloseOn, autoDiscardOn, canDiscard } from '@/core/policy';
import { saveSettings } from '@/core/settings';
import { useSettings } from '@/hooks/useSettings';
import { getLocale, t, useLanguage } from '@/i18n';
import { cn } from '@/lib/utils';

type Status = CommandResult<'reclaimStatus'>[number];

const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
const LEVEL_CLS: Record<LogLevel, string> = {
  error: 'text-destructive',
  warn: 'text-warning',
  info: 'text-info',
  debug: 'text-muted-foreground',
};

function dur(ms: number) {
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 1) return t.logsPage.duration.lessThanMinute;
  if (m < 60) return t.logsPage.duration.minutes(m);
  const h = Math.floor(m / 60);
  return h < 24 ? t.logsPage.duration.hours(h, m % 60) : t.logsPage.duration.days(Math.floor(h / 24), h % 24);
}

function nextStep(x: Status, closeOnSleep: boolean): { text: string; tone: 'muted' | 'soon' | 'skip' } {
  const n = t.logsPage.nextStep;
  switch (x.reason) {
    case 'active':
      return { text: n.active, tone: 'skip' };
    case 'audible':
      return { text: n.audible, tone: 'skip' };
    case 'pinned':
      return { text: n.pinned, tone: 'skip' };
    case 'keepAlive':
      return { text: n.keepAlive, tone: 'skip' };
    case 'not-web':
      return { text: n.notWeb(x.closeInMs !== null ? dur(x.closeInMs) : null), tone: 'muted' };
    case 'disabled':
      return { text: n.disabled, tone: 'muted' };
    case 'discarded':
      return { text: n.discarded(x.closeInMs !== null ? dur(x.closeInMs) : null), tone: 'muted' };
    case 'due':
      return { text: x.action === 'close' ? n.dueClose : closeOnSleep ? n.dueSleepClose : n.dueDiscard, tone: 'soon' };
    default: {
      const parts = [];
      if (x.discardInMs !== null) parts.push(closeOnSleep ? n.sleepCloseIn(dur(x.discardInMs)) : n.sleepIn(dur(x.discardInMs)));
      if (x.closeInMs !== null) parts.push(n.closeIn(dur(x.closeInMs)));
      return { text: parts.join(n.listSeparator) || '—', tone: x.discardInMs !== null && x.discardInMs < 5 * 60000 ? 'soon' : 'muted' };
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
  const lang = useLanguage();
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
    document.title = t.logsPage.title;
  }, [lang]);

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
  const L = t.logsPage;
  const CATS = L.cats;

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
            <h1 className="text-lg font-semibold tracking-tight">{L.title}</h1>
            <p className="text-xs text-muted-foreground">{L.subtitle}</p>
          </div>
          <label className="flex items-center gap-2 text-[13px]">
            {L.debugMode}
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
              {L.bridgeTitle}
              <Switch checked={s.bridgeEnabled} onCheckedChange={(v) => void saveSettings({ bridgeEnabled: v })} />
              <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                {L.bridgePort}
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
                  {bridge?.connected ? L.bridgeConnected : L.bridgeDisconnected}
                </Badge>
              )}
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              {L.bridgeDescPrefix}
              <code className="rounded bg-muted px-1">node tools/bridge.mjs serve</code>
              {L.bridgeDescMiddle}
              {L.bridgeDescSuffix}
            </CardDescription>
          </CardHeader>
          {s.bridgeEnabled && bridge && (
            <CardContent className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">{L.token}</span>
              <code className="rounded-md bg-muted px-2 py-1 font-mono">{bridge.token}</code>
              <Button size="xs" variant="outline" onClick={() => void navigator.clipboard.writeText(bridge.token)}>
                <Copy data-icon="inline-start" /> {L.copy}
              </Button>
              <Button size="xs" variant="ghost" onClick={async () => setBridge(await chrome.runtime.sendMessage({ kind: 'bridge-reset-token' }))}>
                {L.regenerate}
              </Button>
              <span className="text-muted-foreground">
                {L.tokenFilePrefix}
                <code className="rounded bg-muted px-1">.bridge-token</code>
                {L.tokenFileSuffix}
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
              { value: 'status', label: <><Activity /> {L.tabs.status}</> },
              { value: 'logs', label: <><ScrollText /> {L.tabs.logs(logs.length)}</> },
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
                  <Metric label={L.metrics.open} value={counts.open} />
                  <Metric label={L.metrics.sleeping} value={counts.sleeping} tone="text-info" />
                  <Metric label={L.metrics.exempt} value={counts.exempt} tone="text-success" />
                  <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                    <span>
                      {autoDiscardOn(s)
                        ? s.autoDiscard.action === 'close'
                          ? L.auto.discardOnClose(s.autoDiscard.minutes)
                          : L.auto.discardOn(s.autoDiscard.minutes)
                        : L.auto.discardOff}
                    </span>
                    <span>
                      {autoCloseOn(s) ? L.auto.closeOn(s.autoClose.hours) : L.auto.closeOff}
                      {L.auto.everyMinute}
                    </span>
                  </div>
                  <span className="flex-1" />
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => void refreshStatus()}>
                      <RefreshCw data-icon="inline-start" /> {L.refresh}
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
                      {L.reclaimNow}
                    </Button>
                  </div>
                </Card>
                <Card className="overflow-hidden py-0 shadow-soft">
                  <Table className="table-fixed text-[13px]">
                    <TableHeader className="bg-muted/50">
                      <TableRow>
                        <TableHead className="px-4">{L.columns.tab}</TableHead>
                        <TableHead className="w-20">{L.columns.status}</TableHead>
                        <TableHead className="w-28">{L.columns.idle}</TableHead>
                        <TableHead className="w-[34%]">{L.columns.next}</TableHead>
                        <TableHead className="w-24" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {status
                        .slice()
                        .sort((a, b) => Number(a.discarded) - Number(b.discarded) || (a.discardInMs ?? 9e15) - (b.discardInMs ?? 9e15))
                        .map((x) => {
                          const n = nextStep(x, s.autoDiscard.action === 'close');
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
                                    <Moon size={12} /> {L.state.sleeping}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="size-1.5 rounded-full bg-success" /> {L.state.running}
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
                                    {L.sleepNow}
                                  </Button>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      {!status.length && (
                        <TableRow>
                          <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                            {L.emptyStatus}
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </Card>
                <p className="text-xs leading-relaxed text-muted-foreground">{L.statusNote}</p>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <ChoiceSelect<LogLevel>
                    value={minLevel}
                    onChange={(v) => setMinLevel(v ?? 'info')}
                    options={[
                      ['debug', L.filters.levels.all],
                      ['info', L.filters.levels.info],
                      ['warn', L.filters.levels.warn],
                      ['error', L.filters.levels.error],
                    ]}
                  />
                  <ChoiceSelect<LogCat> value={cat || undefined} onChange={(v) => setCat(v ?? '')} options={[['', L.filters.allCats], ...(Object.entries(CATS) as [LogCat, string][])]} />
                  <label className="flex h-7 min-w-40 flex-1 items-center gap-1.5 rounded-lg border border-input bg-card px-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 dark:bg-input/30">
                    <Search className="size-3.5 text-muted-foreground" />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L.filters.placeholder} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground" />
                  </label>
                  <Button variant="outline" size="sm" onClick={exportLogs}>
                    <Download data-icon="inline-start" /> {L.export}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void call('clearLogs')}>
                    <Eraser data-icon="inline-start" /> {L.clear}
                  </Button>
                </div>
                {!s.debugMode && <p className="text-xs text-muted-foreground">{L.debugHint}</p>}
                <Card className="gap-0 overflow-hidden py-0 font-mono text-xs shadow-soft">
                  {shown.slice(0, 1000).map((l: LogEntry) => (
                    <div key={l.id} className="border-t first:border-t-0">
                      <button className="flex w-full items-start gap-2 px-4 py-1.5 text-left transition-colors hover:bg-muted/60" onClick={() => setOpen(open === l.id ? null : l.id!)}>
                        <span className="shrink-0 text-muted-foreground tabular-nums">{new Date(l.ts).toLocaleTimeString(getLocale(), { hour12: false })}</span>
                        <span className={cn('w-10 shrink-0', LEVEL_CLS[l.level])}>{L.levels[l.level]}</span>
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
                  {!shown.length && <div className="px-4 py-8 text-center font-sans text-muted-foreground">{L.emptyLogs}</div>}
                </Card>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
