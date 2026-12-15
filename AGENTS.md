# tabspace

Chrome MV3 侧边栏插件，接管标签管理：条目是真身，Chrome 标签只是条目的“打开状态”；关闭 ≠ 移除；层级是 Space > 分组 > 条目，每个 Space 有临时区和默认分组。
用户文档在 [docs/使用指南.md](docs/使用指南.md)，开发说明在 [README.md](README.md)。

# 规范

- 提交信息照 [CONVENTIONS.md](CONVENTIONS.md) 写。
- **提交不带 agent 署名**：提交信息、PR 描述里都不加 `Co-Authored-By`、“Generated with …” 之类的行。
- 只有在被要求时才提交。提交前确认这次要提交哪些文件，提交多件事时拆成多个提交。
- 提交前跑 `pnpm run check`（类型检查 + 单元测试）。改到界面、后台事件流或调试桥时，还要跑 `pnpm e2e`。
- 回复用简体中文；命令、报错原文、代码标识符保持原样。
- 有分歧的行为不写死，做成设置项。其中「首次询问型」设置没有默认值（`undefined`），第一次遇到时在侧边栏询问；设置可以导入导出，已经有值就不再询问。见 `src/core/settings.ts`。「动作本身就是选项」的首次询问（目前是 `duplicateAction`）不弹首次询问弹窗：第一次直接显示动作界面（重复网址的「跳到已有 / 保留两个」），用户点完再用 `rememberFirstAsk` 问要不要设为默认；不设为默认就保存成「提示」，以后一直提示。选项文案必须和实际按钮一致（提示 / 跳到已有 / 保留两个），解释放小字说明里，不要改选项名。以后同类设置照这个做。
- 新标签一律进**当前窗口显示的 Space 的临时区**，不再根据 Chrome 的 `openerTabId` 猜来源分组 / Space：Ctrl+T、地址栏新开等也会带上当前激活标签作为 opener，无法稳定分辨来源。`linkOpenTarget` 设置和对应首次询问已移除；`normalizeSettings` 会丢掉旧值，`boot()` 会清掉残留的 `linkOpenTarget` ask。留下临时条目统一进当前 Space 的默认分组。
- 临时区条目关闭默认**保留条目**（设置 `externalCloseTemp` 默认 `'close'`，可在设置里改成 `'remove'`），插件内关闭 / 中键 / `closeGroup` / 原生关闭都走它；自动关闭固定移除临时条目（`closeEntriesInternal(..., 'auto', { temp: 'remove' })`）。自动休眠“关闭标签页”用 `closeTabsKeepEntries()`，只释放标签，不改条目（临时区也保留）。
- 自动休眠时间 / 自动关闭时间设为 0 即视为关闭（即使 `enabled` 还是 true）；判断统一用 `autoDiscardOn()` / `autoCloseOn()`。`autoDiscard.action`（默认 `'discard'`）只影响自动休眠到期动作，`'close'` 时保留条目；右键「立即休眠」等显式休眠仍只休眠。
- 重复网址的检查范围 `duplicateScope` 是普通设置（默认 `'space'` 只比较当前 Space，`'all'` 比较所有 Space）。重复检测、跳到已有时的合并和手动「合并重复条目」都按它处理；`jump` 会把范围内所有相同 `urlKey` 的条目（含历史重复）合并成一个，保留优先级和 `mergeDuplicates` 一致（已打开 > 非临时分组 > 最近使用），并关闭其余重复标签（先打开保留的条目再关，避免关掉窗口里最后一个标签）。`findDuplicate` 用 `where('url').startsWith(urlKey)` 缩小候选再过滤。设置页下拉选项的第三项会作为悬停提示（`ChoiceSelect`），首次询问的选项描述也作为 tip；改重复网址行为时同步更新设置说明、帮助文档和按钮 tip。
- 界面文案放在 `src/i18n/zh.ts` 和 `src/i18n/en.ts`，两套结构由 `zh.ts` 的 `Dictionary` 类型约束（漏 key 会编译失败）。界面组件用 `@/i18n` 的 `t`（按当前语言取值的 Proxy）和 `useLanguage()`，非 React 代码（引擎、后台、内容脚本、core）用 `@/i18n/runtime` 的 `t`；新增文案两套都要加。语言设置 `settings.language` 默认 `'auto'`（按 `navigator.languages` / `chrome.i18n.getUILanguage()` 判断中文或英文，其余回退英文），可在设置页 →「外观」→「界面语言」固定；切换时 `useLanguage` / `useSettings` 触发界面重渲染。页面标题、`<html lang>`、帮助文档（`docs/使用指南.md` / `docs/Guide.en.md`）和网页浮层都要跟着语言走；`_locales` 里是 manifest 的 Chrome 界面文案。
- 做事的经验、踩过的坑写进本文件或 README，不要只记在 agent 自己的记忆里。

# 结构

- 后台 service worker（`src/background/engine.ts`）是唯一写数据库的地方，所有 Chrome 事件和命令都经 `engine.run()` 串行执行。侧边栏、设置页等页面只读 Dexie（`liveQuery`），写操作通过 `call()`（`src/core/messages.ts`）发命令给后台；新命令要加进 `COMMANDS`。
- 同一个 `sidepanel.html` 同时用作侧边栏，以及「固定标签页」模式下的标签（`?mode=tab`，见 `src/background/uiTab.ts`）。界面标签通过 Engine 的 `isExcludedUrl` 排除，不会成为条目。在标签页模式下，不要让界面里的操作把用户带离界面标签：例如 `switchSpace` 要传 `{ activate: false }`，只有点击条目才切换过去。
- 侧边栏列表有两套实现：默认是 `list/SortableList.tsx`（全部渲染，dnd-kit 拖拽，有让位动画和键盘拖拽）；设置里打开「长列表虚拟滚动」后用 `list/VirtualList.tsx` 的 `VirtualEntryList`（TanStack Virtual + 原生 HTML5 拖拽，因为屏幕外的行不存在，拖拽库没法用）。两者共用 `list/model.ts` 的 `useRows` 和 `list/rows.tsx` 的行组件。侧边栏的 `App.tsx` 只做组合：状态和数据在 `hooks/`，操作在 `actions.ts`，菜单内容在 `menus.tsx`。
- 条目 / 分组的编辑对话框在 `entrypoints/sidepanel/editors/`（`EntryEditorDialog`、`GroupEditorDialog`、`ConvertSpaceDialog`）；名称、图标、颜色的选择器抽在 `IconEditor.tsx` 的 `IconFields` / `IconPicker` 里，Space 编辑器、分组编辑器、转分组对话框的图标+颜色 Popover 共用。`EntryEditorDialog` 只改标题和网址（移动改由「移动…」/拖拽；条目编辑的保存逻辑在 `actions.saveEntry`）；`GroupEditorDialog` 仍含「所在 Space」移动；`convertSpaceToGroup` 支持主分组/拆分组自定义名称、图标、颜色和拆分目标 Space（`ConvertSpaceDialog` 的 `ConvertSaveInput.split` 里 `targetSpaceId: null` 表示跟随主目标）。
- 移动条目：右键条目 / 多选条的「移动…」打开 `MovePicker.tsx`（Popover + 搜索框，列出所有 Space 与其默认/普通分组；其他 Space 行=移到该 Space，当前 Space 头不可选，分组行=移到该分组）。`useSpaceData` 一直加载 `allGroups`（`allEntries` 仍只在搜索时加载）。旧的「移到分组」「移到 Space」子菜单已删；`actions.moveFromPicker` 负责移动：**同 Space 不确认，跨 Space 先弹确认**，成功后给撤销 toast（当前视图不在目标 Space 时带「前往」）。
- 撤销：`actions.ts` 的 `undoableToast(text, patch, opts)` 在移动 / 合并 / 移动分组 / 转分组 / 整理临时区（`tempToDefault`、`tempToNewGroup`）/ 排序成功后弹 sonner toast：主按钮「撤销」调用 `applyUndo(patch)`，跨 Space 的「前往」放在 toast 的 `cancel` 按钮。`UndoPatch`（`src/core/undo.ts`）是操作前的原记录快照：`entries/groups/spaces/windows` 原样写回，`deleteGroups/deleteSpaces` 删除本次新建的记录，`meta/deleteMeta` 恢复 `lastSpaceId` 等。`Engine.applyUndo` 在事务里写回并重新同步打开标签的顺序。跨 Space 操作若当前仍停在目标 Space，撤销后会切回源 Space（`undoableToast` 里的 `fromSpaceId/toSpaceId`）；转分组撤销靠 `windows` + `lastSpaceId` 快照恢复视图，并靠操作前后 ID 差集算出新建的分组 / Space 删掉。新增结构操作时要考虑是否也要接撤销。
- 定位当前标签页：`App` 的 `locateCurrentTab`（搜索框右侧准星按钮 + ≡ 主菜单）先按 `activeTabId` 找条目，再查 `chrome.tabs.query({active:true,windowId})`，最后退回本窗口 `lastActiveAt` 最新的已打开条目（覆盖停在界面标签上的情况）；然后 `updateGroup({collapsed:false})` + `openEntry`（会激活对应标签并把视图切到它的 Space），用 `locateTarget` 状态等目标条目出现在当前 `entries` 且分组展开后再 `scrollToEntry`。`openEntry` 不触发 Space 切换首次询问，也不会关掉别的标签。普通切换 Space 不自动滚动到当前标签：`App` 检测 `spaceId` 变化后 `listRef.scrollToTop()`，并在 `spaceSwitchMode !== 'keep'`（close 模式或设置还没落盘的首次切换）时用 `spaceChangedAtRef` 在 800ms 内压掉 `activeTabId` 那条自动滚动 effect；同一 Space 内切换激活标签仍会自动滚到当前条目。keep 模式不会激活目标标签，所以不设这个时间戳，用户切完 Space 马上点目标 Space 的标签也能自动滚到当前条目。`locateTarget` 生效时不要回到顶部（让定位 effect 自己滚）。
- Space 切换与标签激活（配置是 `spaceSwitchMode`）：`keep` = 保持打开，**只切换侧边栏视图**，`Engine.switchSpace` 不关闭也不激活任何标签，当前 Chrome 标签可以仍属于别的 Space（所以 `activeTabId` 不变、目标 Space 列表不一定有高亮行）；`close` = 关闭本窗口旧 Space 的标签，恢复目标 Space 的标签并激活其最近使用的标签（空 Space 新开一个激活标签）。`{ activate: false }` 用于固定标签页界面：close 模式下恢复的目标标签全部非激活、留在界面标签；keep 模式本来就永不激活。之前 keep 分支会 `tabs.update(recent, {active:true})`，与设置文案「只切换侧边栏」不符，已删掉；改这里必须同时检查 close 分支和 `activate` 语义。显式打开条目（`openEntry`）、定位、搜索点条目仍会切标签，不受 keep 模式影响；`onTabActivated` 会按激活标签所在 Space 切回视图，所以 keep 模式下用户手动点别的 Space 的标签时侧边栏会跟着回到那个 Space。
- 浏览器重启恢复：`startupRestore` 是第三个首次询问型设置；引擎在 `boot('startup')` 里把未对应上的上次打开条目以 `pendingStartupRestore`（JSON 字符串）存进 `meta`，并写 `startupRestore` ask；侧边栏 `hooks/useBackgroundAsks.ts` 负责询问，回答后调 `resolveStartupRestore(choice, windowId, { activate: !TAB_MODE })` / `dismissStartupRestore()`。首次询问即使 Chrome 已恢复全部标签也会问一次，否则用户永远没机会配置以后的行为。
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
- e2e 默认跑在本机正式版 Chrome 上（`e2e/launch.mjs`）：Puppeteer `installExtension` 装插件，Playwright `connectOverCDP` 操作。无界面 Chrome 默认声明没有可悬停的指针，Tailwind 的 `hover:`/`group-hover:`（`@media (hover: hover)`）不生效，启动器用 `--blink-settings` 把指针声明为鼠标。启动器还固定 `--lang=zh-CN`（Chromium 同时设 `locale`），因为现有 e2e 断言都是中文界面；新增语言切换测试在 `e2e/i18n.mjs`，不要依赖宿主系统语言。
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
- 侧边栏右键子菜单不能左右展开：`@radix-ui/react-menu` 的 `MenuSubContent` 把 `side` 写死了（类型也 Omit 了），传 `side="bottom"` 会被忽略、子菜单伸出屏幕。`point-menu.tsx` 现在把子菜单内容改成一个嵌套的 `DropdownMenu`（锚点是铺满触发项的透明 span，`side="bottom" align="start"`，放不下自动翻到上方，长列表可滚），触发项仍是原生 `DropdownMenuSubTrigger`。子菜单内容带 `data-menu=""` 和 `data-slot="dropdown-menu-sub-content"`，e2e 用它判断上下展开（`data-side` 为 `bottom`/`top`）。
- 自定义子菜单的可达性/高亮（第二轮）：指针从触发项移到子菜单途中会短暂经过相邻项，不能在这些项上立即关闭子菜单；现在只靠 SubTrigger / 子菜单 Content 的 `pointerleave` 延迟 320ms 收起，`pointerenter` 取消，`data-menu` 内的点击不关闭外层菜单；`dropdown-menu.tsx` 的 Item / CheckboxItem / RadioItem / SubTrigger 都有显式 `hover:bg-accent`（destructive 用 destructive 淡底），所以悬停一定高亮。移动操作已经不用子菜单，改 `MovePicker`（Popover + 搜索框 + `aria-selected` 高亮），避免长列表在窄侧边栏里难以操作。
- 拖拽（第二轮）：
  - 条目 / 普通分组拖到 Space 图标：`SpaceBar` 在原生拖拽时用 `dragenter` + `dragover` 记录 `nativeOver`（Chrome 在指针停住时可能只派发一次 dragenter，之后隔约 1s 才来 dragover）；dnd-kit 拖动则用 `useDndContext()` 的 `active/over`。悬停约 500ms 调 `onHoverSpace` 切 Space（`spaceSwitchMode` 未设置时 `actions.hoverSwitchSpace` 直接跳过，避免拖拽中途弹首次询问）。
  - 悬停切换 Space 时列表不能卸载：`App` 列表 `motion.div` 的 key 不再包含 `spaceId`；`SortableList` 把拖拽开始时的 active 行快照存在 ref（`activeRef`），`onEnd` 用当前 rows 解析目标、用旧行作源；跨 Space 的条目用指针在目标行上半/下半决定 before，分组跨 Space 一律合并。`VirtualList` 用模块级 `getDrag()`（group payload 带 `spaceId`）。普通切 Space 后 `App` 会 `scrollToTop()`；close 模式（或设置还没落盘）时还会压掉 800ms 内的 `activeTabId` 自动滚动，理由见「定位当前标签页」。
  - Space 拖拽：`SpaceBar` 上用指针 X 分区（左/右 25% = before/after 排序，中间 50% = merge → `onConvertSpaceToSpace` 打开转分组对话框并预选目标）。拖拽中冻结「当前 Space 只显示图标」的名字显隐（`nativeFreeze`/`kitFreeze`），否则悬停切换 Space 时按钮宽度变化会让 Chrome 认为指针离开目标、松手变成取消；当前 Space 胶囊加 `pointer-events-none`。落点用最后一次记录的区域（`nativeOver.zone`），不要用松手时指针重算。
  - 源节点被卸载后 Chrome 不再派发 `dragend`（Esc 取消可能只剩 `pointerup`/`mouseup`）：`list/dnd.ts` 在 window 的 `drop`/`dragend`/`pointerup`/`mouseup` 上兜底清 payload 并通知 `onNativeDragEnd` 的订阅者清高亮（`SpaceBar`、`VirtualList`）。
  - 分组排序 / 合并（第三轮，解决「拖到分组前后很难」）：`SortableList.groupIntent` 对同 Space 且 `canReorderGroups` 的 normal 分组**标题行按整行上下各 50%** 分成 before/after（不再有中间合并区；e2e 实测标题正中间落在 after，测试只断言 before/after 且不是 merge）；拖到该组的**条目行 / 空行**、默认 / 临时分组、自动排序或跨 Space 时才是 merge。`VirtualList` 同样：`canOrderGroup` 时标题行用 `dropPos(e, false)` 取上下半区，条目行 / 空行 / 其他情况用 `into`；`data-drop` 标出 merge/before/after。跨 Space 的分组拖拽只能合并（先在目标分组条目行或标题行上松开，再弹确认）。注意合并要确认、同 Space 移动/排序不确认，所以 `onDropGroup` 只用于排序，`onMergeGroup` / `onDropGroupToSpace` 在 `actions.ts` 里弹确认。
  - 条目拖到分组标题：指针在标题上半 → 放到该组最前（`nextIn(group, null)`），下半 → 放到该组最后（`before = null`）；`VirtualList` 用 `dropPos(e, false)` + `byGroup` 找第一个非拖动条目。条目行仍是上/下半区决定前后。`App` 的 `onDropEntries` 仅在同组纯排序且非 custom 时忽略；跨 Space 时 `entries` 里找不到旧 Space 的条目 → `from` 里是 `undefined` → 仍会调用 `actions.moveEntries`，由它查询 DB 判定跨 Space 并确认。
  - 确认与撤销：`dialogs.confirm(title, danger?, note?)` 多了 `note`（DialogDescription 显示源/目标/条目数）；合并用 danger。`actions.ts` 的 `moveEntries` / `moveToSpace` / `moveFromPicker` / `moveGroupToSpace` / `mergeGroup` / `saveGroup` / `saveConvert` 都先查 DB 判跨 Space、合并、补快照再执行。拖拽悬停切走 Space 后取消：`revertView(sourceSpaceId)` 调 `switchSpace` 切回；撤销跨 Space 移动后若还停在目标 Space，`undoableToast` 也会切回源 Space。`saveConvert` 撤销快照包含操作前后的 Space / 分组 ID 差集（删新建）与源 Space / 分组 / 条目 / 视图 / `lastSpaceId`（恢复）。条目 / 分组 / Space 排序成功后也会弹撤销 toast。
  - 视觉钩子：行 `data-drop="merge|before|after"`，Space 按钮 `data-space-drop="over|merge|before|after"`；e2e 用这些加 `data-space-id` 定位。
- 提示条（toast）用的是 sonner 的 `closeButton`（`closeButtonAriaLabel` 设为「关闭」），关闭按钮选择器 `[data-sonner-toast] [data-close-button]`；移动 / 合并 / 转分组 / 排序后的 toast 主按钮是「撤销」（`action`），跨 Space 的「前往」是次要按钮（`cancel`，选择器 `[data-sonner-toast] [data-cancel]`），两者可以同时存在；e2e 按按钮文字找即可。sonner 的 action / cancel 点击后都会立刻 `deleteToast`，但退出动画约 400ms 才从 DOM 消失：点完「撤销」后不要立刻断言 `[data-sonner-toast]` 数量为 0，用 `waitFor` 等它消失；同一条 toast 点完「前往」也会消失，不能先点前往再点同一条的撤销（测「撤销切回源 Space」用悬停切换 / 直接移动的场景）。DialogHost 的首次询问 / 确认 / 表单默认显示 X；重复网址提示条 `DupAsks` 的 X 等同于「保留两个」（删除 ask，新条目保留）。`useBackgroundAsks` 里用户关掉首次询问（返回 null）时也会删掉对应 ask，设置保持未设置，下次遇到再问。重复网址不走首次询问弹窗：设置未设置或为 `prompt` 时由 `DupAsks` 显示底部提示，点「跳到已有 / 保留两个」（含 X）后 `useBackgroundAsks.resolveDuplicate` 调 `rememberFirstAsk` 问是否设为默认；选否或关掉弹窗保存 `prompt`，已有 `jump` / `keep` 时不再显示提示、由引擎自动处理，残留 ask 由 hook 按设置清掉。
- 重启恢复时把自动激活的恢复标签通过 `keepViewOnActivate` 从 `onTabActivated` 的切视图逻辑里排除，否则激活的标签属于别的 Space 时会把刚恢复的窗口视图切走；固定标签页模式回答首次询问要传 `{ activate: false }`，恢复的标签全部非激活、加载后休眠，不能把用户带离界面标签。
- FakeChrome 的 `tabs.create` 现在会在 loading/title 后补发 `status:'complete'`，`discardWhenReady`（以休眠方式打开）在单测里才可观察；`tabs.reload` 也补了，`FakeChrome.reloads` 记录被刷新的 tabId。
- Chrome 重启后 `boot('startup')` 的 `bound` 是上次还开着的条目；`snapshot.entries` 只包含 Chrome 没恢复回来的那些，但首次询问条件用 `bound.length > 0`，这样 Chrome 自己把标签全恢复回来时也会问一次配置。
- e2e 写新功能测试（`e2e/features.mjs`）时注意：右键菜单有 250ms 防误触，`openMenu` 之后要等约 340ms 再点菜单项；分组标题行本身是 `role=button`，可访问名称含悬停时的操作按钮文字，取悬停铅笔要用 `getByRole('button', { name: '编辑分组…', exact: true })`；首次询问的选项按钮名称含说明文字，点 X 用 `[data-slot="dialog-close"]` 或 `getByRole('button', { name: '关闭', exact: true })`（提示条关闭按钮是 `[data-sonner-toast] [data-close-button]`）；全新 profile 首次安装会把 Chrome 自带的 `about:blank` 导进默认分组，准备测试数据时先清掉；360px 宽的侧边栏里对话框被 `max-w-[calc(100%-2rem)]` 限制在约 315px，不要按宽屏尺寸断言。
- `e2e/features.mjs` 依赖的 DOM 钩子：外菜单 `[data-slot="dropdown-menu-content"]`、子菜单 `[data-slot="dropdown-menu-sub-content"]` + `data-side`、MovePicker `[data-move-picker]` / `[data-move-option]` / `data-move-kind` / `data-space-id` / `data-group-id` / `aria-selected`、对话框关闭 `[data-slot="dialog-close"]`、转分组拆分组 `[data-split-row]`、toast 关闭 `[data-sonner-toast] [data-close-button]`、重复网址提示 `div.pointer-events-auto`、条目行 `div.group/e` 的 `title`（`标题\n网址`）、Space 标题 `span[data-tip="双击编辑 Space"]`、分组头 `button[aria-expanded]`、拖拽行 `[data-drop="merge|before|after"]` 与 Space 按钮 `[data-space-id][data-space-drop="over|merge|before|after"]`；改这些结构时同步改 `features.mjs`。
- MovePicker 搜索 Space 名时保留该 Space 全部分组；搜索分组名时只保留匹配分组，但非当前 Space 的 Space 行仍作为段落标题和「移到这个 Space」入口保留（e2e 按这个行为断言）。拖拽/悬停 e2e 记得先把 `spaceSwitchMode` 设为 `keep`，并预留 >500ms 悬停切换时间；Space 拖拽排序/合并建议在 Space 栏放得下时测，或临时设 `spaceBarLabel='none'`；`exportData().spaces` 是主键顺序，断言排序要按 `order` 排。
- 定位当前标签页不能直接 `setState` 后立刻 `scrollToEntry`：`openEntry` 切 Space 和展开分组都是异步写入 Dexie，必须等 `entries` 里出现目标且 `rawGroups` 里该组不再折叠后再滚动（`locateTarget` effect + 3 秒兜底清理）。在固定标签页模式（停在界面标签上）点击定位会通过 `openEntry` 激活内容标签，所以 e2e 断言「切换到这个标签页」要看 `chrome.tabs.query({active:true})`；界面标签不是条目，不能拿它的 tabId 去查条目。
- 切换 Space 的 e2e 断言：`spaceSwitchMode='keep'` 时点 Space 栏只切侧边栏，Chrome 激活标签必须保持原来的（可能属于源 Space）；不要断言「切到目标 Space 后 active 是目标 Space 的当前条目」——那是旧 bug（keep 模式误激活）或 close 模式行为。`e2e/features.mjs` 第 10 段会先激活定位B 的 loc-b30，再点 Space 栏切到定位A / 切回定位B，验证 active 始终是 loc-b30；随后同 Space 内激活 loc-b28 才应自动滚动。close 模式单独在单测与 smoke 覆盖；固定标签页模式用 `activate:false`。
- 设置文案/提示与行为要一致：`spaceSwitchMode` 的 keep 档明确写「只切换侧边栏 / 当前标签保持不变」，close 档写「切回时恢复并切到目标 Space 的标签」；改 `switchSpace` 时同时检查 Options 提示、首次询问说明和用户文档。
- `SpaceHeader` 的 Space 名称用 `BlurSwap` 切换，过渡期间 DOM 里会同时存在新旧两个 `span[data-tip="双击编辑 Space"]`；e2e 直接 `locator.innerText()` 会 strict mode 报错，需轮询「只剩一个且等于目标名」或等约 300–500ms 过渡结束。
- OneTab 导出的 HTML 里，嵌套分组的链接也在父记录的 DOM 里；解析时要用 `a.closest('.tabGroup')` 判断链接归哪个分组，否则父记录会多算子分组的链接。侧边栏的「全部」、回收站是空记录，跳过。
- `usePageEntrance` 的页面（设置页、日志页）在设置读完前会先返回 `null`，此时 `useGSAP` 的 `scope.current` 还是空的；在动画回调里先用 `if (!scope.current) return` 拦住，否则 `gsap.utils.toArray()` 走 scope selector 会在控制台报 `Invalid scope`。`e2e/i18n.mjs` 会检查设置页没有控制台警告或报错。
- 可滚动的整页（`renderPage(..., { scroll: true })`）只能把 `html` 设成 `overflow: auto`、`body` 设成 `visible`。把 `body` 也设成 `auto` 会让它变成不滚动的滚动容器，页面里 `position: sticky` 的元素（设置页左侧目录）就不会吸顶。`e2e/features.mjs` 第 6 段会滚动设置页验证目录吸顶，并检查窄窗口下目录仍显示。
- 设置页目录的滚动侦测按分区顶部位置计算，不要用只观察视口上方窄条的 IntersectionObserver：最后几个分区（快捷入口 / 调试 / 导入导出）滚不到视口上方，滚到底时会高亮错的分区。滚到底要强制高亮最后一项；点击目录项要先 `setActive` 并短暂锁定（平滑滚动停下来后解锁），否则点击「调试」「导入 / 导出」后又被滚动侦测改回上一个分区。`e2e/features.mjs` 第 6 段覆盖这些情况。
- 帮助页也有左侧吸顶大纲（`nav.help-toc`）：marked 渲染后给 h2/h3 编号 `help-N`，h2 的「1. 核心概念」拆成序号 + 标题，窄窗口只显示序号、h3 收成圆点。滚动侦测与设置页共用 `src/lib/scroll-spy.ts` 的 `createScrollSpy`（按顶部位置计算、滚到底落到最后一项、点击后短暂锁定，用户滚动或 `scrollend` 时立即交还）。帮助页切换语言会重建整个 DOM，重建后要销毁旧的 spy 再创建新的；帮助页的 `body` 也要保持 `overflow: visible` 才能让 sticky 大纲生效。`e2e/ui.mjs` 检查大纲、吸顶、点击与底部高亮，`e2e/i18n.mjs` 检查大纲文案随语言切换。
