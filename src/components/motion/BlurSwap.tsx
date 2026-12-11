import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { ease } from './springs';

/**
 * 内容换了（key 变化）时，旧内容上移淡出、新内容从下方淡入。
 * 名字叫 BlurSwap 沿用 motion-craft-lab 的说法，但不动画 blur（太耗 GPU），只用位移 + 透明度。
 */
export function BlurSwap({ swapKey, children, className, y = 5 }: { swapKey: string | number; children: ReactNode; className?: string; y?: number }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span
        key={swapKey}
        initial={{ opacity: 0, y }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -y }}
        transition={{ duration: 0.2, ease: ease.out }}
        className={cn('inline-flex min-w-0 items-center', className)}
      >
        {children}
      </motion.span>
    </AnimatePresence>
  );
}
