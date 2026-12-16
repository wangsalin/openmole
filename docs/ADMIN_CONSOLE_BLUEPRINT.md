# OpenMole 管理端演进与开发蓝图（借鉴对比与落地方案）

> 本文基于对成熟运营后台的只读结构学习，结合 OpenMole 当前代码基线（已完成安全加固、`apps/admin-web/src/` 模块化拆分和第一批运营模块）制定。核心原则是：**吸收其高效运营交互与风控范式，绝不照搬垂直行业业务页面**。

---

## 1. 核心决策：需不需要全部复刻？

**结论：不需要全部复刻，必须做减法与抽象。**

两者定位存在根本差异：
- **对标系统（垂直行业 SaaS 后台）**：面向餐饮/本地生活营销场景，包含外卖上架、团购组品、海报/短视频/品牌广告片生产等重行业耦合页面。
- **OpenMole（开源、可定制的 AI SaaS 管理端）**：服务任意 SaaS / AI SaaS 产品二开，且必须兼容无 AI 的 `OPENMOLE_PROFILE=core` 与完整版 `full` 两种形态。

### 1.1 取舍矩阵（必做 / 选做 / 不做）

| 分类 | 模块或设计模式 | 处理策略 | 理由与落地映射 |
|---|---|---|---|
| **必须吸收（P0/P1）** | 行动导向 Hero Banner + 可点击 KPI | **全量吸收** | 把被动数字变成“待办入口 + 一键筛选”，直接提升运营效率 |
| **必须吸收（P0/P1）** | 全局 `Ctrl K` 命令面板 + 面包屑 + 窄屏抽屉 | **全量吸收** | 解决多模块后台深层导航跳转问题，升级现有 `AdminShell` / `MenuSearch` |
| **必须吸收（P0/P1）** | URL 驱动的多 Tab 详情抽屉 + 隔离危险区 | **全量吸收** | `/tenants?id=...&tab=...` 可刷新/分享，底部隔离冻结/注销操作 |
| **必须吸收（P0/P1）** | 列表分段状态 Tab + 列表/卡片切换 + 恢复队列 | **全量吸收** | 复用现有 `FilterBar` / `DataTable`，把状态筛选前置到高频 Tab |
| **必须吸收（P1）** | 高风险配置“门禁/保存前检查”与显式分块保存 | **全量吸收** | 防止定价、路由、系统开关误改；开关不自动保存 |
| **必须吸收（P1）** | 工单模块（`/support`） | **通用化落地** | 作为 OpenMole 通用模块注册中心（Module Registry）的**首个非 AI 验收样例** |
| **必须吸收（P1/P2）** | AI 运行监控 + 用量/账务异常联合对账 | **通用化落地** | 结合 OpenMole `ai_call_logs` 与 `usage_ledger`，打通失败排查与扣额核对 |
| **必须吸收（P1/P2）** | Prompt / RAG 草稿态在线试跑（无需先保存） | **通用化落地** | 升级现有 `AiCenterPage` 与知识库页，形成安全可回滚的调试闭环 |
| **按需借鉴（P2）** | 财务总览（现金实收 vs 虚拟点数/额度分离） | **适配落地** | 对齐 `billing`（Order/Subscription）与 `usage`（QuotaBucket/Ledger） |
| **已落地（P2）** | 租户资质审核与材料预览、站内通知中心、备份恢复 UI | **已实现可运营闭环** | 复用 `Notification`、`TenantVerification`、受保护对象存储材料、投递 Outbox、备份记录和 `scripts/drill-restore.js`；真实云厂商恢复演练仍按环境配置 |
| **明确不复刻** | 外卖上架、团购组品、活动策划、海报/短视频/公众号/广告片、餐饮品类与产品库 | **坚决剔除** | 属于垂直行业上层应用，由业务方通过模块/插件机制自行接入，不进入底座 |

### 1.2 当前实现状态（2026-12-15）

| 能力 | 状态 | 当前落地内容 |
|---|---|---|
| Admin Shell 与导航 | 已实现 | 可折叠侧栏、窄屏抽屉、面包屑、服务端菜单过滤、页面级 lazy loading、工作区切换 |
| 工作台 | 已实现经营版 | 今日实收、今日 AI 成本、Workflow 24h 成功率、可点击待办、7/30 天趋势、近期异常、依赖健康；更深经营下钻仍待补充 |
| 组织与权限 | 已实现主体 | 平台超管/运营/财务、App 成员、平台成员、角色/权限、上下文隔离、用户/租户回收、资质审核 |
| 商业化与 FinOps | 已实现主体 | 套餐、订单、订阅、支付渠道、退款、续费、CSV 导出、版本化供应商成本规则、工作流/入口成本排行、失败沉没成本与未标注币种口径；内置 Mock Provider，真实渠道由使用方按需接入 |
| AI Ops | 已实现主体 | Provider 连通测试、Model/Route 与 fallback chain、Prompt 版本与试跑、AI 监控、异步 Workflow Studio、场景目录与试跑 |
| Knowledge/RAG | 已实现工作台 | 文件/Chunk、媒体资产预览、完整性巡检、RAG 参数与召回测试、知识调用分析、公共知识文档/版本/发布/命中分析 |
| 通用模块 | 已实现 | 类型化 module registry、`core/full` profile、App/Tenant 模块开关、工单模块 |
| 系统与运维 | 已实现主体 | 认证策略、会话、公告通知与投递日志、对象存储、本地/S3 兼容备份与恢复演练、站点白标、审计；浏览器 E2E 已通过，自动恢复演练和生产规模验收待补 |

---

## 2. 信息架构与导航演进

基于现有 [apps/admin-web/src/shared/config/navigation.ts](../apps/admin-web/src/shared/config/navigation.ts)，结合服务端 `/auth/menus` 与当前工作区上下文（平台视角 vs 租户视角），整理目标导航结构：

### 2.1 导航分组规划（支持 `core` / `full` 动态裁剪）

| 一级分组 | 菜单项 | 路由建议 | 说明 |
|---|---|---|---|
| **工作台** | 总览（今日待办） | `/` | 经营 KPI、待办聚合、7/30 天趋势、依赖健康 |
| **组织与运营** | 应用管理 | `/apps` | 应用列表、App 成员、启停与模块开关配置 |
| | 租户管理 | `/tenants` | 状态分段 Tab、租户运营抽屉、恢复队列 |
| | 账号与成员 | `/users` | 平台账号、租户成员关联、用户回收站 `/users/recovery` |
| | 审核队列 | `/verifications` | 租户入驻/资质审批状态机 |
| **权限中心** | 角色管理 | `/identity/roles` | 权限树编辑器、保存前 Diff、委派上限校验 |
| | 权限目录 | `/identity/permissions` | 只读权限目录与角色占用情况 |
| | 平台成员 | `/platform/members` | 平台运营/财务员工绑定、角色调整、停用恢复（仅超管） |
| **商业化与财务** | 财务总览 | `/finance` | 现金实收与配额/点数消耗分离视图 |
| | 套餐与定价 | `/billing` | 套餐列表、权益编辑器已接入；定价保存前检查仍待补齐 |
| | 订单与流水 | `/billing/orders` | 订单、支付交易、退款/异常筛选与 CSV 导出 |
| | 订阅与额度 | `/billing/subscriptions` | 订阅状态、续费、自动续费与配额使用 |
| | 支付渠道 | `/finance/payments` | 渠道启停、配置完整性检查和连通性自检 |
| | 供应商成本 | `/finance/provider-costs` | 成本趋势、模型/模态/工作流/入口排行、成本占比和版本化单价规则 |
| **AI 与知识平台** *(仅 `full`)* | AI 运行监控 | `/ai/monitor` | 成功率、P95、成本与 usage 对账 |
| | 服务商与路由 | `/ai` | 左侧实例列表 + 右侧路由预检、连通测试与目录同步 |
| | Prompt 管理 | `/ai/prompts` | 版本管理、变量试跑、发布与版本查看 |
| | Workflow Studio | `/ai/workflows` | DAG 校验、草稿/发布快照、Diff、回滚与 dry-run |
| | 场景与功能目录 | `/ai/scenarios` | Prompt/Workflow/Native 绑定、上下架、排序与复制 |
| | 知识库与 RAG 调试 | `/knowledge`、`/ai/rag` | 文件解析状态、Chunk 检索、参数实时召回测试 |
| **业务模块** | 工单支持 | `/support` | 非 AI 通用业务模块样例（可按 App/Tenant 启停） |
| **开发者平台** | API Keys & Webhooks | `/developer` | 一次性明文展示、轮换/禁用、Webhook 测试与重试 |
| **系统与运维** | 公告与通知 | `/notifications`、`/notifications/manage` | 站内收件箱、模板与投递重试、定时发布、安全 Markdown 预览、归档 |
| | 系统设置 | `/system` | 分域配置、站点白标、品牌和注册开关 |
| | 认证与会话 | `/system/auth-config`、`/system/sessions`、`/security` | 登录策略、OAuth、TOTP MFA、个人恢复码、会话查看与撤销 |
| | 数据字典 | `/system/dict` | 全局与业务字典 |
| | 备份与存储 | `/system/backups`、`/system/storage` | 备份策略/记录/演练、对象存储探测 |
| | 异步任务 | `/system/tasks` | 任务进度、错误堆栈摘要、受控重试 |
| | 审计日志 | `/audit` | 操作人/请求 ID 追踪、字段 `before/after` 快照 |

---

## 3. 前端 UI 与交互升级设计（基于现有目录）

对应已拆分完成的 `apps/admin-web/src/` 目录结构，升级方案如下：

### 3.1 外壳与全局交互（`apps/admin-web/src/layout/`）
1. **顶部面包屑与动作区（`AdminShell.tsx`）**：
   - 左侧：折叠按钮 / 窄屏抽屉开关 + 面包屑（`OpenMole / 一级分组 / 当前页面`）。
   - 右侧：工作区切换器（`ContextSelect.tsx`）、全局搜索按钮（`Ctrl K` / `Cmd K`）、通知入口角标、当前用户信息与退出按钮。
2. **命令面板（升级 `MenuSearch.tsx`）**：
   - 支持快捷键 `Ctrl K` / `Cmd K` 唤起弹窗，支持按页面名称、路由路径、常用动作关键字快速跳转（受当前 `allowedMenuKeys` 过滤）。

### 3.2 通用组件扩展（`apps/admin-web/src/shared/ui/`）
1. **`HeroBanner.tsx`（新增）**：
   - 深色高对比顶部横幅，展示当前模块状态摘要（如“今日有 N 项待处理”）、主操作按钮和 3–4 个**可点击 KPI 卡片**（点击直接切换下方筛选 Tab 或跳转目标页面）。
2. **`StatusTabs.tsx` / 升级 `FilterBar.tsx`**：
   - 顶部提供带计数徽标的状态分段 Tab（如 `全部` / `正常` / `冻结` / `已注销`）。
   - 支持**列表 / 卡片视图切换**（可选）、多条件筛选、排序字段与方向切换、`清空筛选` 按钮。
3. **`DetailDrawer.tsx` 增强（URL 状态同步 + 危险区隔离）**：
   - 支持与 `useSearchParams` 联动（`?id=<entityId>&tab=<tabKey>`），刷新页面或复制链接可直接还原当前详情抽屉。
   - 内部支持多 Tab 分组卡片、关联资源跨模块跳转链接，并在抽屉最底部用独立的 `DangerZone` 卡片隔离不可逆或高风险操作（配合 `DangerConfirm` 二次确认）。
4. **`PreSaveChecklist.tsx`（新增，门禁/保存前检查组件）**：
   - 用于定价配置、AI 路由/视频启用门禁、系统高危设置等页面：在表单右侧或顶部展示实时校验条目（通过/告警/阻塞），阻塞项未消解前禁用危险保存或清晰标注风险。
5. **`ExplicitSaveSection.tsx`（新增）**：
   - 复杂配置页按域分块渲染，每个区块有独立保存按钮与“未保存更改”提示，明确禁止开关切换后静默自动提交。

### 3.3 视觉 Token 演进（`apps/admin-web/src/styles.css`）
- 保留现有响应式断点与基础类名兼容，逐步统一：
  - 深色导航栏 + 高对比品牌主色（可配置主题变量 `--accent-primary`、`--surface-hero`、`--surface-canvas`、`--card-radius`）。
  - 统一状态胶囊语义色：`success`（正常/通过/已完成）、`warning`（待审核/低额度/慢任务）、`danger`（失败/异常/冻结）、`neutral`（草稿/归档/元数据）。
  - 表格数字统一使用等宽数字（`font-variant-numeric: tabular-nums`），金额与点数/配额单位显式区分。

---

## 4. 后端能力补齐与接口契约

结合现有 NestJS 模块（`src/modules/*`），需要同步演进以下后端接口与机制：

### 4.1 通用列表与计数契约
- **统一响应结构**（渐进迁移现有接口）：
  ```json
  {
    "items": [],
    "page": 1,
    "pageSize": 20,
    "total": 0,
    "hasMore": false,
    "counts": {
      "all": 18,
      "active": 18,
      "suspended": 0
    }
  }
  ```
- **硬性约束**：默认 `pageSize = 20`，上限 `100`；排序字段在后端 Service 使用 `allowlist` 校验；分页与 `counts` 必须严格套用 `tenantScopedQuery` / `appId` 作用域。

### 4.2 工作台待办与趋势（`src/modules/dashboard/`）
- 扩展 `GET /admin/v1/dashboard`（或拆分 `/summary`、`/trends`）：
  - **待办聚合（Todos）**：按当前角色与租户范围统计（如：待处理工单、失败异步任务、近 24h AI 失败调用、低额度/即将到期租户、Webhook 连续失败端点）。
  - **7 天趋势（Trends）**：按日返回订单收入 / AI 调用量 / 模型成本估算 / 失败率（支持按时区聚合或 `DailyMetric` 预聚合）。
  - **近期异常流（Recent Exceptions）**：返回最近 N 条失败任务/AI 错误摘要，带跳转目标与 `requestId`。

### 4.3 租户全貌与生命周期状态机（`src/modules/tenancy/`）
- 新增 `GET /admin/v1/tenants/:id/overview`（受 `assertTenantScopedAccess` 保护）：聚合租户基础信息、成员统计、当前有效订阅、配额使用率、近期订单与最近审计摘要（避免前端 N+1 并发请求）。
- 明确状态转换接口：`POST /admin/v1/tenants/:id/suspend`（冻结）、`POST /restore`（恢复）、`POST /archive`（注销），均强制要求填写 `reason`、写入审计日志，并在冻结/注销时递增相关成员 `authVersion` 使现有会话立即失效。

### 4.4 AI 监控、草稿试跑与 RAG 调试（`src/modules/ai-center/`, `src/modules/knowledge/`）
- **AI 监控与账务对账**：增加 `GET /admin/v1/ai/monitor/summary`，基于 `ai_call_logs` 与 `usage_ledger` 统计成功率、超时率、Fallback 命中率与“调用失败但未回滚/待核对”异常列表。
- **Prompt 草稿试跑**：`POST /admin/v1/ai/prompts/:id/test-run`，接收未保存的草稿模板 + 测试变量，在服务端执行变量校验并走受控测试路由，日志默认脱敏。
- **RAG 草稿参数召回测试**：`POST /admin/v1/knowledge-bases/:id/debug-query`，支持传入临时 `topK`、`scoreThreshold`、`chunkSize` 预览（不落库配置），返回命中文本片段、相似度分数与来源文件/Chunk ID。

### 4.5 通用模块注册中心（Module Registry）与工单样例
- **Module Registry（`src/common/modules/`）**：
  - 静态声明内置模块清单：`id`、`name`、`version`、`category`（`core` | `ai` | `business`）、`dependencies`、`menuKeys`、`permissions`、`defaultEnabled`。
  - 支持平台级启用状态（结合 `OPENMOLE_PROFILE`）与 App/Tenant 级开关；停用模块时隐藏对应 `/auth/menus` 入口，并在 Guard 层拦截对应模块 API（返回明确业务错误码），同时保留数据库历史数据。
- **支持工单模块（`src/modules/support/`）**：
  - 数据模型：`SupportTicket`（`appId`, 非空 `tenantId`, `creatorMembershipId`, `assigneeMembershipId?`, `title`, `description`, `priority`, `status`, `resolvedAt`）+ `SupportComment`。
  - 状态机：`open` -> `in_progress` -> `resolved` -> `closed`（`reopen` 需单独权限）。
  - 全链路验证：用于证明 OpenMole 在 `OPENMOLE_PROFILE=core`（无 AI 依赖）下仍能完整支持通用 SaaS 业务模块接入与跨租户隔离。

---

## 5. 分阶段实施路线图（可直接用于并行开发）

### 阶段 1：交互外壳与工作台升级（基础已落地，继续深化）
- **前端**：
  - 已升级 `AdminShell`（面包屑 + `Ctrl K` 命令面板 + 窄屏抽屉优化）。
  - 已接入 `HeroBanner`、`StatusTabs`，并把 `OverviewPage` 升级为“待办 + 趋势 + 近期异常 + 健康状态”四象限布局。
  - 已将 `Tenants` 页面改造为“Hero + 可点击 KPI + 分段 Tab + `?id=` 多 Tab 详情抽屉 + 底部危险操作区”的**标杆样板页**。
- **后端**：
  - 扩展 `dashboard` 待办与异常摘要接口、统一 `tenants` 分页与状态计数接口、新增 `tenants/:id/overview` 与冻结/恢复接口。
- **验收标准**：`npm run verify` 全绿；浏览器实测切换租户上下文无缓存残留，URL 带 `?id=` 刷新直达抽屉，跨租户访问租户 B 详情稳定返回 403/404。

### 阶段 2：通用模块注册中心与工单样例（已完成）
- **后端**：已实现静态 `ModuleRegistry` 与 App/Tenant 模块开关；已新增 `support` 工单模块（Prisma 迁移 + CRUD + 状态机 + 权限 + 审计 + 跨租户隔离测试）。
- **前端**：已新增 `modules/support/SupportPage.tsx`，接入分段状态 Tab、优先级筛选、工单详情与评论时间线；侧栏按已启用模块动态过滤。
- **验收标准**：在 `OPENMOLE_PROFILE=core` 下独立启动并完成工单创建、分配、回复、解决、关闭全流程；停用工单模块后菜单消失且 API 拒绝访问，重新启用后数据完整保留。

### 阶段 3：商业化校验与 AI/RAG 调试台闭环（主体已落地）
- **后端**：
  - `billing` 增加套餐变更影响检查接口、订单 CSV 导出与异常流水查询。
  - `ai-center` 与 `knowledge` 增加 `monitor/summary`、Prompt `test-run`、RAG 草稿 `debug-query` 与 Provider 连通性预检接口。
- **前端**：
  - `billing` 页面已完成套餐/权益编辑与现金/额度双口径展示；`PreSaveChecklist` 已用于模块和认证配置，定价保存前检查仍待补齐。
  - AI 页面已按服务商、监控、Prompt、Workflow、场景和 RAG 拆分为独立工作区。
- **验收标准**：无真实外部供应商密钥时可通过 mock/本地测试验证全部流程；定价保存前检查能正确拦截非法权益配置。

### 阶段 4：系统运维闭环与全量浏览器 E2E（主体已落地，真实外部联调待补）
- **后端 + 前端**：已接入站内通知中心、模板/投递日志、定时发布与归档取消、系统设置分块保存、操作级权限门控、审计详情与 CSV 导出；继续补完整运维告警、审计字段级 Diff 和真实邮件服务商联调。
- **验收标准**：现有 Playwright 已覆盖 Mock 演示、桌面与 390px 响应式、Workflow 焦点画布、AI 运维、知识上传、开发者中心与通知管理；后续继续扩展登录/上下文切换/权限拒绝态的真实后端浏览器回归。

---

## 6. 每次迭代的交付门槛（Definition of Done）

1. **安全不退化**：所有新增聚合/详情/导出/试跑接口必须经过 `JwtAuthGuard` + `PermissionGuard` + `tenantScopedQuery` / `assertTenantScopedAccess` 校验，并附带至少 2 个租户的隔离单测或 E2E 测试。
2. **代码不膨胀**：严禁继续向单一巨型组件堆砌代码；新增页面必须放在 `apps/admin-web/src/modules/<domain>/` 并复用 `shared/ui/` 组件。
3. **验证命令全过**：每次提交前必须通过 `npm run verify`（Prisma 生成 + ESLint + 单元测试 + 后端构建 + 前端构建），涉及迁移或启动变更的需同步通过 `docker compose config --quiet` 与 `npm run test:smoke`。
