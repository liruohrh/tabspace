import { useDroppable } from '@dnd-kit/core';
import { motion } from 'motion/react';
import { Ellipsis, Plus } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { IconButton } from '@/components/app/icon-button';
import { SpaceIconView } from '@/components/app/space-icon';
import { SPACE_PULSE, pulse } from '@/components/motion/pulse';
import { spring } from '@/components/motion/springs';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { Space } from '@/core/model';
import { t } from '@/i18n/zh';
import { cn } from '@/lib/utils';
import { endDrag, getDrag, startDrag } from './list/dnd';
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
  onReorder(spaceId: string, beforeId: string | null): void;
  /** 是否可以拖着换顺序（排序设置不是自定义时不行） */
  canReorder: boolean;
  /** 非当前 Space 显示什么（当前 Space 只显示图标，名字在下面的标题行） */
  label?: 'name' | 'none' | 'initial';
}

/**
 * 顶部 Space 栏：当前 Space 只显示图标（名字在下面的标题行）；其余按设置显示「图标 + 名字」「图标 + 首字」或只有图标。
 * 当前 Space 的同色底块是共享元素（layoutId），切换时从旧位置滑到新位置。
 * scroll 布局放不下时横向滚动；fixed 布局只显示固定的 Space。两种布局右侧都有「更多」：搜索 / 切换所有 Space、开关固定。
 * 点击切换；把条目拖到图标上可移到该 Space；图标之间可拖拽排序；双击当前 Space 编辑。
 */
export function SpaceBar(p: Props) {
  const [over, setOver] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const curRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  // 注意用块语句：新版 Chrome 的 scrollIntoView 返回 Promise，直接返回会被 React 当成清理函数而崩溃
  useEffect(() => {
    curRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [p.currentId]);

  // 条目被放进某个 Space 时，那个 Space 的图标弹一下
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

  const spaceButton = (s: Space, i: number) => {
    const cur = s.id === p.currentId;
    const label = cur ? '' : labelOf(s.name, p.label ?? 'name');
    const tip = `${s.name}${i < 9 ? `（Alt+${i + 1}）` : ''}${cur ? '，双击编辑' : ''}`;
    return (
      <SpaceDrop key={s.id} id={s.id}>
        {(dropRef, kitOver) => (
          <button
            ref={(el) => {
              dropRef(el);
              if (cur) curRef.current = el;
            }}
            draggable={p.canReorder}
            onDragStart={(e) => startDrag(e, { type: 'space', id: s.id })}
            onDragEnd={endDrag}
            onDragOver={(e) => {
              const d = getDrag();
              if (!d || (d.type === 'space' && d.id === s.id) || d.type === 'group') return;
              e.preventDefault();
              setOver(s.id);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const d = getDrag();
              endDrag();
              if (d?.type === 'entries') p.onDropEntries(d.ids, s.id);
              else if (d?.type === 'space' && d.id !== s.id) {
                // 往右拖：放到目标之后；往左拖：放到目标之前
                const from = p.spaces.findIndex((x) => x.id === d.id);
                p.onReorder(d.id, from < i ? (p.spaces[i + 1]?.id ?? null) : s.id);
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
            data-tip={tip}
            className={cn(
              'relative flex h-9 items-center justify-center rounded-lg outline-none transition-[opacity,background-color,scale] duration-150 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95',
              fixedLayout ? 'w-full min-w-0' : 'shrink-0',
              label ? (fixedLayout ? 'min-w-0 gap-1 px-1.5' : 'max-w-[9rem] gap-1 px-2') : fixedLayout ? 'min-w-0' : 'w-9',
              !cur && 'opacity-60 hover:bg-muted hover:opacity-100',
              (over === s.id || kitOver) && 'opacity-100 ring-2 ring-primary',
            )}
          >
            {cur && (
              // 当前 Space：同色淡底 + 底部色条，切换时滑过去
              <motion.span
                layoutId="space-pill"
                transition={spring.snappy}
                className="absolute inset-0 rounded-lg"
                initial={false}
                animate={{ backgroundColor: s.color + '29', boxShadow: `inset 0 -2px 0 0 ${s.color}` }}
              />
            )}
            <span className="relative flex min-w-0 items-center gap-1">
              <SpaceIconView space={s} size={label ? 18 : 20} />
              {label && <span className="truncate text-xs font-medium">{label}</span>}
            </span>
          </button>
        )}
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
