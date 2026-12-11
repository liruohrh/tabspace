import gsap from 'gsap';

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * “收到了”的反馈：元素弹一下（弹性缓动），同时从元素中心扩散一圈同色光环后消失。
 * 用在条目被放进某个 Space 时的 Space 图标上。GSAP 时间线，不经过 React 状态。
 */
export function pulse(el: HTMLElement, color: string) {
  if (reduced()) return;
  const ring = document.createElement('span');
  Object.assign(ring.style, {
    position: 'absolute',
    inset: '0',
    borderRadius: 'inherit',
    boxShadow: `0 0 0 2px ${color}`,
    pointerEvents: 'none',
  });
  el.appendChild(ring);
  gsap
    .timeline({ onComplete: () => ring.remove() })
    .fromTo(el, { scale: 0.82 }, { scale: 1, duration: 0.7, ease: 'elastic.out(1.1, 0.4)', clearProps: 'transform' }, 0)
    .fromTo(ring, { scale: 1, opacity: 0.9 }, { scale: 1.7, opacity: 0, duration: 0.6, ease: 'power2.out' }, 0.05);
}

/** 让 Space 栏里某个 Space 的图标做 pulse（放下条目的地方和 Space 栏不在同一个组件里，用 DOM 事件传） */
export const SPACE_PULSE = 'tabspace:space-pulse';
export function pulseSpace(spaceId: string) {
  window.dispatchEvent(new CustomEvent(SPACE_PULSE, { detail: spaceId }));
}
