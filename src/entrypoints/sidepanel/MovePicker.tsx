import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SpaceIconView } from '@/components/app/space-icon';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import type { Group, Space } from '@/core/model';
import { sortGroups } from '@/core/order';
import { t, useLanguage } from '@/i18n';
import { cn } from '@/lib/utils';

export interface MovePickerProps {
  /** 要移动的条目 id（由 App 的 onMove 使用；选择器本身只负责选目标） */
  ids: string[];
  /** 已按显示顺序排好的所有 Space */
  spaces: Space[];
  /** 所有分组（useSpaceData.allGroups） */
  groups: Group[];
  currentSpaceId: string;
  anchor: { x: number; y: number };
  onClose(): void;
  /** 有 groupId = 移到该分组；只有 spaceId = 移到该 Space（旧「移到 Space」语义） */
  onMove(target: { spaceId: string; groupId?: string }): void;
}

type Option = { kind: 'space'; space: Space } | { kind: 'group'; space: Space; group: Group };

interface Section {
  space: Space;
  current: boolean;
  /** 过滤后要显示的分组（不含临时区） */
  groups: Group[];
  /** 这个 Space 行在扁平可选项里的下标；当前 Space 只做标题，不可选（null） */
  spaceOptionIndex: number | null;
  /** 第一个分组在扁平可选项里的下标 */
  groupBase: number;
}

const groupLabel = (g: Group) => (g.kind === 'default' ? t.default : g.name);

/**
 * 「移动…」选择器：一个带搜索的 Popover，列出所有 Space 及其分组。
 * - 其他 Space 的 Space 行：点击 = 移到这个 Space（临时条目进临时区，其余进默认分组）；
 * - 分组行（当前 Space 和其他 Space 都有）：点击 = 移到该分组；
 * - 当前 Space 的 Space 行只作为标题/当前标记，不可选。
 * 键盘 ↑↓ 移动高亮，Enter 选中；鼠标悬停也会高亮；Esc / 点外部由 Popover 关闭。
 * 组件不直接调用后台命令，由 App 通过 onMove 处理。
 */
export function MovePicker({ spaces, groups, currentSpaceId, anchor, onClose, onMove }: MovePickerProps) {
  const lang = useLanguage();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const optionEls = useRef<(HTMLButtonElement | null)[]>([]);

  const { options, sections } = useMemo(() => {
    const key = q.trim().toLowerCase();
    // 每个 Space 的非临时分组，按侧边栏里的默认显示顺序（默认分组在前，普通分组按 order）
    const bySpace = new Map<string, Group[]>();
    for (const g of groups) {
      if (g.kind === 'temp') continue;
      const list = bySpace.get(g.spaceId);
      if (list) list.push(g);
      else bySpace.set(g.spaceId, [g]);
    }
    const opts: Option[] = [];
    const secs: Section[] = [];
    for (const s of spaces) {
      const all = sortGroups(bySpace.get(s.id) ?? [], 'top', 'custom');
      const spaceHit = !key || s.name.toLowerCase().includes(key);
      // Space 名命中 → 保留整个 Space 和它的全部分组；否则只留名称/「默认」命中的分组
      const shown = spaceHit ? all : all.filter((g) => groupLabel(g).toLowerCase().includes(key));
      if (!spaceHit && shown.length === 0) continue;
      const current = s.id === currentSpaceId;
      let spaceOptionIndex: number | null = null;
      if (!current) {
        spaceOptionIndex = opts.length;
        opts.push({ kind: 'space', space: s });
      }
      const groupBase = opts.length;
      for (const g of shown) opts.push({ kind: 'group', space: s, group: g });
      secs.push({ space: s, current, groups: shown, spaceOptionIndex, groupBase });
    }
    return { options: opts, sections: secs };
  }, [spaces, groups, currentSpaceId, q, lang]);

  const activeIndex = options.length ? Math.min(active, options.length - 1) : -1;

  // 列表项变少时把高亮收回到范围内
  useEffect(() => {
    if (options.length === 0) {
      if (active !== 0) setActive(0);
    } else if (active > options.length - 1) {
      setActive(options.length - 1);
    }
  }, [active, options.length]);

  // 搜索词变了回到列表顶部
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [q]);

  // 键盘移动高亮时，把当前项滚进可见范围（effect 用块语句，不要把 scrollIntoView 的 Promise 当清理函数返回）
  useEffect(() => {
    if (activeIndex < 0) return;
    const el = optionEls.current[activeIndex];
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, options.length]);

  const choose = (opt: Option) => {
    onClose();
    if (opt.kind === 'space') onMove({ spaceId: opt.space.id });
    else onMove({ spaceId: opt.group.spaceId, groupId: opt.group.id });
  };

  const pickActive = () => {
    if (activeIndex >= 0) choose(options[activeIndex]);
  };

  const move = (delta: number) => {
    if (!options.length) return;
    setActive((a) => {
      const cur = Math.min(Math.max(a, 0), options.length - 1);
      return (cur + delta + options.length) % options.length;
    });
  };

  const hover = (idx: number) => () => {
    if (activeIndex !== idx) setActive(idx);
  };

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {/* Popover 锚定在右键 / 多选条按钮的位置；0 尺寸的定位点，方向由 Popper 的 side 决定 */}
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: anchor.x, top: anchor.y }} />
      </PopoverAnchor>
      <PopoverContent
        aria-label={t.move}
        side="bottom"
        align="start"
        sideOffset={4}
        collisionPadding={6}
        className="flex max-h-[min(78vh,var(--radix-popover-content-available-height,70vh))] w-72 max-w-[calc(100vw-12px)] flex-col overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <div data-move-picker="" className="flex min-h-0 flex-col">
          {/* 搜索框：点图标/留白不要抢走输入框焦点（否则 Popover 会当成失焦关掉） */}
          <div
            className="flex shrink-0 items-center gap-1.5 border-b border-border px-2.5 py-2"
            onMouseDown={(event) => {
              if (event.target !== inputRef.current) event.preventDefault();
            }}
          >
            <Search size={13} aria-hidden className="shrink-0 text-muted-foreground" />
            <input
              ref={inputRef}
              autoFocus
              aria-label={t.movePickerSearchLabel}
              placeholder={t.movePickerPlaceholder}
              value={q}
              onChange={(event) => {
                setQ(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  move(1);
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  move(-1);
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  pickActive();
                }
              }}
              autoComplete="off"
              spellCheck={false}
              className="h-6 min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>

          <div ref={listRef} className="min-h-0 max-h-72 flex-1 overflow-y-auto p-1.5">
            {sections.length === 0 ? (
              <div className="px-2 py-4 text-center text-xs text-muted-foreground" onMouseDown={(event) => event.preventDefault()}>
                {t.movePickerEmpty}
              </div>
            ) : (
              sections.map((sec, si) => {
                const spaceIdx = sec.spaceOptionIndex;
                const spaceActive = spaceIdx !== null && activeIndex === spaceIdx;
                return (
                  <div key={sec.space.id}>
                    {si > 0 && <Separator className="my-1" onMouseDown={(event) => event.preventDefault()} />}

                    {sec.current ? (
                      // 当前 Space：只做标题/当前标记，不可选；点它不要抢走输入框焦点
                      <div
                        data-move-kind="space"
                        data-space-id={sec.space.id}
                        aria-disabled="true"
                        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px]"
                        onMouseDown={(event) => event.preventDefault()}
                      >
                        <SpaceIconView space={sec.space} size={16} />
                        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{sec.space.name}</span>
                        <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{t.movePickerCurrent}</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        ref={(el) => {
                          optionEls.current[spaceIdx!] = el;
                        }}
                        data-move-option=""
                        data-move-kind="space"
                        data-space-id={sec.space.id}
                        aria-selected={spaceActive}
                        tabIndex={-1}
                        onMouseMove={hover(spaceIdx!)}
                        onClick={() => choose({ kind: 'space', space: sec.space })}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] outline-none select-none transition-colors',
                          spaceActive ? 'bg-accent font-medium text-accent-foreground' : 'text-foreground',
                        )}
                      >
                        <SpaceIconView space={sec.space} size={16} />
                        <span className="min-w-0 flex-1 truncate">{sec.space.name}</span>
                        <span className={cn('shrink-0 text-[11px]', spaceActive ? 'text-accent-foreground/80' : 'text-muted-foreground')}>
                          {t.movePickerSpaceHint}
                        </span>
                      </button>
                    )}

                    {sec.groups.map((g, j) => {
                      const idx = sec.groupBase + j;
                      const isActive = activeIndex === idx;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          ref={(el) => {
                            optionEls.current[idx] = el;
                          }}
                          data-move-option=""
                          data-move-kind="group"
                          data-space-id={sec.space.id}
                          data-group-id={g.id}
                          aria-selected={isActive}
                          tabIndex={-1}
                          onMouseMove={hover(idx)}
                          onClick={() => choose({ kind: 'group', space: sec.space, group: g })}
                          className={cn(
                            'flex w-full items-center gap-2 rounded-md py-1.5 pr-2 pl-7 text-left text-[13px] outline-none select-none transition-colors',
                            isActive ? 'bg-accent font-medium text-accent-foreground' : 'text-foreground',
                          )}
                        >
                          {g.kind === 'default' ? (
                            <span className="size-4 shrink-0" aria-hidden />
                          ) : g.icon ? (
                            <span className="flex size-4 shrink-0 items-center justify-center">
                              <SpaceIconView icon={g.icon} color={g.color} size={14} />
                            </span>
                          ) : (
                            <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden>
                              <span className="size-2 rounded-full" style={{ background: g.color }} />
                            </span>
                          )}
                          <span className="min-w-0 flex-1 truncate">{groupLabel(g)}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
