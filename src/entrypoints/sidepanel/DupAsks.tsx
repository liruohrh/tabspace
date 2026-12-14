import { Copy, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { IconButton } from '@/components/app/icon-button';
import { spring } from '@/components/motion/springs';
import { Button } from '@/components/ui/button';
import { call } from '@/core/messages';
import type { Ask } from '@/core/model';
import { t } from '@/i18n/zh';

/** 打开了已存在的网址：在底部逐条提示，选择跳到已有条目或保留两个 */
export function DupAsks({ asks, windowId }: { asks: Ask[]; windowId: number }) {
  return (
    <div className="pointer-events-none absolute inset-x-2 bottom-3 z-40 flex flex-col gap-2">
      <AnimatePresence initial={false}>
        {asks.slice(0, 2).map((a) => (
          <motion.div
            key={a.id}
            layout
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={spring.soft}
            className="pointer-events-auto flex items-center gap-2 rounded-xl border border-warning/30 bg-popover py-1.5 pr-1.5 pl-3 text-[13px] text-popover-foreground shadow-float"
          >
            <Copy size={14} className="shrink-0 text-warning" />
            <span className="min-w-0 flex-1">{t.dupExists}</span>
            <Button size="xs" onClick={() => void call('resolveDuplicateAsk', a.id, 'jump', windowId)}>
              {t.dupJump}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => void call('resolveDuplicateAsk', a.id, 'keep', windowId)}>
              {t.dupKeep}
            </Button>
            {/* 关掉这条提示 = 保留两个：引擎会删除询问，两个条目都留着 */}
            <IconButton label={t.close} className="-mr-0.5 size-5 shrink-0" onClick={() => void call('resolveDuplicateAsk', a.id, 'keep', windowId)}>
              <X size={12} />
            </IconButton>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
