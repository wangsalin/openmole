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

## Verified Remote State

The following state was verified in `wangsalin/openmole` on 2026-12-16 after
pull request #15 was merged:

- `main` points to the reviewed Beta baseline, and the post-merge CI and
  CodeQL runs passed.
- The active `Protect main` ruleset blocks deletion and force pushes, requires
  linear history and pull requests, requires conversation resolution, and
  requires the CI, Compose smoke, CodeQL, and dependency-review checks.
- Only squash merge is enabled, and merged head branches are deleted
  automatically.
- Discussions is enabled with Announcements, General, Ideas, Polls, Q&A, and
  Show and tell categories.
- The repository description, documentation homepage, topics, domain labels,
  triage labels, priority labels, and three roadmap milestones are configured.
- Private vulnerability reporting, secret scanning, push protection,
  Dependabot alerts, and Dependabot security updates are enabled.
- `v0.1.0-beta.0` is published as a GitHub Pre-release.
- Eight scoped contribution tasks were opened for the Beta milestone, and
  Issue #8 received a public reply.

GitHub reported non-provider secret patterns and validity checks as disabled
after the settings update. Recheck those settings when repository plan or
feature availability changes. Dependabot also still reports four
medium-severity development-chain alerts after its post-merge rescan, so the
dependency queue remains active work.
