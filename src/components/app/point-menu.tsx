import { type ReactNode, useCallback, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export interface MenuItem {
  label: ReactNode;
  icon?: ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** 有值时是可勾选的项 */
  checked?: boolean;
  submenu?: MenuItem[];
  separator?: boolean;
}

/** contextMenu：右键弹出的菜单（见下面的 GRACE_MS） */
export type MenuAnchor = { x: number; y: number; contextMenu?: boolean };

/**
 * Radix 菜单支持“按下拖到某项再松开”就选中。右键菜单在按下时就弹出，紧贴指针：
 * 按着右键手一抖再松开，会误选第一项。Radix 松开时直接调 click()，分不出是不是真点击，
 * 所以右键菜单刚弹出的一小段时间里不接受选择（人不可能这么快真的去点）。
 */
const GRACE_MS = 250;
let guardUntil = 0;
const tooSoon = () => Date.now() < guardUntil;

/** 去掉开头、结尾和连续的分隔线 */
export function tidy(items: MenuItem[]) {
  const out = items.filter((x, i, a) => !(x.separator && (i === 0 || a[i - 1].separator)));
  while (out.at(-1)?.separator) out.pop();
  return out;
}

/**
 * 在任意位置（鼠标右键处、按钮下方）弹出的菜单：数据驱动，菜单项是数组。
 * 用 shadcn 的 DropdownMenu，触发器是一个放在 (x, y) 的不可见的点；键盘导航、子菜单、避开边缘都由 Radix 处理。
 * 非模态：菜单开着时右键别的条目，会直接换成那个条目的菜单。
 */
export function usePointMenu() {
  const [st, setSt] = useState<{ id: number; at: MenuAnchor; items: MenuItem[]; open: boolean } | null>(null);
  const open = useCallback((at: MenuAnchor, items: MenuItem[]) => {
    guardUntil = at.contextMenu ? Date.now() + GRACE_MS : 0;
    setSt((s) => ({ id: (s?.id ?? 0) + 1, at, items: tidy(items), open: true }));
  }, []);
  const close = useCallback(() => setSt((s) => s && { ...s, open: false }), []);
  const element = st && (
    <DropdownMenu key={st.id} open={st.open} onOpenChange={(o) => !o && close()} modal={false}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: st.at.x, top: st.at.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        data-menu=""
        align="start"
        sideOffset={2}
        collisionPadding={6}
        className="w-auto max-w-72 min-w-44"
        // 菜单项可能打开对话框：关闭菜单时不要把焦点抢回触发点
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <Items items={st.items} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return { open, close, element };
}

function select(e: Event, it: MenuItem) {
  if (tooSoon()) return e.preventDefault();
  it.onSelect?.();
}

function Items({ items }: { items: MenuItem[] }) {
  return items.map((it, i) => {
    if (it.separator) return <DropdownMenuSeparator key={i} />;
    const body = (
      <>
        {it.icon ?? <span className="size-4 shrink-0" />}
        <span className="min-w-0 flex-1 truncate">{it.label}</span>
      </>
    );
    if (it.submenu)
      return (
        <DropdownMenuSub key={i}>
          <DropdownMenuSubTrigger disabled={it.disabled}>{body}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent data-menu="" className="max-w-72 min-w-40">
            <Items items={tidy(it.submenu)} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      );
    if (it.checked !== undefined)
      return (
        <DropdownMenuCheckboxItem key={i} checked={it.checked} disabled={it.disabled} onSelect={(e) => select(e, it)}>
          {body}
        </DropdownMenuCheckboxItem>
      );
    return (
      <DropdownMenuItem key={i} variant={it.danger ? 'destructive' : 'default'} disabled={it.disabled} onSelect={(e) => select(e, it)}>
        {body}
      </DropdownMenuItem>
    );
  });
}
