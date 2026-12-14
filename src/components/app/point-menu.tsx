import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useLatest } from '@/hooks/useLatest';

export interface MenuItem {
  /** 菜单项文字；header 项可以不填 */
  label?: ReactNode;
  icon?: ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** 有值时是可勾选的项 */
  checked?: boolean;
  submenu?: MenuItem[];
  separator?: boolean;
  /** 子菜单里的分组标题：只展示，不参与选择 */
  header?: ReactNode;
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

/** 指针离开触发项后多久才收起子菜单：留够从触发项移进子菜单的时间（300~350ms） */
const SUB_CLOSE_DELAY_MS = 320;

/** 去掉开头、结尾和连续的分隔线 */
export function tidy(items: MenuItem[]) {
  const out = items.filter((x, i, a) => !(x.separator && (i === 0 || a[i - 1].separator)));
  while (out.at(-1)?.separator) out.pop();
  return out;
}

/** 关闭整个菜单：子菜单项选中后，外层菜单也要一起关掉（子菜单是独立的 portal） */
const CloseMenuContext = createContext<() => void>(() => {});

/**
 * 菜单之间（外层 ↔ 子菜单）的点击和聚焦不应该把外层关掉：子菜单是独立的 portal，
 * 选完子菜单项后再由 CloseMenuContext 一起关闭。
 */
function guardMenuEvent(event: Event) {
  if ((event.target as Element | null)?.closest?.('[data-menu]')) event.preventDefault();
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
    <CloseMenuContext.Provider value={close}>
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
          onPointerDownOutside={guardMenuEvent}
          onFocusOutside={guardMenuEvent}
        >
          <Items items={st.items} />
        </DropdownMenuContent>
      </DropdownMenu>
    </CloseMenuContext.Provider>
  );
  return { open, close, element };
}

function select(e: Event, it: MenuItem, closeAll: () => void) {
  if (tooSoon()) return e.preventDefault();
  it.onSelect?.();
  closeAll();
}

function Items({ items }: { items: MenuItem[] }) {
  const closeAll = useContext(CloseMenuContext);
  // 同一层菜单里同时只展开一个子菜单（和外层菜单的交互一致）
  const [openSub, setOpenSub] = useState<number | null>(null);

  return (
    <>
      {items.map((it, i) => {
        if (it.separator) return <DropdownMenuSeparator key={i} />;
        if (it.header !== undefined) {
          return (
            <DropdownMenuLabel key={i} className="flex items-center gap-1.5 select-none">
              {it.header}
            </DropdownMenuLabel>
          );
        }
        const body = (
          <>
            {it.icon ?? <span className="size-4 shrink-0" />}
            <span className="min-w-0 flex-1 truncate">{it.label}</span>
          </>
        );
        if (it.submenu) {
          return (
            <SubMenu key={i} item={it} body={body} open={openSub === i} onOpenChange={(o) => setOpenSub(o ? i : null)} closeAll={closeAll} />
          );
        }
        // 注意：不要在别的项上做“一移过去就立刻收起子菜单”，
        // 指针从触发项斜着移进子菜单时可能短暂经过相邻项，会把子菜单提前关掉；统一交给 pointerleave 的延迟。
        if (it.checked !== undefined) {
          return (
            <DropdownMenuCheckboxItem key={i} checked={it.checked} disabled={it.disabled} onSelect={(e) => select(e, it, closeAll)}>
              {body}
            </DropdownMenuCheckboxItem>
          );
        }
        return (
          <DropdownMenuItem key={i} variant={it.danger ? 'destructive' : 'default'} disabled={it.disabled} onSelect={(e) => select(e, it, closeAll)}>
            {body}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}

/**
 * 子菜单：Radix 的 SubContent 只能左右展开（side 写死成 right/left，类型里也不给传），侧边栏太窄会伸出屏幕，
 * 所以触发项继续用原生的 SubTrigger（悬停、键盘、焦点都由 Radix 管），内容改用一个独立的
 * DropdownMenu，锚点铺满触发项，side="bottom"：从下方展开，放不下时 Radix 自动翻到上方，
 * 太长时按可用高度滚动。
 */
function SubMenu({
  item,
  body,
  open,
  onOpenChange,
  closeAll,
}: {
  item: MenuItem;
  body: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  closeAll: () => void;
}) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const keyboardRef = useRef(false);
  const closeTimer = useRef<number | null>(null);
  const latestOpenChange = useLatest(onOpenChange);

  const cancelClose = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);
  // 指针从触发项移到下方/上方子菜单、或在两者之间短暂经过时留足时间，不要立刻收起
  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      latestOpenChange.current(false);
    }, SUB_CLOSE_DELAY_MS);
  }, [cancelClose, latestOpenChange]);
  useEffect(() => cancelClose, [cancelClose]);
  // 不管是哪边收起的，收起后下次悬停展开都按鼠标处理（不要沿用上次键盘展开的标记）
  useEffect(() => {
    if (!open) keyboardRef.current = false;
  }, [open]);

  const setOpen = useCallback(
    (o: boolean) => {
      if (!o) keyboardRef.current = false;
      latestOpenChange.current(o);
    },
    [latestOpenChange],
  );

  return (
    <DropdownMenuSub open={open} onOpenChange={setOpen}>
      <DropdownMenuSubTrigger
        ref={triggerRef}
        disabled={item.disabled}
        className="relative"
        onPointerEnter={cancelClose}
        onPointerLeave={scheduleClose}
        onPointerDown={() => {
          keyboardRef.current = false;
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || item.disabled) return;
          if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') keyboardRef.current = true;
          // 已经展开时再按 → 把焦点送进子菜单（原生 SubContent 不存在，Radix 没法自己聚焦）
          if (e.key === 'ArrowRight' && open) {
            e.preventDefault();
            contentRef.current?.focus({ preventScroll: true });
          }
        }}
      >
        {body}
        {/* 锚点铺满触发项：子菜单从下方弹出，放不下时 Radix 翻到上方（上下都贴齐触发项，不会盖住它） */}
        <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden className="pointer-events-none absolute inset-0" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            ref={contentRef}
            data-menu=""
            // 沿用子菜单的标记，方便样式和测试识别
            data-slot="dropdown-menu-sub-content"
            side="bottom"
            align="start"
            sideOffset={2}
            collisionPadding={6}
            className="max-h-[min(70vh,var(--radix-dropdown-menu-content-available-height))] w-auto max-w-72 min-w-40 overflow-x-hidden overflow-y-auto"
            onOpenAutoFocus={(event) => {
              // 悬停展开时不要抢焦点；键盘展开时把焦点放到子菜单上，方向键就能继续选
              event.preventDefault();
              if (keyboardRef.current) contentRef.current?.focus({ preventScroll: true });
            }}
            onPointerDownOutside={guardMenuEvent}
            onFocusOutside={guardMenuEvent}
            onPointerEnter={cancelClose}
            onPointerLeave={scheduleClose}
            onEscapeKeyDown={(event) => {
              // 和原生子菜单一致：在子菜单里按 Esc 关掉整个菜单
              event.preventDefault();
              keyboardRef.current = false;
              closeAll();
            }}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' || event.defaultPrevented) return;
              if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
              event.preventDefault();
              keyboardRef.current = true;
              setOpen(false);
              triggerRef.current?.focus();
            }}
          >
            <Items items={tidy(item.submenu ?? [])} />
          </DropdownMenuContent>
        </DropdownMenu>
      </DropdownMenuSubTrigger>
    </DropdownMenuSub>
  );
}
