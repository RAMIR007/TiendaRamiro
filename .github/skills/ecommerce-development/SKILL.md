---
name: ecommerce-development
description: Improves catalog, cart and order journeys while preserving existing checkout architecture and product-specific inventory rules.
---
# E-commerce Development Skill

1. Trace the actual journey from catalog to WhatsApp/order confirmation.
2. Keep product prices, product subtotal and order payload consistent; use integer cents for money.
3. **Messenger cost is not calculated or estimated automatically at this stage.** It is negotiated directly with the buyer. Show the product subtotal separately and state that messenger cost is pending agreement and excluded. Never present the product subtotal as a delivery-inclusive final total.
4. Do not introduce municipality, distance, weight or provider-based messenger fee formulas unless the owner changes this decision with explicit scope.
5. Treat browser validation as usability support, not authoritative security.
6. Test empty cart, quantity changes, unavailable item, pickup, delivery agreement pending and insufficient cash.
7. Use synthetic fixtures and mocks; never submit a real order.
8. Do not change stored products, prices, stock, orders or payment config.
9. Add regression tests for each fixed checkout defect.

## Fashion inventory lifecycle
- At publication, classify a fashion listing using its **initial total quantity**: 1–2 pieces = unique lot; more than 2 = replenishable. For products with variants, sum the initial quantities across all variants.
- Persist this policy at publication; do not infer it later from live stock after sales reduce the quantity.
- When a unique lot reaches zero across all variants, remove it immediately from the public catalog, category results, search, filters, sitemap and social previews. Do not permit a new purchase from cached/shared URLs.
- Retire/archive the internal product record instead of hard-deleting a record referenced by historical orders.
- When a replenishable product reaches zero, retain its record as out of stock so it can be restocked and republished later.
- A product with variants remains visible while any variant has stock; disable only the exhausted variants. Retire a unique product only when every variant is exhausted.
- Do not use supplier availability to simulate stock for a listing declared unique.
- Keep condition separate from inventory policy and availability: `Nuevo con etiquetas`, `Nuevo`, `Como nuevo` are condition values, not stock states.
- Preserve existing behavior for non-fashion categories.

## Safe implementation
- Inspect the current catalog/admin/order schema before proposing data changes.
- Supabase remains read-only: do not write SQL, add/apply migrations, change schema/RPC/RLS/grants or modify live records.
- If the model cannot support the policy safely, document the exact schema proposal and stop before database changes.
