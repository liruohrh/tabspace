# 命名
变量名、文件名用英文，只有文档类文件才用中文名（如 `docs/使用指南.md`）。

# 提交信息
格式是 `类型(范围): 做了什么`，范围可以不写。标题用中文，以动词开头，写改了什么，不加句号，尽量不超过 50 个字。

| 类型 | 用在 |
|---|---|
| `feat` | 新功能：新命令、新界面、新设置项 |
| `fix` | 修问题 |
| `refactor` | 整理代码，行为不变 |
| `perf` | 提速、省资源 |
| `test` | 只改测试：单元测试、`e2e/` 脚本、`src/test/` |
| `docs` | 文档、规范 |
| `chore` | 依赖、构建配置、忽略规则、目录搬动 |

| 范围 | 指 |
|---|---|
| `core` | `src/core/`：数据模型、设置、排序、重启对应、搜索 |
| `engine` | `src/background/engine.ts`：后台引擎 |
| `bridge` | 调试桥：`src/background/bridge.ts`、`tools/bridge.mjs` |
| `sidepanel` | `src/entrypoints/sidepanel/` |
| `options`、`logs`、`help`、`palette` | `src/entrypoints/` 下对应的页面或脚本 |
| `ui` | `src/ui/`、`src/i18n/` |
| `e2e` | `e2e/` |
| `guide` | `docs/使用指南.md` |

- 一个提交只做一件事；代码和它的测试、文档、依赖放在同一个提交里
- 需要解释原因时，空一行再写正文
- 不兼容的改动（数据库结构、设置字段、导出格式变化）在类型后加 `!`，正文写怎么迁移：`refactor(core)!: 条目的运行态拆到单独的表`
- 提交信息里不加 agent 署名：不写 `Co-Authored-By`，不写 “Generated with …”

例：

```
feat(sidepanel): Space 栏移到顶部，当前 Space 显示名字
fix(engine): 休眠失败时写日志，不再静默吞掉
test(e2e): 调试桥的令牌与来源校验
docs(guide): 补快捷键表
```

# 标签
发版本时打附注标签，名字是 `v` 加 `package.json` 里的版本号：`v0.1.0`、`v0.2.0` …

```bash
git tag -a v0.2.0 -m "v0.2.0：日志与调试页、本地调试桥" -m "Space 图标支持 emoji、内置图标和自定义图片"
```

- 先改 `package.json` 的版本号并提交（`chore: 版本 0.2.0`），再在这个提交上打标签
- 说明的第一行写「vX.Y.Z：主要变化」，第二段可以列其他改动
- 标签打了就不移动；发现问题就修，再发一个新版本
