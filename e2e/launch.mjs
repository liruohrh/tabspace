// 端到端测试的浏览器启动器。
//
// 默认用本机的正式版 Google Chrome（和用户的环境一致）：Chrome 137+ 的正式版不再支持
// --load-extension，所以用 Puppeteer 的 installExtension（CDP Extensions.loadUnpacked）装插件，
// 再让 Playwright 通过 CDP 连上去操作。
// E2E_BROWSER=chromium 时改用 Playwright 缓存的 Chromium（--load-extension）；
// 注意这些 Chromium 构建一调用 chrome.tabs.discard 就会崩溃，休眠相关检查会被跳过。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import puppeteer from 'puppeteer-core';

const EXT = path.resolve('.output/chrome-mv3');
const CHROME =
  process.env.CHROME_PATH ||
  ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
const CHROMIUM =
  process.env.CHROMIUM ||
  [1255, 1234, 1169].map((r) => path.join(os.homedir(), `.cache/ms-playwright/chromium-${r}/chrome-linux64/chrome`)).find((p) => fs.existsSync(p));

export const browserKind = process.env.E2E_BROWSER === 'chromium' || !CHROME ? 'chromium' : 'chrome';
/** 当前浏览器能否测试休眠 */
export const canDiscard = browserKind === 'chrome' || process.env.E2E_DISCARD === '1';

/**
 * 启动加载了 tabspace 的浏览器。返回 Playwright 的 BrowserContext、插件后台（Worker）、插件 id 和 close()。
 * viewport：新开页面的视口大小（Chrome 模式下通过窗口大小近似）。
 */
export async function launch({ viewport = { width: 1200, height: 800 } } = {}) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabspace-e2e-'));
  let ctx;
  let closeAll;
  if (browserKind === 'chrome') {
    const pb = await puppeteer.launch({
      executablePath: CHROME,
      headless: true,
      pipe: false,
      enableExtensions: true,
      userDataDir: userDir,
      defaultViewport: null,
      args: [
        `--window-size=${viewport.width},${viewport.height}`,
        // 界面文案的 e2e 断言都是中文；固定浏览器语言，避免自动语言跟随影响到测试
        '--lang=zh-CN',
        // 无界面 Chrome 默认声明“没有可悬停的指针”，Tailwind 的 hover 样式（@media (hover: hover)）就不会生效；
        // 和 Playwright 自己启动时一样，把指针设备声明为鼠标
        '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
      ],
    });
    await pb.installExtension(EXT);
    const browser = await chromium.connectOverCDP(pb.wsEndpoint());
    ctx = browser.contexts()[0];
    closeAll = async () => {
      await browser.close().catch(() => {});
      await pb.close().catch(() => {});
    };
  } else {
    ctx = await chromium.launchPersistentContext(userDir, {
      executablePath: CHROMIUM,
      headless: true,
      locale: 'zh-CN',
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--lang=zh-CN'],
      viewport,
    });
    closeAll = () => ctx.close();
  }
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  const extId = new URL(sw.url()).host;
  return {
    ctx,
    sw,
    extId,
    async close() {
      await closeAll();
      fs.rmSync(userDir, { recursive: true, force: true });
    },
  };
}
