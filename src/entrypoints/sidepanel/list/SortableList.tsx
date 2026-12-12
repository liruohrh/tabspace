import { DragOverlay, type DragEndEvent, type DragStartEvent, useDndMonitor } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { motion } from 'motion/react';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Favicon } from '@/components/app/favicon';
import { spring } from '@/components/motion/springs';
import type { Entry } from '@/core/model';
import { t } from '@/i18n/zh';
import { ROW_H, type EntryListHandle, type EntryListProps, type Row, useRows } from './model';
import { EmptyRow, EntryRow, GroupRow, RowEnterContext, type RowProps } from './rows';

/**
 * 不用虚拟滚动的列表（默认）：所有行都渲染，拖拽用 dnd-kit——拖动时其他行平滑让位，也支持键盘拖拽。
 * 拖拽的 DndContext 放在 App 里，好让顶部的 Space 图标也能接收条目（见 SpaceBar 的 useDroppable）。
 */
export const SortableEntryList = forwardRef<EntryListHandle, EntryListProps>(function SortableEntryList(p, ref) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { rows, byGroup, visibleEntryIds } = useRows(p);
  const keys = useMemo(() => rows.map((r) => r.key), [rows]);
  const [active, setActive] = useState<{ row: Row; count: number } | null>(null);
  // 首屏的行不做进场动画，之后新出现的行（新标签、展开分组）才做
  const enter = useRef({ current: false }).current;
  useEffect(() => {
    const timer = setTimeout(() => (enter.current = true), 400);
    return () => clearTimeout(timer);
  }, [enter]);

  useImperativeHandle(ref, () => ({
    scrollToEntry(id) {
      // 注意：scrollIntoView 在新版 Chrome 里返回 Promise，这里不能把它当返回值
      scrollRef.current?.querySelector(`[data-row="e:${window.CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    },
    scrollToGroup(id) {
      scrollRef.current?.querySelector(`[data-row="g:${window.CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    },
  }));

  const dragIds = (row: Row) => (row.kind === 'entry' ? (p.selected.has(row.entry.id) ? [...p.selected] : [row.entry.id]) : []);

  const onStart = (e: DragStartEvent) => {
    const row = rows.find((r) => r.key === e.active.id);
    if (row) setActive({ row, count: dragIds(row).length });
  };

  const onEnd = ({ active: a, over }: DragEndEvent) => {
    setActive(null);
    const aKey = String(a.id);
    const oKey = over ? String(over.id) : '';
    if (!oKey || aKey === oKey) return;
    const aRow = rows.find((r) => r.key === aKey);
    if (!aRow) return;

    // 拖到顶部 Space 图标上
    if (oKey.startsWith('s:')) {
      if (aRow.kind === 'entry') p.onDropToSpace(dragIds(aRow), oKey.slice(2));
      return;
    }
    const ai = keys.indexOf(aKey);
    const oi = keys.indexOf(oKey);
    if (ai < 0 || oi < 0) return;
    const down = ai < oi; // 往下拖：放在目标之后；往上拖：放在目标之前（和让位动画一致）
    const oRow = rows[oi];

    if (aRow.kind === 'entry') {
      const ids = dragIds(aRow);
      const moving = new Set(ids);
      /** 某分组里，从 entry 之后（不含被拖动的）第一个条目 */
      const nextIn = (gid: string, after: Entry | null) => {
        const list = (byGroup.get(gid) ?? []).filter((e) => !moving.has(e.id));
        if (!after) return list[0]?.id ?? null;
        const i = list.findIndex((e) => e.order > after.order);
        return i < 0 ? null : list[i].id;
      };
      if (oRow.kind === 'entry') {
        const before = down ? nextIn(oRow.group.id, oRow.entry) : oRow.entry.id;
        p.onDropEntries(ids, oRow.group.id, before);
      } else if (oRow.kind === 'empty') {
        p.onDropEntries(ids, oRow.group.id, null);
      } else if (down) {
        // 往下越过分组标题：放到这个分组最前面
        p.onDropEntries(ids, oRow.group.id, nextIn(oRow.group.id, null));
      } else {
        // 往上越过分组标题：放到上一个分组的末尾（没有上一个分组就放到这个分组最前面）
        const prev = rows.slice(0, oi).reverse().find((r) => r.kind === 'group');
        if (prev?.kind === 'group') p.onDropEntries(ids, prev.group.id, null);
        else p.onDropEntries(ids, oRow.group.id, nextIn(oRow.group.id, null));
      }
    } else if (aRow.kind === 'group') {
      // 分组排序：目标所在分组之前（往上）或之后（往下）；只在普通分组之间排
      const order = p.groups.filter((g) => g.id !== aRow.group.id);
      const ti = order.findIndex((g) => g.id === oRow.group.id);
      if (ti < 0) return;
      const rest = order.slice(down ? ti + 1 : ti);
      p.onDropGroup(aRow.group.id, rest.find((g) => g.kind === 'normal')?.id ?? null);
    }
  };

  useDndMonitor({ onDragStart: onStart, onDragEnd: onEnd, onDragCancel: () => setActive(null) });

  return (
    <RowEnterContext.Provider value={enter}>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        <SortableContext items={keys} strategy={verticalListSortingStrategy}>
          {rows.map((row) => (
            <SortableRow key={row.key} row={row} p={p} visibleEntryIds={visibleEntryIds} />
          ))}
        </SortableContext>
        <DragOverlay dropAnimation={null}>{active && <DragGhost row={active.row} count={active.count} />}</DragOverlay>
      </div>
    </RowEnterContext.Provider>
  );
});

/** 拖动中跟着指针的“卡片”：抬起时轻微放大、倾斜，多选时右上角显示数量 */
function DragGhost({ row, count }: { row: Row; count: number }) {
  return (
    <motion.div
      initial={{ scale: 1, rotate: 0 }}
      animate={{ scale: 1.03, rotate: -1.2 }}
      transition={spring.snappy}
      className="relative flex items-center gap-2 rounded-lg border bg-popover px-2 py-1 text-[13px] text-popover-foreground shadow-float ring-1 ring-primary/30"
    >
      {row.kind === 'entry' ? (
        <>
          <Favicon url={row.entry.url} />
          <span className="truncate">{row.entry.title || row.entry.url}</span>
          {count > 1 && (
            <motion.span
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={spring.snappy}
              className="absolute -top-2 -right-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground shadow-soft"
            >
              {count}
            </motion.span>
          )}
        </>
      ) : row.kind === 'group' ? (
        <span className="font-semibold">{row.group.kind === 'normal' ? row.group.name : t.default}</span>
      ) : null}
    </motion.div>
  );
}

function SortableRow({ row, p, visibleEntryIds }: { row: Row; p: EntryListProps; visibleEntryIds: string[] }) {
  // 只有条目和普通分组能拖；临时区、默认分组的标题和空分组占位只能作为放置目标
  const canDrag = row.kind === 'entry' || (row.kind === 'group' && row.group.kind === 'normal' && p.canReorderGroups);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging, isOver } = useSortable({
    id: row.key,
    disabled: canDrag ? undefined : { draggable: true, droppable: false },
  });
  const rowProps: RowProps = {
    ref: setNodeRef,
    style: { transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.3 : undefined, minHeight: row.kind === 'group' ? undefined : ROW_H[row.kind] },
    ...(canDrag ? { ...attributes, ...listeners } : {}),
    ...({ 'data-row': row.key } as RowProps),
  };
  const cls = isOver && row.kind !== 'entry' ? 'bg-drop' : undefined;
  if (row.kind === 'group') return <GroupRow row={row} p={p} rowProps={rowProps} cls={cls} />;
  if (row.kind === 'empty') return <EmptyRow rowProps={rowProps} cls={cls} />;
  return <EntryRow row={row} p={p} rowProps={rowProps} visibleEntryIds={visibleEntryIds} />;
}
