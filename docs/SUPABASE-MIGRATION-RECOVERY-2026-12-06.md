# Supabase migration-source recovery — 2026-12-06

## Purpose and authorization boundary

This record supports PR #12, which restores four SQL migration source files to Git. The files correspond to migration versions already recorded as applied in the live Supabase project.

**No SQL was executed during this review.** No migration, repair, push, DDL, DML, seed, reset, schema, RPC, grant, RLS, policy, or data change was performed. Supabase was used only for read-only catalog and migration-history inspection.

## Remote migration history vs. repository

Read-only Supabase migration history returned exactly these 12 applied versions:

| Version | Name |
|---|---|
| 20261024120000 | init |
| 20261025120000 | sales |
| 20261026120000 | commission_amount |
| 20261027120000 | product_media_categories |
| 20261027130000 | product_images_bucket |
| 20261029120000 | security_hardening |
| 20261031120000 | supplier_availability |
| 20261124110711 | security_min_privilege |
| 20261124110804 | customer_accounts |
| 20261124111358 | private_security_functions |
| 20261124111630 | customer_profile_contact |
| 20261125124115 | restore_fixed_commission |

The repository migration directory on the PR branch contains the same 12 versioned SQL files. PR #12 restores the four versions from 20261124110711 through 20261124111630 that were absent from main. The four recovered files match their historical source byte-for-byte.

## Read-only verification of the resulting remote state

The following final-state objects were observed in the live database:

- `public.orders.customer_email` and `public.orders.customer_id`.
- `public.profiles.phone` and `public.profiles.address`.
- Indexes `orders_customer_email_unclaimed_idx` and `orders_customer_id_created_at_idx`.
- The `private` schema and its `create_order` (7- and 8-argument), `claim_my_orders`, `is_admin`, and `is_staff` functions.
- The private privileged functions use `SECURITY DEFINER` with `search_path=pg_catalog`; customer-claim and helper function grants are restricted to authenticated users as appropriate.
- Public `create_order` wrappers for 7 and 8 arguments are `SECURITY INVOKER`; the public `claim_my_orders` wrapper is also `SECURITY INVOKER`.
- The legacy four-argument public `create_order` remains non-executable by `anon` and `authenticated`.
- Customer RLS policies exist for `orders` and `order_items`; profile reads are limited to the owner or admin.
- RLS remains enabled on all eight public tables. Table grants and policies align with the restored privilege model.
- `public.audit_logs_id_seq` exists and authenticated usage is granted as expected.

The 7-argument private order function validates customer details, delivery method, item quantities, product activity, variants and stock; locks product rows; calculates the product subtotal and commissions server-side; updates stock; writes order items and audit log; and returns `order_id`, `order_code` and `total_cents`. The 8-argument overload validates the optional email and associates it with the created order.

## Supabase Preview limitation

The PR check reports:

> Creating a new preview branch per PR is disabled.

No preview database branch was created. This is not reported as a successful preview test. The narrow exception for this PR is a read-only migration-history restoration: every restored version already exists in remote migration history, the complete local version list matches the remote list, and the final schema/function/policy state was inspected read-only. No migration is to be executed as part of this PR.

## Existing risk recorded, not changed

The current `products_staff_update` RLS policy allows staff to update the full product row. This is an existing remote policy, not introduced by PR #12. It remains a separate security-hardening proposal and must not be changed without explicit owner approval.

## Acceptance boundary

PR #12 may merge only as a source-history restoration. Merging these files does not authorize or imply running them against Supabase. Any future database write, migration execution, schema/RPC/grant/RLS change requires a separate, explicit owner authorization.


---

## Migration-source reconciliation — 2026-12-14

### Scope

This section records the read-only reconciliation for the two new migrations applied to the live project on 2026-12-14. The database operations were separately authorized by the repository owner for the TiendaRamiro promotion and checkout-availability work. This PR only restores the repository filenames to the exact versions recorded remotely; **it does not execute SQL or alter the database**.

### Exact remote/local migration versions

Read-only `list_migrations` on Supabase project `zpttucawhdmhgqeuzaup` returned these 15 applied versions. The recovery branch contains exactly one SQL source file for each version:

| Version | Name | Repository source |
|---|---|---|
| 20261024120000 | init | `20261024120000_init.sql` |
| 20261025120000 | sales | `20261025120000_sales.sql` |
| 20261026120000 | commission_amount | `20261026120000_commission_amount.sql` |
| 20261027120000 | product_media_categories | `20261027120000_product_media_categories.sql` |
| 20261027130000 | product_images_bucket | `20261027130000_product_images_bucket.sql` |
| 20261029120000 | security_hardening | `20261029120000_security_hardening.sql` |
| 20261031120000 | supplier_availability | `20261031120000_supplier_availability.sql` |
| 20261124110711 | security_min_privilege | `20261124110711_security_min_privilege.sql` |
| 20261124110804 | customer_accounts | `20261124110804_customer_accounts.sql` |
| 20261124111358 | private_security_functions | `20261124111358_private_security_functions.sql` |
| 20261124111630 | customer_profile_contact | `20261124111630_customer_profile_contact.sql` |
| 20261125124115 | restore_fixed_commission | `20261125124115_restore_fixed_commission.sql` |
| 20261206130000 | fashion_inventory_lifecycle | `20261206130000_fashion_inventory_lifecycle.sql` |
| 20261214162641 | product_promotions | `20261214162641_product_promotions.sql` |
| 20261214164022 | store_checkout_settings | `20261214164022_store_checkout_settings.sql` |

The previous repository filename `20261214150000_product_promotions.sql` did not match the applied remote version `20261214162641`; it is removed and replaced by the exact remote version filename. The checkout settings source is named with its applied version `20261214164022`. No duplicate versions are introduced.

### Read-only remote state verification

Observed after both migrations were applied:

- `public.store_promotions` contains only the singleton row `id=1`; global promotion is disabled, discount is 0%, and start/end dates are null.
- `public.products` contains the product-discount columns; `public.order_items` contains original-price and discount snapshot columns.
- `private.create_order(text,text,text,text,text,text,jsonb)` remains `SECURITY DEFINER` with `search_path=pg_catalog`. Its execute grants remain restricted to the expected API roles and owner/service context.
- `public.store_settings` contains only the singleton configuration row `id=1, allow_pickup=false`.
- RLS is enabled on `public.store_settings` with two policies: public read and administrator-only update. `anon` has SELECT but no UPDATE; `authenticated` has SELECT/UPDATE table grants, with UPDATE constrained by `private.is_admin()`; INSERT and DELETE are not granted to authenticated users.
- `private.enforce_pickup_availability()` is owned by `postgres`, is SECURITY INVOKER, pins `search_path=pg_catalog`, and is executable only by its owner. Exactly one trigger, `orders_enforce_pickup_availability`, is attached to `public.orders`.
- The trigger checks the current pickup setting under a row lock before accepting an order or changing its delivery method to `recogida`. When disabled, the database rejects pickup; when enabled, the option may be used.
- Commercial row counts remained: 11 products, 0 orders, 0 order items. No real order or customer record was created or modified.

### Preview limitation and recovery classification

The exact PR check reports:

The current Supabase Preview check reports: `This git branch is not associated with any Supabase Branch.` Earlier check output also confirmed that creating a new preview branch per PR is disabled in Project Integrations Settings. No preview branch was created. The complete local migration filename/version list was compared with the remote migration history and reconciled to the same 15 versions. Read-only catalog inspection verified the resulting tables, columns, policies, function security settings, grants and trigger. This is a migration-source reconciliation only, not a Supabase Preview success and not a new migration execution.

The static promotion-migration test was updated and merged in PR #39 (main commit `d1a1f0588a76c3ee3f9c46c75d4fd331700bb727`) to locate the source by the stable `_product_promotions.sql` suffix. This keeps it valid when the timestamp prefix is reconciled.

The PR body carries `<!-- READ_ONLY_REMOTE_MIGRATION_RECOVERY_VERIFIED -->` so the protected preflight can evaluate its documented, narrow source-recovery exception.
