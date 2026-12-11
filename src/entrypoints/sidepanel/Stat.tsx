import type { ReactNode } from 'react';
import { RollingNumber } from '@/components/motion/RollingNumber';
import { cn } from '@/lib/utils';

/** 数量：图标 + 逐位滚动的数字，悬停显示说明 */
export function Stat({ icon, n, tip, className }: { icon: ReactNode; n: number; tip: string; className?: string }) {
  return (
    <span data-tip={tip} className={cn('inline-flex items-center gap-0.5 font-normal tabular-nums', className)}>
      {icon}
      <RollingNumber value={n} />
    </span>
  );
}
