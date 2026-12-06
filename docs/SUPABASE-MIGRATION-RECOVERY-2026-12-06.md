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
