import { describe, expect, it } from 'vitest';
import { parseOneTabHtmlForTest as parse, readFixture } from '../test/fixtures';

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

  it('真实 OneTab 另存页面的结构（虚构网址）：侧边栏目录、回收站、空的第二个标签都不影响结果', () => {
    const data = parse(readFixture('onetab.html'));
    expect(data.spaces).toEqual([
      {
        name: '前端',
        links: [
          { url: 'https://www.example.com/start', title: '开始 页面' },
          { url: 'http://127.0.0.1:8080/', title: '127.0.0.1' },
        ],
        groups: [
          {
            name: '文档',
            links: [
              { url: 'https://docs.example.org/guide#intro', title: '指南' },
              { url: 'https://docs.example.org/api', title: 'https://docs.example.org/api' },
            ],
          },
          { name: '工具', links: [{ url: 'https://tools.example.net/', title: '工具箱' }] },
        ],
      },
      {
        name: '阅读',
        links: [
          { url: 'https://blog.example.com/post/1', title: '文章一' },
          { url: 'https://www.example.com/start#top', title: '开始页面（重复）' },
        ],
        groups: [],
      },
    ]);
  });
});
