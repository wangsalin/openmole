# AI Provider FinOps

`/finance/provider-costs` provides platform and scoped cost analytics for AI calls. It is backed by the costs already stored on `AiCallLog` and the usage ledger written by the AI runtime.

## Accounting semantics

- `AiCallLog.costAmount` is the accounting source of truth. Historical calls are never recalculated from a newer cost rule.
- Failed, cancelled, or otherwise non-`succeeded` calls remain visible as failed sunk cost.
- A modality breakdown joins `providerKey` and `modelKey` to the AI provider/model catalog. Missing catalog entries are treated as `text`.
- Cost rules are governance records for future provider pricing. They do not rewrite historical `AiCallLog` or `UsageLedger` rows.
- `AiCallLog.costAmount` does not yet store a currency snapshot. Aggregate analytics therefore return `currency: "UNSPECIFIED"`, `currencyMode: "unspecified"`, and a `currencyNote`; the API never labels mixed or unlabeled historical costs as USD.
- Cost rules require a three-letter uppercase ISO currency code, but no FX conversion is performed. Strict multi-currency reporting requires adding a currency snapshot to each AI call log and applying an explicit exchange-rate policy.
- `byProvider`, `byModel`, `byModality`, `byWorkflow`, and `byRoutePrompt` include `sharePercent` so cost structure can be inspected without recomputing totals client-side.

## Attribution semantics

- Workflow cost attribution follows the persisted chain `AiCallLog.sourceType = "workflow_test_run"` -> `sourceId = WorkflowTestRun.id` -> `workflowId`. The join also matches App and Tenant ownership, preventing cross-workspace attribution.
- Calls that cannot be linked to an in-scope workflow appear in an explicit unattributed bucket. `workflowAttribution` reports attributed and unattributed call counts, cost, share, and run count.
- Prompt and route costs are grouped by `routeKey` and `promptKey`. `AiCallLog` does not persist a scenario ID, so `workflowAttribution.exactScenarioAttribution` is always `false` and the UI labels this view as a route/prompt entry breakdown rather than a fabricated scenario ranking.
- When `OPENMOLE_PROFILE=core` or the current App/Tenant has `ai-center` disabled, analytics and rule endpoints return safe empty responses after permission checks instead of querying disabled AI tables.

## Versioned cost rules

Rules have a provider, model, modality, currency, effective window, version, review state, and one or more of:

- input price per million tokens
- output price per million tokens
- unit price per call or generated asset

New rules start as `draft`. Only platform roles with the review permission can approve or reject them. Approval closes the previous open-ended effective window at the new rule's start time. A rule cannot overlap a later scheduled rule.

Disabling an active rule ends it at the current time. Retired and rejected rules remain queryable as history.

## API

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/admin/v1/finance/provider-costs/summary` | `billing.provider_cost.read` |
| GET | `/admin/v1/finance/provider-costs/details` | `billing.provider_cost.read` |
| GET | `/admin/v1/finance/provider-cost-rules` | `billing.provider_cost.read` |
| GET | `/admin/v1/finance/provider-cost-rules/catalog` | `billing.provider_cost.read` |
| GET | `/admin/v1/finance/provider-cost-rules/:id` | `billing.provider_cost.read` |
| POST | `/admin/v1/finance/provider-cost-rules` | `billing.provider_cost.update` |
| PATCH | `/admin/v1/finance/provider-cost-rules/:id` | `billing.provider_cost.update` |
| POST | `/admin/v1/finance/provider-cost-rules/:id/review` | `billing.provider_cost.review` |
| POST | `/admin/v1/finance/provider-cost-rules/:id/disable` | `billing.provider_cost.update` |

Analytics accept `appId`, `tenantId`, `providerKey`, `modelKey`, `modality`, `from`, and `to`. Tenant and App context headers are enforced server-side, so query parameters cannot widen a tenant-scoped caller's access.

The summary response keeps the existing `metrics`, `dailyTrend`, `byProvider`, `byModel`, and `byModality` fields and adds:

```text
currency
currencyMode
currencyNote
byWorkflow[]
byRoutePrompt[]
workflowAttribution
```

Detail rows also return `currency`, `currencyMode`, `currencyNote`, and `aiEnabled`, with the same server-side App/Tenant scope.

## Seed requirements

Add these permission keys:

```text
billing.provider_cost.read
billing.provider_cost.update
billing.provider_cost.review
```

Add menu `billing.providerCosts` at `/finance/provider-costs` with `billing.provider_cost.read`.

Grant all three permissions to `platform_finance`. Grant read access to `platform_operator` when operational cost visibility is required. The platform super administrator receives every seeded permission through the existing seed loop.
