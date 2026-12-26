# Contributing to OpenMole

OpenMole is an open-source, customizable multi-tenant AI SaaS administration
platform. Contributions are welcome from developers, operators, designers,
technical writers, translators, and integration partners.

The project is currently in public beta (`v0.1.0-beta.0`). The core control
plane, AI Ops, RAG, FinOps, operations, and Docker deployment loops are usable
for development and evaluation. Production hardening and external service
integrations are tracked in [ROADMAP.md](ROADMAP.md). Questions and design
ideas are welcome in [GitHub Discussions](https://github.com/wangsalin/openmole/discussions).

## Ways to Contribute

You do not need a commercial AI, payment, email, or object-storage account to
make a useful contribution.

- **Documentation and translation**: improve setup guides, API examples,
  screenshots, accessibility notes, and bilingual copy.
- **Frontend and UX**: build Mock-mode pages, improve responsive behavior,
  refine the iOS-inspired admin design system, and add interaction tests.
- **Backend modules**: add or improve tenant isolation, RBAC, audit coverage,
  billing, AI Ops, RAG, notifications, backup, and developer-platform modules.
- **Integrations**: add provider, storage, identity, notification, and payment
  adapters behind explicit interfaces.
- **Quality**: add regression tests, improve error messages, reduce large
  components, and strengthen CI and release automation.

Look for issues labeled `good first issue`, `help wanted`, or `documentation`.
If you want to work on a larger change, open an issue or design proposal first
so the approach can be agreed before implementation.

## Prerequisites

- Node.js 22 (the repository includes `.nvmrc`)
- npm 10 or newer
- Git
- Docker Engine or Docker Desktop with Compose v2 for integration testing
- A modern browser for Playwright tests

Install dependencies from the repository root. The backend and admin console
share one npm workspace and one lockfile.

## Choose a Development Path

### 1. Documentation, translation, and review

No running backend is required.

```bash
git checkout -b docs/describe-your-change
# edit files
git diff --check
```

If you change a Markdown file, run `npm run docs:check` and check that any
commands match the current scripts in `package.json`. The link check reads
tracked Markdown files, including local Markdown anchors, without fetching
external URLs. It ignores fenced code examples. Run
`node --test scripts/check-doc-links.test.mjs` when changing the checker.

### 2. Frontend with the Mock API

This is the fastest way to work on pages, layouts, and interactions.

PowerShell:

```powershell
npm ci
$env:VITE_OPENMOLE_MOCK = 'true'
npm run admin:dev
```

macOS or Linux:

```bash
npm ci
VITE_OPENMOLE_MOCK=true npm run admin:dev
```

Open `http://127.0.0.1:5173`. Mock mode uses browser memory and never calls the
real API. See [apps/admin-web/MOCK_DEMO.md](apps/admin-web/MOCK_DEMO.md) for
the supported pages and write operations.

Useful frontend checks:

```bash
npm run test:admin-core
npm run test:mock
npx playwright install chromium
npm run test:mock-e2e
```

### 3. Full stack with Docker

Copy the example environment file and replace the local credentials before
starting a shared or non-local stack:

```powershell
Copy-Item .env.example .env
docker compose up -d --build --wait
docker compose exec -T api npm run prisma:seed
```

The admin console is available at `http://127.0.0.1:18080`, the API at
`http://127.0.0.1:3000`, and Swagger at `http://127.0.0.1:3000/docs`.

The API applies committed Prisma migrations before it starts. Run the seed once
after the first deployment to create the default App, roles, permissions, and
administrator. The example credentials are for local evaluation only.

### 4. API on the host with Docker dependencies

The default Compose file keeps PostgreSQL, Redis, and MinIO on the private
Compose network. The development override publishes only those dependencies on
`127.0.0.1`:

```powershell
Copy-Item .env.example .env
npm ci
npm run prisma:generate
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --wait postgres redis minio
npm run prisma:migrate
npm run prisma:seed
npm run start:dev
```

Start the admin console in another terminal:

```powershell
npm run admin:dev
```

Vite proxies API paths to `http://127.0.0.1:3000` by default. Set
`API_PROXY_TARGET` when the API runs on another port.

## Verification Matrix

Run the checks that match your change. A pull request should explain any check
that was intentionally skipped.

| Change type                       | Recommended checks                                                      |
| --------------------------------- | ----------------------------------------------------------------------- |
| Documentation only                | `git diff --check`; verify links and commands                           |
| Admin UI or shared frontend logic | `npm run test:admin-core`; `npm run test:mock`; `npm run admin:build`   |
| Browser interaction               | `npm run test:mock-e2e`; add screenshots for visible UI changes         |
| Backend module or contract        | `npm run verify`; add focused `*.spec.ts` tests                         |
| Migration, seed, or permissions   | `npm run verify`; run the seed and the relevant Docker/workspace checks |
| Docker, Compose, or deployment    | `docker compose config --quiet`; `npm run test:smoke`                   |
| End-to-end behavior               | `npm run test:e2e`; use an isolated stack for `npm run test:workspaces` |

`npm run verify` runs Prisma Client generation, lint (including the admin
console), backend unit tests, admin core tests, Mock API tests, and both
production builds.

The real browser suite requires a running seeded stack:

```bash
npm run test:smoke
npm run test:e2e
```

The workspace isolation suite is intentionally destructive to test data. Run it
against a dedicated Compose project, never against a production project.
PowerShell example:

```powershell
$env:COMPOSE_PROJECT_NAME = 'openmole-workspace-test-docs'
$env:API_PORT = '13012'
$env:ADMIN_PORT = '28082'
docker compose -p openmole-workspace-test-docs up -d --build --wait
docker compose -p openmole-workspace-test-docs exec -T api npm run prisma:seed
$env:E2E_BASE_URL = 'http://127.0.0.1:13012'
npm run test:workspaces
```

## Pull Request Workflow

1. Search existing issues and discussions before starting.
2. Fork the repository and create a focused branch, for example
   `feat/prompt-workbench`, `fix/tenant-scope`, or `docs/quickstart`.
3. Keep unrelated refactors out of the pull request.
4. Add or update tests when behavior changes.
5. Update the relevant document in `docs/` and the API contract when an
   endpoint, permission, response, or migration changes.
6. Open a pull request using the repository template. Link the issue it
   addresses and include screenshots for UI changes.
7. Wait for CI and review feedback. Resolve conversations before requesting a
   final review.

Commit messages should be short and action-oriented. Conventional prefixes
such as `feat:`, `fix:`, `docs:`, `test:`, and `refactor:` are welcome.

Contributions are accepted under the repository's [MIT License](LICENSE). Do
not include code or assets that you cannot license under these terms.

## Engineering and Security Rules

- Resolve the active App and Tenant on the server. Never trust a `tenantId`
  supplied in a request body for tenant-scoped writes.
- Add an explicit RBAC permission and seed update for every new admin operation.
- Keep platform roles separate from tenant role grants.
- Add audit coverage for sensitive writes.
- Reference secrets through environment variables or approved `secretRef`
  names. Never commit `.env`, tokens, private keys, customer data, or generated
  build output.
- Validate migrations and seed changes on a fresh database. Keep rollback and
  upgrade implications in the pull request.
- Preserve the iOS-inspired responsive design system, keyboard accessibility,
  dark mode, and 44px touch targets. Document visual changes with desktop and
  narrow-screen screenshots.
- Prefer focused, readable changes over broad rewrites. Add a helper only when
  it removes real duplication or clarifies a domain boundary.

## Community Standards

- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Security Policy](SECURITY.md)
- [Support and issue routing](SUPPORT.md)
- [Roadmap](ROADMAP.md)
- [Documentation index](docs/README.md)
- [Open issues](https://github.com/wangsalin/openmole/issues)

For security issues, use private vulnerability reporting instead of opening a
public issue.
