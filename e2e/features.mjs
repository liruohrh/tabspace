// 二轮新功能端到端检查（在真实正式版 Chrome 的 360px 侧边栏里跑）：
// 1. 条目右键「移动…」打开的 MovePicker：搜索、高亮、键盘、移到分组 / 移到其他 Space、多选条移动
// 2. 子菜单可达性：休眠时间 → 15 分钟（指针绕过相邻项进子菜单、hover 高亮）；外观子菜单
// 3. 条目编辑只剩标题/网址；分组编辑仍可换 Space；固定分组不能移动
// 4. Space 转分组新 UI：主分组图标/颜色/名称/目标 Select；「分别创建分组」每张卡片可改名称/图标/颜色/目标 Space；校验
// 5. 拖拽：条目/分组拖到 Space 图标、悬停切 Space 进目标分组、分组合并（条目行 / 标题中间 50%）、分组排序（上下边缘）、
//    Space 拖到 Space（中间合并打开转分组对话框并预选目标、左右边缘排序）、虚拟滚动原生拖拽
// 6. 保留原有覆盖：刷新、新加标签页（在下方）、提示条/重复网址提示关闭、首次询问 X/Esc、重启恢复、设置页
// 用法：pnpm build && node e2e/features.mjs
import http from 'node:http';
import { browserKind, launch } from './launch.mjs';

// 本地页面服务器：记下每个路径被请求的次数，给「刷新」用
const hits = new Map();
const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  hits.set(path, (hits.get(path) ?? 0) + 1);
  const name = path.slice(1).replace(/[^a-z0-9-]/gi, '') || 'root';
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>页面 ${name}</title><h1>${name}</h1>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const app = await launch();
const { ctx } = app;
console.log(`浏览器：${browserKind === 'chrome' ? '正式版 Google Chrome' : 'Playwright Chromium'}`);
let failures = 0;
const check = (c, m) => (console.log(`${c ? '✓' : '✗'} ${m}`), c || failures++);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const section = (s) => console.log(`\n—— ${s} ——`);

/** 轮询直到 fn 返回真值；超时抛错（流程步骤用） */
const waitFor = async (fn, { timeout = 6000, interval = 120, label = '' } = {}) => {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
      last = v;
    } catch (e) {
      last = e;
    }
    await sleep(interval);
  }
  throw new Error(`等待超时${label ? `：${label}` : ''}（最后：${last instanceof Error ? last.message : JSON.stringify(last)}）`);
};

try {
  const { sw, extId } = app;
  const swErrors = [];
  const watchSw = (w) => w.on('console', (m) => m.type() === 'error' && swErrors.push(m.text()));
  watchSw(sw);
  ctx.on('serviceworker', (w) => watchSw(w));
  await sleep(700);

  // 预先回答其他首次询问，免得弹窗挡住操作；startupRestore 留到第 6 部分专门测
  await sw.evaluate(async () => {
    const got = await chrome.storage.sync.get('settings');
    await chrome.storage.sync.set({ settings: { ...(got.settings ?? {}), spaceSwitchMode: 'keep', linkOpenTarget: 'temp', duplicateAction: 'prompt' } });
  });

  // 测试页面都开在普通窗口里，稍后移动到不同 Space / 分组
  const PAGES = ['alpha', 'beta', 'gamma', 'refresh', 'delta', 'epsilon', 'closed', 'restore-a', 'restore-b', 'zeta', 'eta', 'theta'];
  for (const n of PAGES) await (await ctx.newPage()).goto(`${base}/${n}`);
  await sleep(900);

  // 侧边栏开在 popup 窗口里（引擎不管理 popup 窗口）；把它看到的 windowId 换成普通窗口
  const normalWin = await sw.evaluate(() => chrome.windows.getAll({ windowTypes: ['normal'] }).then((w) => w[0].id));
  const pp = ctx.waitForEvent('page');
  await sw.evaluate(
    (u) => chrome.windows.create({ type: 'popup', url: u, width: 360, height: 700 }),
    `chrome-extension://${extId}/sidepanel.html`,
  );
  const panel = await pp;
  await panel.setViewportSize({ width: 360, height: 640 });
  await panel.addInitScript((id) => {
    const orig = chrome.windows.getCurrent.bind(chrome.windows);
    chrome.windows.getCurrent = async () => ({ ...(await orig()), id });
  }, normalWin);
  await panel.reload();
  await panel.getByText('页面 beta', { exact: true }).waitFor({ state: 'visible', timeout: 12000 });

  // ---------- 小工具（都从侧边栏页面调用，不依赖 service worker 不重启） ----------
  const cmd = (name, ...args) =>
    panel.evaluate(([n, a]) => chrome.runtime.sendMessage({ kind: 'cmd', name: n, args: a }), [name, args]).then((r) => {
      if (!r?.ok) throw new Error(`${name}: ${r?.error}`);
      return r.value;
    });
  const data = () => cmd('exportData');
  const findEntry = async (frag) => (await data()).entries.find((e) => e.url.includes(frag));
  const spaceByName = async (name) => (await data()).spaces.find((s) => s.name === name);
  const ids = {};
  const spacesData = async () => (await data()).spaces;
  const groupsData = async () => (await data()).groups;
  const entriesData = async () => (await data()).entries;
  const spaceIdOf = async (name) => (await spaceByName(name))?.id;
  const sortedSpaceNames = async () => (await spacesData()).sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)).map((s) => s.name);
  const defaultGroupOf = async (spaceId) => (await groupsData()).find((g) => g.spaceId === spaceId && g.kind === 'default');
  const tempGroupOf = async (spaceId) => (await groupsData()).find((g) => g.spaceId === spaceId && g.kind === 'temp');
  const groupByName = async (spaceId, name) => (await groupsData()).find((g) => g.spaceId === spaceId && g.name === name);
  const normalGroupNames = async (spaceId) =>
    (await groupsData())
      .filter((g) => g.spaceId === spaceId && g.kind === 'normal')
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
      .map((g) => g.name);
  const entryOrderInGroup = async (groupId) =>
    (await entriesData())
      .filter((e) => e.groupId === groupId)
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
      .map((e) => e.url.split('/').pop());

  const menu = () => panel.locator('[data-slot="dropdown-menu-content"]');
  const submenu = () => panel.locator('[data-slot="dropdown-menu-sub-content"]');
  const picker = () => panel.locator('[data-move-picker]');
  const pickerPop = () => panel.locator('[data-slot="popover-content"][aria-label="移动…"]');
  const iconPop = () => panel.locator('[data-slot="popover-content"]:not([aria-label])');
  const dialog = () => panel.getByRole('dialog');
  const spaceHeader = () => panel.locator('span[data-tip="双击编辑 Space"]').innerText().then((s) => s.trim());
  const waitSpace = (name) => waitFor(async () => (await spaceHeader()) === name, { label: `当前 Space 变成「${name}」`, timeout: 6000 });
  const itemDisabled = async (loc) => (await loc.getAttribute('aria-disabled')) === 'true' || (await loc.getAttribute('data-disabled')) !== null;

  /** 读原始 IndexedDB（asks / meta / entries / removed / windows） */
  const idbAll = (store) =>
    panel.evaluate(
      (s) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open('tabspace');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(s, 'readonly');
            const r = tx.objectStore(s).getAll();
            r.onsuccess = () => {
              db.close();
              resolve(r.result);
            };
            r.onerror = () => {
              db.close();
              reject(r.error);
            };
          };
        }),
      store,
    );

  /** 模拟「浏览器重启后有待确认恢复」：写 startupRestore ask 和 pendingStartupRestore 快照 */
  const writeStartupAsk = (askId, snapshot) =>
    panel.evaluate(
      ([id, snap]) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open('tabspace');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(['asks', 'meta'], 'readwrite');
            tx.objectStore('asks').put({ id, type: 'startupRestore', createdAt: Date.now() });
            tx.objectStore('meta').put({ key: 'pendingStartupRestore', value: JSON.stringify(snap) });
            tx.oncomplete = () => {
              db.close();
              resolve(true);
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error);
            };
            tx.onabort = () => {
              db.close();
              reject(tx.error);
            };
          };
        }),
      [askId, snapshot],
    );

  const tabsAll = () =>
    panel.evaluate(() =>
      chrome.tabs.query({}).then((ts) =>
        ts.map((t) => ({ id: t.id, windowId: t.windowId, index: t.index, url: t.url || t.pendingUrl || '', active: !!t.active, title: t.title })),
      ),
    );
  const tabsInNormalWindow = async () => (await tabsAll()).filter((t) => t.windowId === normalWin).sort((a, b) => a.index - b.index);

  const getSettings = () => panel.evaluate(() => chrome.storage.sync.get('settings').then((r) => r.settings ?? {}));
  const setSettings = (patch) =>
    panel.evaluate((p) => chrome.storage.sync.get('settings').then((r) => chrome.storage.sync.set({ settings: { ...(r.settings ?? {}), ...p } })), patch);
  const unsetSetting = (key) =>
    panel.evaluate(
      (k) =>
        chrome.storage.sync.get('settings').then((r) => {
          const s = { ...(r.settings ?? {}) };
          delete s[k];
          return chrome.storage.sync.set({ settings: s });
        }),
      key,
    );
  const resetStartupSetting = () =>
    panel.evaluate(() =>
      chrome.storage.sync.get('settings').then((r) => {
        const s = { ...(r.settings ?? {}) };
        delete s.startupRestore;
        return chrome.storage.sync.set({ settings: s });
      }),
    );

  /** 侧边栏列表里条目的顺序（按行元素的 title：第一行标题、第二行网址） */
  const rows = () =>
    panel.evaluate(() =>
      [...document.querySelectorAll('div[title]')]
        .filter((el) => typeof el.className === 'string' && el.className.includes('group/e'))
        .map((el) => {
          const [title, ...rest] = el.title.split('\n');
          return { title, url: rest.join('\n') };
        }),
    );

  /** 某条目行相对列表滚动容器的位置（验证「定位当前标签页」滚动到可见区域） */
  const entryRowInfo = (titlePrefix) =>
    panel.evaluate((prefix) => {
      const row = [...document.querySelectorAll('div[title]')].find(
        (el) => typeof el.className === 'string' && el.className.includes('group/e') && el.title.startsWith(prefix + '\n'),
      );
      if (!row) return { found: false };
      let sc = row.parentElement;
      while (sc && !['auto', 'scroll'].includes(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
      const r = row.getBoundingClientRect();
      const sr = sc ? sc.getBoundingClientRect() : null;
      return {
        found: true,
        inView: !!sr && r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1,
        scrollTop: Math.round(sc?.scrollTop ?? 0),
        rowTop: Math.round(r.top),
        rowBottom: Math.round(r.bottom),
        scTop: sr ? Math.round(sr.top) : null,
        scBottom: sr ? Math.round(sr.bottom) : null,
        scHeight: sc?.clientHeight ?? null,
        scrollHeight: sc?.scrollHeight ?? null,
      };
    }, titlePrefix);

  /** 右键某个元素弹出菜单；point-menu 在右键弹出后 250ms 内不接受选择（防误触），等过去再点 */
  const openMenuAt = async (locator) => {
    await locator.click({ button: 'right' });
    await menu().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(340);
  };
  const openEntryMenu = (title) => openMenuAt(panel.getByText(title, { exact: true }));
  const closeMenu = async () => {
    for (let i = 0; i < 3; i++) {
      if (!(await menu().isVisible().catch(() => false))) break;
      await panel.keyboard.press('Escape');
      await sleep(240);
    }
    await menu().waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    await sleep(120);
  };
  /** 关掉还没消失的提示条（避免挡住底部元素 / 影响后续断言） */
  const clearToasts = async () => {
    for (let i = 0; i < 6; i++) {
      if (!(await panel.locator('[data-sonner-toast]').count())) return;
      const btn = panel.locator('[data-sonner-toast] [data-close-button]').first();
      if (await btn.count()) await btn.click({ timeout: 1500 }).catch(() => {});
      await sleep(300);
    }
  };
  /** 在 Radix Select 里选一项（root 可以是对话框或某个分组卡片） */
  const pickOption = async (root, label, re) => {
    await root.getByRole('combobox', { name: label, exact: true }).click();
    const opt = panel.getByRole('option', { name: re }).first();
    await opt.waitFor({ state: 'visible', timeout: 3000 });
    await opt.click();
    await sleep(250);
  };
  /** 用 chrome.tabs.create 在普通窗口里打开若干页面，等它们都成为条目 */
  const openTabs = async (paths) => {
    const out = {};
    for (const p of paths) {
      await panel.evaluate(([url, wid]) => chrome.tabs.create({ url, windowId: wid, active: false }), [base + p, normalWin]);
      out[p] = await waitFor(
        async () => {
          const e = (await entriesData()).find((x) => x.url === base + p);
          return e && (e.title || '').startsWith('页面') ? e : null;
        },
        { label: `新标签 ${p} 成为条目`, timeout: 8000 },
      );
    }
    return out;
  };
  const moveEntryToGroup = async (entryId, groupId) => cmd('moveEntries', [entryId], groupId, null);

  /** 按文字找提示条（sonner）：撤销是 action 按钮，跨 Space 的「前往」是 cancel 按钮 */
  const toastWith = (text) => panel.locator('[data-sonner-toast]').filter({ hasText: text });
  /** 等 DialogHost 的确认弹窗出现（标题 + note + 取消/确定） */
  const confirmDialog = async () => {
    const d = dialog();
    await d.waitFor({ state: 'visible', timeout: 4000 });
    return d;
  };
  const confirmDialogInfo = async (d) => ({
    title: (await d.getByRole('heading').innerText()).trim(),
    text: (await d.innerText()).replace(/\s+/g, ' ').trim(),
  });
  const clickConfirm = async (d, ok) => {
    await d.getByRole('button', { name: ok ? '确定' : '取消', exact: true }).click();
    await d.waitFor({ state: 'hidden', timeout: 4000 });
    await sleep(420);
  };
  /** 列表滚动容器（取第一条条目行往上找 overflow-y:auto）；setTo='bottom' 时滚到底 */
  const listScroll = (setTo) =>
    panel.evaluate((set) => {
      const row = [...document.querySelectorAll('div[title]')].find((el) => typeof el.className === 'string' && el.className.includes('group/e'));
      if (!row) return null;
      let sc = row.parentElement;
      while (sc && !['auto', 'scroll'].includes(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
      if (!sc) return null;
      if (set === 'bottom') sc.scrollTop = sc.scrollHeight;
      return { scrollTop: Math.round(sc.scrollTop), clientHeight: sc.clientHeight, scrollHeight: sc.scrollHeight };
    }, setTo);

  // ---------- 拖拽小工具 ----------
  const spaceBox = async (spaceId) => {
    const loc = panel.locator(`[data-testid="space-bar"] [data-space-id="${spaceId}"]`);
    await loc.waitFor({ state: 'visible', timeout: 5000 });
    return loc.boundingBox();
  };
  const rowBoxByTitle = async (frag) => {
    const el = panel.locator(`div[title^="页面 ${frag}"]`).first();
    await el.waitFor({ state: 'visible', timeout: 5000 });
    return el.boundingBox();
  };
  const groupBox = async (groupId) => {
    const el = panel.locator(`[data-row="g:${groupId}"]`);
    await el.waitFor({ state: 'visible', timeout: 5000 });
    return el.boundingBox();
  };
  /** 虚拟滚动列表没有 data-row：按分组标题文字找分组行（外层可拖拽的 div） */
  const vGroupBox = async (name) => {
    const el = panel.locator('button[aria-expanded]').filter({ hasText: name }).first().locator('xpath=..');
    await el.waitFor({ state: 'visible', timeout: 5000 });
    return el.boundingBox();
  };
  const dropAttrs = (sel = '[data-drop]') =>
    panel.evaluate(
      (s) =>
        [...document.querySelectorAll(s)].map((e) => ({
          row: e.getAttribute('data-row') || e.getAttribute('data-space-id'),
          drop: e.getAttribute('data-drop') || e.getAttribute('data-space-drop'),
          text: (e.textContent || '').trim().slice(0, 24),
        })),
      sel,
    );
  /** dnd-kit 拖动：PointerSensor 需要先移动 5px 再拖；鼠标逐步移动到目标 */
  const kitStart = async (box, tx, ty, { steps = 14, dx = 24 } = {}) => {
    const sx = box.x + Math.min(dx, box.width / 3);
    const sy = box.y + box.height / 2;
    await panel.mouse.move(sx, sy);
    await panel.mouse.down();
    await panel.mouse.move(sx, sy + 8, { steps: 4 });
    await panel.mouse.move(tx, ty, { steps });
    await sleep(160);
  };
  const kitEnd = async () => {
    await panel.mouse.up();
    await sleep(850);
  };
  /** 原生 HTML5 拖拽：先拖出 8px 触发 dragstart，再移到目标（可停留），最后松开 */
  const nativeStart = async (box, { dx = 24 } = {}) => {
    const sx = box.x + Math.min(dx, box.width / 3);
    const sy = box.y + box.height / 2;
    await panel.mouse.move(sx, sy);
    await panel.mouse.down();
    await panel.mouse.move(sx + 8, sy + 8, { steps: 4 });
    await sleep(110);
  };
  const nativeTo = async (tx, ty, steps = 12) => {
    await panel.mouse.move(tx, ty, { steps });
    await sleep(170);
  };
  const nativeEnd = async () => {
    await panel.mouse.up();
    await sleep(850);
  };

  // ======================================================================
  // 准备数据：默认 / 个人 / 工作 三个 Space，各自有分组和条目
  // ======================================================================
  section('准备数据');
  await clearToasts();
  check((await panel.getByRole('dialog').count()) === 0, '没有挡住操作的首次询问弹窗');
  // 首次安装时 Chrome 自带的 about:blank 标签会被导入默认分组；清掉它，列表和标签顺序更干净
  const junk = (await entriesData()).filter((e) => e.url === 'about:blank' || e.url.startsWith('chrome://newtab'));
  if (junk.length) await cmd('removeEntries', junk.map((e) => e.id));
  await sleep(500);
  const defaultSpace = await spaceByName('默认');
  const personalId = await cmd('createSpace', '个人', '🎮');
  const workId = await cmd('createSpace', '工作', '💼');
  const defaultGroup = await defaultGroupOf(defaultSpace.id);
  const tidyId = await cmd('createGroup', defaultSpace.id, '整理');
  const projectId = await cmd('createGroup', personalId, '项目');
  await cmd('createGroup', workId, '文档');
  for (const n of PAGES) ids[n] = (await waitFor(() => findEntry(`/${n}`), { label: `条目 /${n}` })).id;
  // 默认/默认分组：alpha、beta、refresh、delta、epsilon、closed、restore-a、restore-b、zeta、eta、theta；整理：gamma
  await moveEntryToGroup(ids.gamma, tidyId);
  for (const n of ['alpha', 'beta', 'refresh', 'delta', 'epsilon', 'closed', 'restore-a', 'restore-b', 'zeta', 'eta', 'theta']) {
    await moveEntryToGroup(ids[n], defaultGroup.id);
  }
  // 关闭 3 个条目：给「刷新禁用」和「重启恢复」用
  for (const n of ['closed', 'restore-a', 'restore-b']) await cmd('closeEntries', [ids[n]]);
  await sleep(800);
  const sorted0 = await sortedSpaceNames();
  check(
    (await panel.getByText('页面 beta', { exact: true }).isVisible()) && sorted0.join(',') === '默认,个人,工作',
    `侧边栏就绪：Space 顺序 ${sorted0.join(' / ')}，默认 Space 有「默认」「整理」分组和条目`,
  );

  // ======================================================================
  // 4. 子菜单可达性：休眠时间 → 15 分钟；指针绕过相邻项不提前消失；hover 高亮；外观子菜单
  // ======================================================================
  section('4. 条目右键菜单顺序 / 子菜单可达性与高亮');
  await openEntryMenu('页面 gamma');
  const expectedOrder = ['打开', '编辑条目…', '新加标签页（在下方）', '刷新', '移动…', '保活', '休眠时间', '保活此域名', '回到初始页', '复制链接', '关闭', '移除'];
  const menuTexts = (await menu().locator('[role="menuitem"], [role="menuitemcheckbox"]').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
  const orderPos = expectedOrder.map((label) => menuTexts.findIndex((t) => t.startsWith(label)));
  check(orderPos.every((p, i) => p >= 0 && (i === 0 || p > orderPos[i - 1])), `条目右键菜单顺序正确：${menuTexts.join(' / ')}`);
  check(
    !menuTexts.some((t) => t.startsWith('移到分组') || t.startsWith('移到 Space')),
    '条目右键菜单不再有「移到分组」「移到 Space」子菜单（合并成「移动…」）',
  );

  // 休眠时间子菜单
  {
    const trigger = menu().locator('[data-slot="dropdown-menu-sub-trigger"]').filter({ hasText: '休眠时间' });
    await trigger.hover();
    await submenu().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    const subBox = await submenu().boundingBox();
    const triggerBox = await trigger.boundingBox();
    const side = await submenu().getAttribute('data-side');
    const vp = await panel.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    check(side === 'bottom' || side === 'top', `「休眠时间」子菜单 data-side=${side}（上下展开，不是 left/right）`);
    const below = side === 'bottom' && subBox.y >= triggerBox.y + triggerBox.height - 2;
    const above = side === 'top' && subBox.y + subBox.height <= triggerBox.y + 2;
    check(below || above, `子菜单在触发项${side === 'top' ? '上方' : '下方'}，没有左右展开`);
    check(
      subBox.x >= 0 && subBox.x + subBox.width <= vp.w + 0.5 && subBox.y >= 0 && subBox.y + subBox.height <= vp.h + 0.5,
      `子菜单完全在 ${vp.w}×${vp.h} 侧边栏内（x=${Math.round(subBox.x)}–${Math.round(subBox.x + subBox.width)}，y=${Math.round(subBox.y)}–${Math.round(subBox.y + subBox.height)}）`,
    );

    const fifteen = submenu().locator('[role="menuitemcheckbox"]').filter({ hasText: '15 分钟' });
    const fifteenText = submenu().getByText('15 分钟', { exact: true });
    const bgOf = (loc) => loc.evaluate((el) => getComputedStyle(el.closest('[role="menuitemcheckbox"]')).backgroundColor);
    const baseBg = await bgOf(fifteen);

    // 指针先移到相邻菜单项（保活此域名），150ms 内不应收起子菜单；再移进子菜单
    const other = menu().locator('[role="menuitemcheckbox"]').filter({ hasText: '保活此域名' });
    const ob = await other.boundingBox();
    await panel.mouse.move(ob.x + 24, ob.y + ob.height / 2);
    await sleep(150);
    check(await submenu().isVisible(), '指针经过相邻菜单项时，子菜单不会立刻消失（320ms 收起延迟）');
    await fifteenText.hover();
    await sleep(150);
    check(await submenu().isVisible(), '指针移进子菜单后，子菜单保持打开');
    const hoverBg = await bgOf(fifteen);
    check(hoverBg !== baseBg && hoverBg !== 'rgba(0, 0, 0, 0)' && hoverBg !== 'transparent', `hover 子菜单项有高亮（背景 ${baseBg} → ${hoverBg}）`);
    await sleep(450);
    check(await submenu().isVisible(), '指针停在子菜单项上超过收起延迟后，子菜单仍保持打开');
    await panel.screenshot({ path: 'e2e/ui-submenu-hover.png' });
    console.log('截图：e2e/ui-submenu-hover.png');
    await fifteenText.click();
    await menu().waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    await waitFor(async () => (await findEntry('/gamma')).discardMinutes === 15, { label: 'gamma 的休眠时间保存为 15 分钟' });
    check(true, '右键「休眠时间 → 15 分钟」保存到条目');
    await sleep(200);
  }

  // 外观子菜单（≡ 主菜单）
  {
    await panel.getByRole('button', { name: '菜单', exact: true }).click();
    await menu().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(250);
    const trigger = menu().locator('[data-slot="dropdown-menu-sub-trigger"]').filter({ hasText: '外观' });
    await trigger.hover();
    await submenu().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(300);
    const side = await submenu().getAttribute('data-side');
    const subBox = await submenu().boundingBox();
    const vp = await panel.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    check(
      (side === 'bottom' || side === 'top') && subBox.x >= 0 && subBox.x + subBox.width <= vp.w + 0.5 && subBox.y >= 0 && subBox.y + subBox.height <= vp.h + 0.5,
      `「外观」子菜单也上下展开、在侧边栏内（data-side=${side}，x=${Math.round(subBox.x)}–${Math.round(subBox.x + subBox.width)}）`,
    );
    const labels = ['靛蓝', '石墨', '极光', '暮光', '跟随系统', '浅色', '深色'];
    const seen = [];
    for (const label of labels) if (await submenu().getByText(label, { exact: true }).isVisible().catch(() => false)) seen.push(label);
    check(seen.length === labels.length, `「外观」子菜单列出主题和明暗：${seen.join(' / ')}`);
    await closeMenu();
    check(!(await menu().isVisible().catch(() => false)), '关闭「外观」子菜单后菜单收起');
  }

  // ======================================================================
  // 5. Space 拖到 Space：中间合并（打开转分组对话框）；左右边缘排序；悬停切 Space
  // ======================================================================
  section('5. Space 拖到 Space：中间合并 / 左右排序 / 悬停切 Space');
  {
    // a) 工作 → 默认 中间：打开转分组对话框并预选「默认」（对话框本身就是确认）
    {
      const src = await spaceBox(workId);
      const dst = await spaceBox(defaultSpace.id);
      await nativeStart(src);
      await nativeTo(dst.x + dst.width / 2, dst.y + dst.height / 2);
      const drops = await dropAttrs('[data-space-drop]');
      check(drops.some((d) => d.row === defaultSpace.id && d.drop === 'merge'), '拖到 Space 中间 50% 时高亮 data-space-drop=merge');
      await nativeEnd();
      await dialog().waitFor({ state: 'visible', timeout: 3000 });
      check((await dialog().getByRole('heading').innerText()).trim() === '将 Space 转为分组', '松开后打开「将 Space 转为分组」对话框');
      const target = (await dialog().getByRole('combobox', { name: '目标 Space', exact: true }).innerText()).trim();
      check(target.includes('默认'), `目标 Space 已预选为「默认」（${target.replace(/\s+/g, ' ')}）`);
      check((await dialog().innerText()).includes('工作'), '对话框里的源 Space 是「工作」');
      await panel.screenshot({ path: 'e2e/ui-space-convert-preset.png' });
      console.log('截图：e2e/ui-space-convert-preset.png');
      await panel.keyboard.press('Escape');
      await dialog().waitFor({ state: 'hidden', timeout: 3000 });
      await sleep(350);
      check((await sortedSpaceNames()).join(',') === '默认,个人,工作', '取消后 Space 顺序不变');
      check((await panel.locator('[data-sonner-toast]').count()) === 0, '取消转分组不弹提示');
    }
    // b) 个人 → 工作 中间：悬停 500ms 切到工作后再松开，仍打开对话框并预选工作
    {
      const src = await spaceBox(personalId);
      const dst = await spaceBox(workId);
      await nativeStart(src);
      await nativeTo(dst.x + dst.width / 2, dst.y + dst.height / 2);
      await sleep(200);
      const drops = await dropAttrs('[data-space-drop]');
      check(drops.some((d) => d.row === workId && d.drop === 'merge'), '拖 Space 到目标中间区时高亮 merge');
      await sleep(650);
      await waitSpace('工作');
      check((await spaceHeader()) === '工作', '拖 Space 悬停中间区约 500ms 会打开目标 Space「工作」');
      await nativeEnd();
      await dialog().waitFor({ state: 'visible', timeout: 3000 });
      const target = (await dialog().getByRole('combobox', { name: '目标 Space', exact: true }).innerText()).trim();
      check(target.includes('工作') && (await dialog().innerText()).includes('个人'), `预选目标是「工作」、源 Space 是「个人」（${target.replace(/\s+/g, ' ')}）`);
      await panel.keyboard.press('Escape');
      await dialog().waitFor({ state: 'hidden', timeout: 3000 });
      await sleep(350);
      await cmd('switchSpace', normalWin, defaultSpace.id, { activate: false });
      await waitSpace('默认');
      await sleep(350);
    }
    // c) 工作 → 个人 左边缘：before 排序 + 撤销 toast
    {
      const src = await spaceBox(workId);
      const dst = await spaceBox(personalId);
      await nativeStart(src);
      await nativeTo(dst.x + 3, dst.y + dst.height / 2, 14);
      const drops = await dropAttrs('[data-space-drop]');
      check(drops.some((d) => d.row === personalId && d.drop === 'before'), '拖到目标 Space 左边缘高亮 data-space-drop=before');
      await nativeEnd();
      const order = await sortedSpaceNames();
      check(order.join(',') === '默认,工作,个人', `拖到左边缘后 Space 排序：${order.join(' / ')}`);
      const toast = toastWith('已调整 Space 顺序');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      check(await toast.getByRole('button', { name: '撤销', exact: true }).isVisible(), 'Space 排序后 toast「已调整 Space 顺序」带「撤销」');
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await sortedSpaceNames()).join(',') === '默认,个人,工作', { label: '撤销后 Space 顺序恢复' });
      check(true, '点「撤销」恢复 Space 顺序（左边缘排序）');
      await sleep(350);
    }
    // d) 默认 → 个人 右边缘：after 排序 + 撤销 toast
    {
      const src = await spaceBox(defaultSpace.id);
      const dst = await spaceBox(personalId);
      await nativeStart(src);
      await nativeTo(dst.x + dst.width - 3, dst.y + dst.height / 2, 14);
      const drops = await dropAttrs('[data-space-drop]');
      check(drops.some((d) => d.row === personalId && d.drop === 'after'), '拖到目标 Space 右边缘高亮 data-space-drop=after');
      await nativeEnd();
      const order = await sortedSpaceNames();
      check(order.join(',') === '个人,默认,工作', `拖到右边缘后 Space 排序：${order.join(' / ')}`);
      const toast = toastWith('已调整 Space 顺序');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await sortedSpaceNames()).join(',') === '默认,个人,工作', { label: '撤销后 Space 顺序恢复' });
      check(true, '点「撤销」恢复 Space 顺序（右边缘排序）');
      await waitFor(async () => (await panel.locator('[data-sonner-toast]').count()) === 0, { label: '撤销后提示条收起', timeout: 3000 });
      check(true, '撤销后提示条收起');
    }
    // e) 拖自己忽略
    {
      const box = await spaceBox(defaultSpace.id);
      await nativeStart(box);
      await nativeTo(box.x + box.width / 2, box.y + box.height / 2, 6);
      await sleep(200);
      const drops = await dropAttrs('[data-space-drop]');
      await nativeEnd();
      check(drops.length === 0 && !(await dialog().isVisible().catch(() => false)), '把 Space 拖到自己身上被忽略（不高亮、不弹对话框）');
      check((await sortedSpaceNames()).join(',') === '默认,个人,工作', '拖自己后 Space 顺序不变');
      await sleep(300);
      check((await dropAttrs('[data-space-drop]')).length === 0, '拖拽结束后没有残留的 data-space-drop 高亮');
    }
  }

  // ======================================================================
  // 1. 「移动…」MovePicker：结构 / 搜索 / 高亮 / 键盘 / 跨 Space 确认 / 撤销 / 多选条
  // ======================================================================
  section('1. MovePicker：结构、搜索过滤、hover 高亮、跨 Space 确认与撤销');
  {
    await openEntryMenu('页面 alpha');
    await menu().getByText('移动…', { exact: true }).click();
    await picker().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(380);
    const pop = pickerPop();
    check((await pop.count()) === 1, '点「移动…」打开 Popover 选择器');
    const pAttr = await pop.evaluate((el) => ({ aria: el.getAttribute('aria-label'), side: el.getAttribute('data-side'), box: el.getBoundingClientRect().toJSON() }));
    const vp = await panel.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    check(
      pAttr.aria === '移动…' && (pAttr.side === 'bottom' || pAttr.side === 'top') && pAttr.box.x >= 0 && pAttr.box.x + pAttr.box.width <= vp.w + 0.5 && pAttr.box.y >= 0 && pAttr.box.y + pAttr.box.height <= vp.h + 0.5,
      `选择器是 aria-label「移动…」的 Popover，data-side=${pAttr.side}，完整在 360×640 内（y=${Math.round(pAttr.box.y)}–${Math.round(pAttr.box.y + pAttr.box.height)}）`,
    );
    const q = panel.getByLabel('搜索目标 Space 或分组');
    check((await q.isVisible()) && (await q.getAttribute('placeholder')) === '搜索 Space 或分组…', '有搜索框（placeholder「搜索 Space 或分组…」）');

    // 当前 Space 头不可选、没有临时区
    const curHead = picker().locator('[data-move-kind="space"][aria-disabled="true"]');
    check((await curHead.count()) === 1 && (await curHead.innerText()).includes('默认') && (await curHead.innerText()).includes('当前'), '当前 Space 是带「当前」标记的不可选标题');
    check((await curHead.locator('[data-move-option]').count()) === 0, '当前 Space 标题没有 data-move-option（不可选）');
    const spaceRows = picker().locator('[data-move-option][data-move-kind="space"]');
    const spaceRowTexts = (await spaceRows.allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
    check(
      (await spaceRows.count()) === 2 && spaceRowTexts.some((t) => t.includes('个人') && t.includes('移到这个 Space')) && spaceRowTexts.some((t) => t.includes('工作') && t.includes('移到这个 Space')),
      `其他 Space 行可选并带「移到这个 Space」：${spaceRowTexts.join(' / ')}`,
    );
    const groupOpts = picker().locator('[data-move-option][data-move-kind="group"]');
    const groupTexts = (await groupOpts.allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
    const groupMeta = await groupOpts.evaluateAll((els) => els.map((e) => ({ space: e.getAttribute('data-space-id'), group: e.getAttribute('data-group-id'), text: e.textContent.trim() })));
    check(
      groupTexts.join(',') === '默认,整理,默认,项目,默认,文档' && groupMeta.every((g) => g.space && g.group) && !(await picker().innerText()).includes('临时'),
      `列出所有 Space 的默认/普通分组（不含临时区）：${groupTexts.join(' / ')}`,
    );
    check(groupTexts.filter((t) => t === '默认').length === 3, '每个 Space 的默认分组都显示为「默认」');

    // active 初始项、hover 高亮
    const activeOption = () => picker().locator('[data-move-option][aria-selected="true"]');
    const activeOf = async () => {
      if (!(await activeOption().count())) return null;
      return { text: (await activeOption().first().innerText()).replace(/\s+/g, ' ').trim(), cls: await activeOption().first().getAttribute('class') };
    };
    const a0 = await activeOf();
    check(a0 && a0.text.includes('默认') && a0.cls.includes('bg-accent'), `初始高亮第一项（${a0?.text}），有 bg-accent`);
    const projectOpt = groupOpts.filter({ hasText: '项目' });
    await projectOpt.hover();
    await sleep(150);
    const a1 = await activeOf();
    check(a1 && a1.text.includes('项目') && a1.cls.includes('bg-accent') && (await activeOption().count()) === 1, '鼠标悬停分组项时高亮切到它（aria-selected=true 且 class 含 bg-accent）');
    await panel.screenshot({ path: 'e2e/ui-move-picker.png' });
    console.log('截图：e2e/ui-move-picker.png');

    // 搜索 Space 名：保留该 Space 的全部分组
    await q.fill('个人');
    await sleep(280);
    const optTexts = async () => (await picker().locator('[data-move-option]').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
    const spaceNameGroupTexts = (await groupOpts.allInnerTexts()).map((s) => s.trim());
    const spaceNameMeta = await groupOpts.evaluateAll((els) => els.map((e) => e.getAttribute('data-space-id')));
    check(
      spaceNameGroupTexts.join(',') === '默认,项目' &&
        spaceNameMeta.every((s) => s === personalId) &&
        (await picker().locator('[data-move-kind="space"]').count()) === 1 &&
        (await picker().locator('[data-move-kind="space"][aria-disabled="true"]').count()) === 0,
      `搜索 Space 名「个人」只留「个人」并保留它的全部分组：${(await optTexts()).join(' / ')}`,
    );
    // 搜索分组名：只留匹配的分组
    await q.fill('项目');
    await sleep(280);
    const groupNameTexts = (await groupOpts.allInnerTexts()).map((s) => s.trim());
    const groupNameMeta = await groupOpts.evaluateAll((els) => els.map((e) => e.getAttribute('data-space-id')));
    check(
      groupNameTexts.join(',') === '项目' && groupNameMeta.every((s) => s === personalId) && !(await picker().innerText()).includes('整理') && !(await picker().innerText()).includes('文档'),
      `搜索分组名「项目」只留匹配分组：${await optTexts()}`,
    );
    // 无结果
    await q.fill('不存在');
    await sleep(280);
    check((await picker().locator('[data-move-option]').count()) === 0 && (await picker().innerText()).includes('没有匹配的 Space 或分组'), '搜索无结果时显示「没有匹配的 Space 或分组」');
    await q.fill('');
    await sleep(300);

    // 点分组行「项目」：跨 Space → 先弹确认；取消不改数据
    const alphaBefore = await findEntry('/alpha');
    await picker().locator('[data-move-option][data-move-kind="group"]').filter({ hasText: '项目' }).click();
    let dlg = await confirmDialog();
    let info = await confirmDialogInfo(dlg);
    check(info.title === '把 1 个条目移到「个人」？', `MovePicker 跨 Space 选分组后弹确认：${info.title}`);
    check(info.text.includes('条目会离开「默认」，移到「个人」的「项目」分组。'), '确认弹窗说明从哪个 Space 到哪个分组');
    await clickConfirm(dlg, false);
    let alphaNow = await findEntry('/alpha');
    check(
      alphaNow.spaceId === defaultSpace.id && alphaNow.groupId === alphaBefore.groupId && (await panel.locator('[data-sonner-toast]').count()) === 0,
      '取消跨 Space 移动：alpha 没动、不弹提示',
    );
    // 再选一次并确认 → 移动 + 撤销 toast（含「前往」）；点「撤销」恢复
    await openEntryMenu('页面 alpha');
    await menu().getByText('移动…', { exact: true }).click();
    await picker().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    await picker().locator('[data-move-option][data-move-kind="group"]').filter({ hasText: '项目' }).click();
    dlg = await confirmDialog();
    await clickConfirm(dlg, true);
    await waitFor(async () => {
      const e = await findEntry('/alpha');
      return e.spaceId === personalId && e.groupId === projectId;
    }, { label: 'alpha 移到个人/项目' });
    const moveToast = toastWith('已移到「个人」');
    await moveToast.waitFor({ state: 'visible', timeout: 4000 });
    check(
      (await moveToast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await moveToast.getByRole('button', { name: '前往', exact: true }).isVisible()),
      '确认后 alpha 移到「个人 / 项目」，toast「已移到「个人」」带「撤销」和「前往」',
    );
    await moveToast.getByRole('button', { name: '撤销', exact: true }).click();
    await waitFor(async () => {
      const e = await findEntry('/alpha');
      return e.spaceId === defaultSpace.id && e.groupId === alphaBefore.groupId;
    }, { label: '撤销后 alpha 回到默认' });
    await waitFor(async () => (await panel.locator('[data-sonner-toast]').count()) === 0, { label: '撤销后提示条收起', timeout: 3000 });
    alphaNow = await findEntry('/alpha');
    check(
      alphaNow.groupId === alphaBefore.groupId && (await spaceHeader()) === '默认' && (await panel.locator('[data-sonner-toast]').count()) === 0,
      '点「撤销」：alpha 回到「默认」原分组，视图不变（当前不在目标 Space）',
    );
    await sleep(300);
  }

  section('1. MovePicker：点其他 Space 行 = 移到该 Space（确认 + 前往）');
  {
    await openEntryMenu('页面 beta');
    await menu().getByText('移动…', { exact: true }).click();
    await picker().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    const workRow = picker().locator('[data-move-option][data-move-kind="space"]').filter({ hasText: '工作' });
    check(await workRow.isVisible(), '选择器里有「工作」行');
    await workRow.click();
    const dlg = await confirmDialog();
    const info = await confirmDialogInfo(dlg);
    check(info.title === '把 1 个条目移到「工作」？', '点其他 Space 行也弹确认（移到该 Space）');
    check(info.text.includes('临时条目会进入「工作」的临时区，其余条目进入它的默认分组。'), '确认弹窗说明移到 Space 的落点');
    await clickConfirm(dlg, true);
    await waitFor(async () => {
      const e = await findEntry('/beta');
      return e.spaceId === workId;
    }, { label: 'beta 移到工作' });
    const beta = await findEntry('/beta');
    const workDefault = await defaultGroupOf(workId);
    check(beta.groupId === workDefault.id, '确认后 beta 移到「工作」的默认分组');
    const toast = toastWith('已移到「工作」');
    await toast.waitFor({ state: 'visible', timeout: 4000 });
    check(
      (await toast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await toast.getByRole('button', { name: '前往', exact: true }).isVisible()),
      'toast「已移到「工作」」带「撤销」和「前往」',
    );
    await panel.mouse.move(5, 12);
    await sleep(250);
    await panel.screenshot({ path: 'e2e/ui-undo-toast.png' });
    console.log('截图：e2e/ui-undo-toast.png');
    await toast.getByRole('button', { name: '前往', exact: true }).click();
    await waitSpace('工作');
    await waitFor(async () => (await panel.getByText('页面 beta', { exact: true }).count()) > 0, { label: '「工作」列表显示 beta' });
    check((await spaceHeader()) === '工作' && (await panel.getByText('页面 beta', { exact: true }).isVisible()), '点「前往」切到「工作」，列表里能看到 beta');
    await clearToasts();
    await cmd('switchSpace', normalWin, defaultSpace.id, { activate: false });
    await waitSpace('默认');
    await sleep(450);
  }

  section('1. MovePicker：键盘 ↑↓ Enter 同 Space 移动（无确认 + 撤销）；Esc 关闭');
  {
    await openEntryMenu('页面 zeta');
    await menu().getByText('移动…', { exact: true }).click();
    await picker().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    const q = panel.getByLabel('搜索目标 Space 或分组');
    const activeText = async () => (await picker().locator('[data-move-option][aria-selected="true"]').first().innerText()).replace(/\s+/g, ' ').trim();
    check((await activeText()).includes('默认'), '键盘初始高亮第一项');
    await q.press('ArrowDown');
    await sleep(180);
    const moved = await activeText();
    check(moved.includes('整理'), `按 ↓ 高亮下一项「整理」（${moved}）`);
    await q.press('Enter');
    await waitFor(async () => (await findEntry('/zeta')).groupId === tidyId, { label: 'zeta 移到整理' });
    check((await dialog().count()) === 0, '同 Space 内 MovePicker 移动不弹确认弹窗');
    const sameToast = toastWith('已移到「整理」分组');
    await sameToast.waitFor({ state: 'visible', timeout: 4000 });
    check(
      (await sameToast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await sameToast.getByRole('button', { name: '前往', exact: true }).count()) === 0,
      '同 Space 移动 toast「已移到「整理」分组」带「撤销」、没有「前往」',
    );
    await sameToast.getByRole('button', { name: '撤销', exact: true }).click();
    await waitFor(async () => (await findEntry('/zeta')).groupId === defaultGroup.id, { label: '撤销后 zeta 回到默认分组' });
    check((await findEntry('/zeta')).groupId === defaultGroup.id && (await spaceHeader()) === '默认', '点「撤销」：zeta 回到「默认」分组');
    await sleep(300);
    // 再移一次到「整理」（后面的分组编辑测试会把 整理 连同 gamma、zeta 一起移到个人）
    await openEntryMenu('页面 zeta');
    await menu().getByText('移动…', { exact: true }).click();
    await picker().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    const q2 = panel.getByLabel('搜索目标 Space 或分组');
    await q2.press('ArrowDown');
    await sleep(160);
    await q2.press('Enter');
    await waitFor(async () => (await findEntry('/zeta')).groupId === tidyId, { label: '再次把 zeta 移到整理' });
    await clearToasts();
    await sleep(250);

    // Esc 关闭不移动
    const deltaBefore = await findEntry('/delta');
    await openEntryMenu('页面 delta');
    await menu().getByText('移动…', { exact: true }).click();
    await picker().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    await panel.keyboard.press('Escape');
    await picker().waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    await sleep(300);
    const deltaAfter = await findEntry('/delta');
    check(
      (await picker().count()) === 0 && deltaAfter.spaceId === deltaBefore.spaceId && deltaAfter.groupId === deltaBefore.groupId && (await dialog().count()) === 0,
      '按 Esc 关闭 MovePicker 且不移动条目、不弹确认',
    );
  }

  section('1. 多选条「移动…」：确认取消不清空选择、确认后才清空');
  {
    // eta、theta 还在 默认/默认 分组；Meta（⌘）点击多选（控件同时支持 Ctrl / Meta）
    await panel.getByText('页面 eta', { exact: true }).click({ modifiers: ['Meta'] });
    await sleep(220);
    await panel.getByText('页面 theta', { exact: true }).click({ modifiers: ['Meta'] });
    await sleep(350);
    check(await panel.getByRole('button', { name: '移动…', exact: true }).isVisible(), '多选条出现「移动…」按钮');
    check(await panel.locator('div.bg-selection').first().isVisible(), '多选操作条显示');
    const selectedCount = () => panel.locator('div[aria-selected="true"]').count();
    await panel.getByRole('button', { name: '移动…', exact: true }).click();
    await picker().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    check(await picker().isVisible(), '多选条「移动…」也打开 MovePicker');
    await picker().locator('[data-move-option][data-move-kind="group"]').filter({ hasText: '项目' }).click();
    let dlg = await confirmDialog();
    let info = await confirmDialogInfo(dlg);
    check(info.title === '把 2 个条目移到「个人」？', `多选跨 Space 移动确认标题带条目数：${info.title}`);
    await clickConfirm(dlg, false);
    check(
      (await selectedCount()) === 2 && (await panel.getByRole('button', { name: '移动…', exact: true }).isVisible()) && (await findEntry('/eta')).spaceId === defaultSpace.id && (await findEntry('/theta')).spaceId === defaultSpace.id,
      '确认取消：eta、theta 没动，选择保留（仍选中 2 项、操作条还在）',
    );
    await panel.getByRole('button', { name: '移动…', exact: true }).click();
    await picker().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    await picker().locator('[data-move-option][data-move-kind="group"]').filter({ hasText: '项目' }).click();
    dlg = await confirmDialog();
    await clickConfirm(dlg, true);
    await waitFor(async () => {
      const es = await entriesData();
      const eta = es.find((e) => e.url === `${base}/eta`);
      const theta = es.find((e) => e.url === `${base}/theta`);
      return eta?.spaceId === personalId && eta?.groupId === projectId && theta?.spaceId === personalId && theta?.groupId === projectId;
    }, { label: 'eta、theta 一起移到个人/项目' });
    check(true, '确认后 eta、theta 一起移到「个人 / 项目」');
    const toast = toastWith('已移到「个人」');
    await toast.waitFor({ state: 'visible', timeout: 4000 });
    check(await toast.getByRole('button', { name: '前往', exact: true }).isVisible(), '多选跨 Space 移动 toast 带「前往」');
    await waitFor(async () => !(await panel.getByRole('button', { name: '移动…', exact: true }).isVisible().catch(() => false)), { label: '多选条收起' });
    check((await selectedCount()) === 0, '确认成功后才清空选择、收起操作条');
    await clearToasts();
    await sleep(300);
  }

  // ======================================================================
  // 3. 条目编辑：只剩标题 / 网址
  // ======================================================================
  section('3. 编辑条目：只有标题和网址，不再有位置/移动控件');
  const epsilonBefore = await findEntry('/epsilon');
  const epsilonUrl = epsilonBefore.url;
  {
    await openEntryMenu('页面 epsilon');
    await menu().getByText('编辑条目…', { exact: true }).click();
    const dlg = dialog();
    await dlg.waitFor({ state: 'visible', timeout: 4000 });
    const box = await dlg.boundingBox();
    check(box.width >= 300, `「编辑条目」对话框占满窄侧边栏（${Math.round(box.width)}×${Math.round(box.height)}）`);
    check((await dlg.getByRole('heading').innerText()).trim() === '编辑条目', '对话框标题是「编辑条目」');
    const titleInput = dlg.getByLabel('标题', { exact: true });
    const urlInput = dlg.getByLabel('网址', { exact: true });
    check((await titleInput.inputValue()) === '页面 epsilon' && (await urlInput.inputValue()) === epsilonUrl, '预填了条目的标题和网址');
    check(
      (await dlg.getByRole('combobox').count()) === 0 &&
        !(await dlg.innerText()).includes('所在位置') &&
        !(await dlg.innerText()).includes('移动到') &&
        (await dlg.getByText('当前', { exact: true }).count()) === 0,
      '对话框里没有「移到 Space / 移到分组 / 所在位置」等移动控件',
    );
    // 空网址校验
    await urlInput.fill('');
    await dlg.getByRole('button', { name: '保存' }).click();
    await dlg.getByRole('alert').waitFor({ state: 'visible', timeout: 2000 });
    check((await dlg.getByRole('alert').innerText()).trim() === '请填写网址', '空网址时提示「请填写网址」');
    check(await dlg.isVisible(), '校验失败后对话框仍打开');
    await urlInput.fill(epsilonUrl);
    await titleInput.fill('页面 epsilon 改名');
    await sleep(150);
    await panel.screenshot({ path: 'e2e/ui-entry-editor.png' });
    console.log('截图：e2e/ui-entry-editor.png');
    await dlg.getByRole('button', { name: '保存' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 4000 });
    const after = await findEntry('/epsilon');
    check(after.title === '页面 epsilon 改名' && after.url === epsilonUrl, '保存后标题已改、网址不变');
    check(after.spaceId === defaultSpace.id && after.groupId === defaultGroup.id, '编辑条目不会改变所在 Space / 分组');
    check((await panel.locator('[data-sonner-toast]').filter({ hasText: '已移到' }).count()) === 0, '只改标题不弹「已移到」提示');
    await sleep(300);
  }

  // ======================================================================
  // 3. 固定分组（临时区 / 默认分组）不能移动；编辑分组：悬停 ✎ 改名/改色并移 Space
  // ======================================================================
  section('3. 固定分组（临时区 / 默认分组）不能移动');
  const checkFixedGroup = async (label, trigger) => {
    await openMenuAt(trigger);
    check(await menu().getByText('图标和颜色…', { exact: true }).isVisible(), `${label}右键菜单是「图标和颜色…」`);
    check((await menu().getByText('编辑分组…', { exact: true }).count()) === 0, `${label}右键菜单没有「编辑分组…」`);
    await menu().getByText('图标和颜色…', { exact: true }).click();
    const d = dialog();
    await d.waitFor({ state: 'visible', timeout: 3000 });
    check((await d.getByRole('heading').innerText()).trim() === '图标和颜色…', `${label}打开「图标和颜色…」对话框`);
    check(await d.getByText('临时区和默认分组固定在当前 Space，不能移动。').isVisible(), `${label}对话框说明固定在当前 Space`);
    check((await d.getByRole('combobox', { name: '所在 Space' }).count()) === 0, `${label}没有「所在 Space」选择器`);
    check(await d.getByLabel('名称', { exact: true }).isDisabled(), `${label}名称不可改`);
    await d.getByRole('button', { name: '关闭', exact: true }).click();
    await d.waitFor({ state: 'hidden', timeout: 3000 });
    await sleep(200);
  };
  await checkFixedGroup('临时区', panel.locator('button:has(span.italic)').first());
  await checkFixedGroup('默认分组', panel.locator('button[aria-expanded]').filter({ hasText: '默认' }).first());

  section('3. 编辑分组：悬停 ✎ 改名 / 改色并移到另一个 Space；toast 带撤销+前往，撤销恢复');
  {
    const tidyBefore = (await groupsData()).find((g) => g.id === tidyId);
    const gammaBefore = await findEntry('/gamma');
    const tidyBtn = panel.locator('button[aria-expanded]').filter({ hasText: '整理' }).first();
    await openMenuAt(tidyBtn);
    check(await menu().getByText('编辑分组…', { exact: true }).isVisible(), '普通分组右键菜单有「编辑分组…」');
    await closeMenu();
    await tidyBtn.hover();
    // exact：分组行本身是 role=button（名字里也含「编辑分组…」），这里只点悬停出现的铅笔按钮
    const pencil = panel.getByRole('button', { name: '编辑分组…', exact: true });
    await pencil.waitFor({ state: 'visible', timeout: 2500 });
    await pencil.click();
    const dlg = dialog();
    await dlg.waitFor({ state: 'visible', timeout: 3000 });
    check((await dlg.getByRole('heading').innerText()).trim() === '编辑分组', '悬停 ✎ 打开「编辑分组」对话框');
    check((await dlg.getByLabel('名称', { exact: true }).inputValue()) === '整理', '预填分组名称「整理」');
    check((await dlg.getByRole('combobox', { name: '所在 Space', exact: true }).innerText()).includes('默认'), '「所在 Space」默认是当前 Space');
    await dlg.getByLabel('名称', { exact: true }).fill('读书笔记');
    await dlg.getByRole('button', { name: '#10b981' }).click();
    await pickOption(dlg, '所在 Space', /个人/);
    await sleep(200);
    await panel.screenshot({ path: 'e2e/ui-group-edit-move.png' });
    console.log('截图：e2e/ui-group-edit-move.png');
    await dlg.getByRole('button', { name: '确定' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 4000 });

    const movedToast = toastWith('分组已移到「个人」');
    await movedToast.waitFor({ state: 'visible', timeout: 4000 });
    check(
      (await movedToast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await movedToast.getByRole('button', { name: '前往', exact: true }).isVisible()),
      '分组编辑跨 Space 移动后的 toast 同时有「撤销」和「前往」',
    );
    const gAfter = (await groupsData()).find((g) => g.id === tidyId);
    const gamma = await findEntry('/gamma');
    const zeta = await findEntry('/zeta');
    check(gAfter?.name === '读书笔记' && gAfter?.color === '#10b981', `分组改名、改色（${gAfter?.name} / ${gAfter?.color}）`);
    check(gAfter?.spaceId === personalId, '分组已移到「个人」');
    check(gamma?.spaceId === personalId && gamma?.groupId === tidyId && zeta?.spaceId === personalId && zeta?.groupId === tidyId, '组里的 gamma、zeta 都跟着换到「个人」，仍属于该分组');
    // 撤销：分组恢复原名称/颜色/位置，条目回到原 Space
    await movedToast.getByRole('button', { name: '撤销', exact: true }).click();
    await waitFor(async () => {
      const g = (await groupsData()).find((x) => x.id === tidyId);
      return g?.spaceId === defaultSpace.id && g?.name === '整理';
    }, { label: '撤销后分组回到默认' });
    const gRestored = (await groupsData()).find((g) => g.id === tidyId);
    const gammaAfter = await findEntry('/gamma');
    const zetaAfter = await findEntry('/zeta');
    check(
      gRestored?.name === '整理' && gRestored?.color === tidyBefore.color && gRestored?.spaceId === defaultSpace.id,
      `点「撤销」：分组恢复原名、原颜色和原 Space（${gRestored?.name} / ${gRestored?.color}）`,
    );
    check(
      gammaAfter?.spaceId === defaultSpace.id && gammaAfter?.groupId === tidyId && gammaAfter?.order === gammaBefore.order && zetaAfter?.spaceId === defaultSpace.id && zetaAfter?.groupId === tidyId,
      '点「撤销」：gamma、zeta 回到「默认 / 整理」，条目原顺序恢复',
    );
    await waitFor(async () => (await panel.getByText('整理', { exact: true }).count()) > 0, { label: '默认列表恢复「整理」分组' });
    check(
      (await spaceHeader()) === '默认' && (await panel.getByText('整理', { exact: true }).isVisible()) && (await panel.getByText('读书笔记', { exact: true }).count()) === 0,
      '撤销后视图还在「默认」，列表里恢复「整理」、不再有「读书笔记」',
    );
    await sleep(350);
  }

  // ======================================================================
  // 3. DialogHost 的确认 / 表单弹窗也有关闭按钮
  // ======================================================================
  section('3. DialogHost 的确认 / 表单弹窗：有 X 关闭按钮，Esc 也能取消');
  {
    await openMenuAt(panel.locator('button:has(span.italic)').first());
    await menu().getByText('全部移入新分组…', { exact: true }).click();
    const formDlg = dialog();
    await formDlg.waitFor({ state: 'visible', timeout: 3000 });
    check((await formDlg.getByRole('heading').innerText()).trim() === '全部移入新分组…', '打开「全部移入新分组…」表单弹窗');
    const formClose = formDlg.locator('[data-slot="dialog-close"]');
    check(
      (await formClose.isVisible()) && (await formDlg.getByRole('button', { name: '关闭', exact: true }).isVisible()),
      '表单弹窗右上角有 X 关闭按钮（aria-label「关闭」）',
    );
    const groupsBefore = (await groupsData()).length;
    await formClose.click();
    await formDlg.waitFor({ state: 'hidden', timeout: 3000 });
    await sleep(250);
    check((await groupsData()).length === groupsBefore, '点 X 取消表单弹窗：没有新建分组');

    const tmpGroupId = await cmd('createGroup', defaultSpace.id, '待删');
    const tmpBtn = panel.locator('button[aria-expanded]').filter({ hasText: '待删' }).first();
    await tmpBtn.waitFor({ state: 'visible', timeout: 3000 });
    await openMenuAt(tmpBtn);
    await menu().getByText('删除分组', { exact: true }).click();
    const confirmDlg = dialog();
    await confirmDlg.waitFor({ state: 'visible', timeout: 3000 });
    check((await confirmDlg.getByRole('heading').innerText()).trim() === '删除分组「待删」？其中条目会移入「最近移除」。', '打开删除分组的确认弹窗');
    check(await confirmDlg.locator('[data-slot="dialog-close"]').isVisible(), '确认弹窗右上角有 X 关闭按钮');
    await panel.keyboard.press('Escape');
    await confirmDlg.waitFor({ state: 'hidden', timeout: 3000 });
    await sleep(250);
    check((await groupsData()).some((g) => g.id === tmpGroupId), '按 Esc 取消确认弹窗：分组仍在');
    await cmd('deleteGroup', tmpGroupId);
    await waitFor(async () => (await panel.getByText('待删', { exact: true }).count()) === 0, { label: '清理临时分组' });
  }

  // ======================================================================
  // 5. 右键「刷新」；「新加标签页（在下方）」
  // ======================================================================
  section('5. 右键「刷新」让页面重新请求');
  {
    const before = hits.get('/refresh') ?? 0;
    await openEntryMenu('页面 refresh');
    const refreshItem = menu().getByRole('menuitem', { name: '刷新' });
    check(!(await itemDisabled(refreshItem)), '已打开条目的「刷新」可用');
    await refreshItem.click();
    await waitFor(() => (hits.get('/refresh') ?? 0) > before, { label: '刷新后本地服务器重新收到请求', timeout: 6000 });
    check((hits.get('/refresh') ?? 0) > before, `右键「刷新」让页面重新请求（请求数 ${before} → ${hits.get('/refresh')}）`);
    const refreshEntry = await findEntry('/refresh');
    const refreshRaw = (await idbAll('entries')).find((e) => e.id === refreshEntry.id);
    check(
      refreshRaw.tabId >= 0 && (await tabsInNormalWindow()).some((t) => t.id === refreshRaw.tabId && t.url.endsWith('/refresh')),
      '刷新后条目仍绑定着原来的标签',
    );
    await sleep(350);
    await openEntryMenu('页面 closed');
    check(await itemDisabled(menu().getByRole('menuitem', { name: '刷新' })), '已关闭条目的「刷新」禁用');
    await closeMenu();
  }

  section('5. 右键「新加标签页（在下方）」：同分组、排在条目正下方');
  {
    await clearToasts();
    const beforeIds = new Set((await entriesData()).map((e) => e.id));
    const deltaBefore = await findEntry('/delta');
    await openEntryMenu('页面 delta');
    await menu().getByText('新加标签页（在下方）', { exact: true }).click();
    await menu().waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    const newEntry = await waitFor(
      async () => {
        const fresh = (await entriesData()).filter((e) => !beforeIds.has(e.id));
        return fresh.length === 1 ? fresh[0] : null;
      },
      { label: '「新加标签页」产生的新条目', timeout: 6000 },
    );
    check(newEntry.spaceId === deltaBefore.spaceId && newEntry.groupId === deltaBefore.groupId, '新标签页的条目放进 delta 所在的分组 / Space');
    await waitFor(
      async () => {
        const list = (await entriesData()).filter((e) => e.groupId === deltaBefore.groupId);
        const sorted = [...list].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
        const i = sorted.findIndex((e) => e.id === deltaBefore.id);
        const j = sorted.findIndex((e) => e.id === newEntry.id);
        return i >= 0 && j === i + 1;
      },
      { label: '新条目排在 delta 后面', timeout: 5000 },
    );
    const siblings = (await entriesData())
      .filter((e) => e.groupId === deltaBefore.groupId)
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
    const si = siblings.findIndex((e) => e.id === deltaBefore.id);
    const ni = siblings.findIndex((e) => e.id === newEntry.id);
    const ei = siblings.findIndex((e) => e.url.endsWith('/epsilon'));
    check(ni === si + 1 && ei === ni + 1, `分组内顺序：delta → 新标签页 → epsilon（${siblings.map((e) => e.title || e.url).join(' / ')}）`);

    const rowUrlIndex = async (match) => (await rows()).findIndex((r) => match(r.url));
    await waitFor(async () => (await rowUrlIndex((u) => u.startsWith('chrome://newtab'))) >= 0, { label: '侧边栏显示新标签页', timeout: 5000 });
    const rDelta = await rowUrlIndex((u) => u.endsWith('/delta'));
    const rNew = await rowUrlIndex((u) => u.startsWith('chrome://newtab'));
    const rEps = await rowUrlIndex((u) => u.endsWith('/epsilon'));
    check(rNew === rDelta + 1 && rEps === rNew + 1, `侧边栏顺序：delta → 新标签页 → epsilon（行 ${rDelta} / ${rNew} / ${rEps}）`);

    const rawEntries = await idbAll('entries');
    const rawDelta = rawEntries.find((e) => e.id === deltaBefore.id);
    const rawNew = rawEntries.find((e) => e.id === newEntry.id);
    check(rawNew.tabId >= 0, '新标签页的条目绑定了真实标签');
    await waitFor(
      async () => {
        const tabs = await tabsInNormalWindow();
        const d = tabs.find((t) => t.id === rawDelta.tabId);
        const n = tabs.find((t) => t.id === rawNew.tabId);
        return !!d && !!n && n.index === d.index + 1;
      },
      { label: 'Chrome 标签栏顺序同步', timeout: 6000 },
    );
    const wTabs = await tabsInNormalWindow();
    const dTab = wTabs.find((t) => t.id === rawDelta.tabId);
    const nTab = wTabs.find((t) => t.id === rawNew.tabId);
    check(nTab && dTab && nTab.index === dTab.index + 1, `Chrome 标签栏：新标签页紧跟在 delta 后面（index ${dTab?.index} → ${nTab?.index}）`);
    check(nTab.url.startsWith('chrome://newtab') && nTab.active, `新标签页是 chrome://newtab 且处于激活（${nTab.url}）`);
    await sleep(700);
    const freshNow = (await entriesData()).filter((e) => !beforeIds.has(e.id));
    check(freshNow.length === 1, `没有产生临时幽灵条目（新增 ${freshNow.length} 条）`);
  }

  // ======================================================================
  // 2. Space 转为分组（新 UI）：主分组图标/颜色/名称 + 目标 Space Select + 并入
  // ======================================================================
  section('4. Space 转为分组：主分组可改图标/颜色/名称 + 目标 Select（并入）');
  {
    const mergeSrcId = await cmd('createSpace', '并入测试', '🧪', '#f59e0b');
    const mergeSrc = (await data()).spaces.find((s) => s.id === mergeSrcId);
    const g0 = (await groupsData()).filter((g) => g.spaceId === mergeSrcId);
    const mergeTemp = g0.find((g) => g.kind === 'temp');
    const mergeDef = g0.find((g) => g.kind === 'default');
    const mergeDesign = await cmd('createGroup', mergeSrcId, '设计');
    const mergeDev = await cmd('createGroup', mergeSrcId, '开发');
    const m = await openTabs(['/m1', '/m2', '/m3', '/m4', '/m5']);
    await cmd('moveEntries', [m['/m1'].id], mergeTemp.id, null);
    await cmd('moveEntries', [m['/m2'].id], mergeDef.id, null);
    await cmd('moveEntries', [m['/m3'].id, m['/m4'].id], mergeDesign, null);
    await cmd('moveEntries', [m['/m5'].id], mergeDev, null);
    await sleep(600);
    const mIds = Object.values(m).map((e) => e.id);
    const mTabIds = Object.fromEntries((await idbAll('entries')).filter((e) => mIds.includes(e.id)).map((e) => [e.id, e.tabId]));
    check(mIds.every((id) => mTabIds[id] >= 0), '准备：并入测试 Space 的条目都已打开');

    await openMenuAt(panel.locator('button[aria-label^="并入测试"]'));
    check(await menu().getByText('转为分组…', { exact: true }).isVisible(), 'Space 右键菜单有「转为分组…」');
    await menu().getByText('转为分组…', { exact: true }).click();
    const dlg = dialog();
    await dlg.waitFor({ state: 'visible', timeout: 3000 });
    await sleep(300);
    check((await dlg.getByRole('heading').innerText()).trim() === '将 Space 转为分组', '打开「将 Space 转为分组」对话框');
    check((await dlg.getByLabel('新分组名称', { exact: true }).inputValue()) === '并入测试', '新分组名称默认沿用原 Space 名');
    check((await dlg.getByRole('radio', { name: '并入新分组' }).isChecked()), '默认选「并入新分组」');
    // 校验 1：未选目标 Space
    await dlg.getByRole('button', { name: '转换' }).click();
    await dlg.getByRole('alert').waitFor({ state: 'visible', timeout: 2000 });
    check((await dlg.getByRole('alert').innerText()).trim() === '请选择一个目标 Space，或者新建一个', '未选目标 Space 就提交时 role=alert 提示');
    // 校验 2：空分组名
    await dlg.getByLabel('新分组名称', { exact: true }).fill('');
    await dlg.getByRole('button', { name: '转换' }).click();
    await sleep(200);
    check((await dlg.getByRole('alert').innerText()).trim() === '请填写分组名称', '新分组名称为空时提示「请填写分组名称」');
    // 改主分组：名称、图标、颜色（IconPicker Popover）
    await dlg.getByLabel('新分组名称', { exact: true }).fill('合并分组');
    await dlg.getByRole('button', { name: '编辑新分组的图标和颜色', exact: true }).click();
    await iconPop().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    check(
      (await iconPop().getByLabel('搜索图标').isVisible()) &&
        (await iconPop().getByText('Emoji', { exact: true }).isVisible()) &&
        (await iconPop().getByText('图标', { exact: true }).isVisible()) &&
        (await iconPop().getByText('自定义图片', { exact: true }).isVisible()) &&
        (await iconPop().getByRole('button', { name: '无图标' }).isVisible()),
      '点主分组图标按钮打开 IconPicker（搜索 / Emoji / 图标 / 自定义图片 / 无图标）',
    );
    await iconPop().getByText('图标', { exact: true }).click();
    await sleep(280);
    const lucideBtn = iconPop().locator('button[title="BookOpen"]');
    check(await lucideBtn.isVisible(), 'IconPicker 的「图标」tab 列出可选的内置 SVG 图标');
    await lucideBtn.click();
    await sleep(180);
    await iconPop().getByText('Emoji', { exact: true }).click();
    await sleep(220);
    await iconPop().getByLabel('搜索图标').fill('读书');
    await sleep(300);
    await panel.getByTestId('icon-search-results').getByRole('button', { name: '📚' }).click();
    await sleep(200);
    await iconPop().getByRole('button', { name: '#10b981' }).click();
    await sleep(200);
    await panel.keyboard.press('Escape');
    await sleep(400);
    check((await iconPop().count()) === 0 && (await dlg.isVisible()), 'Esc 只关闭 IconPicker，对话仍打开');
    await pickOption(dlg, '目标 Space', /工作/);
    check((await dlg.getByRole('combobox', { name: '目标 Space', exact: true }).innerText()).includes('工作'), '目标 Space 用 Select 选为「工作」');
    await dlg.evaluate((el) => {
      el.scrollTop = 0;
    });
    await sleep(250);
    await panel.screenshot({ path: 'e2e/ui-convert-space.png' });
    console.log('截图：e2e/ui-convert-space.png');
    await dlg.getByRole('button', { name: '转换' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 6000 });

    const mergeToast = toastWith('已将「并入测试」转为「工作」里的分组');
    await mergeToast.waitFor({ state: 'visible', timeout: 5000 });
    check(
      (await mergeToast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await mergeToast.getByRole('button', { name: '前往', exact: true }).isVisible()),
      '非当前 Space 转换后 toast 带「撤销」和「前往」',
    );
    const after = await data();
    check(!after.spaces.some((s) => s.name === '并入测试'), '源 Space「并入测试」已删除');
    const mergedGroup = after.groups.find((g) => g.spaceId === workId && g.name === '合并分组');
    check(!!mergedGroup && mergedGroup.kind === 'normal', '目标 Space「工作」里出现改名后的主分组「合并分组」');
    check(mergedGroup?.icon?.value === '📚' && mergedGroup?.color === '#10b981', `主分组使用改后的图标和颜色（${mergedGroup?.icon?.value} / ${mergedGroup?.color}）`);
    const mAfter = after.entries.filter((e) => mIds.includes(e.id));
    check(mAfter.length === 5 && mAfter.every((e) => e.spaceId === workId && e.groupId === mergedGroup?.id), '临时区、默认分组、普通分组的条目都并入主分组');
    const mOrder = [...mAfter].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)).map((e) => '/' + e.url.split('/').pop());
    check(mOrder.join(',') === '/m1,/m2,/m3,/m4,/m5', `并入后保持原来的显示顺序（${mOrder.join(' / ')}）`);
    const mRawAfter = (await idbAll('entries')).filter((e) => mIds.includes(e.id));
    const tabsAfter = await tabsAll();
    check(mRawAfter.every((e) => e.tabId >= 0 && e.tabId === mTabIds[e.id]), '已打开的标签仍绑定着原条目（tabId 未变）');
    check(mIds.every((id) => tabsAfter.some((t) => t.id === mTabIds[id])), '转换没有关闭已打开的标签');
    await mergeToast.getByRole('button', { name: '前往' }).click();
    await waitSpace('工作');
    await waitFor(async () => (await panel.getByText('合并分组', { exact: true }).count()) > 0, { label: '「工作」列表出现合并分组' });
    check(await panel.getByText('合并分组', { exact: true }).isVisible(), '点「前往」切到「工作」，列表里出现「合并分组」');
    await clearToasts();
    await cmd('switchSpace', normalWin, defaultSpace.id, { activate: false });
    await waitSpace('默认');
    await sleep(300);
  }

  // ======================================================================
  // 2. Space 转为分组：分别创建分组（每张卡片可改名称 / 图标 / 颜色 / 放到哪个 Space）
  // ======================================================================
  section('4. Space 转为分组：分别创建分组，拆分卡片可改名称/图标/颜色/目标 Space');
  {
    const splitSrcId = await cmd('createSpace', '分离测试', '🧩', '#3b82f6');
    const g0 = (await groupsData()).filter((g) => g.spaceId === splitSrcId);
    const splitTemp = g0.find((g) => g.kind === 'temp');
    const splitDef = g0.find((g) => g.kind === 'default');
    const splitA = await cmd('createGroup', splitSrcId, '甲');
    const splitB = await cmd('createGroup', splitSrcId, '乙');
    const beforeGroups = (await groupsData()).filter((g) => g.id === splitA || g.id === splitB);
    const s = await openTabs(['/s1', '/s2', '/s3', '/s4']);
    await cmd('moveEntries', [s['/s1'].id], splitTemp.id, null);
    await cmd('moveEntries', [s['/s2'].id], splitDef.id, null);
    await cmd('moveEntries', [s['/s3'].id], splitA, null);
    await cmd('moveEntries', [s['/s4'].id], splitB, null);
    await sleep(500);

    await openMenuAt(panel.locator('button[aria-label^="分离测试"]'));
    await menu().getByText('转为分组…', { exact: true }).click();
    const dlg = dialog();
    await dlg.waitFor({ state: 'visible', timeout: 3000 });
    await sleep(300);
    check((await dlg.getByRole('combobox', { name: '目标 Space', exact: true }).innerText()).trim() === '目标 Space', '未选目标 Space 时 Select 显示占位「目标 Space」');
    await pickOption(dlg, '目标 Space', /工作/);
    await dlg.getByRole('radio', { name: '分别创建分组' }).click();
    await sleep(400);
    check((await panel.locator('[data-split-row]').count()) === 2, '选「分别创建分组」后每个源普通分组渲染一张 [data-split-row] 卡片');
    const rowA = panel.locator(`[data-split-row="${splitA}"]`);
    const rowB = panel.locator(`[data-split-row="${splitB}"]`);
    check(
      (await rowA.getByLabel('甲 的分组名称', { exact: true }).inputValue()) === '分离测试-甲' &&
        (await rowB.getByLabel('乙 的分组名称', { exact: true }).inputValue()) === '分离测试-乙',
      '拆分卡片默认名称是「Space 名-分组名」',
    );
    check(
      ((await rowA.getByRole('combobox', { name: '甲 放到 Space', exact: true }).innerText()).includes('跟随主目标（工作）')) &&
        ((await rowB.getByRole('combobox', { name: '乙 放到 Space', exact: true }).innerText()).includes('跟随主目标（工作）')),
      '拆分卡片的 Space Select 首项是「跟随主目标（工作）」',
    );

    // 编辑 甲：改名、改图标和颜色、放到「个人」
    await rowA.getByLabel('甲 的分组名称', { exact: true }).fill('甲组改名');
    await rowA.getByRole('button', { name: '编辑「甲」的图标和颜色', exact: true }).click();
    await iconPop().waitFor({ state: 'visible', timeout: 3000 });
    await sleep(350);
    await iconPop().getByLabel('搜索图标').fill('读书');
    await sleep(280);
    await panel.getByTestId('icon-search-results').getByRole('button', { name: '📚' }).click();
    await sleep(180);
    await iconPop().getByRole('button', { name: '#10b981' }).click();
    await sleep(180);
    await panel.keyboard.press('Escape');
    await sleep(400);
    check((await iconPop().count()) === 0 && (await dlg.isVisible()), '拆分卡片的图标 Popover 用 Esc 关闭，不关对话框');
    await pickOption(rowA, '甲 放到 Space', /个人/);
    check((await rowA.getByRole('combobox', { name: '甲 放到 Space', exact: true }).innerText()).includes('个人'), '把「甲」的拆分分组放到「个人」');
    // 编辑 乙：只改名，仍跟随主目标
    await rowB.getByLabel('乙 的分组名称', { exact: true }).fill('乙组改名');
    await sleep(200);

    // 校验：拆分分组名称为空
    await rowB.getByLabel('乙 的分组名称', { exact: true }).fill('');
    await dlg.getByRole('button', { name: '转换' }).click();
    await sleep(250);
    check((await dlg.getByRole('alert').innerText()).trim() === '请填写分组名称', '拆分分组名称为空时 role=alert 提示「请填写分组名称」');
    await rowB.getByLabel('乙 的分组名称', { exact: true }).fill('乙组改名');
    await sleep(200);
    // 截图：滚到拆分卡片区域
    await dlg.evaluate((el) => {
      el.scrollTop = 250;
    });
    await sleep(250);
    await panel.screenshot({ path: 'e2e/ui-convert-split-edited.png' });
    console.log('截图：e2e/ui-convert-split-edited.png');
    await dlg.getByRole('button', { name: '转换' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 6000 });

    const splitToast = panel.locator('[data-sonner-toast]').filter({ hasText: '已将「分离测试」转为「工作」里的分组' });
    await splitToast.waitFor({ state: 'visible', timeout: 5000 });
    check(true, '转换完成提示「已将「分离测试」转为「工作」里的分组」');
    const sa = await data();
    check(!sa.spaces.some((x) => x.name === '分离测试'), '源 Space「分离测试」已删除');
    const gMain = sa.groups.find((g) => g.spaceId === workId && g.name === '分离测试');
    const gA = sa.groups.find((g) => g.spaceId === personalId && g.name === '甲组改名');
    const gB = sa.groups.find((g) => g.spaceId === workId && g.name === '乙组改名');
    check(!!gMain && !!gA && !!gB, '出现主分组「分离测试」（工作）、拆分分组「甲组改名」（个人）和「乙组改名」（工作）');
    const gABefore = beforeGroups.find((g) => g.id === splitA);
    const gBBefore = beforeGroups.find((g) => g.id === splitB);
    check(gA?.icon?.value === '📚' && gA?.color === '#10b981', `「甲组改名」使用改后的图标和颜色（${gA?.icon?.value} / ${gA?.color}）`);
    check(gB?.icon?.value === gBBefore?.icon?.value && gB?.color === gBBefore?.color, `「乙组改名」沿用原分组「乙」的图标和颜色（${gB?.icon?.value} / ${gB?.color}）`);
    const sEntries = sa.entries.filter((e) => e.url.startsWith(base + '/s'));
    const groupOfS = (frag) => sEntries.find((e) => e.url.endsWith(frag))?.groupId;
    check(groupOfS('/s1') === gMain?.id && groupOfS('/s2') === gMain?.id, '临时区和默认分组的条目进主分组「分离测试」');
    check(groupOfS('/s3') === gA?.id, '「甲」的条目进「个人 / 甲组改名」');
    check(groupOfS('/s4') === gB?.id, '「乙」的条目进「工作 / 乙组改名」');
    check(sEntries.every((e) => e.spaceId === workId || e.spaceId === personalId), '条目按各自目标 Space 落位');
    check(
      (await splitToast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await splitToast.getByRole('button', { name: '前往', exact: true }).isVisible()),
      '拆分转换完成 toast 带「撤销」和「前往」',
    );
    // 撤销：删掉新建的三个分组，恢复源 Space / 源分组（含图标颜色）/ 条目原分组
    await splitToast.getByRole('button', { name: '撤销', exact: true }).click();
    await waitFor(async () => (await spacesData()).some((s) => s.name === '分离测试'), { label: '撤销后分离测试 Space 恢复' });
    const sa2 = await data();
    const src2 = sa2.spaces.find((s) => s.name === '分离测试');
    const srcGroups2 = sa2.groups.filter((g) => g.spaceId === src2?.id);
    const gTemp2 = srcGroups2.find((g) => g.kind === 'temp');
    const gDef2 = srcGroups2.find((g) => g.kind === 'default');
    const gA2 = srcGroups2.find((g) => g.id === splitA);
    const gB2 = srcGroups2.find((g) => g.id === splitB);
    check(
      !!src2 && !!gTemp2 && !!gDef2 && gA2?.name === '甲' && gB2?.name === '乙' && gTemp2.id === splitTemp.id && gDef2.id === splitDef.id,
      '点「撤销」：源 Space「分离测试」和它的临时 / 默认 / 甲 / 乙分组都回来了',
    );
    check(
      gA2?.icon?.value === beforeGroups.find((g) => g.id === splitA)?.icon?.value &&
        gA2?.color === beforeGroups.find((g) => g.id === splitA)?.color &&
        gB2?.color === beforeGroups.find((g) => g.id === splitB)?.color,
      '撤销后源分组「甲」「乙」的图标和颜色恢复',
    );
    check(
      !sa2.groups.some((g) => g.spaceId === workId && (g.name === '分离测试' || g.name === '乙组改名')) && !sa2.groups.some((g) => g.spaceId === personalId && g.name === '甲组改名'),
      '撤销后这次新建的「分离测试」「甲组改名」「乙组改名」分组被删除',
    );
    const sEntries2 = sa2.entries.filter((e) => e.url.startsWith(base + '/s'));
    const sGroupOf = (frag) => sEntries2.find((e) => e.url.endsWith(frag))?.groupId;
    check(
      sEntries2.length === 4 && sEntries2.every((e) => e.spaceId === splitSrcId) && sGroupOf('/s1') === splitTemp.id && sGroupOf('/s2') === splitDef.id && sGroupOf('/s3') === splitA && sGroupOf('/s4') === splitB,
      '撤销后 s1–s4 回到源 Space 的原分组（临时 / 默认 / 甲 / 乙）',
    );
    check((await spaceHeader()) === '默认', '撤销拆分转换后当前视图仍是「默认」');
    await clearToasts();
    await sleep(300);
  }

  // ======================================================================
  // 2. Space 转为分组：新建 Space 作为目标（当前窗口切过去）
  // ======================================================================
  section('4. Space 转为分组：目标 Select 选「新建一个 Space」（当前窗口切到新 Space）');
  {
    const newSrcId = await cmd('createSpace', '新建测试', '🚀', '#ec4899');
    const newSrc = (await data()).spaces.find((x) => x.id === newSrcId);
    const g0 = (await groupsData()).filter((g) => g.spaceId === newSrcId);
    const newTemp = g0.find((g) => g.kind === 'temp');
    const newDef = g0.find((g) => g.kind === 'default');
    const newSub = await cmd('createGroup', newSrcId, '子组');
    const n = await openTabs(['/n1', '/n2', '/n3']);
    await cmd('moveEntries', [n['/n1'].id], newTemp.id, null);
    await cmd('moveEntries', [n['/n2'].id], newDef.id, null);
    await cmd('moveEntries', [n['/n3'].id], newSub, null);
    await sleep(500);
    // 让源 Space 成为当前窗口显示的 Space：转换后窗口应切到目标 Space
    await cmd('switchSpace', normalWin, newSrcId, { activate: false });
    await waitSpace('新建测试');
    await sleep(400);

    await openMenuAt(panel.locator('button[aria-label^="新建测试"]'));
    await menu().getByText('转为分组…', { exact: true }).click();
    const dlg = dialog();
    await dlg.waitFor({ state: 'visible', timeout: 3000 });
    await sleep(300);
    await pickOption(dlg, '目标 Space', /新建一个 Space/);
    await dlg.getByRole('button', { name: '转换' }).click();
    await dlg.getByRole('alert').waitFor({ state: 'visible', timeout: 2000 });
    check((await dlg.getByRole('alert').innerText()).trim() === '请填写新 Space 的名称', '选了新建 Space 但没填名字时提示「请填写新 Space 的名称」');
    await dlg.getByLabel('新 Space 名称', { exact: true }).fill('归档空间');
    await dlg.evaluate((el) => {
      el.scrollTop = 0;
    });
    await sleep(250);
    await panel.screenshot({ path: 'e2e/ui-convert-newspace.png' });
    console.log('截图：e2e/ui-convert-newspace.png');
    await dlg.getByRole('button', { name: '转换' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 6000 });

    await waitSpace('归档空间');
    check((await spaceHeader()) === '归档空间', '转换当前 Space 后，当前窗口切到新建的「归档空间」');
    const na = await data();
    check(!na.spaces.some((x) => x.name === '新建测试'), '源 Space「新建测试」已删除');
    const arch = na.spaces.find((x) => x.name === '归档空间');
    const archGroup = na.groups.find((g) => g.spaceId === arch?.id && g.name === '新建测试');
    check(!!arch && !!archGroup, '新 Space「归档空间」里出现「新建测试」分组');
    check(archGroup?.icon?.value === '🚀' && archGroup?.color === newSrc.color, '新分组沿用源 Space 的图标和颜色');
    const nEntries = na.entries.filter((e) => e.url.startsWith(base + '/n'));
    check(nEntries.length === 3 && nEntries.every((e) => e.spaceId === arch?.id && e.groupId === archGroup?.id), '临时区、默认分组和普通分组的条目都进了新 Space 的分组');
    const winViews = await idbAll('windows');
    check(winViews.find((w) => w.windowId === normalWin)?.spaceId === arch?.id, '窗口视图记录指向「归档空间」');
    check((await panel.locator('button[aria-label^="新建测试"]').count()) === 0, 'Space 栏里不再有源 Space');
    const nToast = toastWith('已将「新建测试」转为「归档空间」里的分组');
    await nToast.waitFor({ state: 'visible', timeout: 4000 });
    check(
      (await nToast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await nToast.getByRole('button', { name: '前往', exact: true }).count()) === 0,
      '转换当前 Space 的 toast 带「撤销」、没有「前往」',
    );
    // 撤销：删除新建的 Space 和分组，恢复源 Space / 源分组 / 条目 / 窗口视图 / lastSpaceId
    await nToast.getByRole('button', { name: '撤销', exact: true }).click();
    await waitSpace('新建测试');
    const na2 = await data();
    const src2 = na2.spaces.find((s) => s.name === '新建测试');
    const archGone = !na2.spaces.some((s) => s.name === '归档空间');
    const gTemp2 = na2.groups.find((g) => g.id === newTemp.id);
    const gDef2 = na2.groups.find((g) => g.id === newDef.id);
    const gSub2 = na2.groups.find((g) => g.id === newSub);
    check(
      !!src2 && archGone && gTemp2?.spaceId === src2?.id && gDef2?.spaceId === src2?.id && gSub2?.spaceId === src2?.id && gSub2?.name === '子组',
      '点「撤销」：新建的「归档空间」被删除，源 Space 和它的分组回来了',
    );
    const nEntries2 = na2.entries.filter((e) => e.url.startsWith(base + '/n'));
    const nGroupOf = (frag) => nEntries2.find((e) => e.url.endsWith(frag))?.groupId;
    check(
      nEntries2.length === 3 && nEntries2.every((e) => e.spaceId === newSrcId) && nGroupOf('/n1') === newTemp.id && nGroupOf('/n2') === newDef.id && nGroupOf('/n3') === newSub,
      '撤销后 n1–n3 回到源 Space 的原分组（临时 / 默认 / 子组）',
    );
    const views2 = await idbAll('windows');
    check(views2.find((w) => w.windowId === normalWin)?.spaceId === newSrcId, '撤销后窗口视图记录回到源 Space「新建测试」');
    const meta2 = await idbAll('meta');
    check(meta2.find((m) => m.key === 'lastSpaceId')?.value === newSrcId, '撤销后 lastSpaceId 恢复为「新建测试」');
    check((await spaceHeader()) === '新建测试', '撤销后当前窗口切回源 Space「新建测试」');
    await clearToasts();
    await cmd('switchSpace', normalWin, defaultSpace.id, { activate: false });
    await waitSpace('默认');
    await sleep(450);
  }

  // ======================================================================
  // 3. 提示条关闭按钮；重复网址提示的关闭按钮
  // ======================================================================
  section('3. 提示条：点关闭按钮消失');
  {
    await clearToasts();
    await openEntryMenu('页面 closed');
    await menu().getByText('移除', { exact: true }).click();
    const undoToast = panel.locator('[data-sonner-toast]').filter({ hasText: '已移除 1 个条目' });
    await undoToast.waitFor({ state: 'visible', timeout: 4000 });
    check(await undoToast.getByRole('button', { name: '撤销' }).isVisible(), '移除条目后出现带「撤销」的提示条');
    const toastClose = undoToast.locator('[data-close-button]');
    check((await toastClose.count()) === 1 && (await toastClose.isVisible()), '提示条有可见的关闭按钮');
    check((await toastClose.getAttribute('aria-label')) === '关闭', '提示条关闭按钮的无障碍名称是「关闭」');
    await panel.mouse.move(5, 630);
    await sleep(250);
    await panel.screenshot({ path: 'e2e/ui-toast-close.png' });
    console.log('截图：e2e/ui-toast-close.png');
    await toastClose.click();
    await waitFor(async () => (await panel.locator('[data-sonner-toast]').filter({ hasText: '已移除 1 个条目' }).count()) === 0, {
      label: '关闭按钮让提示条消失',
      timeout: 4000,
    });
    check(true, '点提示条关闭按钮后提示消失');
    check(!(await idbAll('entries')).some((e) => e.id === ids.closed), '移除的条目已从 entries 删除');
    check((await idbAll('removed')).some((r) => r.id === ids.closed), '移除的条目进了「最近移除」');
  }

  section('3. 重复网址提示：点关闭按钮（= 保留两个）');
  {
    const beforeDup = new Set((await entriesData()).map((e) => e.id));
    const dupTab = await panel.evaluate((wid) => chrome.tabs.create({ windowId: wid, active: true }), normalWin);
    await sleep(400);
    await panel.evaluate(([tabId, url]) => chrome.tabs.update(tabId, { url }), [dupTab.id, `${base}/delta`]);
    const dupBar = panel.locator('div.pointer-events-auto').filter({ hasText: '已存在相同网址的条目' });
    await dupBar.waitFor({ state: 'visible', timeout: 8000 });
    check(
      (await dupBar.getByRole('button', { name: '跳到已有' }).isVisible()) && (await dupBar.getByRole('button', { name: '保留两个' }).isVisible()),
      '重复网址提示条有「跳到已有」「保留两个」',
    );
    const dupClose = dupBar.getByRole('button', { name: '关闭', exact: true });
    check(await dupClose.isVisible(), '重复网址提示条最右侧有关闭按钮');
    await sleep(300);
    await panel.screenshot({ path: 'e2e/ui-dup-ask.png' });
    console.log('截图：e2e/ui-dup-ask.png');
    await dupClose.click();
    await waitFor(async () => (await panel.locator('div.pointer-events-auto').filter({ hasText: '已存在相同网址的条目' }).count()) === 0, {
      label: '关闭重复网址提示',
      timeout: 4000,
    });
    check(true, '点关闭按钮后重复网址提示消失');
    await waitFor(async () => !(await idbAll('asks')).some((a) => a.type === 'duplicate'), { label: 'duplicate ask 被删除' });
    check(true, '关闭重复网址提示后对应的 ask 被删除');
    const afterDup = await data();
    const deltaEntries = afterDup.entries.filter((e) => e.url === `${base}/delta`);
    check(deltaEntries.length === 2 && deltaEntries.every((e) => e.wasOpen), `关闭提示后保留两个条目（${deltaEntries.length} 个 /delta）`);
    const newDup = afterDup.entries.find((e) => !beforeDup.has(e.id) && e.url === `${base}/delta`);
    const newDupRaw = (await idbAll('entries')).find((e) => e.id === newDup?.id);
    check(
      !!newDupRaw && newDupRaw.tabId >= 0 && (await tabsAll()).some((t) => t.id === newDupRaw.tabId && t.url.endsWith('/delta')),
      '新条目及其标签都保留',
    );
    check((await getSettings()).duplicateAction === 'prompt', '关闭重复网址提示不改变设置（duplicateAction 仍为 prompt）');
  }

  section('3. 首次重复网址：先执行动作，再问要不要设为默认');
  {
    await setSettings({ duplicateScope: 'space' });
    await unsetSetting('duplicateAction');
    await sleep(400);
    const [first] = Object.values(await openTabs(['/dup-first']));
    check(!!first, '准备一个全新的重复测试网址');
    const dupBar = panel.locator('div.pointer-events-auto').filter({ hasText: '已存在相同网址的条目' });
    const createDupTab = (suffix) =>
      panel.evaluate(([url, wid]) => chrome.tabs.create({ url, windowId: wid, active: true }), [`${base}/dup-first#${suffix}`, normalWin]);

    const dupTab = await createDupTab('second');
    await dupBar.waitFor({ state: 'visible', timeout: 8000 });
    const jumpBtn = dupBar.getByRole('button', { name: '跳到已有', exact: true });
    check(
      (await jumpBtn.isVisible()) && (await dupBar.getByRole('button', { name: '保留两个', exact: true }).isVisible()),
      '未设置时直接显示「跳到已有 / 保留两个」',
    );
    check(((await jumpBtn.getAttribute('data-tip')) ?? '').includes('当前 Space'), '「跳到已有」的 tip 说明合并范围');
    check((await dialog().count()) === 0, '未设置时不再先弹首次询问对话框');
    await jumpBtn.click();
    const remember = dialog();
    await remember.waitFor({ state: 'visible', timeout: 4000 });
    const rememberText = (await remember.innerText()).replace(/\s+/g, ' ');
    check(
      rememberText.includes('以后遇到重复的网址都这样处理？') && rememberText.includes('设为默认') && rememberText.includes('每次都提示'),
      '动作执行后询问是否设为默认',
    );
    check(!!(await remember.getByRole('button', { name: /设为默认/ }).getAttribute('data-tip')), '设为默认选项有 tip');
    await remember.getByRole('button', { name: /每次都提示/ }).click();
    await remember.waitFor({ state: 'hidden', timeout: 4000 });
    await sleep(500);
    check((await getSettings()).duplicateAction === 'prompt', '选「每次都提示」保存 duplicateAction=prompt');
    check(
      (await entriesData()).filter((e) => e.url.startsWith(`${base}/dup-first`)).length === 1 && !(await tabsAll()).some((t) => t.id === dupTab.id),
      '「跳到已有」已执行：新标签关闭，只剩原条目',
    );

    const dupTab2 = await createDupTab('third');
    await dupBar.waitFor({ state: 'visible', timeout: 8000 });
    await sleep(400);
    check((await dialog().count()) === 0, '已保存为提示后不再弹「设为默认」询问');
    await dupBar.getByRole('button', { name: '保留两个', exact: true }).click();
    await waitFor(async () => (await panel.locator('div.pointer-events-auto').filter({ hasText: '已存在相同网址的条目' }).count()) === 0, {
      label: '重复网址提示消失',
      timeout: 4000,
    });
    check((await entriesData()).filter((e) => e.url.startsWith(`${base}/dup-first`)).length === 2, '「保留两个」保留两条');
    void dupTab2;

    await unsetSetting('duplicateAction');
    await sleep(400);
    const dupTab3 = await createDupTab('fourth');
    await dupBar.waitFor({ state: 'visible', timeout: 8000 });
    await dupBar.getByRole('button', { name: '保留两个', exact: true }).click();
    const remember2 = dialog();
    await remember2.waitFor({ state: 'visible', timeout: 4000 });
    await remember2.getByRole('button', { name: /设为默认/ }).click();
    await remember2.waitFor({ state: 'hidden', timeout: 4000 });
    await sleep(500);
    check((await getSettings()).duplicateAction === 'keep', '选「设为默认」保存 duplicateAction=keep');
    check((await entriesData()).filter((e) => e.url.startsWith(`${base}/dup-first`)).length === 3, '设为默认时这次动作也执行了');

    const dupTab4 = await createDupTab('fifth');
    await sleep(1000);
    check(
      (await panel.locator('div.pointer-events-auto').filter({ hasText: '已存在相同网址的条目' }).count()) === 0,
      'keep 模式不再显示重复网址提示',
    );
    check((await dialog().count()) === 0, 'keep 模式不再弹询问');
    check((await entriesData()).filter((e) => e.url.startsWith(`${base}/dup-first`)).length === 4, 'keep 模式自动保留两个');
    void dupTab3;
    void dupTab4;

    // 已经积累多条重复时再开一个：跳到已有要把范围内的重复一起合并成 1 条
    await setSettings({ duplicateAction: 'prompt' });
    await sleep(400);
    await createDupTab('sixth');
    await dupBar.waitFor({ state: 'visible', timeout: 8000 });
    await dupBar.getByRole('button', { name: '跳到已有', exact: true }).click();
    await waitFor(async () => (await entriesData()).filter((e) => e.url.startsWith(`${base}/dup-first`)).length === 1, {
      label: '跳到已有合并所有重复',
      timeout: 6000,
    });
    check(true, '跳到已有会合并范围内所有已有重复：只剩 1 条');
    check((await dialog().count()) === 0, '已为提示时跳到已有不再追问默认');
    check((await idbAll('asks')).filter((a) => a.type === 'duplicate').length === 0, '合并后没有残留重复 ask');
  }

  // ======================================================================
  // 5. 拖拽：确认（跨 Space / 合并）、撤销、排序、虚拟滚动
  // ======================================================================
  section('5. 拖拽：准备「合并测试」「跨组目标」的数据');
  const mergeSpaceId = await cmd('createSpace', '合并测试', '🎯');
  const crossSpaceId = await cmd('createSpace', '跨组目标', '🧲');
  const gJia = await cmd('createGroup', mergeSpaceId, '甲组');
  const gYi = await cmd('createGroup', mergeSpaceId, '乙组');
  const gBing = await cmd('createGroup', mergeSpaceId, '丙组');
  const gDing = await cmd('createGroup', mergeSpaceId, '丁组');
  const gMove = await cmd('createGroup', mergeSpaceId, '搬走组');
  const gVirtual = await cmd('createGroup', mergeSpaceId, '虚拟组');
  const gVirtual2 = await cmd('createGroup', mergeSpaceId, '虚拟乙组');
  const gTarget = await cmd('createGroup', crossSpaceId, '目标组');
  {
    await setSettings({ spaceBarLabel: 'none' }); // 只显示图标：6 个 Space 图标在 360px 里全部可见，方便拖到图标上
    await sleep(500);
    await cmd('switchSpace', normalWin, mergeSpaceId, { activate: false });
    await waitSpace('合并测试');
    await sleep(500);
    // 先切到合并测试再开标签：新条目先进它的临时区，再分发到各分组
    const t = await openTabs(['/x1', '/x2', '/x3', '/x4', '/x6', '/k1', '/k2', '/k3', '/t1', '/v1', '/v2']);
    const mergeDef = await defaultGroupOf(mergeSpaceId);
    await moveEntryToGroup(t['/k1'].id, mergeDef.id);
    await moveEntryToGroup(t['/k3'].id, mergeDef.id);
    await moveEntryToGroup(t['/x1'].id, gJia);
    await moveEntryToGroup(t['/x2'].id, gYi);
    await moveEntryToGroup(t['/x3'].id, gBing);
    await moveEntryToGroup(t['/x4'].id, gDing);
    await moveEntryToGroup(t['/x6'].id, gMove);
    await moveEntryToGroup(t['/v1'].id, gVirtual);
    await moveEntryToGroup(t['/v2'].id, gVirtual2);
    await moveEntryToGroup(t['/t1'].id, gTarget);
    // k2 留在合并测试的临时区
    await sleep(900);
    const spaceNames = await sortedSpaceNames();
    check(
      ['合并测试', '跨组目标'].every((n) => spaceNames.includes(n)) && (await panel.getByText('页面 x2', { exact: true }).isVisible()),
      `拖拽数据就绪：Space ${spaceNames.join(' / ')}；合并测试里有甲/乙/丙/丁/搬走/虚拟组`,
    );
    // 临时区条目的右键菜单有「留下」和「关闭」（k2 留在合并测试的临时区）
    await openEntryMenu('页面 k2');
    const tempMenu = (await menu().locator('[role="menuitem"], [role="menuitemcheckbox"]').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
    check(
      tempMenu[0].startsWith('打开') && tempMenu[1].startsWith('留下') && tempMenu[2].startsWith('编辑条目…') && tempMenu.some((t) => t.startsWith('关闭')),
      `临时区条目右键菜单有「留下」和「关闭」：${tempMenu.slice(0, 5).join(' / ')}`,
    );
    await closeMenu();
    await sleep(250);
  }

  section('5. 拖拽：同 Space 条目移动 / 同组排序（无确认，有撤销）');
  {
    // 同 Space 跨分组：x2（乙组）拖到丙组 x3 行上方 → 无确认；toast「已移到「丙组」分组」+ 撤销；撤销恢复
    {
      const b = await rowBoxByTitle('x2');
      const tgt = await rowBoxByTitle('x3');
      await kitStart(b, tgt.x + tgt.width / 2, tgt.y + tgt.height * 0.3, { steps: 12 });
      await kitEnd();
      const x2 = await findEntry('/x2');
      check(x2.groupId === gBing && (await dialog().count()) === 0, '同 Space 内把 x2 拖到丙组条目前：不弹确认，直接进「丙组」');
      const order = await entryOrderInGroup(gBing);
      check(order.join(',') === 'x2,x3', `x2 按指针位置排在 x3 前（${order.join(' / ')}）`);
      const toast = toastWith('已移到「丙组」分组');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      check(
        (await toast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await toast.getByRole('button', { name: '前往', exact: true }).count()) === 0,
        '同 Space 移动的 toast 有「撤销」、没有「前往」',
      );
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await findEntry('/x2')).groupId === gYi, { label: '撤销后 x2 回到乙组' });
      check((await findEntry('/x2')).groupId === gYi && (await entryOrderInGroup(gBing)).join(',') === 'x3', '点「撤销」：x2 回到乙组，丙组恢复只有 x3');
      await sleep(300);
    }
    // 同组排序：把 k3 拖到 k1 上方 → 无确认；toast「已调整条目顺序」；撤销恢复顺序
    {
      const b = await rowBoxByTitle('k3');
      const tgt = await rowBoxByTitle('k1');
      await kitStart(b, tgt.x + tgt.width / 2, tgt.y + tgt.height * 0.3, { steps: 12 });
      await kitEnd();
      const mergeDef = await defaultGroupOf(mergeSpaceId);
      const order = await entryOrderInGroup(mergeDef.id);
      check(order.join(',') === 'k3,k1' && (await dialog().count()) === 0, `同组拖动排序：k3 排到 k1 前（${order.join(' / ')}），不弹确认`);
      const toast = toastWith('已调整条目顺序');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      check(await toast.getByRole('button', { name: '撤销', exact: true }).isVisible(), '同组排序后 toast「已调整条目顺序」带「撤销」');
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await entryOrderInGroup(mergeDef.id)).join(',') === 'k1,k3', { label: '撤销后条目顺序恢复' });
      check((await entryOrderInGroup(mergeDef.id)).join(',') === 'k1,k3', '点「撤销」恢复条目原顺序（k1 / k3）');
      await sleep(300);
    }
  }

  section('5. 拖拽：条目拖到 Space 图标（跨 Space 确认；取消不改、确认、撤销 / 前往）');
  {
    // 临时条目 k2 → 个人：先取消，再确认，再撤销
    {
      const dragToPersonal = async () => {
        const b = await rowBoxByTitle('k2');
        const s = await spaceBox(personalId);
        await kitStart(b, s.x + s.width / 2, s.y + s.height / 2, { steps: 12 });
        const overDrops = await dropAttrs('[data-space-drop]');
        await sleep(100);
        await kitEnd();
        return overDrops;
      };
      const mergeTemp = await tempGroupOf(mergeSpaceId);
      let overDrops = await dragToPersonal();
      check(overDrops.some((d) => d.row === personalId && d.drop === 'over'), '拖动条目悬停在 Space 图标上时高亮 data-space-drop=over');
      let dlg = await confirmDialog();
      let info = await confirmDialogInfo(dlg);
      check(info.title === '把 1 个条目移到「个人」？', `拖到其他 Space 图标弹确认：${info.title}`);
      check(info.text.includes('临时条目会进入「个人」的临时区，其余条目进入它的默认分组。'), '确认弹窗说明目标 Space 的落点（临时区 / 默认分组）');
      await panel.screenshot({ path: 'e2e/ui-confirm-move.png' });
      console.log('截图：e2e/ui-confirm-move.png');
      await clickConfirm(dlg, false);
      let k2 = await findEntry('/k2');
      check(k2.spaceId === mergeSpaceId && k2.groupId === mergeTemp.id && (await panel.locator('[data-sonner-toast]').count()) === 0, '取消确认：k2 没动、不弹提示');
      await sleep(250);
      overDrops = await dragToPersonal();
      dlg = await confirmDialog();
      await clickConfirm(dlg, true);
      await waitFor(async () => (await findEntry('/k2')).spaceId === personalId, { label: '确认后 k2 移到个人' });
      k2 = await findEntry('/k2');
      const perTemp = await tempGroupOf(personalId);
      check(k2.groupId === perTemp.id, '确认后临时条目 k2 进「个人」的临时区');
      const toast = toastWith('已移到「个人」');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      check(
        (await toast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await toast.getByRole('button', { name: '前往', exact: true }).isVisible()),
        '跨 Space 移动后 toast「已移到「个人」」带「撤销」和「前往」',
      );
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await findEntry('/k2')).spaceId === mergeSpaceId, { label: '撤销后 k2 回到合并测试' });
      k2 = await findEntry('/k2');
      check(k2.groupId === mergeTemp.id && (await spaceHeader()) === '合并测试', '点「撤销」：k2 回到合并测试临时区、视图不变');
      await sleep(300);
    }
    // 分组条目 k1 → 工作：确认后 toast 带「前往」，点前往切到工作查看
    {
      const b = await rowBoxByTitle('k1');
      const s = await spaceBox(workId);
      await kitStart(b, s.x + s.width / 2, s.y + s.height / 2, { steps: 12 });
      await sleep(100);
      await kitEnd();
      const dlg = await confirmDialog();
      const info = await confirmDialogInfo(dlg);
      check(info.title === '把 1 个条目移到「工作」？', '拖分组条目到 Space 图标同样弹确认（「工作」）');
      await clickConfirm(dlg, true);
      const workDefault = await defaultGroupOf(workId);
      await waitFor(async () => {
        const e = await findEntry('/k1');
        return e.spaceId === workId && e.groupId === workDefault.id;
      }, { label: 'k1 移到工作默认分组' });
      const toast = toastWith('已移到「工作」');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      check(await toast.getByRole('button', { name: '前往', exact: true }).isVisible(), '跨 Space 移动 toast 带「前往」');
      await toast.getByRole('button', { name: '前往', exact: true }).click();
      await waitSpace('工作');
      await waitFor(async () => (await panel.getByText('页面 k1', { exact: true }).count()) > 0, { label: '「工作」列表显示 k1' });
      check((await spaceHeader()) === '工作' && (await panel.getByText('页面 k1', { exact: true }).isVisible()), '点「前往」切到「工作」，能看到移入的 k1');
      await clearToasts();
      await cmd('switchSpace', normalWin, mergeSpaceId, { activate: false });
      await waitSpace('合并测试');
      await sleep(450);
    }
  }

  section('5. 拖拽：悬停切 Space 后拖进目标分组（确认、取消回退视图、撤销切回源 Space）');
  {
    const start = async () => {
      const b = await rowBoxByTitle('k3');
      const s = await spaceBox(crossSpaceId);
      await kitStart(b, s.x + s.width / 2, s.y + s.height / 2, { steps: 12 });
      await sleep(750);
      await waitSpace('跨组目标');
      const tgt = await rowBoxByTitle('t1');
      await panel.mouse.move(tgt.x + tgt.width / 2, tgt.y + tgt.height * 0.3, { steps: 12 });
      await sleep(220);
      await kitEnd();
    };
    const mergeDef = await defaultGroupOf(mergeSpaceId);
    // 第一次：取消 → 视图切回合并测试、k3 不动
    await start();
    check((await spaceHeader()) === '跨组目标', '拖动悬停「跨组目标」图标约 500ms 后切到该 Space');
    let dlg = await confirmDialog();
    let info = await confirmDialogInfo(dlg);
    check(info.title === '把 1 个条目移到「跨组目标」？', `悬停切 Space 后放进目标分组的确认标题：${info.title}`);
    check(info.text.includes('条目会离开「合并测试」，移到「跨组目标」的「目标组」分组。'), '确认弹窗说明从哪个 Space 移到哪个分组');
    await clickConfirm(dlg, false);
    await waitSpace('合并测试');
    let k3 = await findEntry('/k3');
    check(
      k3.spaceId === mergeSpaceId && k3.groupId === mergeDef.id && (await panel.locator('[data-sonner-toast]').count()) === 0,
      '取消确认：k3 仍在合并测试默认分组，视图切回源 Space「合并测试」，不弹提示',
    );
    await sleep(250);
    // 第二次：确认 → 进目标组排在 t1 前；撤销（当前停在目标 Space）→ 切回源 Space
    await start();
    dlg = await confirmDialog();
    await clickConfirm(dlg, true);
    await waitFor(async () => {
      const e = await findEntry('/k3');
      return e.spaceId === crossSpaceId && e.groupId === gTarget;
    }, { label: '确认后 k3 进目标组' });
    const order = await entryOrderInGroup(gTarget);
    check(order.indexOf('k3') < order.indexOf('t1'), `k3 按指针位置排在 t1 之前（${order.join(' / ')}）`);
    const toast = toastWith('已移到「跨组目标」');
    await toast.waitFor({ state: 'visible', timeout: 4000 });
    check(
      (await toast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await toast.getByRole('button', { name: '前往', exact: true }).count()) === 0,
      '视图已在目标 Space 时 toast 只有「撤销」、没有「前往」',
    );
    await toast.getByRole('button', { name: '撤销', exact: true }).click();
    await waitSpace('合并测试');
    k3 = await findEntry('/k3');
    check(
      k3.spaceId === mergeSpaceId && k3.groupId === mergeDef.id && (await entryOrderInGroup(gTarget)).join(',') === 't1',
      '点「撤销」：k3 回到合并测试默认分组、目标组恢复只有 t1，视图切回源 Space',
    );
    await sleep(300);
  }

  section('5. 拖拽：分组标题上/下各 50% = 排序前后（无确认、有撤销）；标题中间不再合并');
  {
    // 当前普通分组顺序：甲组、乙组、丙组、丁组、搬走组、虚拟组、虚拟乙组
    // 上边缘：丁组 → 丙组标题顶部 = before
    {
      const src = await groupBox(gDing);
      const tgt = await groupBox(gBing);
      await kitStart(src, tgt.x + 30, tgt.y + 2, { steps: 16 });
      await sleep(200);
      const hints = await dropAttrs('[data-drop]');
      check(hints.some((h) => h.row === `g:${gBing}` && h.drop === 'before'), '拖到分组标题上边缘时行上标出 data-drop=before');
      await kitEnd();
      const order = await normalGroupNames(mergeSpaceId);
      check(order.slice(0, 5).join(',') === '甲组,乙组,丁组,丙组,搬走组' && (await dialog().count()) === 0, `拖标题上边缘后丁组排到丙组前、不弹确认：${order.join(' / ')}`);
      const toast = toastWith('已调整分组顺序');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      check(await toast.getByRole('button', { name: '撤销', exact: true }).isVisible(), '分组排序后 toast「已调整分组顺序」带「撤销」');
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await normalGroupNames(mergeSpaceId)).slice(0, 5).join(',') === '甲组,乙组,丙组,丁组,搬走组', { label: '撤销后分组顺序恢复' });
      check(true, '点「撤销」恢复分组顺序（上边缘排序）');
      await sleep(300);
    }
    // 下边缘：甲组 → 乙组标题底部 = after
    {
      const src = await groupBox(gJia);
      const tgt = await groupBox(gYi);
      await kitStart(src, tgt.x + 30, tgt.y + tgt.height * 0.87, { steps: 16 });
      await sleep(200);
      const hints = await dropAttrs('[data-drop]');
      check(hints.some((h) => h.row === `g:${gYi}` && h.drop === 'after'), '拖到分组标题下边缘时行上标出 data-drop=after');
      await kitEnd();
      const order = await normalGroupNames(mergeSpaceId);
      check(order.slice(0, 4).join(',') === '乙组,甲组,丙组,丁组', `拖标题下边缘后甲组排到乙组后：${order.join(' / ')}`);
      const toast = toastWith('已调整分组顺序');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await normalGroupNames(mergeSpaceId)).slice(0, 4).join(',') === '甲组,乙组,丙组,丁组', { label: '撤销后分组顺序恢复' });
      check(true, '点「撤销」恢复分组顺序（下边缘排序）');
      await sleep(300);
    }
    // 标题中间 50%：现在也是排序（before/after），不再合并
    {
      const src = await groupBox(gBing);
      const tgt = await groupBox(gJia);
      await kitStart(src, tgt.x + 40, tgt.y + tgt.height / 2, { steps: 16 });
      await sleep(220);
      const hints = await dropAttrs('[data-drop]');
      const hint = hints.find((h) => h.row === `g:${gJia}`);
      check(!!hint && (hint.drop === 'before' || hint.drop === 'after'), `拖到标题中间 50% 现在标出排序（${hint?.drop}），不再标 merge`);
      await kitEnd();
      await sleep(300);
      check((await dialog().count()) === 0, '标题中间排序不弹合并确认也不弹其他确认');
      const gs = await groupsData();
      check(gs.some((g) => g.id === gBing) && gs.some((g) => g.id === gJia), '中间 50% 没有把分组并入（甲组、丙组都还在）');
      const order = await normalGroupNames(mergeSpaceId);
      check(order.slice(0, 4).join(',') !== '甲组,乙组,丙组,丁组', `拖到标题中间后分组顺序变化：${order.join(' / ')}`);
      const toast = toastWith('已调整分组顺序');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await normalGroupNames(mergeSpaceId)).slice(0, 5).join(',') === '甲组,乙组,丙组,丁组,搬走组', { label: '撤销后分组顺序恢复' });
      check(true, '点「撤销」恢复标题中间排序前的顺序');
      await sleep(300);
    }
  }

  section('5. 拖拽：分组拖到条目行 / 默认 / 临时 = 合并（确认、取消、确认、撤销）');
  {
    // 拖到「默认」分组标题 → 也是合并确认（取消不改）
    {
      const defId = (await defaultGroupOf(mergeSpaceId)).id;
      const src = await groupBox(gJia);
      const tgt = await groupBox(defId);
      await kitStart(src, tgt.x + 40, tgt.y + tgt.height / 2, { steps: 14 });
      await sleep(200);
      const hints = await dropAttrs('[data-drop]');
      check(hints.some((h) => h.row === `g:${defId}` && h.drop === 'merge'), '拖到「默认」分组标题时提示 merge（不是排序）');
      await kitEnd();
      const dlg = await confirmDialog();
      const info = await confirmDialogInfo(dlg);
      check(info.title === '把分组「甲组」并入「默认」？', `拖到默认分组的合并确认标题：${info.title}`);
      check(info.text.includes('「甲组」里的 1 个条目会追加到「默认」末尾，然后删除「甲组」分组。'), '合并确认说明条目追加、源分组删除');
      await clickConfirm(dlg, false);
      check(
        (await groupsData()).some((g) => g.id === gJia) && (await findEntry('/x1')).groupId === gJia && (await panel.locator('[data-sonner-toast]').count()) === 0,
        '取消确认：甲组和 x1 都还在原处、不弹提示',
      );
      await sleep(250);
    }
    // 拖到临时区标题 → 也是合并确认（取消不改）
    {
      const src = await groupBox(gJia);
      const tb = await panel.locator('button:has(span.italic)').first().boundingBox();
      await kitStart(src, tb.x + 40, tb.y + tb.height / 2, { steps: 14 });
      await sleep(200);
      await kitEnd();
      const dlg = await confirmDialog();
      const info = await confirmDialogInfo(dlg);
      check(info.title === '把分组「甲组」并入「临时」？', `拖到临时区的合并确认标题：${info.title}`);
      await clickConfirm(dlg, false);
      check((await groupsData()).some((g) => g.id === gJia) && (await findEntry('/x1')).groupId === gJia, '取消并入临时区：甲组和 x1 都还在');
      await sleep(250);
    }
    // 条目行合并：甲组 → 乙组 x2 行；取消 → 确认 → 撤销
    {
      const x2Before = await findEntry('/x2');
      let src = await groupBox(gJia);
      let tgt = await rowBoxByTitle('x2');
      await kitStart(src, tgt.x + tgt.width / 2, tgt.y + tgt.height / 2, { steps: 14 });
      await sleep(220);
      const hints = await dropAttrs('[data-drop]');
      check(hints.some((h) => h.row === `e:${x2Before.id}` && h.drop === 'merge'), '拖到目标分组条目行时行上标出 data-drop=merge');
      await panel.screenshot({ path: 'e2e/ui-group-drag.png' });
      console.log('截图：e2e/ui-group-drag.png');
      await kitEnd();
      let dlg = await confirmDialog();
      let info = await confirmDialogInfo(dlg);
      check(info.title === '把分组「甲组」并入「乙组」？', `合并确认标题：${info.title}`);
      await panel.screenshot({ path: 'e2e/ui-confirm-merge.png' });
      console.log('截图：e2e/ui-confirm-merge.png');
      await clickConfirm(dlg, false);
      check((await groupsData()).some((g) => g.id === gJia) && (await findEntry('/x1')).groupId === gJia && (await entryOrderInGroup(gYi)).join(',') === 'x2', '取消合并：甲组和 x1 没动，乙组恢复只有 x2');
      await sleep(250);
      // 再拖一次并确认
      src = await groupBox(gJia);
      tgt = await rowBoxByTitle('x2');
      await kitStart(src, tgt.x + tgt.width / 2, tgt.y + tgt.height / 2, { steps: 14 });
      await sleep(220);
      await kitEnd();
      dlg = await confirmDialog();
      await clickConfirm(dlg, true);
      await waitFor(async () => !(await groupsData()).some((g) => g.id === gJia), { label: '确认后甲组被合并删除' });
      const x1 = await findEntry('/x1');
      check(x1.groupId === gYi && (await entryOrderInGroup(gYi)).join(',') === 'x2,x1', '确认合并：x1 追加到乙组末尾（x2 / x1）');
      const toast = toastWith('已把分组「甲组」并入「乙组」');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      check(await toast.getByRole('button', { name: '撤销', exact: true }).isVisible(), '合并后 toast 带「撤销」');
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await groupsData()).some((g) => g.id === gJia), { label: '撤销后甲组恢复' });
      const x1After = await findEntry('/x1');
      check(
        x1After.groupId === gJia && (await entryOrderInGroup(gYi)).join(',') === 'x2' && (await entryOrderInGroup(gJia)).join(',') === 'x1',
        '点「撤销」：甲组和 x1 恢复，乙组恢复只有 x2',
      );
      await sleep(300);
    }
  }

  section('5. 拖拽：分组跨 Space 合并（确认、取消回退视图、撤销切回源 Space）');
  {
    const start = async () => {
      const src = await groupBox(gBing);
      const s = await spaceBox(crossSpaceId);
      await kitStart(src, s.x + s.width / 2, s.y + s.height / 2, { steps: 12 });
      await sleep(750);
      await waitSpace('跨组目标');
      const tgt = await rowBoxByTitle('t1');
      await panel.mouse.move(tgt.x + tgt.width / 2, tgt.y + tgt.height / 2, { steps: 12 });
      await sleep(220);
      const hints = await dropAttrs('[data-drop]');
      await kitEnd();
      return hints;
    };
    const t1Id = (await findEntry('/t1')).id;
    let hints = await start();
    check(hints.some((h) => h.row === `e:${t1Id}` && h.drop === 'merge'), '跨 Space 拖到目标分组条目行时行上标出 data-drop=merge');
    let dlg = await confirmDialog();
    let info = await confirmDialogInfo(dlg);
    check(info.title === '把分组「丙组」并入「目标组（跨组目标）」？', `跨 Space 合并确认标题：${info.title}`);
    check(info.text.includes('「丙组」里的 1 个条目会追加到「目标组（跨组目标）」末尾，然后删除「丙组」分组。'), '跨 Space 合并确认说明源/目标分组和条目数');
    await clickConfirm(dlg, false);
    await waitSpace('合并测试');
    check(
      (await groupsData()).some((g) => g.id === gBing) && (await findEntry('/x3')).groupId === gBing && (await entryOrderInGroup(gTarget)).join(',') === 't1' && (await panel.locator('[data-sonner-toast]').count()) === 0,
      '取消跨 Space 合并：丙组/x3 没动、不弹提示，视图切回源 Space「合并测试」',
    );
    await sleep(250);
    // 再合并并确认 → 撤销（当前停在目标 Space，撤销切回源 Space）
    await start();
    dlg = await confirmDialog();
    await clickConfirm(dlg, true);
    await waitFor(async () => !(await groupsData()).some((g) => g.id === gBing), { label: '跨 Space 合并完成' });
    const x3 = await findEntry('/x3');
    check(x3.spaceId === crossSpaceId && x3.groupId === gTarget && (await entryOrderInGroup(gTarget)).join(',') === 't1,x3', '确认后 x3 跨 Space 追加到目标组末尾（t1 / x3）');
    const toast = toastWith('已把分组「丙组」并入「目标组（跨组目标）」');
    await toast.waitFor({ state: 'visible', timeout: 4000 });
    check(
      (await toast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await toast.getByRole('button', { name: '前往', exact: true }).count()) === 0,
      '视图已在目标 Space 时合并 toast 只有「撤销」、没有「前往」',
    );
    await toast.getByRole('button', { name: '撤销', exact: true }).click();
    await waitSpace('合并测试');
    check(
      (await groupsData()).some((g) => g.id === gBing) && (await findEntry('/x3')).groupId === gBing && (await entryOrderInGroup(gTarget)).join(',') === 't1',
      '点「撤销」：丙组和 x3 回到合并测试、目标组恢复只有 t1，视图切回合并测试',
    );
    await sleep(300);
  }

  section('5. 拖拽：分组拖到 Space 图标（确认 + 撤销 + 前往）');
  {
    const src = await groupBox(gMove);
    const s = await spaceBox(personalId);
    await kitStart(src, s.x + s.width / 2, s.y + s.height / 2, { steps: 12 });
    await sleep(100);
    await kitEnd();
    const dlg = await confirmDialog();
    const info = await confirmDialogInfo(dlg);
    check(info.title === '把分组「搬走组」移到「个人」？', `分组拖到 Space 图标的确认标题：${info.title}`);
    check(info.text.includes('分组「搬走组」里的 1 个条目会一起移动，分组保留在「个人」里。'), '确认弹窗说明条目随分组一起移动');
    await clickConfirm(dlg, true);
    const moved = await waitFor(async () => await groupByName(personalId, '搬走组'), { label: '搬走组移到个人' });
    const x6 = await findEntry('/x6');
    check(x6.spaceId === personalId && x6.groupId === moved.id, '确认后「搬走组」（含 x6）移到「个人」成为独立分组');
    const toast = toastWith('分组已移到「个人」');
    await toast.waitFor({ state: 'visible', timeout: 4000 });
    check(
      (await toast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await toast.getByRole('button', { name: '前往', exact: true }).isVisible()),
      '分组跨 Space 移动后 toast 带「撤销」和「前往」',
    );
    await toast.getByRole('button', { name: '撤销', exact: true }).click();
    await waitFor(async () => await groupByName(mergeSpaceId, '搬走组'), { label: '撤销后搬走组回到合并测试' });
    const x6After = await findEntry('/x6');
    check(
      x6After.spaceId === mergeSpaceId && x6After.groupId === gMove && (await spaceHeader()) === '合并测试',
      '点「撤销」：搬走组和 x6 回到合并测试，视图不变',
    );
    await sleep(300);
  }

  section('5. 拖拽：虚拟滚动（原生 HTML5 拖拽）排序 / 合并确认 / 条目到 Space 图标');
  {
    await setSettings({ virtualList: true });
    await sleep(1000);
    // 1) 分组排序：丁组 → 丙组标题上边缘 = before；toast + 撤销
    {
      const src = await vGroupBox('丁组');
      const tgt = await vGroupBox('丙组');
      await nativeStart(src, { dx: 30 });
      await nativeTo(tgt.x + 40, tgt.y + tgt.height * 0.25, 14);
      const hints = await dropAttrs('[data-drop]');
      check(hints.some((h) => h.drop === 'before' && h.text.includes('丙组')), '虚拟滚动：分组拖到标题上半区时 data-drop=before');
      await nativeEnd();
      const order = await normalGroupNames(mergeSpaceId);
      check(order.slice(0, 5).join(',') === '甲组,乙组,丁组,丙组,搬走组' && (await dialog().count()) === 0, `虚拟滚动分组排序（不弹确认）：${order.join(' / ')}`);
      const toast = toastWith('已调整分组顺序');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await normalGroupNames(mergeSpaceId)).slice(0, 5).join(',') === '甲组,乙组,丙组,丁组,搬走组', { label: '虚拟滚动排序撤销' });
      check(true, '虚拟滚动分组排序后点「撤销」恢复顺序');
      await sleep(300);
    }
    // 2) 条目行合并：甲组 → 乙组 x2 行；弹确认，确认后合并 + 撤销
    {
      const src = await vGroupBox('甲组');
      const tgt = await rowBoxByTitle('x2');
      await nativeStart(src, { dx: 30 });
      await nativeTo(tgt.x + tgt.width / 2, tgt.y + tgt.height / 2, 14);
      const hints = await dropAttrs('[data-drop]');
      check(hints.some((h) => h.drop === 'merge'), '虚拟滚动：分组拖到条目行时 data-drop=merge');
      await nativeEnd();
      const dlg = await confirmDialog();
      const info = await confirmDialogInfo(dlg);
      check(info.title === '把分组「甲组」并入「乙组」？', '虚拟滚动合并同样弹确认弹窗');
      await clickConfirm(dlg, true);
      await waitFor(async () => !(await groupsData()).some((g) => g.id === gJia), { label: '虚拟滚动合并完成' });
      const x1 = await findEntry('/x1');
      check(x1.groupId === gYi && (await entryOrderInGroup(gYi)).join(',') === 'x2,x1', '虚拟滚动确认合并：x1 追加到乙组末尾');
      const toast = toastWith('已把分组「甲组」并入「乙组」');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      await toast.getByRole('button', { name: '撤销', exact: true }).click();
      await waitFor(async () => (await groupsData()).some((g) => g.id === gJia), { label: '虚拟滚动合并撤销' });
      check((await findEntry('/x1')).groupId === gJia && (await entryOrderInGroup(gYi)).join(',') === 'x2', '虚拟滚动合并后点「撤销」恢复甲组和 x1');
      await sleep(300);
    }
    // 3) 条目原生拖到 Space 图标（跨 Space 确认）
    {
      const b = await rowBoxByTitle('k3');
      const s = await spaceBox(workId);
      await nativeStart(b);
      await nativeTo(s.x + s.width / 2, s.y + s.height / 2, 12);
      await sleep(100);
      await nativeEnd();
      const dlg = await confirmDialog();
      const info = await confirmDialogInfo(dlg);
      check(info.title === '把 1 个条目移到「工作」？', '虚拟滚动条目拖到 Space 图标同样弹确认');
      await clickConfirm(dlg, true);
      const workDefault = await defaultGroupOf(workId);
      await waitFor(async () => {
        const e = await findEntry('/k3');
        return e.spaceId === workId && e.groupId === workDefault.id;
      }, { label: '虚拟滚动 k3 移到工作' });
      check(true, '虚拟滚动：k3 原生拖到「工作」图标 → 进「工作」默认分组');
      const toast = toastWith('已移到「工作」');
      await toast.waitFor({ state: 'visible', timeout: 4000 });
      check(await toast.getByRole('button', { name: '撤销', exact: true }).isVisible(), '虚拟滚动跨 Space 移动 toast 带「撤销」');
      await clearToasts();
      await sleep(300);
    }
    await setSettings({ virtualList: false });
    await sleep(900);
  }

  section('5. 拖拽：Space 拖到 Space 中间确认 = 转为分组；撤销恢复源 Space');
  {
    const src = await spaceBox(crossSpaceId);
    const dst = await spaceBox(defaultSpace.id);
    await nativeStart(src);
    await nativeTo(dst.x + dst.width / 2, dst.y + dst.height / 2);
    const drops = await dropAttrs('[data-space-drop]');
    check(drops.some((d) => d.row === defaultSpace.id && d.drop === 'merge'), '拖「跨组目标」到「默认」中间时高亮 data-space-drop=merge');
    await nativeEnd();
    await dialog().waitFor({ state: 'visible', timeout: 3000 });
    const target = (await dialog().getByRole('combobox', { name: '目标 Space', exact: true }).innerText()).trim();
    check(target.includes('默认') && (await dialog().innerText()).includes('跨组目标'), `预选目标「默认」、源 Space「跨组目标」（${target.replace(/\s+/g, ' ')}）`);
    await dialog().getByRole('button', { name: '转换' }).click();
    await dialog().waitFor({ state: 'hidden', timeout: 6000 });
    await waitFor(async () => !(await spacesData()).some((s) => s.name === '跨组目标'), { label: '跨组目标 转换后删除' });
    const after = await data();
    const gConv = after.groups.find((g) => g.spaceId === defaultSpace.id && g.name === '跨组目标');
    check(!!gConv, '「默认」里出现「跨组目标」分组');
    const tAfter = after.entries.find((e) => e.url === base + '/t1');
    check(tAfter.spaceId === defaultSpace.id && tAfter.groupId === gConv?.id, '跨组目标的条目 t1 并入「默认 / 跨组目标」');
    const toast = toastWith('已将「跨组目标」转为「默认」里的分组');
    await toast.waitFor({ state: 'visible', timeout: 4000 });
    check(
      (await toast.getByRole('button', { name: '撤销', exact: true }).isVisible()) && (await toast.getByRole('button', { name: '前往', exact: true }).isVisible()),
      '转分组完成 toast 带「撤销」和「前往」',
    );
    await toast.getByRole('button', { name: '撤销', exact: true }).click();
    await waitFor(async () => (await spacesData()).some((s) => s.name === '跨组目标'), { label: '撤销后跨组目标恢复' });
    const restored = await data();
    const srcSpace = restored.spaces.find((s) => s.name === '跨组目标');
    const tGroup = restored.groups.find((g) => g.spaceId === srcSpace.id && g.name === '目标组');
    const t1 = restored.entries.find((e) => e.url === base + '/t1');
    check(!!srcSpace && !!tGroup && t1.spaceId === srcSpace.id && t1.groupId === tGroup.id, '点「撤销」：跨组目标 Space 和它的目标组 / t1 恢复');
    check(!restored.groups.some((g) => g.spaceId === defaultSpace.id && g.name === '跨组目标'), '撤销后「默认」里新建的「跨组目标」分组被删除');
    check((await spaceHeader()) === '合并测试', '撤销转分组后当前视图仍是「合并测试」（源不是当前 Space，不强制切换）');
    await clearToasts();
    await setSettings({ spaceBarLabel: 'name' });
    await sleep(450);
    await cmd('switchSpace', normalWin, defaultSpace.id, { activate: false });
    await waitSpace('默认');
    await sleep(600);
    check((await spaceHeader()) === '默认' && (await panel.locator('div[title^="页面 t1"]').count()) === 0, '回到「默认」列表：没有 t1 条目（撤销后没有留下「跨组目标」分组）');
  }

  // ======================================================================
  // 6 / 3. 重启恢复的首次询问
  // ======================================================================
  section('6. 重启恢复首次询问：X 关闭（不保存设置、不恢复）');
  await clearToasts();
  const pendingSnapshot = (entryIds) => ({
    entries: entryIds.map((id) => ({ entryId: id, windowId: normalWin })),
    windowMap: {},
    windowSpaces: { [String(normalWin)]: defaultSpace.id },
  });
  const startupCleared = async () => {
    const asks = await idbAll('asks');
    const meta = await idbAll('meta');
    return !asks.some((a) => a.type === 'startupRestore') && !meta.some((m) => m.key === 'pendingStartupRestore');
  };
  const waitStartupAsk = async () => {
    const d = dialog();
    await d.waitFor({ state: 'visible', timeout: 10000 });
    await d.getByRole('heading', { name: '重新打开浏览器时，要恢复上次还开着的标签吗？' }).waitFor({ state: 'visible', timeout: 5000 });
    return d;
  };
  {
    const ea = (await entriesData()).find((e) => e.id === ids['restore-a']);
    const eb = (await entriesData()).find((e) => e.id === ids['restore-b']);
    check(!!ea && !!eb && !ea.wasOpen && !eb.wasOpen, '准备：两个已关闭的条目用于恢复');
    check((await getSettings()).startupRestore === undefined, 'startupRestore 设置处于未设置状态');
    await resetStartupSetting();
    await writeStartupAsk('e2e-startup-x', pendingSnapshot([ids['restore-a']]));
    await panel.reload();
    const d = await waitStartupAsk();
    check(true, '有待回答的恢复询问时，侧边栏弹出「重新打开浏览器时，要恢复上次还开着的标签吗？」');
    check(
      (await d.getByText('恢复上次打开的标签', { exact: true }).isVisible()) && (await d.getByText('不自动恢复', { exact: true }).isVisible()),
      '首次询问有「恢复上次打开的标签」「不自动恢复」两个选项',
    );
    await panel.screenshot({ path: 'e2e/ui-firstask-startup.png' });
    console.log('截图：e2e/ui-firstask-startup.png');
    const dClose = d.locator('[data-slot="dialog-close"]');
    check((await dClose.isVisible()) && (await d.getByRole('button', { name: '关闭', exact: true }).isVisible()), '首次询问对话框有 X 关闭按钮（aria-label「关闭」）');
    check((await getSettings()).startupRestore === undefined, '回答前设置仍未保存');
    await dClose.click();
    await d.waitFor({ state: 'hidden', timeout: 4000 });
    await waitFor(startupCleared, { label: 'X 关闭后清理 startupRestore ask / pending' });
    check(true, '点 X 关闭首次询问：ask 与 pending 被清理');
    check((await getSettings()).startupRestore === undefined, '点 X 关闭首次询问不保存设置');
    const rawA = (await idbAll('entries')).find((e) => e.id === ids['restore-a']);
    check(rawA.tabId === -1 && !(await tabsAll()).some((t) => t.url.endsWith('/restore-a')), '点 X 关闭后没有恢复条目');
    await sleep(500);
    check((await panel.getByRole('dialog').count()) === 0, '关闭后不会立即再次弹出询问');
  }

  section('6. 重启恢复首次询问：Esc 关闭（不保存设置、不恢复）');
  {
    await writeStartupAsk('e2e-startup-esc', pendingSnapshot([ids['restore-a']]));
    await panel.reload();
    const d = await waitStartupAsk();
    await panel.keyboard.press('Escape');
    await d.waitFor({ state: 'hidden', timeout: 4000 });
    await waitFor(startupCleared, { label: 'Esc 关闭后清理 startupRestore ask / pending' });
    check((await getSettings()).startupRestore === undefined, '按 Esc 关闭首次询问不保存设置');
    const rawA = (await idbAll('entries')).find((e) => e.id === ids['restore-a']);
    check(rawA.tabId === -1 && !(await tabsAll()).some((t) => t.url.endsWith('/restore-a')), '按 Esc 关闭后没有恢复条目');
  }

  section('6. 重启恢复首次询问：选「不自动恢复」');
  {
    await writeStartupAsk('e2e-startup-none', pendingSnapshot([ids['restore-a']]));
    await panel.reload();
    const d = await waitStartupAsk();
    await d.getByText('不自动恢复', { exact: true }).click();
    await d.waitFor({ state: 'hidden', timeout: 4000 });
    await waitFor(startupCleared, { label: '选「不自动恢复」后清理 ask / pending' });
    check((await getSettings()).startupRestore === 'none', '选「不自动恢复」保存设置 startupRestore=none');
    const rawA = (await idbAll('entries')).find((e) => e.id === ids['restore-a']);
    check(rawA.tabId === -1 && !(await tabsAll()).some((t) => t.url.endsWith('/restore-a')), '选「不自动恢复」不打开条目');
  }

  section('6. 重启恢复首次询问：选「恢复上次打开的标签」');
  {
    await resetStartupSetting();
    await sleep(250);
    await writeStartupAsk('e2e-startup-restore', pendingSnapshot([ids['restore-a'], ids['restore-b']]));
    await panel.reload();
    const d = await waitStartupAsk();
    await d.getByText('恢复上次打开的标签', { exact: true }).click();
    await d.waitFor({ state: 'hidden', timeout: 5000 });
    const restored = await waitFor(
      async () => {
        const raw = await idbAll('entries');
        const a = raw.find((e) => e.id === ids['restore-a']);
        const b = raw.find((e) => e.id === ids['restore-b']);
        const tabs = await tabsAll();
        const hasA = tabs.some((t) => t.id === a?.tabId && t.url.endsWith('/restore-a'));
        const hasB = tabs.some((t) => t.id === b?.tabId && t.url.endsWith('/restore-b'));
        return !!a && !!b && a.tabId >= 0 && b.tabId >= 0 && hasA && hasB;
      },
      { label: '恢复 pending 里的条目', timeout: 10000 },
    );
    check(!!restored, '选「恢复上次打开的标签」：pending 里的两个条目都重新打开并绑定标签');
    check((await getSettings()).startupRestore === 'restore', '选「恢复上次打开的标签」保存设置 startupRestore=restore');
    await waitFor(startupCleared, { label: '恢复后清理 ask / pending' });
    check(true, '恢复后 ask 与 pending 被清理');
    const afterRestore = await data();
    check(afterRestore.entries.find((e) => e.id === ids['restore-a'])?.wasOpen === true, '恢复后的条目在列表里显示为已打开');
    await waitFor(async () => (await panel.getByText('页面 restore-a', { exact: true }).count()) > 0, { label: '侧边栏显示恢复的条目' });
    check(await panel.getByText('页面 restore-a', { exact: true }).isVisible(), '侧边栏列表里能看到恢复的条目');
  }

  // 设置页里也能看到「重新打开浏览器时」并显示保存的选择
  section('6. 设置页的「重新打开浏览器时」');
  {
    const optP = ctx.waitForEvent('page');
    await panel.evaluate(
      (u) => chrome.windows.create({ type: 'popup', url: u, width: 900, height: 800 }),
      `chrome-extension://${extId}/options.html`,
    );
    const opt = await optP;
    await opt.waitForLoadState();
    await sleep(1000);
    const tabsCard = opt.locator('#tabs');
    const startupRow = tabsCard.locator('div.items-start').filter({ hasText: '重新打开浏览器时' }).first();
    check(await startupRow.isVisible(), '设置页「标签行为」里有「重新打开浏览器时」');
    const tabsText = await tabsCard.innerText();
    check(
      ['切换 Space 时', '从分组页面点链接新开的标签', '打开已存在的网址时'].every((label) => tabsText.includes(label)),
      '其他首次询问项也按分类放进「标签行为」',
    );
    check((await opt.getByText('首次询问的选择').count()) === 0, '设置页没有单独的「首次询问的选择」分区');
    check(tabsText.includes('关闭临时区的标签'), '设置页可设置关闭临时区标签时保留或移除条目');
    const sleepActionRow = opt.locator('#reclaim div.items-start').filter({ hasText: '自动休眠到期时' }).first();
    check(await sleepActionRow.isVisible(), '设置页可选择自动休眠到期时只休眠还是关闭标签页');
    const dupRow = tabsCard.locator('div.items-start').filter({ hasText: '打开已存在的网址时' }).first();
    await dupRow.getByRole('combobox').click();
    const dupOpts = await opt.getByRole('option').allInnerTexts();
    check(
      ['提示', '跳到已有', '保留两个'].every((label) => dupOpts.includes(label)),
      '重复网址设置的三个选项和底部提示按钮文案一致',
    );
    const jumpOpt = opt.getByRole('option', { name: '跳到已有', exact: true });
    check(((await jumpOpt.getAttribute('data-tip')) ?? '').includes('合并'), '下拉选项带悬停说明 tip');
    await opt.keyboard.press('Escape');
    await sleep(250);
    const scopeRow = tabsCard.locator('div.items-start').filter({ hasText: '重复网址的检查范围' }).first();
    check(await scopeRow.isVisible(), '设置页有「重复网址的检查范围」');
    await scopeRow.getByRole('combobox').click();
    const scopeOpts = await opt.getByRole('option').allInnerTexts();
    check(['当前 Space', '所有 Space'].every((label) => scopeOpts.includes(label)), '重复网址范围可选当前 Space / 所有 Space');
    await opt.keyboard.press('Escape');
    await sleep(250);
    const shown = (await startupRow.getByRole('combobox').innerText()).trim();
    check(shown.includes('恢复上次打开的标签'), `设置页显示已保存的选择（${shown}）`);

    // 左侧目录固定在内容区左边缘，滚动页面也不跟着走
    const toc = opt.locator('nav');
    check(await toc.isVisible(), '设置页左侧目录可见');
    await opt.evaluate(() => window.scrollTo(0, 900));
    await sleep(300);
    const tocBox = await toc.boundingBox();
    check(!!tocBox && Math.abs(tocBox.y - 32) < 2, `设置页滚动后目录仍吸顶（y=${tocBox?.y}）`);

    // 窄窗口下目录仍然显示，收成图标栏并吸顶
    const narrowOpt = await ctx.newPage();
    await narrowOpt.setViewportSize({ width: 520, height: 640 });
    await narrowOpt.goto(`chrome-extension://${extId}/options.html`);
    await narrowOpt.getByRole('heading', { name: 'tabspace 设置' }).waitFor({ timeout: 5000 });
    const narrowToc = narrowOpt.locator('nav');
    check(await narrowToc.isVisible(), '窄窗口下设置页目录仍显示');
    const narrowBox0 = await narrowToc.boundingBox();
    check(!!narrowBox0 && narrowBox0.width <= 64, `窄窗口目录收成图标栏（宽 ${narrowBox0?.width}）`);
    await narrowOpt.evaluate(() => window.scrollTo(0, 900));
    await sleep(300);
    const narrowBox = await narrowToc.boundingBox();
    check(!!narrowBox && Math.abs(narrowBox.y - 32) < 2, `窄窗口滚动后目录仍吸顶（y=${narrowBox?.y}）`);

    // 最后几个分区滚不到顶部，点击目录项也要高亮；滚到底时高亮最后一项
    const currentToc = async () => (await narrowOpt.locator('nav a[aria-current="true"]').getAttribute('aria-label')) ?? '';
    await narrowOpt.evaluate(() => window.scrollTo(0, 0));
    await sleep(300);
    await narrowOpt.locator('nav a[href="#debug"]').click();
    await sleep(1000);
    check((await currentToc()) === '调试', `点击「调试」后目录高亮它（${await currentToc()}）`);
    await narrowOpt.locator('nav a[href="#data"]').click();
    await sleep(400);
    check((await currentToc()) === '导入 / 导出', `点击「导入 / 导出」后目录高亮它（${await currentToc()}）`);
    await narrowOpt.evaluate(() => window.scrollTo(0, 0));
    await sleep(300);
    check((await currentToc()) === '外观', `滚回顶部后目录高亮当前分区（${await currentToc()}）`);
    await narrowOpt.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await sleep(300);
    check((await currentToc()) === '导入 / 导出', `滚到页面底部高亮最后一项（${await currentToc()}）`);
    await narrowOpt.close();
  }

  // ======================================================================
  // 10. 定位当前标签页
  // ======================================================================
  section('10. 定位当前标签页：切 Space、展开折叠分组、滚动到当前条目');
  let locAId = '';
  let locBId = '';
  let aGroupId = '';
  let bGroupId = '';
  let b30Id = '';
  {
    // 准备：定位A（A组 17 条，可滚动）、定位B（B组 30 条，明显溢出；最后一条 loc-b30 是当前激活标签，且分组先折叠）
    locAId = await cmd('createSpace', '定位A', '🧭');
    locBId = await cmd('createSpace', '定位B', '📍');
    aGroupId = await cmd('createGroup', locAId, 'A组');
    bGroupId = await cmd('createGroup', locBId, 'B组');
    const locPages = ['/loc-a1', ...Array.from({ length: 30 }, (_, i) => `/loc-b${i + 1}`)];
    const lt = await openTabs(locPages);
    await moveEntryToGroup(lt['/loc-a1'].id, aGroupId);
    for (let i = 1; i <= 30; i++) await moveEntryToGroup(lt[`/loc-b${i}`].id, bGroupId);
    // 把现有的一些已打开条目也搬进「定位A / A组」，让定位A 的列表也可滚动（验证手动切 Space 后回到顶部）
    const dupDelta = (await entriesData()).find((e) => e.url === `${base}/delta` && e.id !== ids.delta);
    const newTabEntry = (await entriesData()).find((e) => e.url.startsWith('chrome://newtab'));
    const extraIds = [
      ids.alpha,
      ids.refresh,
      ids.delta,
      ids.epsilon,
      ids['restore-a'],
      ids['restore-b'],
      ids.gamma,
      ids.zeta,
      ids.eta,
      ids.theta,
      ids.beta,
      dupDelta?.id,
      newTabEntry?.id,
      (await findEntry('/x1'))?.id,
      (await findEntry('/x2'))?.id,
      (await findEntry('/x3'))?.id,
    ].filter(Boolean);
    for (const id of extraIds) await moveEntryToGroup(id, aGroupId);
    await sleep(700);
    b30Id = lt['/loc-b30'].id;
    const rawB30 = (await idbAll('entries')).find((e) => e.id === b30Id);
    // 折叠目标分组 → 把当前激活标签设成 loc-b30 → 侧边栏切到定位A（列表里没有定位B的条目）
    await cmd('updateGroup', bGroupId, { collapsed: true });
    await panel.evaluate((tabId) => chrome.tabs.update(tabId, { active: true }), rawB30.tabId);
    await sleep(650);
    await cmd('switchSpace', normalWin, locAId, { activate: false });
    await waitSpace('定位A');
    await sleep(650);
    const activeTab = (await tabsInNormalWindow()).find((t) => t.active);
    check(
      (await panel.getByText('页面 loc-a1', { exact: true }).isVisible()) &&
        (await panel.getByText('页面 loc-b30', { exact: true }).count()) === 0 &&
        activeTab?.url.endsWith('/loc-b30') &&
        (await panel.locator('button[aria-label^="定位B"]').count()) > 0,
      '准备：当前激活标签属于「定位B」的折叠 B组，侧边栏却停在「定位A」（列表里没有 B 的条目）',
    );
  }
  {
    const locateBtn = panel.locator('button[aria-label="定位当前标签页"]');
    check(await locateBtn.isVisible(), '搜索框右侧有 aria-label「定位当前标签页」的按钮');
    await locateBtn.click();
    await waitSpace('定位B');
    check((await spaceHeader()) === '定位B', '点定位按钮：侧边栏视图切到当前标签所在的 Space「定位B」');
    await waitFor(
      async () => {
        const info = await entryRowInfo('页面 loc-b30');
        return info.found && info.inView;
      },
      { label: '定位后目标条目滚动到列表可视区', timeout: 6000 },
    );
    const b30 = await entryRowInfo('页面 loc-b30');
    check(b30.found && b30.inView, `目标条目 loc-b30 在列表可视区内（row y=${b30.rowTop}–${b30.rowBottom}，列表 y=${b30.scTop}–${b30.scBottom}）`);
    check(
      b30.scrollTop > 0 && (b30.scrollHeight ?? 0) > (b30.scHeight ?? 0),
      `列表确实滚动了（scrollTop=${b30.scrollTop}，内容高 ${b30.scrollHeight} > 可视 ${b30.scHeight}）`,
    );
    const expanded = await panel.locator('button[aria-expanded]').filter({ hasText: 'B组' }).getAttribute('aria-expanded');
    check(expanded === 'true', '折叠的 B组 自动展开（aria-expanded=true）');
    const bOrder = (await rows()).filter((r) => r.url.startsWith(base + '/loc-b')).map((r) => r.title);
    check(
      bOrder.join(',') === Array.from({ length: 30 }, (_, i) => `页面 loc-b${i + 1}`).join(','),
      `定位滚动不改变条目顺序（${bOrder.slice(0, 2).join(' / ')} … ${bOrder.slice(-2).join(' / ')}）`,
    );
    const activeTab = (await tabsInNormalWindow()).find((t) => t.active);
    const rawNow = (await idbAll('entries')).find((e) => e.id === b30Id);
    check(
      activeTab?.url.endsWith('/loc-b30') && rawNow.tabId === activeTab.id,
      'Chrome 当前激活标签仍是 loc-b30（条目绑定未变、未被错误切走或关闭）',
    );
    check((await tabsInNormalWindow()).filter((t) => t.url.endsWith('/loc-b30')).length === 1, '窗口里仍只有 1 个 /loc-b30 标签（没有多开/误关）');
    await panel.mouse.move(5, 12);
    await sleep(300);
    await panel.screenshot({ path: 'e2e/ui-locate-current.png' });
    console.log('截图：e2e/ui-locate-current.png');
  }

  section('10. 定位当前标签页：搜索中从 ≡ 主菜单定位（清空搜索、回到列表）');
  {
    await cmd('switchSpace', normalWin, locAId, { activate: false });
    await waitSpace('定位A');
    await sleep(550);
    const q = panel.getByPlaceholder('搜索 Space、分组、条目…');
    await q.fill('loc-b');
    await waitFor(async () => (await panel.locator('[data-search-kind]').count()) > 0, { label: '搜索结果出现' });
    check((await panel.locator('[data-search-kind]').count()) > 0, '准备：侧边栏处于搜索状态（结果视图）');
    await panel.getByRole('button', { name: '菜单', exact: true }).click();
    await menu().waitFor({ state: 'visible', timeout: 3000 });
    check(await menu().getByText('定位当前标签页', { exact: true }).isVisible(), '≡ 主菜单里有「定位当前标签页」');
    await menu().getByText('定位当前标签页', { exact: true }).click();
    await waitSpace('定位B');
    await waitFor(
      async () => {
        const info = await entryRowInfo('页面 loc-b30');
        return info.found && info.inView;
      },
      { label: '主菜单定位后目标条目可见', timeout: 6000 },
    );
    check(
      (await spaceHeader()) === '定位B' && (await q.inputValue()) === '' && (await panel.locator('[data-search-kind]').count()) === 0,
      '从主菜单定位：切到定位B、清空搜索并回到列表视图',
    );
    check((await entryRowInfo('页面 loc-b30')).inView, '主菜单定位后目标条目在列表可视区');
    check((await tabsInNormalWindow()).find((t) => t.active)?.url.endsWith('/loc-b30'), '主菜单定位后 Chrome 激活标签仍是 loc-b30');
  }

  section('10. 定位当前标签页：在「最近移除」视图 /「只看已打开」下定位');
  {
    // 最近移除视图
    await cmd('switchSpace', normalWin, locAId, { activate: false });
    await waitSpace('定位A');
    await sleep(550);
    await panel.getByRole('button', { name: '菜单', exact: true }).click();
    await menu().waitFor({ state: 'visible', timeout: 3000 });
    await menu().getByText('最近移除', { exact: true }).click();
    await waitFor(async () => await panel.getByRole('button', { name: '返回', exact: true }).isVisible().catch(() => false), { label: '打开「最近移除」视图' });
    check(await panel.getByRole('button', { name: '返回', exact: true }).isVisible(), '准备：侧边栏处于「最近移除」视图');
    await panel.locator('button[aria-label="定位当前标签页"]').click();
    await waitSpace('定位B');
    await waitFor(
      async () => {
        const info = await entryRowInfo('页面 loc-b30');
        return info.found && info.inView;
      },
      { label: '最近移除视图定位后回到列表', timeout: 6000 },
    );
    check(
      (await panel.getByRole('button', { name: '返回', exact: true }).count()) === 0 && (await entryRowInfo('页面 loc-b30')).inView,
      '在「最近移除」视图点定位：回到列表并定位到 loc-b30',
    );

    // 只看已打开
    await cmd('switchSpace', normalWin, locAId, { activate: false });
    await waitSpace('定位A');
    await sleep(500);
    await panel.getByRole('button', { name: '只看已打开', exact: true }).click();
    await sleep(400);
    check(await panel.getByRole('button', { name: '显示全部', exact: true }).isVisible(), '打开「只看已打开」');
    await panel.locator('button[aria-label="定位当前标签页"]').click();
    await waitSpace('定位B');
    await waitFor(
      async () => {
        const info = await entryRowInfo('页面 loc-b30');
        return info.found && info.inView;
      },
      { label: '只看已打开时定位到当前条目', timeout: 6000 },
    );
    check(
      (await panel.getByText('页面 loc-b30', { exact: true }).isVisible()) &&
        (await panel.locator('button[aria-expanded]').filter({ hasText: 'B组' }).getAttribute('aria-expanded')) === 'true',
      '「只看已打开」下定位：当前条目（已打开）可见、折叠分组展开',
    );
    await panel.getByRole('button', { name: '显示全部', exact: true }).click();
    await sleep(400);
    check(await panel.getByRole('button', { name: '只看已打开', exact: true }).isVisible(), '恢复「显示全部」');
  }

  section('10. 切换 Space 不切标签、不自动聚焦（回到顶部）；同 Space 切标签仍自动滚动');
  {
    // 此时在「定位B」：刚刚定位滚动到底部、当前激活 b30。
    // keep 模式手动切到「定位A」：只切换侧边栏，不能激活定位A里的标签，Chrome 激活标签仍是 loc-b30。
    await panel.locator('[data-testid="space-bar"] button[aria-label^="定位A"]').click();
    await waitSpace('定位A');
    await sleep(700);
    const activeOnA = (await tabsInNormalWindow()).find((t) => t.active);
    check(
      activeOnA?.url.endsWith('/loc-b30'),
      `keep 模式手动切到定位A后，Chrome 激活标签仍是原来的 loc-b30（只切换侧边栏，不会激活目标 Space 的标签；当前 ${activeOnA?.url}）`,
    );
    const aScroll = await listScroll('bottom');
    await sleep(200);
    check(!!aScroll && aScroll.scrollTop > 0, `手动切到定位A后把列表滚到底（scrollTop=${aScroll?.scrollTop}，内容高 ${aScroll?.scrollHeight} > 可视 ${aScroll?.clientHeight}）`);
    // 手动切到定位B：同样不激活定位B的标签（active 仍是 b30）；列表回到顶部，不自动滚到当前激活的 loc-b30（高亮仍在但不可见）
    await panel.locator('[data-testid="space-bar"] button[aria-label^="定位B"]').click();
    await waitSpace('定位B');
    await sleep(800);
    const bScroll = await listScroll();
    const b30 = await entryRowInfo('页面 loc-b30');
    const activeTab = (await tabsInNormalWindow()).find((t) => t.active);
    const b30Active = await panel.locator('div[title^="页面 loc-b30"]').getAttribute('data-active');
    check(activeTab?.url.endsWith('/loc-b30'), '手动切到定位B后 Chrome 激活标签仍是 loc-b30（keep 模式不切标签）');
    check(bScroll?.scrollTop === 0, `手动切 Space 后列表回到顶部（scrollTop=${bScroll?.scrollTop}）`);
    check(
      b30.found && !b30.inView && b30.rowBottom > b30.scBottom && b30Active !== null,
      `当前条目 loc-b30 高亮仍在但不在可视区（row y=${b30.rowTop}–${b30.rowBottom}，列表底 ${b30.scBottom}）`,
    );
    check((await panel.locator('button[aria-expanded]').filter({ hasText: 'B组' }).getAttribute('aria-expanded')) === 'true', 'B组 仍是展开状态');
    await panel.mouse.move(5, 12);
    await sleep(250);
    await panel.screenshot({ path: 'e2e/ui-space-switch-top.png' });
    console.log('截图：e2e/ui-space-switch-top.png');
    // 同一 Space 内切标签（距上次切 Space 已超过 800ms）仍自动滚到当前条目：激活 loc-b28（靠近底部）
    const b28Id = (await findEntry('/loc-b28')).id;
    const rawB28 = (await idbAll('entries')).find((e) => e.id === b28Id);
    await sleep(350);
    await panel.evaluate((tabId) => chrome.tabs.update(tabId, { active: true }), rawB28.tabId);
    await waitFor(async () => {
      const info = await entryRowInfo('页面 loc-b28');
      return info.found && info.inView;
    }, { label: '同 Space 内切标签后自动滚动到当前条目', timeout: 5000 });
    const b28 = await entryRowInfo('页面 loc-b28');
    const scrollAfter = await listScroll();
    const activeNow = (await tabsInNormalWindow()).find((t) => t.active);
    check(activeNow?.url.endsWith('/loc-b28'), 'Chrome 激活标签切到 loc-b28');
    check(b28.inView && (scrollAfter?.scrollTop ?? 0) > 0, `同 Space 内切标签自动滚到 loc-b28（scrollTop=${scrollAfter?.scrollTop}，row y=${b28.rowTop}–${b28.rowBottom}）`);
    check((await panel.locator('div[title^="页面 loc-b28"]').getAttribute('data-active')) !== null, 'loc-b28 成为高亮行');
    await sleep(250);
  }

  section('10. 定位当前标签页：找不到对应条目时提示');
  {
    // 新开一个普通窗口，里面只有 tabspace 界面标签（不是条目），窗口里没有任何条目
    const newWinP = ctx.waitForEvent('page');
    const created = await panel.evaluate(
      (u) => chrome.windows.create({ type: 'normal', url: u, width: 520, height: 700 }),
      `chrome-extension://${extId}/sidepanel.html?mode=tab`,
    );
    const scope = await newWinP;
    await scope.setViewportSize({ width: 360, height: 640 });
    await scope.waitForLoadState();
    await scope.getByPlaceholder('搜索 Space、分组、条目…').waitFor({ state: 'visible', timeout: 10000 });
    await sleep(900);
    check((await scope.getByRole('dialog').count()) === 0, '新窗口里的界面页就绪（没有挡住操作的首次询问弹窗）');
    await scope.locator('button[aria-label="定位当前标签页"]').click();
    const notFound = scope.locator('[data-sonner-toast]').filter({ hasText: '没有找到当前标签页对应的条目' });
    await notFound.waitFor({ state: 'visible', timeout: 5000 });
    check(true, '窗口里没有任何条目时点定位：toast「没有找到当前标签页对应的条目」');
    await sleep(250);
    await scope.screenshot({ path: 'e2e/ui-locate-notfound.png' });
    console.log('截图：e2e/ui-locate-notfound.png');
    await scope.locator('[data-sonner-toast] [data-close-button]').first().click().catch(() => {});
    await sleep(250);
    await panel.evaluate((wid) => chrome.windows.remove(wid), created.id);
    await sleep(800);
    check(!ctx.pages().some((p) => p.url().includes('sidepanel.html?mode=tab')), '关闭测试用的新窗口后页面已清理');
  }

  await sleep(400);
  check(swErrors.length === 0, '后台无报错' + (swErrors.length ? '：' + swErrors.join(' | ') : ''));
} catch (e) {
  failures++;
  console.error(e);
} finally {
  await app.close();
  server.close();
}
console.log(failures ? `\n${failures} 项失败` : '\n全部通过');
process.exit(failures ? 1 : 0);
