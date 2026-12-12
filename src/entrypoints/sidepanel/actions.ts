import { useCallback } from 'react';
import { toast } from 'sonner';
import type { Dialogs } from '@/components/app/dialogs';
import { pickColor, pickIcon } from '@/core/autoStyle';
import { call } from '@/core/messages';
import type { Entry, Group, Space } from '@/core/model';
import type { Settings } from '@/core/settings';
import { t } from '@/i18n/zh';
import { iconOf } from '@/components/app/space-icon';
import { pulseSpace } from '@/components/motion/pulse';
import { ensureFirstAsk } from './firstAsk';
import { TAB_MODE } from './hooks/useWindowContext';
import type { SpaceData } from './hooks/useSpaceData';
import type { IconEditorProps } from './IconEditor';
import type { EntryAction, GroupAction } from './list/model';

/** 移除后给一个能撤销的提示 */
export function undoToast(removed: string[], text = t.removedN(removed.length)) {
  if (!removed.length) return;
  toast(text, { action: { label: t.undo, onClick: () => void call('restoreRemoved', removed) } });
}

/** 执行一个后台命令，出错时用 toast 显示错误 */
export async function guard(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    toast.error(String((e as Error).message ?? e));
  }
}

interface Deps {
  settings: Settings | null;
  windowId: number | null;
  data: SpaceData;
  dialogs: Dialogs;
  openEditor(p: Omit<IconEditorProps, 'onClose'> | null): void;
  /** 切换 Space 前清空搜索 */
  resetSearch(): void;
}

/**
 * 侧边栏的所有操作：都是给后台发命令（见 src/core/messages.ts），界面只负责收集参数和反馈结果。
 */
export function usePanelActions({ settings, windowId, data, dialogs, openEditor, resetSearch }: Deps) {
  const { spaces, spaceId, rawGroups } = data;

  const removeWithUndo = useCallback(async (ids: string[]) => undoToast(await call('removeEntries', ids)), []);

  const switchSpace = useCallback(
    async (id: string) => {
      if (!settings || windowId === null || id === spaceId) return;
      const mode = await ensureFirstAsk('spaceSwitchMode', settings, dialogs);
      if (!mode) return;
      resetSearch();
      // 标签页模式下不要把用户带离界面标签（只有点击条目才切过去）
      await guard(() => call('switchSpace', windowId, id, { activate: !TAB_MODE }));
    },
    [settings, windowId, spaceId, dialogs, resetSearch],
  );

  const openEntry = useCallback(
    (e: Entry) => {
      if (windowId !== null) void guard(() => call('openEntry', e.id, windowId));
    },
    [windowId],
  );

  const entryAction = useCallback(
    (action: EntryAction, ids: string[]) => {
      if (action === 'keep') void guard(() => call('keepEntries', ids));
      if (action === 'close') void guard(() => call('closeEntries', ids));
      if (action === 'remove') void guard(() => removeWithUndo(ids));
    },
    [removeWithUndo],
  );

  const moveEntries = useCallback((ids: string[], groupId: string, before: string | null) => void guard(() => call('moveEntries', ids, groupId, before)), []);
  const moveToSpace = useCallback((ids: string[], sid: string) => {
    pulseSpace(sid);
    void guard(() => call('moveEntriesToSpace', ids, sid));
  }, []);

  /** 新建 / 编辑 Space（名称、图标、颜色） */
  const editSpace = useCallback(
    (s?: Space) =>
      openEditor({
        title: s ? t.editSpace : t.newSpace,
        // 新建时预填自动挑的图标和颜色（和已有 Space 不重复），输入名字后图标会跟着名字变，直到用户自己选
        initial: s
          ? { name: s.name, icon: iconOf(s), color: s.color }
          : { name: '', icon: pickIcon('emoji', '', spaces.map(iconOf)), color: pickColor(spaces.map((x) => x.color)) },
        autoIcon: s ? undefined : (name) => pickIcon('emoji', name, spaces.map(iconOf)),
        onSave: async (d) => {
          openEditor(null);
          const icon = d.icon ?? { kind: 'emoji' as const, value: '📁' };
          const emoji = icon.kind === 'emoji' ? icon.value : '📁';
          if (s) await guard(() => call('updateSpace', s.id, { name: d.name, icon, emoji, color: d.color }));
          else {
            const id = await call('createSpace', d.name, emoji, d.color, icon);
            await switchSpace(id);
          }
        },
      }),
    [spaces, switchSpace, openEditor],
  );

  /** 新建 / 编辑分组（名称、图标、颜色）；临时区和默认分组的名字固定 */
  const editGroup = useCallback(
    (g?: Group) =>
      openEditor({
        title: g ? (g.kind === 'normal' ? t.editGroup : t.editGroupFixed) : t.newGroup,
        // 新建时预填自动挑的图标和颜色（和本 Space 的其他分组不重复）
        initial: g
          ? { name: g.kind === 'temp' ? t.temp : g.kind === 'default' ? t.default : g.name, icon: g.icon ?? null, color: g.color }
          : { name: '', icon: pickIcon('lucide', '', rawGroups.map((x) => x.icon)), color: pickColor(rawGroups.map((x) => x.color)) },
        autoIcon: g ? undefined : (name) => pickIcon('lucide', name, rawGroups.map((x) => x.icon)),
        nameEditable: !g || g.kind === 'normal',
        allowNoIcon: true,
        onSave: async (d) => {
          openEditor(null);
          if (g) await guard(() => call('updateGroup', g.id, { name: d.name, icon: d.icon, color: d.color }));
          else await guard(() => call('createGroup', spaceId, d.name, d.color, d.icon));
        },
      }),
    [spaceId, rawGroups, openEditor],
  );

  /** 分组 / 临时区上的所有操作（标题上的图标按钮和右键菜单共用） */
  const groupAction = useCallback(
    async (a: GroupAction, g: Group) => {
      if (windowId === null) return;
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
    [windowId, dialogs, rawGroups, editGroup],
  );

  const deleteSpace = useCallback(
    async (s: Space) => {
      if (await dialogs.confirm(t.deleteSpaceConfirm(s.name), true)) await guard(() => call('deleteSpace', s.id));
    },
    [dialogs],
  );

  /** 固定 / 取消固定到 Space 栏（fixed 布局显示固定的那几个） */
  const setSpacePinned = useCallback(
    async (s: Space, pinned: boolean) => {
      if (pinned && settings && spaces.filter((x) => x.pinned).length >= settings.spaceBarFixedMax) {
        toast.error(t.pinLimit(settings.spaceBarFixedMax));
        return;
      }
      await guard(() => call('updateSpace', s.id, { pinned }));
    },
    [settings, spaces],
  );

  const mergeDuplicates = useCallback(
    () =>
      guard(async () => {
        const removed = await call('mergeDuplicates', spaceId);
        if (removed.length) undoToast(removed, t.mergedN(removed.length));
        else toast(t.noDuplicates);
      }),
    [spaceId],
  );

  return { removeWithUndo, switchSpace, openEntry, entryAction, moveEntries, moveToSpace, editSpace, editGroup, groupAction, deleteSpace, setSpacePinned, mergeDuplicates };
}

export type PanelActions = ReturnType<typeof usePanelActions>;
