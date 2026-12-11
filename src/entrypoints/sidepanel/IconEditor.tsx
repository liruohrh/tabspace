import { Search, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { searchIcons } from '../../core/autoStyle';
import type { SpaceIcon } from '../../core/model';
import { t } from '../../i18n/zh';
import { Button, Dialog, cn } from '../../ui/primitives';
import { colorOf } from './EntryList';
import { EMOJI_GROUPS, LUCIDE_ICONS, SPACE_COLORS, SpaceIconView, imageToIcon } from '../../ui/spaceIcons';

export interface IconDraft {
  name: string;
  icon: SpaceIcon | null;
  color: string;
}

export interface IconEditorProps {
  title: string;
  initial: IconDraft;
  /** 名称是否可改（临时区、默认分组的名字固定） */
  nameEditable?: boolean;
  /** 是否允许不使用图标（分组可以只用颜色圆点） */
  allowNoIcon?: boolean;
  /** 新建时：按名字自动挑图标。用户自己选过图标后就不再跟着名字变 */
  autoIcon?: (name: string) => SpaceIcon;
  onSave(d: IconDraft): void;
  onClose(): void;
}

/** Space / 分组的编辑器：名称、图标（emoji / 图标库 / 自定义图片）、颜色 */
export function IconEditor({ title, initial, nameEditable = true, allowNoIcon = false, autoIcon, onSave, onClose }: IconEditorProps) {
  const [name, setName] = useState(initial.name);
  const [icon, setIconState] = useState<SpaceIcon | null>(initial.icon);
  const [iconPicked, setIconPicked] = useState(false);
  const [query, setQuery] = useState('');
  const [color, setColor] = useState(colorOf(initial.color || SPACE_COLORS[0]));
  const [tab, setTab] = useState<'emoji' | 'lucide' | 'image'>(icon?.kind ?? 'emoji');
  const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  /** 用户自己选图标 */
  const setIcon = (i: SpaceIcon | null) => {
    setIconState(i);
    setIconPicked(true);
  };

  const q = query.trim().toLowerCase();
  const hits = useMemo(() => {
    if (!q) return null;
    // emoji：关键词命中，或者类别名（工作、学习…）命中
    const emoji = [...new Set([...searchIcons(q, 'emoji'), ...EMOJI_GROUPS.filter(([g]) => g.includes(q)).flatMap(([, list]) => list)])];
    const lucide = searchIcons(q, 'lucide').filter((n) => n in LUCIDE_ICONS);
    return { emoji, lucide };
  }, [q]);

  const emojiButton = (e: string) => (
    <button
      type="button"
      key={e}
      onClick={() => setIcon({ kind: 'emoji', value: e })}
      className={cn('flex h-8 items-center justify-center rounded text-lg hover:bg-zinc-100 dark:hover:bg-zinc-800', icon?.kind === 'emoji' && icon.value === e && 'bg-indigo-100 ring-1 ring-indigo-400 dark:bg-indigo-900/50')}
    >
      {e}
    </button>
  );
  const lucideButton = (n: string) => {
    const C = LUCIDE_ICONS[n];
    return (
      <button
        type="button"
        key={n}
        title={n}
        onClick={() => setIcon({ kind: 'lucide', value: n })}
        className={cn('flex h-8 items-center justify-center rounded hover:bg-zinc-100 dark:hover:bg-zinc-800', icon?.kind === 'lucide' && icon.value === n && 'bg-indigo-100 ring-1 ring-indigo-400 dark:bg-indigo-900/50')}
      >
        <C size={17} style={{ color }} />
      </button>
    );
  };

  const submit = () => {
    if (nameEditable && !name.trim()) return setErr('请填写名称');
    onSave({ name: name.trim(), icon, color });
  };

  return (
    <Dialog open onClose={onClose} title={title}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="flex items-center gap-2">
          <span data-testid="icon-preview" className="flex h-9 w-9 items-center justify-center rounded-lg" style={{ background: color + '22' }}>
            {icon ? <SpaceIconView icon={icon} color={color} size={20} /> : <span className="h-3 w-3 rounded-full" style={{ background: color }} />}
          </span>
          <input
            autoFocus={nameEditable}
            disabled={!nameEditable}
            aria-label={t.nameLabel}
            placeholder={t.nameLabel}
            maxLength={40}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setErr('');
              if (autoIcon && !iconPicked) setIconState(autoIcon(e.target.value));
            }}
            className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-[13px] outline-none focus:border-indigo-500 disabled:opacity-60 dark:border-zinc-600"
          />
        </div>
        {err && <div className="text-xs text-red-600">{err}</div>}

        <label className="flex items-center gap-1.5 rounded-md border border-zinc-300 px-2 py-1 focus-within:border-indigo-500 dark:border-zinc-600">
          <Search size={13} className="shrink-0 text-zinc-400" />
          <input
            type="search"
            aria-label="搜索图标"
            placeholder="搜索图标：游戏、笔记、code…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // 搜索框里按回车不提交表单
              if (e.key === 'Enter') e.preventDefault();
            }}
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
          />
        </label>

        <div className="flex gap-1 text-xs">
          {(
            [
              ['emoji', 'Emoji'],
              ['lucide', '图标'],
              ['image', '自定义图片'],
            ] as const
          ).map(([k, l]) => (
            <button
              type="button"
              key={k}
              onClick={() => {
                setTab(k);
                setQuery('');
              }}
              className={cn('whitespace-nowrap rounded-md px-2 py-1', tab === k && !hits ? 'bg-zinc-200 font-medium dark:bg-zinc-700' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800')}
            >
              {l}
            </button>
          ))}
          {allowNoIcon && (
            <button
              type="button"
              title="不使用图标，只显示颜色圆点"
              onClick={() => setIcon(null)}
              className={cn('ml-auto whitespace-nowrap rounded-md px-2 py-1', icon === null ? 'bg-zinc-200 font-medium dark:bg-zinc-700' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800')}
            >
              无图标
            </button>
          )}
        </div>

        <div className="h-52 overflow-y-auto rounded-md border border-zinc-200 p-1.5 dark:border-zinc-700">
          {hits && (
            <div data-testid="icon-search-results">
              {hits.emoji.length > 0 && (
                <div className="mb-1.5">
                  <div className="px-1 pb-0.5 text-[11px] text-zinc-400">Emoji</div>
                  <div className="grid grid-cols-8 gap-0.5">{hits.emoji.map(emojiButton)}</div>
                </div>
              )}
              {hits.lucide.length > 0 && (
                <div className="mb-1.5">
                  <div className="px-1 pb-0.5 text-[11px] text-zinc-400">图标</div>
                  <div className="grid grid-cols-8 gap-0.5">{hits.lucide.map(lucideButton)}</div>
                </div>
              )}
              {!hits.emoji.length && !hits.lucide.length && <div className="p-4 text-center text-xs text-zinc-400">没有找到“{query.trim()}”相关的图标</div>}
            </div>
          )}
          {!hits &&
            tab === 'emoji' &&
            EMOJI_GROUPS.map(([g, list]) => (
              <div key={g} className="mb-1.5">
                <div className="px-1 pb-0.5 text-[11px] text-zinc-400">{g}</div>
                <div className="grid grid-cols-8 gap-0.5">{list.map(emojiButton)}</div>
              </div>
            ))}
          {!hits && tab === 'emoji' && (
            <label className="mt-1 flex items-center gap-2 px-1 text-xs text-zinc-500">
              其他 emoji：
              <input
                maxLength={8}
                placeholder="粘贴任意 emoji"
                onChange={(e) => e.target.value.trim() && setIcon({ kind: 'emoji', value: e.target.value.trim() })}
                className="w-28 rounded border border-zinc-300 bg-transparent px-1.5 py-0.5 dark:border-zinc-600"
              />
            </label>
          )}
          {!hits && tab === 'lucide' && <div className="grid grid-cols-8 gap-0.5">{Object.keys(LUCIDE_ICONS).map(lucideButton)}</div>}
          {!hits && tab === 'image' && (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-zinc-500">
              {icon?.kind === 'image' && <img src={icon.value} alt="" className="h-16 w-16 rounded-lg object-cover" />}
              <Button type="button" onClick={() => fileRef.current?.click()}>
                <Upload size={13} /> 选择图片
              </Button>
              <div>会裁成正方形并缩小到 64×64 保存</div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  try {
                    setIcon({ kind: 'image', value: await imageToIcon(f) });
                  } catch (x) {
                    setErr((x as Error).message);
                  }
                }}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-zinc-500">颜色</span>
          {SPACE_COLORS.map((c) => (
            <button
              type="button"
              key={c}
              aria-label={c}
              onClick={() => setColor(c)}
              className={cn('h-5 w-5 rounded-full', color === c && 'ring-2 ring-zinc-900 ring-offset-1 dark:ring-white dark:ring-offset-zinc-900')}
              style={{ background: c }}
            />
          ))}
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" aria-label="自定义颜色" />
        </div>

        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" variant="primary">
            {t.ok}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
