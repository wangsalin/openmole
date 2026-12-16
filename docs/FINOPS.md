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

### Worked example: one tenant, two calls

With billing enabled, use an authenticated session with `billing.provider_cost.read`.
The following request filters one UTC day by provider, model and modality.
Both date bounds are inclusive. All identifiers and amounts are synthetic.

```http
GET /admin/v1/finance/provider-costs/summary?from=2026-01-15T00:00:00Z&to=2026-01-15T23:59:59.999Z&providerKey=demo&modelKey=small&modality=text HTTP/1.1
Host: admin.example.com
Authorization: Bearer <access-token>
X-App-Id: app-demo
X-Tenant-Id: tenant-demo
```

Check `scope` in the response. For a tenant member, the server uses the
authorized App and Tenant even if the query supplies different `appId` or
`tenantId` values. An App-scoped member sees the App across tenants
(`tenantId: null`). A super administrator can override the scope with those
query parameters.

```json
{
  "scope": { "appId": "app-demo", "tenantId": "tenant-demo" },
  "period": { "from": "2026-01-15T00:00:00.000Z", "to": "2026-01-15T23:59:59.999Z" },
  "currency": "UNSPECIFIED",
  "currencyMode": "unspecified",
  "currencyNote": "AiCallLog.costAmount does not persist a currency snapshot. Amounts are returned in their original unit without FX conversion; cost-rule currencies apply only to pricing governance.",
  "aiEnabled": true,
  "metrics": {
    "totalCost": 4, "failedSunkCost": 1, "callCount": 2,
    "failedCount": 1, "totalTokens": 100, "averageCallCost": 2
  },
  "dailyTrend": [
    {
      "date": "2026-01-15",
      "totalCost": 4, "failedSunkCost": 1, "callCount": 2,
      "failedCount": 1, "totalTokens": 100, "averageCallCost": 2
    }
  ],
  "byProvider": [
    {
      "key": "demo", "label": "demo", "providerKey": "demo",
      "totalCost": 4, "failedSunkCost": 1, "callCount": 2,
      "failedCount": 1, "totalTokens": 100, "averageCallCost": 2, "sharePercent": 100
    }
  ],
  "byModel": [
    {
      "key": "demo/small", "label": "demo / small",
      "providerKey": "demo", "modelKey": "small", "modality": "text",
      "totalCost": 4, "failedSunkCost": 1, "callCount": 2,
      "failedCount": 1, "totalTokens": 100, "averageCallCost": 2, "sharePercent": 100
    }
  ],
  "byModality": [
    {
      "key": "text", "label": "text", "modality": "text",
      "totalCost": 4, "failedSunkCost": 1, "callCount": 2,
      "failedCount": 1, "totalTokens": 100, "averageCallCost": 2, "sharePercent": 100
    }
  ],
  "byWorkflow": [
    {
      "key": "workflow:wf-demo", "label": "Digest",
      "workflowId": "wf-demo", "workflowKey": "digest", "workflowName": "Digest",
      "attribution": "workflow", "runCount": 1,
      "totalCost": 3, "failedSunkCost": 0, "callCount": 1,
      "failedCount": 0, "totalTokens": 80, "averageCallCost": 3, "sharePercent": 75
    },
    {
      "key": "unattributed", "label": "unattributed",
      "workflowId": null, "workflowKey": null, "workflowName": null,
      "attribution": "unattributed", "runCount": 0,
      "totalCost": 1, "failedSunkCost": 1, "callCount": 1,
      "failedCount": 1, "totalTokens": 20, "averageCallCost": 1, "sharePercent": 25
    }
  ],
  "byRoutePrompt": [
    {
      "key": "route:notes|prompt:brief", "label": "notes / brief",
      "routeKey": "notes", "promptKey": "brief", "attribution": "route_prompt",
      "totalCost": 4, "failedSunkCost": 1, "callCount": 2,
      "failedCount": 1, "totalTokens": 100, "averageCallCost": 2, "sharePercent": 100
    }
  ],
  "workflowAttribution": {
    "mode": "source_type_source_id",
    "exactScenarioAttribution": false,
    "attributedCallCount": 1, "attributedCost": 3,
    "attributedCostSharePercent": 75, "attributedRunCount": 1,
    "unattributedCallCount": 1, "unattributedCost": 1,
    "unattributedCostSharePercent": 25,
    "note": "Workflows are attributed through AiCallLog.sourceType=workflow_test_run and sourceId=WorkflowTestRun.id. Prompt scenarios do not store scenarioId, so routeKey/promptKey is reported as an entry-point dimension without inferring a specific scenario."
  }
}
```

- **Reconcile the cost.** One call belongs to a Digest run and costs 3.
  The failed call has no matching run and costs 1. In `workflowAttribution`,
  3 attributed (75%) plus 1 unattributed (25%) equals `metrics.totalCost`
  of 4. That total already includes `failedSunkCost`.
- **Compare breakdowns.** Both calls used the same route and prompt, so
  `byRoutePrompt` groups them together. Each breakdown partitions the same
  total. Adding the route cost to the workflow cost would count both calls twice.
- **Display units.** With `currencyMode: "unspecified"`, show the recorded
  amounts without a currency symbol. No FX conversion takes place.

With `OPENMOLE_PROFILE=core` or `ai-center` disabled for this scope, the same
authorized request returns `aiEnabled: false`. The scope, period and currency
metadata remain. Metrics and attribution counts, costs and shares are zero,
`dailyTrend` contains a zero-valued point for the requested day, and all five
breakdown arrays are empty. Check `aiEnabled` to distinguish this case from
an enabled workspace with no matching calls.

## Seed requirements

Add these permission keys:

```text
billing.provider_cost.read
billing.provider_cost.update
billing.provider_cost.review
```

Add menu `billing.providerCosts` at `/finance/provider-costs` with `billing.provider_cost.read`.

Grant all three permissions to `platform_finance`. Grant read access to `platform_operator` when operational cost visibility is required. The platform super administrator receives every seeded permission through the existing seed loop.
