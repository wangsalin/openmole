# Usage Operations Maintenance

OpenMole runs a non-blocking maintenance loop for expired usage operations and
wallet point reservations. Each item is released through the existing atomic
state transition, so a cleanup retry cannot confirm and release the same
reservation twice.

## Configuration

| Variable | Default | Range | Purpose |
| --- | ---: | ---: | --- |
| `USAGE_CLEANUP_ENABLED` | `true` | boolean | Enable the background maintenance loop |
| `USAGE_CLEANUP_INTERVAL_MS` | `60000` | `5000..86400000` | Delay between completed scheduler ticks |
| `USAGE_CLEANUP_STARTUP_DELAY_MS` | `5000` | `0..300000` | Delay before the first background tick |
| `USAGE_CLEANUP_BATCH_SIZE` | `100` | `1..200` | Maximum expired operations and reservations handled per run |

The scheduler starts after application bootstrap and never blocks NestJS module
initialization. An overlap guard skips a tick while a previous cleanup is still
running.

## Admin API

`GET /admin/v1/usage/operations/health` requires
`usage.operations.read`. It returns aggregate operation states, stale pending
operations, reservation states, wallet accounting inconsistencies, and the last
background or manual run.

`POST /admin/v1/usage/operations/cleanup` requires
`usage.operations.cleanup`. The optional body accepts `appId`, `tenantId`, and a
`limit` from 1 to 200. Non-super administrators remain constrained to their
active App and Tenant context. The scheduler itself scans all Apps.

Both endpoints are exposed only when the billing module is enabled. Manual
cleanup writes an audit event with the affected scope and counts.

## Database Guardrails

Migration `20261214300000_usage_ops_hardening` adds checks for non-negative
wallet balances, reserved balances no greater than total balances, positive
reservation and usage quantities, valid HTTP statuses, and consistent wallet
transaction arithmetic.

The migration aborts with a clear error when existing rows violate a constraint.
Reconcile those rows before retrying the migration.

`wallet_transactions` and `usage_ledger` are append-only. PostgreSQL triggers
reject `UPDATE`, `DELETE`, and `TRUNCATE`, including writes made outside the
application.

## Deployment Check

After applying the migration, verify the constraints and triggers in a
non-production database before production rollout.

```sql
SELECT conname, conrelid::regclass
FROM pg_constraint
WHERE conname LIKE 'tenant_wallets_%'
   OR conname LIKE 'wallet_transactions_%'
   OR conname LIKE 'usage_operations_%'
   OR conname LIKE 'usage_ledger_%';

SELECT tgname, tgrelid::regclass
FROM pg_trigger
WHERE NOT tgisinternal
  AND tgrelid IN ('wallet_transactions'::regclass, 'usage_ledger'::regclass);
```
