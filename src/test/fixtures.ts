import fs from 'node:fs';
import { DOMParser } from 'linkedom';
import { parseOneTabDocument } from '../core/linkImport';

/** 读取 src/test/fixtures/ 下的测试文件 */
export function readFixture(name: string) {
  return fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

/** 用 linkedom 代替浏览器的 DOMParser 解析 OneTab 页面 */
export function parseOneTabHtmlForTest(html: string) {
  return parseOneTabDocument(new DOMParser().parseFromString(html, 'text/html') as unknown as Document);
}
