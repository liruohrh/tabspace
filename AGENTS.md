# tabspace

Chrome MV3 侧边栏插件，接管标签管理：条目是真身，Chrome 标签只是条目的“打开状态”；关闭 ≠ 移除；层级是 Space > 分组 > 条目，每个 Space 有临时区和默认分组。
用户文档在 [docs/使用指南.md](docs/使用指南.md)，开发说明在 [README.md](README.md)。

# 规范

- 提交信息照 [CONVENTIONS.md](CONVENTIONS.md) 写。
- **提交不带 agent 署名**：提交信息、PR 描述里都不加 `Co-Authored-By`、“Generated with …” 之类的行。
- 只有在被要求时才提交。提交前确认这次要提交哪些文件，提交多件事时拆成多个提交。
- 提交前跑 `pnpm run check`（类型检查 + 单元测试）。改到界面、后台事件流或调试桥时，还要跑 `pnpm e2e`。
- 回复用简体中文；命令、报错原文、代码标识符保持原样。
- 有分歧的行为不写死，做成设置项。其中「首次询问型」设置没有默认值（`undefined`），第一次遇到时在侧边栏询问；设置可以导入导出，已经有值就不再询问。见 `src/core/settings.ts`。
- 界面文案放在 `src/i18n/zh.ts`。
- 做事的经验、踩过的坑写进本文件或 README，不要只记在 agent 自己的记忆里。

# 结构

- 后台 service worker（`src/background/engine.ts`）是唯一写数据库的地方，所有 Chrome 事件和命令都经 `engine.run()` 串行执行。侧边栏、设置页等页面只读 Dexie（`liveQuery`），写操作通过 `call()`（`src/core/messages.ts`）发命令给后台；新命令要加进 `COMMANDS`。
- 同一个 `sidepanel.html` 同时用作侧边栏，以及「固定标签页」模式下的标签（`?mode=tab`，见 `src/background/uiTab.ts`）。界面标签通过 Engine 的 `isExcludedUrl` 排除，不会成为条目。在标签页模式下，不要让界面里的操作把用户带离界面标签：例如 `switchSpace` 要传 `{ activate: false }`，只有点击条目才切换过去。
- 侧边栏列表有两套实现：默认是 `list/SortableList.tsx`（全部渲染，dnd-kit 拖拽，有让位动画和键盘拖拽）；设置里打开「长列表虚拟滚动」后用 `list/VirtualList.tsx` 的 `VirtualEntryList`（TanStack Virtual + 原生 HTML5 拖拽，因为屏幕外的行不存在，拖拽库没法用）。两者共用 `list/model.ts` 的 `useRows` 和 `list/rows.tsx` 的行组件。侧边栏的 `App.tsx` 只做组合：状态和数据在 `hooks/`，操作在 `actions.ts`，菜单内容在 `menus.tsx`。
- 排序：`settings.spaceSort` / `groupSort` / `entrySort`（custom / name / recent）统一在 `core/order.ts` 的 `sortSpaces`、`sortGroups`、`sortEntries` 里实现，侧边栏和 Chrome 标签顺序（`desiredWindowOrder`）都走它。非 custom 时不允许拖拽改顺序，只允许拖到别的分组 / Space。分组、Space 的「最近使用」来自记录上的 `lastUsedAt`（引擎在切换、打开、激活时写）。
- Space 栏有两种布局：`scroll`（全部 Space 横向滚动）和 `fixed`（把 `Space.pinned` 的排成多行网格，最多 `spaceBarFixedMax` 个；没固定过时先显示前几个）。固定状态存在 Space 记录上而不是设置里（导入导出后不会对不上）。右侧「更多」是 `SpacePicker.tsx`：搜索 / 切换 / 新建 / 开关固定。
- 搜索框（`SearchResults.tsx`）搜 Space、分组、所有条目，结果顺序固定为 Space > 分组 > 标签页；点分组会切到它所在的 Space、展开并滚到分组（`EntryListHandle.scrollToGroup`）。
- 插件 id 由 `wxt.config.ts` 里 manifest 的 `key`（公钥）固定为 `gjboombobakhmigpniajjhepoeojbppp`，不要删改：id 变了，插件的数据和设置就对不上了。
- 图标源文件是 `assets/icon.svg`，改完后运行 `pnpm icons` 生成 `public/icon/*.png`。WXT 的公共资源目录是项目根目录下的 `public/`，不是 `src/public/`。
- 界面用 shadcn/ui（`components.json`，Radix 底层），组件源码在 `src/components/ui/`，用 `pnpm dlx shadcn@latest add <组件>` 添加。颜色只用语义变量（`bg-muted`、`text-primary`…），不写 `zinc-500` 之类的具体颜色，也不写 `dark:` 覆盖；主题变量在 `src/styles/themes.css`。设计决定见 [DESIGN.md](DESIGN.md)。
- 动效：Motion（`motion/react`）做布局 / 共享元素 / 进出场，GSAP 只做页面入场这类时间线；通用的小组件在 `src/components/motion/`。图标按钮用 `IconButton`（`label` 即提示），悬停提示用 `data-tip`，由全局 `TipLayer` 显示。
- 纯逻辑放在 `src/core/`，引擎逻辑用 `src/test/harness.ts` 里的 `FakeChrome` 测（事件异步派发，和真实 Chrome 一样）。

# 调试

- 日志与调试页：侧边栏 ≡ →「日志与调试」。里面能看到每个标签离自动休眠还有多久、为什么不被回收，以及全部日志；还可以打开调试模式。
- 要查看或操作用户正在用的插件，用调试桥：
  1. 运行 `pnpm bridge serve`；
  2. 用户在日志页打开「本地调试桥」，把令牌写进 `.bridge-token`；
  3. 用 `pnpm bridge <方法> [JSON]` 调用，方法有 `state`、`tabs`、`logs`、`reclaimStatus`、`settings.get`/`settings.set`、`reload`，以及 `COMMANDS` 里的所有命令。
- 重新构建后，用 `pnpm bridge reload` 重新加载插件（前提是插件是从 `.output/chrome-mv3` 加载的）。

# 踩过的坑

- Chrome 137+ 的正式版不支持 `--load-extension`：`pnpm dev` 不会自动启动浏览器（`webExt.disabled`），需要在 `chrome://extensions` 手动加载 `.output/chrome-mv3-dev`。
- e2e 默认跑在本机正式版 Chrome 上（`e2e/launch.mjs`）：Puppeteer `installExtension` 装插件，Playwright `connectOverCDP` 操作。无界面 Chrome 默认声明没有可悬停的指针，Tailwind 的 `hover:`/`group-hover:`（`@media (hover: hover)`）不生效，启动器用 `--blink-settings` 把指针声明为鼠标。
- Playwright 缓存的 Chromium（`E2E_BROWSER=chromium`）一调用 `chrome.tabs.discard` 就崩溃，休眠检查会跳过。
- dnd-kit 靠指针事件，e2e 里不能用 `locator.dragTo`（那是原生拖放），要用 `mouse.down` + 多步 `mouse.move` + `mouse.up`；虚拟滚动模式下的原生拖拽才用 `dragTo`。
- SW 闲置约 30 秒就会重启：后台启动时不要做“清理”类的副作用（例如关掉界面标签），只在设置真正变化时做。
- 不要对 about:、chrome:// 页面调用 `tabs.discard`，用 `canDiscard()` 过滤。
- 新版 Chrome 的 `scrollIntoView()` 返回 Promise。`useEffect(() => el.scrollIntoView())` 会把这个 Promise 当成清理函数返回，导致 React 崩溃、页面白屏。effect 一律用块语句写。
- React 把 `wheel` 事件注册为 passive，`onWheel` 里的 `preventDefault()` 不生效，不能靠它阻止浏览器自己滚动。Space 栏放不下时的滚动就是这么做的：横向为主的手势交给浏览器原生滚动，竖直滚轮手动加到 `scrollLeft` 上，再用 `stopPropagation()` 拦住外层「左右滑动切换 Space」的 `onWheel`（否则滚一下就把 Space 切走了）。macOS 上慢转一格滚轮 `deltaY` 可能只有几像素（触控板／平滑滚轮是连续的小位移），直接加会看着滚不动，所以按事件间隔（> 40ms）把离散的一下当成刻度、至少滚栏宽的 1/6；e2e 要用 `deltaY=4` 的小刻度测，只测 `deltaY=240` 会把这个 bug 盖住。
- 监听 window 按键的组件不要依赖每次渲染都会变的回调（例如 `useEffect(..., [onClose])`）。真实按键事件在两个监听器之间会清空一次微任务队列：父组件在这时重渲染，就会把监听器卸掉，导致 Esc 失效。改用 `useLatest` 持有回调。
- 插件自己关闭标签时，要先解绑条目再调用 `tabs.remove`。这样随后的 `onRemoved` 找不到条目，就不会被当成「插件外关闭」处理。
- 扩展重新加载后 `storage.session` 会被清空，看起来像浏览器刚启动。`boot()` 会检查绑定的 tabId 是否还有效，再决定按哪种情况处理。
- WXT 会因为运行时注册的内容脚本自动加上 `host_permissions: <all_urls>`，在 `wxt.config.ts` 的 `build:manifestGenerated` 钩子里把它删掉了，不要恢复。
- 推送标签时，GitHub 运行的是**标签所在提交**里的 workflow，之后改 workflow 不影响已有标签；要重发旧版本，得让标签指向带新 workflow 的提交再强制推送。另外 `actions/checkout` 会把触发的标签改写成轻量标签，workflow 里读不到标签说明。
- shadcn CLI 读根目录 `tsconfig.json` 的 `paths` 解析 `@/`：只靠 `.wxt/tsconfig.json` 里的路径时，CLI 会把组件写到项目外面的 `../src`。有时它还会把 `cn` 的导入写成 `from "cn"`，添加组件后检查一下，改成 `@/lib/utils`。
- 对话框（Radix Dialog）是模态的，会锁住焦点：e2e 里后台弹出的「首次询问」会挡住后续的输入，先关掉再操作。
- OneTab 导出的 HTML 里，嵌套分组的链接也在父记录的 DOM 里；解析时要用 `a.closest('.tabGroup')` 判断链接归哪个分组，否则父记录会多算子分组的链接。侧边栏的「全部」、回收站是空记录，跳过。
