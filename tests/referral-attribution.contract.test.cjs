const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const migration = read('supabase/migrations/20261230140011_add_non_seller_referral_attribution.sql');
const edge = read('supabase/functions/referral-attribution/index.ts');
const cart = read('public/js/cart.js');
const store = read('public/js/store.js');
const html = read('public/index.html');
const css = read('public/css/store.css');
const config = read('supabase/config.toml');

assert.match(migration, /referrer_id uuid references public\.profiles\(id\)/);
assert.match(migration, /referrer_role in \('pending', 'customer', 'admin'\)/);
assert.match(migration, /orders_referrer_created_at_idx/);
assert.match(edge, /TOKEN_TTL_MS = 30 \* DAY_MS/);
assert.match(edge, /crypto\.subtle\.sign\("HMAC"/);
assert.match(edge, /order\.seller_id/);
assert.match(edge, /profile\.role === "staff"/);
assert.match(edge, /order\.customer_id === profile\.id/);
assert.match(edge, /order\.order_code !== orderCode/);
assert.match(edge, /normalizePhone\(order\.client_phone \|\| ""\) !== phone/);
assert.match(cart, /STORAGE_KEYS\.referral/);
assert.match(cart, /recordReferralOrder\(result, data\.phone\)/);
assert.match(cart, /resolved\.role === 'staff'/);
assert.match(store, /profile\?\.referralCode/);
assert.match(store, /searchParams\.set\('ref', profile\.referralCode\)/);
assert.match(store, /querySelectorAll\('\[data-action="share-store"\]'\)/);
assert.match(html, /class="store-share-floating"/);
assert.match(css, /\.store-share-floating\s*\{/);
assert.match(config, /\[functions\.referral-attribution\]\s*verify_jwt = false/);

console.log('Referral attribution contract: all checks passed.');
