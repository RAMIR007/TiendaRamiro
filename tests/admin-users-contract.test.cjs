const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const html = read("public/admin.html");
const admin = read("public/js/admin.js");
const client = read("public/js/admin-users.js");
const edge = read("supabase/functions/admin-users/index.ts");
const config = read("supabase/config.toml");

assert.match(html, /id="tabBtnUsers"[^>]*data-admin-only hidden/);
assert.match(html, /id="adminUserCreateForm"/);
assert.match(html, /id="adminUsersTableBody"/);
assert.match(html, /js\/admin-users\.js/);
assert.match(admin, /\['fashion', 'promotions', 'settings', 'users'\]/);
assert.match(admin, /if \(tabKey === 'users'\) loadAdminUsers\(\)/);
assert.match(client, /await getAccessToken\(\)/);
assert.match(client, /escapeHtml\(user\.email/);
assert.match(client, /requestAdminUsers\("POST"/);
assert.doesNotMatch(client, /SUPABASE_SERVICE_ROLE_KEY/);
assert.match(edge, /admin\.auth\.getUser\(tokenMatch\[1\]\)/);
assert.match(edge, /callerProfile\?\.role !== "admin"/);
assert.match(edge, /admin\.auth\.admin\.listUsers/);
assert.match(edge, /admin\.auth\.admin\.createUser/);
assert.match(edge, /email_confirm: true/);
assert.match(edge, /role !== "staff" && role !== "admin"/);
assert.doesNotMatch(edge, /SUPABASE_SERVICE_ROLE_KEY\s*[:=]\s*["']/);
assert.match(config, /\[functions\.admin-users\]\s*verify_jwt = true/);

console.log("Admin user management security and UI contract: 18 assertions passed.");
