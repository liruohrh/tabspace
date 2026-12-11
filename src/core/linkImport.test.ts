import { DOMParser } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { parseOneTabDocument } from './linkImport';

/** 按 OneTab 导出页的结构造一小段 HTML */
function parse(html: string) {
  return parseOneTabDocument(new DOMParser().parseFromString(html, 'text/html') as unknown as Document);
}

describe('OneTab 导出解析', () => {
  it('顶层记录变成 Space，嵌套记录变成分组，直接链接留在 Space 下', () => {
    const data = parse(`
      <div class="tabGroup"><div class="tabGroupBody">
        <span class="editInPlaceLabelSpan">全部</span>
      </div></div>
      <div class="tabGroup"><div class="tabGroupBody">
        <span class="editInPlaceLabelSpan">工作 </span>
        <a class="tabLink" href="https://a.com"><span>标题 A</span></a>
        <div class="childContainer">
          <div class="tabGroup"><div class="tabGroupBody">
            <span class="editInPlaceLabelSpan">文档</span>
            <a class="tabLink" href="https://b.com">B</a>
            <a class="tabLink" href="javascript:void(0)">无效</a>
          </div></div>
        </div>
        <a class="tabLink" href="https://c.com"></a>
      </div></div>
    `);
    expect(data.spaces).toHaveLength(1);
    expect(data.spaces[0].name).toBe('工作');
    expect(data.spaces[0].links).toEqual([
      { url: 'https://a.com', title: '标题 A' },
      { url: 'https://c.com', title: 'https://c.com' },
    ]);
    expect(data.spaces[0].groups).toEqual([{ name: '文档', links: [{ url: 'https://b.com', title: 'B' }] }]);
  });

  it('空记录（“全部”、回收站）不会变成空 Space', () => {
    const data = parse(`<div class="tabGroup"><div class="tabGroupBody"><span class="editInPlaceLabelSpan">全部</span></div></div>`);
    expect(data.spaces).toEqual([]);
  });
});
