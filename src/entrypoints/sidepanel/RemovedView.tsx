import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, RotateCcw, Trash2 } from 'lucide-react';
import { db } from '../../core/db';
import { call } from '../../core/messages';
import { t } from '../../i18n/zh';
import { Button, Favicon, IconBtn } from '../../ui/primitives';

function ago(ts: number) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.round(h / 24)} 天前`;
}

export function RemovedView({ onBack }: { onBack(): void }) {
  const rows = useLiveQuery(() => db.removed.orderBy('removedAt').reverse().limit(500).toArray(), []) ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-2 py-1.5">
        <IconBtn title={t.back} onClick={onBack}>
          <ArrowLeft size={15} />
        </IconBtn>
        <span className="flex-1 text-[13px] font-semibold">{t.recentlyRemoved}</span>
        {rows.length > 0 && (
          <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => call('purgeRemovedNow')}>
            {t.clearAll}
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5">
        {!rows.length && <div className="p-4 text-center text-[13px] text-zinc-400">{t.emptyRemoved}</div>}
        {rows.map((r) => (
          <div key={r.id} className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-zinc-100 dark:hover:bg-zinc-800/70" title={r.entry.url}>
            <Favicon url={r.entry.url} className="opacity-60" />
            <div className="min-w-0 flex-1">
              <div className="truncate">{r.entry.title || r.entry.url}</div>
              <div className="truncate text-[11px] text-zinc-400">
                {t.reasons[r.reason] ?? r.reason} · {ago(r.removedAt)}
              </div>
            </div>
            <IconBtn title={t.restore} onClick={() => call('restoreRemoved', [r.id])}>
              <RotateCcw size={13} />
            </IconBtn>
            <IconBtn title={t.deleteForever} onClick={() => call('purgeRemovedNow', [r.id])}>
              <Trash2 size={13} />
            </IconBtn>
          </div>
        ))}
      </div>
    </div>
  );
}
