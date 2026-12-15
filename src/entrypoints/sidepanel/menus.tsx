import {
  AlarmClock,
  ArrowRightLeft,
  BookOpen,
  Bug,
  Copy,
  FolderInput,
  FolderPlus,
  History,
  Link2,
  LocateFixed,
  Moon,
  Monitor,
  Palette,
  PanelRight,
  Pencil,
  Pin,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Settings as Gear,
  Sun,
  Trash2,
  Zap,
} from 'lucide-react';
import { useCallback } from 'react';
import type { Dialogs } from '@/components/app/dialogs';
import type { MenuAnchor, MenuItem } from '@/components/app/point-menu';
import { call } from '@/core/messages';
import type { Entry, Group, Space } from '@/core/model';
import { NO_TAB } from '@/core/model';
import { canDiscard, hostOf } from '@/core/policy';
import { type Settings, saveSettings } from '@/core/settings';
import { t } from '@/i18n';
import { THEMES, changeTheme } from '@/theme';
import { type PanelActions, guard } from './actions';
import type { SpaceData } from './hooks/useSpaceData';
import { TAB_MODE } from './hooks/useWindowContext';
import type { GroupAction } from './list/model';

const SEP: MenuItem = { separator: true, label: '' };
const at = (ev: React.MouseEvent): MenuAnchor => ({ x: ev.clientX, y: ev.clientY, contextMenu: ev.type === 'contextmenu' });

interface Deps {
  settings: Settings | null;
  windowId: number | null;
  activeTabId: number;
  data: SpaceData;
  actions: PanelActions;
  dialogs: Dialogs;
  targetsOf(id: string): string[];
  /** 对条目的留下 / 关闭 / 移除（作用于整个选择时会清空选择） */
  onEntryAction(a: 'keep' | 'close' | 'remove', e: Entry): void;
  openMenu(at: MenuAnchor, items: MenuItem[]): void;
  /** 打开「移动…」选择器（App 挂载 MovePicker；有 groupId = 移到分组，只有 spaceId = 移到该 Space） */
  openMovePicker(ids: string[], anchor: MenuAnchor): void;
  /** 定位当前标签页：切到它所在的 Space、展开分组并滚动到条目 */
  locateCurrentTab(): void;
  showRemoved(): void;
}

/** 侧边栏各处的菜单内容（右键条目 / 分组 / Space，≡ 主菜单，多选条的「移到…」） */
export function usePanelMenus({
  settings,
  windowId,
  activeTabId,
  data,
  actions,
  dialogs,
  targetsOf,
  onEntryAction,
  openMenu,
  openMovePicker,
  locateCurrentTab,
  showRemoved,
}: Deps) {
  const { spaces, space, rawGroups } = data;
  const globalDiscard = settings && settings.autoDiscard.enabled && settings.autoDiscard.minutes > 0 ? settings.autoDiscard.minutes : null;

  /** 「休眠时间 ▸」：跟随上一级 / 常用时长 / 自定义 */
  const discardMenu = useCallback(
    (kind: 'entry' | 'group', ids: string[], current: number | null | undefined, inherited: number | null): MenuItem => {
      const fmt = (m: number | null) => (m === null ? t.discardNever : t.discardMinutes(m));
      const set = (m: number | null) => () => void guard(() => call('setDiscardMinutes', kind, ids, m));
      const presets = [5, 15, 30, 60, 120];
      const custom = current != null && !presets.includes(current);
      return {
        label: t.discardTime,
        icon: <AlarmClock />,
        submenu: [
          { label: t.discardFollow(fmt(inherited)), checked: current == null, onSelect: set(null) },
          SEP,
          ...presets.map((m) => ({ label: t.discardMinutes(m), checked: current === m, onSelect: set(m) })),
          {
            label: custom ? `${t.discardCustom}（${t.discardMinutes(current)}）` : t.discardCustom,
            checked: custom,
            onSelect: async () => {
              const r = await dialogs.form(t.discardTime, [{ key: 'm', label: t.discardCustomLabel, initial: String(current ?? inherited ?? 30), maxLength: 5 }]);
              const m = Number(r?.m);
              if (r && Number.isFinite(m) && m >= 1) await guard(() => call('setDiscardMinutes', kind, ids, Math.round(m)));
            },
          },
        ],
      };
    },
    [dialogs],
  );

  const entryMenu = useCallback(
    (ev: React.MouseEvent, e: Entry) => {
      const ids = targetsOf(e.id);
      // 选择器锚定在右键的位置；菜单项选中后菜单会关掉，再用捕获的坐标打开 MovePicker
      const anchor = at(ev);
      const group = rawGroups.find((g) => g.id === e.groupId);
      const temp = group?.kind === 'temp';
      const open = e.tabId !== NO_TAB;
      const host = hostOf(e.url);
      openMenu(anchor, [
        { label: t.open, onSelect: () => actions.openEntry(e) },
        ...(temp ? [{ label: t.keep, icon: <Pin />, onSelect: () => onEntryAction('keep', e) }] : []),
        SEP,
        { label: t.editEntry, icon: <Pencil />, onSelect: () => actions.editEntry(e) },
        { label: t.newTabBelow, icon: <Plus />, onSelect: () => actions.newTabBelow(e) },
        { label: t.refresh, icon: <RefreshCw />, disabled: !open, onSelect: () => actions.reloadEntry(e) },
        SEP,
        { label: t.move, icon: <ArrowRightLeft />, onSelect: () => openMovePicker(ids, anchor) },
        SEP,
        { label: t.keepAlive, icon: <Zap />, checked: e.keepAlive, onSelect: () => void guard(() => call('setKeepAlive', 'entry', ids, !e.keepAlive)) },
        discardMenu('entry', ids, e.discardMinutes, group?.discardMinutes ?? globalDiscard),
        ...(host && settings
          ? [
              {
                label: `${t.keepAliveDomain}（${host}）`,
                checked: settings.keepAliveRules.includes(host),
                onSelect: () =>
                  void saveSettings({
                    keepAliveRules: settings.keepAliveRules.includes(host) ? settings.keepAliveRules.filter((r) => r !== host) : [...settings.keepAliveRules, host],
                  }),
              },
            ]
          : []),
        ...(open && !e.discarded && e.tabId !== activeTabId && canDiscard(e.url)
          ? [{ label: t.discardNow, icon: <Moon />, onSelect: () => void guard(() => call('discardEntries', ids)) }]
          : []),
        { label: t.resetToInitial, icon: <RotateCcw />, disabled: !e.initialUrl || e.initialUrl === e.url, onSelect: () => void guard(() => call('resetToInitial', e.id)) },
        { label: t.copyLink, icon: <Copy />, onSelect: () => void navigator.clipboard.writeText(e.url) },
        SEP,
        ...(open ? [{ label: t.close, icon: <Power />, onSelect: () => onEntryAction('close', e) }] : []),
        { label: t.remove, icon: <Trash2 />, danger: true, onSelect: () => onEntryAction('remove', e) },
      ]);
    },
    [targetsOf, onEntryAction, rawGroups, settings, actions, activeTabId, discardMenu, globalDiscard, openMenu, openMovePicker],
  );

  const groupMenu = useCallback(
    (ev: React.MouseEvent, g: Group) => {
      const run = (a: GroupAction) => () => void actions.groupAction(a, g);
      const temp = g.kind === 'temp';
      openMenu(at(ev), [
        { label: t.newTabInGroup, icon: <Plus />, onSelect: run('newtab') },
        { label: t.openGroup, onSelect: run('open') },
        { label: t.closeGroup, icon: <Power />, onSelect: run('close') },
        ...(temp
          ? [
              { label: t.tempToDefault, icon: <FolderInput />, onSelect: run('tempToDefault') },
              { label: t.tempToNewGroup, icon: <FolderPlus />, onSelect: run('tempToNewGroup') },
            ]
          : []),
        { label: t.keepAlive, icon: <Zap />, checked: g.keepAlive, onSelect: run('keepAlive') },
        discardMenu('group', [g.id], g.discardMinutes, globalDiscard),
        { label: g.kind === 'normal' ? t.editGroup : t.editGroupFixed, icon: <Pencil />, onSelect: () => actions.editGroup(g) },
        SEP,
        ...(temp ? [{ label: t.clearTemp, icon: <Trash2 />, danger: true, onSelect: run('clearTemp') }] : []),
        ...(g.kind === 'normal' ? [{ label: t.deleteGroup, icon: <Trash2 />, danger: true, onSelect: run('delete') }] : []),
      ]);
    },
    [actions, discardMenu, globalDiscard, openMenu],
  );

  const spaceMenu = useCallback(
    (ev: React.MouseEvent, s: Space) => {
      const maxPinned = settings?.spaceBarFixedMax ?? 5;
      const pinned = spaces.filter((x) => x.pinned).length;
      const full = pinned >= maxPinned;
      openMenu({ ...at(ev), y: ev.clientY + 4 }, [
        { label: t.editSpace, icon: <Pencil />, onSelect: () => actions.editSpace(s) },
        {
          label: s.pinned ? t.unpinFromBar : full ? t.pinLimit(maxPinned) : t.pinToBar,
          icon: <Pin />,
          checked: !!s.pinned,
          disabled: !s.pinned && full,
          onSelect: () => void actions.setSpacePinned(s, !s.pinned),
        },
        { label: t.keepAlive, icon: <Zap />, checked: s.keepAlive, onSelect: () => void guard(() => call('setKeepAlive', 'space', [s.id], !s.keepAlive)) },
        SEP,
        { label: t.convertSpaceToGroup, icon: <FolderInput />, onSelect: () => actions.convertSpace(s) },
        SEP,
        { label: t.deleteSpace, icon: <Trash2 />, danger: true, disabled: spaces.length <= 1, onSelect: () => void actions.deleteSpace(s) },
      ]);
    },
    [actions, settings, spaces, openMenu],
  );

  /** 「外观 ▸」：配色主题 + 明暗；切换时从菜单位置扩散揭示 */
  const appearanceMenu = useCallback(
    (origin: MenuAnchor): MenuItem => ({
      label: t.appearance,
      icon: <Palette />,
      submenu: settings
        ? [
            ...THEMES.map((th) => ({
              label: (
                <span className="flex items-center gap-2">
                  <ThemeDot swatch={th.swatch} />
                  {t.themes[th.id].name}
                </span>
              ),
              checked: settings.theme === th.id,
              onSelect: () => changeTheme({ theme: th.id }, origin),
            })),
            SEP,
            ...(['system', 'light', 'dark'] as const).map((m) => ({
              label: (
                <span className="flex items-center gap-2">
                  {m === 'system' ? <Monitor className="size-3.5" /> : m === 'light' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
                  {t.colorMode[m]}
                </span>
              ),
              checked: settings.colorMode === m,
              onSelect: () => changeTheme({ colorMode: m }, origin),
            })),
          ]
        : [],
    }),
    [settings],
  );

  const mainMenu = useCallback(
    (ev: React.MouseEvent) => {
      const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      const anchor = { x: r.right - 200, y: r.bottom + 2 };
      openMenu(anchor, [
        { label: t.newGroup, icon: <FolderPlus />, onSelect: () => actions.editGroup() },
        { label: t.newSpace, icon: <Plus />, onSelect: () => actions.editSpace() },
        { label: t.editSpace, icon: <Pencil />, onSelect: () => space && actions.editSpace(space) },
        { label: t.locateCurrentTab, icon: <LocateFixed />, onSelect: locateCurrentTab },
        SEP,
        { label: t.recentlyRemoved, icon: <History />, onSelect: showRemoved },
        { label: t.mergeDuplicates, icon: <Link2 />, onSelect: () => void actions.mergeDuplicates() },
        SEP,
        appearanceMenu({ x: r.left + r.width / 2, y: r.top + r.height / 2 }),
        TAB_MODE
          ? { label: t.openInPanel, icon: <PanelRight />, onSelect: () => void chrome.sidePanel.open({ windowId: windowId! }).catch(() => {}) }
          : { label: t.openInTab, icon: <Pin />, onSelect: () => void chrome.runtime.sendMessage({ kind: 'open-ui-tab', windowId }) },
        { label: t.logs, icon: <Bug />, onSelect: () => void chrome.tabs.create({ url: chrome.runtime.getURL('/logs.html') }) },
        { label: t.settings, icon: <Gear />, onSelect: () => void chrome.runtime.openOptionsPage() },
        { label: t.help, icon: <BookOpen />, onSelect: () => void chrome.tabs.create({ url: chrome.runtime.getURL('/help.html') }) },
      ]);
    },
    [actions, space, showRemoved, appearanceMenu, windowId, openMenu, locateCurrentTab],
  );

  /** 多选条上的「移到…」：和条目右键「移动…」共用同一个选择器 */
  const moveMenu = useCallback((ev: React.MouseEvent, ids: string[]) => openMovePicker(ids, at(ev)), [openMovePicker]);

  return { entryMenu, groupMenu, spaceMenu, mainMenu, moveMenu };
}

/** 主题预览点：左上浅色、右下深色，中间是强调色 */
function ThemeDot({ swatch: [lb, la, db, da] }: { swatch: [string, string, string, string] }) {
  return (
    <span className="relative inline-flex size-3.5 shrink-0 overflow-hidden rounded-full ring-1 ring-foreground/15" style={{ background: `linear-gradient(135deg, ${lb} 50%, ${db} 50%)` }}>
      <span className="absolute inset-[3px] rounded-full" style={{ background: `linear-gradient(135deg, ${la} 50%, ${da} 50%)` }} />
    </span>
  );
}
