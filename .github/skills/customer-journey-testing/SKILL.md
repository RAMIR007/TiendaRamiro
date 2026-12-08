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
7. **Authorized local-mock product QA mode:** create/edit form submission and image-upload UI may be exercised only against a local app with synthetic fixtures and complete local mocks/interception for Supabase Auth, REST, Storage, and Worker endpoints. Use no external network, real accounts, production, or preview services. Keep all writes in mock state/local fixtures; this does not authorize any real Supabase, Worker, or other service write.
8. Before enabling submit/upload, prove interception is installed for every request path and that the mock handlers—not a remote service—receive the requests. Use a fail-closed catch-all that blocks and fails the test for **any** unmocked request, read or write, and records the URL/method/outcome. Never allow a request to go out and then count its later failure as safe. If complete interception cannot be demonstrated, stop before submit/upload and report the flow blocked. Assert no request reaches Supabase or any external host.
9. Use only fake image files/bytes (for example, a tiny generated PNG) and local mock Storage responses; never use real customer/catalog photos or upload to real Storage. Simulate bounded delays/timeouts and auxiliary failures (such as a mocked image-processing or Worker error), then verify loading, error, retry/cancel and recovery states without leaking a request past the interceptors.
10. Test rapid repeated clicks/Enter submits: verify the UI prevents duplicate in-flight submissions and the local mock records only the expected single create/update. Verify the resulting product and edited values in the local fixture/catalog after the mock response. Assert the flow does not open/navigate to WhatsApp, construct a WhatsApp send link, or send a message.
11. Keep the absolute prohibition on real order/product writes, real Storage uploads, production/Supabase data changes, emails, and payments. If any real or unmocked side effect is possible, do not perform it. Block and record every attempted mutation; success means only the isolated mock changed.
12. Check keyboard usability, focus, responsive layouts, horizontal overflow, console errors, failed network requests and empty/error states.
13. Run `npm run test:e2e` when Playwright and Chromium are installed; extend synthetic-fixture tests for any newly covered flow. CI installs a pinned runner temporarily without changing the project lockfile. Do not use paid browser services.
14. Record reproducible steps, expected/actual results, severity, evidence, browser/viewport, affected commit SHA, intercepted request log, and confirmation that no external request or real write occurred.
15. Never touch production data, send messages/emails, initiate payment, or claim a flow passed unless it was exercised end-to-end under these conditions.
