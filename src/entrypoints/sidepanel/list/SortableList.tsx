import { type DragEndEvent, type DragMoveEvent, DragOverlay, type DragStartEvent, type Over, useDndMonitor } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { motion } from 'motion/react';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Favicon } from '@/components/app/favicon';
import { spring } from '@/components/motion/springs';
import type { Entry, Group } from '@/core/model';
import { t } from '@/i18n/zh';
import type { DropHintPos } from './dnd';
import { ROW_H, type EntryListHandle, type EntryListProps, type Row, useRows } from './model';
import { EmptyRow, EntryRow, GroupRow, RowEnterContext, type RowProps } from './rows';

type DropHint = { key: string; pos: DropHintPos };
interface RectLike {
  top: number;
  height: number;
}

/** 拖拽开始时的 active 行快照：悬停切换 Space 后当前 rows 已是目标 Space 的，不能再去当前 rows 里找旧行 */
interface ActiveInfo {
  row: Row;
  key: string;
  /** 条目拖动时带上的条目 id（含多选） */
  ids: string[];
  /** 是否是指针拖拽（键盘拖拽没有指针坐标，保留原来的方向排序行为） */
  pointer: boolean;
}

/**
 * 不用虚拟滚动的列表（默认）：所有行都渲染，拖拽用 dnd-kit——拖动时其他行平滑让位，也支持键盘拖拽。
 * 拖拽的 DndContext 放在 App 里，好让顶部的 Space 图标也能接收条目（见 SpaceBar 的 useDroppable）。
 *
 * 拖动中悬停 Space 图标会切换 Space（列表保持挂载）：active 行快照存在 ref 里，onEnd / 提示都按
 * 当前 rows 解析目标、按指针位置决定跨 Space 的放置意图，并用旧的 active 行作为拖拽源。
 */
export const SortableEntryList = forwardRef<EntryListHandle, EntryListProps>(function SortableEntryList(p, ref) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { rows, byGroup, visibleEntryIds } = useRows(p);
  const keys = useMemo(() => rows.map((r) => r.key), [rows]);
  const [active, setActive] = useState<{ row: Row; count: number } | null>(null);
  const [hint, setHint] = useState<DropHint | null>(null);

  // 拖拽监听只注册一次：处理函数里读这些 ref，避免 Space 切换重渲染时监听器反复装卸而丢掉本次拖动
  const pRef = useRef(p);
  pRef.current = p;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const byGroupRef = useRef(byGroup);
  byGroupRef.current = byGroup;
  const activeRef = useRef<ActiveInfo | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const hintRef = useRef<DropHint | null>(null);

  // 首屏的行不做进场动画，之后新出现的行（新标签、展开分组）才做
  const enter = useRef({ current: false }).current;
  useEffect(() => {
    const timer = setTimeout(() => (enter.current = true), 400);
    return () => clearTimeout(timer);
  }, [enter]);

  // 拖拽中记录真实指针位置：跨 Space 时按指针在目标行的上半 / 下半决定放置位置；键盘拖拽不记录
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (activeRef.current?.pointer) pointerRef.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  useImperativeHandle(ref, () => ({
    scrollToEntry(id) {
      // 注意：scrollIntoView 在新版 Chrome 里返回 Promise，这里不能把它当返回值
      scrollRef.current?.querySelector(`[data-row="e:${window.CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    },
    scrollToGroup(id) {
      scrollRef.current?.querySelector(`[data-row="g:${window.CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    },
  }));

  const applyHint = useCallback((h: DropHint | null) => {
    const prev = hintRef.current;
    if (prev?.key === h?.key && prev?.pos === h?.pos) return;
    hintRef.current = h;
    setHint(h);
  }, []);

  /**
   * 分组拖到某一行时的意图：
   * - 目标就是源分组 / 源组的条目：无操作；
   * - 不同 Space、自动排序、目标不是普通分组、目标是条目行 / 空行：合并进目标分组；
   * - 同 Space 且可排序、目标是普通分组标题行：中间 50% 合并，上下 25% 排序（键盘拖拽沿用原来的方向排序）。
   * 注意用 dnd-kit 的 over.rect（不含让位平移的行布局位置）：拖到目标标题行的中间 50% 时 over 正好是它，
   * 指针相对它自己的布局位置判断；用屏幕上被让位平移过的位置会让合并区落不到目标行上。
   */
  const groupIntent = useCallback(
    (source: Group, oRow: Row, targetRect: RectLike | null, pointer: { x: number; y: number } | null, activeKey: string): DropHintPos | null => {
      const target = oRow.group;
      if (target.id === source.id) return null;
      const pp = pRef.current;
      const sameSpace = target.spaceId === source.spaceId;
      if (!sameSpace || !pp.canReorderGroups) return 'merge';
      // 目标不是普通分组 / 不是分组标题行（条目行、空行、默认分组、临时区）：都按合并处理
      if (target.kind !== 'normal' || oRow.kind !== 'group') return 'merge';
      if (pointer) {
        if (!targetRect || targetRect.height <= 0) return 'merge';
        const ratio = (pointer.y - targetRect.top) / targetRect.height;
        if (ratio < 0.25) return 'before';
        if (ratio > 0.75) return 'after';
        return 'merge';
      }
      // 键盘拖拽没有指针坐标：保留原来按上下方向排序的行为（不做合并）
      const ai = keysRef.current.indexOf(activeKey);
      const oi = keysRef.current.indexOf(oRow.key);
      if (ai < 0 || oi < 0) return 'before';
      return ai < oi ? 'after' : 'before';
    },
    [],
  );

  const hintFor = useCallback(
    (over: Over | null): DropHint | null => {
      const info = activeRef.current;
      if (!info || !info.pointer || info.row.kind !== 'group' || !over) return null;
      const oKey = String(over.id);
      if (oKey.startsWith('s:')) return null;
      const oi = keysRef.current.indexOf(oKey);
      if (oi < 0) return null;
      const oRow = rowsRef.current[oi];
      const pointer = pointerRef.current;
      if (!pointer) return null;
      const pos = groupIntent(info.row.group, oRow, over.rect, pointer, info.key);
      return pos ? { key: oKey, pos } : null;
    },
    [groupIntent],
  );

  const onStart = useCallback(
    (ev: DragStartEvent) => {
      const row = rowsRef.current.find((r) => r.key === String(ev.active.id));
      if (!row) return;
      const pp = pRef.current;
      const ids = row.kind === 'entry' ? (pp.selected.has(row.entry.id) ? [...pp.selected] : [row.entry.id]) : [];
      const act = ev.activatorEvent as unknown as Partial<PointerEvent>;
      const pointer = typeof act.clientX === 'number' && typeof act.clientY === 'number' ? { x: act.clientX, y: act.clientY } : null;
      pointerRef.current = pointer;
      activeRef.current = { row, key: row.key, ids, pointer: pointer !== null };
      applyHint(null);
      setActive({ row, count: ids.length });
    },
    [applyHint],
  );

  const onMove = useCallback(
    (ev: DragMoveEvent) => {
      applyHint(hintFor(ev.over));
    },
    [applyHint, hintFor],
  );

  const onEnd = useCallback(
    (ev: DragEndEvent) => {
      const info = activeRef.current;
      const pointer = info?.pointer ? pointerRef.current : null;
      activeRef.current = null;
      pointerRef.current = null;
      applyHint(null);
      setActive(null);
      if (!info) return;

      const pp = pRef.current;
      const rows = rowsRef.current;
      const keys = keysRef.current;
      const byGroup = byGroupRef.current;
      const aRow = info.row;
      const aKey = info.key;
      const oKey = ev.over ? String(ev.over.id) : '';
      if (!oKey || aKey === oKey) return;

      // 拖到顶部 Space 图标上：条目 → 移到该 Space；分组 → 移到该 Space（独立分组）；拖回源 Space 忽略
      if (oKey.startsWith('s:')) {
        const spaceId = oKey.slice(2);
        if (aRow.kind === 'entry') pp.onDropToSpace(info.ids, spaceId);
        else if (aRow.kind === 'group' && spaceId !== aRow.group.spaceId) pp.onDropGroupToSpace(aRow.group.id, spaceId);
        return;
      }

      const oi = keys.indexOf(oKey);
      if (oi < 0) return;
      const oRow = rows[oi];

      if (aRow.kind === 'entry') {
        const ids = info.ids;
        const moving = new Set(ids);
        /** 某分组里，从 entry 之后（不含被拖动的）第一个条目 */
        const nextIn = (gid: string, after: Entry | null) => {
          const list = (byGroup.get(gid) ?? []).filter((e) => !moving.has(e.id));
          if (!after) return list[0]?.id ?? null;
          const i = list.findIndex((e) => e.order > after.order);
          return i < 0 ? null : list[i].id;
        };
        const ai = keys.indexOf(aKey);
        if (ai < 0) {
          // 悬停切换过 Space：active 行来自旧 Space，按指针在目标行上半 / 下半决定放到目标前 / 后
          if (oRow.kind === 'entry') {
            const rect = ev.over?.rect ?? null;
            const upper = !pointer || !rect || pointer.y < rect.top + rect.height / 2;
            pp.onDropEntries(ids, oRow.group.id, upper ? oRow.entry.id : nextIn(oRow.group.id, oRow.entry));
          } else {
            // 分组标题 / 空分组占位：追加到该分组
            pp.onDropEntries(ids, oRow.group.id, null);
          }
          return;
        }
        const down = ai < oi; // 往下拖：放在目标之后；往上拖：放在目标之前（和让位动画一致）
        if (oRow.kind === 'entry') {
          const before = down ? nextIn(oRow.group.id, oRow.entry) : oRow.entry.id;
          pp.onDropEntries(ids, oRow.group.id, before);
        } else if (oRow.kind === 'empty') {
          pp.onDropEntries(ids, oRow.group.id, null);
        } else if (down) {
          // 往下越过分组标题：放到这个分组最前面
          pp.onDropEntries(ids, oRow.group.id, nextIn(oRow.group.id, null));
        } else {
          // 往上越过分组标题：放到上一个分组的末尾（没有上一个分组就放到这个分组最前面）
          const prev = rows.slice(0, oi).reverse().find((r) => r.kind === 'group');
          if (prev?.kind === 'group') pp.onDropEntries(ids, prev.group.id, null);
          else pp.onDropEntries(ids, oRow.group.id, nextIn(oRow.group.id, null));
        }
        return;
      }

      if (aRow.kind === 'group') {
        const source = aRow.group;
        const intent = groupIntent(source, oRow, ev.over?.rect ?? null, pointer, aKey);
        if (!intent) return;
        if (intent === 'merge') {
          pp.onMergeGroup(source.id, oRow.group.id);
          return;
        }
        // 同 Space 普通分组之间排序：before → 目标分组前；after → 目标分组后一个普通分组前
        if (intent === 'before') pp.onDropGroup(source.id, oRow.group.id);
        else {
          const order = pp.groups.filter((g) => g.id !== source.id);
          const ti = order.findIndex((g) => g.id === oRow.group.id);
          if (ti < 0) return;
          pp.onDropGroup(source.id, order.slice(ti + 1).find((g) => g.kind === 'normal')?.id ?? null);
        }
      }
    },
    [applyHint, groupIntent],
  );

  const onCancel = useCallback(() => {
    activeRef.current = null;
    pointerRef.current = null;
    applyHint(null);
    setActive(null);
  }, [applyHint]);

  const listener = useMemo(
    () => ({ onDragStart: onStart, onDragMove: onMove, onDragOver: onMove, onDragEnd: onEnd, onDragCancel: onCancel }),
    [onStart, onMove, onEnd, onCancel],
  );
  useDndMonitor(listener);

  return (
    <RowEnterContext.Provider value={enter}>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        <SortableContext items={keys} strategy={verticalListSortingStrategy}>
          {rows.map((row) => (
            <SortableRow key={row.key} row={row} p={p} visibleEntryIds={visibleEntryIds} hint={hint?.key === row.key ? hint.pos : undefined} />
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

function SortableRow({ row, p, visibleEntryIds, hint }: { row: Row; p: EntryListProps; visibleEntryIds: string[]; hint?: DropHintPos }) {
  // 只有条目和普通分组能拖（自动排序时普通分组也能拖去合并 / 移到别的 Space）；临时区、默认分组的标题和空分组占位只能作为放置目标
  const canDrag = row.kind === 'entry' || (row.kind === 'group' && row.group.kind === 'normal');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging, isOver } = useSortable({
    id: row.key,
    disabled: canDrag ? undefined : { draggable: true, droppable: false },
  });
  const rowProps: RowProps = {
    ref: setNodeRef,
    style: { transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.3 : undefined, minHeight: row.kind === 'group' ? undefined : ROW_H[row.kind] },
    ...(canDrag ? { ...attributes, ...listeners } : {}),
    ...({ 'data-row': row.key, ...(hint ? { 'data-drop': hint } : {}) } as RowProps),
  };
  const cls =
    hint === 'merge'
      ? 'bg-drop'
      : hint === 'before'
        ? 'shadow-[inset_0_2px_0_0_var(--color-primary)]'
        : hint === 'after'
          ? 'shadow-[inset_0_-2px_0_0_var(--color-primary)]'
          : isOver && row.kind !== 'entry'
            ? 'bg-drop'
            : undefined;
  if (row.kind === 'group') return <GroupRow row={row} p={p} rowProps={rowProps} cls={cls} />;
  if (row.kind === 'empty') return <EmptyRow rowProps={rowProps} cls={cls} />;
  return <EntryRow row={row} p={p} rowProps={rowProps} visibleEntryIds={visibleEntryIds} cls={cls} />;
}
