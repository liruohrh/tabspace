import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import { spring } from './springs';

/** 出现 / 消失时高度和透明度一起过渡的条带（多选操作条、提示条） */
export function Collapse({ show, children, className }: { show: boolean; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={spring.soft}
          className="overflow-hidden"
        >
          <div className={className}>{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
