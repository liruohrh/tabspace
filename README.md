# tabspace

[English](README.en.md) · 简体中文

Chrome 标签管理插件：用侧边栏（或固定标签页）完全接管标签管理。

- **关闭 ≠ 移除**：条目才是真身，Chrome 标签只是它的“打开状态”。关闭只释放标签，条目保留；移除才删除，可撤销。
- **Space > 分组 > 条目**：每个 Space 有「临时」区和「默认」分组，📌 一键把临时页留下。
- **面向大量标签**：全局模糊搜索、自动休眠 / 关闭、保活、重复检测、批量拖拽。
- **有分歧的行为都是设置**，可导入导出，随 Chrome 账号同步。
- **中文 / English 界面**：默认跟随浏览器语言自动切换，也可以在设置页固定。

使用说明见 **[docs/使用指南.md](docs/使用指南.md)**（English: [docs/Guide.en.md](docs/Guide.en.md)；插件里：侧边栏 ≡ →「使用帮助」）。

## 安装

1. 从 [Releases](https://github.com/liruohrh/tabspace/releases) 下载 `tabspace-<版本>-chrome.zip`；
2. 打开 `chrome://extensions`，开启「开发者模式」，然后任选一种：
   - 把压缩包直接拖进这个页面（更新只需要重新拖入即可）
   - 解压后点「加载已解压的扩展程序」，选择解压出的目录（更新只需要重新加载即可，路径不一样也可以）
   - 只要插件公匙不变（保证被认为是同一个插件），即便插件卸载了，在同一个浏览器Profile里数据还是不变
3. 点击工具栏上的 tabspace 图标打开侧边栏。

## 开发

```bash
pnpm install
pnpm dev            # 构建到 .output/chrome-mv3-dev 并热更新
pnpm build          # 构建到 .output/chrome-mv3
pnpm check          # 类型检查 + 单元测试
pnpm e2e            # 在本机正式版 Chrome 中跑端到端测试（E2E_BROWSER=chromium 改用 Playwright 的 Chromium）
```

Chrome 137+ 正式版不支持命令行加载扩展，`pnpm dev` 不会自动打开浏览器，需要按上面的步骤手动加载 `.output/chrome-mv3-dev`。

开发约定、代码结构和踩过的坑见 [AGENTS.md](AGENTS.md)，提交信息格式见 [CONVENTIONS.md](CONVENTIONS.md)。

```
src/core/         纯逻辑与数据（模型、数据库、设置、排序、搜索、导入）
src/background/   后台引擎（唯一写数据库的地方）、调试桥
src/entrypoints/  后台入口、侧边栏、设置页、日志页、帮助页、可选浮层
src/components/   ui/：shadcn 组件；motion/：动效小组件；app/：跨页面的业务组件
src/styles/  src/theme/  主题变量（每个配色都有浅色 / 深色）与主题切换
src/i18n/         界面文案
e2e/  tools/      端到端测试；调试桥命令行、图标生成、发布说明
```

界面的设计决定（组件、主题、动效原则、侧边栏版式）见 [DESIGN.md](DESIGN.md)。

## 调试桥

让本机工具（比如 Claude Code）读取正在使用的 tabspace 的状态和日志，并调用它的命令。默认关闭。

```bash
pnpm bridge serve                 # 启动本机服务（127.0.0.1:17373）
# 在插件的「日志与调试」页打开“本地调试桥”，把令牌写进项目根目录的 .bridge-token
pnpm bridge status                # 插件是否已连上
pnpm bridge state                 # Space、分组、条目
pnpm bridge logs '{"limit":50}'
pnpm bridge reload                # 重新构建后重新加载插件
```

只监听 127.0.0.1，每个请求都要带令牌，只接受插件来源的连接，只能调用白名单里的方法，不能执行任意代码。不用时请关掉。

## 发布

先把 `package.json` 的版本号改好并提交，再推送同名标签：

```bash
git tag -a v0.3.0 -m "v0.3.0"
git push origin v0.3.0
```

[Release workflow](.github/workflows/release.yml) 会构建压缩包并发布到 GitHub Release，发布说明由 `tools/release-notes.mjs` 统计生成（本地可以用 `node tools/release-notes.mjs v0.3.0` 预览）。标签和版本号不一致时 workflow 会失败。
