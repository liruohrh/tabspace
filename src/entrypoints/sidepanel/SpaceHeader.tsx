import { List, Menu as MenuIcon, Moon, Zap } from 'lucide-react';
import { IconButton } from '@/components/app/icon-button';
import { SpaceIconView } from '@/components/app/space-icon';
import { BlurSwap } from '@/components/motion/BlurSwap';
import type { Space } from '@/core/model';
import { t } from '@/i18n/zh';
import type { Counts } from './hooks/useSpaceData';
import { Stat } from './Stat';

/** Space 标题行：名称 + 统计（本 Space；悬停看全部 Space）+ 主菜单。双击编辑 Space */
export function SpaceHeader({
  space,
  showIcon,
  counts,
  allCounts,
  onEdit,
  onMenu,
}: {
  space: Space;
  /** 只有一个 Space 时顶部图标栏隐藏，才在这里显示图标 */
  showIcon: boolean;
  counts: Counts;
  allCounts: Counts;
  onEdit(): void;
  onMenu(e: React.MouseEvent): void;
}) {
  return (
    <div className="flex items-center gap-1.5 px-3 pt-2" onDoubleClick={onEdit}>
      <BlurSwap swapKey={space.id} className="min-w-0 gap-1.5">
        {showIcon && <SpaceIconView space={space} size={16} />}
        <span className="min-w-0 truncate text-sm font-semibold tracking-tight" style={{ color: space.color }} data-tip={t.editSpaceHint}>
          {space.name}
        </span>
        {space.keepAlive && <Zap size={12} className="shrink-0 text-warning" />}
      </BlurSwap>
      <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        <Stat icon={<List size={11} />} n={counts.total} tip={t.spaceCountTotal(counts.total, allCounts.total)} />
        <Stat icon={<span className="size-1.5 rounded-full bg-success" />} n={counts.running} tip={t.spaceCountRunning(counts.running, allCounts.running)} />
        <Stat icon={<Moon size={10} />} n={counts.sleeping} tip={t.spaceCountSleeping(counts.sleeping, allCounts.sleeping)} />
      </span>
      <IconButton label={t.mainMenu} size="icon-sm" onClick={onMenu}>
        <MenuIcon />
      </IconButton>
    </div>
  );
}
