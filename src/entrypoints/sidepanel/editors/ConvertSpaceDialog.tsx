import { useLiveQuery } from 'dexie-react-hooks';
import { FolderInput, Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { SPACE_COLORS, SpaceIconView } from '@/components/app/space-icon';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { colorOf, spaceIconOf } from '@/core/autoStyle';
import { db } from '@/core/db';
import { type Group, NO_TAB, type Space, type SpaceIcon } from '@/core/model';
import { sortGroups } from '@/core/order';
import { t } from '@/i18n/zh';
import { cn } from '@/lib/utils';
import { IconPicker } from '../IconEditor';

/** 主目标选「新建一个 Space」时的哨兵值 */
const NEW_SPACE = '__new__';
/** 拆分分组目标选「跟随主目标」时的哨兵值 */
const FOLLOW_MAIN = '__follow__';

export interface ConvertSplitInput {
  sourceGroupId: string;
  /** null = 跟随主目标 */
  targetSpaceId: string | null;
  name: string;
  icon: SpaceIcon | null;
  color: string;
}

export interface ConvertSaveInput {
  spaceId: string;
  spaceName: string;
  groupName: string;
  groupIcon: SpaceIcon | null;
  groupColor: string;
  /** null = 新建 Space，名字在 newSpaceName */
  targetSpaceId: string | null;
  newSpaceName: string;
  innerGroups: 'merge' | 'split';
  split?: ConvertSplitInput[];
}

interface Props {
  space: Space;
  spaces: Space[];
  /** 所有 Space 的分组（useSpaceData.allGroups） */
  groups: Group[];
  /** 从 Space 拖到 Space 时预选目标 Space */
  initialTargetSpaceId?: string;
  onClose(): void;
  onSave(input: ConvertSaveInput): Promise<boolean>;
}

interface SplitDraft {
  name: string;
  icon: SpaceIcon | null;
  color: string;
  targetSpaceId: string | null;
}

/**
 * 图标+颜色按钮：显示当前图标/颜色预览，点击弹出 Popover 里的 IconPicker。
 * 用于转分组对话框里的主分组卡片与每个拆分分组卡片。
 */
function IconTrigger({
  icon,
  color,
  label,
  onChange,
  allowNoIcon = true,
}: {
  icon: SpaceIcon | null;
  color: string;
  label: string;
  onChange(patch: { icon?: SpaceIcon | null; color?: string }): void;
  allowNoIcon?: boolean;
}) {
  const c = colorOf(color || SPACE_COLORS[0]);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          data-tip={t.convertEditIcon}
          title=""
          className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg outline-none transition-[background-color,box-shadow,transform] hover:ring-2 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95"
          style={{ background: c + '22' }}
        >
          {icon ? <SpaceIconView icon={icon} color={c} size={20} /> : <span className="size-3 rounded-full" style={{ background: c }} />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="bottom" sideOffset={6} collisionPadding={8} className="w-80 max-w-[calc(100vw_-_2rem)] p-2.5">
        <IconPicker icon={icon} color={c} onChange={onChange} allowNoIcon={allowNoIcon} listHeight="h-40" className="gap-2.5" />
      </PopoverContent>
    </Popover>
  );
}

/**
 * Space 转分组对话框：
 * - 主分组卡片：图标/颜色（Popover 里的 IconPicker）、名称、目标 Space（已有或新建）；
 * - 原 Space 里的普通分组：并入新分组，或拆成可编辑的卡片（名称/图标/颜色/放到哪个 Space）。
 * 临时区和默认分组的条目直接并入主分组（引擎处理）。
 */
export function ConvertSpaceDialog({ space, spaces, groups, initialTargetSpaceId, onClose, onSave }: Props) {
  const uid = useId();
  const others = spaces.filter((s) => s.id !== space.id);
  // 源普通分组按源显示顺序（custom 顺序）
  const sourceNormals = sortGroups(
    groups.filter((g) => g.spaceId === space.id && g.kind === 'normal'),
    'top',
    'custom',
  );
  const hasNormals = sourceNormals.length > 0;

  const defaultSplitDraft = (g: Group): SplitDraft => ({
    name: `${space.name}-${g.name}`,
    icon: g.icon ?? null,
    color: colorOf(g.color || SPACE_COLORS[0]),
    targetSpaceId: null,
  });

  // 初始主目标：拖拽预选的合法 Space > 只有一个 Space 时新建 > 不选（提交时校验）
  const [target, setTarget] = useState(() => {
    if (initialTargetSpaceId && others.some((s) => s.id === initialTargetSpaceId)) return initialTargetSpaceId;
    return others.length ? '' : NEW_SPACE;
  });
  const [groupName, setGroupName] = useState(space.name);
  const [groupIcon, setGroupIcon] = useState<SpaceIcon | null>(() => spaceIconOf(space));
  const [groupColor, setGroupColor] = useState(() => colorOf(space.color || SPACE_COLORS[0]));
  const [newSpaceName, setNewSpaceName] = useState('');
  const [innerGroups, setInnerGroups] = useState<'merge' | 'split'>('merge');
  const [splitDrafts, setSplitDrafts] = useState<Record<string, SplitDraft>>(() => Object.fromEntries(sourceNormals.map((g) => [g.id, defaultSplitDraft(g)])));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const draftOf = (g: Group): SplitDraft => splitDrafts[g.id] ?? defaultSplitDraft(g);
  const updateSplit = (g: Group, patch: Partial<SplitDraft>) => {
    setSplitDrafts((prev) => ({ ...prev, [g.id]: { ...(prev[g.id] ?? defaultSplitDraft(g)), ...patch } }));
    setErr('');
  };

  const stats = useLiveQuery(async () => {
    const list = await db.entries.where('spaceId').equals(space.id).toArray();
    let running = 0;
    let sleeping = 0;
    for (const e of list) {
      if (e.tabId !== NO_TAB) {
        if (e.discarded) sleeping++;
        else running++;
      }
    }
    return { total: list.length, running, sleeping };
  }, [space.id]) ?? { total: 0, running: 0, sleeping: 0 };

  const mainTargetSpace = target && target !== NEW_SPACE ? (spaces.find((s) => s.id === target) ?? null) : null;
  const newNameTrimmed = newSpaceName.trim();
  const mainTargetLabel = mainTargetSpace
    ? mainTargetSpace.name
    : target === NEW_SPACE
      ? newNameTrimmed
        ? t.convertNewSpaceNamed(newNameTrimmed)
        : t.convertNewSpaceShort
      : '';
  /** 拆分分组「跟随主目标」选项的文字：主目标为新建 Space 时显示「新建的…」 */
  const followLabel = mainTargetLabel ? `${t.convertFollowMain}（${mainTargetLabel}）` : t.convertFollowMain;

  const submit = async () => {
    if (saving) return;
    const name = groupName.trim();
    if (!name) {
      setErr(t.convertGroupNameRequired);
      return;
    }
    if (!target) {
      setErr(t.convertTargetRequired);
      return;
    }
    const newName = newSpaceName.trim();
    if (target === NEW_SPACE && !newName) {
      setErr(t.convertNewSpaceRequired);
      return;
    }
    const split =
      innerGroups === 'split' && hasNormals
        ? sourceNormals.map((g) => {
            const d = draftOf(g);
            return { sourceGroupId: g.id, targetSpaceId: d.targetSpaceId, name: d.name.trim(), icon: d.icon, color: d.color };
          })
        : undefined;
    if (split?.some((s) => !s.name)) {
      setErr(t.convertGroupNameRequired);
      return;
    }
    setSaving(true);
    try {
      const ok = await onSave({
        spaceId: space.id,
        spaceName: space.name,
        groupName: name,
        groupIcon,
        groupColor,
        targetSpaceId: target === NEW_SPACE ? null : target,
        newSpaceName: newName,
        innerGroups: hasNormals ? innerGroups : 'merge',
        ...(split ? { split } : {}),
      });
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  const innerOption = (value: 'merge' | 'split', title: string, desc: string) => {
    const on = innerGroups === value;
    return (
      <label
        key={value}
        className={cn(
          'flex cursor-pointer items-start gap-2 rounded-lg border p-2 transition-colors focus-within:ring-2 focus-within:ring-ring/50',
          on ? 'border-primary/60 bg-primary/10' : 'border-border bg-card hover:bg-muted',
        )}
      >
        <input
          type="radio"
          name="convert-inner"
          value={value}
          aria-label={title}
          checked={on}
          onChange={() => {
            setInnerGroups(value);
            setErr('');
          }}
          className="mt-0.5 size-3.5 shrink-0 cursor-pointer accent-primary"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium">{title}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{desc}</span>
        </span>
      </label>
    );
  };

  /** 目标 Space 下拉里的一个选项：图标 + 名字 */
  const spaceItem = (s: Space) => (
    <SelectItem key={s.id} value={s.id}>
      <span className="flex min-w-0 items-center gap-1.5">
        <SpaceIconView space={s} size={15} />
        <span className="truncate">{s.name}</span>
      </span>
    </SelectItem>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100vh_-_2rem)] gap-3.5 overflow-y-auto sm:max-w-xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t.convertSpaceTitle}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {/* 源 Space 摘要 */}
          <section aria-label={t.convertSourceLabel} className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-2.5">
            <div className="text-xs font-medium text-muted-foreground">{t.convertSourceLabel}</div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg" style={{ background: colorOf(space.color) + '22' }}>
                <SpaceIconView space={space} size={20} />
              </span>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium">{space.name}</div>
                <div className="text-xs text-muted-foreground">
                  {t.countTotal(stats.total)}
                  {stats.running > 0 ? ` · ${t.countRunning(stats.running)}` : ''}
                  {stats.sleeping > 0 ? ` · ${t.countSleeping(stats.sleeping)}` : ''}
                </div>
              </div>
            </div>
          </section>

          {/* 主分组卡片：图标/颜色、名称、目标 Space */}
          <section aria-label={t.convertMainGroupLabel} className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-2.5">
            <div className="text-xs font-medium text-muted-foreground">{t.convertMainGroupLabel}</div>
            <div className="flex items-center gap-2">
              <IconTrigger
                icon={groupIcon}
                color={groupColor}
                label={t.convertMainIconLabel}
                onChange={(p) => {
                  if (p.icon !== undefined) setGroupIcon(p.icon);
                  if (p.color !== undefined) setGroupColor(p.color);
                  setErr('');
                }}
              />
              <Input
                aria-label={t.convertGroupNameLabel}
                placeholder={t.convertGroupNameLabel}
                value={groupName}
                maxLength={60}
                onChange={(e) => {
                  setGroupName(e.target.value);
                  setErr('');
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <div id={`${uid}-target-label`} className="text-xs font-normal text-muted-foreground">
                {t.convertTargetLabel}
              </div>
              <Select
                value={target}
                onValueChange={(v) => {
                  setTarget(v);
                  setErr('');
                }}
              >
                <SelectTrigger className="w-full min-w-0" aria-label={t.convertTargetLabel} aria-labelledby={`${uid}-target-label`}>
                  <SelectValue placeholder={t.convertTargetLabel} />
                </SelectTrigger>
                <SelectContent position="popper" align="start" className="max-w-[min(20rem,80vw)]">
                  {others.map(spaceItem)}
                  <SelectItem value={NEW_SPACE}>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="truncate">{t.convertTargetNew}</span>
                    </span>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            {target === NEW_SPACE && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${uid}-new`} className="text-xs font-normal text-muted-foreground">
                  {t.convertNewSpaceName}
                </Label>
                <Input
                  id={`${uid}-new`}
                  autoFocus
                  aria-label={t.convertNewSpaceName}
                  placeholder={t.convertNewSpaceNamePlaceholder}
                  value={newSpaceName}
                  maxLength={40}
                  onChange={(e) => {
                    setNewSpaceName(e.target.value);
                    setErr('');
                  }}
                />
              </div>
            )}
            <p className="text-xs text-muted-foreground">{t.convertGroupDefaultHint}</p>
          </section>

          {/* 原 Space 里的分组处理 */}
          <div className="flex flex-col gap-2">
            <div className="text-xs font-normal text-muted-foreground">{t.convertInnerLabel}</div>
            {hasNormals ? (
              <>
                <div role="radiogroup" aria-label={t.convertInnerLabel} className="flex flex-col gap-1.5">
                  {innerOption('merge', t.convertInnerMerge, t.convertInnerMergeDesc)}
                  {innerOption('split', t.convertInnerSplit, t.convertInnerSplitDesc)}
                </div>
                {innerGroups === 'split' && (
                  <div className="flex flex-col gap-2">
                    {sourceNormals.map((g) => {
                      const d = draftOf(g);
                      return (
                        <div key={g.id} data-split-row={g.id} className="flex flex-col gap-1.5 rounded-lg border bg-card p-2">
                          <div className="text-[11px] font-medium text-muted-foreground">{t.convertSplitGroupSource(g.name)}</div>
                          <div className="flex items-center gap-2">
                            <IconTrigger
                              icon={d.icon}
                              color={d.color}
                              label={t.convertSplitIconLabel(g.name)}
                              onChange={(p) => {
                                if (p.icon !== undefined) updateSplit(g, { icon: p.icon });
                                if (p.color !== undefined) updateSplit(g, { color: p.color });
                              }}
                            />
                            <Input
                              aria-label={t.convertSplitNameLabel(g.name)}
                              placeholder={t.convertSplitNameLabel(g.name)}
                              value={d.name}
                              maxLength={60}
                              onChange={(e) => updateSplit(g, { name: e.target.value })}
                            />
                          </div>
                          <Select
                            value={d.targetSpaceId ?? FOLLOW_MAIN}
                            onValueChange={(v) => updateSplit(g, { targetSpaceId: v === FOLLOW_MAIN ? null : v })}
                          >
                            <SelectTrigger className="w-full min-w-0" aria-label={t.convertSplitSpaceLabel(g.name)}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent position="popper" align="start" className="max-w-[min(20rem,80vw)]">
                              <SelectItem value={FOLLOW_MAIN}>
                                <span className="flex min-w-0 items-center gap-1.5">
                                  {mainTargetSpace ? (
                                    <SpaceIconView space={mainTargetSpace} size={15} />
                                  ) : target === NEW_SPACE ? (
                                    <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                                  ) : (
                                    <FolderInput className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                                  )}
                                  <span className="truncate">{followLabel}</span>
                                </span>
                              </SelectItem>
                              {others.map(spaceItem)}
                            </SelectContent>
                          </Select>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <p className="rounded-lg border bg-muted/30 px-2.5 py-2 text-xs text-muted-foreground">{t.convertInnerEmpty}</p>
            )}
            <p className="text-xs text-muted-foreground">{t.convertNote}</p>
          </div>

          {err && (
            <div role="alert" className="-mt-1 text-xs text-destructive">
              {err}
            </div>
          )}

          {/* 内容在矮窗口里滚动时，按钮固定在底部 */}
          <DialogFooter className="sticky bottom-0 z-10 mt-1 bg-muted">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={saving}>
              {t.convertAction}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
