import { useVirtualizer } from '@tanstack/react-virtual';
import { AlarmClock, ChevronDown, ChevronRight, FolderInput, FolderPlus, Layers, List, Moon, Pencil, Pin, Play, Plus, Power, Trash2, Volume2, X, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { Entry, Group } from '../../core/model';
import { NO_TAB } from '../../core/model';
import { byOrder } from '../../core/order';
import { t } from '../../i18n/zh';
import { Favicon, IconBtn, cn } from '../../ui/primitives';
import { type DropPos, dropPos, endDrag, getDrag, startDrag } from './dnd';
import { SpaceIconView } from '../../ui/spaceIcons';

export type Row =
  | { kind: 'group'; key: string; group: Group; count: number; openCount: number; sleepCount: number }
  | { kind: 'entry'; key: string; entry: Entry; group: Group }
  | { kind: 'empty'; key: string; group: Group };

export type GroupAction =
  | 'toggle'
  | 'open'
  | 'close'
  | 'newtab'
  | 'keepAlive'
  | 'rename'
  | 'delete'
  | 'clearTemp'
  | 'tempToDefault'
  | 'tempToNewGroup';

export interface EntryListHandle {
  scrollToEntry(id: string): void;
}

interface Props {
  groups: Group[]; // 已按显示顺序
  entries: Entry[];
  onlyOpen: boolean;
  windowId: number;
  activeTabId: number;
  selected: Set<string>;
  spaceKeepAlive: boolean;
  /** 所有 Space 的临时条目总数（只有多个 Space 时传入） */
  tempTotal?: number;
  /** 即将（30 秒内）被自动休眠的条目 → 剩余毫秒 */
  sleepSoon: Map<string, number>;
  onEntryClick(e: React.MouseEvent, entry: Entry, visibleEntryIds: string[]): void;
  onEntryMenu(e: React.MouseEvent, entry: Entry): void;
  onGroupMenu(e: React.MouseEvent, group: Group): void;
  onAction(action: 'keep' | 'close' | 'remove', entry: Entry): void;
  onGroupAction(action: GroupAction, group: Group): void;
  onDropEntries(ids: string[], groupId: string, beforeEntryId: string | null): void;
  onDropGroup(groupId: string, beforeGroupId: string | null): void;
  /** 拖到顶部 Space 图标上（拖拽库模式下由列表统一处理） */
  onDropToSpace(ids: string[], spaceId: string): void;
}

export type EntryListProps = Props;

const H = { group: 30, entry: 28, empty: 24 } as const;

/** 把分组和条目展开成显示用的行（分组标题、条目、空分组占位） */
export function useRows(p: Pick<Props, 'groups' | 'entries' | 'onlyOpen'>) {
  const byGroup = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of p.entries) (m.get(e.groupId) ?? m.set(e.groupId, []).get(e.groupId)!).push(e);
    for (const list of m.values()) list.sort(byOrder);
    return m;
  }, [p.entries]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const g of p.groups) {
      const all = byGroup.get(g.id) ?? [];
      const open = all.filter((e) => e.tabId !== NO_TAB);
      // 只看已打开时隐藏空的普通分组
      if (p.onlyOpen && !open.length && g.kind === 'normal') continue;
      const sleepCount = open.filter((e) => e.discarded).length;
      out.push({ kind: 'group', key: 'g:' + g.id, group: g, count: all.length, openCount: open.length - sleepCount, sleepCount });
      if (g.collapsed) continue;
      const shown = p.onlyOpen ? open : all;
      if (!shown.length) out.push({ kind: 'empty', key: 'x:' + g.id, group: g });
      for (const e of shown) out.push({ kind: 'entry', key: 'e:' + e.id, entry: e, group: g });
    }
    return out;
  }, [p.groups, byGroup, p.onlyOpen]);

  const visibleEntryIds = useMemo(() => rows.flatMap((r) => (r.kind === 'entry' ? [r.entry.id] : [])), [rows]);
  return { rows, byGroup, visibleEntryIds };
}

/** 行的外层属性：由列表实现提供（拖拽绑定、定位样式、ref） */
export type RowProps = React.HTMLAttributes<HTMLDivElement> & { ref?: React.Ref<HTMLDivElement> };

/**
 * 虚拟滚动列表：只渲染看得见的行，条目上万时也流畅。
 * 虚拟滚动下屏幕外的行不存在，拖拽库无法工作，所以用浏览器原生拖拽（没有让位动画）。
 */
export const VirtualEntryList = forwardRef<EntryListHandle, Props>(function VirtualEntryList(p, ref) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<{ key: string; pos: DropPos } | null>(null);
  const { rows, byGroup, visibleEntryIds } = useRows(p);

  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => H[rows[i].kind],
    overscan: 12,
    getItemKey: (i) => rows[i].key,
  });

  useImperativeHandle(ref, () => ({
    scrollToEntry(id) {
      const i = rows.findIndex((r) => r.kind === 'entry' && r.entry.id === id);
      if (i >= 0) v.scrollToIndex(i, { align: 'auto' });
    },
  }));

  /** 条目放到某行之前/之后时，计算 beforeEntryId（基于完整分组顺序，而不是过滤后的） */
  const afterId = (entry: Entry) => {
    const list = byGroup.get(entry.groupId) ?? [];
    const i = list.findIndex((e) => e.id === entry.id);
    return list[i + 1]?.id ?? null;
  };

  const onDragOver = (e: React.DragEvent, row: Row) => {
    const d = getDrag();
    if (!d) return;
    if (d.type === 'entries') {
      e.preventDefault();
      setDrop({ key: row.key, pos: row.kind === 'entry' ? dropPos(e, false) : 'into' });
    } else if (d.type === 'group' && row.kind === 'group' && row.group.kind === 'normal' && row.group.id !== d.id) {
      e.preventDefault();
      setDrop({ key: row.key, pos: dropPos(e, false) });
    }
  };

  const onDrop = (e: React.DragEvent, row: Row) => {
    const d = getDrag();
    e.preventDefault();
    const pos = drop?.pos;
    setDrop(null);
    endDrag();
    if (!d) return;
    if (d.type === 'entries') {
      if (row.kind === 'entry') {
        const before = pos === 'before' ? row.entry.id : afterId(row.entry);
        if (d.ids.includes(before ?? '')) return;
        p.onDropEntries(d.ids, row.group.id, before);
      } else p.onDropEntries(d.ids, row.group.id, null);
    } else if (d.type === 'group' && row.kind === 'group') {
      const normals = p.groups.filter((g) => g.kind === 'normal' && g.id !== d.id);
      const i = normals.findIndex((g) => g.id === row.group.id);
      const before = pos === 'before' ? row.group.id : (normals[i + 1]?.id ?? null);
      p.onDropGroup(d.id, before);
    }
  };

  const indicator = (key: string) =>
    drop?.key === key
      ? drop.pos === 'before'
        ? 'shadow-[inset_0_2px_0_0_var(--color-indigo-500)]'
        : drop.pos === 'after'
          ? 'shadow-[inset_0_-2px_0_0_var(--color-indigo-500)]'
          : 'bg-indigo-100 dark:bg-indigo-950/60'
      : '';

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2" onDragLeave={(e) => e.currentTarget === e.target && setDrop(null)}>
      <div style={{ height: v.getTotalSize(), position: 'relative' }}>
        {v.getVirtualItems().map((vi) => {
          const row = rows[vi.index];
          const style = { position: 'absolute' as const, top: 0, left: 0, right: 0, height: vi.size, transform: `translateY(${vi.start}px)` };
          const common: RowProps = {
            style,
            onDragOver: (e: React.DragEvent) => onDragOver(e, row),
            onDrop: (e: React.DragEvent) => onDrop(e, row),
          };
          if (row.kind === 'group') {
            const draggable = row.group.kind === 'normal';
            const rp: RowProps = draggable
              ? { ...common, draggable, onDragStart: (e) => startDrag(e, { type: 'group', id: row.group.id }), onDragEnd: endDrag }
              : common;
            return <GroupRow key={row.key} row={row} p={p} rowProps={rp} cls={indicator(row.key)} />;
          }
          if (row.kind === 'empty') return <EmptyRow key={row.key} rowProps={common} cls={indicator(row.key)} />;
          const sel = p.selected.has(row.entry.id);
          const rp: RowProps = {
            ...common,
            draggable: true,
            onDragStart: (e) => startDrag(e, { type: 'entries', ids: sel ? [...p.selected] : [row.entry.id] }),
            onDragEnd: endDrag,
          };
          return <EntryRow key={row.key} row={row} p={p} rowProps={rp} cls={indicator(row.key)} visibleEntryIds={visibleEntryIds} />;
        })}
      </div>
    </div>
  );
});

export function EmptyRow({ rowProps, cls }: { rowProps: RowProps; cls?: string }) {
  return (
    <div {...rowProps} className={cn('pl-7 text-xs leading-6 text-zinc-400', cls)}>
      {t.emptyGroup}
    </div>
  );
}

/** 数量：图标 + 数字，悬停显示说明 */
export function Count({ icon, n, tip, className }: { icon: ReactNode; n: number; tip: string; className?: string }) {
  return (
    <span title={tip} className={cn('inline-flex items-center gap-0.5 font-normal tabular-nums', className)}>
      {icon}
      {n}
    </span>
  );
}

export function GroupRow({ row, p, rowProps, cls }: { row: Extract<Row, { kind: 'group' }>; p: Props; rowProps: RowProps; cls?: string }) {
  const g = row.group;
  const name = g.kind === 'temp' ? t.temp : g.kind === 'default' ? t.default : g.name;
  const closed = row.count - row.openCount - row.sleepCount;
  const color = g.color ? colorOf(g.color) : undefined;
  // 标题上直接放常用操作（图标 + 提示），不再收进「更多」；完整操作在右键菜单里
  const actions: { a: GroupAction; tip: string; icon: ReactNode; show: boolean; danger?: boolean; on?: boolean }[] = [
    { a: 'newtab', tip: t.newTabInGroup, icon: <Plus size={14} />, show: true },
    { a: 'tempToDefault', tip: t.tempToDefault, icon: <FolderInput size={13} />, show: g.kind === 'temp' && row.count > 0 },
    { a: 'tempToNewGroup', tip: t.tempToNewGroup, icon: <FolderPlus size={13} />, show: g.kind === 'temp' && row.count > 0 },
    { a: 'open', tip: t.openGroup, icon: <Play size={13} />, show: g.kind !== 'temp' && closed > 0 },
    { a: 'close', tip: t.closeGroup, icon: <Power size={13} />, show: g.kind !== 'temp' && row.openCount + row.sleepCount > 0 },
    { a: 'keepAlive', tip: g.keepAlive ? t.keepAliveOff : t.keepAliveGroup, icon: <Zap size={13} />, show: true, on: g.keepAlive },
    { a: 'rename', tip: g.kind === 'normal' ? t.editGroup : t.editGroupFixed, icon: <Pencil size={12} />, show: true },
    { a: 'clearTemp', tip: t.clearTemp, icon: <Trash2 size={13} />, show: g.kind === 'temp' && row.count > 0, danger: true },
    { a: 'delete', tip: t.deleteGroup, icon: <Trash2 size={13} />, show: g.kind === 'normal', danger: true },
  ];
  return (
    <div
      {...rowProps}
      onContextMenu={(e) => {
        e.preventDefault();
        p.onGroupMenu(e, g);
      }}
      className={cn('group/g flex select-none items-center gap-1 rounded-md pr-1 pt-1.5 text-xs font-semibold text-zinc-500 dark:text-zinc-400', cls)}
    >
      <button className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-0.5 py-0.5 outline-none hover:text-zinc-900 focus-visible:ring-1 focus-visible:ring-indigo-400 dark:hover:text-zinc-100" onClick={() => p.onGroupAction('toggle', g)}>
        {g.collapsed ? <ChevronRight size={14} className="shrink-0" /> : <ChevronDown size={14} className="shrink-0" />}
        {g.icon ? (
          // 图标放在同色的淡底块上：emoji 自带颜色，不这样的话看不出分组颜色
          <span
            className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded"
            style={color ? { background: color + '26' } : undefined}
          >
            <SpaceIconView icon={g.icon} color={color} size={12} />
          </span>
        ) : (
          color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
        )}
        <span className={cn('truncate', g.kind === 'temp' && 'italic')} style={color ? { color } : undefined}>
          {name}
        </span>
        {g.keepAlive && <Zap size={12} className="shrink-0 text-amber-500" />}
        {g.discardMinutes != null && (
          <span title={t.discardOwn(t.discardMinutes(g.discardMinutes))} className="inline-flex shrink-0">
            <AlarmClock size={12} className="text-sky-500" />
          </span>
        )}
        <span className="flex shrink-0 items-center gap-1.5 text-zinc-400 group-hover/g:hidden">
          <Count icon={<List size={11} />} n={row.count} tip={t.countTotal(row.count)} />
          {row.openCount > 0 && (
            <Count icon={<span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />} n={row.openCount} tip={t.countRunning(row.openCount)} />
          )}
          {row.sleepCount > 0 && <Count icon={<Moon size={10} />} n={row.sleepCount} tip={t.countSleeping(row.sleepCount)} />}
          {g.kind === 'temp' && p.tempTotal !== undefined && p.tempTotal !== row.count && (
            <Count icon={<Layers size={11} />} n={p.tempTotal} tip={t.countTempAll(p.tempTotal)} />
          )}
        </span>
      </button>
      <div className="hidden items-center group-hover/g:flex">
        {actions
          .filter((x) => x.show)
          .slice(0, 8)
          .map((x) => (
            <IconBtn
              key={x.a}
              title={x.tip}
              onClick={() => p.onGroupAction(x.a, g)}
              className={cn(x.danger && 'hover:text-red-600', x.on && 'text-amber-500')}
            >
              {x.icon}
            </IconBtn>
          ))}
      </div>
    </div>
  );
}

/** 即将休眠的倒计时：圆环随剩余秒数收缩 */
function SleepCountdown({ ms }: { ms: number }) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const frac = Math.max(0, Math.min(1, ms / 30000));
  const C = 2 * Math.PI * 6;
  return (
    <span title={t.sleepIn(sec)} className="inline-flex items-center gap-0.5 text-[10px] font-medium tabular-nums text-indigo-500">
      <svg width="14" height="14" viewBox="0 0 16 16" className={cn(sec <= 5 && 'animate-pulse')}>
        <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="2" />
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - frac)}
          strokeLinecap="round"
          transform="rotate(-90 8 8)"
          style={{ transition: 'stroke-dashoffset 1s linear' }}
        />
      </svg>
      {sec}s
    </span>
  );
}

export function EntryRow({
  row,
  p,
  rowProps,
  cls,
  visibleEntryIds,
}: {
  row: Extract<Row, { kind: 'entry' }>;
  p: Props;
  rowProps: RowProps;
  cls?: string;
  visibleEntryIds: string[];
}) {
  const e = row.entry;
  const open = e.tabId !== NO_TAB;
  const isActive = open && e.tabId === p.activeTabId;
  const otherWindow = open && e.windowId !== p.windowId;
  const sel = p.selected.has(e.id);
  const temp = row.group.kind === 'temp';
  const soon = p.sleepSoon.get(e.id);
  return (
    <div
      {...rowProps}
      onClick={(ev) => p.onEntryClick(ev, e, visibleEntryIds)}
      onAuxClick={(ev) => {
        if (ev.button === 1) {
          ev.preventDefault();
          p.onAction(temp ? 'remove' : open ? 'close' : 'remove', e);
        }
      }}
      onContextMenu={(ev) => {
        ev.preventDefault();
        p.onEntryMenu(ev, e);
      }}
      title={`${e.title}\n${e.url}`}
      className={cn(
        'group/e flex cursor-default select-none items-center gap-2 rounded-md pl-6 pr-1 text-[13px]',
        isActive ? 'bg-indigo-100 dark:bg-indigo-900/50' : sel ? 'bg-sky-100 dark:bg-sky-900/40' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/70',
        cls,
      )}
    >
      <Favicon url={e.url} className={cn(!open && 'opacity-40 grayscale', e.discarded && 'opacity-60')} />
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          !open && 'text-zinc-400 dark:text-zinc-500',
          e.discarded && 'text-zinc-500 dark:text-zinc-400',
          isActive && 'font-medium',
        )}
      >
        {e.title || e.url}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 group-hover/e:hidden">
        {soon !== undefined && <SleepCountdown ms={soon} />}
        {e.audible && <Volume2 size={12} className="text-zinc-400" />}
        {e.keepAlive && <Zap size={12} className="text-amber-500" />}
        {e.discardMinutes != null && (
          <span title={t.discardOwn(t.discardMinutes(e.discardMinutes))} className="inline-flex">
            <AlarmClock size={11} className="text-sky-500" />
          </span>
        )}
        {e.discarded && <Moon size={11} className="text-zinc-400" aria-label={t.sleeping} />}
        {otherWindow && <span className="rounded bg-zinc-200 px-1 text-[10px] text-zinc-500 dark:bg-zinc-700">{t.inOtherWindow}</span>}
      </span>
      <span className="hidden shrink-0 items-center group-hover/e:flex" onClick={(ev) => ev.stopPropagation()}>
        {temp && (
          <IconBtn title={t.keep} onClick={() => p.onAction('keep', e)}>
            <Pin size={13} />
          </IconBtn>
        )}
        {!temp && open && (
          <IconBtn title={t.close} onClick={() => p.onAction('close', e)}>
            <Power size={13} />
          </IconBtn>
        )}
        <IconBtn title={t.remove} onClick={() => p.onAction('remove', e)}>
          {temp ? <X size={14} /> : <Trash2 size={13} />}
        </IconBtn>
      </span>
    </div>
  );
}

/** Chrome 原生分组颜色名 → 色值；用户分组可直接存色值 */
export function colorOf(c: string) {
  const map: Record<string, string> = {
    grey: '#9ca3af',
    blue: '#3b82f6',
    red: '#ef4444',
    yellow: '#eab308',
    green: '#22c55e',
    pink: '#ec4899',
    purple: '#a855f7',
    cyan: '#06b6d4',
    orange: '#f97316',
  };
  return map[c] ?? c;
}
