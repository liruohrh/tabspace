import { useEffect } from 'react';
import { useLatest } from '@/hooks/useLatest';

/**
 * 侧边栏的全局按键：Alt+1~9 切换 Space；/ 聚焦搜索；Esc 清空选择；Delete / Backspace 移除选中的条目。
 * 回调用 useLatest 持有，监听器只注册一次（见 AGENTS.md：真实按键之间父组件重渲染会把监听器卸掉）。
 */
export function useHotkeys(h: { switchTo(i: number): void; focusSearch(): void; hasSelection: boolean; clearSelection(): void; removeSelection(): void }) {
  const ref = useLatest(h);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const inInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
      // 菜单、对话框开着时不处理
      if (document.querySelector('[role="menu"], [role="dialog"]')) return;
      const x = ref.current;
      if (e.altKey && /^[1-9]$/.test(e.key)) {
        x.switchTo(Number(e.key) - 1);
        e.preventDefault();
      } else if (inInput) {
        return;
      } else if (e.key === 'Escape' && x.hasSelection) {
        x.clearSelection();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && x.hasSelection) {
        x.removeSelection();
      } else if (e.key === '/') {
        e.preventDefault();
        x.focusSearch();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [ref]);
}
