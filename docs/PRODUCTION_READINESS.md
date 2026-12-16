# OpenMole 生产就绪评估与通用 Admin 演进方案

更新日期：2026-12-16

## 1. 当前判断

OpenMole `v0.1.0-beta.0` 是一个功能覆盖较完整的可验证 Beta 基线，定位是开源、可定制的 AI SaaS 管理端。它适合作为二开底座、内部运营台和 AI Ops / FinOps 产品后台。

当前不能直接宣称达到生产级 v1.0。身份安全、租户隔离、账务幂等、备份校验、远程备份目标、账号生命周期、分布式 Workflow、通知投递和浏览器回归已经形成可靠基线；短信验证码、部分运营详情闭环、全量国际化、OpenTelemetry traces 与告警、生产规模恢复演练和真实外部服务联调仍需继续完成。

项目默认不依赖真实支付账户。内置 Mock Provider 用于完整演示订单、回调、钱包、退款和 FinOps 流程。Stripe、微信支付、支付宝等真实渠道属于面向具体业务的可选 Adapter，不阻塞开源管理端的功能完善。

2026-12-16 重新执行 `npm audit --omit=dev`，生产依赖报告为 0 个已知漏洞。
`bullmq` 与 `jsonwebtoken` 的 `semver` 依赖已限定到修复版本 7.8.6，CI
的 `verify` 任务也会执行生产依赖审计。依赖审计仍需纳入每次发布流程，
不能以一次通过代替持续监控。

完整依赖树仍有 3 个开发工具链中危告警，来自 `@nestjs/cli` 11 依赖链。
修复需要升级到 `@nestjs/cli` 12 主版本，应作为独立变更完成兼容性验证。

## 2. 已经形成的产品基础

| 能力域 | 当前状态 |
| --- | --- |
| 多租户控制面 | App、Tenant、平台员工、App 成员、租户成员和上下文切换已实现 |
| IAM 与 RBAC | 动态菜单、细粒度权限、角色委派限制、旧会话撤销、密码找回、邮箱验证、refresh token 轮换、OAuth/OIDC、TOTP MFA 和会话管理已实现 |
| AI Ops | Provider、模型、路由、Prompt 版本、场景目录、Workflow Studio、调用监控和错误分类已实现 |
| Workflow | Dry-run 与 Live DAG 执行、RAG、Prompt、LLM、条件分支、超时、重试、fallback、幂等与逐节点结果已实现 |
| RAG | 租户与公共知识库、文件与 Chunk、召回配置、在线调试、稳定来源引用、索引版本台账、完整性巡检和调用分析已实现 |
| FinOps | 财务总览、订单、订阅、支付渠道、供应商成本规则和毛利分析已实现；充值闭环当前为 Mock Provider |
| 钱包与定价 | 套餐扣点、充值包快照、钱包余额、预占、不可变流水、人工调账、充值入账与退款欠款记录已实现 |
| 运维 | 备份、只读校验、恢复演练、对象存储、公告、工单、审计、任务、依赖健康和 Prometheus 兼容指标已实现 |
| 安全 | SSRF 防护、secretRef 白名单、审计脱敏、可信代理、账务触发器、MFA 和 OAuth 浏览器绑定已实现 |
| 交付 | Docker Compose、37 个 Prisma migration、幂等 seed、部署 Smoke、Playwright E2E、工作区隔离 E2E 和 CI 工作流已具备 |

## 3. 通用型 Admin 的目标架构

通用管理端应分为五层，业务模块通过契约接入，避免持续修改核心壳层。

### 3.1 核心控制面

负责 App、Tenant、User、Membership、Role、Permission、Menu、Session、Audit 和 Module Registry。所有领域模块只能使用当前 App / Tenant 上下文，不允许页面自行拼接租户条件。

### 3.2 模块注册与契约

每个内置或第三方模块声明以下元数据。

- 模块 Key、名称、版本、分类和依赖。
- 默认启停状态与部署 profile。
- 权限码和菜单项。
- 配置 Schema、迁移版本和健康检查。
- API Adapter 标识与能力矩阵。

菜单、路由、权限和模块开关应由注册表共同决定，页面不应维护另一套硬编码授权逻辑。

### 3.3 领域模块

推荐保留以下边界。

- Identity and Access
- Tenancy and Application
- AI Operations
- Knowledge and RAG
- Billing and FinOps
- Notifications and Support
- System Operations

跨模块写操作通过服务接口或领域事件完成。支付、钱包、用量和订阅必须使用显式事务与幂等键。

### 3.4 外部适配器

支付、AI Provider、对象存储、邮件、短信、OAuth 和备份目标都应通过 Adapter 接入。

- Adapter 声明能力、配置 Schema 和健康检查。
- Secret 只保存引用，不返回明文。
- Mock、Sandbox、Live 三种模式必须显式标识。
- 外部错误统一转换为稳定错误码，原始正文只进入脱敏日志。

### 3.5 管理端体验层

管理端由统一 Admin Shell、页面模板、设计令牌和强类型 API Client 组成。页面只关注业务状态与操作，不直接处理认证、租户范围、主题和语言。

## 4. 功能完善路线

### P0 产品完整性

- 密码找回、邮箱验证、refresh token 轮换、TOTP MFA、OAuth/OIDC 登录和会话撤销已实现，仍需真实邮件、OAuth 服务商和 Authenticator 联调。
- Workflow Live 执行已进入 BullMQ Worker，支持取消、超时、重试、幂等和节点结果持久化；流式输出和断点恢复仍需继续完善。
- Redis 分布式限流已完成，生产默认 fail-closed，并保留显式 fail-open 降级策略。
- 增加 PostgreSQL 集成测试，覆盖钱包并发、退款并发、迁移回滚和真实触发器。
- 在 Prometheus 兼容 HTTP 与进程指标基础上接入 OpenTelemetry traces、业务指标和告警，覆盖 API、队列、Provider、支付回调和备份任务。
- 远程备份目标已完成 S3 兼容上传、HEAD 校验、受保护下载和远端保留清理；继续增加 SFTP、COS/OSS Adapter、自动恢复演练和目标库验证。
- 通知模板、投递日志、失败重试、阅读分析、安全 Markdown 预览和定时发布已实现；继续补充短信、企业微信等外部投递渠道。
- 通用保存视图、列偏好、服务端排序已实现；批量操作和剩余列表分页契约仍需统一。
- 完成剩余业务页面中英文覆盖和外部模块 Manifest 驱动路由。

### P1 通用 Admin 能力

- 将剩余业务页迁移到中英文词典，并补齐页面级操作权限门控。
- 提供完整 Mock 演示模式和独立演示数据包。
- 统一所有列表分页契约、错误结构、排序参数和详情深链。
- 提供通用批量操作、导入导出、保存视图和列偏好。
- 通知投递渠道、模板、重试和阅读分析已完成，继续补充更多外部渠道。
- API Key 轮换、Webhook 重放和事件订阅管理已实现，继续完善开发者沙箱。
- 增加配置版本、生效时间、审批单、回滚和变更差异。
- 支持插件清单、外部模块注册和配置 Schema 驱动表单。

### P2 平台化能力

- 多区域部署和数据驻留策略。
- SSO、SCIM、企业身份目录和组织级策略。
- 成本预算、异常消费检测和自动停服策略。
- 运营实验、Feature Flag、灰度发布和审计回放。
- 多语言插件包、主题包和品牌资源管理。
- SDK、OpenAPI 生成客户端和模块开发模板。

## 5. 页面与 UI 方案

### 5.1 Admin Shell

- 左侧可折叠分组导航，移动端切换为抽屉。
- 顶部统一提供工作区切换、全局命令搜索、通知、语言、主题和账号入口。
- 高风险配置页支持专注模式和保存前检查。
- 当前 App / Tenant 必须始终可见，切换后所有查询和表单同步刷新。

### 5.2 页面原型

| 原型 | 使用场景 | 必备元素 |
| --- | --- | --- |
| Overview | 总览与经营 | KPI、趋势、待办、异常、依赖健康、时间范围 |
| Resource List | 租户、用户、订单、模型 | 搜索、筛选、分页、保存视图、批量操作、导出 |
| Detail Drawer | 租户、订单、任务、工单 | 摘要、状态时间线、关联对象、危险操作确认 |
| Config Workspace | Pricing、RAG、认证、存储 | 分块表单、显式保存、保存前检查、变更预览 |
| Workflow Studio | DAG 编排 | 画布、节点库、Inspector、发布门禁、运行诊断 |
| Monitor | AI、任务、审计 | 多维筛选、P95、错误分类、下钻、脱敏详情 |
| Recovery | 租户、用户、备份 | 删除时间、保留期、恢复、二次确认 |

### 5.3 视觉与交互基线

- 设计令牌统一颜色、间距、圆角、阴影、状态和字体。
- 所有页面提供 loading、empty、error、retry、permission denied 和 stale 状态。
- 危险操作使用明确对象名称、影响范围和二次确认。
- 表格在 390px 下切换为卡片式信息布局，禁止整页横向溢出。
- 键盘焦点、aria-label、颜色对比和暗色模式纳入浏览器测试。
- 图表只表达可操作信息，不放置无业务含义的装饰统计。

## 6. 工程债清单

当前需要优先拆分或治理的文件如下。

- `apps/admin-web/src/styles.css`
- `apps/admin-web/src/api.ts`
- `src/modules/knowledge/knowledge.service.ts`
- `src/modules/ai-center/ai-center.service.ts`
- `src/modules/billing/billing.service.ts`
- `src/modules/auth/oauth.service.ts`
- `src/modules/usage/usage.service.ts`
- `apps/admin-web/src/modules/system/BackupsPage.tsx`
- `apps/admin-web/src/modules/tenancy/TenantsPage.tsx`
- `apps/admin-web/src/modules/ai/WorkflowStudioPage.tsx`

治理原则是先把稳定逻辑抽为纯函数、领域服务和共享 UI，再拆页面。不要为了行数直接复制代码。

## 7. 发布验收门槛

### 功能

- 两个 App、两个 Tenant、平台超管、平台运营、平台财务、App 管理员和租户管理员权限矩阵通过。
- 充值、套餐、用量、钱包、退款和成本统计形成可对账闭环。
- Workflow、RAG 和 Provider 故障均可稳定分类、释放预占并保留审计。

### 数据

- 全部 migration 可在空库和现有库执行。
- 钱包余额、预占、流水方程和历史账单不存在脏数据。
- 备份可回读、可校验、可恢复演练，恢复目标与正式库隔离。

### 安全

- 非可信来源不能伪造代理 IP。
- 所有 Secret 只保存引用，日志和审计无明文。
- MFA、OAuth、会话撤销和角色变化后的旧 Token 失效路径通过。
- SSRF、开放重定向、Webhook 重放和跨租户对象访问测试通过。

### 质量

- `npm run verify` 通过。
- Playwright 桌面与 390px 回归通过。
- Docker Compose 全部健康。
- Prisma migration status 为最新。
- Smoke 覆盖关键菜单和只读接口。
- 生产依赖无高危或明确记录例外。

## 8. 建议里程碑

| 里程碑 | 完成标准 |
| --- | --- |
| Alpha | 核心控制面可演示，租户隔离和账务基线通过 |
| Beta（当前 `v0.1.0-beta.0`） | 账号生命周期、队列 Worker、通知投递、通用列表能力、远程备份和 PostgreSQL 集成测试形成可验证闭环 |
| Release Candidate | 全量 i18n、Mock 演示、可观测性、性能基线、操作权限门控和剩余运营详情闭环完成 |
| v1.0 | 真实外部服务联调、恢复演练、压力测试、安全审查和发布文档全部通过 |
