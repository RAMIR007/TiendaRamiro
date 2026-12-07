# Browser tests (Playwright)

These end-to-end tests run the static storefront locally and use synthetic catalog, category and admin-session fixtures.

## Local setup

1. Install the repository dependencies: `npm ci`.
2. Install the pinned browser test runner: `npm install --no-save --package-lock=false @playwright/test@1.65.1`.
3. Install Chromium: `npx playwright install chromium`.
4. Run: `npm run test:e2e`.

The test runner starts `npm run serve` on `http://127.0.0.1:8080`.

## Coverage

The suite runs in desktop Chromium and a mobile Chromium profile. It covers storefront catalog rendering and accessibility landmarks, text/category filtering, empty search recovery, cart quantity/subtotal calculations, cart close/reopen recovery, invalid and mocked checkout flows, and mobile cart navigation.

The admin suite uses synthetic Supabase Auth and REST responses to cover session restoration, admin-versus-pending role visibility, catalog/KPI loading, the create-product modal, and mobile horizontal-overflow checks.

## Safety

- Supabase reads are intercepted and answered with synthetic fixtures.
- Every mutating request to the Supabase origin is blocked and recorded.
- Other external network requests are blocked.
- Tests never submit a real checkout, create orders, save products, upload images, send WhatsApp messages, send email, process payments, or use real customer accounts.
- Never point these tests at a production or customer-data environment.
