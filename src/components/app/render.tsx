import { MotionConfig } from 'motion/react';
import { type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster } from '@/components/ui/sonner';
import { bootTheme } from '@/theme';
import { DialogHost } from './dialogs';
import { TipLayer } from './tip-layer';

/**
 * 各页面的入口：先同步应用缓存的主题（避免闪烁），再挂上公共的 Provider：
 * 动效配置（尊重系统的“减少动态效果”）、对话框服务、悬停提示、toast。
 */
export function renderPage(node: ReactNode, { scroll = false, toaster }: { scroll?: boolean; toaster?: Parameters<typeof Toaster>[0] } = {}) {
  bootTheme();
  if (scroll) {
    // 页面滚动交给 html；body 不能设成 auto，否则 body 会成为不滚动的滚动容器，里面的 sticky（设置页目录）会失效
    document.documentElement.style.overflow = 'auto';
    document.body.style.overflow = 'visible';
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <DialogHost>
          {node}
          <TipLayer />
          {/* 撤销提示要留够时间：6 秒（sonner 默认 4 秒） */}
          <Toaster duration={6000} {...toaster} />
        </DialogHost>
      </MotionConfig>
    </StrictMode>,
  );
}
