import { AnimatePresence, motion } from 'motion/react';
import { useRef } from 'react';
import { cn } from '@/lib/utils';
import { spring } from './springs';

/**
 * 逐位滚动的数字（里程表）：变大时新数字从下往上滚入，变小时反过来。
 * 每一位按“从右数第几位”作 key，位数变化时个位不跳；每位记一个递增的版本号，
 * 快速连续变化时不会和还在退场的同一数字撞 key（参考 motion-craft-lab 的 RollingNumber）。
 */
export function RollingNumber({ value, className }: { value: number; className?: string }) {
  const prev = useRef(value);
  const dir = useRef<1 | -1>(1);
  if (value !== prev.current) {
    dir.current = value > prev.current ? 1 : -1;
    prev.current = value;
  }
  const revs = useRef<Record<string, { ch: string; rev: number }>>({});
  const chars = Array.from(String(value));
  const d = dir.current;
  return (
    <span className={cn('inline-flex tabular-nums', className)} aria-label={String(value)}>
      {chars.map((ch, i) => {
        const slot = `p${chars.length - 1 - i}`;
        const r = revs.current[slot];
        let rev = r?.rev ?? 0;
        if (!r) revs.current[slot] = { ch, rev };
        else if (r.ch !== ch) revs.current[slot] = { ch, rev: ++rev };
        return (
          <span key={slot} className="relative inline-flex overflow-hidden" aria-hidden>
            <span className="invisible">{ch}</span>
            <AnimatePresence initial={false}>
              <motion.span
                key={`${ch}-${rev}`}
                initial={{ y: `${d * 100}%`, opacity: 0 }}
                animate={{ y: '0%', opacity: 1 }}
                exit={{ y: `${d * -100}%`, opacity: 0 }}
                transition={spring.digit}
                className="absolute inset-0 inline-flex items-center justify-center"
              >
                {ch}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
}
