# OpenMole 开发流程与页面规划

本文说明如何分阶段交付 OpenMole 通用化控制台。当前系统是多租户 AI SaaS 管理与运行底座的 Alpha 后期、可验证 Beta 基线。模块化单体、NestJS/Prisma、PostgreSQL、Redis/BullMQ、对象存储和 React/Vite 可以继续复用。

源码盘点、页面设计、权限规则和实施路线见 [`PROJECT_OVERVIEW.md`](PROJECT_OVERVIEW.md)。

## 1. 当前开发基线

目前已有登录/JWT、认证策略与会话、TOTP MFA、App/Tenant/平台 Membership/RBAC、审计记录、组织运营、订阅/额度、支付运营、FinOps、AI 路由与 Prompt、Workflow Studio、场景目录、Knowledge/RAG、API Key、Webhook、通知、备份和工单等主链路。管理前端已从单个 `App.tsx` 拆为 `layout`、`shared/ui`、`api` 和领域 modules，并启用页面级 lazy loading。

前端按 `/auth/menus` 显示入口，切换工作区时调用 `/auth/switch-context` 换取会话并清理旧查询缓存。订单、订阅、任务和审计使用服务端分页与筛选。`OPENMOLE_PROFILE=core` 可关闭 AI Center、Knowledge/RAG 与知识队列。类型化模块 registry、App/Tenant 模块启停和支持工单模块已经落地。

`npm run verify` 生成 Prisma Client，运行后端与管理端 lint、后端单测、管理端核心测试、Mock API 测试和两个生产构建；当前 514 项后端测试、34 项管理端核心测试、27 项 Mock 单测、18 项 Mock 浏览器测试、9 项真实后端 Playwright 测试均通过。本地仓库已配置 `full` 和 `core` 的 Compose 烟雾验证、Mock 浏览器回归、CodeQL 与依赖审查，推送后才会在 GitHub Actions 生效。部署基线包含 37 个 Prisma 迁移、五个健康容器和已通过的 `npm run test:smoke`。工作区 E2E 已覆盖平台运营/财务、App/租户隔离、成员角色、会话失效、操作权限、资质材料、公共知识文档、租户导出与审计导出，但全量读写动作矩阵仍应继续扩展。

## 2. 按可验收目标迭代

以下阶段 A 至 E 已完成基线，F 至 G 已覆盖主要产品链路，仍保留明确的生产化缺口。

### 阶段 A：安全边界和发布基线（已完成基线）

- 先增加失败用例，覆盖租户角色授予平台角色、同一用户在两个 Tenant 权限不同、App-only 空 Tenant、任意修改租户归属字段、旧 token 状态。
- 将已验证上下文、membership 状态和作用域解析放到业务授权 Guard 可依赖的认证流程中。缺少 Tenant 的租户流量默认拒绝。
- 建立平台主体与租户 membership 的明确区分。赋角色限制在同 Tenant 可委派角色，且不得超过操作者的授权上限。
- 给任务、审计与 Dashboard 加业务授权。任务 DTO 设置允许字段白名单，scope 和状态由服务端提供。
- 评估知识库解析按 URL 拉取文件的 SSRF 边界。只允许安全来源，逐个校验解析后的 IP 与重定向目标，保护私网及 metadata 地址。
- 定义退出、改密、用户/成员停用、撤权后旧 session 失效时间并实现撤销或版本校验。
- 固定部署配置，运行锁文件安装、Prisma 生成、API/web build、lint、类型检查、Compose 健康、迁移、seed 和登录。

验收：代表性权限 E2E 和跨租户读写矩阵通过。member 失效后旧 token 行为符合策略。干净 checkout 能按文档安装并在干净数据库完成启动；全量动作矩阵仍持续扩展。

### 阶段 B：上下文、菜单与会话闭环（已完成基线）

- 服务端根据当前有效 App/Tenant 返回分组菜单与权限。
- 管理端按服务器授权生成侧栏和路由。
- 上下文切换换取后端返回的 session，更新缓存空间、当前主体标识和页面查询。
- 登录错误、菜单空态、403/404、session 过期和刷新失败均有明确 UI。

验收：相同页面因角色而显示不同入口。构造直接 API 请求仍会得到服务端拒绝。切换 Tenant 后上一 Tenant 数据不会残留。

### 阶段 C：管理端基本组件和信息架构（已完成基线）

- 按 app、auth、layout、shared/ui 与业务 module 拆分 App.tsx。
- 为表格显式定义字段、格式、排序、筛选、动作和权限，不再猜列。
- 统一 FilterBar、分页表格、结果数、详情页/抽屉、危险操作、错误信息和加载/空状态。
- 小屏导航、键盘操作、焦点、可访问表单与 API requestId 错误追踪进入验收。

验收：列表只取请求页，页长有上限，排序字段服务端 allowlist。对每个资源分别检查加载、错误、空结果和分页。

### 阶段 D：平台与租户管理工作流（已完成基线）

- 完成 App/Tenant 详情，建立创建 App、创建 Tenant、初始化租户角色、绑定 Owner 的清晰流程。
- 完成 App、Tenant 和平台成员的绑定、改角色、禁用/恢复和会话撤销；邀请邮件与所有权交接流程仍待补。
- 完成用户、角色权限树、菜单权限、数据范围摘要、设置 scope 和审计详情。
- 把高风险动作变为服务端业务操作及允许状态迁移，避免通用表单直接修改内部字段。

验收：从平台建租户到成员自助进入 Tenant 工作区可走完。所有变更有 RBAC、上下文范围及可关联审计。

### 阶段 E：通用模块与非 AI 系统验收（已完成基线）

- 建有类型定义的静态模块 registry，由服务端 App/Tenant 模块状态启停。registry 声明模块标识、版本、分类、依赖、菜单、权限、默认状态和部署 profile 约束；配置 schema 与迁移元数据尚未纳入 registry。
- 提供无 AI/RAG 的基础 profile，默认关掉专用模块后仍能迁移、启动和运行身份、组织、RBAC、设置及审计工作流。
- 用“支持工单”作为真实样例接入 Module Registry、表、API、路由、菜单、权限、审计和 Tenant scope。
- 通过工单新增、分配、评论、状态流转和跨租户拒绝测试。
- 模块停用后隐藏菜单且服务端拒绝 API，保留数据。重新启用后恢复。验证升级/回滚不会影响其他 App/Tenant。

验收：关闭 AI 和 RAG 时可以正常部署通用管理端并独立启用工单模块。未给租户工单权限的角色无法经 API 操作。租户 A/B 数据分离通过 E2E。

### 阶段 F：计费、AI 与知识专业页面（主要链路完成）

- 计费要有 Plan/Entitlement/Order/Subscription/Payment 状态时间线、mock/真实 Provider 标识、幂等支付和额度账本对账。
- AI 要有 Provider/Model/Route 配置验证、超时/错误/fallback 策略、成本合同和脱敏。
- Prompt 要有变量校验、测试、版本 diff、审批发布和回滚。
- Knowledge/RAG 要有上传、文件解析、任务状态、chunk 来源、重建、检索测试和删除。
- Developer 要有 API Key 一次性明文、轮换和过期。Webhook 要有事件目录、测试签名、delivery 详情、退避和重试。

当前已覆盖支付渠道/退款/续费、Prompt 测试、Workflow Studio、场景目录、真实知识上传、RAG 工作台、来源引用和索引重建版本台账。真实外部支付/退款、可靠 AI streaming、Workflow 生产节点插件和 RAG 原子 staged 索引切换仍未完成。

验收：使用 mock Provider 的 E2E 不依赖真实供应商密钥，覆盖成功、失败、租户范围和审计。页面值始终与业务状态机一致。

### 阶段 G：运营、通知和生产观察（基线完成）

- 建工作台实时指标定义、时区、刷新时间和跳转详情。
- 做任务状态/失败详情、授权重试、通知中心及 Webhook 失败运维。
- 审计页具备差异、requestId、权限内查询和导出。
- 添加 traces/metrics、队列告警、备份恢复和迁移回滚演练。

当前已有通知/公告、认证策略与会话、对象存储、备份/校验/演练记录、FinOps 和运营总览。生产级 traces/metrics、队列告警、外部通知投递和实际恢复演练仍需持续验证。

验收：从指标能定位实体、任务、告警与审计。高风险数据恢复在预生产演练成功。

## 3. 每页和模块 Definition of Done

- 菜单、路由、页面和 API 授权一致，服务端始终独立校验 permission 与 App/Tenant scope。
- 列表 schema 显式声明字段、筛选、服务端分页、排序、空态、错误和加载状态。
- 表单用白名单 DTO。仅 UI 展示可编辑字段，服务端忽略并拒绝客户端提供的 owner、scope、内部状态和结果字段。
- 敏感变更使用业务状态机、影响说明、确认、操作者与 requestId 审计。数据保留和脱敏有合同。
- 有两 Tenant 代表数据的跨租户读写回归和桌面/窄屏键盘检查。

通用性来自共享的边界与交互合同。不同领域按业务风险实现自己的页面流程。

## 4. 本地检查入口

```bash
npm ci
npm run prisma:generate
npm run build
npm run lint
npx tsc --noEmit -p tsconfig.json
npm run admin:build
docker compose config --quiet
```

支付与知识 E2E 额外需要可写的本地 Postgres、Redis，对应迁移和 seed。运行前后端和 E2E 后，检查数据库差异及临时测试数据。新增安全或模块能力，需加入自动化回归，而不是仅以 lint/build 代替行为验证。

`npm run test:workspaces` 由 Compose CI 在独立项目中运行，覆盖负责人开户与事务回滚、工作区和数据范围、App/平台成员角色变化，以及成员停用/恢复后的旧会话失效。测试会创建临时应用、账号和租户，应使用可丢弃的测试项目。设置 `E2E_BASE_URL` 可直接请求隔离 API，此时不再要求 `COMPOSE_PROJECT_NAME`。

`npm run drill:restore` 使用隔离容器验证数据库和文件归档能否恢复。操作步骤与生产验收范围见 [恢复演练说明](BACKUP_RESTORE.md)。
