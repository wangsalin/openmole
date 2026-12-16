# GitHub Community Operations

This document turns the open-source intent into concrete repository settings and
maintainer habits. Remote settings must be applied while authenticated as a
repository maintainer.

## Repository Profile

Use a description that matches the current product:

```text
Open-source, customizable multi-tenant AI SaaS administration platform
```

Keep the repository homepage pointed at the README or a future public demo.
Maintain topics that help developers discover the project, for example:

```text
ai-saas, admin-console, multi-tenant, rbac, nestjs, react, prisma,
postgresql, pgvector, promptops, rag, finops, docker, saas-boilerplate
```

## Security and Supply Chain

Enable these repository features in GitHub settings:

- Private vulnerability reporting.
- Dependabot alerts and Dependabot security updates.
- Secret scanning and push protection where available.
- CodeQL code scanning for JavaScript and TypeScript.
- Dependency review on pull requests.
- Branch protection or a ruleset for `main`.

The repository includes workflows for CI, CodeQL, dependency review, and
Dependabot. They become active after the workflow files are pushed to the
default branch.

## Discussions

Enable Discussions and create these initial categories:

| Category      | Purpose                                            |
| ------------- | -------------------------------------------------- |
| Announcements | Maintainer announcements and releases              |
| General       | Project and deployment conversation                |
| Ideas         | Feature and architecture proposals                 |
| Q&A           | Setup, usage, and troubleshooting questions        |
| Show and tell | Custom deployments, integrations, and screenshots  |
| Integrations  | Adapter requests and provider implementation notes |

Use issues for reproducible bugs and scoped work items. Keep security reports in
private advisories.

## Labels

Create a small, consistent label set before inviting contributors:

- `good first issue`
- `help wanted`
- `needs-triage`
- `needs-repro`
- `blocked`
- `area:auth-rbac`
- `area:tenancy`
- `area:billing-payment`
- `area:ai-workflow`
- `area:knowledge-rag`
- `area:frontend`
- `area:ops-backup`
- `area:devx-docs`
- `priority:p0`
- `priority:p1`
- `priority:p2`
- `breaking-change`

Good first issues should be small, unblocked, and include a verification
command. Do not label a security-sensitive or architecture-wide change as a
good first issue.

## Branch Protection

After the first workflow run, protect `main` with a ruleset or branch
protection rule:

- Require pull requests before merging.
- Block force pushes and branch deletion.
- Require the branch to be up to date before merging.
- Require conversations to be resolved.
- Require the CI checks below.
- Prefer squash merges and delete merged branches.

Required check names should include the jobs defined by the workflows:

- `Lint, unit tests and builds`
- `Admin mock browser E2E`
- `Docker Compose smoke (full)`
- `Docker Compose smoke (core)`
- `Analyze JavaScript and TypeScript`
- `Review dependency changes`

While the project has a single maintainer, a review requirement of zero
approvals can be used temporarily. Raise it to at least one approval as soon as
another trusted maintainer is available.

## First Contributor Campaign

1. Reply to the existing early-contributor question with concrete entry points,
   not only an invitation.
2. Publish 5 to 10 `good first issue` items covering documentation, UI,
   tests, and adapter boundaries.
3. Keep each issue under one focused pull request and respond to first-time
   contributors with specific next steps.
4. Invite repeat contributors to review small PRs and propose domain ownership.
5. Update `CODEOWNERS` as maintainers take responsibility for modules.

Suggested reply structure for an early-contributor question:

```text
Thanks for asking. OpenMole is being prepared as an open-source,
customizable AI SaaS admin platform. You can start with:

1. a documentation or translation issue;
2. a Mock-mode UI improvement;
3. a small backend test or tenant/RBAC regression;
4. an adapter proposal for a provider or storage service.

Start with CONTRIBUTING.md and ROADMAP.md. Issues labeled good first issue
include the files, expected behavior, and verification command. If you have a
specific use case, open a design proposal so we can agree on the boundary
before implementation.
```

## Release and Maintainer Rhythm

- Triage new issues and dependency PRs weekly.
- Review security-sensitive changes with a second maintainer when available.
- Publish releases from a reviewed tag using [RELEASING.md](RELEASING.md).
- Review stale Dependabot major upgrades deliberately; do not merge breaking
  upgrades just to clear the queue.
- Keep the roadmap and `good first issue` list current.
- Record major decisions in issues or discussions so contributors can
  understand why a boundary exists.

## Remote Setup Status

The repository's public `main` can lag the local development baseline until
the maintainer authenticates, reviews, commits, and pushes. Applying the
settings above is a separate authenticated step. Do not claim Discussions,
branch protection, releases, or security features are active until they are
verified in GitHub.
