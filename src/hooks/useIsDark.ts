import { useSyncExternalStore } from 'react';

/** 页面当前是否是深色（读 <html class="dark">，主题切换时更新） */
export function useIsDark() {
  return useSyncExternalStore(
    (cb) => {
      const mo = new MutationObserver(cb);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
      return () => mo.disconnect();
    },
    () => document.documentElement.classList.contains('dark'),
  );
}
