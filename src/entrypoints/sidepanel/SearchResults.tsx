import { SearchX } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef } from 'react';
import { Favicon } from '@/components/app/favicon';
import { SpaceIconView } from '@/components/app/space-icon';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import type { Entry, Space } from '@/core/model';
import { NO_TAB } from '@/core/model';
import { searchEntries } from '@/core/search';
import { t } from '@/i18n/zh';
import { cn } from '@/lib/utils';

interface Props {
  query: string;
  entries: Entry[];
  spaces: Space[];
  currentSpaceId: string;
  cursor: number;
  setCursor(i: number): void;
  onOpen(e: Entry): void;
  onMenu(ev: React.MouseEvent, e: Entry): void;
  resultsRef: React.MutableRefObject<Entry[]>;
}

/** 搜索结果（所有 Space）：方向键移动光标，回车打开；光标是一个滑动的高亮块 */
export function SearchResults(p: Props) {
  const hits = useMemo(
    () => searchEntries(p.entries, p.query, { currentSpaceId: p.currentSpaceId, limit: 200 }).map((h) => h.entry),
    [p.entries, p.query, p.currentSpaceId],
  );
  p.resultsRef.current = hits;
  const spaceById = useMemo(() => new Map(p.spaces.map((s) => [s.id, s])), [p.spaces]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${p.cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [p.cursor]);

  if (!hits.length)
    return (
      <Empty className="flex-none py-10">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SearchX />
          </EmptyMedia>
          <EmptyTitle className="text-sm">{t.noResults}</EmptyTitle>
          <EmptyDescription className="text-xs">{t.noResultsHint}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1">
      {hits.map((e, i) => {
        const open = e.tabId !== NO_TAB;
        const s = spaceById.get(e.spaceId);
        const on = i === p.cursor;
        return (
          <motion.div
            key={e.id}
            data-i={i}
            // 前几条依次淡入；后面的直接出现
            initial={i < 12 ? { opacity: 0, y: 4 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, delay: Math.min(i, 12) * 0.018 }}
            onMouseMove={() => p.cursor !== i && p.setCursor(i)}
            onClick={() => p.onOpen(e)}
            onContextMenu={(ev) => {
              ev.preventDefault();
              p.onMenu(ev, e);
            }}
            className="relative flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px]"
          >
            {on && <motion.span layoutId="search-cursor" transition={{ type: 'spring', stiffness: 700, damping: 45 }} className="absolute inset-0 rounded-md bg-highlight" />}
            <Favicon url={e.url} className={cn('relative', !open && 'opacity-40 grayscale')} />
            <div className="relative min-w-0 flex-1">
              <div className={cn('truncate', !open && 'text-muted-foreground')}>{e.title || e.url}</div>
              <div className="truncate text-[11px] text-muted-foreground">{e.url}</div>
            </div>
            {s && s.id !== p.currentSpaceId && (
              <span className="relative shrink-0" data-tip={s.name}>
                <SpaceIconView space={s} size={14} />
              </span>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}
