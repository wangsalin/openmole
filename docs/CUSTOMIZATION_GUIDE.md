# Customization Guide

OpenMole is an open-source administration platform for multi-tenant AI SaaS
products. It provides a working default product while keeping modules, roles,
branding, navigation, storage, model providers, and external services
replaceable.

## Deployment Profiles

`OPENMOLE_PROFILE` selects the built-in module set.

- `full` enables the standard platform plus AI Center and Knowledge/RAG.
- `core` keeps identity, tenancy, RBAC, billing, developer tools, support,
  notifications, backup, audit, and system operations while disabling AI Center
  and Knowledge routes and workers.

App and Tenant administrators can apply supported module overrides from the
console. Core modules remain required and cannot be disabled.

To add a built-in module:

1. Define its stable module ID, dependencies, permissions, menus, and profile
   policy in `src/common/modules/module-registry.ts`.
2. Register the NestJS module and route-level `@RequireModule` metadata.
3. Add navigation metadata and a lazy-loaded page in the admin console.
4. Seed permissions and menu records.
5. Add tests for profile selection, App/Tenant overrides, permissions, and
   disabled-module behavior.

## Branding and Locale

Platform super administrators can set brand name, logo, favicon, primary and
secondary colors, footer, timezone, and default locale. The public login page
and lifecycle pages load this configuration before authentication.

The frontend stores light, dark, or system theme preferences per browser.
Locale and navigation messages live in
`apps/admin-web/src/shared/i18n/messages.ts`. New user-facing pages should use
message keys rather than hard-coded labels when the page is intended for both
Chinese and English deployments.

## Roles and Permissions

RBAC combines role permissions with the active platform, App, or Tenant
context. Custom roles cannot grant permissions outside the caller's current
delegation scope.

When adding a capability:

1. Define a stable permission key.
2. Enforce it on every API route.
3. Keep App/Tenant object checks in the service layer.
4. Add the menu-to-permission mapping.
5. Add the action to the platform and Tenant role templates when appropriate.
6. Cover success, denial, cross-App, and cross-Tenant cases with tests.

Hiding a navigation item is not an authorization control.

## External Adapters

### AI Providers

AI providers use OpenAI-compatible adapters and provider-scoped environment
secret references. Provider URLs are fetched through the SSRF-safe transport,
which validates DNS, redirects, credentials, response size, and timeouts.

Add a new provider by extending the provider adapter and seed templates, then
add provider tests for authentication, errors, fallback, and secret handling.

### Payments and Wallets

The default repository includes a deterministic Mock payment provider. It
supports the complete local demo loop for checkout, signed callbacks, terminal
order states, wallet credits, refunds, and subscription effects without a
commercial merchant account.

Real Stripe, WeChat Pay, or Alipay integration belongs in an optional adapter.
Each adapter must define:

- Checkout-session creation
- Callback signature verification and replay protection
- Amount, currency, order, and App/Tenant validation
- Terminal-state handling
- Refund execution and reconciliation
- Provider event identifiers and idempotency

Do not treat the Mock provider as a real payment integration.

### Object Storage

Media and backup storage can be configured separately. The built-in client
supports S3-compatible APIs, including MinIO. Credentials are referenced by
environment-variable names and are never returned by the admin API.

Private endpoints require an explicit hostname allowlist. Metadata and link-local
addresses remain blocked even when allowlisted.

### Email

Development can use the filesystem outbox. Production uses SMTP and fails
closed when required email settings are absent. See
`docs/ACCOUNT_LIFECYCLE.md`.

## Navigation and Routes

The server returns a menu manifest with `menuKey`, `path`, `title`, `icon`,
`componentKey`, `moduleId`, `sortOrder`, and `permissionKey`. The frontend merges
that manifest with built-in navigation metadata for aliases, search keywords,
endpoints, and permission hints. The server remains authoritative for visibility
and ordering.

`moduleId` is derived from the module registry's `menuKeys`. `componentKey` is a
stable frontend contract stored in `menus.component_key`. Database values never
load executable code. Only keys registered in
`apps/admin-web/src/shared/config/componentKeys.ts` and
`apps/admin-web/src/shared/config/componentRegistry.tsx` can render a page.
Unknown keys produce a safe diagnostic placeholder, with technical details
visible only to platform super administrators.

For a new page:

1. Add typed API functions under `apps/admin-web/src/api/modules`.
2. Add domain types under `apps/admin-web/src/types`.
3. Choose a stable component key and register it in `componentKeys.ts`.
4. Add the lazy component and renderer to `componentRegistry.tsx`.
5. Add built-in navigation metadata with the same key, path, icon, endpoint,
   permissions, and search keywords.
6. Add the menu record and permission in `prisma/seed.ts`, including
   `componentKey`, `path`, `icon`, `sortOrder`, and `status`.
7. Add the menu key to the owning module in
   `src/common/modules/module-registry.ts`. Exact matches take precedence and
   nested custom keys inherit the longest matching module prefix.
8. Add loading, empty, error, permission-denied, unknown-component, and
   narrow-screen states.
9. Use the shared `DataTable`, `FilterBar`, `DrawerFrame`, and confirmation
   primitives when they fit the workflow.

To rename, reorder, move, or hide a menu, update its menu record and seed the
database. Changing `path` preserves built-in aliases so old bookmarks continue
to resolve. Changing `componentKey` without registering the new key intentionally
shows the diagnostic placeholder. A custom menu whose `menuKey` does not match a
navigation group appears under **Extensions**.

Frontend-only routes can share a server menu key when their visibility follows
the same grant. For example, user recovery supplements the user-management menu.
The merged navigation keeps those routes only while the parent menu remains
authorized.

## Backend Replacement

The frontend API boundary is concentrated under
`apps/admin-web/src/api/modules`. A deployment can keep the admin UI and replace
the NestJS backend by preserving the response contracts and authentication
headers documented in `docs/API_CONTRACT.md`.

The backend can also remain in place while selected capabilities are delegated
to external services. Keep resource ownership, authorization, idempotency, and
audit responsibility in the control plane even when the execution adapter is
remote.

## Upgrade Strategy

- Preserve Prisma migrations and apply them in order.
- Treat module IDs, permission keys, and route paths as stable contracts.
- Add migrations rather than editing deployed migration history.
- Run `npm run verify`, deployment smoke tests, Playwright, and a clean isolated
  workspace E2E before releasing an image.
- Back up PostgreSQL and object storage together.
- Run a restore drill before upgrading a deployment that contains production
  data.

## Extension Boundaries

The repository currently favors a modular monolith. It intentionally does not
load unsigned runtime plugins from database JSON. A third-party plugin system
would require a signed manifest, dependency and version checks, isolated code
execution, explicit permissions, upgrade and rollback rules, and supply-chain
review.
