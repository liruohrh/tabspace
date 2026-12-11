import { useDroppable } from '@dnd-kit/core';
import { Plus } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Space } from '../../core/model';
import { t } from '../../i18n/zh';
import { cn } from '../../ui/primitives';
import { SpaceIconView } from '../../ui/spaceIcons';
import { endDrag, getDrag, startDrag } from './dnd';

interface Props {
  spaces: Space[];
  currentId: string;
  onSwitch(id: string): void;
  onCreate(): void;
  onEdit(s: Space): void;
  onMenu(e: React.MouseEvent, s: Space): void;
  onDropEntries(ids: string[], spaceId: string): void;
  onReorder(spaceId: string, beforeId: string | null): void;
  right?: ReactNode;
}

/**
 * 顶部 Space 栏：当前 Space 显示为「图标 + 名字」胶囊，其余只显示图标。
 * 点击切换；把条目拖到图标上可移到该 Space；图标之间可拖拽排序；双击当前 Space 编辑。
 */
export function SpaceBar(p: Props) {
  const [over, setOver] = useState<string | null>(null);
  const curRef = useRef<HTMLButtonElement>(null);
  // 注意用块语句：新版 Chrome 的 scrollIntoView 返回 Promise，直接返回会被 React 当成清理函数而崩溃
  useEffect(() => {
    curRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [p.currentId]);

  return (
    <div className="flex shrink-0 items-center gap-1 px-2 pt-2">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {p.spaces.map((s, i) => {
          const cur = s.id === p.currentId;
          return (
            <SpaceDrop key={s.id} id={s.id}>
              {(dropRef, kitOver) => (
            <button
              ref={(el) => {
                dropRef(el);
                if (cur) curRef.current = el;
              }}
              draggable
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
              title={`${s.name}${i < 9 ? `（Alt+${i + 1}）` : ''}${cur ? '，双击编辑' : ''}`}
              className={cn(
                'flex h-9 shrink-0 items-center gap-1.5 rounded-lg transition-colors',
                cur ? 'max-w-[55%] px-2.5 font-semibold' : 'w-9 justify-center opacity-70 hover:bg-zinc-200/70 hover:opacity-100 dark:hover:bg-zinc-800',
                (over === s.id || kitOver) && 'ring-2 ring-indigo-500',
              )}
              style={cur ? { background: s.color + '22', color: s.color } : undefined}
            >
              <SpaceIconView space={s} size={cur ? 18 : 20} />
              {cur && <span className="truncate text-[13px]">{s.name}</span>}
            </button>
              )}
            </SpaceDrop>
          );
        })}
        <button
          onClick={p.onCreate}
          title={t.newSpace}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800"
        >
          <Plus size={17} />
        </button>
      </div>
      {p.right}
    </div>
  );
}

/** 拖拽库模式下，Space 图标作为放置目标（id 为 s:<spaceId>，由列表统一处理放下） */
function SpaceDrop({ id, children }: { id: string; children: (ref: (el: HTMLElement | null) => void, isOver: boolean) => ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: 's:' + id });
  return <>{children(setNodeRef, isOver)}</>;
}

