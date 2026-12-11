import type { Transition } from 'motion/react';

/** 统一的弹簧参数：交互反馈都用弹簧（见 DESIGN.md「动效原则」） */
export const spring = {
  /** 小元素的位移、选中块滑动 */
  snappy: { type: 'spring', stiffness: 520, damping: 38, mass: 0.7 },
  /** 面板、条带的出现 */
  soft: { type: 'spring', stiffness: 380, damping: 34, mass: 0.9 },
  /** 数字滚动 */
  digit: { type: 'spring', stiffness: 500, damping: 36, mass: 0.72 },
} satisfies Record<string, Transition>;

export const ease = {
  out: [0.22, 1, 0.36, 1] as const,
};
