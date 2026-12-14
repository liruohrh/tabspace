import { useDndContext, useDroppable } from '@dnd-kit/core';
import { motion } from 'motion/react';
import { Ellipsis, Plus } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { IconButton } from '@/components/app/icon-button';
import { SpaceIconView } from '@/components/app/space-icon';
import { SPACE_PULSE, pulse } from '@/components/motion/pulse';
import { spring } from '@/components/motion/springs';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { Space } from '@/core/model';
import { useLatest } from '@/hooks/useLatest';
import { t } from '@/i18n/zh';
import { cn } from '@/lib/utils';
import { endDrag, getDrag, onNativeDragEnd, startDrag } from './list/dnd';
import { SpacePicker } from './SpacePicker';

interface Props {
  spaces: Space[];
  currentId: string;
  /** scroll = 全部 Space 横向滚动；fixed = 只显示固定的几个，其余在「更多」里 */
  layout: 'scroll' | 'fixed';
  /** fixed 布局最多显示几个固定的 Space */
  maxPinned: number;
  onSwitch(id: string): void;
  onCreate(): void;
  onEdit(s: Space): void;
  onMenu(e: React.MouseEvent, s: Space): void;
  onSetPinned(s: Space, pinned: boolean): void;
  onDropEntries(ids: string[], spaceId: string): void;
  /** 拖分组到 Space 图标：把分组移到该 Space（独立分组） */
  onDropGroupToSpace(groupId: string, spaceId: string): void;
  /** 拖 Space 到另一个 Space 图标中间（合并区）：打开「转为分组…」对话框并预选目标 Space */
  onConvertSpaceToSpace(sourceSpaceId: string, targetSpaceId: string): void;
  /** 拖动中悬停 Space 图标约 500ms：打开（切换）该 Space；App 在 spaceSwitchMode 未设置时会自行跳过 */
  onHoverSpace(spaceId: string): void;
  onReorder(spaceId: string, beforeId: string | null): void;
  /** 是否可以拖着换顺序（排序设置不是自定义时不行；但 Space 仍可拖到别的 Space 上转为分组） */
  canReorder: boolean;
  /** 非当前 Space 显示什么（当前 Space 只显示图标，名字在下面的标题行） */
  label?: 'name' | 'none' | 'initial';
}

/** 悬停多久后打开目标 Space */
const HOVER_OPEN_MS = 500;

/** 原生拖拽悬停在 Space 按钮上的状态：条目 / 分组拖过来是 over；拖 Space 时按指针位置分 before / merge / after */
type NativeOver = { id: string; zone: 'over' | 'before' | 'merge' | 'after' };
type DropZone = NativeOver['zone'];

/** Space 拖到另一个 Space 按钮上：左 25% = 排到前面，右 25% = 排到后面，中间 50% = 合并（转为分组） */
function spaceZone(e: React.DragEvent): 'before' | 'merge' | 'after' {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const ratio = (e.clientX - r.left) / Math.max(1, r.width);
  if (ratio < 0.25) return 'before';
  if (ratio > 0.75) return 'after';
  return 'merge';
}

/**
 * 顶部 Space 栏：当前 Space 只显示图标（名字在下面的标题行）；其余按设置显示「图标 + 名字」「图标 + 首字」或只有图标。
 * 当前 Space 的同色底块是共享元素（layoutId），切换时从旧位置滑到新位置。
 * scroll 布局放不下时横向滚动；fixed 布局只显示固定的 Space。两种布局右侧都有「更多」：搜索 / 切换所有 Space、开关固定。
 * 点击切换；条目 / 分组拖到图标上可放进该 Space 或移到该 Space；Space 拖到另一个 Space 上可按位置排序或转为分组；
 * 拖动中悬停某个（非当前）Space 图标约 500ms 会自动打开它，方便继续拖到该 Space 的列表里。
 */
export function SpaceBar(p: Props) {
  /** 原生 HTML5 拖拽（条目 / 分组 / Space 自身）悬停在哪个 Space 上 */
  const [nativeOver, setNativeOver] = useState<NativeOver | null>(null);
  /**
   * 拖拽中冻结「哪个 Space 只显示图标」：切换 Space 时当前 Space 会从「图标+名字」变成只显示图标（反过来源 Space 会变宽），
   * 按钮宽度一变，指针下的放置目标就可能被 Chrome 判定为离开（dragleave 后不再派发 drop，松手变成取消）。
   * 拖拽期间沿用开始拖拽时的当前 Space 决定名字显隐，按钮宽度保持不变；拖拽结束后再恢复。
   */
  const [nativeFreeze, setNativeFreeze] = useState<string | null>(null);
  const [kitFreeze, setKitFreeze] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const curRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const currentIdRef = useRef(p.currentId);
  currentIdRef.current = p.currentId;

  // 拖拽库（条目 / 分组）拖动中：over 是 Space 图标（id 为 s:<spaceId>）就当作悬停目标；Space 自身用原生拖拽
  const { active: dndActive, over: dndOver } = useDndContext();
  const kitDragging = dndActive != null;
  const kitHoverId = dndActive && dndOver && String(dndOver.id).startsWith('s:') ? String(dndOver.id).slice(2) : null;
  // 拖 Space 时只有中间合并区才悬停打开，避免在左右边缘排序时误切 Space；条目 / 分组在任何位置都触发
  const nativeHoverId = nativeOver && (nativeOver.zone === 'over' || nativeOver.zone === 'merge') ? nativeOver.id : null;
  const hoverTarget = nativeHoverId ?? kitHoverId;
  const onHoverRef = useLatest(p.onHoverSpace);

  // 拖拽库拖动期间也冻结名字显隐（开始拖时的当前 Space）；拖完恢复
  useEffect(() => {
    if (!kitDragging) {
      setKitFreeze((cur) => (cur ? null : cur));
      return;
    }
    setKitFreeze((cur) => cur ?? currentIdRef.current);
  }, [kitDragging]);

  // 悬停约 500ms 打开目标 Space；离开图标、拖拽结束或已经切过去（currentId 更新）时自动取消
  useEffect(() => {
    if (!hoverTarget || hoverTarget === p.currentId) return;
    const timer = window.setTimeout(() => onHoverRef.current(hoverTarget), HOVER_OPEN_MS);
    return () => window.clearTimeout(timer);
  }, [hoverTarget, p.currentId, onHoverRef]);

  // 原生拖拽结束（包括切 Space 后源节点已卸载、Esc 取消）时清掉悬停高亮和布局冻结
  useEffect(
    () =>
      onNativeDragEnd(() => {
        setNativeOver((cur) => (cur ? null : cur));
        setNativeFreeze((cur) => (cur ? null : cur));
      }),
    [],
  );

  // 注意用块语句：新版 Chrome 的 scrollIntoView 返回 Promise，直接返回会被 React 当成清理函数而崩溃
  useEffect(() => {
    curRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [p.currentId]);

  // 条目 / 分组被放进某个 Space 时，那个 Space 的图标弹一下
  const spacesRef = useRef(p.spaces);
  spacesRef.current = p.spaces;
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const el = barRef.current?.querySelector<HTMLElement>(`[data-space-id="${CSS.escape(id)}"]`);
      const s = spacesRef.current.find((x) => x.id === id);
      if (el && s) pulse(el, s.color);
    };
    window.addEventListener(SPACE_PULSE, on);
    return () => window.removeEventListener(SPACE_PULSE, on);
  }, []);

  /**
   * 放不下时用滚轮横向滚动：鼠标一般只有竖直滚轮，所以竖直滚动也拿来横向滚。
   * 栏自己能滚时拦下这次滚动，别让外层「左右滑动切换 Space」同时把 Space 切走；
   * 想切换时在下面的列表上滑就行。横向为主的手势浏览器自己会滚，这里只负责拦。
   */
  const lastWheel = useRef(0);
  const onWheel = (e: React.WheelEvent) => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    e.stopPropagation();
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
    const dy = e.deltaY * unit;
    // macOS 上慢转一格滚轮，deltaY 常常只有几像素；触控板／平滑滚轮则是连续的小位移。
    // 按事件间隔区分：隔了一会儿才来的一下算一个刻度，至少滚栏宽的 1/6，否则一个刻度只挪几像素，看着像滚不动。
    const now = performance.now();
    const tick = now - lastWheel.current > 40;
    lastWheel.current = now;
    el.scrollLeft += tick ? Math.sign(dy) * Math.max(Math.abs(dy), el.clientWidth / 6) : dy;
  };

  const fixedLayout = p.layout === 'fixed';
  // 固定的 Space（没固定过时先显示前几个，固定布局不会空着）
  const pinned = p.spaces.filter((s) => s.pinned);
  const shown = fixedLayout ? (pinned.length ? pinned : p.spaces).slice(0, Math.max(1, p.maxPinned)) : p.spaces;
  // 固定布局是多行网格：名字占地方，列数少一点；只显示图标时可以多排几列
  const labelMode = p.label ?? 'name';
  const gridCols = labelMode === 'name' ? 'grid-cols-3' : 'grid-cols-4';

  // 拖拽期间用冻结的当前 Space 决定名字显隐，保证按钮宽度不变（见 nativeFreeze 注释）
  const layoutCur = nativeFreeze ?? kitFreeze ?? p.currentId;

  /**
   * 原生拖拽进入 / 经过某个 Space 图标：
   * 除了 dragover 也要在 dragenter 时记录（Chrome 在指针停住后可能隔一段时间才再派发 dragover，
   * 只靠 dragover 会让「拖到图标上停住等悬停打开」迟迟不开始计时）。
   */
  const onSpaceDragOver = (e: React.DragEvent, s: Space) => {
    const d = getDrag();
    if (!d) return;
    // 原生拖拽（VirtualList 里的条目 / 分组，或 Space 自身）：第一次经过 Space 栏时冻结名字显隐
    setNativeFreeze((prev) => prev ?? currentIdRef.current);
    if (d.type === 'space') {
      // 拖到自己身上忽略
      if (d.id === s.id) {
        setNativeOver((prev) => (prev ? null : prev));
        return;
      }
      const z = spaceZone(e);
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setNativeOver((prev) => (prev && prev.id === s.id && prev.zone === z ? prev : { id: s.id, zone: z }));
      return;
    }
    if (d.type === 'group' && d.spaceId === s.id) {
      // 分组拖回自己所在的 Space：移动也是 no-op，不抢高亮和悬停
      setNativeOver((prev) => (prev ? null : prev));
      return;
    }
    // 条目 / 分组拖到 Space 图标上：整块都是放置区
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setNativeOver((prev) => (prev && prev.id === s.id && prev.zone === 'over' ? prev : { id: s.id, zone: 'over' }));
  };

  const spaceButton = (s: Space, i: number) => {
    const cur = s.id === p.currentId;
    const label = s.id === layoutCur ? '' : labelOf(s.name, p.label ?? 'name');
    const tip = `${s.name}${i < 9 ? `（Alt+${i + 1}）` : ''}${cur ? '，双击编辑' : ''}`;
    return (
      <SpaceDrop key={s.id} id={s.id}>
        {(dropRef, kitOver) => {
          const nativeZone = nativeOver?.id === s.id ? nativeOver.zone : null;
          const zone: DropZone | null = nativeZone ?? (kitOver ? 'over' : null);
          return (
            <button
              ref={(el) => {
                dropRef(el);
                if (cur) curRef.current = el;
              }}
              // Space 始终可拖：拖到别的 Space 中间是转为分组，拖到边缘是排序（仅自定义排序时 onReorder 才生效）
              draggable
              onDragStart={(e) => {
                setNativeFreeze((prev) => prev ?? currentIdRef.current);
                startDrag(e, { type: 'space', id: s.id });
              }}
              onDragEnd={() => {
                endDrag();
                setNativeOver((prev) => (prev ? null : prev));
                setNativeFreeze((prev) => (prev ? null : prev));
              }}
              onDragEnter={(e) => onSpaceDragOver(e, s)}
              onDragOver={(e) => onSpaceDragOver(e, s)}
              onDragLeave={(e) => {
                // dragleave 会在指针移入子元素时也触发；relatedTarget 不可靠时再用坐标判断是否真的离开了按钮
                const next = e.relatedTarget as Node | null;
                if (next && e.currentTarget.contains(next)) return;
                const r = e.currentTarget.getBoundingClientRect();
                if (e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom) return;
                setNativeOver((prev) => (prev?.id === s.id ? null : prev));
              }}
              onDrop={(e) => {
                e.preventDefault();
                setNativeOver(null);
                setNativeFreeze((prev) => (prev ? null : prev));
                const d = getDrag();
                endDrag();
                if (!d) return;
                if (d.type === 'entries') {
                  p.onDropEntries(d.ids, s.id);
                } else if (d.type === 'group') {
                  if (d.spaceId !== s.id) p.onDropGroupToSpace(d.id, s.id);
                } else if (d.type === 'space' && d.id !== s.id) {
                  // 用最后一次 dragenter / dragover 记录的区域（和画面上的高亮一致）。
                  // 不用松开时的指针位置重算：悬停切到目标 Space 后按钮的布局/指针相对位置可能已经变了，
                  // 重算会让刚在 merge 区悬停打开 Space 后松手变成 before / after 排序。
                  const z = nativeOver?.id === s.id && nativeOver.zone !== 'over' ? nativeOver.zone : spaceZone(e);
                  if (z === 'merge') {
                    // 中间 50%：Space 并入 Space = 打开「转为分组…」对话框并预选目标 Space（由 App 打开，不在这里直接转换）
                    p.onConvertSpaceToSpace(d.id, s.id);
                  } else {
                    // 左右边缘：保留原来的 Space 拖动排序；beforeSpaceId = 目标 Space，after 时 = 目标后一个 Space（没有则末尾）
                    const ti = p.spaces.findIndex((x) => x.id === s.id);
                    const before = z === 'before' ? s.id : (p.spaces[ti + 1]?.id ?? null);
                    p.onReorder(d.id, before);
                  }
                }
              }}
              onClick={() => (cur ? undefined : p.onSwitch(s.id))}
              onDoubleClick={() => cur && p.onEdit(s)}
              onContextMenu={(e) => {
                e.preventDefault();
                p.onMenu(e, s);
              }}
              aria-label={tip}
              aria-current={cur || undefined}
              data-space-id={s.id}
              data-space-drop={zone ?? undefined}
              data-tip={tip}
              className={cn(
                'relative flex h-9 items-center justify-center rounded-lg outline-none transition-[opacity,background-color,scale] duration-150 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95',
                fixedLayout ? 'w-full min-w-0' : 'shrink-0',
                label ? (fixedLayout ? 'min-w-0 gap-1 px-1.5' : 'max-w-[9rem] gap-1 px-2') : fixedLayout ? 'min-w-0' : 'w-9',
                !cur && 'opacity-60 hover:bg-muted hover:opacity-100',
                zone && 'opacity-100',
                // 条目 / 分组放在图标上、或 Space 拖到合并区：整块高亮；左右边缘排序：左右 2px 强调线
                (zone === 'over' || zone === 'merge') && 'ring-2 ring-primary',
                zone === 'before' && 'shadow-[inset_2px_0_0_var(--color-primary)]',
                zone === 'after' && 'shadow-[inset_-2px_0_0_var(--color-primary)]',
              )}
            >
              {cur && (
                // 当前 Space：同色淡底 + 底部色条，切换时滑过去
                <motion.span
                  layoutId="space-pill"
                  transition={spring.snappy}
                  className="pointer-events-none absolute inset-0 rounded-lg"
                  initial={false}
                  animate={{ backgroundColor: s.color + '29', boxShadow: `inset 0 -2px 0 0 ${s.color}` }}
                />
              )}
              <span className="relative flex min-w-0 items-center gap-1">
                <SpaceIconView space={s} size={label ? 18 : 20} />
                {label && <span className="truncate text-xs font-medium">{label}</span>}
              </span>
            </button>
          );
        }}
      </SpaceDrop>
    );
  };

  const more = (tile: boolean) => (
    <Popover open={picker} onOpenChange={setPicker}>
      <PopoverTrigger asChild>
        {tile ? (
          <button
            aria-label={t.allSpaces}
            aria-expanded={picker}
            data-tip={t.allSpaces}
            className="flex h-9 w-full items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <Ellipsis className="size-4" />
          </button>
        ) : (
          <IconButton label={t.allSpaces} size="icon-sm" className="shrink-0" aria-expanded={picker}>
            <Ellipsis className="size-4" />
          </IconButton>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1.5">
        <SpacePicker
          spaces={p.spaces}
          currentId={p.currentId}
          maxPinned={p.maxPinned}
          onSwitch={p.onSwitch}
          onCreate={p.onCreate}
          onSetPinned={p.onSetPinned}
          onClose={() => setPicker(false)}
        />
      </PopoverContent>
    </Popover>
  );

  // 固定布局：多行网格，固定的 Space 全部排出来；「更多」是网格里的最后一格
  if (fixedLayout)
    return (
      <div ref={barRef} data-testid="space-bar" className={cn('grid gap-1 px-2 pt-2', gridCols)}>
        {shown.map(spaceButton)}
        {more(true)}
      </div>
    );

  return (
    <div ref={barRef} className="flex shrink-0 items-center gap-1 px-2 pt-2">
      <motion.div
        layoutScroll
        ref={scrollRef}
        data-testid="space-bar"
        onWheel={onWheel}
        className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
      >
        {shown.map(spaceButton)}
      </motion.div>
      <IconButton label={t.newSpace} size="icon-sm" onClick={p.onCreate} className="shrink-0">
        <Plus className="size-4" />
      </IconButton>
      {more(false)}
    </div>
  );
}

function labelOf(name: string, mode: 'name' | 'none' | 'initial') {
  if (mode === 'none') return '';
  // 按字符取（不会把 emoji 等代理对切成一半）
  return mode === 'initial' ? (Array.from(name.trim())[0] ?? '') : name;
}

/** 拖拽库模式下，Space 图标作为放置目标（id 为 s:<spaceId>，由列表统一处理放下） */
function SpaceDrop({ id, children }: { id: string; children: (ref: (el: HTMLElement | null) => void, isOver: boolean) => ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: 's:' + id });
  return <>{children(setNodeRef, isOver)}</>;
}
