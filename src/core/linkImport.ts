/**
 * 从别的工具（主要是 OneTab 导出的 HTML）搬链接进来时用的简单结构：
 * Space > 分组 > 链接。导入时按名字复用已有的 Space / 分组，同一网址只保留先遇到的那条。
 */
export interface LinkImportLink {
  url: string;
  title?: string;
}

export interface LinkImportGroup {
  name: string;
  links: ReadonlyArray<string | LinkImportLink>;
}

export interface LinkImportSpace {
  name: string;
  /** 直接挂在记录下的链接，导入后放进这个 Space 的默认分组 */
  links?: ReadonlyArray<string | LinkImportLink>;
  /** 记录里嵌套的分组，导入后作为这个 Space 的分组 */
  groups?: readonly LinkImportGroup[];
}

export interface LinkImportData {
  spaces: readonly LinkImportSpace[];
}

const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** OneTab 记录（顶层）的标题；嵌套分组的标题也在里面，取第一个非空的 */
function oneTabTitle(el: Element): string {
  for (const span of el.querySelectorAll('.editInPlaceLabelSpan')) {
    const title = collapse(span.textContent);
    if (title) return title;
  }
  return '';
}

/** 只属于这个记录的链接：嵌套分组里的链接归各自的组 */
function oneTabLinks(el: Element): LinkImportLink[] {
  const out: LinkImportLink[] = [];
  for (const a of el.querySelectorAll('a.tabLink')) {
    if (a.closest('.tabGroup') !== el) continue;
    const url = (a.getAttribute('href') ?? '').trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url) || /^javascript:/i.test(url)) continue;
    out.push({ url, title: collapse(a.textContent) || url });
  }
  return out;
}

/**
 * OneTab 的导出页结构：
 * - 每个顶层 `.tabGroup` 是一条记录，标题就是记录名；
 * - 记录里可以再嵌套 `.tabGroup`，算这个记录的分组；
 * - 链接是 `a.tabLink`，直接挂在记录下的链接进默认分组。
 * 侧边栏的“全部”、回收站等也在页面里，但它们是空记录，会被跳过。
 */
export function parseOneTabDocument(doc: Document): LinkImportData {
  const spaces: LinkImportSpace[] = [];
  for (const el of doc.querySelectorAll('.tabGroup')) {
    if (el.parentElement?.closest('.tabGroup')) continue; // 只取顶层记录
    const name = oneTabTitle(el);
    if (!name) continue;
    const groups: LinkImportGroup[] = [];
    for (const nested of el.querySelectorAll('.tabGroup')) {
      const groupName = oneTabTitle(nested);
      const links = oneTabLinks(nested);
      if (groupName && links.length) groups.push({ name: groupName, links });
    }
    const links = oneTabLinks(el);
    if (!links.length && !groups.length) continue;
    spaces.push({ name, links, groups });
  }
  return { spaces };
}

export function parseOneTabHtml(html: string): LinkImportData {
  return parseOneTabDocument(new DOMParser().parseFromString(html, 'text/html'));
}
