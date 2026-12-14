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
import type { ConvertSaveInput } from './editors/ConvertSpaceDialog';
import type { EntrySaveInput } from './editors/EntryEditorDialog';
import type { GroupEditorState, GroupSaveInput } from './editors/GroupEditorDialog';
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
  /** 打开 / 关闭条目编辑对话框（null = 关闭） */
  openEntryEditor(e: Entry | null): void;
  /** 打开 / 关闭分组编辑对话框（null = 关闭） */
  openGroupEditor(state: GroupEditorState | null): void;
  /** 打开 / 关闭 Space 转分组对话框（null = 关闭；targetSpaceId = 从拖拽预选目标 Space） */
  openConvertSpace(s: Space | null, targetSpaceId?: string): void;
  /** 切换 Space 前清空搜索 */
  resetSearch(): void;
}

/**
 * 侧边栏的所有操作：都是给后台发命令（见 src/core/messages.ts），界面只负责收集参数和反馈结果。
 */
export function usePanelActions({ settings, windowId, data, dialogs, openEditor, openEntryEditor, openGroupEditor, openConvertSpace, resetSearch }: Deps) {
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

  /** 编辑条目：打开宽对话框（标题 / 网址 / 当前 → 移动到） */
  const editEntry = useCallback((e: Entry) => openEntryEditor(e), [openEntryEditor]);

  /** 新建 / 编辑分组：打开宽对话框（名称、图标、颜色，普通分组可移动 Space）；临时区和默认分组的名字固定 */
  const editGroup = useCallback((g?: Group) => openGroupEditor({ group: g ?? null }), [openGroupEditor]);

  /** Space 转分组：打开对话框（目标 Space、新分组名、原分组的处理方式）；可预选目标 Space */
  const convertSpace = useCallback((s: Space, targetSpaceId?: string) => openConvertSpace(s, targetSpaceId), [openConvertSpace]);

  /** 在条目下方新开一个标签页（新条目直接进该条目所在分组） */
  const newTabBelow = useCallback(
    (e: Entry) => {
      if (windowId === null) return;
      void guard(() => call('newTabAfterEntry', e.id, windowId));
    },
    [windowId],
  );

  /** 刷新条目绑定的标签页（条目未打开时引擎忽略） */
  const reloadEntry = useCallback((e: Entry) => void guard(() => call('reloadEntry', e.id)), []);

  /** 条目编辑对话框保存：只改标题/网址（移动由右键「移动…」或拖拽完成） */
  const saveEntry = useCallback(async (d: EntrySaveInput): Promise<boolean> => {
    const e = d.entry;
    const title = d.title.trim();
    const url = d.url.trim();
    if (title === e.title && url === e.url) return true;
    try {
      await call('updateEntry', e.id, { title, url });
      return true;
    } catch (x) {
      toast.error(String((x as Error).message ?? x));
      return false;
    }
  }, []);

  /** 分组编辑对话框保存：改名称/图标/颜色；普通分组换 Space 时再 moveGroup，并提示「前往」 */
  const saveGroup = useCallback(
    async (d: GroupSaveInput): Promise<boolean> => {
      const g = d.group;
      const name = d.name.trim();
      const moved = !!g && g.kind === 'normal' && d.targetSpaceId !== g.spaceId;
      try {
        if (g) {
          // 固定分组的 name 会被引擎忽略
          await call('updateGroup', g.id, { name, icon: d.icon, color: d.color });
          if (moved) await call('moveGroup', g.id, d.targetSpaceId);
        } else {
          await call('createGroup', spaceId, name, d.color, d.icon);
        }
      } catch (x) {
        toast.error(String((x as Error).message ?? x));
        return false;
      }
      if (moved && d.targetSpaceId !== spaceId) {
        const target = spaces.find((s) => s.id === d.targetSpaceId);
        toast.success(t.groupMovedTo(target?.name ?? ''), {
          action: { label: t.goThere, onClick: () => void switchSpace(d.targetSpaceId) },
        });
      }
      return true;
    },
    [spaceId, spaces, switchSpace],
  );

  /** Space 转分组对话框保存：主分组/拆分分组各自的名字、图标、颜色和 Space 一起提交 */
  const saveConvert = useCallback(
    async (d: ConvertSaveInput): Promise<boolean> => {
      try {
        const res = await call('convertSpaceToGroup', d.spaceId, {
          target: d.targetSpaceId ? { spaceId: d.targetSpaceId } : { newSpaceName: d.newSpaceName },
          groupName: d.groupName,
          groupIcon: d.groupIcon,
          groupColor: d.groupColor,
          innerGroups: d.innerGroups,
          split:
            d.innerGroups === 'split'
              ? d.split?.map(({ sourceGroupId, targetSpaceId, name, icon, color }) => ({
                  sourceGroupId,
                  name,
                  icon,
                  color,
                  ...(targetSpaceId ? { target: { spaceId: targetSpaceId } } : {}),
                }))
              : undefined,
        });
        // 转换的是当前 Space 时，引擎会把本窗口视图切到目标 Space；目标已经是当前视图时也不用「前往」
        const needGo = d.spaceId !== spaceId && res.targetSpaceId !== spaceId;
        toast.success(
          t.convertDone(d.spaceName, res.targetSpaceName),
          needGo ? { action: { label: t.goThere, onClick: () => void switchSpace(res.targetSpaceId) } } : undefined,
        );
        return true;
      } catch (x) {
        toast.error(String((x as Error).message ?? x));
        return false;
      }
    },
    [spaceId, switchSpace],
  );

  /** 移动选择器：移到某分组（有 groupId）或某 Space（旧「移到 Space」语义）；跨 Space 时提示并给「前往」 */
  const moveFromPicker = useCallback(
    (ids: string[], target: { spaceId: string; groupId?: string }) => {
      const targetSpace = spaces.find((s) => s.id === target.spaceId);
      void guard(async () => {
        if (target.groupId) await call('moveEntries', ids, target.groupId, null);
        else {
          pulseSpace(target.spaceId);
          await call('moveEntriesToSpace', ids, target.spaceId);
        }
        if (target.spaceId !== spaceId) {
          pulseSpace(target.spaceId);
          toast.success(t.movedTo(targetSpace?.name ?? ''), {
            action: { label: t.goThere, onClick: () => void switchSpace(target.spaceId) },
          });
        }
      });
    },
    [spaceId, spaces, switchSpace],
  );

  /** 拖分组到 Space 图标：把整个分组移到目标 Space（独立分组）；跨 Space 时提示并给「前往」 */
  const moveGroupToSpace = useCallback(
    (groupId: string, targetSpaceId: string) => {
      const target = spaces.find((s) => s.id === targetSpaceId);
      void guard(async () => {
        await call('moveGroup', groupId, targetSpaceId);
        if (targetSpaceId !== spaceId) {
          pulseSpace(targetSpaceId);
          toast.success(t.groupMovedTo(target?.name ?? ''), {
            action: { label: t.goThere, onClick: () => void switchSpace(targetSpaceId) },
          });
        }
      });
    },
    [spaceId, spaces, switchSpace],
  );

  /** 拖分组到另一分组：合并进去 */
  const mergeGroup = useCallback((sourceGroupId: string, targetGroupId: string) => {
    void guard(() => call('mergeGroup', sourceGroupId, targetGroupId));
  }, []);

  /** 拖动悬停 Space 图标时切换视图：首次询问还没设置时跳过，避免拖拽中途弹窗 */
  const hoverSwitchSpace = useCallback(
    (id: string) => {
      if (!settings || windowId === null || id === spaceId || settings.spaceSwitchMode === undefined) return;
      void guard(() => call('switchSpace', windowId, id, { activate: !TAB_MODE }));
    },
    [settings, windowId, spaceId],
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

  return {
    removeWithUndo,
    switchSpace,
    openEntry,
    entryAction,
    moveEntries,
    moveToSpace,
    editSpace,
    editEntry,
    editGroup,
    convertSpace,
    newTabBelow,
    reloadEntry,
    saveEntry,
    saveGroup,
    saveConvert,
    moveFromPicker,
    moveGroupToSpace,
    mergeGroup,
    hoverSwitchSpace,
    groupAction,
    deleteSpace,
    setSpacePinned,
    mergeDuplicates,
  };
}

export type PanelActions = ReturnType<typeof usePanelActions>;
