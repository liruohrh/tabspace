// 界面语言：默认跟随浏览器（e2e 启动器固定为中文），设置页可以切到 English，侧边栏跟着变。
// 用法：pnpm build && node e2e/i18n.mjs
import { launch } from './launch.mjs';

const app = await launch();
const { ctx, extId } = app;
let failures = 0;
const check = (c, m) => (console.log(`${c ? '✓' : '✗'} ${m}`), c || failures++);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await sleep(700);
  const opt = await ctx.newPage();
  // 设置页读取设置前先渲染成空，页面入场动画不能用空 scope 选元素（GSAP 会报 Invalid scope）
  const optProblems = [];
  opt.on('console', (m) => (m.type() === 'warning' || m.type() === 'error') && optProblems.push(m.text()));
  opt.on('pageerror', (e) => optProblems.push(e.message));
  await opt.goto(`chrome-extension://${extId}/options.html`);
  await opt.getByRole('heading', { name: 'tabspace 设置' }).waitFor({ timeout: 5000 });
  check((await opt.title()) === 'tabspace 设置', '默认跟随浏览器语言，显示中文设置页');
  check((await opt.evaluate(() => chrome.storage.sync.get('settings').then((r) => r.settings?.language ?? 'auto'))) === 'auto', '语言设置的默认值是 auto');
  check((await opt.evaluate(() => document.documentElement.lang)) === 'zh-CN', '页面 lang 跟着中文');
  check((await opt.evaluate(() => chrome.i18n.getMessage('extDescription'))).includes('现代化标签管理'), 'manifest 描述跟随浏览器语言（中文）');

  const languageRow = opt.locator('div.items-start').filter({ hasText: '界面语言' }).first();
  check(await languageRow.isVisible(), '设置页有「界面语言」选项');
  await languageRow.locator('[role="combobox"]').click();
  await opt.getByRole('option', { name: 'English', exact: true }).click();
  await opt.getByRole('heading', { name: 'tabspace Settings' }).waitFor({ timeout: 5000 });
  check(true, '在设置里切到 English 后设置页立刻变成英文');
  check((await opt.title()) === 'tabspace Settings', '设置页标题也跟着变');
  check((await opt.evaluate(() => document.documentElement.lang)) === 'en', '页面 lang 变成 en');
  check(await opt.getByText('Interface language').isVisible(), '设置项本身的名称也翻译了');

  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 360, height: 640 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.getByPlaceholder('Search Spaces, groups, entries…').waitFor({ timeout: 5000 });
  await sleep(400);
  check(true, '侧边栏搜索框是英文');
  const text = await panel.textContent('body');
  check(text.includes('Temp') && text.includes('Default'), '侧边栏的临时区 / 默认分组是英文');
  const help = await ctx.newPage();
  await help.goto(`chrome-extension://${extId}/help.html`);
  await help.getByRole('heading', { name: 'tabspace User Guide', exact: true }).waitFor({ timeout: 5000 });
  check(true, '帮助页切到英文文档');
  check((await help.locator('nav.help-toc').getAttribute('aria-label')) === 'Document outline', '帮助页大纲的无障碍名称是英文');
  check((await help.locator('nav.help-toc a').first().getAttribute('aria-label')) === 'Core concepts', '帮助页大纲条目也是英文');
  // 关掉可能残留的首次询问，避免挡住后续操作
  if (await panel.getByRole('dialog').isVisible().catch(() => false)) {
    await panel.keyboard.press('Escape');
    await sleep(200);
  }

  // 再切回中文
  const enRow = opt.locator('div.items-start').filter({ hasText: 'Interface language' }).first();
  await enRow.locator('[role="combobox"]').click();
  await opt.getByRole('option', { name: '简体中文', exact: true }).click();
  await opt.getByRole('heading', { name: 'tabspace 设置' }).waitFor({ timeout: 5000 });
  await panel.getByPlaceholder('搜索 Space、分组、条目…').waitFor({ timeout: 5000 });
  check(true, '切回简体中文后侧边栏也立刻恢复中文');
  await help.getByRole('heading', { name: 'tabspace 使用指南', exact: true }).waitFor({ timeout: 5000 });
  check(true, '帮助页也跟着切回中文');
  check((await help.locator('nav.help-toc').getAttribute('aria-label')) === '文档大纲', '帮助页大纲的无障碍名称切回中文');
  check((await opt.evaluate(() => document.documentElement.lang)) === 'zh-CN', '页面 lang 回到 zh-CN');

  // 改回「跟随浏览器」：测试浏览器是中文，所以仍显示中文
  const zhRow = opt.locator('div.items-start').filter({ hasText: '界面语言' }).first();
  await zhRow.locator('[role="combobox"]').click();
  await opt.getByRole('option', { name: '跟随浏览器', exact: true }).click();
  await sleep(400);
  check((await opt.evaluate(() => chrome.storage.sync.get('settings').then((r) => r.settings?.language))) === 'auto', '可以改回跟随浏览器');
  check(await opt.getByRole('heading', { name: 'tabspace 设置' }).isVisible(), '跟随浏览器时显示浏览器语言对应的中文');
  check(!optProblems.length, `设置页没有控制台警告或报错${optProblems.length ? `（${optProblems.join(' | ')}）` : ''}`);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await app.close();
}
console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
