import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * 全局悬停提示：给元素加 data-tip="文字" 就有提示。
 * 用事件委托实现，长列表里每行的按钮不需要各自挂一个 Tooltip 组件。
 * 第一次悬停等 450ms；提示刚消失不久时移到别的按钮上立即显示（和系统菜单栏一样）。
 */
export function TipLayer() {
  const [tip, setTip] = useState<{ text: string; rect: DOMRect; id: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null);

  useEffect(() => {
    let cur: HTMLElement | null = null;
    let timer = 0;
    let warmUntil = 0;
    let n = 0;
    const hide = () => {
      clearTimeout(timer);
      if (cur) warmUntil = Date.now() + 400;
      cur = null;
      setTip(null);
    };
    const show = (el: HTMLElement) => {
      const text = el.dataset.tip;
      if (!text || !el.isConnected) return;
      setTip({ text, rect: el.getBoundingClientRect(), id: ++n });
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-tip]') ?? null;
      if (el === cur) return;
      clearTimeout(timer);
      if (!el) return hide();
      const warm = Date.now() < warmUntil || cur !== null;
      cur = el;
      setTip(null);
      timer = window.setTimeout(() => show(el), warm ? 0 : 450);
    };
    const focus = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (el.matches?.(':focus-visible') && el.dataset.tip) {
        cur = el;
        show(el);
      }
    };
    window.addEventListener('pointerover', over);
    window.addEventListener('pointerdown', hide, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    window.addEventListener('focusin', focus);
    window.addEventListener('focusout', hide);
    window.addEventListener('keydown', hide, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerover', over);
      window.removeEventListener('pointerdown', hide, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
      window.removeEventListener('focusin', focus);
      window.removeEventListener('focusout', hide);
      window.removeEventListener('keydown', hide, true);
    };
  }, []);

  // 量出提示框大小后定位：优先在上方，放不下放下方；水平方向不超出窗口
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!tip || !box) return setPos(null);
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const r = tip.rect;
    const below = r.top - h - 6 < 4;
    const x = Math.max(4, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 4));
    const y = below ? r.bottom + 6 : r.top - h - 6;
    setPos({ x, y, below });
  }, [tip]);

  return (
    <AnimatePresence>
      {tip && (
        <motion.div
          key={tip.id}
          ref={boxRef}
          role="tooltip"
          initial={{ opacity: 0, scale: 0.94, y: pos?.below ? -3 : 3 }}
          animate={pos ? { opacity: 1, scale: 1, y: 0 } : { opacity: 0 }}
          exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.08 } }}
          transition={{ type: 'spring', stiffness: 600, damping: 36 }}
          className="pointer-events-none fixed z-[100] max-w-64 rounded-md bg-foreground px-2 py-1 text-xs leading-snug text-background shadow-float"
          style={{ left: pos?.x ?? -9999, top: pos?.y ?? -9999, transformOrigin: pos?.below ? 'top center' : 'bottom center' }}
        >
          {tip.text}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
