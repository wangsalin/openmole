# OpenMole Documentation

Use this index to find the right document without searching the repository.

## Start Here

| Document                                          | What it answers                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| [README](../README.md)                            | Product overview, feature map, and community links                |
| [Quick Start](QUICKSTART.md)                       | First-run paths for Mock, Docker Compose, and host development    |
| [Roadmap](../ROADMAP.md)                          | Current priorities, release phases, and Good First Issue tracks    |
| [Contributing](../CONTRIBUTING.md)                | Development paths, test matrix, PR workflow, and engineering rules |
| [Support](../SUPPORT.md)                          | Where to ask questions, report bugs, and propose integrations      |
| [Security](../SECURITY.md)                        | Supported versions, private reporting, scope, and secret handling  |
| [Code of Conduct](../CODE_OF_CONDUCT.md)          | Community expectations and enforcement                             |
| [Changelog](../CHANGELOG.md)                      | User-visible changes and release history                           |
| [Mock demo guide](../apps/admin-web/MOCK_DEMO.md) | Zero-backend frontend development and visual review                |

## Product and Architecture

| Document                                               | What it answers                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| [Project overview](PROJECT_OVERVIEW.md)                | Current capability inventory, implementation boundaries, and status           |
| [Admin console blueprint](ADMIN_CONSOLE_BLUEPRINT.md)  | Navigation, information architecture, and page-level admin design             |
| [UI design system](UI_DESIGN_SYSTEM.md)                | iOS-inspired visual language, components, accessibility, and responsive rules |
| [Customization guide](CUSTOMIZATION_GUIDE.md)          | Modules, profiles, branding, menus, roles, and adapter customization          |
| [Implementation specification](IMPLEMENTATION_SPEC.md) | Architecture decisions, domain boundaries, and remaining implementation work  |

## API and Identity

| Document                                  | What it answers                                                            |
| ----------------------------------------- | -------------------------------------------------------------------------- |
| [API contract](API_CONTRACT.md)           | Admin, tenant, open API, authentication, and response conventions          |
| [Account lifecycle](ACCOUNT_LIFECYCLE.md) | Registration, recovery, verification, OAuth, MFA, sessions, and revocation |
| [Usage maintenance](USAGE_MAINTENANCE.md) | Quota, wallet, ledger, and usage lifecycle behavior                        |

## AI, Knowledge, and Finance

| Document                                | What it answers                                                            |
| --------------------------------------- | -------------------------------------------------------------------------- |
| [FinOps](FINOPS.md)                     | Cost rules, attribution, currency semantics, reconciliation, and reporting |
| [Knowledge upload](KNOWLEDGE_UPLOAD.md) | File validation, storage, parsing, RAG indexing, and failure handling      |

## Operations and Quality

| Document                                        | What it answers                                                    |
| ----------------------------------------------- | ------------------------------------------------------------------ |
| [Development workflow](DEVELOPMENT_WORKFLOW.md) | Local development, verification commands, and acceptance scripts   |
| [Backup and restore](BACKUP_RESTORE.md)         | Local/S3 backup policies, verification, and restore drills         |
| [Observability](OBSERVABILITY.md)               | Health checks, request IDs, logs, metrics, and operational signals |
| [UI and browser E2E](UI_E2E.md)                 | Mock and real browser test coverage and responsive checks          |
| [Production readiness](PRODUCTION_READINESS.md) | Current beta baseline, remaining risks, and production hardening   |

## Maintainers

| Document                                           | What it answers                                                                         |
| -------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [GitHub community operations](GITHUB_COMMUNITY.md) | Repository settings, labels, Discussions, branch protection, and contributor onboarding |
| [Releasing](RELEASING.md)                          | Semantic versioning, release checklist, migration notes, and rollback                   |

## Documentation Status

Documents describe the current development baseline unless they explicitly mark
an item as planned or deferred. When code and documentation disagree, open an
issue and update the relevant contract or workflow document in the same pull
request as the code change.
