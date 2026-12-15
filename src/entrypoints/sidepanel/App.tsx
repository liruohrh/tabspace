import { DndContext, KeyboardSensor, PointerSensor, closestCenter, pointerWithin, useSensor, useSensors, type CollisionDetection } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useDialogs } from '@/components/app/dialogs';
import { type MenuAnchor, usePointMenu } from '@/components/app/point-menu';
import { ease } from '@/components/motion/springs';
import { Skeleton } from '@/components/ui/skeleton';
import { db } from '@/core/db';
import { call } from '@/core/messages';
import type { SearchPick } from '@/core/search';
import { type Entry, type Group, type Space, NO_TAB, isOpen } from '@/core/model';
import { useSettings } from '@/hooks/useSettings';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { guard, usePanelActions } from './actions';
import { DupAsks } from './DupAsks';
import { ConvertSpaceDialog } from './editors/ConvertSpaceDialog';
import { EntryEditorDialog } from './editors/EntryEditorDialog';
import { GroupEditorDialog, type GroupEditorState } from './editors/GroupEditorDialog';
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
import { MovePicker } from './MovePicker';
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
  // 条目编辑 / 分组编辑 / Space 转分组 三个宽对话框
  const [entryEditor, setEntryEditor] = useState<Entry | null>(null);
  const [groupEditor, setGroupEditor] = useState<GroupEditorState | null>(null);
  const [convertSpace, setConvertSpace] = useState<{ space: Space; targetSpaceId?: string } | null>(null);
  /** 右键 / 多选条打开的「移动…」搜索选择器 */
  const [movePicker, setMovePicker] = useState<{ ids: string[]; anchor: MenuAnchor } | null>(null);
  /** 正在定位的条目：等它所在的 Space / 分组出现在列表后滚动到它 */
  const [locateTarget, setLocateTarget] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<EntryListHandle>(null);
  const resultsRef = useRef<SearchPick[]>([]);
  const searching = query.trim().length > 0;
  useEffect(() => {
    localStorage.setItem('onlyOpen', onlyOpen ? '1' : '0');
  }, [onlyOpen]);

  // ---- 数据 ----
  const data = useSpaceData(windowId, settings, searching);
  const { spaces, spaceId, space, groups, rawGroups, entries, allGroups } = data;
  // close 模式切换 Space 时会激活目标 Space 的最近标签（keep 模式不会）；不要因此自动滚到当前条目
  const prevSpaceIdRef = useRef(spaceId);
  const spaceChangedAtRef = useRef(0);
  const sleepSoon = useSleepSoon({ settings, entries, groups: rawGroups, space, activeTabId });
  const { dupAsks, resolveDuplicate } = useBackgroundAsks(data.asks, settings, windowId, dialogs);

  // ---- 操作与菜单 ----
  const resetSearch = useCallback(() => setQuery(''), []);
  const openConvertSpace = useCallback((s: Space | null, targetSpaceId?: string) => setConvertSpace(s ? { space: s, targetSpaceId } : null), []);
  const openMovePicker = useCallback((ids: string[], anchor: MenuAnchor) => setMovePicker({ ids, anchor }), []);

  /**
   * 定位当前标签页：唤出它对应的条目（切到它所在的 Space、展开分组并滚动到条目）。
   * - 侧边栏模式：当前激活的标签就是目标，必要时只切换侧边栏的 Space；
   * - 固定标签页模式：停在界面标签上时，activeTabId 是最近一次的其他标签；openEntry 会切回那个标签。
   * 当前激活的是 tabspace 界面标签且没有可追踪的内容标签时，退回本窗口最近使用的已打开条目。
   */
  const locateCurrentTab = useCallback(async () => {
    if (windowId === null) return;
    setView('list');
    setQuery('');
    const byTab = async (tabId: number | undefined) =>
      tabId === undefined || tabId === NO_TAB ? undefined : db.entries.where('tabId').equals(tabId).first();
    let entry = await byTab(activeTabId);
    if (!entry) {
      const [active] = await chrome.tabs.query({ active: true, windowId });
      entry = await byTab(active?.id);
    }
    if (!entry) {
      entry = (await db.entries.where('windowId').equals(windowId).toArray())
        .filter(isOpen)
        .sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
    }
    if (!entry) {
      toast(t.locateNotFound);
      return;
    }
    const group = await db.groups.get(entry.groupId);
    if (group?.collapsed) await guard(() => call('updateGroup', group.id, { collapsed: false }));
    // openEntry 会激活对应标签，并把当前窗口视图切到它所在的 Space；已经激活时只是切 Space。
    await guard(() => call('openEntry', entry.id, windowId));
    setLocateTarget(entry.id);
  }, [windowId, activeTabId]);
  const locate = useCallback(() => void locateCurrentTab(), [locateCurrentTab]);

  const actions = usePanelActions({
    settings,
    windowId,
    data,
    dialogs,
    openEditor: setEditor,
    openEntryEditor: setEntryEditor,
    openGroupEditor: setGroupEditor,
    openConvertSpace,
    resetSearch,
  });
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
    openMovePicker,
    locateCurrentTab: locate,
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

  // 定位当前标签页：等它所在的 Space 切过来、折叠的分组展开后，把条目滚进可见区域
  useEffect(() => {
    if (!locateTarget || view !== 'list' || query) return;
    const e = entries.find((x) => x.id === locateTarget);
    if (!e) return;
    const g = rawGroups.find((x) => x.id === e.groupId);
    if (g?.collapsed) return;
    const timer = window.setTimeout(() => {
      listRef.current?.scrollToEntry(locateTarget);
      setLocateTarget(null);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [locateTarget, entries, rawGroups, view, query, spaceId]);
  // 找不到 / 被过滤掉时别让定位目标一直挂着
  useEffect(() => {
    if (!locateTarget) return;
    const timer = window.setTimeout(() => setLocateTarget(null), 3000);
    return () => window.clearTimeout(timer);
  }, [locateTarget]);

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

  // 切换 Space：回到列表顶部，不自动聚焦（滚动到）目标 Space 的当前条目
  useEffect(() => {
    if (prevSpaceIdRef.current === spaceId) return;
    // 首次从空数据加载出当前 Space 不算“切换 Space”
    if (!prevSpaceIdRef.current) {
      prevSpaceIdRef.current = spaceId;
      return;
    }
    prevSpaceIdRef.current = spaceId;
    // keep 模式切 Space 不会激活目标标签；只有 close 模式（或设置尚未落盘的首次切换）会顺带激活，才需要压掉自动滚动
    if (settings?.spaceSwitchMode !== 'keep') spaceChangedAtRef.current = Date.now();
    if (!locateTarget) listRef.current?.scrollToTop();
  }, [spaceId, locateTarget, settings?.spaceSwitchMode]);

  // 同一 Space 内切换激活标签时，把当前条目滚动到可见；切 Space 顺带激活的标签不滚（由上面的 effect / 定位按钮负责）
  useEffect(() => {
    if (Date.now() - spaceChangedAtRef.current < 800) return;
    const e = entries.find((x) => x.tabId === activeTabId);
    if (e) listRef.current?.scrollToEntry(e.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId]);

  // 拖动 5px 才算拖拽，普通点击不受影响；键盘：聚焦条目后按空格/回车开始拖动
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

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
            void actions.moveToSpace(ids, sid).then((ok) => {
              if (ok) sel.clear();
            });
          }}
          onDropGroupToSpace={(gid, sid) => void actions.moveGroupToSpace(gid, sid)}
          onConvertSpaceToSpace={(fromId, toId) => {
            const src = spaces.find((s) => s.id === fromId);
            if (src && fromId !== toId) actions.convertSpace(src, toId);
          }}
          onHoverSpace={(sid) => actions.hoverSwitchSpace(sid)}
          onReorder={(id, before) => {
            if (settings.spaceSort !== 'custom') return;
            void guard(async () => {
              const old = await db.spaces.toArray();
              await call('reorderSpace', id, before);
              const now = await db.spaces.get(id);
              const prev = old.find((s) => s.id === id);
              if (prev && now && prev.order !== now.order) {
                toast(t.spaceOrderChanged, {
                  action: { label: t.undo, onClick: () => void guard(() => call('applyUndo', { spaces: old })) },
                });
              }
            });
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
        onLocate={locate}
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
        {/* 只做进场：旧视图立即移除，不和新视图同时存在。
            列表 key 不跟随 spaceId：拖动悬停切换 Space 时列表不能卸载，否则 dnd-kit 的拖拽会中断 */}
        <motion.div
            key={view === 'removed' ? 'removed' : searching ? 'search' : 'list'}
            className="flex min-h-0 flex-1 flex-col"
            initial={{ opacity: 0, y: view === 'list' && !searching ? 0 : 6 }}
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
                sleepClosesTab={settings?.autoDiscard.action === 'close'}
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
                  void actions.moveEntries(ids, gid, settings.entrySort === 'custom' ? before : null).then((ok) => {
                    if (ok) sel.clear();
                  });
                }}
                onDropGroup={(gid, before) => {
                  if (settings.groupSort !== 'custom') return;
                  void guard(async () => {
                    const old = await db.groups.get(gid);
                    await call('reorderGroup', gid, before);
                    const now = await db.groups.get(gid);
                    if (old && now && old.order !== now.order) {
                      toast(t.groupOrderChanged, {
                        action: { label: t.undo, onClick: () => void guard(() => call('applyUndo', { groups: [old] })) },
                      });
                    }
                  });
                }}
                onDropToSpace={(ids, sid) => {
                  void actions.moveToSpace(ids, sid).then((ok) => {
                    if (ok) sel.clear();
                  });
                }}
                onDropGroupToSpace={(gid, sid) => void actions.moveGroupToSpace(gid, sid)}
                onMergeGroup={(src, tgt) => void actions.mergeGroup(src, tgt)}
              />
            )}
        </motion.div>
      </div>

      {dupAsks.length > 0 && <DupAsks asks={dupAsks} onResolve={resolveDuplicate} allSpaces={settings.duplicateScope === 'all'} />}
      {menu.element}
      {movePicker && (
        <MovePicker
          ids={movePicker.ids}
          spaces={spaces}
          groups={allGroups}
          currentSpaceId={spaceId}
          anchor={movePicker.anchor}
          onClose={() => setMovePicker(null)}
          onMove={(target) => actions.moveFromPicker(movePicker.ids, target)}
        />
      )}
      {editor && <IconEditor {...editor} onClose={() => setEditor(null)} />}
      {entryEditor && <EntryEditorDialog entry={entryEditor} onClose={() => setEntryEditor(null)} onSave={actions.saveEntry} />}
      {groupEditor && (
        <GroupEditorDialog
          state={groupEditor}
          spaces={spaces}
          groups={allGroups}
          currentSpaceId={spaceId}
          onClose={() => setGroupEditor(null)}
          onSave={actions.saveGroup}
        />
      )}
      {convertSpace && (
        <ConvertSpaceDialog
          space={convertSpace.space}
          spaces={spaces}
          groups={allGroups}
          initialTargetSpaceId={convertSpace.targetSpaceId}
          onClose={() => setConvertSpace(null)}
          onSave={actions.saveConvert}
        />
      )}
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
