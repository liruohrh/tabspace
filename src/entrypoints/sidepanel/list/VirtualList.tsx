import { useVirtualizer } from '@tanstack/react-virtual';
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import type { Entry } from '@/core/model';
import { cn } from '@/lib/utils';
import { type DropPos, dropPos, endDrag, getDrag, startDrag } from './dnd';
import { ROW_H, type EntryListHandle, type EntryListProps, type Row, useRows } from './model';
import { EmptyRow, EntryRow, GroupRow, type RowProps } from './rows';

/**
 * 虚拟滚动列表：只渲染看得见的行，条目上万时也流畅。
 * 虚拟滚动下屏幕外的行不存在，拖拽库无法工作，所以用浏览器原生拖拽（没有让位动画）。
 */
export const VirtualEntryList = forwardRef<EntryListHandle, EntryListProps>(function VirtualEntryList(p, ref) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<{ key: string; pos: DropPos } | null>(null);
  const { rows, byGroup, visibleEntryIds } = useRows(p);

  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => ROW_H[rows[i].kind],
    overscan: 12,
    getItemKey: (i) => rows[i].key,
  });

  useImperativeHandle(ref, () => ({
    scrollToEntry(id) {
      const i = rows.findIndex((r) => r.kind === 'entry' && r.entry.id === id);
      if (i >= 0) v.scrollToIndex(i, { align: 'auto' });
    },
    scrollToGroup(id) {
      const i = rows.findIndex((r) => r.kind === 'group' && r.group.id === id);
      if (i >= 0) v.scrollToIndex(i, { align: 'auto' });
    },
  }));

  /** 条目放到某行之后时的 beforeEntryId（基于完整分组顺序，而不是过滤后的） */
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
        ? 'shadow-[inset_0_2px_0_0_var(--color-primary)]'
        : drop.pos === 'after'
          ? 'shadow-[inset_0_-2px_0_0_var(--color-primary)]'
          : 'bg-drop'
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
            const draggable = row.group.kind === 'normal' && p.canReorderGroups;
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
          return <EntryRow key={row.key} row={row} p={p} rowProps={rp} cls={cn(indicator(row.key))} visibleEntryIds={visibleEntryIds} />;
        })}
      </div>
    </div>
  );
});
