import { LayoutGroup, motion } from 'motion/react';
import { Tabs as TabsPrimitive } from 'radix-ui';
import { type ReactNode, useId } from 'react';
import { cn } from '@/lib/utils';
import { spring } from './springs';

export interface SegmentItem<T extends string> {
  value: T;
  label: ReactNode;
}

/**
 * 分段式标签：选中块是共享元素（layoutId），切换时滑到新位置（参考 motion-craft-lab 的 layoutId tab pill）。
 * 基于 Radix Tabs 的 List / Trigger，键盘左右键切换、role="tab" 等无障碍语义都保留。
 * value 不属于任何一项时（例如图标编辑器正在显示搜索结果）没有选中块。
 */
export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  className,
  size = 'sm',
}: {
  items: SegmentItem<T>[];
  value: T | '';
  onChange(v: T): void;
  className?: string;
  size?: 'sm' | 'md';
}) {
  const id = useId();
  return (
    // manual：只在点击 / 回车时切换。automatic 下焦点一移到标签上就切换，从搜索框按 Tab 会把图标搜索清掉
    <TabsPrimitive.Root value={value} onValueChange={(v) => onChange(v as T)} activationMode="manual" className={className}>
      <LayoutGroup id={id}>
        <TabsPrimitive.List className={cn('inline-flex items-center rounded-lg bg-muted p-[3px] text-muted-foreground', size === 'sm' ? 'h-8' : 'h-9')}>
          {items.map((it) => (
            <TabsPrimitive.Trigger
              key={it.value}
              value={it.value}
              className={cn(
                'relative isolate inline-flex h-full items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[state=active]:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0',
                size === 'sm' ? 'px-2.5 text-xs' : 'px-3 text-[13px]',
              )}
            >
              {value === it.value && (
                <motion.span layoutId="pill" transition={spring.snappy} className="absolute inset-0 -z-10 rounded-md bg-background shadow-sm ring-1 ring-foreground/5 dark:bg-input/50" />
              )}
              {it.label}
            </TabsPrimitive.Trigger>
          ))}
        </TabsPrimitive.List>
      </LayoutGroup>
    </TabsPrimitive.Root>
  );
}
