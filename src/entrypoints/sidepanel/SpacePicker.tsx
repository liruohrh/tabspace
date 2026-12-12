import { Check, Pin, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { IconButton } from '@/components/app/icon-button';
import { SpaceIconView } from '@/components/app/space-icon';
import { Separator } from '@/components/ui/separator';
import type { Space } from '@/core/model';
import { t } from '@/i18n/zh';
import { cn } from '@/lib/utils';

interface Props {
  spaces: Space[];
  currentId: string;
  /** 最多固定几个（决定图钉能不能再开） */
  maxPinned: number;
  onSwitch(id: string): void;
  onCreate(): void;
  onSetPinned(space: Space, pinned: boolean): void;
  onClose(): void;
}

/**
 * Space 栏右侧「更多」面板：列出所有 Space，可以搜索、切换、新建，也能把 Space 固定到栏里。
 * 用图钉表示固定；键盘 ↑↓ + 回车选择，Esc 关闭（由 Popover 负责）。
 */
export function SpacePicker(p: Props) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const pinnedCount = p.spaces.filter((s) => s.pinned).length;
  const items = useMemo(() => {
    const key = q.trim().toLowerCase();
    return key ? p.spaces.filter((s) => s.name.toLowerCase().includes(key)) : p.spaces;
  }, [p.spaces, q]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (s: Space) => {
    p.onSwitch(s.id);
    p.onClose();
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1.5 rounded-md border border-input bg-card px-2 shadow-xs dark:bg-input/30">
        <Search size={13} className="shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={q}
          placeholder={t.searchSpaces}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, items.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter') {
              const s = items[active];
              if (s) pick(s);
            }
          }}
          className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
        />
      </div>
      <div ref={listRef} className="mt-1 max-h-72 overflow-y-auto">
        {items.length === 0 ? (
          <div className="px-2 py-4 text-center text-xs text-muted-foreground">{t.noMatchingSpace}</div>
        ) : (
          items.map((s, i) => {
            const current = s.id === p.currentId;
            const full = pinnedCount >= p.maxPinned;
            return (
              <div key={s.id} data-i={i} data-space-id={s.id} onMouseMove={() => active !== i && setActive(i)} className={cn('group flex items-center gap-1 rounded-md pr-1', i === active && 'bg-highlight')}>
                <button onClick={() => pick(s)} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-[13px]">
                  <SpaceIconView space={s} size={16} />
                  <span className={cn('truncate', !current && 'text-muted-foreground')}>{s.name}</span>
                  {current && <Check size={13} className="shrink-0 text-primary" />}
                </button>
                <IconButton
                  label={s.pinned ? t.unpinFromBar : full ? t.pinLimit(p.maxPinned) : t.pinToBar}
                  size="icon-xs"
                  active={s.pinned}
                  disabled={!s.pinned && full}
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onSetPinned(s, !s.pinned);
                  }}
                  className={cn('shrink-0', !s.pinned && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
                >
                  <Pin className={cn('size-3.5', s.pinned && 'fill-current')} />
                </IconButton>
              </div>
            );
          })
        )}
      </div>
      <div className="flex items-center gap-1 px-2 py-1 text-[11px] text-muted-foreground">
        <Pin size={11} />
        {t.pinnedCount(pinnedCount, p.maxPinned)}
      </div>
      <Separator className="my-1" />
      <button
        onClick={() => {
          p.onClose();
          p.onCreate();
        }}
        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-muted"
      >
        <Plus size={15} className="text-muted-foreground" />
        {t.newSpace}
      </button>
    </div>
  );
}
