# Admin UI E2E

The Playwright suite verifies the deployed administration console through a real
Chromium session. Each authenticated test creates a fresh browser context and
logs in through the API, injecting only that context's HttpOnly refresh cookie.
This preserves refresh-token rotation and avoids reusing a one-time cookie
across tests. Login rate-limit responses are retried using `Retry-After`.

## Prerequisites

Start the API and admin services first:

```powershell
docker compose up -d --wait --wait-timeout 300
npm run test:e2e:install
```

The suite reads credentials from environment variables. It prefers
`E2E_ADMIN_EMAIL` and `E2E_ADMIN_PASSWORD`, then falls back to
`DEFAULT_SUPER_ADMIN_EMAIL` and `DEFAULT_SUPER_ADMIN_PASSWORD`. The
`test:e2e` script loads `.env` when that file exists. Credentials are never
written to test reports.

Set `E2E_ADMIN_URL` when the console is not running at
`http://127.0.0.1:${ADMIN_PORT:-18080}`.

## Run

```powershell
npm run test:e2e
```

Run with a visible browser during local debugging:

```powershell
npm run test:e2e:headed
```

The default suite is read-only. It covers login, dynamic navigation, financial
operations, RAG, Workflow Studio, backups, authentication policy, sessions,
object storage, announcements, a simulated wallet API failure, and the 390px
responsive layout.

The independent Mock demo suite verifies that the console can run without an
API, that platform roles receive different finance menus, and that Workflow
Studio focus mode hides the global shell while preserving an edited draft after
exiting with `Esc`. It also covers AI Monitor multi-filter reset, Prompt
variable-schema/diff/rollback preview and dry-run flows, notification
management, in-memory knowledge upload, developer key/webhook creation, and
390px navigation without page-level horizontal overflow.

Failure screenshots, videos, traces, and the HTML report are written to ignored
`test-results` and `playwright-report` directories.
