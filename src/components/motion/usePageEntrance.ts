import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import type { RefObject } from 'react';

gsap.registerPlugin(useGSAP);

/**
 * 页面入场：容器里带 data-enter 的元素依次从下方淡入（GSAP 时间线）。
 * 用户要求减少动态效果时不做。deps 变化时（例如切换标签页）重新播放。
 */
export function usePageEntrance(scope: RefObject<HTMLElement | null>, deps: unknown[] = []) {
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        // 页面读完数据前可能还渲染成 null，此时 scope 没有挂上；继续选元素会让 GSAP 报 Invalid scope
        if (!scope.current) return;
        const items = gsap.utils.toArray<HTMLElement>('[data-enter]');
        if (!items.length) return;
        gsap.from(items, { y: 14, opacity: 0, duration: 0.55, ease: 'power3.out', stagger: 0.05, clearProps: 'transform,opacity' });
      });
      return () => mm.revert();
    },
    { scope, dependencies: deps, revertOnUpdate: true },
  );
}
