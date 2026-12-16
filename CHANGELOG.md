# Changelog

All notable changes to OpenMole are documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project follows [Semantic Versioning](https://semver.org/).

The first public beta packages the verified administration baseline for broader
evaluation and community development.

## [0.1.0-beta.0] - 2026-12-16

### Added

- Multi-tenant App/Tenant control plane with server-side scope enforcement,
  scoped RBAC, platform operations and finance roles, App/platform member
  management, and session revocation.
- Email-or-phone identifier login, password recovery, email verification,
  refresh-token rotation, OAuth/OIDC, TOTP MFA, session inventory, and
  configurable authentication policy.
- AI provider, model, route, Prompt workbench, scenario catalog, Workflow
  Studio, AI call monitor, and FinOps cost attribution.
- Knowledge bases, PDF/DOCX/text upload, pgvector retrieval, RAG debugging,
  public knowledge documents, integrity checks, and knowledge usage analytics.
- Plans, subscriptions, orders, wallets, quota ledgers, Mock payment channels,
  refunds, renewals, CSV export, and versioned provider cost rules.
- Notification center with templates, scheduled announcements, safe Markdown
  preview, and delivery retry; support tickets; tenant verification materials;
  audit export; backup policies, restore drills, and object-storage settings.
- Developer API keys, scoped credentials, signed webhooks, delivery logs,
  retries, and SSRF-safe outbound requests.
- iOS-inspired responsive admin console with dynamic menus, operation-level
  permissions, light/dark/system themes, frosted surfaces, bottom sheets,
  44px mobile targets, and a browser-memory Mock mode.
- Docker Compose deployment with PostgreSQL/pgvector, Redis, MinIO, API, and
  Admin services, plus `core` and `full` profiles.

### Changed

- Replaced backend-foundation positioning with an open-source, customizable AI
  SaaS administration platform.
- Added module registration, profile-based deployment, operation-level
  frontend permission gating, server pagination, and responsive layouts.
- Updated contributor, security, conduct, support, release, and GitHub
  community guidance.
- Expanded CI to run backend/admin tests, Mock browser tests, Compose smoke
  profiles, CodeQL, and dependency review.

### Fixed

- Hardened tenant and platform boundaries, role delegation, context switching,
  old-token revocation, task access, audit redaction, and secret references.
- Fixed SSRF risks in remote knowledge ingestion, AI provider calls, and
  webhook delivery.
- Fixed quota reservation races, refund/subscription consistency, payment
  webhook channel checks, and cross-App plan binding.
- Fixed historical audit responses and AI error messages leaking sensitive
  fields.

### Security

- Added trusted-proxy handling for rate limiting.
- Moved the Admin console session out of Web Storage: access tokens remain in
  memory and refresh tokens use an HttpOnly, SameSite=Strict cookie.
- Added MIME/signature/size validation and protected reads for verification
  materials.
- Added recursive audit redaction and explicit secret-reference allowlists.
- Added dependency-review and CodeQL workflows, Dependabot configuration, and
  private security reporting guidance.
- Removed API-key-derived material from AI idempotency fingerprints and
  replaced it with HMAC-SHA256.
- Replaced stored OAuth state, binding, and exchange lookup values with
  server-keyed HMAC digests.

### Deferred

- Real Stripe, WeChat Pay, and Alipay transaction adapters.
- Real SMS delivery and production validation of external identity/email
  providers.
- Streaming AI responses, Prompt context-budget enforcement, atomic staged RAG
  index switching, OpenTelemetry, and production-scale restore certification.

[0.1.0-beta.0]: https://github.com/wangsalin/openmole/releases/tag/v0.1.0-beta.0
