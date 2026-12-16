# API Contract

## Platform

This file describes the current implemented API contract and its compatibility
notes. The Docker deployment smoke test covers the documented health, login,
context/menu, finance, AI/RAG, notification, storage, authentication, and
session read paths. Production sign-off still requires broader action-level and
cross-tenant regression coverage. See `PROJECT_OVERVIEW.md` section 2.1 for the
remaining release review scope.

```text
GET /health
```

`GET /health` returns dependency health for PostgreSQL, Redis, and MinIO. It
returns `200` when all checks are healthy and `503` when any dependency is
degraded.

`GET /metrics` is an optional Prometheus-compatible text exposition endpoint.
It is disabled by default and returns 404 unless `METRICS_ENABLED=true`. When
enabled, configure `METRICS_TOKEN` and send it as `Authorization: Bearer` or
`X-Metrics-Token`; an explicit `METRICS_ALLOW_UNAUTHENTICATED=true` is required
to scrape without a token. The endpoint exposes bounded HTTP request counters,
duration histograms, and process metrics using normalized route templates
without query strings, credentials, tenant IDs, or raw dynamic paths. See
[`OBSERVABILITY.md`](OBSERVABILITY.md) for the metric list and security rules.

Every HTTP response includes `x-request-id`. Clients can also pass
`x-request-id` or `x-correlation-id`; the backend will echo it as
`x-request-id`.

HTTP access logs are emitted as single-line JSON records with `requestId`,
`method`, `path`, `statusCode`, `durationMs`, `userId`, `appId`, and
`tenantId`. Mutation audit logs and auth/security audit events include the same
`requestId` in their JSON metadata so operators can correlate API responses,
logs, and audit records.

Cross-origin requests are controlled by `CORS_ORIGINS`. Leave it empty for
local development. In shared or production environments, set it to a
comma-separated allowlist, for example
`https://admin.example.com,https://tenant.example.com`.

Request body size is controlled by `BODY_LIMIT`, defaulting to `1mb`.
Oversized or malformed JSON requests return the same stable error envelope.

Baseline security headers are set on API responses:

```text
x-content-type-options: nosniff
x-frame-options: DENY
referrer-policy: no-referrer
cross-origin-opener-policy: same-origin
permissions-policy: camera=(), microphone=(), geolocation=()
```

High-risk public entry points use Redis-backed fixed-window rate limits in
production. Development falls back to an in-process bucket unless
`RATE_LIMIT_BACKEND=redis` is set explicitly. Successful and rejected responses
include `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset`,
`x-ratelimit-backend`, and `retry-after` on a rejection. Redis failures are
closed by default and return `RATE_LIMIT_BACKEND_UNAVAILABLE` with HTTP 503.
`RATE_LIMIT_FAILURE_MODE=open` is available only for deployments that prefer a
degraded per-instance bucket over rejecting limited endpoints.

Rate-limited entry points:

```text
POST /auth/login                       10/minute per client
POST /auth/mfa/verify                  10/minute per client
POST /auth/mfa/enrollment/challenge    10/minute per client
POST /auth/mfa/enrollment/confirm      10/minute per client
POST /auth/mfa/setup                   10/minute per authenticated session/IP
POST /auth/mfa/setup/confirm           10/minute per authenticated session/IP
POST /auth/mfa/recovery-codes           5/minute per authenticated session/IP
DELETE /auth/mfa                        5/minute per authenticated session/IP
GET  /auth/oauth/:provider/start       20/minute per client
GET  /auth/oauth/:provider/callback    30/minute per client
POST /auth/oauth/exchange              20/minute per client
POST /open/v1/ai/chat                  60/minute per API key or client
POST /open/v1/ai/generate              60/minute per API key or client
POST /open/v1/rag/query                60/minute per API key or client
POST /open/v1/knowledge-bases/:id/query 60/minute per API key or client
POST /payment/webhook/:provider        120/minute per client
```

Error responses use a stable shape:

```json
{
  "requestId": "uuid",
  "code": "VALIDATION_FAILED",
  "message": "Validation failed",
  "details": ["field must be a string"],
  "statusCode": 400,
  "timestamp": "2026-05-04T00:00:00.000Z",
  "path": "/admin/v1/example"
}
```

## Auth

```text
GET  /auth/config
POST /auth/login
GET  /auth/me
GET  /auth/contexts
GET  /auth/menus
GET  /auth/permissions
POST /auth/switch-context
POST /auth/logout
POST /auth/change-password
GET  /auth/mfa
POST /auth/mfa/verify
POST /auth/mfa/enrollment/challenge
POST /auth/mfa/enrollment/confirm
POST /auth/mfa/setup
POST /auth/mfa/setup/confirm
POST /auth/mfa/recovery-codes
DELETE /auth/mfa
GET  /auth/oauth/:provider/start
GET  /auth/oauth/:provider/callback
POST /auth/oauth/exchange
```

`GET /auth/config` exposes only the login choices safe for a public login
page: whether email/password and registration are enabled, the minimum
password length, the `disabled|optional|required` MFA policy, and enabled
OAuth providers. OAuth client secrets are never returned.

`POST /auth/login` accepts either `identifier` or the legacy `email` field. The
`identifier` value may be an email address or a phone number in E.164 or common
formatted input. Phone numbers are normalized to a stable form before lookup;
unknown, inactive, deleted, or duplicate matches return the same generic
authentication failure. Successful login and context switch responses remain
compatible with existing clients.

Successful login, context switching, MFA completion, OAuth exchange, and
refresh-token rotation also set a host-only `openmole_refresh` cookie with
`HttpOnly`, `SameSite=Strict`, `Path=/auth`, and `Secure` when the public
request uses HTTPS. The bundled Admin client keeps the access token in memory
and never writes access or refresh tokens to Web Storage. Browser clients may
call `POST /auth/refresh` with `{}`; the API falls back to the refresh cookie.
The JSON `refreshToken` field remains available for non-browser API clients.
`POST /auth/refresh/logout` and `POST /auth/logout` clear the cookie.

`GET /auth/permissions` returns the active operation permission keys for the
current App/Tenant context as `{ isSuperAdmin, permissions }`. Permission keys
are deduplicated and sorted. A platform super administrator receives
`isSuperAdmin: true` and an empty list because all operations are allowed.
Ordinary platform, App, and Tenant roles receive only active grants bound to
their current context roles.

Password login and OAuth exchange return either the normal `AuthSession` or an
MFA challenge:

```json
{
  "mfaRequired": true,
  "enrollmentRequired": false,
  "challengeToken": "short-lived-secret",
  "expiresAt": "2026-12-14T12:00:00.000Z",
  "methods": ["totp", "recovery_code"]
}
```

`POST /auth/mfa/verify` consumes the challenge with `challengeToken`, `code`,
and optional `method` (`totp` or `recovery_code`) before issuing the normal
session. When `enrollmentRequired` is true, the client calls
`POST /auth/mfa/enrollment/challenge`, displays the returned manual secret or
otpauth URI, then confirms a six-digit TOTP code with
`POST /auth/mfa/enrollment/confirm`. Only that confirmation can complete the
forced-enrollment login.

Authenticated users can read MFA state, start or confirm enrollment after
re-entering their current password, regenerate recovery codes, or disable MFA.
Disabling requires both the current password and a TOTP or recovery-code
factor, revokes every session, and increments `authVersion`. TOTP secrets are
AES-256-GCM encrypted, recovery codes are bcrypt hashes and are returned only
once, challenge tokens are stored only as SHA-256 hashes, and a TOTP time step
cannot be consumed twice even across concurrent challenges.

Every successful login and context switch creates a persisted `UserSession`.
JWTs contain a `sessionId`; validation requires the session row to be active,
unexpired, and issued for the same user and context. Logout revokes only the
current session. Password changes revoke all sessions and increment
`authVersion`.

## Admin API

```text
GET    /admin/v1/apps
POST   /admin/v1/apps
GET    /admin/v1/apps/:id
PATCH  /admin/v1/apps/:id
POST   /admin/v1/apps/:id/disable
GET    /admin/v1/apps/:id/members
GET    /admin/v1/apps/:id/member-roles
POST   /admin/v1/apps/:id/members
PATCH  /admin/v1/apps/:id/members/:membershipId

GET    /admin/v1/modules/context
GET    /admin/v1/modules
GET    /admin/v1/apps/:id/modules
PATCH  /admin/v1/apps/:id/modules/:moduleId
GET    /admin/v1/apps/:id/tenants/:tenantId/modules
PATCH  /admin/v1/apps/:id/tenants/:tenantId/modules/:moduleId

GET    /admin/v1/tenants
POST   /admin/v1/tenants
GET    /admin/v1/tenants/:id
GET    /admin/v1/tenants/:id/export
PATCH  /admin/v1/tenants/:id
POST   /admin/v1/tenants/:id/approve
POST   /admin/v1/tenants/:id/disable
GET    /admin/v1/tenants/:id/roles
POST   /admin/v1/tenants/:id/initialize-roles
GET    /admin/v1/tenants/:id/members
POST   /admin/v1/tenants/:id/members
PATCH  /admin/v1/tenants/:id/members/:membershipId
POST   /admin/v1/tenants/:id/members/:membershipId/disable

GET    /admin/v1/users
POST   /admin/v1/users
GET    /admin/v1/users/:id
PATCH  /admin/v1/users/:id
DELETE /admin/v1/users/:id
POST   /admin/v1/users/:id/restore

GET    /admin/v1/permission/roles
POST   /admin/v1/permission/roles
GET    /admin/v1/permission/roles/:id/permissions
GET    /admin/v1/permission/permissions
POST   /admin/v1/permission/permissions
POST   /admin/v1/permission/roles/:id/permissions
PUT    /admin/v1/permission/roles/:id/permissions

GET    /admin/v1/platform/members
POST   /admin/v1/platform/members
GET    /admin/v1/platform/member-roles
PATCH  /admin/v1/platform/members/:membershipId

GET    /admin/v1/features
POST   /admin/v1/features
GET    /admin/v1/plans
POST   /admin/v1/plans
GET    /admin/v1/plans/:id/features
POST   /admin/v1/plans/:id/features
GET    /admin/v1/subscriptions
POST   /admin/v1/subscriptions
POST   /admin/v1/subscriptions/open
POST   /admin/v1/subscriptions/:id/renew
PATCH  /admin/v1/subscriptions/:id/auto-renew
GET    /admin/v1/orders
POST   /admin/v1/orders/:id/refund
GET    /admin/v1/payment-channels
POST   /admin/v1/payment-channels
GET    /admin/v1/payment-channels/:id
PATCH  /admin/v1/payment-channels/:id
POST   /admin/v1/payment-channels/:id/check
GET    /admin/v1/finance/provider-costs/summary
GET    /admin/v1/finance/provider-costs/details
GET    /admin/v1/finance/provider-cost-rules
GET    /admin/v1/finance/provider-cost-rules/catalog
GET    /admin/v1/finance/provider-cost-rules/:id
POST   /admin/v1/finance/provider-cost-rules
PATCH  /admin/v1/finance/provider-cost-rules/:id
POST   /admin/v1/finance/provider-cost-rules/:id/review
POST   /admin/v1/finance/provider-cost-rules/:id/disable

GET    /admin/v1/wallets
GET    /admin/v1/tenants/:tenantId/wallet
GET    /admin/v1/tenants/:tenantId/wallet/transactions
POST   /admin/v1/tenants/:tenantId/wallet/adjustments
GET    /admin/v1/recharge-packages
POST   /admin/v1/recharge-packages
PATCH  /admin/v1/recharge-packages/:id
GET    /tenant/v1/recharge-packages
POST   /tenant/v1/recharge-orders
GET    /tenant/v1/recharge-orders/:id
POST   /tenant/v1/recharge-orders/:id/checkout
POST   /tenant/v1/recharge-orders/:id/cancel
GET    /admin/v1/pricing/features
PATCH  /admin/v1/pricing/features/:id

GET    /admin/v1/usage/ledger
POST   /admin/v1/usage/ledger
GET    /admin/v1/usage/quotas
POST   /admin/v1/usage/entitlements/check

GET    /admin/v1/ai/providers
POST   /admin/v1/ai/providers
POST   /admin/v1/ai/providers/:id/disable
GET    /admin/v1/ai/models
POST   /admin/v1/ai/models
POST   /admin/v1/ai/routes
GET    /admin/v1/ai/calls
GET    /admin/v1/ai/calls/:id

GET    /admin/v1/prompts
GET    /admin/v1/prompts/:id
POST   /admin/v1/prompts
GET    /admin/v1/prompts/:id/versions
POST   /admin/v1/prompts/:id/versions
POST   /admin/v1/prompts/:id/publish
POST   /admin/v1/prompts/:id/test-run

GET    /admin/v1/knowledge-bases
POST   /admin/v1/knowledge-bases
POST   /admin/v1/knowledge-bases/:id/files
POST   /admin/v1/knowledge-bases/:id/files/upload
POST   /admin/v1/knowledge-bases/:id/rebuild-index
GET    /admin/v1/knowledge-bases/:id/index-versions
GET    /admin/v1/knowledge-files
GET    /admin/v1/knowledge-files/:id
POST   /admin/v1/knowledge-files/:id/retry
DELETE /admin/v1/knowledge-files/:id
GET    /admin/v1/knowledge-chunks
GET    /admin/v1/knowledge/integrity
GET    /admin/v1/knowledge/public-bases
POST   /admin/v1/knowledge/public-bases
PATCH  /admin/v1/knowledge/public-bases/:id
GET    /admin/v1/knowledge/public-bases/:id/documents
POST   /admin/v1/knowledge/public-bases/:id/documents
GET    /admin/v1/knowledge/public-documents/:id
PATCH  /admin/v1/knowledge/public-documents/:id
DELETE /admin/v1/knowledge/public-documents/:id
POST   /admin/v1/knowledge/public-documents/:id/publish
POST   /admin/v1/knowledge/public-documents/:id/archive
GET    /admin/v1/knowledge/public-documents/:id/versions
POST   /admin/v1/knowledge/public-documents/:id/versions/:version/restore
GET    /admin/v1/knowledge/public-bases/:id/documents/usage
GET    /admin/v1/ai/rag/config
PATCH  /admin/v1/ai/rag/config
POST   /admin/v1/ai/rag/debug-query
GET    /admin/v1/ai/knowledge-usage

GET    /admin/v1/developer/catalog
GET    /admin/v1/developer/api-keys
POST   /admin/v1/developer/api-keys
POST   /admin/v1/developer/api-keys/:id/rotate
POST   /admin/v1/developer/api-keys/:id/disable
GET    /admin/v1/developer/webhooks
POST   /admin/v1/developer/webhooks
PATCH  /admin/v1/developer/webhooks/:id
DELETE /admin/v1/developer/webhooks/:id
POST   /admin/v1/developer/webhooks/:id/test
POST   /admin/v1/developer/webhooks/:id/rotate-secret
GET    /admin/v1/developer/webhooks/:id/deliveries
GET    /admin/v1/developer/webhooks/:id/deliveries/:deliveryId
POST   /admin/v1/developer/webhooks/:id/deliveries/:deliveryId/retry

GET    /admin/v1/notifications
GET    /admin/v1/notifications/unread-count
POST   /admin/v1/notifications/read-all
POST   /admin/v1/notifications/:id/read
GET    /admin/v1/announcements
POST   /admin/v1/announcements
GET    /admin/v1/announcements/:id
PATCH  /admin/v1/announcements/:id
POST   /admin/v1/announcements/:id/publish
POST   /admin/v1/announcements/:id/archive
GET    /admin/v1/notification-templates
POST   /admin/v1/notification-templates
GET    /admin/v1/notification-templates/:id
PATCH  /admin/v1/notification-templates/:id
POST   /admin/v1/notification-templates/:id/archive
POST   /admin/v1/notification-templates/:id/preview
GET    /admin/v1/notification-deliveries
GET    /admin/v1/notification-deliveries/:id
POST   /admin/v1/notification-deliveries/:id/retry
GET    /admin/v1/verifications
POST   /admin/v1/verifications
POST   /admin/v1/verifications/materials
GET    /admin/v1/verifications/:id
GET    /admin/v1/verifications/:id/materials/:materialIndex/content
PATCH  /admin/v1/verifications/:id
POST   /admin/v1/verifications/:id/approve
POST   /admin/v1/verifications/:id/reject
POST   /admin/v1/verifications/:id/withdraw

GET    /admin/v1/tasks
GET    /admin/v1/audit-logs
GET    /admin/v1/audit-logs/export
GET    /admin/v1/system/settings
POST   /admin/v1/system/settings
GET    /admin/v1/system/dict-items
POST   /admin/v1/system/dict-items
GET    /admin/v1/system/auth-policy
PATCH  /admin/v1/system/auth-policy
GET    /admin/v1/system/sessions
DELETE /admin/v1/system/sessions/:id
POST   /admin/v1/system/sessions/revoke-all
GET    /admin/v1/system/backups/policy
PATCH  /admin/v1/system/backups/policy
GET    /admin/v1/system/backups
POST   /admin/v1/system/backups
GET    /admin/v1/system/backups/drills
GET    /admin/v1/system/backups/:id
GET    /admin/v1/system/backups/:id/drills
POST   /admin/v1/system/backups/:id/drills
POST   /admin/v1/system/backups/:id/verify
GET    /admin/v1/system/backups/:id/download
GET    /admin/v1/system/storage
GET    /admin/v1/system/storage/history
PUT    /admin/v1/system/storage/:purpose
POST   /admin/v1/system/storage/:purpose/test
GET    /admin/v1/dashboard/summary
```

Developer-center API-key and Webhook lists return
`{ items, page, pageSize, total, hasMore }`. Creation and rotation responses
include a complete key only in the immediate response. Persisted and list
responses expose only `keyPrefix`, never `keyHash` or a raw key.

`GET /admin/v1/developer/catalog` returns the static API-key scope and Webhook
event catalogs. It requires either `developer.api_key.read` or
`developer.webhook.read`, so a Webhook-only operator can load the event
catalog without receiving API-key read access.

`POST /admin/v1/developer/api-keys/:id/rotate` accepts optional `name`, `scopes`,
`expiresAt`, and `overlapSeconds` from `0` to `604800`. It creates a replacement
key with `rotatedFromId`, then expires the previous key at the end of the
overlap window. `overlapSeconds: 0` disables the previous key immediately.

Webhook responses expose `secretConfigured` and
`previousSecretConfigured` booleans. They never return `secretRef` or
`previousSecretRef`. `PATCH /admin/v1/developer/webhooks/:id` can update name,
URL, events, status, and the environment reference. Sending `secretRef: null`
clears the reference. Every URL update passes the same public-network SSRF
policy used by outbound delivery.

`GET /admin/v1/developer/catalog` is the source of truth for subscribable
events and API-key scopes. Webhook creation and updates reject event values
outside this catalog. `POST .../test` creates and attempts a test delivery.
`POST .../rotate-secret` accepts a new `WEBHOOK_*` environment reference and an
overlap window. During the window, outbound requests include both
`x-webhook-signature` and `x-webhook-signature-previous`. Archived Webhooks
cannot be edited, tested, rotated, or replayed. Manual replay is limited to
active Webhooks.

Delivery lists support `status`, `eventType`, `page`, and `pageSize`. Delivery
details expose the stored payload and a response summary capped and sanitized
by the outbound client. Replay is audited and records another delivery attempt.

App member APIs are restricted to platform super administrators. They bind an
existing active user by email to an active app-scoped role, accept `page` and
`pageSize`, and return a page-windowed member array. Role or status changes
revoke sessions bound to that App.

Wallet APIs use point balances and expose both `balance` and
`availableBalance = balance - reservedBalance`. A manual adjustment requires a
non-zero integer `points`, a human-readable `note`, and an idempotency key:

```json
{
  "points": 500,
  "note": "Approved service credit",
  "idempotencyKey": "wallet-adjustment-20261214-001"
}
```

Adjustments are serialized against the wallet row, cannot consume reserved
points, write an immutable transaction, and create an audit record in the same
database transaction. Reusing an idempotency key with different adjustment
data returns `409`.

Metered AI calls resolve `PlanFeature.unitPricePoints * quantity`. Before the
provider call, the runtime atomically reserves both quota and wallet points.
Successful usage confirms the wallet reservation in the same transaction as
the `usage_ledger` write. Provider, route, or persistence failures release both
reservations. A subscription opened with `Plan.giftPoints` credits those points
inside the subscription transaction using a deterministic idempotency key.

`RechargePackage` configuration stores `amount`, `basePoints`, `giftRate`, and
display state. Responses include derived `giftPoints` and `totalPoints`.

Tenant recharge checkout is implemented with a mock payment adapter:

```json
POST /tenant/v1/recharge-orders
{
  "rechargePackageId": "package-id"
}
```

Order creation requires an active tenant in the authenticated App/Tenant
context and an active, enabled recharge package in the same App. The order
copies the package name, amount, currency, base points, gift rate, gift points,
total points and capture time into `productSnapshot`. Later package price or
points changes do not modify the order.

`POST /tenant/v1/recharge-orders/:id/checkout` accepts only
`{"provider":"mock"}`. It creates or returns the existing pending
`PaymentTransaction`, sets a 30-minute payment deadline and returns the signed
webhook path plus signature header name. An expired pending transaction moves
to `expired`, and a later checkout call creates a new attempt. The response
never returns a webhook secret.

The existing signed `POST /payment/webhook/:provider` contract is reused:

- `succeeded` changes the order to `paid` and credits the frozen total points
  exactly once inside the payment transaction.
- `failed` changes a pending order to `failed`.
- A signed success that arrives after cancellation or expiry advances the
  original transaction to `succeeded`, restores the order to `paid`, credits
  the wallet and writes a `billing.recharge.late-success` audit record.
- `refunded` changes a paid order to `refunded`. It reverses points only from
  `balance - reservedBalance`; reserved points are never consumed.
- If the refundable points are lower than the credited points,
  `recharge_refund_claims` stores `requestedPoints`, `recoveredPoints`,
  `outstandingPoints` and status `pending`. The wallet balance is never made
  negative. If the full amount is recoverable, the claim is `settled`.
- `providerEventId` is unique within an App/provider pair and makes callbacks
  idempotent even if a provider retry carries a different trade number.
  Repeated callbacks with the same order/provider/trade/status are also
  idempotent. Different signed callbacks cannot credit or reverse the same
  order twice.

`POST /tenant/v1/recharge-orders/:id/cancel` is limited to pending orders. It
marks pending payment transactions as `cancelled` and writes an audit record.
Recharge APIs require tenant context and always filter by `appId` and
`tenantId`. They use the existing permissions `billing.order.read`,
`billing.order.create`, `billing.order.pay` and `finance.recharge.read`.

The current adapter is explicitly mock-only. It creates a local checkout
session but does not call Stripe, WeChat Pay, Alipay or another external
payment provider. A production adapter must create the provider session and
verify provider-specific signatures before it can replace the mock path.

Finance permissions are separated as follows:

```text
finance.wallet.read
finance.wallet.adjust
finance.recharge.read
finance.recharge.update
finance.pricing.read
finance.pricing.update
```

`GET /admin/v1/usage/operations/health` reports scoped operation,
reservation, and wallet-accounting state. `POST
/admin/v1/usage/operations/cleanup` runs a bounded cleanup using the active
App/Tenant scope and records an audit event. The scheduler performs a global
cleanup outside request handling. Maintenance permissions are
`usage.operations.read` and `usage.operations.cleanup`. Configuration and
database guardrails are documented in `docs/USAGE_MAINTENANCE.md`.

The module registry exposes `core`, `billing`, `ai-center`, `knowledge`,
`developer`, and `support`. `OPENMOLE_PROFILE=core` disables AI-dependent
modules at the deployment level. App and Tenant overrides respect dependencies
and return `MODULE_DISABLED` from protected APIs when the effective module is
off.

RAG configuration is layered as platform defaults, an optional tenant
override, then an optional knowledge-base override. `PATCH
/admin/v1/ai/rag/config` accepts one of `platform`, `tenant`, or
`knowledge_base` scopes plus `chunkSize`, `overlap`, `topK`, `minScore`,
`rerank`, and `searchDepth`. The server rejects `overlap >= chunkSize`.
`POST /admin/v1/ai/rag/debug-query` accepts temporary query overrides but does
not persist those overrides. It writes a tenant-scoped `rag_query_logs` entry
and returns scored chunks with file names and sanitized source metadata. Each
source has a stable per-query `citationId` (`c1`, `c2`, ...), `sourceType`
(`knowledge_file`, `public_document`, or `unknown`), `sourceId`, `title`,
`chunkIndex`, `score`, and a `locator` with the chunk index. The response also
contains a compact `citations` array with the same identifiers and document
version fields. Private object keys, buckets, credentials, tokens, and other
secret-like metadata keys are removed before sources are returned or written to
`rag_query_logs`. Existing `sources` fields remain available for compatibility.
The open RAG endpoints return the same citation fields.

`POST /admin/v1/knowledge-bases/:id/rebuild-index` requires
`knowledge.index.rebuild` and creates a monotonic `knowledge_index_versions`
record before queueing the worker job. The response contains `jobId`, `taskId`,
and `indexVersion`. Pending or running rebuilds for the same knowledge base
return `409 KNOWLEDGE_INDEX_REBUILD_IN_PROGRESS`; completed and failed versions
can be followed by a new rebuild. Worker execution records `pending`, `running`,
`succeeded`, or `failed`, the rebuilt Chunk count, timestamps, and a redacted
failure message. `GET /admin/v1/knowledge-bases/:id/index-versions` requires
`knowledge.config.read`, is scoped to the current App/Tenant, and returns a
paginated list plus `latest` and `lastSucceeded`. These records are a rebuild
ledger; the current implementation updates chunks in place and does not claim
an atomic staged index switch.

Knowledge-file and chunk endpoints always apply the active App/Tenant scope.
`GET /admin/v1/knowledge/integrity` probes at most 200 files through HEAD
requests, reports embedded and missing objects, and never deletes storage
objects. `GET /admin/v1/ai/knowledge-usage` returns hit rate, latency, top
knowledge bases/files, cold files, and recent misses from a bounded query-log
sample and reports when the sample is truncated.

`PATCH /admin/v1/system/auth-policy` is a platform-super-administrator
operation. It accepts partial policy fields:

```json
{
  "emailPasswordEnabled": true,
  "registrationEnabled": false,
  "passwordMinLength": 12,
  "loginLockoutThreshold": 5,
  "loginLockoutMinutes": 15,
  "sessionHours": 168,
  "mfaPolicy": "required",
  "oauthProviders": [
    {
      "provider": "github",
      "enabled": true,
      "clientId": "github-client-id",
      "clientSecret": "write-only-value",
      "scopes": ["read:user", "user:email"],
      "redirectUri": "https://admin.example.com/auth/oauth/github/callback"
    }
  ]
}
```

The read response replaces `clientSecret` with
`clientSecretConfigured: true|false`. Secrets are encrypted with
`AUTH_CONFIG_ENCRYPTION_KEY`, falling back to `JWT_SECRET`, and are never
returned by the API. Email/password login cannot be disabled unless at least
one OAuth provider is enabled. `MFA_TOTP_ISSUER` controls the issuer label
shown by authenticator applications and defaults to `OpenMole`.

OAuth login uses these public endpoints:

```text
GET  /auth/oauth/:provider/start
GET  /auth/oauth/:provider/callback
POST /auth/oauth/exchange
```

The built-in provider adapters are `github` and `google`. Both use PKCE S256,
and Google additionally validates OIDC `id_token` signature, issuer, audience,
expiry, nonce, and optional access-token hash. The callback consumes state
before exchanging the provider code, binds a verified provider email to an
existing user, or creates a user only when `registrationEnabled` is true.
`start` also sets a host-only, HttpOnly, SameSite=Lax state cookie that the
callback must match, so the start and callback public origins must be the same.
The callback then sets a second HttpOnly binding cookie and redirects to
`OAUTH_WEB_CALLBACK_URL` with a 30-300 second one-time exchange code in the URL
fragment. `POST /auth/oauth/exchange` accepts `{ "code": "..." }`, requires the
same browser binding cookie, consumes the code once, and returns either the
normal JWT login session or an MFA challenge under the same policy as password
login. Codes created by older deployments without a binding hash fail closed.
Provider access tokens, ID tokens, authorization codes, binding values, and
client secrets are never placed in the browser URL or audit payload.

Callback failures use a bounded public error code set:
`oauth_cancelled`, `oauth_session_expired`, `oauth_registration_disabled`,
`oauth_email_unverified`, `oauth_account_inactive`,
`oauth_account_conflict`, `oauth_unavailable`, and `oauth_failed`. The redirect
also includes the request ID so support can correlate an audit event without
exposing provider error details.

Session list and revocation endpoints require `auth.session.read` and
`auth.session.revoke`. Non-super-admin callers are constrained to their
current App/Tenant context. `status` accepts `active`, `stale`, `revoked`,
`expired`, or `all`; active excludes sessions whose `authVersion` no longer
matches the user, while stale sessions have a separate list and count.
`POST .../sessions/revoke-all` accepts
`{ "userId": "...", "appId": "...", "tenantId": "..." }`. Omitting `appId`
and `tenantId` performs a global revoke only for a platform super
administrator; tenant-scoped revoke-all never changes the user's global
`authVersion`.

`GET /admin/v1/dashboard/summary` returns today revenue in cents, today AI
cost, Workflow 24-hour success rate, pending work, seven-day and thirty-day
daily trends, recent exceptions, and dependency health. Operational todos
include low-balance and expiring tenants, disabled workflows, 24-hour workflow
failures, high-failure providers, pending verifications, and open support
tickets, all constrained by the active App/Tenant scope. KPI navigation follows
the caller's currently visible routes.

FinOps summary and detail endpoints use `AiCallLog.costAmount` as the historical
source of truth and never relabel unlabeled costs as USD. Summary responses keep
`metrics`, `dailyTrend`, `byProvider`, `byModel`, and `byModality`, and add
`currency: "UNSPECIFIED"`, `currencyMode: "unspecified"`, `currencyNote`,
`byWorkflow`, `byRoutePrompt`, and `workflowAttribution`. Workflow attribution
joins `AiCallLog.sourceType = "workflow_test_run"` through `sourceId` to
`WorkflowTestRun` and then `Workflow`, with App and Tenant ownership checks.
Unlinked calls are reported in an explicit unattributed bucket. Prompt/route
rows are grouped by `routeKey` and `promptKey`; `exactScenarioAttribution` is
`false` because call logs do not persist a scenario ID. Cost rules require a
three-letter uppercase ISO currency code, but no FX conversion is performed.

Announcements are created as drafts. `POST /admin/v1/announcements/:id/publish`
publishes immediately when `startsAt` is absent or in the past. A future
`startsAt` creates a scheduled publication by setting both `publishedAt` and
the email Outbox `availableAt` to that future time. Due Outbox rows are sent by
the existing dispatcher, and scheduled deliveries cannot be retried before
their `availableAt`. Published or scheduled announcements cannot be edited
directly; archiving cancels pending or failed Outbox deliveries so an archived
announcement cannot continue sending email. Announcement bodies are Markdown,
and the admin UI previews a safe subset without raw HTML or unsafe URL
protocols.

Backup policy and run endpoints require `system.backup.read`,
`system.backup.run`, or `system.backup.update`. Only a platform super
administrator can update policy, start a backup, verify an archive, or download
an archive. A backup archive contains a PostgreSQL custom-format dump,
an object-store mirror, and a checksum manifest. Verification extracts the
archive into an isolated temporary directory, checks every recorded SHA-256,
and runs `pg_restore --list` on the database dump. The admin API intentionally
has no production restore-overwrite endpoint.

`PATCH /admin/v1/system/backups/policy` accepts `targetMode` with `local` or
`object-storage`. The remote mode requires an enabled `purpose=backup`
object-storage configuration. Backup runs expose `target`,
`remoteUploadStatus`, `remoteObjectKey`, `remoteUploadedAt`,
`remoteUploadError`, and `remoteDeletedAt`. Remote archives are streamed to the
configured S3-compatible bucket and checked with a signed HEAD request for
existence and byte length before the run becomes `succeeded`. A remote upload
failure marks the run `failed`, retains the local fallback archive, and returns
a redacted error. Protected download and verification can materialize the
archive from the recorded remote snapshot when the local copy is no longer
available. Retention deletes the remote object before removing the local
fallback copy.

`POST /admin/v1/system/backups/:id/drills` records the result of an isolated
restore drill executed outside the admin API. A passed report must contain all
five stages: `temporary_write`, `read_back`, `checksum`, `target_database`, and
`restore_data`. The endpoint stores the report SHA-256, stage outcomes,
timestamps, and target for audit. It does not expose a database restore or
production-overwrite action.

Object-storage configuration is restricted to platform super administrators.
The `purpose` path value is either `media` or `backup`. `PUT` accepts an S3 or
MinIO endpoint, region, bucket, prefix, TLS/path-style flags, separate access
key and secret key environment-variable references, an enabled flag, and an
explicit private-network switch. Credential references must start with
`MINIO_`, `S3_`, `AWS_`, or `STORAGE_`; the API stores only the reference and
returns configured booleans, never credential values. Connectivity testing
performs a signed S3 HeadBucket request with a pinned DNS result and no
redirects. Private addresses require both `allowPrivateNetwork: true` and an
endpoint hostname listed in `STORAGE_ALLOWED_PRIVATE_HOSTS`. Cloud metadata and
IPv6 link-local addresses remain prohibited even when a hostname is
allowlisted. `GET /history` returns configuration and test audit summaries.

`GET /admin/v1/audit-logs` supports:

```text
appId
tenantId
userId
action
resource
from
to
page
pageSize
```

`GET /admin/v1/audit-logs/export` applies the same scope and filters, recursively
sanitizes `before`/`after`, and returns a formula-safe CSV attachment. It accepts
`limit` from 1 to 5000 (default 5000), reports `X-Export-Row-Count`, and sets
`X-Export-Truncated: true` when more rows matched than were exported.

Public knowledge bases expose separate document and version APIs. Documents are
created as drafts and must be published through
`POST /admin/v1/knowledge/public-documents/:id/publish`; direct create/update to
`published` is rejected. Publishing creates an immutable version, chunks and
indexes the content, and records audit metadata. Document lists are paginated,
and `GET .../documents/usage` returns hit counts, hit rate, top documents, and
recent hits for the selected public base.

AI prompt and call lists accept `page` and `pageSize` as before. Prompt lists
accept `search` across Prompt Key, name, and description, and `status` accepts
the persisted enum values `active`, `inactive`, `disabled`, and `archived`.
Prompt lists also accept `category`, `tag`, and `scenarioKey`. Prompt create
and update payloads accept `category`, `tags`, `applicableScenarioKeys`, and
`contextPolicy`. Category values are normalized slugs, tags are trimmed,
deduplicated, and lowercased, and scenario keys are validated before storage.
`PATCH /admin/v1/prompts/:id/metadata` updates only these metadata fields and
requires `ai.prompt.update`.

`contextPolicy` accepts the boolean fields `privateKnowledge`,
`publicKnowledge`, `structuredAssets`, and `runtimeParameters`, plus optional
`maxContextTokens` and `strategy` (`balanced`, `precision`, or `compact`).
Legacy rows without metadata receive safe defaults. These values are validated,
stored, and exposed to the Prompt workbench as execution policy metadata. They
do not by themselves retrieve knowledge or inject context into a Provider
request, so callers must not treat the saved flags as proof that a RAG request
was executed.

Call lists and `GET /admin/v1/ai/monitor/summary` share the same filters:
`status`, `providerKey`, `modelKey`, `routeKey`, `promptKey`, `sourceType`,
`sourceId`, `tenantId`, `from`, and `to`. Filters are always intersected with
the authenticated App/Tenant scope. Platform staff may narrow to an in-scope
tenant, while a tenant-bound caller cannot widen the query. Adding
`paginated=true` returns `{ items, page, pageSize, total, hasMore }`; omitting
it (or setting it to false) keeps the legacy array response. `total` counts
records after all filters and the authenticated tenant scope are applied.
Prompt detail returns `{ prompt, versions }` with at most the 50 newest
versions. AI call detail returns the call fields, a redacted `errorMessage`,
`errorClassification`, `usageReconciled`, `usageStatus`, `diagnosticTimeline`,
and `usageLedger` entries whose `sourceType` is `ai_call` and `sourceId` is that
call ID. List errors are also redacted so list responses cannot bypass detail
redaction. It does not return provider request/response payloads or secrets.
Both detail endpoints enforce the same tenant scope as their list endpoints;
cross-tenant IDs are rejected.

`POST /admin/v1/prompts/:id/test-run` requires `ai.prompt.test-run`. It renders
a local dry-run preview by default and does not contact a provider. A live
provider call occurs only when `dryRun` is explicitly `false`, a `routeKey` is
provided, a matching in-scope route exists, and its provider secret is
configured. Otherwise the endpoint returns a dry-run preview.

Workflow Studio endpoints:

```text
GET    /admin/v1/ai/workflows
GET    /admin/v1/ai/workflows/templates
POST   /admin/v1/ai/workflows
GET    /admin/v1/ai/workflows/:id
PATCH  /admin/v1/ai/workflows/:id
POST   /admin/v1/ai/workflows/:id/draft
POST   /admin/v1/ai/workflows/:id/validate
POST   /admin/v1/ai/workflows/:id/publish
POST   /admin/v1/ai/workflows/:id/clone
POST   /admin/v1/ai/workflows/:id/versions/restore
GET    /admin/v1/ai/workflows/:id/diff?from=1&to=2
POST   /admin/v1/ai/workflows/:id/test-run
POST   /admin/v1/ai/workflows/:id/test-node
```

Workflow lists are always paginated and accept `appId`, `tenantId`, `status`,
`search`, `page`, and `pageSize`. A workflow graph contains at most 100 nodes
and 300 edges. The publish gate rejects cycles, unknown endpoints, duplicate
node IDs, unreachable nodes, missing input/output nodes, unbound Prompt nodes,
missing LLM route/model bindings, disabled models or routes, and invalid
App/Tenant knowledge-base references. Non-blocking issues are returned as
warnings.

`GET /admin/v1/ai/workflows/templates` requires `ai.workflow.read` and returns
three built-in templates: `prompt-sequence`, `rag-qa`, and
`classification-branch`. Prompt and Route bindings use explicit placeholders
that must be replaced with resources available in the current scope. Creating
through `POST /admin/v1/ai/workflows` may supply `templateKey` instead of a
custom `graph`. Supplying both is rejected. Template creation still enforces
the current App/Tenant scope, generates a scoped unique workflow key when one
is not supplied, creates the first draft, validates the graph, and records an
audit summary.

`POST /admin/v1/ai/workflows/:id/test-node` requires
`ai.workflow.test-run`. The request identifies one enabled `nodeKey`, may
include an object-shaped `input` and `mockContext`, and accepts `timeoutMs` from
1,000 to 60,000 milliseconds plus `maxAttempts` from 1 to 3. The submitted graph,
when present, must match the current draft or a saved version structure. A node
with upstream dependencies requires their outputs through `mockContext`.
`input`, `condition`, `prompt`, `aggregate`, and `output` nodes run locally
without quota use. `rag` and `llm` nodes require explicit `mode: "live"` and
reuse the normal workflow runtime, tenant quota and wallet reservation,
Provider fallback, AI call logging, cost accounting, and redacted audit chain.
A live call requires an idempotency key. Replaying it returns status, latency,
cost, and `outputOmitted: true` instead of persisting or replaying historical
output content.

The current draft may be edited. Publishing marks that version immutable,
stores a validation snapshot, and immediately creates the next editable draft
with the same graph. Restoring an older version writes it into the current
draft and does not rewrite history. Clone creates an independent draft inside
the same App/Tenant scope.

`POST /admin/v1/ai/workflows/:id/test-run` accepts `mode: "dry-run" | "live"` and
defaults to `dry-run`. Dry-run walks the DAG deterministically, records
per-node output/latency, and never contacts RAG or a paid Provider.

Live execution is tenant-bound. An App-wide workflow requires an explicit
`tenantId`, and every live request requires an `Idempotency-Key` header or body
field containing 8-128 URL-safe characters. Optional controls are `featureKey`
(default `ai_text_generate`), `maxAttempts` (1-3), and `timeoutMs`
(1,000-60,000). Before any node runs, the complete workflow reserves one unit
through `UsageService`; metered quota and wallet points are reserved in the
same transaction. A successful run confirms the reservation once. Validation,
Provider, RAG, timeout, or accounting failures release it. Reusing the same
idempotency key with the same request replays the persisted response. Reusing
it with a different graph, version, input, tenant, or execution control returns
a conflict.

Live execution supports `input`, `rag`, `prompt`, `llm`, `condition`,
`aggregate`, and `output` nodes. Nodes run in topological order with upstream
context, a per-node timeout, bounded retries for retryable Provider failures,
and route fallback models. Condition edges marked `true`/`false` (or
`yes`/`no`) activate only the matching branch. Inactive downstream nodes are
persisted as `skipped`, and joins execute when at least one active inbound
edge exists. Each node result updates `WorkflowTestRun.output` before the next
node starts.

Provider responses are reduced to model text, token counts, cost, latency, and
stable classifications such as `AI_PROVIDER_TIMEOUT`,
`AI_PROVIDER_RATE_LIMITED`, and `AI_PROVIDER_UNAVAILABLE`. Provider error
bodies, secrets, rendered Prompt content, and raw request payloads are not
stored in the test-run response or audit record. Workflow Studio exposes the
same choice as a `Dry-run` / `Live 真实执行` switch and generates a fresh
idempotency key for each user-confirmed live execution.

Workflow permissions are `ai.workflow.read`, `ai.workflow.create`,
`ai.workflow.update`, `ai.workflow.publish`, and `ai.workflow.test-run`. The UI
menu key is `ai.workflows` at `/ai/workflows`.

AI scenario catalog endpoints:

```text
GET    /admin/v1/ai/scenarios
POST   /admin/v1/ai/scenarios
GET    /admin/v1/ai/scenarios/:id
PATCH  /admin/v1/ai/scenarios/:id
POST   /admin/v1/ai/scenarios/:id/publish
POST   /admin/v1/ai/scenarios/:id/offline
POST   /admin/v1/ai/scenarios/:id/archive
POST   /admin/v1/ai/scenarios/:id/duplicate
```

Scenario list responses use `{ items, page, pageSize, total, hasMore, counts }`.
Supported filters are `appId`, `tenantId`, `status`, `driverMode`,
`outputType`, `groupKey`, and `search`. Tenant users see their tenant entries
and App-wide entries but cannot mutate App-wide entries. App and platform
operators can manage both scopes inside the active App. A scenario key is
unique inside its App or tenant scope. Published scenarios must be taken
offline before editing or archiving. Prompt and workflow scenarios require a
non-empty `targetKey`; native scenarios may omit it.

Scenario permissions are `ai.scenario.read`, `ai.scenario.create`,
`ai.scenario.update`, and `ai.scenario.publish`. The UI menu key is
`ai.scenarios` at `/ai/scenarios`.

The AI Center seed includes `ai.prompts` (`/ai/prompts`) and `ai.monitor`
(`/ai/monitor`) beneath the `ai-center` menu. Their permissions are
`ai.prompt.read` and `ai.call.read`, respectively.

For tenant-scoped admin data, `appId` and `tenantId` query parameters are
authoritative only for platform users. Tenant users are always scoped to their
current authenticated context, even when they submit another tenant in the
query. This applies to billing orders/subscriptions, usage ledgers/quotas,
developer API keys/webhooks, knowledge bases, AI call logs, audit logs, tasks,
dashboard summary, settings, and role lists.
Write endpoints follow the same rule: tenant users cannot choose another
tenant in request bodies or path parameters. Tenant-scoped creates derive scope
from the authenticated context, and updates/disables/retries verify that the
target resource belongs to the current tenant before mutating it.

These rules describe the current scoped API contract and are enforced by the
listed service paths. Workspace E2E covers representative App/Tenant/platform
role and old-session cases. Expand API E2E coverage to every read/write action
and cross-tenant object ID before production sign-off.

Tasks are created by server-controlled business flows such as knowledge file
processing. There is no general-purpose task creation endpoint. Task payloads
and tenant scope must be derived and validated by the owning feature flow.

List response shapes are not yet uniform across the API. Orders,
subscriptions, users, payment channels, developer API keys, developer Webhooks,
Webhook deliveries, sessions, notifications, announcements, backups,
verifications, workflows, and scenarios return
`{ items, page, pageSize, total, hasMore }` or a superset. Apps, roles,
permissions, several knowledge lists, audit logs, and tasks use
array responses with `page`/`pageSize` controlling the returned window. AI
Prompt and call lists keep the legacy array by default and return the paginated
envelope only when `paginated=true`. Clients must follow each endpoint contract
until a versioned envelope migration is completed.

`GET /admin/v1/users`, `GET /admin/v1/tenants`, and `GET /admin/v1/orders`
accept optional `sortBy` and `sortOrder=asc|desc` query parameters. Supported
fields are allowlisted per resource: users support `createdAt`, `updatedAt`,
`email`, `displayName`, `status`, and `lastLoginAt`; tenants support
`createdAt`, `updatedAt`, `name`, `status`, and `expiredAt`; orders support
`createdAt`, `updatedAt`, `orderNo`, `amount`, `status`, `paidAt`, and
`currency`. Unknown `sortBy` values fall back to the endpoint's default order.
The response shape and existing filters remain unchanged.

`GET /admin/v1/permission/roles/:id/permissions` returns the role's assigned
permission IDs. `POST` adds grants. `PUT` replaces the full set for a custom
role and requires a platform super administrator. An empty `permissionIds`
array clears the set.

The platform member APIs are restricted to `platform_super_admin`.
`platform_operator` and `platform_finance` are built-in platform staff roles
that can switch to active Apps and Tenants, but cannot manage platform members
or change platform role permissions. `GET /admin/v1/platform/members` supports
`page`, `pageSize`, and `status`. `GET /admin/v1/platform/member-roles` returns
active platform roles from the platform workspace.

`POST /admin/v1/platform/members` binds an existing active user by email:

```json
{
  "email": "operator@example.com",
  "roleId": "platform_role_id"
}
```

`PATCH /admin/v1/platform/members/:membershipId` accepts either or both fields:

```json
{
  "roleId": "platform_role_id",
  "status": "active"
}
```

Platform member role or status changes increment the user's `authVersion`, so
previously issued JWTs are rejected. Platform roles must be active,
`tenantId=null`, and belong to the current platform workspace.

`POST /admin/v1/tenants` supports optional owner bootstrapping:

```json
{
  "appId": "app_id",
  "name": "Demo Tenant",
  "status": "active",
  "initializeRoles": true,
  "owner": {
    "email": "owner@example.com",
    "displayName": "Owner",
    "password": "ChangeMe123!"
  }
}
```

`POST /admin/v1/subscriptions/open` activates a tenant subscription and creates
quota buckets for metered plan features:

```json
{
  "tenantId": "tenant_id",
  "planId": "plan_id",
  "months": 1
}
```

`POST /admin/v1/subscriptions/:id/renew` requires an idempotency key and extends
the subscription from the later of its current `endAt` and the request time.
The operation updates the tenant expiry, creates quota buckets for the renewed
period, writes an audit record, and emits `subscription.renewed`:

```json
{
  "idempotencyKey": "renew-2026-12-tenant-42",
  "months": 1
}
```

`PATCH /admin/v1/subscriptions/:id/auto-renew` accepts
`{ "enabled": true }`. Both endpoints verify that the subscription, tenant, and
plan remain in the authenticated App scope.

`POST /admin/v1/orders/:id/refund` performs a full manual refund for a paid
order. It locks the order, writes a `refunded` payment transaction and audit
record in the same database transaction, and returns the existing refund on
repeated calls:

```json
{
  "provider": "stripe",
  "providerTradeNo": "re_123",
  "reason": "Customer request"
}
```

Payment channels are configured per App. Their public `config` may contain
non-secret provider identifiers, while callback and API secrets must be supplied
through `secretRef` and the matching environment variable. Responses expose
only `secretConfigured` and redact sensitive config keys. The configuration
self-check reports missing provider fields before a channel is enabled.

`POST /admin/v1/usage/entitlements/check` verifies the active subscription,
feature enablement, and current quota bucket:

```json
{
  "tenantId": "tenant_id",
  "featureKey": "ai_text_generate",
  "metric": "count",
  "quantity": 1
}
```

## Tenant Governance API

Tenant lifecycle and qualification endpoints remain under the Admin API and
derive their App/Tenant scope from the authenticated context.

```text
POST /admin/v1/tenants/:id/suspend
POST /admin/v1/tenants/:id/restore
POST /admin/v1/tenants/:id/archive

GET   /admin/v1/verifications
POST  /admin/v1/verifications
GET   /admin/v1/verifications/:id
PATCH /admin/v1/verifications/:id
POST  /admin/v1/verifications/:id/approve
POST  /admin/v1/verifications/:id/reject
POST  /admin/v1/verifications/:id/withdraw
POST  /admin/v1/verifications/materials
GET   /admin/v1/verifications/:id/materials/:materialIndex/content
```

Lifecycle actions require a non-empty reason and revoke sessions that are
bound to the affected tenant. Archived tenants are returned through
`GET /admin/v1/tenants?status=archived`; restoring one does not recreate
deleted memberships or sessions.

### Tenant Data Export

`GET /admin/v1/tenants/:id/export` requires `tenant.export`. Platform
super-administrators, in-scope platform operators, App administrators, and
Tenant owners/admins can export only tenants inside their authenticated
App/Tenant scope. The response is a `no-store`, attachment-disposition JSON
bundle with `schemaVersion: "1.0"` and the following bounded sections:

- tenant and minimal App profile
- tenant memberships with safe user and role fields
- subscriptions, orders, quota buckets, wallet summary, and usage totals
  grouped by feature and metric
- recent support-ticket and announcement summaries
- recent audit summaries containing action, resource, actor ID, and time

Every collection is capped by `limit` (default 200, maximum 500) and reports
`returned`, `total`, `truncated`, and `skipped`. Billing or support sections
are marked `skipped` when the corresponding module is disabled for the
workspace. Row-based sections report an exact `total`; the grouped usage
section sets `total` to `null` when its result is truncated. The bundle never
includes password hashes, auth versions, tokens,
secret references, raw payment payloads, object-storage paths, support-ticket
bodies, announcement bodies, or audit before/after payloads. Successful
exports write a `tenant.export` audit event containing only the schema
version, limit, and per-section counts.

Verification material uploads use multipart field `file` and require
`tenant.verification.submit`. Only PNG, JPEG, WebP, and PDF files up to 10 MiB
are accepted; the API checks both the declared MIME type and file signature,
normalizes the display name, computes SHA-256, and stores the object in the
media object-storage configuration. The returned `objectKey` must follow
`[prefix/]verification/{appId}/{tenantId}/{safeFileName}`. Submit and update
requests reject missing markers, malformed hierarchy, and cross-App or
cross-Tenant keys. Protected content reads require
`tenant.verification.read`, resolve the object key against the stored
verification's App/Tenant scope, sniff the stored bytes again, and return
private `no-store` responses with `nosniff`, sandboxed CSP, and safe inline or
attachment disposition.

Qualification records support `company`, `individual`, and `other` subject
types with `pending`, `approved`, `rejected`, and `withdrawn` states. Material
metadata stores only a display name, object key, content type, and byte size.
Tenant users may submit, edit, or withdraw their own pending record. Platform
or App operators with `tenant.verification.review` approve or reject it, and
the conditional review update prevents two reviewers from finalizing the same
record. Verification lists are paginated and scoped to the active App/Tenant.

## Tenant API

```text
POST /tenant/v1/orders
GET  /tenant/v1/orders/:id
POST /tenant/v1/orders/:id/pay
POST /payment/webhook/:provider
```

`POST /tenant/v1/orders` uses the authenticated tenant context for `appId` and
`tenantId`; callers must not submit another tenant or arbitrary amount. The
request body is:

```json
{
  "planId": "plan_id",
  "currency": "CNY"
}
```

The order amount is derived from the selected plan. `GET
/tenant/v1/orders/:id` and `POST /tenant/v1/orders/:id/pay` only allow access
to orders in the current tenant context; cross-tenant access returns `403`.

`POST /payment/webhook/:provider` accepts provider callbacks with:

```json
{
  "orderNo": "ORD...",
  "providerTradeNo": "trade_123",
  "providerEventId": "evt_123",
  "status": "succeeded",
  "amount": 99.0,
  "currency": "CNY",
  "months": 1
}
```

Production callbacks require a configured channel `secretRef`, or the legacy
`PAYMENT_<PROVIDER>_WEBHOOK_SECRET` / `PAYMENT_WEBHOOK_SECRET` fallback, and a
valid `x-payment-signature`. The channel-specific reference takes precedence
when the callback order identifies an App payment channel.
The signature is HMAC-SHA256
over
`provider:orderNo:providerTradeNo:status:amount:currency:providerEventId`,
with amount formatted to two decimals and omitted optional fields represented
as empty strings. The header may optionally prefix the digest with `sha256=`.
When `currency` is present it must equal the order currency.

Successful payment callbacks mark the order as `paid`, create a
`payment_transactions` row, and, when the order has `planId`, open the
subscription and create quota buckets in the same database transaction.
Repeated callbacks for the same order, provider, trade number and status
are idempotent. A late failure keeps an already-paid order in the paid state.
Checkout currently bills one monthly period. The server opens one period and
records the time it processes the payment. Legacy `months` and `paidAt` fields
are accepted as callback metadata and do not determine entitlement or paid time.

## Open API

```text
POST /open/v1/ai/chat
POST /open/v1/ai/generate
POST /open/v1/rag/query
POST /open/v1/knowledge-bases/:id/query
```

AI Open API authentication:

```text
x-api-key: sk_xxx
```

or:

```text
Authorization: Bearer sk_xxx
```

The API key must be tenant-bound. `POST /open/v1/ai/chat` and
`POST /open/v1/ai/generate` check the `ai_text_generate` entitlement, create an
`ai_call_logs` row, and write `usage_ledger` after a successful provider call.
The route must resolve through `AiModelRoute -> AiModel -> AiProvider`.
When `promptKey` is supplied, the runtime resolves the active tenant/app/global
prompt, loads the published version, renders `{{variable}}` placeholders from
`variables`, and injects it before calling the provider.

OpenAI-compatible provider setup:

```json
{
  "providerKey": "openai",
  "name": "OpenAI",
  "baseUrl": "https://api.openai.com/v1",
  "secretRef": "env:OPENAI_API_KEY"
}
```

Built-in test provider seed:

```text
npm run prisma:seed:ai
```

This creates:

```text
deepseek  -> routeKey deepseek-chat, secretRef env:DEEPSEEK_API_KEY
minimax   -> routeKey minimax-chat,  secretRef env:MINIMAX_API_KEY
```

AI admin permissions:

```text
ai.provider.read
ai.provider.create
ai.provider.update
ai.model.read
ai.model.create
ai.route.create
ai.call.read
ai.prompt.read
ai.prompt.create
ai.prompt.version.create
ai.prompt.publish
```

Developer API permissions:

```text
developer.api_key.read
developer.api_key.create
developer.api_key.rotate
developer.api_key.disable
developer.webhook.read
developer.webhook.create
developer.webhook.update
developer.webhook.delete
developer.webhook.test
developer.webhook.secret.rotate
developer.webhook.delivery.read
developer.webhook.delivery.retry
```

API key scopes must be explicit and limited to:

```text
ai:*
ai:chat
ai:generate
rag:*
rag:query
knowledge:query
```

Open API authentication validates the key, expiry, scope, active App, active
Tenant, and effective module before updating `lastUsedAt`, reserving quota, or
querying knowledge. Inactive workspaces return `API_KEY_WORKSPACE_INACTIVE`;
disabled modules return `MODULE_DISABLED`.

RAG query authentication uses the same API key headers. `rag:query`, `rag:*`, or
`knowledge:query` can query tenant knowledge chunks. `POST /open/v1/rag/query`
searches across the tenant's knowledge bases; `POST
/open/v1/knowledge-bases/:id/query` restricts retrieval to one knowledge base.
Retrieval uses `knowledge_chunks.embedding_vector` with pgvector cosine distance
when embeddings are available, and falls back to keyword matching otherwise.
Provider embeddings are resolved through AI routeKey `embedding` by default, or
`KNOWLEDGE_EMBEDDING_ROUTE_KEY` when set. The selected provider must expose an
OpenAI-compatible `/embeddings` endpoint.

Inline knowledge file ingestion accepts either `content` or `chunks`:

```json
{
  "fileName": "faq.txt",
  "content": "Long text to split into searchable chunks"
}
```

Multipart uploads use `POST /admin/v1/knowledge-bases/:id/files/upload` with a
single `file` field and an optional `notes` text field. The API accepts PDF,
DOCX, TXT, Markdown, and JSON, validates both MIME type and file signature, and
enforces `KNOWLEDGE_MAX_PARSE_BYTES` (10 MB by default). The object is written
to the enabled `media` S3-compatible storage configuration. If database record
creation fails, the newly written object is removed. A successful response
contains the `FileAsset`, `KnowledgeFile`, `taskId`, and queue `jobId`; parsing
continues asynchronously.

`POST /admin/v1/knowledge-files/:id/retry` queues a fresh parse attempt and
rejects records that are currently running.
`DELETE /admin/v1/knowledge-files/:id` requires a reason, removes chunks and the
knowledge-file record, soft-deletes the file asset, and then attempts to remove
the stored object. The response reports `objectDeleted` so operators can detect
orphan cleanup failures. Upload, retry, and delete are audited with
`knowledge.file.upload`, `knowledge.file.retry`, and `knowledge.file.delete`.

When `content`/`chunks` are omitted, a `knowledge.parse_file` queue job is
created. The current parser supports text from `metadata.content`,
`metadata.text`, `data:text/plain,...`, and HTTP-accessible text object URLs
including public MinIO-style URLs. It also supports PDF and DOCX files from data
URLs, HTTP URLs, or private MinIO/S3-compatible objects. Parsed files update
`knowledge_files` and the matching `tasks` row.
Private MinIO/S3-compatible objects are read with Signature V4 through the
enabled `media` object-storage configuration, with the MinIO environment as a
single-tenant development fallback. Upload checks and creates the bucket when
needed. `MINIO_BUCKET` defaults to `openmole-media`. Legacy DOC files return
explicit failed task statuses until a dedicated parser is added.
Parser runtime limits are controlled by `KNOWLEDGE_MAX_PARSE_BYTES`,
`KNOWLEDGE_FETCH_TIMEOUT_MS`, `KNOWLEDGE_PARSE_TIMEOUT_MS`, and
`KNOWLEDGE_STORAGE_TIMEOUT_MS`. Worker retries are controlled by
`KNOWLEDGE_QUEUE_ATTEMPTS` and `KNOWLEDGE_QUEUE_BACKOFF_MS`. Upload, retry, and
delete permissions are `knowledge.file.upload`, `knowledge.file.retry`, and
`knowledge.file.delete`.

Supported webhook events:

```text
subscription.opened
ai.call.succeeded
ai.call.failed
usage.quota.exceeded
api_key.disabled
```

Webhook delivery headers:

```text
x-webhook-id
x-webhook-delivery
x-webhook-event
x-webhook-timestamp
x-webhook-signature: sha256=<hmac>
```

Webhook destinations must use HTTP or HTTPS without URL credentials. The
server rejects loopback, private, link-local, documentation, multicast, and
cloud-metadata addresses, including when any address in a DNS answer is
restricted. Redirects are followed for at most three hops with the same
validation and a pinned DNS address on every request. Delivery has one
five-second time budget and stores only a sanitized response excerpt capped at
4,000 characters.

Example body:

```json
{
  "routeKey": "chat",
  "messages": [
    {
      "role": "user",
      "content": "Hello"
    }
  ],
  "quantity": 1
}
```
