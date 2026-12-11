# tabspace

Chrome 现代化标签管理插件，用侧边栏完全接管标签管理。

- **关闭 ≠ 移除**：插件里的「条目」才是真身，Chrome 真实标签只是它的“打开状态”。关闭只释放真实标签，条目保留；移除才删除（进入「最近移除」，可撤销）。
- **Space > 分组 > 条目**：每个 Space 都有「临时」区（关闭即移除）和「默认」分组；📌 一键把临时页留下。
- **面向大量标签**：虚拟滚动、全局模糊搜索（侧边栏 / `Alt+T` / 地址栏 `t` + 空格）、自动休眠与自动关闭、保活（条目 / 域名 / 分组 / Space）、重复检测、批量拖拽。
- **界面位置可选**：侧边栏，或者像 OneTab 一样做成钉在标签栏最左边的固定标签页。
- **不写死**：有分歧的行为都做成设置；其中「首次询问型」设置没有默认值，第一次遇到时询问，可导入导出并随 Chrome 账号同步。

**使用文档：[docs/使用指南.md](docs/使用指南.md)**（插件里也能看：侧边栏 ≡ 菜单 →「使用帮助」）。

完整设计决策见 `~/.claude/plans/chrome-tab-space-delightful-map.md`。

## 安装 / 开发

```bash
pnpm install
pnpm build          # 产物在 .output/chrome-mv3
pnpm dev            # 开发模式：构建到 .output/chrome-mv3-dev 并热更新
```

Chrome 137 起，正式版不再支持通过命令行加载扩展，所以需要手动加载：打开 `chrome://extensions`，开启「开发者模式」，点「加载已解压的扩展程序」，选择 `.output/chrome-mv3`（开发时选 `.output/chrome-mv3-dev`）。点击工具栏图标即可打开侧边栏。

## 测试

```bash
pnpm check   # 类型检查 + Vitest（纯逻辑 + 用内存版 Chrome 跑后台引擎集成测试）
pnpm e2e     # 构建后在本机正式版 Google Chrome 中加载扩展，跑端到端、界面、调试桥、固定标签页检查
pnpm e2e:chromium  # 同上，但用 Playwright 缓存的 Chromium（会跳过休眠检查）
```

正式版 Chrome 137+ 不再支持 `--load-extension`，e2e 用 Puppeteer 的 `installExtension`（CDP `Extensions.loadUnpacked`）装插件，再让 Playwright 通过 CDP 连上去，见 `e2e/launch.mjs`。

- 引擎测试（`src/background/engine.test.ts`）通过 `src/test/harness.ts` 里的 `FakeChrome` 模拟浏览器：事件异步派发，与真实 Chrome 一致。覆盖关闭/移除、留下、链接新开、Space 切换、多窗口、重启对应、自动回收与保活、重复检测、顺序同步、导入导出。
- Playwright 自带的 Chromium 构建（1169 / 1234）只要调用 `chrome.tabs.discard` 就会崩溃（与本扩展无关，最小扩展、不经过 Playwright 也能复现），所以 `pnpm e2e:chromium` 会跳过休眠检查；正式版 Chrome 下休眠检查正常运行。

## 发布

推送 `v` 开头的标签会触发 [.github/workflows/release.yml](.github/workflows/release.yml)：安装依赖、`pnpm zip` 构建出 `.output/tabspace-<版本>-chrome.zip`，再把压缩包作为 GitHub Release 的附件发布。发行说明由 [tools/release-notes.mjs](tools/release-notes.mjs) 生成，只写统计：本次发布有多少个 commit、feat / fix 等类型各多少（为 0 的不写），有新贡献者时列出来。

```bash
# 先改 package.json 的版本号并提交
git tag -a v0.1.0 -m "v0.1.0：第一个版本" -m "其他改动"
git push origin v0.1.0

# 不用等 Actions，本地就能看这次会写出什么发行说明
node tools/release-notes.mjs v0.1.0
```

脚本不带上一个标签时，会自动找最近的 `v*` 标签；找不到就当作首个版本（不写新贡献者）。标签名必须是 `v` + `package.json` 里的版本号，否则 workflow 会直接失败，不会发布错版本的包。

## 日志与调试

侧边栏菜单 →「日志与调试」（或设置页 → 调试）：

- **休眠状态**：每个已打开标签闲置了多久、还要多久休眠或关闭；不会被回收的标签会写明原因（当前激活 / 正在播放声音 / 固定 / 保活 / 非网页）。可以“立即休眠”单个标签，也可以“立即执行一次回收检查”。
- **日志**：记录启动、回收（休眠成功、被拒绝、失败的原因）、在插件外关闭、Space 切换、恢复对应、重复网址、错误等。打开**调试模式**后，额外记录每个标签事件和每分钟一次的回收检查。最多保留 5000 条。
- 侧边栏右键菜单里也有“立即休眠”。

### 本地调试桥（默认关闭）

让本机工具（比如 Claude Code）读取你正在用的 tabspace 的状态和日志，并执行它自己的命令：

```bash
pnpm bridge serve        # 启动服务（127.0.0.1:17373）
```

然后在「日志与调试」页打开“本地调试桥”，把显示的令牌写入项目根目录的 `.bridge-token`。之后就可以：

```bash
pnpm bridge status
pnpm bridge logs '{"limit":50,"level":"info"}'
pnpm bridge reclaimStatus
pnpm bridge discardEntries '[["<条目 id>"]]'
pnpm bridge reload       # 重新构建后重新加载插件
```

安全设计：插件只连接 127.0.0.1；每个请求必须带令牌，由插件校验；服务只接受 `chrome-extension://` 来源的 WebSocket；HTTP 接口必须带令牌头，网页无法跨站伪造这类请求；只能调用白名单里的方法（tabspace 自己的命令、状态、日志、设置、重新加载），不能执行任意代码。不用时请关掉。

## 结构

```
src/core/        纯逻辑与数据：model / db(Dexie) / settings / policy / order / reconcile / search / messages
src/background/  engine.ts（后台唯一写入方，所有事件与命令串行执行）、bridge.ts（调试桥）、palette.ts
src/entrypoints/ background.ts、sidepanel/（React 侧边栏）、options/（设置页）、logs/（日志与调试）、palette.content.ts（可选浮层）
tools/bridge.mjs 调试桥的本机服务端与命令行
src/ui/          通用组件（按钮、对话框、菜单、Toast）
src/i18n/zh.ts   界面文案
e2e/             端到端脚本
```

## 与计划的差异

- **拖拽与虚拟滚动**：默认不用虚拟滚动，拖拽用 dnd-kit（`SortableList.tsx`，有让位动画和键盘拖拽）；设置里打开「长列表虚拟滚动」后，用 `EntryList.tsx` 的 `VirtualEntryList` 和原生 HTML5 拖拽（虚拟滚动下屏幕外的行不存在，拖拽库无法工作）。
- **UI 组件**：没有用 shadcn CLI 生成，而是手写了同风格的少量组件（`src/ui/`），按钮、对话框、菜单这几个就够用了。
- **运行时绑定**：直接存在条目上（`tabId` / `windowId` 字段并建立索引），没有单独建 Binding 表，侧边栏读取更简单。
- **临时区位置**：计划写的是“临时区在标签栏最后”，但你选的界面预览里临时区在顶部。为了让 Ctrl+Tab 顺序和侧边栏一致，做成了设置项「临时区位置」（默认顶部），侧边栏和真实标签栏同时生效。
