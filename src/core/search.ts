import MiniSearch from 'minisearch';
import type { Entry } from './model';
import { NO_TAB } from './model';

export interface SearchHit {
  entry: Entry;
  score: number;
}

function hostAndPath(url: string) {
  try {
    const u = new URL(url);
    return `${u.hostname} ${u.pathname.replace(/[/_\-.]+/g, ' ')}`;
  } catch {
    return url;
  }
}

/**
 * 标题 + 网址模糊搜索（前缀 + 容错）。当前 Space、已打开的条目、最近使用的加权。
 */
export function searchEntries(
  entries: Entry[],
  query: string,
  opts: { currentSpaceId?: string; limit?: number; now?: number } = {},
): SearchHit[] {
  const q = query.trim();
  if (!q) return [];
  const ms = new MiniSearch<{ id: string; title: string; url: string }>({
    fields: ['title', 'url'],
    storeFields: [],
    searchOptions: { prefix: true, fuzzy: 0.2, boost: { title: 2 }, combineWith: 'AND' },
    tokenize: (s) => s.toLowerCase().split(/[\s/._\-:?=&#,|·:]+/u).filter(Boolean),
  });
  ms.addAll(entries.map((e) => ({ id: e.id, title: e.title, url: hostAndPath(e.url) })));
  const byId = new Map(entries.map((e) => [e.id, e]));
  const now = opts.now ?? Date.now();
  let hits = ms.search(q).map((r) => {
    const entry = byId.get(r.id as string)!;
    let score = r.score;
    if (entry.spaceId === opts.currentSpaceId) score *= 1.5;
    if (entry.tabId !== NO_TAB) score *= 1.3;
    const ageDays = (now - (entry.lastActiveAt || 0)) / 86400_000;
    score *= 1 + 0.5 / (1 + Math.max(0, ageDays));
    return { entry, score };
  });
  // 中文等不分词语言：补一个子串匹配
  const lower = q.toLowerCase();
  const seen = new Set(hits.map((h) => h.entry.id));
  for (const e of entries) {
    if (seen.has(e.id)) continue;
    if (e.title.toLowerCase().includes(lower) || e.url.toLowerCase().includes(lower)) {
      let score = 1;
      if (e.spaceId === opts.currentSpaceId) score *= 1.5;
      if (e.tabId !== NO_TAB) score *= 1.3;
      hits.push({ entry: e, score });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  if (opts.limit) hits = hits.slice(0, opts.limit);
  return hits;
}
