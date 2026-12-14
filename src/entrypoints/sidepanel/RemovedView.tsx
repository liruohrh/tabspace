import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, History, RotateCcw, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Favicon } from '@/components/app/favicon';
import { IconButton } from '@/components/app/icon-button';
import { spring } from '@/components/motion/springs';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { db } from '@/core/db';
import { call } from '@/core/messages';
import { t } from '@/i18n';

function ago(ts: number) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return t.ago.justNow;
  if (m < 60) return t.ago.minutes(m);
  const h = Math.round(m / 60);
  if (h < 24) return t.ago.hours(h);
  return t.ago.days(Math.round(h / 24));
}

/** 最近移除：可以恢复或彻底删除；恢复的行向右滑出 */
export function RemovedView({ onBack }: { onBack(): void }) {
  const rows = useLiveQuery(() => db.removed.orderBy('removedAt').reverse().limit(500).toArray(), []) ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <IconButton label={t.back} size="icon-sm" onClick={onBack}>
          <ArrowLeft />
        </IconButton>
        <span className="flex-1 text-[13px] font-semibold">{t.recentlyRemoved}</span>
        {rows.length > 0 && (
          <Button variant="ghost" size="xs" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => call('purgeRemovedNow')}>
            {t.clearAll}
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1.5">
        {!rows.length && (
          <Empty className="py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <History />
              </EmptyMedia>
              <EmptyTitle className="text-sm">{t.emptyRemoved}</EmptyTitle>
              <EmptyDescription className="text-xs">{t.emptyRemovedHint}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        <AnimatePresence initial={false}>
          {rows.map((r) => (
            <motion.div
              key={r.id}
              layout="position"
              exit={{ opacity: 0, x: 24, transition: { duration: 0.18 } }}
              transition={spring.soft}
              className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-muted"
              title={r.entry.url}
            >
              <Favicon url={r.entry.url} className="opacity-60" />
              <div className="min-w-0 flex-1">
                <div className="truncate">{r.entry.title || r.entry.url}</div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {t.reasons[r.reason] ?? r.reason} · {ago(r.removedAt)}
                </div>
              </div>
              <IconButton label={t.restore} onClick={() => call('restoreRemoved', [r.id])}>
                <RotateCcw />
              </IconButton>
              <IconButton label={t.deleteForever} onClick={() => call('purgeRemovedNow', [r.id])} className="hover:bg-destructive/10 hover:text-destructive">
                <Trash2 />
              </IconButton>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
