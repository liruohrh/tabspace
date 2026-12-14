import { ChevronsDownUp, ChevronsUpDown, Eye, EyeOff, LocateFixed, Search, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { forwardRef } from 'react';
import { IconButton } from '@/components/app/icon-button';
import { Kbd } from '@/components/ui/kbd';
import { t } from '@/i18n/zh';

interface Props {
  query: string;
  onQuery(q: string): void;
  /** 搜索框里的方向键 / 回车 / Esc */
  onKey(e: React.KeyboardEvent<HTMLInputElement>): void;
  anyExpanded: boolean;
  onToggleAll(): void;
  onlyOpen: boolean;
  onToggleOnlyOpen(): void;
  /** 定位当前标签页：切到它所在的 Space、展开分组并滚动到条目 */
  onLocate(): void;
}

/** 搜索栏 + 「全部收起 / 展开」「只看已打开」 */
export const SearchBar = forwardRef<HTMLInputElement, Props>(function SearchBar(p, ref) {
  return (
    <div className="flex items-center gap-1 px-2 pt-2">
      <label className="group/s flex h-8 flex-1 items-center gap-1.5 rounded-lg border border-input bg-card px-2 shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 dark:bg-input/30">
        <Search size={14} className="shrink-0 text-muted-foreground transition-colors group-focus-within/s:text-primary" />
        <input
          ref={ref}
          value={p.query}
          placeholder={t.search}
          onChange={(e) => p.onQuery(e.target.value)}
          onKeyDown={p.onKey}
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
        />
        <AnimatePresence initial={false} mode="popLayout">
          {p.query ? (
            <motion.button
              key="clear"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              onClick={() => p.onQuery('')}
              className="rounded text-muted-foreground hover:text-foreground"
              aria-label={t.clearSearch}
            >
              <X size={14} />
            </motion.button>
          ) : (
            <motion.span key="kbd" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="group-focus-within/s:hidden">
              <Kbd>/</Kbd>
            </motion.span>
          )}
        </AnimatePresence>
      </label>
      <IconButton label={p.anyExpanded ? t.collapseAll : t.expandAll} size="icon-sm" onClick={p.onToggleAll}>
        {p.anyExpanded ? <ChevronsDownUp /> : <ChevronsUpDown />}
      </IconButton>
      <IconButton label={p.onlyOpen ? t.showAll : t.onlyOpen} size="icon-sm" active={p.onlyOpen} onClick={p.onToggleOnlyOpen}>
        {p.onlyOpen ? <EyeOff /> : <Eye />}
      </IconButton>
      <IconButton label={t.locateCurrentTab} size="icon-sm" onClick={p.onLocate}>
        <LocateFixed />
      </IconButton>
    </div>
  );
});
