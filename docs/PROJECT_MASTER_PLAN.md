# RamiroX Market — Master Plan

## Goal
A trustworthy storefront that converts qualified traffic into valid, fulfilled orders and creates sustainable revenue.

## Phase 0 — Team and release foundation
- Keep one orchestrator coordinating specialist profiles and Skills.
- Use `release-readiness` for exact-SHA technical review.
- Use `production-release-manager` for the owner's delegated release authorization.
- Use `branch-integration-manager` for controlled PR merges to `main`.
- Keep all authority scoped to TiendaRamiro and the exact approved PR/head SHA. No auto-merge or recurring monitoring.

## Phase 1 — Order integrity (highest priority)
- Verify checkout, product subtotal, order payload and server-confirmed product prices/stock.
- Do not calculate, estimate or automatically add messenger/delivery costs at this stage.
- Messenger cost and conditions are negotiated directly with the buyer. Checkout/order messaging must clearly say delivery cost is pending agreement and is not included in the product subtotal.
- Keep guest checkout, seller attribution, supplier availability and customer account RPC contracts compatible.
- Restore/reconcile migration source files without executing migrations.
- Apply database changes only after separate explicit owner authorization; record every approved production migration in version control.
- Verify Cloudflare Preview separately from GitHub Actions and production deployment.

## Phase 2 — Customer trust, fashion and conversion
- Audit home, categories, product cards, cart and checkout.
- Clarify delivery vs pickup, cash payment, order steps and contact; do not imply that messenger cost is already included.
- Add a specialized Moda section for clothing, footwear and accessories.
- Preserve item condition values: `Nuevo con etiquetas`, `Nuevo`, `Como nuevo`.
- Classify fashion inventory at publication: initial total 1–2 pieces = unique lot; more than 2 = replenishable. For variants, sum initial quantities across variants. Do not recalculate the policy from live stock after sales.
- When a unique lot reaches zero across all variants, remove it immediately from public catalog/search/filters/sitemap/social previews and archive the internal record to preserve order history. Do not hard-delete referenced historical records.
- When a replenishable product reaches zero, retain the product and admin record as out of stock so it can be replenished and republished later.
- Verify filters, variants, mobile usability, social sharing and regression of non-fashion categories.
- Do not change stored catalog/pricing/stock during implementation without separate authorization.

## Phase 3 — Growth
- Metadata, canonical, sitemap, robots, structured data and internal links.
- Accurate category and informational copy.
- Low-cost acquisition plan based on fulfillment capacity.
- Privacy-conscious funnel baseline.

## Phase 4 — Operational quality
- Regression tests for shopping journeys and unique/replenishable stock lifecycle.
- Least-privilege CI, dependency checks and reproducible builds.
- Accessibility, performance and support runbooks.
- Verify exact-SHA PR checks and post-merge Cloudflare deployment identity.

## Phase 5 — Revenue and reinvestment
Measure qualified traffic, valid/fulfilled orders and contribution margin. Do not scale paid ads or tooling until unit economics and fulfillment are understood. Reinvest validated operating surplus, not speculative revenue.
