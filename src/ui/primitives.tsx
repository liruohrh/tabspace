import { clsx, type ClassValue } from 'clsx';
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { twMerge } from 'tailwind-merge';

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));

export function Button({ className, variant = 'default', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger' }) {
  return (
    <button
      {...p}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-50',
        variant === 'default' && 'border border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700',
        variant === 'primary' && 'bg-indigo-600 text-white hover:bg-indigo-500',
        variant === 'ghost' && 'hover:bg-zinc-100 dark:hover:bg-zinc-800',
        variant === 'danger' && 'bg-red-600 text-white hover:bg-red-500',
        className,
      )}
    />
  );
}

export function IconBtn({ className, title, ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...p}
      title={title}
      aria-label={title}
      className={cn(
        'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100',
        className,
      )}
    />
  );
}

export function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode }) {
  const closeRef = useLatest(onClose);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, closeRef]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-4 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
        {title && <div className="mb-3 text-sm font-semibold">{title}</div>}
        {children}
      </div>
    </div>
  );
}

export interface MenuItem {
  label: ReactNode;
  icon?: ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  submenu?: MenuItem[];
  separator?: boolean;
}

/** 右键 / 更多菜单，定位在 (x, y)，自动避开边缘 */
export function Menu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [sub, setSub] = useState<{ i: number; x: number; y: number } | null>(null);
  // 用 ref 持有 onClose，监听器只注册一次：否则父组件在同一次按键中重渲染会卸掉本监听器，导致 Esc 失效
  const closeRef = useLatest(onClose);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) });
  }, [x, y]);
  useEffect(() => {
    const close = () => closeRef.current();
    const down = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-menu]')) close();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', close);
    };
  }, [closeRef]);
  return (
    <>
      <div
        ref={ref}
        data-menu
        className="fixed z-50 min-w-44 max-w-64 rounded-lg border border-zinc-200 bg-white py-1 text-[13px] shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
        style={{ left: pos.x, top: pos.y }}
      >
        {items.map((it, i) =>
          it.separator ? (
            <div key={i} className="my-1 border-t border-zinc-200 dark:border-zinc-700" />
          ) : (
            <button
              key={i}
              disabled={it.disabled}
              className={cn(
                'flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800',
                it.danger && 'text-red-600 dark:text-red-400',
              )}
              onMouseEnter={(e) => {
                if (it.submenu) {
                  const r = e.currentTarget.getBoundingClientRect();
                  setSub({ i, x: r.right - 4, y: r.top });
                } else setSub(null);
              }}
              onClick={() => {
                if (it.submenu) return;
                it.onSelect?.();
                onClose();
              }}
            >
              <span className="flex w-4 justify-center text-zinc-500">{it.checked ? '✓' : it.icon}</span>
              <span className="flex-1 truncate">{it.label}</span>
              {it.submenu && <span className="text-zinc-400">›</span>}
            </button>
          ),
        )}
      </div>
      {sub && items[sub.i]?.submenu && <Menu x={sub.x} y={sub.y} items={items[sub.i].submenu!} onClose={onClose} />}
    </>
  );
}

/** 通过 Chrome 的 _favicon 服务取图标（对已关闭的条目也有效） */
export function Favicon({ url, className }: { url: string; className?: string }) {
  const [err, setErr] = useState(false);
  if (!url || err || !/^https?:|^file:/.test(url)) {
    return <span className={cn('inline-block h-4 w-4 shrink-0 rounded-sm bg-zinc-300 dark:bg-zinc-600', className)} />;
  }
  const src = `/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`;
  return <img src={src} onError={() => setErr(true)} className={cn('h-4 w-4 shrink-0', className)} alt="" draggable={false} />;
}

export function useLatest<T>(v: T) {
  const r = useRef(v);
  r.current = v;
  return r;
}
