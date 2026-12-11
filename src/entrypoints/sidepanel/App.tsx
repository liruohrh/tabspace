import { useLiveQuery } from 'dexie-react-hooks';
import { AlarmClock, BookOpen, Bug, List, ChevronsDownUp, ChevronsUpDown, FolderInput, PanelRight, Pencil as PencilIcon, Copy, Eye, EyeOff, FolderPlus, History, Link2, Menu as MenuIcon, Moon, Pencil, Pin, Plus, Power, RotateCcw, Search, Settings as Gear, Trash2, X, Zap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../../core/db';
import { call } from '../../core/messages';
import type { Entry, Group, Space } from '../../core/model';
import { NO_TAB } from '../../core/model';
import { byOrder, sortGroups } from '../../core/order';
import { canDiscard, hostOf, sleepCountdowns } from '../../core/policy';
import { type Settings, loadSettings, onSettingsChanged, saveSettings } from '../../core/settings';
import { t } from '../../i18n/zh';
import { type Toast, Toasts, useDialogs } from '../../ui/dialogs';
import { Button, IconBtn, Menu, type MenuItem, cn } from '../../ui/primitives';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, pointerWithin, useSensor, useSensors, type CollisionDetection } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { Count, VirtualEntryList, type EntryListHandle, type GroupAction } from './EntryList';
import { SortableEntryList } from './SortableList';
import { ensureFirstAsk } from './firstAsk';
import { RemovedView } from './RemovedView';
import { SearchResults } from './SearchResults';
import { SpaceBar } from './SpaceBar';
import { IconEditor, type IconEditorProps } from './IconEditor';
import { pickColor, pickIcon } from '../../core/autoStyle';
import { SpaceIconView, iconOf } from '../../ui/spaceIcons';

type MenuState = { x: number; y: number; items: MenuItem[] } | null;

/** 拖到 Space 图标上要求指针在图标内；其余按最近的行 */
const collision: CollisionDetection = (args) => {
  const within = pointerWithin(args).filter((c) => String(c.id).startsWith('s:'));
  return within.length ? within : closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => !String(c.id).startsWith('s:')) });
};

/** 同一个页面既用作侧边栏，也用作「固定标签页」模式下的标签（?mode=tab） */
const TAB_MODE = new URLSearchParams(location.search).get('mode') === 'tab';

export function App() {
  const dialogs = useDialogs();
  const [windowId, setWindowId] = useState<number | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [activeTabId, setActiveTabId] = useState(NO_TAB);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [onlyOpen, setOnlyOpen] = useState(() => localStorage.getItem('onlyOpen') === '1');
  const [view, setView] = useState<'list' | 'removed'>('list');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [editor, setEditor] = useState<Omit<IconEditorProps, 'onClose'> | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<EntryListHandle>(null);
  const resultsRef = useRef<Entry[]>([]);
  // 拖动 5px 才算拖拽，普通点击不受影响；键盘：聚焦条目后按空格/回车开始拖动
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const windowIdRef = useRef<number | null>(null);
  windowIdRef.current = windowId;

  // ---- 基础状态 ----
  useEffect(() => {
    chrome.windows.getCurrent().then((w) => setWindowId(w.id ?? null));
    loadSettings().then(setSettings);
    return onSettingsChanged(setSettings);
  }, []);

  useEffect(() => {
    if (windowId === null) return;
    // 标签页模式下，自己这个标签不算“当前标签”：高亮的是最近一次切到的其他标签
    let selfTabId: number | undefined;
    const refresh = async () => {
      if (TAB_MODE) selfTabId ??= (await chrome.tabs.getCurrent())?.id;
      const [tab] = await chrome.tabs.query({ active: true, windowId });
      if (tab?.id !== selfTabId) setActiveTabId(tab?.id ?? NO_TAB);
    };
    void refresh();
    const onAct = (info: chrome.tabs.OnActivatedInfo) => info.windowId === windowId && info.tabId !== selfTabId && setActiveTabId(info.tabId);
    chrome.tabs.onActivated.addListener(onAct);
    chrome.tabs.onReplaced.addListener(refresh);
    return () => {
      chrome.tabs.onActivated.removeListener(onAct);
      chrome.tabs.onReplaced.removeListener(refresh);
    };
  }, [windowId]);

  // 快捷键 Alt+T：聚焦搜索
  useEffect(() => {
    const focus = () => {
      setView('list');
      setTimeout(() => searchRef.current?.focus(), 0);
    };
    // 只响应本窗口的快捷键（多个窗口都开着侧边栏 / 界面标签时）
    const mine = (w: unknown) => w === undefined || w === windowIdRef.current;
    const onMsg = (m: { kind?: string; windowId?: number }) => m?.kind === 'focus-search' && mine(m.windowId) && focus();
    chrome.runtime.onMessage.addListener(onMsg);
    chrome.storage.session.get(['focusSearchAt', 'focusSearchWindow']).then((r) => {
      if (Date.now() - Number(r.focusSearchAt ?? 0) < 3000 && mine(r.focusSearchWindow)) focus();
    });
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, []);

  useEffect(() => {
    localStorage.setItem('onlyOpen', onlyOpen ? '1' : '0');
  }, [onlyOpen]);

  // ---- 数据 ----
  const spaces = useLiveQuery(() => db.spaces.toArray().then((s) => s.sort(byOrder)), []) ?? [];
  const winView = useLiveQuery(() => (windowId === null ? undefined : db.windows.get(windowId)), [windowId]);
  const spaceId = (winView && spaces.find((s) => s.id === winView.spaceId)?.id) ?? spaces[0]?.id ?? '';
  const space = spaces.find((s) => s.id === spaceId);
  const rawGroups = useLiveQuery(() => (spaceId ? db.groups.where('spaceId').equals(spaceId).toArray() : []), [spaceId]) ?? [];
  const groups = useMemo(() => sortGroups(rawGroups, settings?.tempPosition ?? 'top'), [rawGroups, settings?.tempPosition]);
  const entries = useLiveQuery(() => (spaceId ? db.entries.where('spaceId').equals(spaceId).toArray() : []), [spaceId]) ?? [];
  const searching = query.trim().length > 0;
  const allEntries = useLiveQuery(() => (searching ? db.entries.toArray() : []), [searching]) ?? [];
  const asks = useLiveQuery(() => db.asks.toArray(), []) ?? [];
  // 所有 Space 的临时区条目总数
  const tempTotal =
    useLiveQuery(async () => {
      const ids = (await db.groups.filter((g) => g.kind === 'temp').toArray()).map((g) => g.id);
      return db.entries.where('groupId').anyOf(ids).count();
    }, []) ?? 0;

  const anyExpanded = rawGroups.some((g) => !g.collapsed);

  // ---- 统计：本 Space 与全部 Space 的条目数、运行中、休眠中 ----
  const countOf = (list: Entry[]) => {
    let running = 0;
    let sleeping = 0;
    for (const e of list) if (e.tabId !== NO_TAB) e.discarded ? sleeping++ : running++;
    return { total: list.length, running, sleeping };
  };
  const spaceCounts = useMemo(() => countOf(entries), [entries]);
  const allCounts = useLiveQuery(() => db.entries.toArray().then(countOf), []) ?? { total: 0, running: 0, sleeping: 0 };

  // ---- 即将休眠的倒计时 ----
  // 后台每分钟检查一次（闹钟 reclaim），所以标签“到期”后要等到下一次检查才真正休眠。
  // 这里读取闹钟的下一次触发时间，算出每个标签实际被休眠的时刻；判断规则复用后台的 explainReclaim。
  const [now, setNow] = useState(() => Date.now());
  const [nextTick, setNextTick] = useState<number | null>(null);
  useEffect(() => {
    const readAlarm = () => chrome.alarms.get('reclaim').then((a) => setNextTick(a?.scheduledTime ?? null));
    void readAlarm();
    let n = 0;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (++n % 5 === 0) void readAlarm();
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  const sleepSoon = useMemo(() => {
    if (!settings || nextTick === null) return new Map<string, number>();
    const groupById = new Map(rawGroups.map((g) => [g.id, g]));
    const items = entries
      .filter((e) => e.tabId !== NO_TAB && !e.discarded)
      .map((e) => ({
        entry: e,
        group: groupById.get(e.groupId),
        space,
        tab: { active: e.tabId === activeTabId, audible: e.audible, discarded: e.discarded, pinned: false },
      }));
    return sleepCountdowns(items, settings, now, nextTick);
  }, [entries, rawGroups, space, settings, activeTabId, now, nextTick]);

  // 选择集中已不存在的条目自动剔除；切换 Space 清空选择
  useEffect(() => {
    setSelected(new Set());
  }, [spaceId]);

  // 激活的标签滚动到可见
  useEffect(() => {
    const e = entries.find((x) => x.tabId === activeTabId);
    if (e) listRef.current?.scrollToEntry(e.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId]);

  const toast = useCallback((x: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts((l) => [...l.slice(-2), { ...x, id }]);
    setTimeout(() => setToasts((l) => l.filter((y) => y.id !== id)), x.ttl ?? 6000);
  }, []);
  const dismiss = (id: number) => setToasts((l) => l.filter((y) => y.id !== id));

  const guard = useCallback(
    async (fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e) {
        toast({ text: String((e as Error).message ?? e) });
      }
    },
    [toast],
  );

  // ---- 后台发起的询问 ----
  const asking = useRef(false);
  /** 用户取消过的询问：不再反复弹出（临时行为保持不变，以后可在设置中选择） */
  const dismissedAsks = useRef(new Set<string>());
  useEffect(() => {
    if (!settings || windowId === null || asking.current) return;
    const pending = asks.filter((a) => !dismissedAsks.current.has(a.id));
    const link = pending.filter((a) => a.type === 'linkOpenTarget');
    const dups = pending.filter((a) => a.type === 'duplicate');
    if (!link.length && !dups.length) return;
    void (async () => {
      asking.current = true;
      try {
        if (link.length) {
          const v = await ensureFirstAsk('linkOpenTarget', settings, dialogs);
          if (v) await call('resolveLinkOpenAsks', v);
          else link.forEach((a) => dismissedAsks.current.add(a.id));
        }
        if (dups.length && settings.duplicateAction !== 'prompt') {
          const v = await ensureFirstAsk('duplicateAction', settings, dialogs);
          if (v === 'jump') for (const d of dups) await call('resolveDuplicateAsk', d.id, 'jump', windowId);
          else if (!v) dups.forEach((a) => dismissedAsks.current.add(a.id));
        }
      } finally {
        asking.current = false;
      }
    })();
  }, [asks, settings, windowId, dialogs]);

  const dupAsks = settings?.duplicateAction === 'prompt' ? asks.filter((a) => a.type === 'duplicate') : [];

  // ---- 操作 ----
  const removeWithUndo = useCallback(
    async (ids: string[]) => {
      const removed = await call('removeEntries', ids);
      if (removed.length) toast({ text: t.removedN(removed.length), actions: [{ label: t.undo, onClick: () => void call('restoreRemoved', removed) }] });
    },
    [toast],
  );

  const switchSpace = useCallback(
    async (id: string) => {
      if (!settings || windowId === null || id === spaceId) return;
      const mode = await ensureFirstAsk('spaceSwitchMode', settings, dialogs);
      if (!mode) return;
      setQuery('');
      await guard(() => call('switchSpace', windowId, id, { activate: !TAB_MODE }));
    },
    [settings, windowId, spaceId, dialogs, guard],
  );

  const openEntry = useCallback(
    (e: Entry) => {
      if (windowId !== null) void guard(() => call('openEntry', e.id, windowId));
    },
    [windowId, guard],
  );

  const onEntryAction = useCallback(
    (action: 'keep' | 'close' | 'remove', e: Entry) => {
      const ids = selected.has(e.id) ? [...selected] : [e.id];
      if (action === 'keep') void guard(() => call('keepEntries', ids));
      if (action === 'close') void guard(() => call('closeEntries', ids));
      if (action === 'remove') void guard(() => removeWithUndo(ids));
      if (selected.has(e.id)) setSelected(new Set());
    },
    [selected, guard, removeWithUndo],
  );

  const onEntryClick = useCallback(
    (ev: React.MouseEvent, e: Entry, visible: string[]) => {
      if (ev.ctrlKey || ev.metaKey) {
        setSelected((s) => {
          const n = new Set(s);
          n.has(e.id) ? n.delete(e.id) : n.add(e.id);
          return n;
        });
        setAnchor(e.id);
      } else if (ev.shiftKey && anchor) {
        const a = visible.indexOf(anchor);
        const b = visible.indexOf(e.id);
        if (a >= 0 && b >= 0) setSelected(new Set(visible.slice(Math.min(a, b), Math.max(a, b) + 1)));
      } else {
        setSelected(new Set());
        setAnchor(e.id);
        openEntry(e);
      }
    },
    [anchor, openEntry],
  );


  /** 新建 / 编辑 Space（名称、图标、颜色） */
  const editSpace = useCallback(
    (s?: Space) =>
      setEditor({
        title: s ? t.editSpace : t.newSpace,
        // 新建时预填自动挑的图标和颜色（和已有 Space 不重复），输入名字后图标会跟着名字变，直到用户自己选
        initial: s
          ? { name: s.name, icon: iconOf(s), color: s.color }
          : { name: '', icon: pickIcon('emoji', '', spaces.map(iconOf)), color: pickColor(spaces.map((x) => x.color)) },
        autoIcon: s ? undefined : (name) => pickIcon('emoji', name, spaces.map(iconOf)),
        onSave: async (d) => {
          setEditor(null);
          const icon = d.icon ?? { kind: 'emoji' as const, value: '📁' };
          const emoji = icon.kind === 'emoji' ? icon.value : '📁';
          if (s) await guard(() => call('updateSpace', s.id, { name: d.name, icon, emoji, color: d.color }));
          else {
            const id = await call('createSpace', d.name, emoji, d.color, icon);
            await switchSpace(id);
          }
        },
      }),
    [spaces, guard, switchSpace],
  );

  /** 新建 / 编辑分组（名称、图标、颜色）；临时区和默认分组的名字固定 */
  const editGroup = useCallback(
    (g?: Group) =>
      setEditor({
        title: g ? (g.kind === 'normal' ? t.editGroup : t.editGroupFixed) : t.newGroup,
        // 新建时预填自动挑的图标和颜色（和本 Space 的其他分组不重复）
        initial: g
          ? { name: g.kind === 'temp' ? t.temp : g.kind === 'default' ? t.default : g.name, icon: g.icon ?? null, color: g.color }
          : { name: '', icon: pickIcon('lucide', '', rawGroups.map((x) => x.icon)), color: pickColor(rawGroups.map((x) => x.color)) },
        autoIcon: g ? undefined : (name) => pickIcon('lucide', name, rawGroups.map((x) => x.icon)),
        nameEditable: !g || g.kind === 'normal',
        allowNoIcon: true,
        onSave: async (d) => {
          setEditor(null);
          if (g) await guard(() => call('updateGroup', g.id, { name: d.name, icon: d.icon, color: d.color }));
          else await guard(() => call('createGroup', spaceId, d.name, d.color, d.icon));
        },
      }),
    [guard, spaceId, rawGroups],
  );


  const createGroup = useCallback(() => editGroup(), [editGroup]);

  /** 「移到分组」子菜单：当前 Space 的分组 */
  const groupsMenu = useCallback(
    (ids: string[]): MenuItem[] =>
      groups
        .filter((g) => g.kind !== 'temp')
        .map((g) => ({ label: g.kind === 'default' ? t.default : g.name, onSelect: () => void guard(() => call('moveEntries', ids, g.id, null)) })),
    [groups, guard],
  );
  /** 「移到 Space」子菜单：其他 Space（放进其默认分组；临时条目进其临时区） */
  const spacesMenu = useCallback(
    (ids: string[]): MenuItem[] =>
      spaces
        .filter((s) => s.id !== spaceId)
        .map((s) => ({ label: s.name, icon: <SpaceIconView space={s} size={14} />, onSelect: () => void guard(() => call('moveEntriesToSpace', ids, s.id)) })),
    [spaces, spaceId, guard],
  );
  const moveItems = useCallback(
    (ids: string[]): MenuItem[] => [
      { label: t.moveToGroup, submenu: groupsMenu(ids) },
      ...(spaces.length > 1 ? [{ label: t.moveToSpace, submenu: spacesMenu(ids) }] : []),
    ],
    [groupsMenu, spacesMenu, spaces.length],
  );

  /** 「休眠时间 ▸」子菜单：跟随上一级 / 常用时长 / 自定义 */
  const discardMenu = useCallback(
    (kind: 'entry' | 'group', ids: string[], current: number | null | undefined, inherited: number | null): MenuItem => {
      const fmt = (m: number | null) => (m === null ? t.discardNever : t.discardMinutes(m));
      const set = (m: number | null) => () => void guard(() => call('setDiscardMinutes', kind, ids, m));
      const presets = [5, 15, 30, 60, 120];
      return {
        label: t.discardTime,
        icon: <AlarmClock size={13} />,
        submenu: [
          { label: t.discardFollow(fmt(inherited)), checked: current == null, onSelect: set(null) },
          { separator: true, label: '' },
          ...presets.map((m) => ({ label: t.discardMinutes(m), checked: current === m, onSelect: set(m) })),
          {
            label: current != null && !presets.includes(current) ? `${t.discardCustom}（${t.discardMinutes(current)}）` : t.discardCustom,
            checked: current != null && !presets.includes(current),
            onSelect: async () => {
              const r = await dialogs.form(t.discardTime, [{ key: 'm', label: t.discardCustomLabel, initial: String(current ?? inherited ?? 30), maxLength: 5 }]);
              const m = Number(r?.m);
              if (r && Number.isFinite(m) && m >= 1) await guard(() => call('setDiscardMinutes', kind, ids, Math.round(m)));
            },
          },
        ],
      };
    },
    [guard, dialogs],
  );
  const globalDiscard = settings?.autoDiscard.enabled ? settings.autoDiscard.minutes : null;

  const entryMenu = useCallback(
    (ev: React.MouseEvent, e: Entry) => {
      const ids = selected.has(e.id) ? [...selected] : [e.id];
      const group = rawGroups.find((g) => g.id === e.groupId);
      const temp = group?.kind === 'temp';
      const open = e.tabId !== NO_TAB;
      const host = hostOf(e.url);
      const items: MenuItem[] = [
        { label: t.open, onSelect: () => openEntry(e) },
        temp ? { label: t.keep, icon: <Pin size={13} />, onSelect: () => void guard(() => call('keepEntries', ids)) } : { label: '', separator: true },
        ...moveItems(ids),
        { separator: true, label: '' },
        { label: t.keepAlive, icon: <Zap size={13} />, checked: e.keepAlive, onSelect: () => void guard(() => call('setKeepAlive', 'entry', ids, !e.keepAlive)) },
        discardMenu('entry', ids, e.discardMinutes, group?.discardMinutes ?? globalDiscard),
        ...(host && settings
          ? [
              {
                label: `${t.keepAliveDomain}（${host}）`,
                checked: settings.keepAliveRules.includes(host),
                onSelect: () =>
                  void saveSettings({
                    keepAliveRules: settings.keepAliveRules.includes(host)
                      ? settings.keepAliveRules.filter((r) => r !== host)
                      : [...settings.keepAliveRules, host],
                  }),
              },
            ]
          : []),
        ...(open && !e.discarded && e.tabId !== activeTabId && canDiscard(e.url)
          ? [{ label: t.discardNow, icon: <Moon size={13} />, onSelect: () => void guard(() => call('discardEntries', ids)) }]
          : []),
        { label: t.resetToInitial, icon: <RotateCcw size={13} />, disabled: !e.initialUrl || e.initialUrl === e.url, onSelect: () => void guard(() => call('resetToInitial', e.id)) },
        { label: t.copyLink, icon: <Copy size={13} />, onSelect: () => void navigator.clipboard.writeText(e.url) },
        { separator: true, label: '' },
        ...(!temp && open ? [{ label: t.close, icon: <Power size={13} />, onSelect: () => onEntryAction('close', e) }] : []),
        { label: t.remove, icon: <Trash2 size={13} />, danger: true, onSelect: () => onEntryAction('remove', e) },
      ];
      setMenu({ x: ev.clientX, y: ev.clientY, items: items.filter((x, i, a) => !(x.separator && (i === 0 || a[i - 1].separator))) });
    },
    [selected, rawGroups, settings, moveItems, openEntry, onEntryAction, guard, activeTabId, discardMenu, globalDiscard],
  );

  /** 分组 / 临时区上的所有操作（标题上的图标按钮和右键菜单共用） */
  const groupAction = useCallback(
    async (a: GroupAction, g: Group) => {
      if (windowId === null) return;
      const undoToast = (removed: string[]) =>
        removed.length && toast({ text: t.removedN(removed.length), actions: [{ label: t.undo, onClick: () => void call('restoreRemoved', removed) }] });
      switch (a) {
        case 'toggle':
          return void call('updateGroup', g.id, { collapsed: !g.collapsed });
        case 'open':
          return guard(() => call('openGroup', g.id, windowId));
        case 'close':
          return guard(() => call('closeGroup', g.id));
        case 'newtab':
          return guard(() => call('newTab', windowId, g.id));
        case 'keepAlive':
          return guard(() => call('setKeepAlive', 'group', [g.id], !g.keepAlive));
        case 'rename':
          return editGroup(g);
        case 'delete':
          if (await dialogs.confirm(t.deleteGroupConfirm(g.name), true)) await guard(() => call('deleteGroup', g.id));
          return;
        case 'clearTemp':
          return guard(async () => undoToast(await call('clearTemp', g.spaceId)));
        case 'tempToDefault': {
          const def = rawGroups.find((x) => x.spaceId === g.spaceId && x.kind === 'default');
          if (def) await guard(() => call('moveAllEntries', g.id, { groupId: def.id }));
          return;
        }
        case 'tempToNewGroup': {
          const r = await dialogs.form(t.tempToNewGroup, [{ key: 'name', label: t.newGroupName, maxLength: 60 }]);
          if (r?.name.trim()) await guard(() => call('moveAllEntries', g.id, { newGroupName: r.name.trim() }));
          return;
        }
      }
    },
    [windowId, toast, guard, dialogs, rawGroups, editGroup],
  );

  const groupMenu = useCallback(
    (ev: React.MouseEvent, g: Group) => {
      const run = (a: GroupAction) => () => void groupAction(a, g);
      const temp = g.kind === 'temp';
      const items: MenuItem[] = [
        { label: t.newTabInGroup, icon: <Plus size={13} />, onSelect: run('newtab') },
        ...(temp
          ? [
              { label: t.tempToDefault, icon: <FolderInput size={13} />, onSelect: run('tempToDefault') },
              { label: t.tempToNewGroup, icon: <FolderPlus size={13} />, onSelect: run('tempToNewGroup') },
            ]
          : [
              { label: t.openGroup, onSelect: run('open') },
              { label: t.closeGroup, icon: <Power size={13} />, onSelect: run('close') },
            ]),
        { label: t.keepAlive, icon: <Zap size={13} />, checked: g.keepAlive, onSelect: run('keepAlive') },
        discardMenu('group', [g.id], g.discardMinutes, globalDiscard),
        { label: g.kind === 'normal' ? t.editGroup : t.editGroupFixed, icon: <PencilIcon size={13} />, onSelect: run('rename') },
        { separator: true, label: '' },
        ...(temp ? [{ label: t.clearTemp, icon: <Trash2 size={13} />, danger: true, onSelect: run('clearTemp') }] : []),
        ...(g.kind === 'normal' ? [{ label: t.deleteGroup, icon: <Trash2 size={13} />, danger: true, onSelect: run('delete') }] : []),
      ];
      while (items.at(-1)?.separator) items.pop();
      setMenu({ x: ev.clientX, y: ev.clientY, items });
    },
    [groupAction, discardMenu, globalDiscard],
  );

  const spaceMenu = useCallback(
    (ev: React.MouseEvent, s: Space) => {
      setMenu({
        x: ev.clientX,
        y: ev.clientY + 4,
        items: [
          { label: t.editSpace, onSelect: () => void editSpace(s) },
          { label: t.keepAlive, icon: <Zap size={13} />, checked: s.keepAlive, onSelect: () => void guard(() => call('setKeepAlive', 'space', [s.id], !s.keepAlive)) },
          { separator: true, label: '' },
          { label: t.deleteSpace, danger: true, disabled: spaces.length <= 1, onSelect: async () => {
            if (await dialogs.confirm(t.deleteSpaceConfirm(s.name), true)) await guard(() => call('deleteSpace', s.id));
          } },
        ],
      });
    },
    [editSpace, guard, spaces.length, dialogs],
  );

  const mainMenu = (ev: React.MouseEvent) => {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({
      x: r.right - 180,
      y: r.bottom + 4,
      items: [
        { label: t.newGroup, icon: <FolderPlus size={13} />, onSelect: createGroup },
        { label: t.newSpace, icon: <Plus size={13} />, onSelect: () => editSpace() },
        { label: t.editSpace, icon: <Pencil size={13} />, onSelect: () => editSpace(space) },
        { separator: true, label: '' },
        { label: t.recentlyRemoved, icon: <History size={13} />, onSelect: () => setView('removed') },
        { label: t.mergeDuplicates, icon: <Link2 size={13} />, onSelect: () => void guard(async () => {
          const removed = await call('mergeDuplicates', spaceId);
          toast(removed.length ? { text: t.mergedN(removed.length), actions: [{ label: t.undo, onClick: () => void call('restoreRemoved', removed) }] } : { text: t.noDuplicates });
        }) },
        { separator: true, label: '' },
        TAB_MODE
          ? { label: t.openInPanel, icon: <PanelRight size={13} />, onSelect: () => void chrome.sidePanel.open({ windowId: windowId! }).catch(() => {}) }
          : { label: t.openInTab, icon: <Pin size={13} />, onSelect: () => void chrome.runtime.sendMessage({ kind: 'open-ui-tab', windowId }) },
        { label: t.logs, icon: <Bug size={13} />, onSelect: () => void chrome.tabs.create({ url: chrome.runtime.getURL('/logs.html') }) },
        { label: t.settings, icon: <Gear size={13} />, onSelect: () => void chrome.runtime.openOptionsPage() },
        { label: t.help, icon: <BookOpen size={13} />, onSelect: () => void chrome.tabs.create({ url: chrome.runtime.getURL('/help.html') }) },
      ],
    });
  };

  // ---- 键盘 ----
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const inInput = (e.target as HTMLElement).tagName === 'INPUT';
      if (e.altKey && /^[1-9]$/.test(e.key)) {
        const s = spaces[Number(e.key) - 1];
        if (s) void switchSpace(s.id);
        e.preventDefault();
      } else if (!inInput && e.key === 'Escape') {
        if (selected.size) setSelected(new Set());
      }
      else if (!inInput && (e.key === 'Delete' || e.key === 'Backspace') && selected.size) {
        void guard(() => removeWithUndo([...selected]));
        setSelected(new Set());
      } else if (!inInput && e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [spaces, switchSpace, selected, guard, removeWithUndo]);

  // 触控板左右滑动切换 Space
  const swipe = useRef({ acc: 0, lock: 0 });
  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.5) return;
    const now = Date.now();
    if (now < swipe.current.lock) return;
    swipe.current.acc += e.deltaX;
    if (Math.abs(swipe.current.acc) > 150) {
      const i = spaces.findIndex((s) => s.id === spaceId);
      const next = spaces[i + (swipe.current.acc > 0 ? 1 : -1)];
      swipe.current = { acc: 0, lock: now + 700 };
      if (next) void switchSpace(next.id);
    }
  };

  if (!settings || windowId === null || !space) {
    return <div className="p-4 text-[13px] text-zinc-400">加载中…</div>;
  }

  const ListView = settings.virtualList ? VirtualEntryList : SortableEntryList;
  const body = (
    <div
      className={cn(
        'relative flex h-screen flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100',
        TAB_MODE && 'mx-auto w-full max-w-3xl border-x border-zinc-200 shadow-sm dark:border-zinc-800',
      )}
      onWheel={onWheel}
    >
      {/* 顶部：Space 栏（只有一个 Space 时隐藏） */}
      {spaces.length > 1 && (
        <SpaceBar
          spaces={spaces}
          currentId={spaceId}
          onSwitch={(id) => void switchSpace(id)}
          onCreate={() => editSpace()}
          onEdit={(s) => editSpace(s)}
          onMenu={spaceMenu}
          onDropEntries={(ids, sid) => {
            void guard(() => call('moveEntriesToSpace', ids, sid));
            setSelected(new Set());
          }}
          onReorder={(id, before) => void guard(() => call('reorderSpace', id, before))}
          label={settings?.spaceBarLabel}
        />
      )}

      {/* Space 标题行：名称 + 统计（本 Space；悬停看全部 Space）+ 主菜单 */}
      <div className="flex items-center gap-1.5 px-3 pt-2" onDoubleClick={() => editSpace(space)}>
        {/* 有多个 Space 时顶部图标栏已显示图标，这里不重复；只有一个 Space 时图标栏隐藏，才在这里显示 */}
        {spaces.length <= 1 && <SpaceIconView space={space} size={16} />}
        <span className="min-w-0 truncate text-sm font-semibold" style={{ color: space.color }} title={t.editSpaceHint}>
          {space.name}
        </span>
        {space.keepAlive && <Zap size={12} className="shrink-0 text-amber-500" />}
        <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-zinc-400">
          <Count icon={<List size={11} />} n={spaceCounts.total} tip={t.spaceCountTotal(spaceCounts.total, allCounts.total)} />
          <Count
            icon={<span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
            n={spaceCounts.running}
            tip={t.spaceCountRunning(spaceCounts.running, allCounts.running)}
          />
          <Count icon={<Moon size={10} />} n={spaceCounts.sleeping} tip={t.spaceCountSleeping(spaceCounts.sleeping, allCounts.sleeping)} />
        </span>
        <IconBtn title={t.mainMenu} onClick={mainMenu} className="h-7 w-7">
          <MenuIcon size={15} />
        </IconBtn>
      </div>

      {/* 搜索 */}
      <div className="flex items-center gap-1 px-2 pt-2">
        <div className="flex flex-1 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2 dark:border-zinc-700 dark:bg-zinc-800">
          <Search size={14} className="text-zinc-400" />
          <input
            ref={searchRef}
            value={query}
            placeholder={t.search}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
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
                if (hit) {
                  openEntry(hit);
                  setQuery('');
                }
              }
            }}
            className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-zinc-400"
          />
          {query && (
            <button onClick={() => setQuery('')} className="text-zinc-400 hover:text-zinc-700" aria-label="清空">
              <X size={14} />
            </button>
          )}
        </div>
        <IconBtn
          title={anyExpanded ? t.collapseAll : t.expandAll}
          onClick={() => void call('setGroupsCollapsed', spaceId, anyExpanded)}
          className="h-7 w-7"
        >
          {anyExpanded ? <ChevronsDownUp size={15} /> : <ChevronsUpDown size={15} />}
        </IconBtn>
        <IconBtn title={onlyOpen ? t.showAll : t.onlyOpen} onClick={() => setOnlyOpen((v) => !v)} className={cn('h-7 w-7', onlyOpen && 'text-indigo-600 dark:text-indigo-400')}>
          {onlyOpen ? <EyeOff size={15} /> : <Eye size={15} />}
        </IconBtn>
      </div>

      {/* 多选操作条 */}
      {selected.size > 0 && view === 'list' && !searching && (
        <div className="mx-2 mt-1 flex items-center gap-1 rounded-md bg-sky-100 px-2 py-1 text-xs dark:bg-sky-900/40">
          <span className="flex-1">{t.selectedN(selected.size)}</span>
          <Button variant="ghost" className="px-1.5 py-0.5 text-xs" onClick={() => void guard(() => call('keepEntries', [...selected]))}>
            {t.keep}
          </Button>
          <Button variant="ghost" className="px-1.5 py-0.5 text-xs" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY, items: moveItems([...selected]) })}>
            {t.moveTo}
          </Button>
          <Button variant="ghost" className="px-1.5 py-0.5 text-xs" onClick={() => void guard(() => call('closeEntries', [...selected])).then(() => setSelected(new Set()))}>
            {t.close}
          </Button>
          <Button variant="ghost" className="px-1.5 py-0.5 text-xs text-red-600" onClick={() => void guard(() => removeWithUndo([...selected])).then(() => setSelected(new Set()))}>
            {t.remove}
          </Button>
          <IconBtn title={t.cancel} onClick={() => setSelected(new Set())}>
            <X size={13} />
          </IconBtn>
        </div>
      )}

      {/* 主体 */}
      {view === 'removed' ? (
        <RemovedView onBack={() => setView('list')} />
      ) : searching ? (
        <SearchResults
          query={query}
          entries={allEntries}
          spaces={spaces}
          currentSpaceId={spaceId}
          cursor={cursor}
          setCursor={setCursor}
          resultsRef={resultsRef}
          onOpen={(e) => {
            openEntry(e);
            setQuery('');
          }}
          onMenu={entryMenu}
        />
      ) : (
        <ListView
          ref={listRef}
          groups={groups}
          entries={entries}
          onlyOpen={onlyOpen}
          windowId={windowId}
          activeTabId={activeTabId}
          selected={selected}
          spaceKeepAlive={space.keepAlive}
          tempTotal={spaces.length > 1 ? tempTotal : undefined}
          sleepSoon={sleepSoon}
          onEntryClick={onEntryClick}
          onEntryMenu={entryMenu}
          onGroupMenu={groupMenu}
          onAction={onEntryAction}
          onGroupAction={(a, g) => void groupAction(a, g)}
          onDropEntries={(ids, gid, before) => {
            void guard(() => call('moveEntries', ids, gid, before));
            setSelected(new Set());
          }}
          onDropGroup={(gid, before) => void guard(() => call('reorderGroup', gid, before))}
          onDropToSpace={(ids, sid) => {
            void guard(() => call('moveEntriesToSpace', ids, sid));
            setSelected(new Set());
          }}
        />
      )}

      {/* 重复提示 */}
      {dupAsks.length > 0 && (
        <div className="absolute inset-x-2 bottom-3 z-40 flex flex-col gap-2">
          {dupAsks.slice(0, 2).map((a) => (
            <div key={a.id} className="flex items-center gap-2 rounded-lg bg-amber-100 px-3 py-2 text-[13px] text-amber-900 shadow dark:bg-amber-900/60 dark:text-amber-100">
              <span className="flex-1">{t.dupExists}</span>
              <button className="font-semibold hover:underline" onClick={() => void call('resolveDuplicateAsk', a.id, 'jump', windowId)}>
                {t.dupJump}
              </button>
              <button className="hover:underline" onClick={() => void call('resolveDuplicateAsk', a.id, 'keep', windowId)}>
                {t.dupKeep}
              </button>
            </div>
          ))}
        </div>
      )}
      <Toasts toasts={toasts} dismiss={dismiss} />

      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {editor && <IconEditor {...editor} onClose={() => setEditor(null)} />}
    </div>
  );
  const wrapped = (
    <DndContext sensors={sensors} collisionDetection={collision} autoScroll>
      {body}
    </DndContext>
  );
  return TAB_MODE ? <div className="min-h-screen bg-zinc-100 dark:bg-zinc-950">{wrapped}</div> : wrapped;
}
