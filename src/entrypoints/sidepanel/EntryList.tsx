import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight, Ellipsis, Moon, Pin, Play, Plus, Power, Trash2, Volume2, X, Zap } from 'lucide-react';
import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { Entry, Group } from '../../core/model';
import { NO_TAB } from '../../core/model';
import { byOrder } from '../../core/order';
import { t } from '../../i18n/zh';
import { Favicon, IconBtn, cn } from '../../ui/primitives';
import { type DropPos, dropPos, endDrag, getDrag, startDrag } from './dnd';

export type Row =
  | { kind: 'group'; key: string; group: Group; count: number; openCount: number }
  | { kind: 'entry'; key: string; entry: Entry; group: Group }
  | { kind: 'empty'; key: string; group: Group };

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
  onEntryClick(e: React.MouseEvent, entry: Entry, visibleEntryIds: string[]): void;
  onEntryMenu(e: React.MouseEvent, entry: Entry): void;
  onGroupMenu(e: React.MouseEvent, group: Group): void;
  onAction(action: 'keep' | 'close' | 'remove', entry: Entry): void;
  onGroupAction(action: 'toggle' | 'open' | 'close' | 'newtab', group: Group): void;
  onDropEntries(ids: string[], groupId: string, beforeEntryId: string | null): void;
  onDropGroup(groupId: string, beforeGroupId: string | null): void;
}

const H = { group: 30, entry: 28, empty: 24 } as const;

export const EntryList = forwardRef<EntryListHandle, Props>(function EntryList(p, ref) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<{ key: string; pos: DropPos } | null>(null);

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
      out.push({ kind: 'group', key: 'g:' + g.id, group: g, count: all.length, openCount: open.length });
      if (g.collapsed) continue;
      const shown = p.onlyOpen ? open : all;
      if (!shown.length) out.push({ kind: 'empty', key: 'x:' + g.id, group: g });
      for (const e of shown) out.push({ kind: 'entry', key: 'e:' + e.id, entry: e, group: g });
    }
    return out;
  }, [p.groups, byGroup, p.onlyOpen]);

  const visibleEntryIds = useMemo(() => rows.flatMap((r) => (r.kind === 'entry' ? [r.entry.id] : [])), [rows]);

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
          const common = {
            style,
            onDragOver: (e: React.DragEvent) => onDragOver(e, row),
            onDrop: (e: React.DragEvent) => onDrop(e, row),
          };
          if (row.kind === 'group') return <GroupRow key={row.key} row={row} p={p} common={common} cls={indicator(row.key)} />;
          if (row.kind === 'empty')
            return (
              <div key={row.key} {...common} className={cn('pl-7 text-xs leading-6 text-zinc-400', indicator(row.key))}>
                {t.emptyGroup}
              </div>
            );
          return (
            <EntryRow
              key={row.key}
              row={row}
              p={p}
              common={common}
              cls={indicator(row.key)}
              visibleEntryIds={visibleEntryIds}
            />
          );
        })}
      </div>
    </div>
  );
});

type Common = { style: React.CSSProperties; onDragOver: (e: React.DragEvent) => void; onDrop: (e: React.DragEvent) => void };

function GroupRow({ row, p, common, cls }: { row: Extract<Row, { kind: 'group' }>; p: Props; common: Common; cls: string }) {
  const g = row.group;
  const name = g.kind === 'temp' ? t.temp : g.kind === 'default' ? t.default : g.name;
  return (
    <div
      {...common}
      draggable={g.kind === 'normal'}
      onDragStart={(e) => startDrag(e, { type: 'group', id: g.id })}
      onDragEnd={endDrag}
      onContextMenu={(e) => {
        e.preventDefault();
        p.onGroupMenu(e, g);
      }}
      className={cn('group/g flex select-none items-center gap-1 rounded-md pr-1 pt-1.5 text-xs font-semibold text-zinc-500 dark:text-zinc-400', cls)}
    >
      <button className="flex min-w-0 flex-1 items-center gap-1 rounded px-0.5 py-0.5 hover:text-zinc-900 dark:hover:text-zinc-100" onClick={() => p.onGroupAction('toggle', g)}>
        {g.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        {g.color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(g.color) }} />}
        <span className={cn('truncate', g.kind === 'temp' && 'italic')}>{name}</span>
        <span className="shrink-0 font-normal text-zinc-400">
          {row.count}
          {row.openCount > 0 && ` · 开 ${row.openCount}`}
          {g.kind === 'temp' && p.tempTotal !== undefined && p.tempTotal !== row.count && (
            <span title="所有 Space 的临时区共有多少条目"> · 全部 {p.tempTotal}</span>
          )}
        </span>
        {g.keepAlive && <Zap size={12} className="shrink-0 text-amber-500" />}
      </button>
      <div className="hidden items-center group-hover/g:flex">
        <IconBtn title={t.newTabInGroup} onClick={() => p.onGroupAction('newtab', g)}>
          <Plus size={14} />
        </IconBtn>
        {g.kind !== 'temp' && row.openCount < row.count && (
          <IconBtn title={t.openGroup} onClick={() => p.onGroupAction('open', g)}>
            <Play size={13} />
          </IconBtn>
        )}
        {row.openCount > 0 && (
          <IconBtn title={g.kind === 'temp' ? t.clearTemp : t.closeGroup} onClick={() => p.onGroupAction('close', g)}>
            <Power size={13} />
          </IconBtn>
        )}
        <IconBtn title={t.menu} onClick={(e) => p.onGroupMenu(e, g)}>
          <Ellipsis size={14} />
        </IconBtn>
      </div>
    </div>
  );
}

function EntryRow({
  row,
  p,
  common,
  cls,
  visibleEntryIds,
}: {
  row: Extract<Row, { kind: 'entry' }>;
  p: Props;
  common: Common;
  cls: string;
  visibleEntryIds: string[];
}) {
  const e = row.entry;
  const open = e.tabId !== NO_TAB;
  const isActive = open && e.tabId === p.activeTabId;
  const otherWindow = open && e.windowId !== p.windowId;
  const sel = p.selected.has(e.id);
  const temp = row.group.kind === 'temp';
  return (
    <div
      {...common}
      draggable
      onDragStart={(ev) => startDrag(ev, { type: 'entries', ids: sel ? [...p.selected] : [e.id] })}
      onDragEnd={endDrag}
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
        {e.audible && <Volume2 size={12} className="text-zinc-400" />}
        {e.keepAlive && <Zap size={12} className="text-amber-500" />}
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
