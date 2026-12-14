import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { motion } from 'motion/react';
import { SegmentedTabs } from '@/components/motion/SegmentedTabs';
import { spring } from '@/components/motion/springs';
import type { Settings } from '@/core/settings';
import { t, useLanguage } from '@/i18n';
import { cn } from '@/lib/utils';
import { THEMES, changeTheme } from '@/theme';

/** 明暗切换：跟随系统 / 浅色 / 深色 */
export function ColorModeTabs({ value }: { value: Settings['colorMode'] }) {
  return (
    <SegmentedTabs
      value={value}
      onChange={(m) => {
        const el = document.activeElement?.getBoundingClientRect();
        changeTheme({ colorMode: m }, el && { x: el.left + el.width / 2, y: el.top + el.height / 2 });
      }}
      items={[
        { value: 'system', label: <><Monitor /> {t.colorMode.system}</> },
        { value: 'light', label: <><Sun /> {t.colorMode.light}</> },
        { value: 'dark', label: <><Moon /> {t.colorMode.dark}</> },
      ]}
    />
  );
}

/**
 * 配色主题卡片：每张卡片画一个迷你界面（左半浅色、右半深色），选中的卡片外圈是共享元素，切换时滑过去。
 */
export function ThemePicker({ value }: { value: Settings['theme'] }) {
  useLanguage();
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" role="radiogroup" aria-label={t.themePickerLabel}>
      {THEMES.map((th) => {
        const on = th.id === value;
        const [lb, la, db, da] = th.swatch;
        return (
          <motion.button
            key={th.id}
            role="radio"
            aria-checked={on}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.97 }}
            transition={spring.snappy}
            onClick={(e) => changeTheme({ theme: th.id }, { x: e.clientX, y: e.clientY })}
            className="group relative flex flex-col gap-2 rounded-xl p-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {on && <motion.span layoutId="theme-ring" transition={spring.snappy} className="absolute inset-0 rounded-xl ring-2 ring-primary" />}
            <span className="relative flex h-16 overflow-hidden rounded-lg ring-1 ring-foreground/10">
              {[
                [lb, la, 'oklch(0 0 0 / 0.08)'],
                [db, da, 'oklch(1 0 0 / 0.1)'],
              ].map(([bg, accent, line], i) => (
                <span key={i} className="flex flex-1 flex-col gap-1 p-1.5" style={{ background: bg }}>
                  <span className="h-1.5 w-8 rounded-full" style={{ background: accent }} />
                  <span className="h-1 w-full rounded-full" style={{ background: line }} />
                  <span className="h-1 w-3/4 rounded-full" style={{ background: line }} />
                  <span className="mt-auto h-2.5 w-full rounded" style={{ background: accent, opacity: 0.18 }} />
                </span>
              ))}
              {on && (
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={spring.snappy}
                  className="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-soft"
                >
                  <Check className="size-3" strokeWidth={3} />
                </motion.span>
              )}
            </span>
            <span className="relative px-0.5">
              <span className={cn('block text-[13px] font-medium', on && 'text-primary')}>{t.themes[th.id].name}</span>
              <span className="block text-[11px] text-muted-foreground">{t.themes[th.id].desc}</span>
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}
