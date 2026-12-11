import type { ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * 只有图标的按钮。label 同时作为无障碍名称和悬停提示（由全局 TipLayer 显示，不用每个按钮一个 Tooltip）。
 * active：开关类按钮处于打开状态（强调色）。
 */
export function IconButton({
  label,
  active,
  className,
  size = 'icon-xs',
  ...p
}: Omit<ComponentProps<typeof Button>, 'size'> & { label: string; active?: boolean; size?: 'icon-xs' | 'icon-sm' | 'icon' }) {
  return (
    <Button
      variant="ghost"
      size={size}
      aria-label={label}
      aria-pressed={active}
      data-tip={label}
      // 空 title：不继承外层（例如条目行）的原生提示，免得和 TipLayer 的提示叠在一起
      title=""
      className={cn('text-muted-foreground hover:text-foreground', active && 'text-primary hover:text-primary', className)}
      {...p}
    />
  );
}
