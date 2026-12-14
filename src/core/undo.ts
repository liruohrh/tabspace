import type { Entry, Group, Id, Space, WindowView } from './model';

/**
 * 一次操作的可撤销快照：撤销时把原记录写回、删掉这次操作新建的记录。
 * 只由界面在操作成功后交给 `applyUndo` 使用；移动 / 合并 / 转分组都会用到。
 */
export interface UndoPatch {
  entries?: Entry[];
  groups?: Group[];
  spaces?: Space[];
  windows?: WindowView[];
  /** 这次操作新建出来、撤销时要删掉的条目 / 分组 / Space */
  deleteEntries?: Id[];
  deleteGroups?: Id[];
  deleteSpaces?: Id[];
  /** 要恢复的 meta 键（值为 null 时删除） */
  meta?: Record<string, unknown>;
  deleteMeta?: string[];
}
