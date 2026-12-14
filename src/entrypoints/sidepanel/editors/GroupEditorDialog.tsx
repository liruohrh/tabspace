import { ArrowRight, Lock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SPACE_COLORS, SpaceIconView } from '@/components/app/space-icon';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { colorOf, pickColor, pickIcon } from '@/core/autoStyle';
import type { Group, Space, SpaceIcon } from '@/core/model';
import { t } from '@/i18n/zh';
import { IconFields, type IconDraft } from '../IconEditor';

/** 打开分组编辑对话框时传的东西：null = 新建（当前 Space），否则编辑已有分组 */
export interface GroupEditorState {
  group: Group | null;
}

export interface GroupSaveInput {
  group: Group | null;
  name: string;
  icon: SpaceIcon | null;
  color: string;
  targetSpaceId: string;
}

interface Props {
  state: GroupEditorState;
  spaces: Space[];
  /** 所有 Space 的分组（useSpaceData.allGroups） */
  groups: Group[];
  /** 当前视图的 Space */
  currentSpaceId: string;
  onClose(): void;
  onSave(input: GroupSaveInput): Promise<boolean>;
}

/**
 * 分组编辑对话框：名称 / 图标 / 颜色，普通分组还能移动到其他 Space。
 * 新建时只在当前 Space 建分组，图标和颜色自动挑得和本 Space 其他分组不重复。
 * 临时区、默认分组的名字固定、不能移动。
 */
export function GroupEditorDialog({ state, spaces, groups, currentSpaceId, onClose, onSave }: Props) {
  const g = state.group;
  const scopeSpaceId = g ? g.spaceId : currentSpaceId;
  const currentSpace = spaces.find((s) => s.id === scopeSpaceId) ?? spaces.find((s) => s.id === currentSpaceId) ?? spaces[0];
  const scopeGroups = useMemo(() => groups.filter((x) => x.spaceId === scopeSpaceId), [groups, scopeSpaceId]);

  const [draft, setDraft] = useState<IconDraft>(() =>
    g
      ? {
          name: g.kind === 'temp' ? t.temp : g.kind === 'default' ? t.default : g.name,
          icon: g.icon ?? null,
          color: colorOf(g.color || SPACE_COLORS[0]),
        }
      : {
          name: '',
          icon: pickIcon('lucide', '', scopeGroups.map((x) => x.icon)),
          color: pickColor(scopeGroups.map((x) => x.color)),
        },
  );
  const autoIcon = useMemo(
    () => (g ? undefined : (name: string) => pickIcon('lucide', name, scopeGroups.map((x) => x.icon))),
    [g, scopeGroups],
  );
  const [targetSpaceId, setTargetSpaceId] = useState(scopeSpaceId);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const nameEditable = !g || g.kind === 'normal';
  const canMove = g?.kind === 'normal';
  const targetSpace = spaces.find((s) => s.id === targetSpaceId) ?? currentSpace;

  const submit = async () => {
    if (saving) return;
    const name = draft.name.trim();
    if (nameEditable && !name) {
      setErr(t.nameRequired);
      return;
    }
    setSaving(true);
    try {
      const ok = await onSave({
        group: g,
        name,
        icon: draft.icon,
        color: draft.color,
        targetSpaceId: canMove ? targetSpaceId : scopeSpaceId,
      });
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100vh_-_2rem)] gap-3.5 overflow-y-auto sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{g ? (g.kind === 'normal' ? t.editGroupTitle : t.editGroupFixed) : t.newGroup}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <IconFields
            value={draft}
            onChange={(p) => {
              setDraft((d) => ({ ...d, ...p }));
              if (p.name !== undefined) setErr('');
            }}
            nameEditable={nameEditable}
            allowNoIcon
            autoIcon={autoIcon}
            error={err}
            gridCols="grid-cols-10"
          />

          {g && (
            <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-2.5">
              <div className="text-xs font-medium text-muted-foreground">{t.groupEditorMoveLabel}</div>
              {canMove ? (
                <>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                    <div className="min-w-0 rounded-lg border bg-card p-2">
                      <div className="mb-1 text-[11px] text-muted-foreground">{t.entryEditorCurrent}</div>
                      <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium">
                        {currentSpace && <SpaceIconView space={currentSpace} size={16} />}
                        <span className="truncate">{currentSpace?.name ?? '—'}</span>
                      </div>
                    </div>
                    <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="min-w-0 rounded-lg border bg-card p-2">
                      <div className="mb-1 text-[11px] text-muted-foreground">{t.entryEditorTarget}</div>
                      <Select
                        value={targetSpace?.id ?? ''}
                        onValueChange={(v) => {
                          setTargetSpaceId(v);
                          setErr('');
                        }}
                      >
                        <SelectTrigger className="w-full min-w-0" aria-label={t.groupEditorMoveLabel}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper" align="start" className="max-w-[min(18rem,80vw)]">
                          {spaces.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              <span className="flex min-w-0 items-center gap-1.5">
                                <SpaceIconView space={s} size={15} />
                                <span className="truncate">{s.name}</span>
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">{t.groupEditorMoveHint}</p>
                </>
              ) : (
                <>
                  <div className="flex min-w-0 items-center gap-1.5 rounded-lg border bg-card px-2.5 py-2 text-[13px] font-medium">
                    {currentSpace && <SpaceIconView space={currentSpace} size={16} />}
                    <span className="truncate">{currentSpace?.name ?? '—'}</span>
                    <Lock className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  </div>
                  <p className="text-xs text-muted-foreground">{t.groupEditorFixedMove}</p>
                </>
              )}
            </div>
          )}

          {/* 内容在矮窗口里滚动时，按钮固定在底部 */}
          <DialogFooter className="sticky bottom-0 z-10 mt-1 bg-muted">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={saving}>
              {t.ok}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
