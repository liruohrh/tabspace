import { AlarmClock, ChevronRight, FolderInput, FolderPlus, Layers, List, Moon, Pencil, Pin, Play, Plus, Power, Trash2, Volume2, X, Zap } from 'lucide-react';
import { type ReactNode, createContext, useContext, useState } from 'react';
import { Favicon } from '@/components/app/favicon';
import { IconButton } from '@/components/app/icon-button';
import { SpaceIconView } from '@/components/app/space-icon';
import { Badge } from '@/components/ui/badge';
import { colorOf } from '@/core/autoStyle';
import { NO_TAB } from '@/core/model';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { Stat } from '../Stat';
import type { EntryListProps, GroupAction, Row } from './model';

/** 行的外层属性：由列表实现提供（拖拽绑定、定位样式、ref） */
export type RowProps = React.HTMLAttributes<HTMLDivElement> & { ref?: React.Ref<HTMLDivElement> };

/**
 * 列表挂载一会儿之后才出现的行（新开的标签、展开分组）做进场动画；首屏和虚拟滚动滚出来的行不做。
 * 值是一个 ref：列表挂载后把它设为 true。
 */
export const RowEnterContext = createContext<{ current: boolean }>({ current: false });

function useEnterClass() {
  const ctx = useContext(RowEnterContext);
  const [enter] = useState(() => ctx.current);
  return enter ? 'animate-in fade-in-0 slide-in-from-left-1 duration-200 ease-out motion-reduce:animate-none' : '';
}

export function EmptyRow({ rowProps, cls }: { rowProps: RowProps; cls?: string }) {
  return (
    <div {...rowProps} className={cn('pl-7 text-xs leading-6 text-muted-foreground/70 italic', cls)}>
      {t.emptyGroup}
    </div>
  );
}

export function GroupRow({ row, p, rowProps, cls }: { row: Extract<Row, { kind: 'group' }>; p: EntryListProps; rowProps: RowProps; cls?: string }) {
  const g = row.group;
  const name = g.kind === 'temp' ? t.temp : g.kind === 'default' ? t.default : g.name;
  const closed = row.count - row.openCount - row.sleepCount;
  const color = g.color ? colorOf(g.color) : undefined;
  // 标题上直接放常用操作；完整操作在右键菜单里
  const actions: { a: GroupAction; tip: string; icon: ReactNode; show: boolean; danger?: boolean; on?: boolean }[] = [
    { a: 'newtab', tip: t.newTabInGroup, icon: <Plus />, show: true },
    { a: 'tempToDefault', tip: t.tempToDefault, icon: <FolderInput />, show: g.kind === 'temp' && row.count > 0 },
    { a: 'tempToNewGroup', tip: t.tempToNewGroup, icon: <FolderPlus />, show: g.kind === 'temp' && row.count > 0 },
    { a: 'open', tip: t.openGroup, icon: <Play />, show: closed > 0 },
    { a: 'close', tip: t.closeGroup, icon: <Power />, show: row.openCount + row.sleepCount > 0 },
    { a: 'keepAlive', tip: g.keepAlive ? t.keepAliveOff : t.keepAliveGroup, icon: <Zap />, show: true, on: g.keepAlive },
    { a: 'rename', tip: g.kind === 'normal' ? t.editGroup : t.editGroupFixed, icon: <Pencil />, show: true },
    { a: 'clearTemp', tip: t.clearTemp, icon: <Trash2 />, show: g.kind === 'temp' && row.count > 0, danger: true },
    { a: 'delete', tip: t.deleteGroup, icon: <Trash2 />, show: g.kind === 'normal', danger: true },
  ];
  return (
    <div
      {...rowProps}
      onContextMenu={(e) => {
        e.preventDefault();
        p.onGroupMenu(e, g);
      }}
      className={cn('group/g flex items-center gap-1 rounded-md pt-1.5 pr-1 text-xs font-semibold text-muted-foreground select-none', cls)}
    >
      <button
        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-0.5 py-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        aria-expanded={!g.collapsed}
        onClick={() => p.onGroupAction('toggle', g)}
      >
        <ChevronRight size={14} className={cn('shrink-0 transition-transform duration-200 ease-out', !g.collapsed && 'rotate-90')} />
        {g.icon ? (
          // 图标放在同色的淡底块上：emoji 自带颜色，不这样的话看不出分组颜色
          <span className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px]" style={color ? { background: color + '26' } : undefined}>
            <SpaceIconView icon={g.icon} color={color} size={12} />
          </span>
        ) : (
          color && <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />
        )}
        <span className={cn('truncate', g.kind === 'temp' && 'italic')} style={color ? { color } : undefined}>
          {name}
        </span>
        {g.keepAlive && <Zap size={12} className="shrink-0 text-warning" />}
        {g.discardMinutes != null && (
          <span data-tip={t.discardOwn(t.discardMinutes(g.discardMinutes))} className="inline-flex shrink-0">
            <AlarmClock size={12} className="text-info" />
          </span>
        )}
        <span className="flex shrink-0 items-center gap-1.5 font-normal text-muted-foreground/80 group-hover/g:hidden">
          <Stat icon={<List size={11} />} n={row.count} tip={t.countTotal(row.count)} />
          {row.openCount > 0 && <Stat icon={<span className="size-1.5 rounded-full bg-success" />} n={row.openCount} tip={t.countRunning(row.openCount)} />}
          {row.sleepCount > 0 && <Stat icon={<Moon size={10} />} n={row.sleepCount} tip={t.countSleeping(row.sleepCount)} />}
          {g.kind === 'temp' && p.tempTotal !== undefined && p.tempTotal !== row.count && (
            <Stat icon={<Layers size={11} />} n={p.tempTotal} tip={t.countTempAll(p.tempTotal)} />
          )}
        </span>
      </button>
      <div className="hidden items-center gap-px group-hover/g:flex group-focus-within/g:flex">
        {actions
          .filter((x) => x.show)
          .map((x) => (
            <IconButton
              key={x.a}
              label={x.tip}
              active={x.on}
              onClick={() => p.onGroupAction(x.a, g)}
              className={cn(x.danger && 'hover:bg-destructive/10 hover:text-destructive', x.on && 'text-warning hover:text-warning')}
            >
              {x.icon}
            </IconButton>
          ))}
      </div>
    </div>
  );
}

/** 即将休眠的倒计时：圆环随剩余秒数收缩 */
function SleepCountdown({ ms, closesTab }: { ms: number; closesTab: boolean }) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const frac = Math.max(0, Math.min(1, ms / 30000));
  const C = 2 * Math.PI * 6;
  return (
    <span data-tip={closesTab ? t.sleepCloseIn(sec) : t.sleepIn(sec)} className="inline-flex items-center gap-0.5 text-[10px] font-medium text-primary tabular-nums">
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
  p: EntryListProps;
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
  const enter = useEnterClass();
  return (
    <div
      {...rowProps}
      onClick={(ev) => p.onEntryClick(ev, e, visibleEntryIds)}
      onAuxClick={(ev) => {
        if (ev.button === 1) {
          ev.preventDefault();
          p.onAction(open ? 'close' : 'remove', e);
        }
      }}
      onContextMenu={(ev) => {
        ev.preventDefault();
        p.onEntryMenu(ev, e);
      }}
      title={`${e.title}\n${e.url}`}
      data-active={isActive || undefined}
      aria-selected={sel || undefined}
      className={cn(
        'group/e relative flex cursor-default items-center gap-2 rounded-md pr-1 pl-6 text-[13px] outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50',
        // 当前标签：强调色淡底 + 左侧强调条
        isActive
          ? 'bg-highlight before:absolute before:inset-y-[7px] before:left-2 before:w-[3px] before:rounded-full before:bg-primary'
          : sel
            ? 'bg-selection'
            : 'hover:bg-muted',
        enter,
        cls,
      )}
    >
      <Favicon url={e.url} className={cn(!open && 'opacity-40 grayscale', e.discarded && 'opacity-60')} />
      <span className={cn('min-w-0 flex-1 truncate', !open && 'text-muted-foreground', e.discarded && 'text-muted-foreground', isActive && 'font-medium text-foreground')}>
        {e.title || e.url}
      </span>
      <span className="flex shrink-0 items-center gap-1 text-muted-foreground group-hover/e:hidden">
        {soon !== undefined && <SleepCountdown ms={soon} closesTab={p.sleepClosesTab} />}
        {e.audible && <Volume2 size={12} />}
        {e.keepAlive && <Zap size={12} className="text-warning" />}
        {e.discardMinutes != null && (
          <span data-tip={t.discardOwn(t.discardMinutes(e.discardMinutes))} className="inline-flex">
            <AlarmClock size={11} className="text-info" />
          </span>
        )}
        {e.discarded && <Moon size={11} aria-label={t.sleeping} />}
        {otherWindow && (
          <Badge variant="secondary" className="h-4 rounded px-1 text-[10px] font-normal">
            {t.inOtherWindow}
          </Badge>
        )}
      </span>
      <span className="hidden shrink-0 items-center group-hover/e:flex" onClick={(ev) => ev.stopPropagation()}>
        {temp && (
          <IconButton label={t.keep} onClick={() => p.onAction('keep', e)}>
            <Pin />
          </IconButton>
        )}
        {open && (
          <IconButton label={t.close} onClick={() => p.onAction('close', e)}>
            <Power />
          </IconButton>
        )}
        <IconButton label={t.remove} onClick={() => p.onAction('remove', e)} className="hover:bg-destructive/10 hover:text-destructive">
          {temp ? <X /> : <Trash2 />}
        </IconButton>
      </span>
    </div>
  );
}
