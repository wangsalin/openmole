# 开发实施规格

## 1. 当前状态

本文记录当前后端实施基线。仓库已同时包含 NestJS API 与 `apps/admin-web` 管理端。页面和生产能力的现状、剩余缺口及通用管理台路线以 [`PROJECT_OVERVIEW.md`](PROJECT_OVERVIEW.md) 为准。当前代码已有以下后端能力：

- `docker-compose.yml`：PostgreSQL、Redis、MinIO、API、Admin 五个服务；基础设施端口默认不发布到宿主机，健康检查和部署 smoke 已覆盖
- `prisma/schema.prisma`：身份、会话、租户、RBAC、计费、AI、RAG、工单、通知、备份等核心表模型，迁移目录与 schema 保持同步
- `prisma/seed.ts`：默认 App、超级管理员、平台运营/财务角色、基础权限、动态菜单和通用模块配置
- `src/modules/*`：按业务域拆分的 NestJS 模块
- `/docs`：Swagger API 文档入口
- `JwtStrategy` 与 `UserSession`：校验用户、会话、`authVersion`、当前 App/Tenant、membership、角色和生命周期；停用、撤权及上下文变化可使旧会话失效
- 开放 API Key：在配额预占和业务调用前校验 Key、scope、App/Tenant 生命周期和模块开关；Webhook、支付、AI Provider 与 Embedding 的 secretRef 按命名空间隔离
- `TenantContextInterceptor` 与 `PermissionGuard`：按可信 JWT/activeContext、membership 和受限请求头解析当前作用域。`PermissionGuard` 在 Guard 阶段独立解析上下文并校验权限点
- `PermissionGuard` + `@RequirePermissions()`：管理端主链路已接入权限点；App、Tenant、平台角色和角色委派边界有自动化测试
- `AuditInterceptor`：管理端/租户端写操作会自动记录审计日志
- 核心接口已补 DTO 校验：应用、租户、用户、角色权限、支付、认证策略、备份、对象存储和系统配置
- 登录后可调用 `/auth/contexts` 和 `/auth/menus` 获取上下文候选及菜单数据；前端按服务端菜单显示入口，切换上下文时调用 `/auth/switch-context` 并清理旧工作区查询缓存
- `/auth/switch-context` 校验 active membership、App/Tenant 生命周期及平台角色范围，Tenant-only 用户不能切换到 App 全域上下文
- 已提供类型化模块 registry、`OPENMOLE_PROFILE=core/full`、App/Tenant 模块启停和 `MODULE_DISABLED` 服务端拒绝；核心、计费、AI、知识、开发者和支持工单均登记在 registry
- 知识远程抓取、AI Provider、Webhook 和对象存储探测统一使用 SSRF 防护：解析后地址限制、DNS 固定、逐跳重定向校验、超时及响应大小限制
- 租户、App 和平台成员管理均已具备列表、绑定用户、改角色、停用/恢复及会话撤销；支持工单模块已有完整生命周期和 Tenant scope 测试
- 租户角色模板已具备基础闭环：可查询可用角色、为租户初始化默认角色
- 创建租户默认会初始化租户角色；传入 `owner` 时会自动创建/绑定负责人为 `tenant_owner`

## 2. 模块边界

| 模块 | 职责 |
|---|---|
| `auth` | 登录、JWT、当前用户 |
| `identity` | 用户账号 |
| `app-center` | 应用管理 |
| `tenancy` | 租户管理、审核、禁用 |
| `permission` | 角色、权限、授权 |
| `billing` | 功能、套餐、订阅、订单、支付流水入口 |
| `usage` | 用量流水、额度桶、权益校验 |
| `ai-center` | 服务商、模型、路由、Prompt、调用日志 |
| `knowledge` | 文件、知识库、解析任务、RAG 查询入口 |
| `developer` | API Key、Webhook |
| `tasks` | 异步任务记录 |
| `audit` | 审计日志 |
| `system` | 设置、字典 |
| `dashboard` | 汇总统计 |

## 3. 必须持续保持的安全边界

### 3.1 租户上下文

所有非平台级业务查询必须绑定：

```text
app_id
tenant_id
```

`tenant_id` 不能直接相信前端传值。当前实现从以下可信来源解析并校验：

1. JWT 中当前 membership
2. API Key 绑定的 app/tenant
3. 平台管理员显式切换的 app/tenant

`JwtStrategy` 校验 `UserSession` 与 activeContext，`PermissionGuard` 重新解析角色作用域，service 再对目标资源执行 App/Tenant 归属校验。请求头只作为已验证会话上下文的选择提示。新增资源端点仍必须加入跨租户对象 ID 和生命周期回归。

现有上下文候选入口：

```text
x-app-id / x-tenant-id 请求头
activeContext
第一个 membership
```

### 3.2 权限判断

接口权限采用：

```text
module.resource.action
```

示例：

```text
tenant.read
tenant.create
billing.order.read
ai.prompt.publish
knowledge.file.upload
knowledge.file.retry
knowledge.file.delete
```

当前项目已使用下列权限机制：

- `@RequirePermissions(...)` 装饰器
- `PermissionGuard`
- 菜单权限和按钮权限数据种子
- 数据范围过滤器

平台超级管理员拥有全局上下文；`platform_operator` 和 `platform_finance` 只获得平台员工菜单与动作权限，不能管理平台成员或授予平台角色。Tenant 管理员只能在当前 Tenant 的可委派角色范围内操作。

### 3.3 审计日志

这些动作必须写入 `audit_logs`：

- 登录失败和敏感登录异常
- 登录成功
- 租户/App 上下文切换成功或失败
- 权限拒绝
- 创建、更新、禁用 App
- 租户审核、禁用、套餐变更
- 角色和权限变更
- 租户、App、平台成员新增、改角色、停用和恢复
- 认证策略、TOTP MFA 绑定/验证/恢复码、会话撤销、备份、对象存储和模块启停变更
- API Key 创建、禁用
- Prompt 发布和回滚
- 支付回调处理

## 4. API 分层

| 前缀 | 用途 |
|---|---|
| `/auth` | 登录和当前用户 |
| `/admin/v1` | 平台/管理端 API |
| `/tenant/v1` | 租户自服务 API |
| `/open/v1` | 用户端或外部开放 API |
| `/payment/webhook/*` | 支付回调 |

## 5. 数据库实现策略

第一版使用共享数据库、共享表：

```text
PostgreSQL public schema
业务表 app_id + tenant_id 隔离
平台级数据 tenant_id = null
```

后续数据量上来后再拆：

- 热日志表分区
- 向量数据迁移到专用向量库
- 大客户迁移独立 schema 或独立库

## 6. AI Gateway 补全点

当前 `/open/v1/ai/chat` 和 `/open/v1/ai/generate` 已实现：

1. API Key scope 鉴权和 OpenAI-compatible Provider Adapter
2. 原子配额预占、失败补偿和 `usage_ledger` 记账
3. `ai_model_routes -> ai_models -> ai_providers` 路由解析
4. Prompt 变量渲染、版本发布、dry-run/live 测试和调用日志
5. Token、输入/输出成本、P95、错误脱敏及调用/usage 对账
6. Provider、Webhook 和远程文件的统一 SSRF 防护

生产化仍需补充可靠 fallback、streaming、供应商限流/超时策略和多供应商故障演练。

## 7. RAG 补全点

当前 `knowledge` 模块已实现文本/PDF/DOCX 解析 Worker、Chunk 切分、Embedding、pgvector 检索、RAG 参数分层配置、在线召回测试、稳定 `citations` 来源引用、索引重建版本台账、文件/Chunk/媒体资产查看、完整性巡检、公共知识库与文档版本发布、命中分析和知识调用分析。

产品化仍需补充旧版 `.doc` 解析、原子 staged 索引切换、独立公共知识附件、超大文件隔离和真实数据量性能认证。

## 8. 支付补全点

当前已实现支付渠道配置与自检、回调 HMAC 验签和幂等、订单状态更新、订阅开通/续费/自动续费、整单人工退款、配额关闭、退款事件、FinOps 成本规则和财务总览。

OpenMole 默认以 Mock Provider 作为开源演示和测试实现。真实 Stripe/微信/支付宝会话与退款 API 属于使用方按业务需求接入的可选 Adapter。接入前仍需补齐自动续费调度、退款对账、支付异常告警及外部 Provider 沙箱验收。

## 9. 后续开发顺序

当前安全与通用模块基线已完成，下一步按以下顺序推进：

1. 保持新增页面的操作级权限门控、完成全量中英文覆盖和短信验证码认证闭环（邮箱/手机号标识登录与主要页面门控已落地）
2. 完善 AI streaming、Prompt 上下文策略的运行时注入与预算执行、供应商原生协议和 Workflow 节点插件
3. 补齐 RAG 原子 staged 索引切换、独立公共知识附件和旧版 `.doc` 策略
4. 扩展 Playwright 浏览器级 E2E，覆盖登录、上下文切换、回收站、退款和每个写操作权限矩阵
5. 统一剩余列表分页 envelope，并将运营监控中的大范围聚合迁移到数据库聚合
6. 拆分大页面、`api.ts` 和 `styles.css`，优化前端分包体积
7. 完成 SFTP/COS/OSS Adapter、自动恢复演练、OpenTelemetry、队列告警和迁移回滚验收
8. 持续扩展 App/平台角色、跨租户对象 ID、真实外部服务沙箱和故障恢复验证

真实支付、短信和特定对象存储服务商按具体部署需求进入独立 Adapter 沙箱验收，不作为开源管理端默认功能的前置条件。
