import MiniSearch from 'minisearch';
import type { Entry, Group, Space } from './model';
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


/** 侧边栏搜索框的一条结果：Space、分组或条目（顺序就是显示优先级） */
export type SearchPick = { kind: 'space'; space: Space } | { kind: 'group'; group: Group; space: Space } | { kind: 'entry'; entry: Entry };

/** 名称匹配打分：完全相同 > 开头 > 包含；不匹配返回 0 */
function nameScore(name: string, q: string): number {
  const n = name.trim().toLowerCase();
  if (!n) return 0;
  if (n === q) return 3;
  if (n.startsWith(q)) return 2;
  if (n.includes(q)) return 1;
  return 0;
}

/**
 * 搜索框：Space、分组、条目一起搜，结果按 Space > 分组 > 条目排序。
 * Space / 分组按名称模糊匹配（开头、包含），条目沿用 searchEntries（标题 + 网址，带加权和容错）。
 */
export function searchAll(
  spaces: Space[],
  groups: Group[],
  entries: Entry[],
  query: string,
  opts: { currentSpaceId?: string; limit?: number } = {},
): SearchPick[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const spaceById = new Map(spaces.map((s) => [s.id, s]));
  const spaceHits = spaces
    .map((space) => ({ space, score: nameScore(space.name, q) }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || a.space.name.localeCompare(b.space.name, 'zh-CN'))
    .map((h) => ({ kind: 'space' as const, space: h.space }));
  const groupHits = groups
    .map((group) => {
      const space = spaceById.get(group.spaceId);
      return space ? { group, space, score: nameScore(group.name, q) } : null;
    })
    .filter((h): h is { group: Group; space: Space; score: number } => !!h && h.score > 0)
    .sort((a, b) => b.score - a.score || a.group.name.localeCompare(b.group.name, 'zh-CN'))
    .map((h) => ({ kind: 'group' as const, group: h.group, space: h.space }));
  const entryHits = searchEntries(entries, query, { currentSpaceId: opts.currentSpaceId, limit: opts.limit ?? 100 }).map((h) => ({
    kind: 'entry' as const,
    entry: h.entry,
  }));
  return [...spaceHits, ...groupHits, ...entryHits];
}
