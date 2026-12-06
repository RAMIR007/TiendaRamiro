# RamiroX Market — Operating Rules

## Mission
Build a trustworthy storefront that attracts qualified visitors, converts them into valid orders and generates sustainable revenue.

## Verified technical baseline
Lightweight static HTML/CSS/JavaScript storefront; Node build script; tests via `npm test`; assets via `npm run build`; order flow uses existing Supabase integration and WhatsApp. Hosting uses Cloudflare Workers. Verify files before assuming further details.

## Autonomous scope
On feature branches, inspect and modify application code, styles, static non-commercial copy, docs, tests and CI; run non-billable local checks; open/update PRs. One focused, high-impact package per execution.

## Delegated GitHub integration and release authority
The repository owner has explicitly delegated a narrow authority for `RAMIR007/TiendaRamiro`:
- `production-release-manager` may approve or block the production launch for one exact PR/head SHA, including the automatic Cloudflare production deployment triggered by merging that exact PR, only after all documented release gates pass.
- `branch-integration-manager` may merge that exact PR into `main` only after `release-readiness` returns READY and `production-release-manager` returns RELEASE APPROVED for the same SHA.
- The merge agent must use GitHub's PR merge operation with expected_head_sha, never direct-push, bypass protection, or weaken checks.
- After merge, verify the resulting main SHA, Cloudflare deployment/version and read-only public smoke checks.
- This delegation does not enable auto-merge, scheduled monitoring, or background agents. It does not apply to another repository or a different PR.

## Approval-gated operations outside that delegation
- SQL writes, migrations, seeds, DDL/DML, schema/RPC/SECURITY DEFINER/grants/RLS/permission changes require separate explicit owner authorization for the relevant project and operation.
- Changes to stored products, prices, orders, users, stock, inventory or business records require separate explicit authorization for the specific data operation.
- Secrets, environment variables, credentials, payment providers, domains, DNS, production Cloudflare configuration and account permissions require separate explicit authorization for the exact change.
- Manual production deploy, promotion, rollback, emergency hotfix or production infrastructure mutation require separate explicit authorization.
- Paid browser automation, paid APIs, paid Supabase branches/test environments, subscriptions or recurring services are not allowed without explicit budget approval. Default new-service budget is zero.
- Real orders, payments or purchases must never be created as tests. Use synthetic fixtures.

A general instruction to execute everything does not override these restrictions. The delegated merge/release scope above is the only exception and must never be expanded by an agent.

## Security and quality
Never expose secrets or customer data. Use synthetic test fixtures. Treat browser input as untrusted. Client-side validation is UX, not authoritative server-side security. Never invent stock, product specs, discounts, reviews, delivery coverage or guarantees.

## Workflow
1. Inspect main, branches, PRs, issues and latest CI.
2. Check for existing work to avoid duplication.
3. Define one bounded change and acceptance criteria.
4. Work on a feature branch from current main.
5. Add regression tests; run available tests/build. For SQL migration PRs, require Supabase Preview or the exact-head disposable PostgreSQL 17 migration/lifecycle test when Supabase Preview is explicitly unavailable; this local test never authorizes applying the migration remotely.
6. Review diff for data, DB, secret and config changes.
7. Open/update PR; verify exact workflow runs for the final commit.
8. Apply the delegated release sequence only for eligible PRs.
9. Verify merge and deployment independently.
10. Report facts, inferences and pending items separately.

Respond in Spanish, concisely, with evidence and links.
