# OpenMole Admin iOS 风格设计系统

本文定义 OpenMole 管理端的视觉 Token、壳层结构、公共组件规则、响应式与无障碍约束，供后续逐页迁移和品牌定制使用。设计语言参考 Apple 中性界面，采用冷灰画布、克制的系统蓝强调色、半透明玻璃材质、大圆角分组和低对比阴影，目标是形成高信息密度且可长期使用的通用 AI SaaS 管理端。

## 1. 设计原则

- **中性画布优先**。浅色模式使用 `#f5f5f7` 冷灰画布和白色卡片，暗色模式使用纯黑画布和 `#1c1c1e` 抬升面，让内容、表格和状态色保持清晰层级。
- **玻璃材质服务导航与浮层**。侧边栏、顶栏、命令面板、模态框和抽屉使用半透明背景与 `backdrop-filter`，底层同时提供不透明或半透明回退背景。
- **克制的强调色**。默认系统蓝为 `#007aff`，成功、警告、危险分别使用系统绿、橙、红。大面积区域保持中性色，强调色用于主操作、选中态、焦点和链接。
- **分组式留白与大圆角**。面板与卡片使用 20px 左右圆角，输入框使用 12–14px 圆角，按钮、筛选 Chip 和状态徽章使用胶囊圆角。
- **即时且可关闭的动效**。按压反馈为轻微缩放，过渡控制在 160–260ms。`prefers-reduced-motion` 下关闭位移与弹簧效果。
- **语义与兼容并重**。视觉层保留现有类名、ARIA 名称、测试标识和导航结构，通过 Token 与高特异性覆盖统一全站，避免改动业务逻辑。

## 2. 文件结构与加载顺序

设计系统由以下文件协作完成。

| 文件 | 职责 |
|---|---|
| `apps/admin-web/index.html` | 声明 `data-ui-system="ios"`、`viewport-fit=cover`、默认 `theme-color`，并在 React 挂载前恢复主题，减少首屏闪烁 |
| `apps/admin-web/src/main.tsx` | 先导入 `styles.css`，最后导入 `styles/ios-theme.css`，并初始化主题 |
| `apps/admin-web/src/styles/ios-theme.css` | 定义浅色/暗色 Token、壳层、公共控件、响应式、暗色兼容、动效和滚动条样式 |
| `apps/admin-web/src/shared/theme/themePreferences.ts` | 读取、持久化、解析并应用 `light`、`dark`、`system` 三种主题偏好 |
| `apps/admin-web/src/shared/theme/ThemeContext.tsx` | 提供 React 主题上下文并监听系统主题变化 |
| `apps/admin-web/src/shared/siteBranding.ts` | 将站点品牌设置写入 `--accent-primary` 等 CSS 变量和 `theme-color` |
| `apps/admin-web/src/layout/AdminShell.tsx` | 输出 `.ios-shell` 壳层标记与 `data-ui-surface` 语义属性 |

`ios-theme.css` 必须位于 `styles.css` 之后。Vite 懒加载页面样式可能在运行时注入，因此全局层使用 `html body` 前缀提高选择器优先级，暗色兼容层使用 `:root[data-theme="dark"] body` 前缀，常规规则不依赖 `!important`。

## 3. 设计 Token

Token 定义在 `ios-theme.css` 的 `:root` 与 `:root[data-theme="dark"]` 中。页面样式应优先消费语义 Token。

### 3.1 颜色与材质

| Token | 浅色 | 暗色 | 用途 |
|---|---|---|---|
| `--ios-canvas` | `#f5f5f7` | `#000000` | 页面画布 |
| `--ios-canvas-elevated` / `--ios-surface-elevated` | `#ffffff` | `#1c1c1e` | 抬升面 |
| `--ios-card` / `--ios-surface` | `#ffffff` | `#1c1c1e` | 卡片、面板、表格容器 |
| `--ios-card-translucent` | `rgba(255, 255, 255, 0.82)` | `rgba(28, 28, 30, 0.84)` | 半透明控件与登录按钮 |
| `--ios-glass` / `--ios-surface-glass` | `rgba(255, 255, 255, 0.72)` | `rgba(28, 28, 30, 0.72)` | 侧边栏与顶栏玻璃 |
| `--ios-glass-strong` | `rgba(255, 255, 255, 0.88)` | `rgba(28, 28, 30, 0.88)` | 模态框、命令面板、移动侧栏 |
| `--ios-field` | `rgba(118, 118, 128, 0.10)` | `rgba(118, 118, 128, 0.24)` | 输入框、选择器默认填充 |
| `--ios-field-hover` | `rgba(118, 118, 128, 0.14)` | `rgba(118, 118, 128, 0.30)` | 输入框悬停填充 |
| `--ios-fill` | `rgba(118, 118, 128, 0.12)` | `rgba(118, 118, 128, 0.18)` | 次级按钮、分段控件底槽、列表悬停 |
| `--ios-fill-strong` | `rgba(118, 118, 128, 0.20)` | `rgba(118, 118, 128, 0.28)` | 强调填充与悬停 |
| `--ios-separator` / `--ios-border` | `rgba(60, 60, 67, 0.14)` | `rgba(84, 84, 88, 0.65)` | 细描边与分割线 |
| `--ios-label` / `--ios-text` | `#1d1d1f` | `#f5f5f7` | 主文本 |
| `--ios-secondary-label` / `--ios-text-secondary` | `rgba(60, 60, 67, 0.72)` | `rgba(235, 235, 245, 0.64)` | 次级说明、表头、标签 |
| `--ios-tertiary-label` | `rgba(60, 60, 67, 0.48)` | `rgba(235, 235, 245, 0.38)` | 占位符与弱提示 |

### 3.2 语义色

| Token | 浅色 | 暗色 | 用途 |
|---|---|---|---|
| `--ios-blue` | `#007aff` | `#0a84ff` | 默认系统强调色 |
| `--ios-green` / `--ios-success` | `#34c759` | `#30d158` | 成功、启用、完成 |
| `--ios-orange` / `--ios-warning` | `#ff9500` | `#ff9f0a` | 待处理、风险提示 |
| `--ios-red` / `--ios-danger` | `#ff3b30` | `#ff453a` | 错误、危险操作 |
| `--ios-purple` | `#af52de` | `#bf5af2` | 分类与辅助状态 |
| `--ios-teal` | `#5ac8fa` | `#64d2ff` | 背景光晕与辅助图形 |
| `--ios-success-text` | `#248a3d` | `#30d158` | 成功状态文字 |
| `--ios-warning-text` | `#b25000` | `#ff9f0a` | 警告状态文字 |
| `--ios-danger-text` | `#d70015` | `#ff6961` | 危险状态文字 |

状态组件应使用带 `-text` 的文字 Token 配合 11%–14% 透明度的语义背景，避免直接用高饱和底色承载小字号文本。

### 3.3 品牌色与强调色

| Token | 定义 | 说明 |
|---|---|---|
| `--ios-accent` | `var(--accent-primary, var(--ios-blue))` | 全站交互强调色，自动继承站点品牌设置 |
| `--ios-accent-text` | 浅色为 `var(--ios-accent)`，暗色为 `color-mix(in srgb, var(--ios-accent) 64%, #ffffff)` | 暗色模式下自动提亮品牌色，保证文字对比度 |
| `--ios-accent-soft` | `color-mix(in srgb, var(--ios-accent) 13%, transparent)` | 选中态、标签和图标底衬 |

`siteBranding.ts` 会将 `SiteSettings.primaryColor` 写入根元素的 `--accent-primary`，同时生成 `--accent-primary-hover`、`--accent-soft`、`--surface-hero`，并更新 `meta[name="theme-color"]`。设计系统不硬编码覆盖 `--accent-primary`，因此站点白标和品牌色配置可以继续工作。

页面样式需要品牌强调色时使用 `var(--ios-accent)` 或 `var(--ios-accent-text)`。需要语义状态色时使用 `var(--ios-success-text)`、`var(--ios-warning-text)`、`var(--ios-danger-text)`。不要在业务页面重新定义 `--ios-accent` 或覆盖根级 `--accent-primary`。

### 3.4 圆角、阴影、模糊与字体

| 类别 | Token | 值 |
|---|---|---|
| 圆角 | `--ios-radius-xs` | `8px` |
| 圆角 | `--ios-radius-sm` | `11px` |
| 圆角 | `--ios-radius-md` | `14px` |
| 圆角 | `--ios-radius-lg` | `20px` |
| 圆角 | `--ios-radius-xl` | `28px` |
| 胶囊圆角 | `--ios-radius-pill` | `999px` |
| 阴影 | `--ios-shadow-xs` | 1px 轻量描边阴影 |
| 阴影 | `--ios-shadow-sm` | 卡片柔和悬浮阴影 |
| 阴影 | `--ios-shadow-md` | 模态框、抽屉、命令面板的大阴影 |
| 模糊 | `--ios-blur` | `24px`，浮层可局部使用 28–30px |
| 字体 | `--ios-system-font` | `-apple-system`, `BlinkMacSystemFont`, `SF Pro Text`, `SF Pro Display`, `PingFang SC`, `Helvetica Neue`, `Segoe UI`, `sans-serif` |
| 触控目标 | `--ios-touch-target` | `44px` |

关键 KPI、金额和角标使用 `font-variant-numeric: tabular-nums`，避免数字变化时产生抖动。表格中的金额、配额和统计列在新页面中也应显式使用等宽数字。

### 3.5 动效 Token

| Token | 值 | 用途 |
|---|---|---|
| `--ios-duration-fast` | `160ms` | 悬停、颜色、焦点与按压反馈 |
| `--ios-duration` | `260ms` | 抽屉、侧栏折叠、Sheet 入场 |
| `--ios-ease` | `cubic-bezier(0.22, 1, 0.36, 1)` | 通用减速曲线 |
| `--ios-spring` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | 轻量图标与强调交互 |

按压态统一为 `transform: scale(0.97)`。悬停位移只放在 `@media (hover: hover) and (pointer: fine)` 中，触屏设备保持稳定布局。

### 3.6 兼容别名

为兼容旧页面，设计系统将以下历史变量映射到新 Token。

| 历史变量 | 映射值 |
|---|---|
| `--surface`、`--surface-color`、`--surface-card` | `var(--ios-card)` |
| `--surface-canvas` | `var(--ios-canvas)` |
| `--subtle-background`、`--surface-muted` | `var(--ios-fill)` |
| `--muted-color`、`--text-secondary` | `var(--ios-secondary-label)` |
| `--primary-soft-color` | `var(--ios-accent-soft)` |
| `--primary-color` | `var(--ios-accent-text)` |
| `--border`、`--border-color`、`--border-subtle` | `var(--ios-separator)` |
| `--text-primary` | `var(--ios-label)` |
| `--card-radius` | `var(--ios-radius-lg)` |

## 4. 主题机制

主题偏好存储在 `localStorage` 的 `openmole.theme` 键中，取值为 `light`、`dark` 或 `system`。`index.html` 的内联脚本在样式与 React 加载前解析偏好，并写入以下根属性。

| 属性 | 取值 | 说明 |
|---|---|---|
| `data-ui-system` | `ios` | 标识当前设计系统 |
| `data-theme` | `light` 或 `dark` | 解析后的实际主题 |
| `data-theme-preference` | `light`、`dark` 或 `system` | 用户保存的偏好 |
| `style.color-scheme` | `light` 或 `dark` | 同步原生表单控件与滚动条配色 |

`ThemeProvider` 负责后续切换和系统主题监听。新增暗色样式时，先确认 Token 已覆盖目标属性。旧页面存在高优先级暗色规则时，使用 `:root[data-theme="dark"] body .target` 在暗色兼容区补充覆盖，保持常规规则简洁。

## 5. 壳层规范

### 5.1 DOM 语义标记

`AdminShell` 在根容器输出 `app-shell ios-shell`，侧栏输出 `data-ui-surface="sidebar"`，顶栏输出 `data-ui-surface="toolbar"`。这些标记用于样式定位、主题测试和后续皮肤扩展。

现有可访问名称必须保留。

- 侧栏导航名称保持 `管理台导航` / `Administration navigation`。
- 移动导航按钮保持 `展开导航菜单` 等既有名称和 `aria-expanded` 状态。
- 导航只渲染一组主链接，避免新增重复导航导致 E2E 名称冲突。
- `.sidebar.mobile-open` 控制移动侧栏展开，点击导航后关闭。

### 5.2 桌面壳层

- 桌面网格为 `264px minmax(0, 1fr)`，折叠状态为 `84px minmax(0, 1fr)`。
- 主列使用 `minmax(0, 1fr)` 与 `min-width: 0`，防止顶栏和宽表格撑破网格。
- 侧栏与顶栏使用 `position: sticky`、`--ios-glass`、细描边和 `blur(24px) saturate(180%)`。
- 顶栏中的搜索入口、上下文选择器、通知按钮和用户入口统一为 40px 高的胶囊或圆角控件。
- `MenuSearch` 支持 `Ctrl+K` 与 `Cmd+K`，按钮声明 `aria-keyshortcuts="Control+K Meta+K"`，macOS 平台显示 `⌘ K`，其他平台显示 `Ctrl K`。

### 5.3 响应式断点

| 断点 | 规则 |
|---|---|
| `max-width: 1499px` | 隐藏工作区上下文标签，搜索入口和用户入口压缩为 44px 图标按钮，上下文选择器最大宽度 190px |
| `max-width: 1280px` | 隐藏面包屑，顶栏右侧保持右对齐，上下文选择器最大宽度 170px |
| `921px–1180px` | 隐藏 Mock 运行徽章，为操作控件留出空间 |
| `max-width: 920px` | 壳层切换为单列，侧栏改为 `min(300px, 86vw)` 的离屏抽屉，使用强玻璃背景和安全区底部内边距 |
| `max-width: 760px` | 顶栏允许换行，左右区域压缩间距，上下文选择器弹性伸缩 |
| `max-width: 620px` | 抽屉与模态框变为底部 Sheet，按钮、导航、分页、筛选和表单控件至少 44px 高 |
| `max-width: 420px` | 进一步收紧顶栏间距、内容边距和登录面板尺寸 |

移动端底部 Sheet 使用 `max-height: 92dvh`、顶部 24px 圆角和 `ios-sheet-up` 入场动画。内容区、侧栏和模态框底部使用 `env(safe-area-inset-bottom)`，顶栏与命令面板顶部使用 `env(safe-area-inset-top)`。页面根容器必须保持 `max-width: 100%` 与 `min-width: 0`，表格由现有响应式容器承担内部滚动。

## 6. 公共组件规则

### 6.1 卡片与分组面板

`.panel`、`.metric-tile`、`.todo-card`、`.entity-card`、`.module-toggle-card`、`.finance-card`、`.workbench-card`、`.storage-summary-card`、`.wallet-kpi-card`、`.knowledge-kpi-card` 等共享容器统一使用 1px 细描边、20px 圆角、`--ios-card` 背景和轻量阴影。主内容区卡片使用从浅色到卡片色的低对比渐变和 `--ios-shadow-sm`。

新增共享卡片类时，将其加入 `ios-theme.css` 的公共表面选择器，或直接复用已有卡片组件，避免每页复制一套颜色与圆角。

### 6.2 按钮与工具栏

| 组件 | 视觉规则 |
|---|---|
| `.primary-button` | 品牌强调色填充、白色文字、胶囊圆角，桌面最小高度 42px |
| `.secondary-button` | 12% 品牌色混合背景、品牌色文字、胶囊圆角 |
| `.ghost-button` | `--ios-fill` 中性背景、主文本颜色 |
| `.danger-button` | 系统红填充、白色文字 |
| `.icon-button` | 40px 圆角按钮，移动端 44px |
| `.preference-button` | 36px 中性工具按钮，移动端 44px |
| `.command-trigger` | 搜索胶囊，包含图标、标签与快捷键提示 |
| `.context-select`、`.user-chip` | 40px 高圆角控件，移动端 44px |

主操作、次操作和危险操作保持清晰层级。表格内操作使用文字按钮，危险操作使用 `.danger-link` 与 `--ios-danger-text`。

### 6.3 表单与筛选

- 文本、搜索、邮箱、密码、数字、日期、选择器和文本域统一使用 `--ios-field` 背景、12px 圆角和细内阴影。
- 聚焦态切换为卡片背景并增加 4px 品牌色透明外环，原生 `:focus-visible` 额外显示 3px 外轮廓与 2px 偏移。
- 标签使用 12px、600 字重和次级文本色。帮助文本使用次级文本色，占位符使用三级文本色。
- 筛选栏、工具栏和抽屉表单中的控件桌面最小高度 40px，移动端 44px。
- 搜索框使用胶囊圆角。`.search-box` 与 `.scenario-search` 的内部输入保持透明背景，避免双层边框。

### 6.4 表格、分页与列表

- 表格外层 `.table-wrap`、`.orders-table-wrap`、`.announcement-table-wrap` 使用 14px 圆角和细描边。
- 表头保持透明背景、12px 次级文本与 600 字重，行之间使用细分隔线。
- 悬停行使用 5% 品牌色混合背景，仅在支持悬停的设备上启用位移效果。
- 数据表工具栏、列设置、视图切换、分页和批量操作按钮统一为胶囊或 11px 圆角。
- 数据表列设置浮层使用强玻璃、18px 圆角和 `--ios-shadow-md`。

### 6.5 分段控件、标签页与徽章

- 状态分段 Tab 和 Tab 栏使用 `--ios-fill` 底槽、4px 内边距与 13px 圆角。
- 激活项使用卡片背景、主文本色与轻量阴影，形成 iOS 分段控件效果。
- 筛选 Chip、状态徽章、工作流状态、备份阶段和开发者标签使用胶囊圆角与 600 字重。
- 成功、警告、危险和中性状态分别使用对应文字 Token 与 11%–14% 语义透明背景。

### 6.6 登录与账户生命周期

- 登录页使用全屏冷灰渐变画布，登录面板使用 28px 圆角、强玻璃背景、`blur(30px)` 与 `--ios-shadow-md`。
- 登录输入框最小高度 46px、14px 圆角，主登录按钮最小高度 48px、15px 圆角。
- OAuth 按钮最小高度 50px、14px 圆角，使用半透明卡片背景。
- Mock 角色选择器使用 14px 圆角卡片，激活项使用品牌浅色底与 1px 品牌描边。
- 配置状态、警告和错误使用独立语义文字 Token 与浅色背景。

### 6.7 模态框、抽屉与命令面板

- 所有遮罩使用 `rgba(15, 23, 42, 0.28)` 与 `blur(10px)`，点击遮罩关闭行为保持不变。
- 桌面模态框和命令面板使用强玻璃背景、22px 圆角、`blur(30px)` 和 `--ios-shadow-md`。
- 抽屉使用卡片背景、`--ios-shadow-md`，头部标题为 17px 粗体。
- 命令面板输入行最小高度 44px，结果项最小高度 42px、11px 圆角，选中项使用 `--ios-fill`。
- 移动端模态框和抽屉统一转为底部 Sheet，保留 `role="dialog"`、`aria-modal` 与焦点管理。

### 6.8 通知、反馈与空态

- 通知铃铛角标使用系统红、胶囊圆角和等宽数字。
- 错误、成功、警告横幅使用 14px 圆角与对应语义背景。
- 空态与页面加载态使用次级文本色，保持居中与足够留白。
- 错误提示必须保留 `role="alert"` 或既有可访问语义，视觉变化不改变错误恢复操作。

### 6.9 滚动条

桌面 WebKit 浏览器使用 10px 细滚动条，轨道透明，滑块使用半透明次级文本色与透明边框。移动端沿用系统滚动行为。

## 7. 无障碍与动效约束

- 所有可交互元素必须有可见焦点环。全局 `:focus-visible` 使用 3px 品牌色透明外轮廓和 2px 偏移。
- 移动端高频按钮、导航项、标签、分页、筛选 Chip 和表单控件最小高度为 44px。
- 状态不能只依赖颜色。保留现有文字、图标和 `aria-label`。
- 模态框、抽屉和命令面板保留 `role="dialog"`、`aria-modal`、可访问名称、Escape 关闭和焦点返回逻辑。
- 悬停态放在 `@media (hover: hover) and (pointer: fine)` 中。
- 按下反馈统一为 `scale(0.97)`，避免大幅位移影响点击精度。
- `prefers-reduced-motion: reduce` 下，动画和过渡缩短到 `0.01ms`，迭代次数设为 1，并移除按钮、卡片与导航的悬停/按压位移。
- 玻璃效果始终配合背景色回退。页面不得依赖大面积实时模糊实现可读性。

## 8. 品牌与主题定制

### 8.1 品牌色

在系统设置中修改 `SiteSettings.primaryColor`、`secondaryColor`、`brandName`、`logoUrl` 与 `faviconUrl` 即可完成品牌定制。`siteBranding.ts` 负责将设置同步到 CSS 变量和页面元信息。

默认站点品牌色仍由 `siteBranding.ts` 的 `DEFAULT_PRIMARY` 控制，iOS 设计系统仅在缺少 `--accent-primary` 时回退到系统蓝。需要更改产品默认品牌色时，应修改站点品牌默认值或后端站点设置，避免在 `ios-theme.css` 中重复硬编码。

### 8.2 新增主题皮肤

新增皮肤时，可以复制 `ios-theme.css` 的 Token 结构，并在 `index.html` 中切换 `data-ui-system`。皮肤应保留现有 `--ios-*` 语义 Token、焦点环、44px 触控目标、底部 Sheet 和减少动效规则。

### 8.3 逐页迁移规范

1. 优先使用 `--ios-*` 语义 Token 替换页面中的硬编码颜色、圆角和阴影。
2. 页面根容器增加稳定的页面类名，页面样式限定在该类名之下，避免修改全局 `button`、`table`、`input` 等元素。
3. 复用 `.panel`、`.status-badge`、`.primary-button` 等公共类，避免复制整套控件样式。
4. 需要兼容旧页面高优先级样式时，在 `ios-theme.css` 的对应分区使用 `html body .page-root .target`。暗色覆盖放入暗色兼容区并使用 `:root[data-theme="dark"] body .page-root .target`。
5. 避免新增 `!important`。当前常规样式不使用 `!important`，仅减少动效规则需要强制覆盖页面动画。
6. 保留业务逻辑、权限门控、ARIA 名称、测试 ID 和路由结构。
7. 新增复杂弹层时，验证 390px 下不产生页面级横向溢出，并检查底部安全区。
8. 新增交互时，检查浅色、暗色、键盘焦点和 `prefers-reduced-motion` 四种状态。

## 9. 验证规范

前端改动至少执行以下检查。

```powershell
npm run build -w apps/admin-web
npm run test:admin-core
npm run test:mock -w apps/admin-web
npm run test:mock-e2e -w apps/admin-web
git diff --check
```

Mock 浏览器测试覆盖以下设计系统约束。

- `html[data-ui-system="ios"]` 与 `.ios-shell` 壳层标记存在。
- 浅色与暗色 Token、顶栏玻璃、面板圆角和暗色背景同步生效。
- `prefers-reduced-motion` 下交互仍可用，按钮不产生位移或缩放。
- 390px 视口下主列填满视口，页面无横向溢出。
- 移动侧栏可展开、导航并在选择后关闭。
- 核心页面与通知管理视图在 390px 下无页面级横向溢出。

## 10. 当前覆盖范围与后续工作

当前设计系统已完成全局 Token、壳层、公共表面、按钮、表单、表格、分段控件、徽章、登录页、模态框、抽屉、命令面板、通知、空态和移动底部 Sheet 的统一覆盖。已验证桌面与移动宽度下的核心管理页面，并针对暗色模式下旧页面高优先级颜色、Workflow 画布、订单与钱包文字、订阅行、支付卡片和 FinOps KPI 做了兼容修正。

复杂业务页面仍保留各自的历史局部样式，例如工作流画布、Prompt 编辑器、知识库工作台和图表组件。这些页面已经继承全局 Token 和基础组件规则，后续应在不改变业务交互的前提下逐页清理硬编码颜色与重复控件样式，优先迁移高频运营页面和详情抽屉。
