// 由 assets/icon.svg 生成扩展图标 public/icon/{16,32,48,128}.png
// 用法：node tools/gen-icons.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const svg = fs.readFileSync('assets/icon.svg', 'utf8');
const exe = [1255, 1234, 1169]
  .map((r) => path.join(os.homedir(), `.cache/ms-playwright/chromium-${r}/chrome-linux64/chrome`))
  .find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage();
fs.mkdirSync('public/icon', { recursive: true });
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: `public/icon/${size}.png`, omitBackground: true });
}
await browser.close();
console.log('已生成 public/icon/{16,32,48,128}.png');
