import { t } from '@/i18n';
import { type FirstAskKey, type Settings, saveSettings } from '@/core/settings';
import type { Dialogs } from '@/components/app/dialogs';

/**
 * 首次询问型设置：已有值（包括导入或同步来的）直接返回；否则弹窗询问并保存。用户取消返回 null。
 */
export async function ensureFirstAsk<K extends FirstAskKey>(
  key: K,
  settings: Settings,
  dialogs: Dialogs,
): Promise<NonNullable<Settings[K]> | null> {
  const cur = settings[key];
  if (cur !== undefined) return cur as NonNullable<Settings[K]>;
  const q = t.firstAsk[key] as Record<string, string | string[]>;
  const options = Object.entries(q)
    .filter(([k]) => k !== 'title')
    .map(([value, v]) => ({ value, label: (v as string[])[0], desc: (v as string[])[1] }));
  const v = await dialogs.choose(q.title as string, options, t.firstAsk.note);
  if (v === null) return null;
  await saveSettings({ [key]: v } as Partial<Settings>);
  return v as NonNullable<Settings[K]>;
}

export interface RememberCopy {
  title: string;
  note?: string;
  /** 选“是”的选项文案与说明（这是选中的动作） */
  yes: string;
  yesDesc: string;
  yesTip?: string;
  /** 选“否”的选项文案与说明（通常是「每次都提示」，保存 fallback） */
  no: string;
  noDesc: string;
  noTip?: string;
}

/**
 * 动作本身就是选项的首次询问设置（目前是重复网址）：用户已经在侧边栏里做了某个动作。
 * 设置还没有值时，问要不要把这个动作设为默认；否则保存 fallback（通常是「每次都提示」），以后不再问。
 * 选「否」或直接关掉弹窗都按 fallback 保存，这样以后只会显示动作界面本身，不再反复弹询问。
 */
export async function rememberFirstAsk<K extends FirstAskKey>(
  key: K,
  chosen: NonNullable<Settings[K]>,
  fallback: NonNullable<Settings[K]>,
  settings: Settings,
  dialogs: Dialogs,
  copy: RememberCopy,
): Promise<void> {
  if (settings[key] !== undefined) return;
  const v = await dialogs.choose(
    copy.title,
    [
      { value: 'yes', label: copy.yes, desc: copy.yesDesc, tip: copy.yesTip },
      { value: 'no', label: copy.no, desc: copy.noDesc, tip: copy.noTip },
    ],
    copy.note,
  );
  await saveSettings({ [key]: v === 'yes' ? chosen : fallback } as Partial<Settings>);
}
