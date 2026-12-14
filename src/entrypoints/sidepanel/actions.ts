import { useCallback } from 'react';
import { toast } from 'sonner';
import type { Dialogs } from '@/components/app/dialogs';
import { pickColor, pickIcon } from '@/core/autoStyle';
import { db, getMeta } from '@/core/db';
import { call } from '@/core/messages';
import type { Entry, Group, Space } from '@/core/model';
import type { Settings } from '@/core/settings';
import type { UndoPatch } from '@/core/undo';
import { t } from '@/i18n/runtime';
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

/** 和 guard 一样，但返回是否成功（用于需要等操作成功后再清选择 / 弹撤销的流程） */
async function runGuarded(fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (e) {
    toast.error(String((e as Error).message ?? e));
    return false;
  }
}

const snapshotEntries = async (ids: string[]) => (await db.entries.bulkGet(ids)).filter((e): e is Entry => !!e);
const groupNameOf = (g: Pick<Group, 'kind' | 'name'>) => (g.kind === 'temp' ? t.temp : g.kind === 'default' ? t.default : g.name);
const currentViewSpace = async (windowId: number | null) => (windowId === null ? undefined : (await db.windows.get(windowId))?.spaceId);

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

  /**
   * 可撤销提示：action「撤销」写回操作前快照；跨 Space 操作还可带一个「前往」。
   * 如果拖拽悬停时切到了目标 Space，撤销时当前仍停在目标 Space，就切回源 Space，避免条目看起来“消失”。
   */
  const undoableToast = useCallback(
    (text: string, patch: UndoPatch, opts: { fromSpaceId?: string; toSpaceId?: string; go?: boolean } = {}) => {
      const { fromSpaceId, toSpaceId } = opts;
      const undo = () =>
        void guard(async () => {
          await call('applyUndo', patch);
          if (windowId === null || !fromSpaceId || !toSpaceId || fromSpaceId === toSpaceId) return;
          const v = await db.windows.get(windowId);
          if (v?.spaceId === toSpaceId) await call('switchSpace', windowId, fromSpaceId, { activate: !TAB_MODE });
        });
      const go = opts.go && toSpaceId ? { label: t.goThere, onClick: () => void switchSpace(toSpaceId) } : undefined;
      toast(text, { action: { label: t.undo, onClick: undo }, ...(go ? { cancel: go } : {}) });
    },
    [windowId, switchSpace],
  );

  /** 拖拽悬停切换过 Space 后取消操作：切回源 Space */
  const revertView = useCallback(
    async (sourceSpaceId: string) => {
      if (windowId === null) return;
      const v = await db.windows.get(windowId);
      if (v && v.spaceId !== sourceSpaceId) {
        await guard(() => call('switchSpace', windowId, sourceSpaceId, { activate: !TAB_MODE }));
      }
    },
    [windowId],
  );

  /**
   * 条目拖到分组：同 Space 直接移动（不提示）；跨 Space 先确认，取消时切回源 Space。
   * 成功后给可撤销提示；跨 Space 且当前视图不在目标 Space 时带「前往」。
   */
  const moveEntries = useCallback(
    async (ids: string[], groupId: string, before: string | null): Promise<boolean> => {
      if (!ids.length) return false;
      const target = await db.groups.get(groupId);
      if (!target) return false;
      const items = await snapshotEntries(ids);
      if (!items.length) return false;
      const targetSpace = spaces.find((s) => s.id === target.spaceId);
      const sourceSpaceId = items[0].spaceId;
      const cross = items.some((e) => e.spaceId !== target.spaceId);
      const sameGroup = items.every((e) => e.groupId === target.id);
      if (cross) {
        const sourceSpace = spaces.find((s) => s.id === sourceSpaceId);
        const ok = await dialogs.confirm(
          t.confirmMoveEntriesTitle(items.length, targetSpace?.name ?? ''),
          false,
          t.confirmMoveEntriesNote(sourceSpace?.name ?? '', targetSpace?.name ?? '', groupNameOf(target)),
        );
        if (!ok) {
          await revertView(sourceSpaceId);
          return false;
        }
      }
      if (!(await runGuarded(() => call('moveEntries', ids, groupId, before)))) return false;
      const view = await currentViewSpace(windowId);
      const text = cross ? t.movedTo(targetSpace?.name ?? '') : sameGroup ? t.entryOrderChanged : t.movedToGroup(groupNameOf(target));
      undoableToast(text, { entries: items }, {
        fromSpaceId: sourceSpaceId,
        toSpaceId: target.spaceId,
        go: cross && view !== target.spaceId,
      });
      return true;
    },
    [dialogs, spaces, windowId, revertView, undoableToast],
  );

  /** 条目拖到 Space 图标：同 Space 不处理；跨 Space 先确认；成功后给撤销 / 前往 */
  const moveToSpace = useCallback(
    async (ids: string[], sid: string): Promise<boolean> => {
      if (!ids.length) return false;
      const targetSpace = spaces.find((s) => s.id === sid);
      const items = await snapshotEntries(ids);
      if (!items.length || !targetSpace) return false;
      const sourceSpaceId = items[0].spaceId;
      if (items.every((e) => e.spaceId === sid)) return false;
      const ok = await dialogs.confirm(
        t.confirmMoveEntriesToSpaceTitle(items.length, targetSpace.name),
        false,
        t.confirmMoveEntriesToSpaceNote(targetSpace.name),
      );
      if (!ok) {
        await revertView(sourceSpaceId);
        return false;
      }
      if (!(await runGuarded(() => call('moveEntriesToSpace', ids, sid)))) return false;
      pulseSpace(sid);
      const view = await currentViewSpace(windowId);
      undoableToast(t.movedTo(targetSpace.name), { entries: items }, { fromSpaceId: sourceSpaceId, toSpaceId: sid, go: view !== sid });
      return true;
    },
    [dialogs, spaces, windowId, revertView, undoableToast],
  );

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
      const oldGroup = g ? await db.groups.get(g.id) ?? null : null;
      const oldEntries = g ? await db.entries.where('groupId').equals(g.id).toArray() : [];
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
      if (moved && g && oldGroup) {
        const target = spaces.find((s) => s.id === d.targetSpaceId);
        undoableToast(t.groupMovedTo(target?.name ?? ''), { groups: [oldGroup], entries: oldEntries }, {
          fromSpaceId: g.spaceId,
          toSpaceId: d.targetSpaceId,
          go: d.targetSpaceId !== spaceId,
        });
      }
      return true;
    },
    [spaceId, spaces, undoableToast],
  );

  /** Space 转分组对话框保存：成功后给撤销（和跨 Space 时的「前往」）；撤销会删掉这次新建的分组 / Space 并恢复源 Space */
  const saveConvert = useCallback(
    async (d: ConvertSaveInput): Promise<boolean> => {
      try {
        const sourceSpace = await db.spaces.get(d.spaceId);
        const sourceGroups = await db.groups.where('spaceId').equals(d.spaceId).toArray();
        const sourceEntries = await db.entries.where('spaceId').equals(d.spaceId).toArray();
        const sourceViews = await db.windows.where('spaceId').equals(d.spaceId).toArray();
        const beforeSpaceIds = new Set((await db.spaces.toArray()).map((s) => s.id));
        const beforeGroupIds = new Set((await db.groups.toArray()).map((g) => g.id));
        const prevLastSpace = await getMeta<string | null>('lastSpaceId', null, db);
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
        // 撤销快照：恢复源 Space / 源分组 / 源条目 / 视图，并删掉这次新建的分组和 Space
        const createdGroups = (await db.groups.toArray()).filter((g) => !beforeGroupIds.has(g.id)).map((g) => g.id);
        const createdSpaces = (await db.spaces.toArray()).filter((s) => !beforeSpaceIds.has(s.id)).map((s) => s.id);
        const patch: UndoPatch = {
          ...(sourceSpace ? { spaces: [sourceSpace] } : {}),
          ...(sourceGroups.length ? { groups: sourceGroups } : {}),
          ...(sourceEntries.length ? { entries: sourceEntries } : {}),
          ...(sourceViews.length ? { windows: sourceViews } : {}),
          ...(createdGroups.length ? { deleteGroups: createdGroups } : {}),
          ...(createdSpaces.length ? { deleteSpaces: createdSpaces } : {}),
          ...(prevLastSpace == null ? { deleteMeta: ['lastSpaceId'] } : { meta: { lastSpaceId: prevLastSpace } }),
        };
        // 转换的是当前 Space 时，引擎会把本窗口视图切到目标 Space；目标已经是当前视图时也不用「前往」
        const needGo = d.spaceId !== spaceId && res.targetSpaceId !== spaceId;
        undoableToast(t.convertDone(d.spaceName, res.targetSpaceName), patch, needGo ? { toSpaceId: res.targetSpaceId, go: true } : {});
        return true;
      } catch (x) {
        toast.error(String((x as Error).message ?? x));
        return false;
      }
    },
    [spaceId, undoableToast],
  );

  /** 移动选择器：移到某分组或某 Space；跨 Space 先确认，成功后给撤销 / 前往 */
  const moveFromPicker = useCallback(
    async (ids: string[], target: { spaceId: string; groupId?: string }): Promise<boolean> => {
      if (!ids.length) return false;
      const targetSpace = spaces.find((s) => s.id === target.spaceId);
      const items = await snapshotEntries(ids);
      if (!items.length || !targetSpace) return false;
      const sourceSpaceId = items[0].spaceId;
      const sourceSpace = spaces.find((s) => s.id === sourceSpaceId);
      let targetGroup: Group | null = null;
      if (target.groupId) {
        targetGroup = (await db.groups.get(target.groupId)) ?? null;
        if (!targetGroup) return false;
      }
      const targetSpaceId = targetGroup?.spaceId ?? target.spaceId;
      const cross = items.some((e) => e.spaceId !== targetSpaceId);
      const sameGroup = !!targetGroup && items.every((e) => e.groupId === targetGroup!.id);
      if (cross) {
        const ok = targetGroup
          ? await dialogs.confirm(
              t.confirmMoveEntriesTitle(items.length, targetSpace.name),
              false,
              t.confirmMoveEntriesNote(sourceSpace?.name ?? '', targetSpace.name, groupNameOf(targetGroup)),
            )
          : await dialogs.confirm(
              t.confirmMoveEntriesToSpaceTitle(items.length, targetSpace.name),
              false,
              t.confirmMoveEntriesToSpaceNote(targetSpace.name),
            );
        if (!ok) return false;
      }
      const moved = await runGuarded(async () => {
        if (targetGroup) await call('moveEntries', ids, targetGroup.id, null);
        else await call('moveEntriesToSpace', ids, target.spaceId);
      });
      if (!moved) return false;
      if (cross) pulseSpace(targetSpaceId);
      const view = await currentViewSpace(windowId);
      const text = cross
        ? t.movedTo(targetSpace.name)
        : sameGroup
          ? t.entryOrderChanged
          : targetGroup
            ? t.movedToGroup(groupNameOf(targetGroup))
            : t.movedTo(targetSpace.name);
      undoableToast(text, { entries: items }, { fromSpaceId: sourceSpaceId, toSpaceId: targetSpaceId, go: cross && view !== targetSpaceId });
      return true;
    },
    [dialogs, spaces, windowId, undoableToast],
  );

  /** 拖分组到 Space 图标：跨 Space 先确认，成功后给撤销 / 前往 */
  const moveGroupToSpace = useCallback(
    async (groupId: string, targetSpaceId: string): Promise<boolean> => {
      const group = await db.groups.get(groupId);
      const target = spaces.find((s) => s.id === targetSpaceId);
      if (!group || !target || group.spaceId === targetSpaceId) return false;
      const entries = await db.entries.where('groupId').equals(groupId).toArray();
      const sourceSpace = spaces.find((s) => s.id === group.spaceId);
      const ok = await dialogs.confirm(
        t.confirmMoveGroupTitle(groupNameOf(group), target.name),
        false,
        t.confirmMoveGroupNote(entries.length, groupNameOf(group), target.name),
      );
      if (!ok) {
        await revertView(group.spaceId);
        return false;
      }
      if (!(await runGuarded(() => call('moveGroup', groupId, targetSpaceId)))) return false;
      pulseSpace(targetSpaceId);
      const view = await currentViewSpace(windowId);
      undoableToast(t.groupMovedTo(target.name), { groups: [group], entries }, {
        fromSpaceId: group.spaceId,
        toSpaceId: targetSpaceId,
        go: view !== targetSpaceId,
      });
      return true;
    },
    [dialogs, spaces, windowId, revertView, undoableToast],
  );

  /** 拖分组到另一分组：合并前先确认（会删除源分组）；成功后提供撤销 */
  const mergeGroup = useCallback(
    async (sourceGroupId: string, targetGroupId: string): Promise<boolean> => {
      const source = await db.groups.get(sourceGroupId);
      const target = await db.groups.get(targetGroupId);
      if (!source || !target || source.id === target.id || source.kind !== 'normal') return false;
      const entries = await db.entries.where('groupId').equals(sourceGroupId).toArray();
      const targetSpace = spaces.find((s) => s.id === target.spaceId);
      const targetLabel = groupNameOf(target) + (source.spaceId === target.spaceId ? '' : `（${targetSpace?.name ?? ''}）`);
      const ok = await dialogs.confirm(
        t.confirmMergeGroupTitle(source.name, targetLabel),
        true,
        t.confirmMergeGroupNote(entries.length, source.name, targetLabel),
      );
      if (!ok) {
        await revertView(source.spaceId);
        return false;
      }
      if (!(await runGuarded(() => call('mergeGroup', sourceGroupId, targetGroupId)))) return false;
      const view = await currentViewSpace(windowId);
      undoableToast(t.mergedGroupTo(source.name, targetLabel), { groups: [source], entries }, {
        fromSpaceId: source.spaceId,
        toSpaceId: target.spaceId,
        go: source.spaceId !== target.spaceId && view !== target.spaceId,
      });
      return true;
    },
    [dialogs, spaces, windowId, revertView, undoableToast],
  );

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
          if (!def) return;
          const items = await db.entries.where('groupId').equals(g.id).toArray();
          if (!(await runGuarded(() => call('moveAllEntries', g.id, { groupId: def.id })))) return;
          if (items.length) undoableToast(t.movedToGroup(t.default), { entries: items });
          return;
        }
        case 'tempToNewGroup': {
          const r = await dialogs.form(t.tempToNewGroup, [{ key: 'name', label: t.newGroupName, maxLength: 60 }]);
          const name = r?.name.trim();
          if (!name) return;
          const items = await db.entries.where('groupId').equals(g.id).toArray();
          const beforeGroupIds = new Set((await db.groups.toArray()).map((x) => x.id));
          if (!(await runGuarded(() => call('moveAllEntries', g.id, { newGroupName: name })))) return;
          const created = (await db.groups.where('spaceId').equals(g.spaceId).toArray()).filter((x) => !beforeGroupIds.has(x.id)).map((x) => x.id);
          if (items.length) {
            undoableToast(t.movedToGroup(name), {
              entries: items,
              ...(created.length ? { deleteGroups: created } : {}),
            });
          }
          return;
        }
      }
    },
    [windowId, dialogs, rawGroups, editGroup, undoableToast],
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
