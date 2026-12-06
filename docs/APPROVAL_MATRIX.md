# Approval Matrix

| Operation | Autonomous | Owner gate |
|---|---|---|
| Inspect repository, PRs, issues, CI | Yes | No |
| Edit code, CSS, static non-commercial copy, docs, tests, CI on branch | Yes | No |
| Open/update PR | Yes | No |
| Read-only DB/RPC/RLS audit, existing access, no cost | Yes | No |
| Merge PR to `main` in TiendaRamiro | Yes, branch-integration-manager only after exact-SHA READY + RELEASE APPROVED | Delegated by owner for that exact PR/head SHA |
| Automatic Cloudflare production deployment caused by that specifically approved merge | Yes, as the consequence explicitly covered by production-release-manager's RELEASE APPROVED verdict | Delegated for that exact PR/head SHA only |
| SQL writes, migrations, seeds, DDL/DML | No | Separate explicit authorization for the named project and migration |
| Change schema, RPC, SECURITY DEFINER, grants, RLS, DB permissions | No | Separate explicit authorization for the exact change |
| Alter stored products, prices, orders, users, stock or inventory | No | Separate explicit authorization for the exact data operation |
| Secrets, env vars, credentials, payments, domains, DNS, production Cloudflare config, account permissions, GitHub rulesets/branch protection | No | Separate explicit authorization for the exact change |
| Manual production deploy, promotion, rollback or emergency hotfix | No | Separate explicit authorization for the exact operation |
| Paid browser automation, paid APIs, paid Supabase branches/test environments, subscriptions or recurring services | No | Explicit budget approval; default new-service budget is zero |
| Real order, payment, purchase or transactional form as a test | Never | Prohibited; use synthetic tests only |

## Delegation protocol
1. `release-readiness` must return READY for the exact PR head SHA.
2. `production-release-manager` must return RELEASE APPROVED for that same PR/head SHA and explicitly include the automatic Cloudflare deployment consequence.
3. `branch-integration-manager` revalidates the exact SHA and merges using GitHub's PR merge operation with expected_head_sha.
4. Any missing, stale, failed, skipped-without-justification or mismatched check blocks the merge.
5. If a branch protection/ruleset blocks the merge, stop; do not weaken settings or bypass the rule.
6. Verify the merge SHA, Cloudflare deployment identity and read-only public smoke result.

This is a narrow delegation for TiendaRamiro only. It does not authorize any other production, database, data, permission, cost or infrastructure operation.
