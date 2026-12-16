## Summary

Describe the user-visible or architectural outcome of this pull request.

## Related Issue

Closes #

## Change Type

- [ ] Bug fix
- [ ] Feature
- [ ] Documentation or translation
- [ ] Refactor or developer experience
- [ ] Tests or CI
- [ ] Security hardening
- [ ] Breaking change

## Affected Areas

- [ ] Auth / RBAC
- [ ] App / Tenant isolation
- [ ] Billing / Usage / FinOps
- [ ] AI Ops / Prompt / Workflow
- [ ] Knowledge / RAG
- [ ] Developer API / Webhook
- [ ] Admin UI / accessibility
- [ ] Operations / backup / deployment
- [ ] Documentation / CI

## Verification

Check the commands relevant to this change and explain any skipped check.

- [ ] `npm run verify`
- [ ] `npm run test:mock-e2e`
- [ ] `docker compose config --quiet`
- [ ] `npm run test:smoke`
- [ ] `npm run test:e2e`
- [ ] `npm run test:workspaces` in an isolated Compose project
- [ ] `git diff --check`

Notes about verification:

## Data, API, and Security Impact

- [ ] No migration or seed change
- [ ] Migration or seed change is included and documented
- [ ] No API contract or permission change
- [ ] API contract, OpenAPI, permission, and seed documentation are updated
- [ ] No secrets, tokens, private keys, or customer data are included
- [ ] Tenant isolation, RBAC, audit, and SSRF/file-handling boundaries are preserved

## UI Evidence

For visible UI changes, include desktop and narrow-screen screenshots or a
short recording. Confirm keyboard labels, focus behavior, dark mode, and 44px
mobile targets where applicable.

## Release Notes

Describe any upgrade steps, rollback considerations, configuration changes, or
known limitations. Add a user-facing entry to `CHANGELOG.md` when appropriate.

## Checklist

- [ ] The change is focused and does not include unrelated formatting churn.
- [ ] Tests cover the new behavior or regression.
- [ ] Documentation and examples are updated.
- [ ] I can license this contribution under the repository's MIT License.
- [ ] I am willing to help with follow-up review or maintenance for this area.
