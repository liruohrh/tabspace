/** 侧边栏内的拖拽状态（同一文档内，用模块变量即可，比 dataTransfer 更方便携带多选） */
export type DragPayload =
  | { type: 'entries'; ids: string[] }
  /** spaceId：拖拽开始时分组所在的 Space（跨 Space 悬停切换后仍能知道源分组属于哪个 Space） */
  | { type: 'group'; id: string; spaceId: string }
  | { type: 'space'; id: string };

let current: DragPayload | null = null;
/** 原生拖拽结束时通知组件清理自己的拖拽状态（高亮、指示线等） */
const cleanups = new Set<() => void>();
let cleanupBound = false;

/**
 * 原生 HTML5 拖拽结束的兜底清理：
 * - 正常放下时，目标上的 onDrop 要先读到 payload，所以监听冒泡阶段（window 上最后执行）；
 * - 拖拽中途悬停切换了 Space 时，源节点可能已经卸载，实测 Chrome 不会再派发 dragend
 *   （放下时只剩 drop；Esc 取消时只剩 pointerup/mouseup），所以这些事件也一起兜底。
 */
function finish() {
  current = null;
  for (const fn of cleanups) fn();
}

function bindCleanup() {
  if (cleanupBound) return;
  cleanupBound = true;
  window.addEventListener('drop', finish);
  window.addEventListener('dragend', finish);
  window.addEventListener('pointerup', finish);
  window.addEventListener('mouseup', finish);
}

/** 订阅原生拖拽结束（放下 / 取消 / 源节点已卸载）；返回取消订阅函数 */
export function onNativeDragEnd(fn: () => void) {
  bindCleanup();
  cleanups.add(fn);
  return () => {
    cleanups.delete(fn);
  };
}

export function startDrag(e: React.DragEvent, payload: DragPayload) {
  bindCleanup();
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

/** 拖放意图：合并进目标组 / 排到目标前面 / 排到目标后面（用于拖拽时的视觉提示） */
export type DropHintPos = 'merge' | 'before' | 'after';

export function dropPos(e: React.DragEvent, allowInto: boolean): DropPos {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const y = e.clientY - r.top;
  if (allowInto && y > r.height * 0.25 && y < r.height * 0.75) return 'into';
  return y < r.height / 2 ? 'before' : 'after';
}
