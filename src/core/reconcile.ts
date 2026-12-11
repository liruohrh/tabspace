import { urlKey } from './policy';

export interface LiveTab {
  tabId: number;
  windowId: number;
  index: number;
  url: string;
}

export interface Candidate {
  id: string;
  url: string;
  /** 上次所在窗口（旧的 windowId，重启后 id 已变，只用于把同一窗口的条目聚在一起） */
  prevWindowId: number;
  prevIndex: number;
  /** 越小越优先：0 = 上次还开着的条目；1 = 因关窗口被移除的条目 */
  priority: number;
}

/**
 * 把（浏览器恢复回来的）标签与候选条目按网址重新对应。
 *
 * 规则：
 * 1. 只有网址（去掉 #hash）相同才能对应。
 * 2. 同一网址有多个候选时，优先级高的优先；同优先级下，
 *    优先选「上次所在窗口」与本窗口其他已对应条目的上次窗口一致的，再选位置最接近的。
 * 3. 每个候选、每个标签最多对应一次。
 */
export function matchTabs(tabs: LiveTab[], candidates: Candidate[]): Map<number, string> {
  const result = new Map<number, string>();
  const byUrl = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const k = urlKey(c.url);
    if (!k) continue;
    (byUrl.get(k) ?? byUrl.set(k, []).get(k)!).push(c);
  }
  const used = new Set<string>();

  // 按窗口处理；先处理网址唯一的标签，用它们推断该窗口对应哪个旧窗口
  const windows = new Map<number, LiveTab[]>();
  for (const t of tabs) (windows.get(t.windowId) ?? windows.set(t.windowId, []).get(t.windowId)!).push(t);

  for (const wtabs of windows.values()) {
    wtabs.sort((a, b) => a.index - b.index);
    const votes = new Map<number, number>();
    const pending: LiveTab[] = [];
    for (const t of wtabs) {
      const list = (byUrl.get(urlKey(t.url)) ?? []).filter((c) => !used.has(c.id));
      if (list.length === 1) {
        used.add(list[0].id);
        result.set(t.tabId, list[0].id);
        votes.set(list[0].prevWindowId, (votes.get(list[0].prevWindowId) ?? 0) + 1);
      } else if (list.length > 1) {
        pending.push(t);
      }
    }
    let likelyPrevWindow: number | undefined;
    let best = 0;
    for (const [w, n] of votes) if (n > best) ((best = n), (likelyPrevWindow = w));

    for (const t of pending) {
      const list = (byUrl.get(urlKey(t.url)) ?? []).filter((c) => !used.has(c.id));
      if (!list.length) continue;
      list.sort(
        (a, b) =>
          a.priority - b.priority ||
          Number(b.prevWindowId === likelyPrevWindow) - Number(a.prevWindowId === likelyPrevWindow) ||
          Math.abs(a.prevIndex - t.index) - Math.abs(b.prevIndex - t.index),
      );
      used.add(list[0].id);
      result.set(t.tabId, list[0].id);
    }
  }
  return result;
}

/** 根据窗口内已对应条目所属的 Space 投票，推断窗口该显示哪个 Space */
export function inferWindowSpace(spaceIds: string[]): string | undefined {
  const count = new Map<string, number>();
  for (const s of spaceIds) count.set(s, (count.get(s) ?? 0) + 1);
  let best: string | undefined;
  let n = 0;
  for (const [s, c] of count) if (c > n) ((n = c), (best = s));
  return best;
}
