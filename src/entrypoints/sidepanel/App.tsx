import { DndContext, KeyboardSensor, PointerSensor, closestCenter, pointerWithin, useSensor, useSensors, type CollisionDetection } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDialogs } from '@/components/app/dialogs';
import { usePointMenu } from '@/components/app/point-menu';
import { ease } from '@/components/motion/springs';
import { Skeleton } from '@/components/ui/skeleton';
import { call } from '@/core/messages';
import type { SearchPick } from '@/core/search';
import type { Entry, Group } from '@/core/model';
import { useSettings } from '@/hooks/useSettings';
import { cn } from '@/lib/utils';
import { guard, usePanelActions } from './actions';
import { DupAsks } from './DupAsks';
import { useBackgroundAsks } from './hooks/useBackgroundAsks';
import { useFocusSearch } from './hooks/useFocusSearch';
import { useHotkeys } from './hooks/useHotkeys';
import { useSelection } from './hooks/useSelection';
import { useSleepSoon } from './hooks/useSleepSoon';
import { useSpaceData } from './hooks/useSpaceData';
import { useSwipe } from './hooks/useSwipe';
import { TAB_MODE, useWindowContext } from './hooks/useWindowContext';
import { IconEditor, type IconEditorProps } from './IconEditor';
import type { EntryListHandle } from './list/model';
import { SortableEntryList } from './list/SortableList';
import { VirtualEntryList } from './list/VirtualList';
import { usePanelMenus } from './menus';
import { RemovedView } from './RemovedView';
import { SearchBar } from './SearchBar';
import { SearchResults } from './SearchResults';
import { SelectionBar } from './SelectionBar';
import { SpaceBar } from './SpaceBar';
import { SpaceHeader } from './SpaceHeader';

/** 拖到 Space 图标上要求指针在图标内；其余按最近的行 */
const collision: CollisionDetection = (args) => {
  const within = pointerWithin(args).filter((c) => String(c.id).startsWith('s:'));
  return within.length ? within : closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => !String(c.id).startsWith('s:')) });
};

/**
 * 侧边栏（也用作「固定标签页」）。这里只做组合：数据和状态在 hooks/，操作在 actions.ts，菜单在 menus.tsx。
 */
export function App() {
  const dialogs = useDialogs();
  const settings = useSettings();
  const { windowId, activeTabId } = useWindowContext();

  // ---- 界面状态 ----
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [onlyOpen, setOnlyOpen] = useState(() => localStorage.getItem('onlyOpen') === '1');
  const [view, setView] = useState<'list' | 'removed'>('list');
  const [editor, setEditor] = useState<Omit<IconEditorProps, 'onClose'> | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<EntryListHandle>(null);
  const resultsRef = useRef<SearchPick[]>([]);
  const searching = query.trim().length > 0;
  useEffect(() => {
    localStorage.setItem('onlyOpen', onlyOpen ? '1' : '0');
  }, [onlyOpen]);

  // ---- 数据 ----
  const data = useSpaceData(windowId, settings, searching);
  const { spaces, spaceId, space, groups, rawGroups, entries } = data;
  const sleepSoon = useSleepSoon({ settings, entries, groups: rawGroups, space, activeTabId });
  const dupAsks = useBackgroundAsks(data.asks, settings, windowId, dialogs);

  // ---- 操作与菜单 ----
  const resetSearch = useCallback(() => setQuery(''), []);
  const actions = usePanelActions({ settings, windowId, data, dialogs, openEditor: setEditor, resetSearch });
  const sel = useSelection(spaceId, entries, actions.openEntry);
  const menu = usePointMenu();
  /** 对条目的操作：点的条目在多选里时作用于整个选择，之后清空选择 */
  const onEntryAction = useCallback(
    (a: 'keep' | 'close' | 'remove', e: Entry) => {
      actions.entryAction(a, sel.targetsOf(e.id));
      if (sel.selected.has(e.id)) sel.clear();
    },
    [actions, sel],
  );
  const menus = usePanelMenus({
    settings,
    windowId,
    activeTabId,
    data,
    actions,
    dialogs,
    targetsOf: sel.targetsOf,
    onEntryAction,
    openMenu: menu.open,
    showRemoved: () => setView('removed'),
  });
  /** 搜索结果：Space 切过去；分组切到它所在的 Space、展开并滚过去；条目打开 */
  const pickSearch = useCallback(
    (item: SearchPick) => {
      if (item.kind === 'entry') {
        actions.openEntry(item.entry);
        setQuery('');
        return;
      }
      setView('list');
      if (item.kind === 'space') {
        void actions.switchSpace(item.space.id);
        return;
      }
      setQuery('');
      pendingGroup.current = item.group.id;
      void (async () => {
        if (item.group.spaceId !== spaceId) await actions.switchSpace(item.group.spaceId);
        await guard(() => call('updateGroup', item.group.id, { collapsed: false }));
      })();
    },
    [actions, spaceId],
  );

  // 从搜索结果跳到分组：等切完 Space、列表渲染出来后再滚过去
  const pendingGroup = useRef<string | null>(null);
  useEffect(() => {
    const id = pendingGroup.current;
    if (!id || view !== 'list' || query || !groups.some((g) => g.id === id)) return;
    pendingGroup.current = null;
    const timer = window.setTimeout(() => listRef.current?.scrollToGroup(id), 60);
    return () => clearTimeout(timer);
  }, [groups, spaceId, query, view]);

  const focusSearch = useCallback(() => {
    setView('list');
    searchRef.current?.focus();
  }, []);

  useFocusSearch(windowId, focusSearch);
  useHotkeys({
    switchTo: (i) => spaces[i] && void actions.switchSpace(spaces[i].id),
    focusSearch,
    hasSelection: sel.selected.size > 0,
    clearSelection: sel.clear,
    removeSelection: () => {
      void guard(() => actions.removeWithUndo([...sel.selected]));
      sel.clear();
    },
  });
  // 触控板左右滑动切换 Space
  const onWheel = useSwipe((dir) => {
    const next = spaces[spaces.findIndex((s) => s.id === spaceId) + dir];
    if (next) void actions.switchSpace(next.id);
  });

  // 激活的标签滚动到可见
  useEffect(() => {
    const e = entries.find((x) => x.tabId === activeTabId);
    if (e) listRef.current?.scrollToEntry(e.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId]);

  // 拖动 5px 才算拖拽，普通点击不受影响；键盘：聚焦条目后按空格/回车开始拖动
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  // 切换 Space 时列表从切换方向滑入：往右边的 Space 切，新列表从右侧进来
  const spaceIndex = spaces.findIndex((s) => s.id === spaceId);
  const prevIndex = useRef(spaceIndex);
  const slideDir = spaceIndex === prevIndex.current ? 1 : Math.sign(spaceIndex - prevIndex.current);
  useEffect(() => {
    prevIndex.current = spaceIndex;
  }, [spaceIndex]);

  if (!settings || windowId === null || !space) return <Loading />;

  const ListView = settings.virtualList ? VirtualEntryList : SortableEntryList;
  const body = (
    <div className={cn('relative flex h-screen flex-col bg-background text-foreground', TAB_MODE && 'mx-auto w-full max-w-3xl border-x shadow-soft')} onWheel={onWheel}>
      {spaces.length > 1 && (
        <SpaceBar
          spaces={spaces}
          currentId={spaceId}
          onSwitch={(id) => void actions.switchSpace(id)}
          onCreate={() => actions.editSpace()}
          onEdit={(s) => actions.editSpace(s)}
          onMenu={menus.spaceMenu}
          onDropEntries={(ids, sid) => {
            actions.moveToSpace(ids, sid);
            sel.clear();
          }}
          onReorder={(id, before) => {
            if (settings.spaceSort !== 'custom') return;
            void guard(() => call('reorderSpace', id, before));
          }}
          canReorder={settings.spaceSort === 'custom'}
          layout={settings.spaceBarLayout}
          maxPinned={settings.spaceBarFixedMax}
          onSetPinned={(s, pinned) => void actions.setSpacePinned(s, pinned)}
          label={settings.spaceBarLabel}
        />
      )}

      <SpaceHeader
        space={space}
        showIcon={spaces.length <= 1}
        counts={data.spaceCounts}
        allCounts={data.allCounts}
        onEdit={() => actions.editSpace(space)}
        onMenu={menus.mainMenu}
      />

      <SearchBar
        ref={searchRef}
        query={query}
        onQuery={(q) => {
          setQuery(q);
          setCursor(0);
        }}
        onKey={(e) => {
          if (e.key === 'Escape') {
            setQuery('');
            searchRef.current?.blur();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setCursor((c) => Math.min(c + 1, resultsRef.current.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setCursor((c) => Math.max(c - 1, 0));
          } else if (e.key === 'Enter') {
            const hit = resultsRef.current[cursor];
            if (hit) pickSearch(hit);
          }
        }}
        anyExpanded={rawGroups.some((g) => !g.collapsed)}
        onToggleAll={() => void call('setGroupsCollapsed', spaceId, rawGroups.some((g) => !g.collapsed))}
        onlyOpen={onlyOpen}
        onToggleOnlyOpen={() => setOnlyOpen((v) => !v)}
      />

      <SelectionBar
        count={view === 'list' && !searching ? sel.selected.size : 0}
        onKeep={() => void guard(() => call('keepEntries', [...sel.selected]))}
        onMove={(e) => menus.moveMenu(e, [...sel.selected])}
        onClose={() => void guard(() => call('closeEntries', [...sel.selected])).then(sel.clear)}
        onRemove={() => void guard(() => actions.removeWithUndo([...sel.selected])).then(sel.clear)}
        onCancel={sel.clear}
      />

      {/* 主体：列表 / 搜索结果 / 最近移除 */}
      <div className="relative mt-1.5 flex min-h-0 flex-1 flex-col">
        {/* 只做进场：旧视图立即移除，不和新视图同时存在 */}
        <motion.div
            key={view === 'removed' ? 'removed' : searching ? 'search' : 'list:' + spaceId}
            className="flex min-h-0 flex-1 flex-col"
            initial={{ opacity: 0, x: view === 'list' && !searching ? 16 * slideDir : 0, y: view === 'list' && !searching ? 0 : 6 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            transition={{ duration: 0.22, ease: ease.out }}
          >
            {view === 'removed' ? (
              <RemovedView onBack={() => setView('list')} />
            ) : searching ? (
              <SearchResults
                query={query}
                entries={data.allEntries}
                groups={data.allGroups}
                spaces={spaces}
                currentSpaceId={spaceId}
                cursor={cursor}
                setCursor={setCursor}
                resultsRef={resultsRef}
                onPickSpace={(s) => pickSearch({ kind: 'space', space: s })}
                onPickGroup={(g) => pickSearch({ kind: 'group', group: g, space: spaces.find((s) => s.id === g.spaceId)! })}
                onOpen={(e) => pickSearch({ kind: 'entry', entry: e })}
                onMenu={menus.entryMenu}
              />
            ) : (
              <ListView
                ref={listRef}
                groups={groups}
                entries={entries}
                onlyOpen={onlyOpen}
                windowId={windowId}
                activeTabId={activeTabId}
                selected={sel.selected}
                tempTotal={spaces.length > 1 ? data.tempTotal : undefined}
                sleepSoon={sleepSoon}
                onEntryClick={sel.onEntryClick}
                onEntryMenu={menus.entryMenu}
                onGroupMenu={menus.groupMenu}
                onAction={onEntryAction}
                onGroupAction={(a, g) => void actions.groupAction(a, g)}
                canReorderGroups={settings.groupSort === 'custom'}
                onDropEntries={(ids, gid, before) => {
                  // 自动排序时，组内拖拽不改顺序；拖到别的分组照常移动
                  const from = new Set(ids.map((id) => entries.find((e) => e.id === id)?.groupId));
                  const crossGroup = !(from.size === 1 && from.has(gid));
                  if (settings.entrySort !== 'custom' && !crossGroup) return;
                  actions.moveEntries(ids, gid, settings.entrySort === 'custom' ? before : null);
                  sel.clear();
                }}
                onDropGroup={(gid, before) => {
                  if (settings.groupSort !== 'custom') return;
                  void guard(() => call('reorderGroup', gid, before));
                }}
                onDropToSpace={(ids, sid) => {
                  actions.moveToSpace(ids, sid);
                  sel.clear();
                }}
              />
            )}
        </motion.div>
      </div>

      {dupAsks.length > 0 && <DupAsks asks={dupAsks} windowId={windowId} />}
      {menu.element}
      {editor && <IconEditor {...editor} onClose={() => setEditor(null)} />}
    </div>
  );
  const wrapped = (
    <DndContext sensors={sensors} collisionDetection={collision} autoScroll>
      {body}
    </DndContext>
  );
  return TAB_MODE ? <div className="min-h-screen bg-surface">{wrapped}</div> : wrapped;
}

/** 首屏骨架：数据（IndexedDB、设置、窗口）都到了才渲染真正的界面 */
function Loading() {
  return (
    <div className="flex h-screen flex-col gap-2 bg-background p-3" aria-busy>
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-8 w-full" />
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-6" style={{ width: `${90 - ((i * 17) % 35)}%`, opacity: 1 - i * 0.12 }} />
      ))}
    </div>
  );
}
