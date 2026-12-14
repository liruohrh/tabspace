import { Ban, Search, Upload } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { EMOJI_GROUPS, LUCIDE_ICONS, SPACE_COLORS, SpaceIconView, imageToIcon } from '@/components/app/space-icon';
import { SegmentedTabs } from '@/components/motion/SegmentedTabs';
import { spring } from '@/components/motion/springs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { colorOf, searchIcons } from '@/core/autoStyle';
import type { SpaceIcon } from '@/core/model';
import { t, useLanguage } from '@/i18n';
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

export interface IconPickerProps {
  icon: SpaceIcon | null;
  color: string;
  onChange(patch: { icon?: SpaceIcon | null; color?: string }): void;
  /** 用户主动选了图标（emoji / 图标库 / 图片 / 无图标）时回调；只改颜色不触发 */
  onPickIcon?(): void;
  /** 是否允许不使用图标（只用颜色圆点） */
  allowNoIcon?: boolean;
  /** 图标网格列数（默认 grid-cols-8） */
  gridCols?: string;
  /** 图标列表的高度类（默认 h-52；Popover 里可传 h-40 紧凑一点） */
  listHeight?: string;
  /** 根容器的额外类（内部各块之间默认 gap-3） */
  className?: string;
}

/**
 * 图标（emoji / 图标库 / 自定义图片）+ 颜色的选择器：不含名称输入和预览。
 * IconFields（Space / 分组编辑器）与转分组对话框里的图标+颜色 Popover 共用。
 * 图标搜索、预设图标、颜色按钮的 aria-label、icon-search-results 等 e2e 依赖保持原样。
 */
export function IconPicker({
  icon,
  color: rawColor,
  onChange,
  onPickIcon,
  allowNoIcon = false,
  gridCols = 'grid-cols-8',
  listHeight = 'h-52',
  className,
}: IconPickerProps) {
  const lang = useLanguage();
  const color = colorOf(rawColor || SPACE_COLORS[0]);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>(icon?.kind ?? 'emoji');
  const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  /** 用户自己选图标 */
  const pickIcon = (i: SpaceIcon | null) => {
    onChange({ icon: i });
    onPickIcon?.();
    setErr('');
  };
  const pickColor = (c: string) => {
    onChange({ color: c });
    setErr('');
  };

  const q = query.trim().toLowerCase();
  const hits = useMemo(() => {
    if (!q) return null;
    // emoji：关键词命中，或者类别名命中
    const emoji = [
      ...new Set([
        ...searchIcons(q, 'emoji'),
        ...EMOJI_GROUPS.filter(([g]) => t.emojiGroups[g].toLowerCase().includes(q)).flatMap(([, list]) => list),
      ]),
    ];
    const lucide = searchIcons(q, 'lucide').filter((n) => n in LUCIDE_ICONS);
    return { emoji, lucide };
  }, [q, lang]);

  const grid = cn('grid gap-0.5', gridCols);
  const cell = (on: boolean) =>
    cn(
      'flex h-8 items-center justify-center rounded-md outline-none transition-[background-color,transform] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-90',
      on && 'bg-accent ring-1 ring-primary/60',
    );
  const emojiButton = (e: string) => (
    <button type="button" key={e} onClick={() => pickIcon({ kind: 'emoji', value: e })} className={cn(cell(icon?.kind === 'emoji' && icon.value === e), 'text-lg')}>
      {e}
    </button>
  );
  const lucideButton = (n: string) => {
    const C = LUCIDE_ICONS[n];
    return (
      <button type="button" key={n} title={n} onClick={() => pickIcon({ kind: 'lucide', value: n })} className={cell(icon?.kind === 'lucide' && icon.value === n)}>
        <C size={17} style={{ color }} />
      </button>
    );
  };
  const section = (label: string, children: ReactNode) => (
    <div className="mb-1.5">
      <div className="sticky top-0 z-10 bg-popover/95 px-1 pb-0.5 text-[11px] text-muted-foreground">{label}</div>
      <div className={grid}>{children}</div>
    </div>
  );

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <label className="flex h-8 items-center gap-1.5 rounded-lg border border-input px-2 transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 dark:bg-input/30">
        <Search size={13} className="shrink-0 text-muted-foreground" />
        <input
          type="search"
          aria-label={t.iconEditor.searchLabel}
          placeholder={t.iconEditor.searchPlaceholder}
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
            { value: 'lucide', label: t.iconEditor.tabLucide },
            { value: 'image', label: t.iconEditor.tabImage },
          ]}
        />
        {allowNoIcon && (
          <Button
            type="button"
            variant={icon === null ? 'secondary' : 'ghost'}
            size="xs"
            className="ml-auto"
            data-tip={t.iconEditor.noIconTip}
            onClick={() => pickIcon(null)}
          >
            <Ban data-icon="inline-start" />
            {t.iconEditor.noIcon}
          </Button>
        )}
      </div>

      <div className={cn('overflow-y-auto rounded-lg border bg-popover p-1.5', listHeight)}>
        {hits && (
          <div data-testid="icon-search-results">
            {hits.emoji.length > 0 && section('Emoji', hits.emoji.map(emojiButton))}
            {hits.lucide.length > 0 && section(t.iconEditor.sectionLucide, hits.lucide.map(lucideButton))}
            {!hits.emoji.length && !hits.lucide.length && (
              <div className="p-4 text-center text-xs text-muted-foreground">{t.iconEditor.noMatches(query.trim())}</div>
            )}
          </div>
        )}
        {!hits && tab === 'emoji' && (
          <>
            {EMOJI_GROUPS.map(([g, list]) => (
              <div key={g}>{section(t.emojiGroups[g], list.map(emojiButton))}</div>
            ))}
            <label className="mt-1 flex items-center gap-2 px-1 text-xs text-muted-foreground">
              {t.iconEditor.otherEmoji}
              <Input
                maxLength={8}
                placeholder={t.iconEditor.pasteEmoji}
                onKeyDown={(e) => {
                  // 在 Popover / 表单里按回车不要提交外层表单
                  if (e.key === 'Enter') e.preventDefault();
                }}
                onChange={(e) => e.target.value.trim() && pickIcon({ kind: 'emoji', value: e.target.value.trim() })}
                className="h-7 w-32 text-xs"
              />
            </label>
          </>
        )}
        {!hits && tab === 'lucide' && <div className={grid}>{Object.keys(LUCIDE_ICONS).map(lucideButton)}</div>}
        {!hits && tab === 'image' && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-muted-foreground">
            {icon?.kind === 'image' && <img src={icon.value} alt="" className="size-16 rounded-xl object-cover shadow-soft" />}
            <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              <Upload data-icon="inline-start" /> {t.iconEditor.chooseImage}
            </Button>
            <div>{t.iconEditor.imageHint}</div>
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
                  pickIcon({ kind: 'image', value: await imageToIcon(f) });
                } catch (x) {
                  setErr((x as Error).message);
                }
              }}
            />
          </div>
        )}
      </div>
      {err && <div className="-mt-1 text-xs text-destructive">{err}</div>}

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-0.5 text-xs text-muted-foreground">{t.iconEditor.color}</span>
        {SPACE_COLORS.map((c) => (
          <button
            type="button"
            key={c}
            aria-label={c}
            onClick={() => pickColor(c)}
            className="relative size-5 rounded-full outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95"
            style={{ background: c }}
          >
            {color === c && (
              <motion.span layoutId="color-ring" transition={spring.snappy} className="absolute -inset-[3px] rounded-full ring-2 ring-foreground/80" />
            )}
          </button>
        ))}
        <input type="color" value={color} onChange={(e) => pickColor(e.target.value)} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" aria-label={t.iconEditor.customColor} />
      </div>
    </div>
  );
}

export interface IconFieldsProps {
  value: IconDraft;
  onChange(patch: Partial<IconDraft>): void;
  /** 名称是否可改（临时区、默认分组的名字固定） */
  nameEditable?: boolean;
  /** 是否允许不使用图标（分组可以只用颜色圆点） */
  allowNoIcon?: boolean;
  /** 新建时：按名字自动挑图标。用户自己选过图标后就不再跟着名字变 */
  autoIcon?: (name: string) => SpaceIcon;
  /** 名称的校验错误（由外层表单在提交时设置，输入名字时清掉） */
  error?: string;
  /** 名称输入是否自动聚焦（名称不可改时不聚焦） */
  autoFocus?: boolean;
  /** 图标网格的列数（宽对话框里可以多排几列） */
  gridCols?: string;
}

/**
 * 名称、图标（emoji / 图标库 / 自定义图片）、颜色：Space 编辑器与分组编辑对话框共用。
 * 图标搜索、预设图标、颜色按钮的 aria-label、icon-preview 等 e2e 依赖都保持原样。
 */
export function IconFields({
  value,
  onChange,
  nameEditable = true,
  allowNoIcon = false,
  autoIcon,
  error,
  autoFocus = true,
  gridCols = 'grid-cols-8',
}: IconFieldsProps) {
  const { name, icon } = value;
  const color = colorOf(value.color || SPACE_COLORS[0]);
  const [iconPicked, setIconPicked] = useState(false);

  return (
    <>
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
          autoFocus={autoFocus && nameEditable}
          disabled={!nameEditable}
          aria-label={t.nameLabel}
          aria-invalid={!!error || undefined}
          placeholder={t.nameLabel}
          maxLength={40}
          value={name}
          onChange={(e) => {
            const v = e.target.value;
            onChange(autoIcon && !iconPicked ? { name: v, icon: autoIcon(v) } : { name: v });
          }}
        />
      </div>
      {error && <div className="-mt-1 text-xs text-destructive">{error}</div>}

      <IconPicker
        icon={icon}
        color={value.color}
        onChange={(p) => onChange(p)}
        onPickIcon={() => setIconPicked(true)}
        allowNoIcon={allowNoIcon}
        gridCols={gridCols}
      />
    </>
  );
}

/** Space / 分组的编辑器：名称、图标（emoji / 图标库 / 自定义图片）、颜色 */
export function IconEditor({ title, initial, nameEditable = true, allowNoIcon = false, autoIcon, onSave, onClose }: IconEditorProps) {
  // 颜色可能是导入来的 Chrome 颜色名，统一成色值
  const [draft, setDraft] = useState<IconDraft>(() => ({ ...initial, color: colorOf(initial.color || SPACE_COLORS[0]) }));
  const [err, setErr] = useState('');

  const submit = () => {
    if (nameEditable && !draft.name.trim()) return setErr(t.nameRequired);
    onSave({ name: draft.name.trim(), icon: draft.icon, color: draft.color });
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
          <IconFields
            value={draft}
            onChange={(p) => {
              setDraft((d) => ({ ...d, ...p }));
              if (p.name !== undefined) setErr('');
            }}
            nameEditable={nameEditable}
            allowNoIcon={allowNoIcon}
            autoIcon={autoIcon}
            error={err}
          />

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
