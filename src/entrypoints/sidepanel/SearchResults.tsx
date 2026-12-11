import { useEffect, useMemo, useRef } from 'react';
import type { Entry, Space } from '../../core/model';
import { NO_TAB } from '../../core/model';
import { searchEntries } from '../../core/search';
import { t } from '../../i18n/zh';
import { Favicon, cn } from '../../ui/primitives';
import { SpaceIconView } from '../../ui/spaceIcons';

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

  if (!hits.length) return <div className="p-4 text-center text-[13px] text-zinc-400">{t.noResults}</div>;
  return (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1">
      {hits.map((e, i) => {
        const open = e.tabId !== NO_TAB;
        const s = spaceById.get(e.spaceId);
        return (
          <div
            key={e.id}
            data-i={i}
            onMouseMove={() => p.cursor !== i && p.setCursor(i)}
            onClick={() => p.onOpen(e)}
            onContextMenu={(ev) => {
              ev.preventDefault();
              p.onMenu(ev, e);
            }}
            className={cn('flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px]', i === p.cursor && 'bg-indigo-100 dark:bg-indigo-900/50')}
          >
            <Favicon url={e.url} className={cn(!open && 'opacity-40 grayscale')} />
            <div className="min-w-0 flex-1">
              <div className={cn('truncate', !open && 'text-zinc-400')}>{e.title || e.url}</div>
              <div className="truncate text-[11px] text-zinc-400">{e.url}</div>
            </div>
            {s && s.id !== p.currentSpaceId && (
              <span className="shrink-0" title={s.name}>
                <SpaceIconView space={s} size={14} />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
