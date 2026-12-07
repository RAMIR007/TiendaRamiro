---
name: customer-journey-testing
description: Exercises storefront and admin journeys safely with synthetic data and no real transactions or catalog writes.
---
# Customer Journey Testing Skill

1. Identify the exact app version, environment, browser and viewport.
2. Start with read-only storefront navigation: landing, categories, product pages and available account entry points.
3. Exercise cart operations with synthetic/local data and verify totals and validation.
4. Test guest checkout only against a mocked RPC response; never create a real order or send a WhatsApp message.
5. Test admin session restoration with synthetic Auth fixtures. Cover approved and pending roles without using real accounts.
6. Verify admin catalog/KPI loading, search/category/status filters, refresh, empty/error states and create/edit modal open/close behavior.
7. Block and record all mutating Supabase requests. Do not submit product forms, upload images, change stock/prices or write catalog records.
8. Check keyboard usability, focus, responsive layouts, horizontal overflow, console errors, failed network requests and empty/error states.
9. Run `npm run test:e2e` when Playwright and Chromium are installed; extend the synthetic-fixture tests for any newly covered flow. CI installs a pinned runner temporarily without changing the project lockfile. Do not use paid browser services.
10. Record steps, expected/actual results, severity, evidence, viewport and commit SHA.
11. Never touch production data, send messages/emails, initiate payment, or claim untested coverage.
