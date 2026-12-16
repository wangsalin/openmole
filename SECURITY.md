# Security Policy

## Supported Versions

OpenMole is currently a late-alpha / verified-beta baseline. Until the first
tagged release, security fixes target the `main` branch. After releases begin,
the latest beta minor and the current stable minor are supported.

| Version                  | Security support                    |
| ------------------------ | ----------------------------------- |
| `main`                   | Supported during active development |
| Latest tagged beta       | Supported when published            |
| Older beta or alpha tags | Not supported                       |

## Reporting a Vulnerability

Do not open a public issue, discussion, or pull request for a suspected
vulnerability.

Use GitHub's private vulnerability reporting:

```text
https://github.com/wangsalin/openmole/security/advisories/new
```

If private reporting is unavailable, open a minimal public issue asking the
maintainer for a confidential reporting channel. Do not include vulnerability
details, credentials, customer data, or reproduction steps in that issue.

Please include:

- A concise description of the issue and its impact.
- Affected endpoints, modules, versions, or commits.
- Reproduction steps or a minimal proof of concept.
- Required configuration, including whether the issue affects the `core` or
  `full` profile.
- Any suggested mitigation or patch.

Maintainers aim to acknowledge reports within 3 business days and provide an
initial assessment within 7 business days. These are best-effort targets, not
a contractual service-level agreement. Please allow time for a fix and
coordinated disclosure before publishing details.

## Scope

Security reports are especially valuable for:

- App, Tenant, platform, or role-boundary bypasses.
- Authentication, session revocation, OAuth/OIDC, TOTP, and password-reset
  flaws.
- Missing RBAC checks, cross-tenant object access, or privilege escalation.
- Payment webhook signature bypass, quota or ledger manipulation, and refund
  authorization flaws.
- SSRF, unsafe file upload or parsing, object-storage path traversal, and
  secret leakage.
- Audit-log redaction failures and sensitive data exposure.

The following are generally out of scope:

- Vulnerabilities in third-party services that cannot be reproduced in
  OpenMole.
- Missing production hardening in an explicitly local development or Mock
  configuration.
- Self-XSS, social engineering, denial of service caused only by unrealistic
  resource exhaustion, or reports without a reproducible security impact.

## Safe Research

Good-faith research should avoid privacy violations, data destruction, service
disruption, and interaction with other users' accounts or data. Stop testing
and report the issue if you encounter real customer data or a production
outage.

## Secret Handling

Never commit:

- `.env` files
- Real API keys or AI provider keys
- Payment provider secrets
- JWT or encryption secrets
- Object-storage credentials
- SMTP credentials or Webhook signing secrets
- Private customer data

Use `.env.example` and approved environment references such as:

```text
secretRef: env:OPENAI_API_KEY
```

If a secret was exposed, rotate it immediately before opening a public issue or
pull request.

## Security Design Priorities

Security-sensitive changes must preserve:

- Tenant data isolation and server-resolved App/Tenant context.
- RBAC checks and role-delegation boundaries.
- Session revocation, refresh-token rotation, and MFA behavior.
- API-key hashing, scope checks, and App/Tenant lifecycle checks.
- Payment webhook signature validation and idempotency.
- SSRF-safe outbound requests and bounded file parsing.
- Audit logging and recursive redaction for sensitive mutations.
- Bounded queue retries, timeouts, and response-size limits.

## Production Hardening

Before production use, verify:

- Strong `JWT_SECRET`, `AUTH_CONFIG_ENCRYPTION_KEY`, and administrator
  credentials.
- HTTPS-only deployment and an explicit `CORS_ORIGINS` allowlist.
- Redis-backed rate limits, centralized logs, request IDs, and monitoring.
- Database and object-storage backups with a tested restore procedure.
- Queue, provider, payment, and backup failure alerts.
- Dependency scanning, secret scanning, and a review of the deployment
  topology.
