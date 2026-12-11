import { useState } from 'react';
import { cn } from '@/lib/utils';

/** 通过 Chrome 的 _favicon 服务取图标（对已关闭的条目也有效） */
export function Favicon({ url, className }: { url: string; className?: string }) {
  const [err, setErr] = useState(false);
  if (!url || err || !/^https?:|^file:/.test(url)) {
    return <span className={cn('inline-block size-4 shrink-0 rounded-[4px] bg-muted-foreground/25', className)} />;
  }
  const src = `/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`;
  return <img src={src} onError={() => setErr(true)} className={cn('size-4 shrink-0', className)} alt="" draggable={false} />;
}
