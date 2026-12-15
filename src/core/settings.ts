/**
 * 设置。约定：
 * - 「首次询问型」字段没有默认值（undefined），首次遇到时由侧边栏弹窗询问，结果写回设置。
 * - 设置存在 chrome.storage.sync，跟随 Chrome 账号同步；也可导入导出。已有值（含导入/同步来的）就不再询问。
 */

/** 列表排序：自定义（拖拽） / 名称 / 最近使用（最近的在前） */
export type SortMode = 'custom' | 'name' | 'recent';
export const SORT_MODES = ['custom', 'name', 'recent'] as const;

/** 重复网址检查范围：space = 只比较当前 Space；all = 所有 Space */
export type DuplicateScope = 'space' | 'all';

export interface Settings {
  // ---- 首次询问型（无默认值）----
  /** Space 切换：close = 关闭本窗口内旧 Space 的标签，切回时恢复并激活目标 Space 的标签；keep = 只切换侧边栏视图，不关闭、不激活标签 */
  spaceSwitchMode?: 'close' | 'keep';
  /** 链接新开的标签：temp = 进临时区（留下时归入来源分组）；opener = 直接进来源分组 */
  linkOpenTarget?: 'temp' | 'opener';
  /** 打开已存在的网址：prompt = 提示；jump = 合并相同网址的条目并跳到已有；keep = 全部保留 */
  duplicateAction?: 'prompt' | 'jump' | 'keep';
  /** 浏览器重新打开时：restore = 恢复上次还开着的条目；none = 只对应 Chrome 自己恢复的标签 */
  startupRestore?: 'restore' | 'none';

  // ---- 普通设置（有默认值）----
  /** 重复网址的检查范围；同时作用于重复检测、跳到已有时的合并和手动「合并重复条目」 */
  duplicateScope: DuplicateScope;
  /** 在插件外关闭（Ctrl+W、原生 ×、网页自关、关窗口） */
  externalCloseGrouped: 'close' | 'remove';
  /** 关闭临时区标签（插件内关闭、Ctrl+W、原生 ×、网页自关、关窗口）时保留还是移除条目 */
  externalCloseTemp: 'close' | 'remove';
  /** 在一个窗口点击开在另一个窗口的条目：move = 移到当前窗口；focus = 跳到那个窗口 */
  crossWindowClick: 'move' | 'focus';
  /** 临时区位置（侧边栏与真实标签顺序一致） */
  tempPosition: 'top' | 'bottom';
  /** 真实标签顺序跟随侧边栏 */
  syncTabOrder: boolean;
  /** 自动休眠：到期后只休眠标签页，或直接关闭标签页（保留条目） */
  autoDiscard: { enabled: boolean; minutes: number; action: 'discard' | 'close' };
  autoClose: { enabled: boolean; hours: number };
  purgeRemoved: { enabled: boolean; days: number };
  /** 保活域名规则：每行一条，支持 example.com（含子域名）、*.example.com、或以 / 开头结尾的正则 */
  keepAliveRules: string[];
  /** 网页浮层快速切换（需额外权限） */
  paletteEnabled: boolean;
  /** 界面位置：侧边栏；固定标签页（像 OneTab，钉在标签栏最左边）；两者都用 */
  uiMode: 'sidepanel' | 'pinnedTab' | 'both';
  /** 顶部 Space 栏里（非当前的）Space 怎么显示：图标 + 名字；只有图标；图标 + 名字的第一个字。当前 Space 总是只显示图标 */
  spaceBarLabel: 'name' | 'none' | 'initial';
  /** Space 栏的布局：scroll = 全部 Space 横向滚动；fixed = 只显示固定的几个 Space（其余在「更多」里） */
  spaceBarLayout: 'scroll' | 'fixed';
  /** fixed 布局最多显示几个固定的 Space */
  spaceBarFixedMax: number;
  /** Space 栏的排序：自定义 / 名称 / 最近使用 */
  spaceSort: SortMode;
  /** 一个 Space 里的分组排序（临时区和默认分组的位置不变，只排普通分组） */
  groupSort: SortMode;
  /** 分组里条目的排序 */
  entrySort: SortMode;
  /** 长列表虚拟滚动：只渲染看得见的行（条目上万时更流畅），拖拽改用浏览器原生方式 */
  virtualList: boolean;
  /** 配色主题（每个主题都有浅色和深色两套，见 src/styles/themes.css） */
  theme: ThemeId;
  /** 明暗：跟随系统 / 浅色 / 深色 */
  colorMode: 'system' | 'light' | 'dark';
  /** 界面语言：auto = 跟随浏览器语言；zh = 简体中文；en = English */
  language: 'auto' | 'zh' | 'en';
  /** 调试模式：额外记录每个标签事件的详细日志 */
  debugMode: boolean;
  /** 本地调试桥：插件主动连接 ws://127.0.0.1:端口，供本机工具读取状态与执行命令（需令牌） */
  bridgeEnabled: boolean;
  bridgePort: number;
}

export const THEME_IDS = ['indigo', 'graphite', 'aurora', 'sunset'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export type FirstAskKey = 'spaceSwitchMode' | 'linkOpenTarget' | 'duplicateAction' | 'startupRestore';

export const DEFAULT_SETTINGS: Settings = {
  duplicateScope: 'space',
  externalCloseGrouped: 'close',
  externalCloseTemp: 'close',
  crossWindowClick: 'move',
  tempPosition: 'top',
  syncTabOrder: true,
  autoDiscard: { enabled: true, minutes: 30, action: 'discard' },
  autoClose: { enabled: true, hours: 12 },
  purgeRemoved: { enabled: true, days: 30 },
  keepAliveRules: [],
  paletteEnabled: false,
  uiMode: 'sidepanel',
  spaceBarLabel: 'name',
  spaceBarLayout: 'scroll',
  spaceBarFixedMax: 5,
  spaceSort: 'custom',
  groupSort: 'custom',
  entrySort: 'custom',
  virtualList: false,
  theme: 'indigo',
  colorMode: 'system',
  language: 'auto',
  debugMode: false,
  bridgeEnabled: false,
  bridgePort: 17373,
};

const KEY = 'settings';

/** 把存储里的（可能不完整/旧版本的）对象合并为完整设置，首次询问型字段保持 undefined */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>;
  const s: Settings = {
    ...DEFAULT_SETTINGS,
    ...r,
    autoDiscard: { ...DEFAULT_SETTINGS.autoDiscard, ...(r.autoDiscard ?? {}) },
    autoClose: { ...DEFAULT_SETTINGS.autoClose, ...(r.autoClose ?? {}) },
    purgeRemoved: { ...DEFAULT_SETTINGS.purgeRemoved, ...(r.purgeRemoved ?? {}) },
    keepAliveRules: Array.isArray(r.keepAliveRules) ? r.keepAliveRules.filter((x) => typeof x === 'string') : [],
  };
  if (!THEME_IDS.includes(s.theme)) s.theme = DEFAULT_SETTINGS.theme;
  if (!['system', 'light', 'dark'].includes(s.colorMode)) s.colorMode = DEFAULT_SETTINGS.colorMode;
  if (!['auto', 'zh', 'en'].includes(s.language)) s.language = DEFAULT_SETTINGS.language;
  if (!['scroll', 'fixed'].includes(s.spaceBarLayout)) s.spaceBarLayout = DEFAULT_SETTINGS.spaceBarLayout;
  if (!['discard', 'close'].includes(s.autoDiscard.action)) s.autoDiscard.action = 'discard';
  const discardMinutes = Number(s.autoDiscard.minutes);
  s.autoDiscard.minutes = Number.isFinite(discardMinutes) && discardMinutes >= 0 ? Math.round(discardMinutes) : DEFAULT_SETTINGS.autoDiscard.minutes;
  const closeHours = Number(s.autoClose.hours);
  s.autoClose.hours = Number.isFinite(closeHours) && closeHours >= 0 ? Math.round(closeHours) : DEFAULT_SETTINGS.autoClose.hours;
  if (!['close', 'remove'].includes(s.externalCloseTemp)) s.externalCloseTemp = DEFAULT_SETTINGS.externalCloseTemp;
  if (!['space', 'all'].includes(s.duplicateScope)) s.duplicateScope = DEFAULT_SETTINGS.duplicateScope;
  const max = Math.round(Number(s.spaceBarFixedMax));
  s.spaceBarFixedMax = Number.isFinite(max) ? Math.min(9, Math.max(1, max)) : DEFAULT_SETTINGS.spaceBarFixedMax;
  for (const k of ['spaceSort', 'groupSort', 'entrySort'] as const) {
    if (!SORT_MODES.includes(s[k])) s[k] = 'custom';
  }
  for (const k of ['spaceSwitchMode', 'linkOpenTarget', 'duplicateAction', 'startupRestore'] as const) {
    if (s[k] === null) delete s[k];
  }
  return s;
}

export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.sync.get(KEY);
  return normalizeSettings(got[KEY]);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const cur = await loadSettings();
  const next = normalizeSettings({ ...cur, ...patch });
  await chrome.storage.sync.set({ [KEY]: next });
  return next;
}

export async function replaceSettings(all: unknown): Promise<Settings> {
  const next = normalizeSettings(all);
  await chrome.storage.sync.set({ [KEY]: next });
  return next;
}

export function onSettingsChanged(cb: (s: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'sync' && KEY in changes) cb(normalizeSettings(changes[KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
