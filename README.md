# OpenMole — 开源、可定制的 AI SaaS 管理端

<div align="left">

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/wangsalin/openmole/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wangsalin/openmole/actions/workflows/ci.yml)
[![Framework](https://img.shields.io/badge/Framework-NestJS_11-E0234E.svg)](https://nestjs.com/)
[![Language](https://img.shields.io/badge/Language-TypeScript_5-3178C6.svg)](https://www.typescriptlang.org/)
[![Database](https://img.shields.io/badge/Database-PostgreSQL_pgvector-336791.svg)](https://github.com/pgvector/pgvector)
[![ORM](https://img.shields.io/badge/ORM-Prisma-2D3748.svg)](https://www.prisma.io/)
[![Queue](https://img.shields.io/badge/Queue-Redis_BullMQ-DC382D.svg)](https://bullmq.io/)
[![LLMs.txt](https://img.shields.io/badge/LLMs.txt-supported-brightgreen.svg)](llms.txt)
[![Release](https://img.shields.io/github/v/release/wangsalin/openmole?include_prereleases)](https://github.com/wangsalin/openmole/releases)

</div>

> **English TL;DR**: **OpenMole** is an open-source, customizable AI SaaS administration platform. It combines multi-tenant App/Tenant control, scoped RBAC, AI Ops, PromptOps, Workflow Studio, vector RAG, FinOps, API keys, signed webhooks, notifications, support, backup and audit. Teams can adapt modules, branding, menus, roles and external adapters to their own product requirements.

## Start Here

- [Contributing guide](CONTRIBUTING.md) — choose a docs, Mock frontend, Docker, or backend development path.
- [Roadmap](ROADMAP.md) — current release priorities and Good First Issue tracks.
- [Documentation index](docs/README.md) — architecture, API, operations, UI, and maintainer guides.
- [Support](SUPPORT.md) — where to ask questions and report bugs.
- [Security policy](SECURITY.md) — private vulnerability reporting and security boundaries.
- [Discussions](https://github.com/wangsalin/openmole/discussions) — questions, ideas, integrations, and community projects.
- [Good first issues](https://github.com/wangsalin/openmole/issues?q=is%3Aissue%20state%3Aopen%20label%3A%22good%20first%20issue%22), [Issues](https://github.com/wangsalin/openmole/issues), and [Releases](https://github.com/wangsalin/openmole/releases).

---

## 🏛️ 目标系统架构图 (Target Architecture)

The diagram shows the implemented system boundaries. Tenant, App, and platform
scope enforcement is covered by unit, workspace E2E, and deployment smoke tests.

```mermaid
flowchart TD
    Client[Web 控制台 / 移动端 / 开发者 API] --> Gateway[API 层: 身份认证 + RBAC 授权 + 租户上下文 + 速率限制]

    subgraph ControlPlane [控制面 (Control Plane)]
        Auth[认证与用户权限]
        Tenants[多租户与成员管理]
        Billing[订阅套餐与配额账本]
        Audit[敏感操作全链路审计日志]
    end

    subgraph RuntimePlane [运行面 (Runtime Plane)]
        AiRouter[AI 统一路由: OpenAI / DeepSeek / MiniMax]
        PromptOps[提示词模板编译与版本化管理]
        RAG[知识库解析: PDF/DOCX -> pgvector 向量检索]
    end

    subgraph DataPlane [数据与异步面 (Data & Queue)]
        DB[(PostgreSQL + pgvector)]
        Redis[(Redis 缓存)]
        Queue[BullMQ 异步队列: 文件分块嵌入 & Webhook 签名重试]
        S3[MinIO / S3 兼容对象存储]
    end

    Gateway --> ControlPlane
    Gateway --> RuntimePlane
    ControlPlane --> DataPlane
    RuntimePlane --> DataPlane
```

---

## OpenMole Overview
OpenMole is an open-source, customizable administration platform for
multi-tenant AI SaaS products. It ships a complete control plane for auth, RBAC,
tenant isolation, billing, AI gateway, PromptOps, Workflow, RAG, API keys,
webhooks, usage tracking, operations and audit logs.

The product is intentionally adaptable. Teams can choose `core` or `full`
profiles, enable modules per App or Tenant, replace branding and localization,
define their own roles and permissions, and connect external services through
adapters. The included mock payment provider makes billing and wallet workflows
demonstrable without requiring a commercial payment account. Real payment
providers remain optional extensions.

> Status: beta baseline (`v0.1.0-beta.0`). Core control-plane, AI Ops,
> RAG, FinOps, operations, and deployment loops are usable for development and
> evaluation; production hardening and external-service integration are still
> in progress.

Project overview:

```text
docs/PROJECT_OVERVIEW.md
```

This repository implements the multi-tenant AI SaaS control-plane requirements
described in the product and architecture documentation. See the
[documentation index](docs/README.md) for the current design and release
status.

## What It Is

OpenMole is a modular monolith administration platform for building
customizable SaaS control planes and AI runtime gateways. It includes a typed
built-in module registry, an AI-free `core` deployment profile, support tickets
as a non-AI business module example, runtime branding, and an isolated Mock
demo mode:

- Control plane: apps, tenants, users, roles, permissions, plans, AI routes,
  prompts, knowledge bases, settings, and audit logs.
- Runtime plane: Open API authentication, AI calls, RAG queries, quota checks,
  usage ledgers, and webhook delivery.
- Data plane: subscriptions, orders, payment transactions, AI call logs,
  knowledge chunks, vector search, tasks, and audit history.

## Key Features

- Multi-tenant App and Tenant context with server-side scope enforcement.
- JWT auth with `authVersion` session revocation, email-or-phone identifier
  login, context/menu/operation-permission APIs, and scoped RBAC permissions.
- Built-in platform super-admin, operator, and finance roles, plus App member
  management with session revocation after role or status changes.
- Configurable password/lockout/session policy, active-session management, and
  OAuth2/OIDC login for GitHub and Google with PKCE, state, nonce, and
  browser-bound one-time exchange codes.
- Optional or required TOTP multi-factor authentication with encrypted secrets,
  one-time recovery-code hashes, forced enrollment, replay-safe challenges,
  session issuance only after MFA succeeds, and self-service personal security.
- Session inventory separates active, stale, revoked, and expired credentials.
  Open API keys fail closed when their App or Tenant is inactive or when the
  target module is disabled.
- Apps, tenants, users, roles, permissions, settings, tasks, support tickets,
  tenant verification with protected image/PDF material upload and preview,
  recovery queues, permission-gated tenant JSON export with field allowlists
  and bounded sections, announcements, audit logs, and service health.
- Billing primitives: features, plans, plan entitlements, orders,
  subscriptions, payment webhook verification, and quota buckets.
- Finance overview, order filtering and pagination, order detail, payment
  transactions, payment-channel checks, refunds, subscription renewal, and
  formula-safe CSV export.
- Versioned AI provider cost rules with provider/model/modality cost summaries,
  workflow and route/prompt attribution, cost-share breakdowns, failed sunk
  cost, explicit unspecified-currency semantics, and usage reconciliation.
- Usage and entitlement checks for metered features.
- AI provider/model/route management with OpenAI-compatible calls.
- AI Provider and embedding endpoints use SSRF-safe fetching, provider-scoped
  secret references, response-size limits, and HTTPS by default.
- Prompt workbench with role-aware content preview, safe `{{variable}}`
  highlighting and schema checks, version history/diff, rollback-with-confirm,
  publishing, category/tag/scenario metadata, validated context-policy
  configuration, and dry-run/live testing.
- AI call monitor with server-side provider/model/route/prompt/source/tenant
  filters, P95 and usage reconciliation, redacted error classification, and a
  diagnostic timeline.
- Workflow Studio with DAG validation, draft/published snapshots, version diff,
  rollback, three built-in templates, single-node dry-run/live testing,
  deterministic graph dry-run, and controlled live execution with idempotent
  quota/wallet reservation, retries, Provider fallback, branch skipping, and
  per-node persistence.
- AI scenario catalog with Prompt, Workflow, and native driver bindings.
- Knowledge bases, PDF/DOCX parsing, pgvector indexing, RAG configuration and
  recall testing, multi-file batch upload with partial success, file/chunk
  inspection, integrity checks, public knowledge bases, and knowledge usage
  analytics.
- Developer API keys, scopes, signed webhooks, delivery logs, and retry, with
  a shared catalog accessible to either API-key or Webhook readers.
- Notification and announcement center with templates, delivery retries,
  scheduled publication, safe Markdown preview, and archive-time delivery
  cancellation; local or S3-compatible remote backup policy/records/restore
  drills,
  object-storage configuration, site branding, and a persisted default-locale
  setting. A complete bilingual UI translation layer is still pending.
- Recursive audit redaction, namespaced Webhook/payment secret references,
  backup archive path/link validation, and a 7/30-day operations dashboard with
  today revenue, AI cost, workflow success rate, actionable operational todos,
  and role-filtered actions.
- Docker deployment smoke tests plus workspace E2E for tenant enrollment, App
  and platform staff roles, context switching, session lifecycle, finance, AI
  Ops, RAG, and operational modules.

## Stack

- NestJS + TypeScript
- PostgreSQL + Prisma
- Redis + BullMQ
- MinIO-compatible object storage
- Modular monolith architecture

## Prerequisites

- Node.js 22 and npm 10 or newer for host development and verification.
- Docker Desktop or Docker Engine with Compose v2 for container workflows.
- Git and a supported modern shell. The documented commands work in PowerShell
  and POSIX shells.

## Run the API on the Host

```powershell
Copy-Item .env.example .env
npm ci
npm run prisma:generate
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --wait postgres redis minio
npm run prisma:migrate
npm run prisma:seed
npm run start:dev
```

The default Compose configuration keeps PostgreSQL, Redis, and MinIO private
on the Compose network and does not publish their ports to the host.
`docker-compose.dev.yml` is the development override that publishes
PostgreSQL, Redis, MinIO, and the MinIO console only on `127.0.0.1`. Use the
default Compose file alone when running the full stack in containers.

## Docker Deployment

The Compose stack builds the NestJS API and React admin console, then runs them
with PostgreSQL/pgvector, Redis, and MinIO. Copy `.env.example` to `.env`, set a
unique `JWT_SECRET` and deployment credentials, then run:

```powershell
docker compose up -d --build --wait
docker compose exec -T api npm run prisma:seed
```

The admin console is available at `http://localhost:18080`, the API at
`http://localhost:3000`, and Swagger at `http://localhost:3000/docs`. Only the
admin console and API are published on the host. PostgreSQL, Redis, and MinIO
remain on the Compose network. The API applies committed Prisma migrations
before it starts. Run the seed once after the first deployment to create the
default app, roles, permissions, and administrator. Set
`DEFAULT_SUPER_ADMIN_EMAIL` and `DEFAULT_SUPER_ADMIN_PASSWORD` before seeding.
For a new production administrator, use a non-default password with at least
12 characters and at most 72 UTF-8 bytes. Running the seed again preserves the
existing password. The API requires a random JWT secret of at least 32 bytes in
production.

Set `OPENMOLE_PROFILE=core` to start the standard admin without AI Center,
Knowledge/RAG or the knowledge worker. `full` is the default. Both configurations
use the same database and keep PostgreSQL, Redis and MinIO health checks.

Compose connects the API to the `postgres`, `redis`, and `minio` services using
their internal DNS names. To override the API database URL, set
`COMPOSE_DATABASE_URL` to a URL reachable from the API container. The regular
`DATABASE_URL` in `.env.example` is for running the API directly on the host.
If the database user or password contains special URL characters, set
`COMPOSE_DATABASE_URL` with percent-encoded credentials.
The example values are for local evaluation and require replacement before
shared or production deployment.

The admin Nginx server serves the built single-page app and proxies API paths
to the API container. Set `VITE_API_BASE_URL` at image build time only when the
browser should call a separately hosted API. In that case, configure
`CORS_ORIGINS` with the admin console's exact origin.

`npm run docker:up` also starts the full stack and waits for service health
checks. Compose pins a Chainguard MinIO image by digest. The following scripts
start a separate API process on the host. Run them with host-accessible test
dependencies after applying migrations and seeding the test database.

```bash
npm run test:knowledge
npm run test:payment
```

Admin web:

```bash
npm run admin:dev
```

This serves the development console at `http://localhost:5173`.

The admin console is located in `apps/admin-web`. Vite proxies `/auth`,
`/admin`, `/tenant`, `/open`, `/payment`, and `/health` to
`http://127.0.0.1:3000` during local development and preview. To use another
API port, copy `apps/admin-web/.env.example` to `apps/admin-web/.env.local` and
set `API_PROXY_TARGET`, or set it in the shell before starting Vite.

For example, when the API uses port `3200`, set the matching proxy target in
PowerShell:

```powershell
$env:API_PROXY_TARGET = 'http://127.0.0.1:3200'
npm run admin:dev
```

With `VITE_API_BASE_URL` empty, the browser client sends same-origin API
requests. For a separately hosted frontend, configure `VITE_API_BASE_URL` at
build time and add the frontend origin to `CORS_ORIGINS`.

If Windows blocks npm cache or dependency scripts, use:

```bash
npm ci --cache .npm-cache --ignore-scripts
npm run prisma:generate
```

Install dependencies from the repository root because the backend and admin
console share npm workspaces and one lockfile. Generate the Prisma client before
building the backend.

If port `3000` is already used locally, run with another port:

```powershell
$env:PORT = '3200'
npm run start:dev
```

Then open:

```text
http://localhost:3200/docs
```

Start the admin console in a separate terminal with its matching proxy target:

```powershell
$env:API_PROXY_TARGET = 'http://127.0.0.1:3200'
npm run admin:dev
```

The local API docs use port `3000` by default. If `PORT` is set to `3200`, use
that port instead:

```text
http://localhost:3200/docs
```

Health check:

```text
GET http://localhost:3000/health
```

When `PORT` is set to `3200`, the health endpoint uses port `3200`.

Every response includes `x-request-id`. Error responses use the stable shape
`requestId/code/message/details/statusCode/timestamp/path`, which makes UI
error handling and log correlation predictable.

HTTP access logs are emitted as single-line JSON and audit events include the
same `requestId` in metadata, so an API response can be traced through logs and
audit history.

Set `CORS_ORIGINS` to a comma-separated allowlist before exposing the API to a
shared environment. Leave it empty for local development.

`BODY_LIMIT` defaults to `1mb`. Login, Open API, RAG, MFA, and payment webhook
endpoints use Redis-backed fixed-window rate limits when running in Docker
Compose. `RATE_LIMIT_BACKEND=auto` uses local memory in development and Redis in
production. The production default `RATE_LIMIT_FAILURE_MODE=closed` returns
503 when Redis cannot enforce a limit. Set it to `open` only when a deliberately
degraded per-instance bucket is preferable to rejecting the request. API
responses expose `x-ratelimit-*` headers. `TRUST_PROXY` is disabled for direct
API access. Set it to the loopback address, CIDR, hop count, or named range of
your reverse proxy so Express derives `request.ip` from trusted forwarding
headers. Docker Compose defaults it to the fixed admin Nginx proxy address
`172.30.0.10`.

Development flow and UI plan:

```text
docs/DEVELOPMENT_WORKFLOW.md
```

Open-source note: do not commit `.env`, real API keys, payment secrets, object
storage credentials, JWT production secrets, or webhook secrets. Use
`.env.example` and `secretRef: env:...` placeholders only.

Local seeded admin:

```text
admin@example.com
ChangeMe123!
```

These are development-only credentials. Do not seed them into a shared or
production environment.

Auth endpoints include login, current user, context/menu responses, context
switching, operation permissions, logout, and password change. `POST /auth/login`
accepts either `identifier` (email or phone) or the legacy `email` field. JWT validation checks the user's
`authVersion`, App/Tenant lifecycle, and the active membership before
authorization:

```text
POST /auth/login
GET  /auth/me
GET  /auth/contexts
GET  /auth/menus
GET  /auth/permissions
POST /auth/switch-context
POST /auth/logout
POST /auth/change-password
```

Useful first checks from PowerShell:

```powershell
$session = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/auth/login' -ContentType 'application/json' -Body '{"email":"admin@example.com","password":"ChangeMe123!"}'
Invoke-RestMethod -Uri 'http://localhost:3000/auth/menus' -Headers @{ Authorization = "Bearer $($session.accessToken)" }
```

Tenant member management endpoints:

```text
GET   /admin/v1/tenants/:id/roles
POST  /admin/v1/tenants/:id/initialize-roles
GET   /admin/v1/tenants/:id/members
POST  /admin/v1/tenants/:id/members
PATCH /admin/v1/tenants/:id/members/:membershipId
POST  /admin/v1/tenants/:id/members/:membershipId/disable
```

Creating a tenant can also initialize roles and bind an owner in one request by
passing `initializeRoles` and `owner`.

Billing and usage endpoints now cover the first subscription loop:

```text
POST /admin/v1/features
POST /admin/v1/plans
POST /admin/v1/plans/:id/features
POST /admin/v1/subscriptions/open
POST /admin/v1/usage/entitlements/check
POST /admin/v1/usage/ledger
```

Opening a subscription updates the tenant plan status and creates quota buckets
for metered plan features. Recording usage increments the matching active quota
bucket, so entitlement checks can reject over-limit requests.
Payment callbacks are available at `POST /payment/webhook/:provider`. In
production they require `PAYMENT_WEBHOOK_SECRET` or a provider-specific
`PAYMENT_<PROVIDER>_WEBHOOK_SECRET` and a valid `x-payment-signature` HMAC.
Payment, order status, subscription and quota writes share a transaction.
Callbacks accept optional `providerEventId` and `currency`; provider event IDs
are unique per App/provider, and the signature binds both fields. Repeated
successful callbacks keep the original entitlement. Tenant order APIs derive `appId` and
`tenantId` from the logged-in tenant context; clients only submit the selected
plan and optional currency, while the amount is calculated from the plan price.
Run `npm run test:payment` after migrations and seed data are applied to verify
invalid signature rejection, paid-order state transition, automatic subscription
opening, quota creation, duplicate callback idempotency, and cross-tenant order
access rejection.

Open AI runtime endpoints are wired to API keys and quota accounting:

```text
POST /open/v1/ai/chat
POST /open/v1/ai/generate
```

Use a tenant-bound key from `POST /admin/v1/developer/api-keys` as `x-api-key`
or `Authorization: Bearer <apiKey>`. The runtime resolves `AiModelRoute` to an
OpenAI-compatible provider, calls `<baseUrl>/chat/completions`, writes
`ai_call_logs`, and records usage after success. Configure provider secrets with
an allowlisted environment reference such as
`secretRef: "env:OPENAI_API_KEY"`. Provider and embedding URLs must use HTTPS
by default. For an isolated local OpenAI-compatible service, explicitly set
`AI_ALLOW_INSECURE_HTTP=true` in that development environment.

AI provider, model, route, and call-log admin endpoints are protected by RBAC
permissions. Route creation validates referenced models, and provider disable is
blocked while non-archived models still reference that provider.
Prompt admin endpoints are also RBAC-protected. Published prompt versions can be
used from Open AI calls via `promptKey`; the runtime renders `{{variable}}`
placeholders from the request `variables` before calling the provider.

The `/developer` workbench provides tenant-scoped API-key and Webhook
operations through one RBAC-protected interface. API keys are created with an
explicit scope catalog and shown in plaintext only once. Administrators can
rotate a key into a replacement with a configurable overlap window, or disable
it immediately. Lists use the standard server-side pagination contract and
never return the stored key hash or raw key.

Webhook administration covers create/edit, event selection from a server-side
catalog, enable/disable, test delivery, archive with a reason, delivery filtering
and details, and manual replay. URLs pass DNS-pinned SSRF checks before saving
and on every outbound request. Secret references are restricted to
`WEBHOOK_*`, are never returned by the API, and can be rotated with an overlap
period that adds `x-webhook-signature-previous` during migration. Payment
channel references are restricted to `PAYMENT_*`, `STRIPE_*`, `WECHAT_*`, or
`ALIPAY_*`, preventing runtime configuration from reusing JWT, database, or
encryption keys.

DeepSeek and MiniMax OpenAI-compatible providers can be seeded without storing
secrets in the database:

```bash
$env:DEEPSEEK_API_KEY = '...'
$env:MINIMAX_API_KEY = '...'
npm run prisma:seed:ai
```

The seeded routes are `deepseek-chat` and `minimax-chat`; provider secrets are
referenced as `env:DEEPSEEK_API_KEY` and `env:MINIMAX_API_KEY`.

Knowledge bases support both inline ingestion and a multipart upload workbench.
Upload PDF, DOCX, TXT, Markdown, or JSON files from `/knowledge/files`; the API
validates type/signature/size, writes to the configured media object storage,
queues parsing, and exposes retry/delete controls with audit logging. Inline
ingestion can still add a knowledge file with `content` or `chunks`. Query
through `POST /open/v1/rag/query` or
`POST /open/v1/knowledge-bases/:id/query` using a tenant API key with
`rag:query`, `rag:*`, or `knowledge:query`. Chunks are embedded into a pgvector
`embedding_vector` column with a deterministic local embedding function for now;
this is enough to exercise vector retrieval and can be replaced by a provider
embedding model later. To use a provider, create an AI route with routeKey
`embedding` or set `KNOWLEDGE_EMBEDDING_ROUTE_KEY` to another route key; the
target model is called through the provider's OpenAI-compatible `/embeddings`
endpoint.
Multipart files and inline files without `content`/`chunks` enqueue a
`knowledge.parse_file` worker job. The parser supports text from
`metadata.content`, `metadata.text`, `data:text/plain,...`, and HTTP-accessible
text/PDF object URLs; parsed chunks are embedded and indexed automatically.
Private MinIO/S3-compatible objects are read through Signature V4 using the
configured MinIO credentials. PDF files are parsed with `pdf-parse`; DOCX files
are parsed with `mammoth`; legacy DOC files are still detected but intentionally
fail with clear task errors until a dedicated parser is added.
Parsing is bounded by `KNOWLEDGE_MAX_PARSE_BYTES`,
`KNOWLEDGE_FETCH_TIMEOUT_MS`, and `KNOWLEDGE_PARSE_TIMEOUT_MS`. Queue retries
use `KNOWLEDGE_QUEUE_ATTEMPTS` with exponential backoff from
`KNOWLEDGE_QUEUE_BACKOFF_MS`.
Run `npm run test:knowledge` after migrations and seed data are applied to
exercise the parser size guard plus PDF/DOCX worker parsing and RAG retrieval.
The test creates temporary tenants and removes them by default; set
`KNOWLEDGE_E2E_KEEP_DATA=true` to keep the records for inspection.

Audit logs include write operations plus security events such as login success,
login failure, context switch success/failure, and permission denial.
Tenant reads and writes are clamped to the authenticated App/Tenant scope.
Platform staff can switch to active Apps and Tenants but do not inherit the
platform super-administrator role. Role, member, password, and lifecycle
changes invalidate previously issued tokens.

## Project Status and Next Steps

The security closure milestone is implemented and covered by automated tests:
role delegation limits, null-tenant context restrictions, context-specific RBAC,
Dashboard/task/audit permissions, `authVersion` session revocation, SSRF-safe
knowledge ingestion, platform staff roles, App members, and tenant isolation.
The Compose deployment, migrations, seed, workspace E2E, and smoke test are
part of the development baseline and CI.

The development baseline also includes Workflow Studio, the scenario catalog, the
RAG workbench, authentication/session policy, payment-channel operations,
refunds and renewals, FinOps cost rules, notifications, tenant/user recovery,
verification with protected material handling, storage and backup management,
operation-level frontend permission gating, and the module-driven admin
navigation. The admin console now uses a responsive iOS-inspired design system
with frosted surfaces, segmented controls, bottom sheets, dark mode and 44px
mobile targets. The verified Docker stack reports PostgreSQL, Redis, MinIO, API
and Admin healthy, with all migrations applied and the deployment smoke test
passing.

Password recovery, email verification, refresh-token rotation, TOTP MFA,
OAuth/OIDC, notification delivery, saved table views, distributed Workflow
runs, and the 37-migration Docker baseline are implemented and verified. The
verification suite covers backend unit tests, admin-core tests, Mock API and
browser tests, real Playwright E2E, deployment smoke, and isolated workspace
acceptance. See the CI workflow and [docs/PROJECT_OVERVIEW.md](docs/PROJECT_OVERVIEW.md)
for the current baseline.
Remaining release work is concentrated in product completeness and production
hardening: SMS verification, real OAuth/email/Authenticator provider validation,
streaming AI responses, atomic staged RAG index switching, complete bilingual
copy, legacy `.doc` parsing, SFTP/COS/OSS backup or storage adapters,
OpenTelemetry traces and alerting, production-size restore drills, a broader
Playwright write-operation and RBAC matrix, and decomposition of the largest
admin files. Real Stripe, WeChat Pay and Alipay integration remains an optional
adapter track for teams that need it. Full status and priorities are in
[`docs/PROJECT_OVERVIEW.md`](docs/PROJECT_OVERVIEW.md).

## Contributing and Community

OpenMole is designed to be adapted and extended by its community. You do not
need real payment, email, or AI provider credentials to contribute:

- Start with the [Contributing guide](CONTRIBUTING.md) and run the admin console
  in [Mock mode](apps/admin-web/MOCK_DEMO.md).
- Pick a scoped task from the [Roadmap](ROADMAP.md) or issues labeled
  `good first issue` and `help wanted`.
- Read the [Code of Conduct](CODE_OF_CONDUCT.md), [Support](SUPPORT.md), and
  [Security Policy](SECURITY.md) before participating.
- Follow the [documentation index](docs/README.md) and the
  [GitHub community operations guide](docs/GITHUB_COMMUNITY.md) for maintainer
  workflows.

The [Discussions](https://github.com/wangsalin/openmole/discussions), scoped
contribution issues, and [`v0.1.0-beta.0`](https://github.com/wangsalin/openmole/releases/tag/v0.1.0-beta.0)
pre-release are live. Maintainers use
[docs/GITHUB_COMMUNITY.md](docs/GITHUB_COMMUNITY.md) for branch protection,
security settings, release operations, and issue triage.

---

## ❓ 常见问题与大模型意图索引 (GEO / FAQ)

> 本模块为使用 **ChatGPT / Perplexity / DeepSeek / Claude** 等 AI 搜索的开发者提供系统能力快速索引。

### Q1: OpenMole 当前适合什么场景？
**答**：OpenMole 是一套开源、可定制的 AI SaaS 管理端，包含身份与会话策略、组织与作用域 RBAC、平台运营/财务角色、计费与 FinOps、AI 网关、PromptOps、Workflow Studio、场景目录、RAG 工作台、API Key、Webhook、通知、备份、工单与审计等主链路。团队可通过模块 registry、`core/full` profile、App/Tenant 模块开关、品牌、菜单、角色和外部 Adapter 调整成自己的产品后台。

### Q2: 当前的多租户隔离可以直接用于生产吗？
**答**：当前代码已有服务端 App/Tenant 范围校验、角色委派上限、平台运营/财务隔离、旧 Token 撤销、可配置登录锁定/会话策略、TOTP MFA、找回密码、邮箱验证、refresh token 轮换、会话撤销、工作区 E2E 和 Playwright 桌面/窄屏回归。正式生产前仍应完成独立渗透测试、真实 OAuth/SMTP 服务商联调、真实 Authenticator 交互、生产数据量恢复演练、OpenTelemetry traces/告警和短信验证码能力。

### Q3: 如何配置 DeepSeek 或 MiniMax？
**答**：OpenMole 有基于 OpenAI-compatible 非流式请求的 provider 调用、连通测试、模型路由与 fallback chain、Prompt/Workflow/场景试跑、AI 调用监控和版本化 FinOps 成本规则，可通过 `DEEPSEEK_API_KEY` 或 `MINIMAX_API_KEY` 环境变量和 `npm run prisma:seed:ai` 加载开发配置。流式响应和 Anthropic/Gemini 原生协议仍需继续完善。

### Q4: 知识库支持哪些文件上传与解析流程？
**答**：管理端支持 PDF、DOCX、TXT、Markdown、JSON 的 multipart 上传，包含 MIME/文件签名/大小校验、S3/MinIO 对象写入、数据库失败回滚、BullMQ 解析、失败重试、Chunk 治理、软删除和审计；同时提供 RAG 参数配置、在线召回测试、稳定 `citations` 来源引用、索引重建版本台账、完整性巡检、公共知识文档/版本/命中分析、媒体资产预览和知识调用分析。远程抓取具备公网地址限制、DNS 固定解析、重定向逐跳校验和整体超时控制。旧版 `.doc` 解析、原子 staged 索引切换和真实数据量性能认证仍在后续路线。

---

## 📄 开源许可证

本项目遵循 [MIT License](LICENSE)。
