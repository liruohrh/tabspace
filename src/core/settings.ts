/**
 * 设置。约定：
 * - 「首次询问型」字段没有默认值（undefined），首次遇到时由侧边栏弹窗询问，结果写回设置。
 * - 设置存在 chrome.storage.sync，跟随 Chrome 账号同步；也可导入导出。已有值（含导入/同步来的）就不再询问。
 */
export interface Settings {
  // ---- 首次询问型（无默认值）----
  /** Space 切换：close = 关闭本窗口内旧 Space 的标签，切回时恢复；keep = 只切换视图 */
  spaceSwitchMode?: 'close' | 'keep';
  /** 链接新开的标签：temp = 进临时区（留下时归入来源分组）；opener = 直接进来源分组 */
  linkOpenTarget?: 'temp' | 'opener';
  /** 打开已存在的网址：prompt = 提示；jump = 直接跳到已有条目 */
  duplicateAction?: 'prompt' | 'jump';

  // ---- 普通设置（有默认值）----
  /** 在插件外关闭（Ctrl+W、原生 ×、网页自关、关窗口） */
  externalCloseGrouped: 'close' | 'remove';
  externalCloseTemp: 'close' | 'remove';
  /** 在一个窗口点击开在另一个窗口的条目：move = 移到当前窗口；focus = 跳到那个窗口 */
  crossWindowClick: 'move' | 'focus';
  /** 临时区位置（侧边栏与真实标签顺序一致） */
  tempPosition: 'top' | 'bottom';
  /** 真实标签顺序跟随侧边栏 */
  syncTabOrder: boolean;
  autoDiscard: { enabled: boolean; minutes: number };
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
  /** 长列表虚拟滚动：只渲染看得见的行（条目上万时更流畅），拖拽改用浏览器原生方式 */
  virtualList: boolean;
  /** 配色主题（每个主题都有浅色和深色两套，见 src/styles/themes.css） */
  theme: ThemeId;
  /** 明暗：跟随系统 / 浅色 / 深色 */
  colorMode: 'system' | 'light' | 'dark';
  /** 调试模式：额外记录每个标签事件的详细日志 */
  debugMode: boolean;
  /** 本地调试桥：插件主动连接 ws://127.0.0.1:端口，供本机工具读取状态与执行命令（需令牌） */
  bridgeEnabled: boolean;
  bridgePort: number;
}

export const THEME_IDS = ['indigo', 'graphite', 'aurora', 'sunset'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export type FirstAskKey = 'spaceSwitchMode' | 'linkOpenTarget' | 'duplicateAction';

export const DEFAULT_SETTINGS: Settings = {
  externalCloseGrouped: 'close',
  externalCloseTemp: 'remove',
  crossWindowClick: 'move',
  tempPosition: 'top',
  syncTabOrder: true,
  autoDiscard: { enabled: true, minutes: 30 },
  autoClose: { enabled: true, hours: 12 },
  purgeRemoved: { enabled: true, days: 30 },
  keepAliveRules: [],
  paletteEnabled: false,
  uiMode: 'sidepanel',
  spaceBarLabel: 'name',
  virtualList: false,
  theme: 'indigo',
  colorMode: 'system',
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
  for (const k of ['spaceSwitchMode', 'linkOpenTarget', 'duplicateAction'] as const) {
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
