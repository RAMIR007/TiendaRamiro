---
name: production-release-control
description: Mandatory operational procedure for exact-SHA release review, delegated production authorization, controlled PR merging, rollback planning, and post-release verification.
---
# Production Release Control

## Purpose
This skill governs every PR merge to `main` and production-impacting release for RamiroX Market. It is used by `.github/agents/production-release-manager.agent.md` and `.github/agents/branch-integration-manager.agent.md`. It is a procedure, not an always-running service.

## Non-negotiable rules
1. Zero-cost default. No paid service, plan, runner, browser provider or API without explicit budget approval.
2. No direct pushes to `main`; work through pull requests.
3. Never bypass branch protection or required checks.
4. Never merge based on a green check from an older or different commit.
   Exception: for docs/agent/Skill/release-governance-only changes, prior successful tests/Preview may be reused if Git blob SHA comparison proves every relevant deployable/test path is identical to the current merge ref. Record the tested SHA, current merge ref and compared path count; never claim the current SHA was directly tested. The automated preflight requires `<!-- VERIFIED_EQUIVALENT_CHECK_SHA=<40-hex-source-sha> -->` in the PR body and independently verifies the source commit, applicable checks and governance-only diff.
5. No SQL writes, migration execution, schema/RPC/SECURITY DEFINER/grant/RLS changes, commercial data changes, secrets, DNS, payments, permissions or production configuration changes under this delegation. Restoring already-applied migration source files is permitted only under the documented `READ_ONLY_REMOTE_STATE_MATCH` exception and never authorizes running them.
6. Never use production accounts or real customer/order/payment data in tests.
7. Never expose tokens, secret values, customer data or sensitive response bodies.
8. The existing protected release workflow remains read-only; it does not merge or deploy.

## Delegated authority
The repository owner has delegated two narrowly separated responsibilities for `RAMIR007/TiendaRamiro`:
- `production-release-manager`: may issue RELEASE APPROVED for an exact PR/head SHA and authorize only the automatic Cloudflare production deployment triggered by merging that exact PR, if every mandatory gate passes.
- `branch-integration-manager`: may merge that exact PR to `main` only after receiving RELEASE APPROVED and release-readiness READY for the same head SHA.

Neither profile may expand this scope to another repository or another PR. Neither may authorize manual deploy, promotion, rollback, DB changes, protected settings, spending or other restricted operations.

## Release procedure
### A. Pin the candidate
Record PR number, base SHA, current head SHA, current PR merge_commit_sha, changed paths and expected Cloudflare production build consequence. If any value changes, restart validation. When the PR head is behind main, confirm the merge ref combines the current main SHA and exact head SHA, and that checks tested that merge ref.

### B. Collect evidence
- `release-readiness`: READY for the exact head SHA.
- Quality: tests and build successful for the exact head SHA.
- Security/dependency audit: successful for the exact head SHA when package.json, package-lock.json, or Dependabot configuration changes. Workflow changes require a separate security review; the npm audit is not a substitute for workflow security review.
- Browser journeys: successful for customer-facing changes, using synthetic fixtures and no production writes.
- Cloudflare Preview: require exact-SHA evidence for deployable changes; Preview may be NOT APPLICABLE for docs-only changes with no Workers Builds check. Production build: every merge to `main` has been observed to trigger a Cloudflare production Workers Build, including docs-only PRs. Require post-merge build ID, exact merge SHA, status and Version ID; do not mark production build NOT APPLICABLE.
- Security specialist review for auth, data, SQL/RLS/RPC, Worker or deployment changes.
- Documentation and rollback/recovery plan complete.

Missing, pending, stale or mismatched evidence is not a pass. A skipped check is acceptable only where the workflow and changed-file scope prove the check is not applicable. Narrow migration-source recovery exception: if all changed files are in this exact recovery scope: migration source files, the recovery evidence document, and only these supporting gate files: `.github/agents/release-readiness.agent.md`, `.github/agents/branch-integration-manager.agent.md`, `.github/agents/production-release-manager.agent.md`, `.github/skills/production-release-control/SKILL.md`, and `.github/workflows/protected-production-release.yml`, and every version is already in remote history, the full local/remote version lists match, read-only schema/function/ACL/RLS inspection confirms the final state, Supabase explicitly reports preview branches disabled, and the PR carries `<!-- READ_ONLY_REMOTE_MIGRATION_RECOVERY_VERIFIED -->`, the preflight may classify the skipped Preview as `READ_ONLY_REMOTE_STATE_MATCH`. This is not a Preview pass and never authorizes running migrations or making database changes.

### Migration validation fallback
- For a PR that changes `supabase/` or SQL/migration files, a Supabase Preview success remains preferred.
- Only for the sole database migration `supabase/migrations/20261206130000_fashion_inventory_lifecycle.sql`, if the Preview check is skipped, require the exact-head `Fashion inventory PostgreSQL migration tests` check to pass on disposable PostgreSQL 17 and require the protected preflight to explicitly accept the exact-file fallback. Any additional/different database change still requires Supabase Preview PASS.
- The same isolated-PostgreSQL fallback is permitted for the sole migration `supabase/migrations/20261228174722_product_sales_status.sql` only when `tests/product-sales-status.integration.sql` is also present and the exact-head `Fashion inventory PostgreSQL migration tests` check passes. The protected preflight must recognize this exact-file scope; any additional database change still requires Supabase Preview PASS.
- The same exact-file fallback is permitted for `supabase/migrations/20261229122000_align_fashion_promotion_classification.sql` only when `tests/fashion-scoped-promotions.integration.sql` is present and the exact-head `Fashion inventory PostgreSQL migration tests` check passes on disposable PostgreSQL 17. The protected preflight must recognize this exact sole-migration scope. Any additional database change still requires Supabase Preview PASS.
- A local PostgreSQL pass is not evidence that live Supabase was migrated. Never execute the migration, alter live RPC/SECURITY DEFINER, grants, RLS or records without a separate explicit owner approval.

- The same exact-file fallback is permitted for `supabase/migrations/20261228193000_commerce_reservations_financial_permissions.sql` only when `tests/commerce-reservations-financial-access.integration.sql` is present and the exact-head PostgreSQL 17 integration job passes. It is not a general waiver for other migrations or database files.

### C. Production release authorization
- Invoke `production-release-manager` after all specialist and CI evidence is available.
- It returns RELEASE APPROVED or RELEASE BLOCKED for the exact PR/head SHA.
- RELEASE APPROVED explicitly covers only merging that PR and the automatic Cloudflare deployment caused by that merge.
- Any unapproved database/security/data/secret/permission/payment/DNS/production-setting change blocks approval.

### D. Controlled PR merge
- Invoke `branch-integration-manager` only after both READY and RELEASE APPROVED apply to the same exact head SHA.
- It rechecks PR state, base/head SHA, mergeability, changed files, all exact-SHA checks and review conversations immediately before merge.
- It merges through GitHub's PR merge API with expected_head_sha; it never pushes directly to main or bypasses rules.
- If GitHub rejects the merge or a protection rule blocks it, stop. Do not weaken rules or change permissions.
- GitHub-native auto-merge and recurring workflows remain disabled. Invocation-based batch integration may merge eligible PRs without per-PR conversational confirmation under the owner's bounded delegation; see “Autonomous batch integration”.

### E. Post-merge verification
- Verify GitHub reports the PR merged and record the resulting main/merge SHA.
- Confirm the Cloudflare production Workers Build for that exact merge SHA; do not start a duplicate manual deployment.
- Record build ID/status/Version ID and verify whether the version is live before claiming deployment.
- Run read-only public smoke checks.
- A Preview build is not proof of production deployment.

### F. Failure response
If pre-merge validation fails, do not merge. If post-merge smoke/deployment checks fail, stop further releases and report evidence plus rollback options. Rollback itself requires separate explicit owner authorization. Never apply emergency database migrations or data repairs.

## Required audit record
Record PR number, head SHA, release-readiness verdict, release approval, merge SHA, check run IDs/conclusions, Cloudflare Preview/build and production deployment identifiers, smoke-test timestamp/results and any incident decision. Never store secrets.


## Autonomous batch integration (owner-delegated, invocation-based)
When the owner requests a repository integration pass, the Orchestrator and branch-integration-manager should process all current branches and open PRs in one execution without asking for a separate confirmation for each eligible PR. This is a bounded delegation for `RAMIR007/TiendaRamiro`, not a persistent agent or scheduled process.

1. Inventory branches, open PRs, default branch SHA, commits, diffs, workflow runs, check-runs, reviews and deployment evidence before writing anything.
2. Classify branches: already integrated; no unique commits/behind; candidate with unique commits and no PR; open PR eligible for release review; or BLOCKED. Never merge raw branch refs. Open at most one PR per candidate branch after a full diff review.
3. The production-release-manager may issue `RELEASE APPROVED` under the existing delegated authority only for an exact PR number/head SHA after every gate passes. The branch-integration-manager may then merge that exact SHA using GitHub's PR merge API and `expected_head_sha`, without asking the owner for a second per-PR confirmation.
4. Process eligible PRs sequentially, re-reading `main`, PR head, merge ref and checks after each merge. If main advances, stale candidates must be revalidated against the new merge ref. Do not batch-merge based on one initial snapshot.
5. A blocker in one PR does not stop independent candidates. Report all successful merges and blocked candidates in a single concise audit.
6. Never force-merge, force-push, bypass rules, weaken checks, close/delete branches as cleanup, or treat every branch as mergeable. Drafts, conflicting/diverged legacy branches and branches with no verified unique contribution remain untouched.
7. The delegation excludes SQL writes, migrations, schema/RPC/SECURITY DEFINER/grants/RLS/policy changes, real products/orders/users/inventory, secrets, payments, DNS/domains, repository permissions/rulesets, production configuration, new costs, manual deploys, promotions and rollbacks. Stop and request a new, exact authorization for any such action.
8. Because merging to `main` may trigger a Cloudflare production build, every auto-approved merge must satisfy the existing exact-SHA release gates and have post-merge build/version evidence. A missing or failed production build/smoke result stops the batch; do not attempt rollback.

This mode removes repetitive conversational approvals for eligible PRs; it does not remove technical gates, safety boundaries, GitHub protection, or the need for explicit authorization for excluded operations.
