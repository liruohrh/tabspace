import { SearchX, Zap } from 'lucide-react';
import { motion } from 'motion/react';
import { Fragment, useEffect, useMemo, useRef } from 'react';
import { Favicon } from '@/components/app/favicon';
import { SpaceIconView } from '@/components/app/space-icon';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { colorOf } from '@/core/autoStyle';
import type { Entry, Group, Space } from '@/core/model';
import { NO_TAB } from '@/core/model';
import { type SearchPick, searchAll } from '@/core/search';
import { t } from '@/i18n/zh';
import { cn } from '@/lib/utils';

interface Props {
  query: string;
  spaces: Space[];
  /** 所有 Space 的分组（搜索时加载） */
  groups: Group[];
  /** 所有 Space 的条目 */
  entries: Entry[];
  currentSpaceId: string;
  cursor: number;
  setCursor(i: number): void;
  resultsRef: React.MutableRefObject<SearchPick[]>;
  onPickSpace(s: Space): void;
  onPickGroup(g: Group): void;
  onOpen(e: Entry): void;
  onMenu(ev: React.MouseEvent, e: Entry): void;
}

const keyOf = (h: SearchPick) => (h.kind === 'space' ? 's:' + h.space.id : h.kind === 'group' ? 'g:' + h.group.id : 'e:' + h.entry.id);
const sectionOf = { space: t.resultSpaces, group: t.resultGroups, entry: t.resultEntries } as const;

/**
 * 搜索结果（所有 Space）：Space > 分组 > 条目，分节显示。
 * 方向键在所有结果之间移动光标，回车打开：Space 切过去，分组跳过去，条目打开。
 */
export function SearchResults(p: Props) {
  const hits = useMemo(
    () => searchAll(p.spaces, p.groups, p.entries, p.query, { currentSpaceId: p.currentSpaceId }),
    [p.spaces, p.groups, p.entries, p.query, p.currentSpaceId],
  );
  p.resultsRef.current = hits;
  const spaceById = useMemo(() => new Map(p.spaces.map((s) => [s.id, s])), [p.spaces]);
  const spaceCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of p.entries) m.set(e.spaceId, (m.get(e.spaceId) ?? 0) + 1);
    return m;
  }, [p.entries]);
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
      {hits.map((h, i) => {
        const on = i === p.cursor;
        const prev = hits[i - 1];
        const header = !prev || prev.kind !== h.kind ? <div className="px-2 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">{sectionOf[h.kind]}</div> : null;
        const pick = () => (h.kind === 'space' ? p.onPickSpace(h.space) : h.kind === 'group' ? p.onPickGroup(h.group) : p.onOpen(h.entry));
        const row = (children: React.ReactNode, extra?: React.ReactNode, onCtx?: (ev: React.MouseEvent) => void) => (
          <motion.div
            data-i={i}
            data-search-kind={h.kind}
            initial={i < 12 ? { opacity: 0, y: 4 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, delay: Math.min(i, 12) * 0.018 }}
            onMouseMove={() => p.cursor !== i && p.setCursor(i)}
            onClick={pick}
            onContextMenu={
              onCtx &&
              ((ev) => {
                ev.preventDefault();
                onCtx(ev);
              })
            }
            className="relative flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px]"
          >
            {on && <motion.span layoutId="search-cursor" transition={{ type: 'spring', stiffness: 700, damping: 45 }} className="absolute inset-0 rounded-md bg-highlight" />}
            {children}
            {extra}
          </motion.div>
        );

        let body: React.ReactNode;
        if (h.kind === 'space') {
          body = row(
            <>
              <SpaceIconView space={h.space} size={16} className="relative" />
              <span className={cn('relative truncate', h.space.id !== p.currentSpaceId && 'text-muted-foreground')}>{h.space.name}</span>
              {h.space.keepAlive && <Zap size={12} className="relative shrink-0 text-warning" />}
            </>,
            <span className="relative ml-auto shrink-0 text-[11px] text-muted-foreground">{t.searchCountSpace(spaceCounts.get(h.space.id) ?? 0)}</span>,
          );
        } else if (h.kind === 'group') {
          const color = h.group.color ? colorOf(h.group.color) : undefined;
          const name = h.group.kind === 'temp' ? t.temp : h.group.kind === 'default' ? t.default : h.group.name;
          body = row(
            <>
              {h.group.icon ? (
                <span className="relative flex size-[18px] shrink-0 items-center justify-center rounded-[5px]" style={color ? { background: color + '26' } : undefined}>
                  <SpaceIconView icon={h.group.icon} color={color} size={12} />
                </span>
              ) : (
                <span className="relative size-2 shrink-0 rounded-full" style={{ background: color }} />
              )}
              <span className="relative min-w-0 truncate">{name}</span>
            </>,
            <span className="relative ml-auto flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
              <SpaceIconView space={spaceById.get(h.group.spaceId)} size={12} />
              {h.space.name}
            </span>,
          );
        } else {
          const e = h.entry;
          const open = e.tabId !== NO_TAB;
          const s = spaceById.get(e.spaceId);
          body = row(
            <>
              <Favicon url={e.url} className={cn('relative', !open && 'opacity-40 grayscale')} />
              <div className="relative min-w-0 flex-1">
                <div className={cn('truncate', !open && 'text-muted-foreground')}>{e.title || e.url}</div>
                <div className="truncate text-[11px] text-muted-foreground">{e.url}</div>
              </div>
            </>,
            s && s.id !== p.currentSpaceId ? (
              <span className="relative shrink-0" data-tip={s.name}>
                <SpaceIconView space={s} size={14} />
              </span>
            ) : null,
            (ev) => p.onMenu(ev, e),
          );
        }
        return (
          <Fragment key={keyOf(h)}>
            {header}
            {body}
          </Fragment>
        );
      })}
    </div>
  );
}
