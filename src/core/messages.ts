import type { Engine } from '../background/engine';
import { t } from '../i18n/runtime';

/** 侧边栏 / 设置页可以调用的后台命令（即 Engine 上的公开命令方法） */
export const COMMANDS = [
  'openEntry',
  'closeEntries',
  'removeEntries',
  'restoreRemoved',
  'purgeRemovedNow',
  'keepEntries',
  'moveEntries',
  'moveEntriesToSpace',
  'moveGroup',
  'mergeGroup',
  'updateEntry',
  'setKeepAlive',
  'resetToInitial',
  'createGroup',
  'updateGroup',
  'deleteGroup',
  'reorderGroup',
  'openGroup',
  'closeGroup',
  'clearTemp',
  'createSpace',
  'updateSpace',
  'deleteSpace',
  'convertSpaceToGroup',
  'reorderSpace',
  'switchSpace',
  'resolveLinkOpenAsks',
  'resolveDuplicateAsk',
  'resolveStartupRestore',
  'dismissStartupRestore',
  'applyUndo',
  'mergeDuplicates',
  'exportData',
  'importData',
  'importLinks',
  'reclaimNow',
  'reclaimStatus',
  'discardEntries',
  'clearLogs',
  'newTab',
  'newTabAfterEntry',
  'reloadEntry',
  'moveAllEntries',
  'setGroupsCollapsed',
  'setDiscardMinutes',
] as const;

export type CommandName = (typeof COMMANDS)[number];
type Fn<K extends CommandName> = Engine[K] extends (...a: infer A) => infer R ? (...a: A) => R : never;
export type CommandArgs<K extends CommandName> = Parameters<Fn<K>>;
export type CommandResult<K extends CommandName> = Awaited<ReturnType<Fn<K>>>;

export interface CommandMessage {
  kind: 'cmd';
  name: CommandName;
  args: unknown[];
}

export type CommandResponse = { ok: true; value: unknown } | { ok: false; error: string };

/** 在扩展页面（侧边栏 / 设置页）里调用后台命令 */
export async function call<K extends CommandName>(name: K, ...args: CommandArgs<K>): Promise<CommandResult<K>> {
  const res = (await chrome.runtime.sendMessage({ kind: 'cmd', name, args } satisfies CommandMessage)) as
    | CommandResponse
    | undefined;
  if (!res) throw new Error(t.errors.backgroundNoResponse);
  if (!res.ok) throw new Error(res.error);
  return res.value as CommandResult<K>;
}

/** 后台 → 侧边栏的通知 */
export type PanelMessage = { kind: 'focus-search' };
