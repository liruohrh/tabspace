# tabspace 界面设计

这份文档记录界面层的设计决定：用什么组件、颜色从哪来、动效怎么用、代码放在哪。改界面前先看一遍，改了设计决定也要回来更新。

## 技术选型

| 用途 | 选择 | 说明 |
| --- | --- | --- |
| 组件 | [shadcn/ui](https://ui.shadcn.com)（`radix-nova` 风格，Radix 底层） | 源码在 `src/components/ui/`，由 CLI 生成，可以直接改。配置见 `components.json` |
| 主题 | [tweakcn](https://tweakcn.com) 风格的 CSS 变量 | 每个主题一组 `:root` + `.dark` 变量，见 `src/styles/themes.css` |
| 声明式动效 | [Motion](https://motion.dev)（`motion/react`） | 布局动画、共享元素（`layoutId`）、进出场（`AnimatePresence`）、弹簧 |
| 时间线动效 | [GSAP](https://gsap.com) + `@gsap/react` | 页面入场的编排、数字滚动这类和 React 状态无关的连续动画 |
| CSS 进出场 | `tw-animate-css` | Radix 弹层（菜单、对话框）的 `data-open` / `data-closed` 动画 |
| 提示 | `sonner` | 撤销提示等 toast |

**动效原则**参考了 [motion-craft-lab](https://github.com/Adonis0123/motion-craft-lab)：

1. **弹簧优先**：交互反馈用弹簧（`stiffness 500 / damping 36` 左右），不用固定时长的缓动。
2. **只动 `transform` 和 `opacity`**：不动画 `filter: blur()`、`backdrop-filter`，不动画宽高；数量变化用逐位滚动的 `RollingNumber`。
3. **共享元素表达“同一个东西换了位置”**：当前 Space 的底块、标签页的选中块用 `layoutId` 滑过去，而不是闪一下。
4. **进场比退场重要**：列表行只做进场动画（拖拽库和虚拟滚动都和退场动画冲突）。
5. **尊重“减少动态效果”**：`MotionConfig reducedMotion="user"`；GSAP 用 `gsap.matchMedia()` 判断。
6. **长列表里不放重组件**：图标按钮的提示不用每个按钮一个 Radix Tooltip，而是全局一个 `TipLayer` 通过事件委托读 `data-tip`。

## 主题

两个维度，都是普通设置（有默认值），可以导入导出、跟随 Chrome 账号同步：

- **配色主题** `settings.theme`：
  - `indigo` 靛蓝（默认）：冷灰底 + 靛蓝强调色，延续原来的样子；
  - `graphite` 石墨：纯中性灰，黑白强调色，最安静；
  - `aurora` 极光：青绿强调色，深色模式是深海蓝绿底；
  - `sunset` 暮光：暖米色底 + 橙红强调色，深色模式是暖褐黑底。
- **明暗** `settings.colorMode`：`system`（默认，跟随系统）/ `light` / `dark`。

每个主题都同时有浅色和深色两套变量。切换主题时用 View Transitions API 做一个从点击位置扩散的圆形揭示。

主题变量只用 shadcn 的语义名（`background`、`primary`、`muted-foreground`…），外加三个状态色 `success`、`warning`、`info`。界面代码里**不写** `zinc-500`、`indigo-600` 这类具体颜色，也不写 `dark:` 覆盖；需要新的语义色就加变量。Space / 分组自己的颜色（用户选的）是数据，照常用内联样式。

为了避免页面打开时先闪一下默认主题，主题会缓存在 `localStorage`，各页面 `main.tsx` 在渲染前同步应用（`src/theme/boot.ts`）。

## 代码结构

```
src/
  styles/
    globals.css        Tailwind 入口、语义变量映射、基础样式
    themes.css         各配色主题的浅色 / 深色变量
  lib/utils.ts         cn()
  components/
    ui/                shadcn 生成的组件（Button、Dialog、DropdownMenu…）
    motion/            动效小组件：RollingNumber、BlurSwap、Reveal…
    app/               跨页面复用的业务组件：PointMenu、Favicon、IconButton、TipLayer、SpaceIcon、对话框服务
  hooks/               跨页面 hook：useSettings、useLatest
  theme/               主题列表、启动时应用、主题切换
  entrypoints/
    sidepanel/         侧边栏（也用作固定标签页）
      App.tsx          只做组合：取数据、把操作接到各区域
      hooks/           侧边栏的状态和数据（窗口、数据、倒计时、询问、键盘…）
      menus.tsx        右键菜单的内容
      list/            条目列表：行组件、dnd-kit 列表、虚拟滚动列表
      ...              Space 栏、标题行、搜索栏、多选条、编辑器…
    options/ logs/ help/
```

## 侧边栏的版式

侧边栏通常只有 300–400px 宽，信息密度优先：

- 行高：分组标题 30px，条目 28px；正文 13px，辅助信息 11–12px。
- 层次：最上面 Space 栏（只有一个 Space 时隐藏）→ 标题行（名称 + 统计 + 菜单）→ 搜索栏 → 列表。
- 状态的表达：
  - 当前激活的标签：`primary` 淡底 + 左侧 2px 强调条；
  - 多选：`info` 淡底；
  - 已关闭：图标灰度、文字 `muted-foreground`；
  - 休眠：月亮图标、文字稍淡；
  - 即将休眠：`primary` 色的倒计时圆环。
- 悬停才出现的操作按钮放在行尾，出现时替换掉状态图标，不改变行高。
