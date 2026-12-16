# OpenMole Roadmap

OpenMole is building an open-source, customizable multi-tenant AI SaaS
administration platform. This roadmap describes outcomes and priorities rather
than fixed delivery dates.

The `v0.1.0-beta.0` baseline is a verified beta release intended for evaluation,
self-hosting, and community development.
It includes the core control plane, AI Ops, RAG, FinOps, operations, backup,
developer APIs, and a responsive iOS-inspired admin console. Production
hardening and ecosystem integrations remain active work.

## Completed: Release Hardening

The first public baseline is now reproducible for external contributors.

- Landed the development baseline in reviewable commits through pull request
  #15.
- Enabled CI on `main` and pull requests, including the `full` and `core`
  Compose profiles.
- Protected `main` with a ruleset, required checks, linear history, and review
  conversation resolution.
- Published clean-clone paths for Docker, host development, and Mock mode.
- Published `v0.1.0-beta.0` with upgrade, rollback, and known-boundary notes.
- Created eight scoped `good first issue` and `help wanted` tasks.
- Added CODEOWNERS coverage for security-sensitive modules.

## Current Focus: Beta Completeness

These items make the product easier to adopt and contribute to:

- Expand maintainer coverage and keep the public issue and dependency queues
  triaged.
- Complete external SMTP, OAuth/OIDC, TOTP, and optional SMS provider validation.
- Add Owner transfer and a broader write-operation RBAC browser matrix.
- Finish bilingual UI coverage and consistent date, number, and currency
  formatting.
- Unify server pagination, sorting, deep links, and batch actions across list
  pages.
- Split large frontend modules and reduce the largest production bundle.
- Expand API contract examples and generated OpenAPI documentation.
- Add adapter guides and reference implementations for external services.

## RC Production Hardening

Before a production-ready release:

- Add OpenTelemetry traces, business metrics, queue/provider/payment/backup
  alerts, and operational dashboards.
- Validate PostgreSQL and object-storage restore procedures at realistic data
  volumes.
- Add migration rollback, upgrade, and multi-instance recovery exercises.
- Add streaming AI responses, Prompt context-budget enforcement, and
  visualization for Workflow runs.
- Add atomic staged RAG index switching and production-scale retrieval tests.
- Complete accessibility, keyboard, mobile, and cross-browser regression
  coverage.
- Run independent security review and load testing on the documented deployment
  topology.

## v1.0 and Ecosystem

The v1.0 track focuses on a stable extension surface:

- Plugin and module manifest conventions with an external module SDK.
- Additional storage, backup, identity, notification, and AI provider adapters.
- SSO/SCIM and enterprise identity-directory support.
- Feature flags, controlled rollouts, audit replay, and configuration history.
- Versioned container images with provenance, SBOMs, and signed releases.
- Deployment guides for single-node, container-orchestrated, and multi-region
  topologies.
- A curated example gallery for customizable AI SaaS admin experiences.

Real Stripe, WeChat Pay, and Alipay transaction APIs are optional adapters. The
open-source core ships with a Mock payment provider and an auditable manual
operations loop so contributors can develop billing workflows without
commercial credentials.

## Good First Issue Tracks

Maintainers can turn the following into small, reviewable issues:

- Add a missing English or Chinese label to an admin page.
- Add a Mock-mode fixture and screenshot test for one page.
- Document one API endpoint with request, response, permission, and error
  examples.
- Add a focused regression test for a tenant-scope or RBAC boundary.
- Add an adapter interface test or a provider request fixture.
- Improve an empty state, loading state, or mobile table layout.
- Add a Docker health check or deployment smoke assertion.
- Add a link checker or documentation validation script.

Good first issues should include the expected outcome, relevant files, a
verification command, and any security boundary that must not be weakened.

## How Priorities Change

Open a GitHub issue or discussion for a new use case, integration, or design
proposal. Maintainers prioritize work by user impact, security risk, maintenance
cost, and whether it strengthens the reusable open-source core.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution process and
[docs/GITHUB_COMMUNITY.md](docs/GITHUB_COMMUNITY.md) for community operations.
