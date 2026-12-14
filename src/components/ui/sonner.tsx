import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from 'lucide-react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';
import { useIsDark } from '@/hooks/useIsDark';
import { t, useLanguage } from '@/i18n';

// 原版用 next-themes 取主题；插件页面的主题由 src/theme 管理，这里直接读 <html class="dark">
const Toaster = ({ toastOptions, ...props }: ToasterProps) => {
  useLanguage();
  const dark = useIsDark();
  return (
    <Sonner
      theme={dark ? 'dark' : 'light'}
      className="toaster group"
      // 所有提示（撤销、错误、成功…）都带可见的关闭按钮；调用方仍可用 props 覆盖
      closeButton
      toastOptions={{ closeButtonAriaLabel: t.close, ...toastOptions }}
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': 'var(--radius)',
        } as React.CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster };
