import { Ban, Search, Upload } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useRef, useState } from 'react';
import { EMOJI_GROUPS, LUCIDE_ICONS, SPACE_COLORS, SpaceIconView, imageToIcon } from '@/components/app/space-icon';
import { SegmentedTabs } from '@/components/motion/SegmentedTabs';
import { spring } from '@/components/motion/springs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { colorOf, searchIcons } from '@/core/autoStyle';
import type { SpaceIcon } from '@/core/model';
import { t } from '@/i18n/zh';
import { cn } from '@/lib/utils';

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

type Tab = 'emoji' | 'lucide' | 'image';

/** Space / 分组的编辑器：名称、图标（emoji / 图标库 / 自定义图片）、颜色 */
export function IconEditor({ title, initial, nameEditable = true, allowNoIcon = false, autoIcon, onSave, onClose }: IconEditorProps) {
  const [name, setName] = useState(initial.name);
  const [icon, setIconState] = useState<SpaceIcon | null>(initial.icon);
  const [iconPicked, setIconPicked] = useState(false);
  const [query, setQuery] = useState('');
  const [color, setColor] = useState(colorOf(initial.color || SPACE_COLORS[0]));
  const [tab, setTab] = useState<Tab>(icon?.kind ?? 'emoji');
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

  const cell = (on: boolean) =>
    cn(
      'flex h-8 items-center justify-center rounded-md outline-none transition-[background-color,transform] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-90',
      on && 'bg-accent ring-1 ring-primary/60',
    );
  const emojiButton = (e: string) => (
    <button type="button" key={e} onClick={() => setIcon({ kind: 'emoji', value: e })} className={cn(cell(icon?.kind === 'emoji' && icon.value === e), 'text-lg')}>
      {e}
    </button>
  );
  const lucideButton = (n: string) => {
    const C = LUCIDE_ICONS[n];
    return (
      <button type="button" key={n} title={n} onClick={() => setIcon({ kind: 'lucide', value: n })} className={cell(icon?.kind === 'lucide' && icon.value === n)}>
        <C size={17} style={{ color }} />
      </button>
    );
  };
  const section = (label: string, children: React.ReactNode) => (
    <div className="mb-1.5">
      <div className="sticky top-0 z-10 bg-popover/95 px-1 pb-0.5 text-[11px] text-muted-foreground">{label}</div>
      <div className="grid grid-cols-8 gap-0.5">{children}</div>
    </div>
  );

  const submit = () => {
    if (nameEditable && !name.trim()) return setErr('请填写名称');
    onSave({ name: name.trim(), icon, color });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="gap-3 sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="flex items-center gap-2">
            <span data-testid="icon-preview" className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg transition-colors" style={{ background: color + '22' }}>
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={icon ? `${icon.kind}:${icon.value}` : 'none'}
                  initial={{ scale: 0.4, opacity: 0, rotate: -20 }}
                  animate={{ scale: 1, opacity: 1, rotate: 0 }}
                  exit={{ scale: 0.4, opacity: 0 }}
                  transition={spring.snappy}
                  className="flex"
                >
                  {icon ? <SpaceIconView icon={icon} color={color} size={20} /> : <span className="size-3 rounded-full" style={{ background: color }} />}
                </motion.span>
              </AnimatePresence>
            </span>
            <Input
              autoFocus={nameEditable}
              disabled={!nameEditable}
              aria-label={t.nameLabel}
              aria-invalid={!!err || undefined}
              placeholder={t.nameLabel}
              maxLength={40}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setErr('');
                if (autoIcon && !iconPicked) setIconState(autoIcon(e.target.value));
              }}
            />
          </div>
          {err && <div className="-mt-1 text-xs text-destructive">{err}</div>}

          <label className="flex h-8 items-center gap-1.5 rounded-lg border border-input px-2 transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 dark:bg-input/30">
            <Search size={13} className="shrink-0 text-muted-foreground" />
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
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
            />
          </label>

          <div className="flex items-center gap-1">
            <SegmentedTabs<Tab>
              value={hits ? '' : tab}
              onChange={(k) => {
                setTab(k);
                setQuery('');
              }}
              items={[
                { value: 'emoji', label: 'Emoji' },
                { value: 'lucide', label: '图标' },
                { value: 'image', label: '自定义图片' },
              ]}
            />
            {allowNoIcon && (
              <Button
                type="button"
                variant={icon === null ? 'secondary' : 'ghost'}
                size="xs"
                className="ml-auto"
                data-tip="不使用图标，只显示颜色圆点"
                onClick={() => setIcon(null)}
              >
                <Ban data-icon="inline-start" />
                无图标
              </Button>
            )}
          </div>

          <div className="h-52 overflow-y-auto rounded-lg border bg-popover p-1.5">
            {hits && (
              <div data-testid="icon-search-results">
                {hits.emoji.length > 0 && section('Emoji', hits.emoji.map(emojiButton))}
                {hits.lucide.length > 0 && section('图标', hits.lucide.map(lucideButton))}
                {!hits.emoji.length && !hits.lucide.length && <div className="p-4 text-center text-xs text-muted-foreground">没有找到“{query.trim()}”相关的图标</div>}
              </div>
            )}
            {!hits && tab === 'emoji' && (
              <>
                {EMOJI_GROUPS.map(([g, list]) => (
                  <div key={g}>{section(g, list.map(emojiButton))}</div>
                ))}
                <label className="mt-1 flex items-center gap-2 px-1 text-xs text-muted-foreground">
                  其他 emoji：
                  <Input
                    maxLength={8}
                    placeholder="粘贴任意 emoji"
                    onChange={(e) => e.target.value.trim() && setIcon({ kind: 'emoji', value: e.target.value.trim() })}
                    className="h-7 w-32 text-xs"
                  />
                </label>
              </>
            )}
            {!hits && tab === 'lucide' && <div className="grid grid-cols-8 gap-0.5">{Object.keys(LUCIDE_ICONS).map(lucideButton)}</div>}
            {!hits && tab === 'image' && (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-muted-foreground">
                {icon?.kind === 'image' && <img src={icon.value} alt="" className="size-16 rounded-xl object-cover shadow-soft" />}
                <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                  <Upload data-icon="inline-start" /> 选择图片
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
            <span className="mr-0.5 text-xs text-muted-foreground">颜色</span>
            {SPACE_COLORS.map((c) => (
              <button
                type="button"
                key={c}
                aria-label={c}
                onClick={() => setColor(c)}
                className="relative size-5 rounded-full outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95"
                style={{ background: c }}
              >
                {color === c && (
                  <motion.span layoutId="color-ring" transition={spring.snappy} className="absolute -inset-[3px] rounded-full ring-2 ring-foreground/80" />
                )}
              </button>
            ))}
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" aria-label="自定义颜色" />
          </div>

          <DialogFooter className="mt-1">
            <Button type="button" variant="outline" onClick={onClose}>
              {t.cancel}
            </Button>
            <Button type="submit">{t.ok}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
