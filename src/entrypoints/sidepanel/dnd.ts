/** 侧边栏内的拖拽状态（同一文档内，用模块变量即可，比 dataTransfer 更方便携带多选） */
export type DragPayload = { type: 'entries'; ids: string[] } | { type: 'group'; id: string } | { type: 'space'; id: string };

let current: DragPayload | null = null;

export function startDrag(e: React.DragEvent, payload: DragPayload) {
  current = payload;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/x-tabspace', payload.type);
}

export function getDrag() {
  return current;
}

export function endDrag() {
  current = null;
}

export type DropPos = 'before' | 'after' | 'into';

export function dropPos(e: React.DragEvent, allowInto: boolean): DropPos {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const y = e.clientY - r.top;
  if (allowInto && y > r.height * 0.25 && y < r.height * 0.75) return 'into';
  return y < r.height / 2 ? 'before' : 'after';
}
