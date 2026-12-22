# OpenMole Quick Start

This guide is the shortest path from a clean checkout to a running OpenMole
development environment.

OpenMole is an open-source control plane for AI products: identity and
multi-tenancy, RBAC, model routing, usage and cost governance, PromptOps,
knowledge/RAG, workflows, webhooks, and an admin console.

## Choose your first path

| Goal | Path |
| --- | --- |
| Review the admin UI without a backend | [Mock frontend](#path-a-mock-frontend) |
| Run the complete local stack | [Docker Compose](#path-b-full-stack-with-docker-compose) |
| Develop the API on the host | [Host API](#path-c-api-on-the-host) |

## Prerequisites

- Node.js 22 and npm 10+
- Git
- Docker Desktop or Docker Engine with Compose v2 for the full stack

Install from the repository root. The API and admin console share one npm
workspace and one lockfile.

## Path A: Mock frontend

This is the fastest way to inspect the admin console. It uses browser memory and
does not call a real API or require provider credentials.

### PowerShell

```powershell
npm ci
$env:VITE_OPENMOLE_MOCK = 'true'
npm run admin:dev
```

### macOS/Linux

```bash
npm ci
VITE_OPENMOLE_MOCK=true npm run admin:dev
```

Open http://127.0.0.1:5173.

Useful checks:

```bash
npm run test:admin-core
npm run test:mock
npm run test:mock-e2e
```

## Path B: Full stack with Docker Compose

Use this path to run PostgreSQL, Redis, MinIO, the NestJS API, and the admin
console together.

```bash
cp .env.example .env
# On PowerShell use: Copy-Item .env.example .env
docker compose up -d --build --wait
docker compose exec -T api npm run prisma:seed
```

Open:

- Admin console: http://127.0.0.1:18080
- API: http://127.0.0.1:3000
- Swagger: http://127.0.0.1:3000/docs
- Health: http://127.0.0.1:3000/health

For local evaluation only, the seeded account is documented in the root
README. Replace all example credentials before using a shared environment.

To run without AI/RAG modules:

```bash
OPENMOLE_PROFILE=core docker compose up -d --build --wait
```

On PowerShell:

```powershell
$env:OPENMOLE_PROFILE = 'core'
docker compose up -d --build --wait
```

## Path C: API on the host

Use Docker only for PostgreSQL, Redis, and MinIO, then run the API locally.

```bash
npm ci
npm run prisma:generate
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --wait postgres redis minio
npm run prisma:migrate
npm run prisma:seed
npm run start:dev
```

The API listens on http://127.0.0.1:3000 by default. Set `PORT` if that
port is already in use.

## First verification

Before changing code, run the baseline checks:

```bash
npm run verify
npm run test:mock-e2e
docker compose config --quiet
```

For a backend or deployment change, also run the relevant domain test, such as
`npm run test:knowledge`, `npm run test:payment`, or
`npm run test:workspaces` in an isolated Compose project.

## Where to go next

- Product boundary and current status: [Project overview](PROJECT_OVERVIEW.md)
- Development paths and pull requests: [Contributing](../CONTRIBUTING.md)
- API and identity contracts: [API contract](API_CONTRACT.md)
- AI/RAG implementation: [Knowledge upload](KNOWLEDGE_UPLOAD.md)
- Roadmap and starter tasks: [Roadmap](../ROADMAP.md)
- Questions and proposals: [Discussions](https://github.com/wangsalin/openmole/discussions)

If a command fails on a clean checkout, open an issue with the command, Node
version, Docker version, and the first relevant error block. Do not paste
secrets or full environment files.
