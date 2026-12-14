import { useVirtualizer } from '@tanstack/react-virtual';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Entry } from '@/core/model';
import { cn } from '@/lib/utils';
import { type DropPos, dropPos, endDrag, getDrag, onNativeDragEnd, startDrag } from './dnd';
import { ROW_H, type EntryListHandle, type EntryListProps, type Row, useRows } from './model';
import { EmptyRow, EntryRow, GroupRow, type RowProps } from './rows';

/** 当前拖放指示：目标是哪一行、放在前/后/里面；mode 用于区分条目拖动和分组拖动（分组的 into 即合并） */
interface DropState {
  key: string;
  pos: DropPos;
  mode: 'entries' | 'group';
}

/**
 * 虚拟滚动列表：只渲染看得见的行，条目上万时也流畅。
 * 虚拟滚动下屏幕外的行不存在，拖拽库无法工作，所以用浏览器原生拖拽（没有让位动画）。
 * 拖动中悬停 Space 图标会切换 Space：列表保持挂载，拖拽数据在模块变量里，源行卸载后仍可放到新 Space 的行上。
 */
export const VirtualEntryList = forwardRef<EntryListHandle, EntryListProps>(function VirtualEntryList(p, ref) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<DropState | null>(null);
  const { rows, byGroup, visibleEntryIds } = useRows(p);

  // 原生拖拽结束（放下 / Esc 取消 / 源行已卸载）时清掉指示线，避免残留
  useEffect(
    () =>
      onNativeDragEnd(() => {
        setDrop((cur) => (cur ? null : cur));
      }),
    [],
  );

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
    scrollToTop() {
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
    },
  }));

  /** 条目放到某行之后时的 beforeEntryId（基于完整分组顺序，而不是过滤后的） */
  const afterId = (entry: Entry) => {
    const list = byGroup.get(entry.groupId) ?? [];
    const i = list.findIndex((e) => e.id === entry.id);
    return list[i + 1]?.id ?? null;
  };

  /** 分组拖到该行时是否在同 Space 的普通分组之间排序（否则一律合并进目标分组） */
  const canOrderGroup = (row: Row, sourceGroupId: string, sourceSpaceId: string) =>
    row.kind === 'group' && row.group.kind === 'normal' && row.group.id !== sourceGroupId && row.group.spaceId === sourceSpaceId && p.canReorderGroups;

  const onDragOver = (e: React.DragEvent, row: Row) => {
    const d = getDrag();
    if (!d) return;
    if (d.type === 'entries') {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      // 条目行 / 分组标题：上/下半区 = 放在前面 / 后面；空分组 = 放进该组
      setDrop({ key: row.key, pos: row.kind === 'empty' ? 'into' : dropPos(e, false), mode: 'entries' });
    } else if (d.type === 'group') {
      // 拖到源分组自己的行上：不做任何事（不阻止默认，也就不会触发 drop）
      if (row.group.id === d.id) {
        setDrop((cur) => (cur ? null : cur));
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      // 同 Space + 自动排序之外的普通分组标题行：上/下 = 排序前 / 后；其余（条目行、空行、不同 Space、临时区、默认分组、自动排序）合并进目标分组
      setDrop({ key: row.key, pos: canOrderGroup(row, d.id, d.spaceId) ? dropPos(e, false) : 'into', mode: 'group' });
    }
  };

  const onDrop = (e: React.DragEvent, row: Row) => {
    const d = getDrag();
    e.preventDefault();
    setDrop(null);
    endDrag();
    if (!d) return;
    if (d.type === 'entries') {
      if (row.kind === 'entry') {
        const pos = dropPos(e, false);
        const before = pos === 'before' ? row.entry.id : afterId(row.entry);
        if (d.ids.includes(before ?? '')) return;
        p.onDropEntries(d.ids, row.group.id, before);
      } else if (row.kind === 'group') {
        // 分组标题上半 → 放到该组最前；下半 → 放到该组最后
        const pos = dropPos(e, false);
        const first = (byGroup.get(row.group.id) ?? []).find((x) => !d.ids.includes(x.id));
        p.onDropEntries(d.ids, row.group.id, pos === 'before' ? (first?.id ?? null) : null);
      } else p.onDropEntries(d.ids, row.group.id, null);
      return;
    }
    if (d.type !== 'group') return;
    const target = row.group;
    if (target.id === d.id) return;
    if (!canOrderGroup(row, d.id, d.spaceId)) {
      p.onMergeGroup(d.id, target.id);
      return;
    }
    // 同 Space 普通分组标题行：上/下半区排序（整行都用于排序，不再在标题行上合并）
    const pos = dropPos(e, false);
    const normals = p.groups.filter((g) => g.kind === 'normal' && g.id !== d.id);
    const i = normals.findIndex((g) => g.id === target.id);
    const before = pos === 'before' ? target.id : (normals[i + 1]?.id ?? null);
    p.onDropGroup(d.id, before);
  };

  const indicator = (key: string) =>
    drop?.key === key
      ? drop.pos === 'before'
        ? 'shadow-[inset_0_2px_0_0_var(--color-primary)]'
        : drop.pos === 'after'
          ? 'shadow-[inset_0_-2px_0_0_var(--color-primary)]'
          : 'bg-drop'
      : '';
  /** 分组拖动时的意图，方便 e2e / 调试：merge | before | after */
  const dropAttr = (key: string) => (drop?.key === key && drop.mode === 'group' ? (drop.pos === 'into' ? 'merge' : drop.pos) : undefined);

  return (
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2"
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDrop((cur) => (cur ? null : cur));
      }}
    >
      <div style={{ height: v.getTotalSize(), position: 'relative' }}>
        {v.getVirtualItems().map((vi) => {
          const row = rows[vi.index];
          const style = { position: 'absolute' as const, top: 0, left: 0, right: 0, height: vi.size, transform: `translateY(${vi.start}px)` };
          const common: RowProps = {
            style,
            // dragenter 也更新指示：Chrome 在指针停住后可能不再派发 dragover，只靠 dragover 会让指示停在上一行
            onDragEnter: (e: React.DragEvent) => onDragOver(e, row),
            onDragOver: (e: React.DragEvent) => onDragOver(e, row),
            onDrop: (e: React.DragEvent) => onDrop(e, row),
            ...({ 'data-drop': dropAttr(row.key) } as RowProps),
          };
          if (row.kind === 'group') {
            // 普通分组在任何排序设置下都能拖（自动排序时拖到别的分组是合并，拖到 Space 图标是移动）
            const draggable = row.group.kind === 'normal';
            const rp: RowProps = draggable
              ? {
                  ...common,
                  draggable,
                  onDragStart: (e) => startDrag(e, { type: 'group', id: row.group.id, spaceId: row.group.spaceId }),
                  onDragEnd: endDrag,
                }
              : common;
            return <GroupRow key={row.key} row={row} p={p} rowProps={rp} cls={cn(indicator(row.key))} />;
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
