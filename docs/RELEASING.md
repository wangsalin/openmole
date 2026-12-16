# Releasing OpenMole

This guide is for maintainers preparing a tagged release. It is a checklist,
not an instruction to publish without review.

## Versioning

OpenMole follows Semantic Versioning:

- `0.x.y-alpha.n` for early alpha snapshots.
- `0.x.y-beta.n` for broader evaluation releases.
- `1.0.0` when the public extension surface and production baseline are stable.
- Patch releases for backward-compatible fixes.
- Minor releases for backward-compatible features.
- Major releases for breaking API, data, permission, or deployment changes.

Update `package.json`, `package-lock.json`, the admin package if needed, and
[CHANGELOG.md](../CHANGELOG.md) before tagging.

## Pre-Release Checklist

- [ ] The release branch is based on a reviewed `main` commit.
- [ ] `npm ci` works from a clean checkout with Node 22.
- [ ] `npm run verify` passes.
- [ ] `npm run test:mock-e2e` passes.
- [ ] `docker compose config --quiet` passes.
- [ ] The `full` and `core` Compose profiles build, seed, and pass smoke tests.
- [ ] `npm run test:e2e` passes against the full stack.
- [ ] The isolated workspace E2E passes in a disposable Compose project.
- [ ] `npm audit --omit=dev` has no unreviewed high or critical production
      findings.
- [ ] Every Prisma migration is present and `prisma migrate status` is clean.
- [ ] Seed changes are idempotent and do not overwrite an existing
      administrator password.
- [ ] API contract, permission, configuration, upgrade, and rollback notes are
      updated.
- [ ] The release notes list known gaps and external-service assumptions.
- [ ] No secrets, private customer data, or local `.env` files are present.

## Local Verification

Run the source checks from the repository root:

```bash
npm ci
npm run verify
npm run test:mock-e2e
git diff --check
docker compose config --quiet
```

For destructive workspace tests, create a dedicated Compose project and use
its published API port. Never run the workspace suite against a production
project or delete its volumes.

## Create the Release

After the release commit is merged and CI is green:

```bash
git checkout main
git pull --ff-only
git tag -a v0.1.0-beta.0 -m "OpenMole v0.1.0-beta.0"
git push origin v0.1.0-beta.0
```

Create a GitHub Release from the tag. Use the matching changelog section as the
body and include:

- Highlights.
- Breaking changes and migration steps.
- New or changed environment variables and permissions.
- Upgrade and rollback notes.
- Known limitations and optional external-service setup.
- Container image digests, if images are published.

## Container Images

Container publishing is optional for early releases. When enabled:

- Build the API and admin images from the tagged commit.
- Publish immutable version tags and a digest.
- Attach provenance and an SBOM where the registry supports it.
- Keep a separate, explicitly documented `latest` or beta tag policy.
- Never put registry credentials, signing keys, or runtime secrets in the
  repository or build context.

## Rollback

For application rollback:

1. Stop new writes or route traffic to the last known-good deployment.
2. Restore the previous application image and configuration.
3. Follow the migration-specific rollback or forward-fix plan. Do not assume a
   database migration can be reversed by redeploying old code.
4. Verify health, authentication, tenant isolation, billing, and queue
   processing before reopening writes.
5. Record the incident and update the release notes.

Database and object-storage recovery procedures are documented in
[BACKUP_RESTORE.md](BACKUP_RESTORE.md).

## Hotfixes

Create a focused branch from the release tag or supported release branch,
apply the smallest safe fix, run the relevant verification matrix, and publish
a patch release. Security fixes may remain private until coordinated disclosure.
