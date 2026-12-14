export type Id = string;

/** Space 图标：emoji、内置 SVG 图标（lucide 名称）或自定义图片（data URL，已缩小） */
export type SpaceIcon = { kind: 'emoji'; value: string } | { kind: 'lucide'; value: string } | { kind: 'image'; value: string };

export interface Space {
  id: Id;
  name: string;
  /** 旧字段：emoji 图标。新数据以 icon 为准，没有 icon 时回退到它 */
  emoji: string;
  icon?: SpaceIcon;
  color: string;
  order: string;
  keepAlive: boolean;
  createdAt: number;
  /** 固定显示在 Space 栏（fixed 布局下显示这几个） */
  pinned?: boolean;
  /** 最近一次切到这个 Space 的时间，按最近使用排序用 */
  lastUsedAt?: number;
}

/** temp: 临时区（关闭即移除）；default: 每个 Space 固定的默认分组；normal: 用户分组 */
export type GroupKind = 'temp' | 'default' | 'normal';

export interface Group {
  id: Id;
  spaceId: Id;
  kind: GroupKind;
  name: string;
  /** 颜色：色值，或 Chrome 原生分组的颜色名（导入时） */
  color: string;
  /** 图标；不设置时显示颜色圆点 */
  icon?: SpaceIcon | null;
  order: string;
  keepAlive: boolean;
  /** 单独的自动休眠时间（分钟）；未设置 = 跟随上一级（条目 → 分组 → 全局） */
  discardMinutes?: number | null;
  collapsed: boolean;
  /** 最近一次用到这个分组（打开整组、在里面新开标签页、激活其中的条目）的时间 */
  lastUsedAt?: number;
}

export interface Entry {
  id: Id;
  spaceId: Id;
  groupId: Id;
  url: string;
  /** 条目创建（或留下）时的网址，用于「回到初始页」 */
  initialUrl: string;
  title: string;
  favIconUrl: string;
  order: string;
  keepAlive: boolean;
  /** 单独的自动休眠时间（分钟）；未设置 = 跟随上一级（条目 → 分组 → 全局） */
  discardMinutes?: number | null;
  /** 从哪个条目点链接打开的 */
  openerEntryId: Id | null;
  /** Space 切换（关闭模式）时记录：切走前是否开着，切回时据此恢复 */
  wasOpen: boolean;
  createdAt: number;
  lastActiveAt: number;
  // ---- 运行态：绑定的真实标签 ----
  /** 绑定的 Chrome tabId；null = 已关闭。数据库中以 -1 表示 null 以便建索引 */
  tabId: number;
  windowId: number;
  discarded: boolean;
  audible: boolean;
  /** 浏览器重启/SW 重启后，旧绑定失效，等待与恢复回来的标签重新对应 */
  restoreHint: RestoreHint | null;
  /** 新建后尚未完成首次导航，用于重复检测 */
  fresh: boolean;
}

export interface RestoreHint {
  windowId: number;
  index: number;
  until: number;
}

export const NO_TAB = -1;

export type RemoveReason = 'user' | 'external' | 'auto' | 'window' | 'group-deleted' | 'space-deleted' | 'duplicate';

export interface RemovedEntry {
  id: Id; // 与 entry.id 相同
  entry: Entry;
  removedAt: number;
  reason: RemoveReason;
}

export interface WindowView {
  windowId: number;
  spaceId: Id;
}

/** 后台发起、需要侧边栏向用户询问的事项 */
export type Ask =
  | { id: Id; type: 'linkOpenTarget'; entryId: Id; createdAt: number }
  | { id: Id; type: 'duplicate'; entryId: Id; existingEntryId: Id; createdAt: number }
  /** 浏览器重启后，是否恢复上次还开着的条目（首次询问型设置 startupRestore） */
  | { id: Id; type: 'startupRestore'; createdAt: number };

export interface MetaRow {
  key: string;
  value: unknown;
}

export const isOpen = (e: Pick<Entry, 'tabId'>) => e.tabId !== NO_TAB;

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogCat = 'boot' | 'reclaim' | 'event' | 'cmd' | 'space' | 'restore' | 'engine' | 'bridge';

export interface LogEntry {
  id?: number;
  ts: number;
  level: LogLevel;
  cat: LogCat;
  msg: string;
  data?: unknown;
}
