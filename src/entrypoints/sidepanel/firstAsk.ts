import { t } from '../../i18n/zh';
import { type FirstAskKey, type Settings, saveSettings } from '../../core/settings';
import type { useDialogs } from '../../ui/dialogs';

/**
 * 首次询问型设置：已有值（包括导入或同步来的）直接返回；否则弹窗询问并保存。用户取消返回 null。
 */
export async function ensureFirstAsk<K extends FirstAskKey>(
  key: K,
  settings: Settings,
  dialogs: ReturnType<typeof useDialogs>,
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
