# Decision Log

## 2026-11-21 — RamiroX Market specialist foundation
- RamiroX Market is the first implementation target.
- Eight specialist profiles and eight procedural Skills are version-controlled in this repository.
- One orchestrator coordinates the specialist perspectives; Markdown files do not instantiate independent background agents by themselves.
- Safe autonomous scope: code, styles, static non-commercial copy, tests, docs and CI on feature branches.
- Database access is read-only: no SQL writes, migrations, DDL/DML, schema, RPC, SECURITY DEFINER, grants, RLS, permission or business-record changes.
- No real orders, payments or purchases are created.
- No paid services or new recurring costs are used; default budget is zero.
- Merge and production deployment remain gated by explicit approval for the exact PR or release.

## 2026-12-06 — Delegated GitHub merge and production release authority
- The owner delegated exact-PR authority for `RAMIR007/TiendaRamiro` to `production-release-manager`: it may return RELEASE APPROVED for one exact PR/head SHA and authorize only the automatic Cloudflare production deployment triggered by merging that same PR, but only after all documented release gates pass.
- `branch-integration-manager` is the sole profile allowed to merge that exact approved PR into `main`, using GitHub's PR merge operation with expected_head_sha.
- `release-readiness` remains the independent technical reviewer; the merge agent cannot approve its own release.
- Manual deploy, promotion, rollback, DB/schema/RPC/RLS/grant changes, commercial data, secrets, permissions/rulesets, payments, DNS, production configuration and costs remain separately gated.
- No auto-merge, recurring monitoring or background agent was enabled.

## 2026-12-06 — Fashion inventory lifecycle and messenger negotiation
- Fashion products with 1–2 total initial pieces are classified as unique lots; products with more than 2 initial pieces are replenishable. For variant products, use the sum of initial variant quantities. This classification does not change as stock decreases.
- Unique lots are removed completely from the public storefront when all variants reach zero. Their internal record is archived/soft-retired when needed to preserve order references and history.
- Replenishable products are retained as out of stock at zero and may be restocked later.
- Messenger cost is not calculated or estimated automatically. It is negotiated directly with the buyer and clearly excluded from the product subtotal until agreed.
- These are planning and application rules only; no database schema, RPC, real catalog, inventory or production data was changed by this decision.


## 2026-12-06 — Cloudflare main-merge trigger verified
- Merging docs/agent/Skill/read-only-CI-only PR #21 triggered Cloudflare `Workers Builds: tiendaramiro` in the production environment.
- Merge SHA: `89c48862613302b3e35288230bf86503400d8dd7`.
- Cloudflare build ID: `b64a86ca-6a39-452b-95dd-bc8a6eec6591`; result: success; Version ID: `3a18e44a-dbc4-4bb2-9953-a455c0f57a54`.
- Every merge to `main` must therefore be treated as production-impacting until contrary evidence is established. A docs-only PR may have no Preview build, but its post-merge production build must still be verified.
- The same merge produced a failed Supabase Preview check: `Remote migration versions not found in local migrations directory.` No database operation was executed.
