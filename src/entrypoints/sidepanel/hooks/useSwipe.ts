import { useRef } from 'react';

/** 触控板左右滑动：累计横向位移超过阈值时触发一次，之后短暂锁定，避免一次手势切好几下 */
export function useSwipe(onSwipe: (dir: 1 | -1) => void) {
  const st = useRef({ acc: 0, lock: 0 });
  return (e: React.WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.5) return;
    const now = Date.now();
    if (now < st.current.lock) return;
    st.current.acc += e.deltaX;
    if (Math.abs(st.current.acc) > 150) {
      const dir = st.current.acc > 0 ? 1 : -1;
      st.current = { acc: 0, lock: now + 700 };
      onSwipe(dir);
    }
  };
}
