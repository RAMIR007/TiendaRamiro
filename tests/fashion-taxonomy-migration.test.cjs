const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migrationPath = path.join(__dirname, '..', 'supabase', 'migrations', '20261230110000_unify_store_sections_and_fashion_types.sql');
const sql = fs.readFileSync(migrationPath, 'utf8');

assert.match(sql, /ADD COLUMN IF NOT EXISTS subcategory/i);
assert.match(sql, /DROP CONSTRAINT IF EXISTS products_fashion_type_check/i);
assert.ok(sql.includes("fashion_type ~ '^[[:alnum:]][[:alnum:] -]{1,39}
assert.match(sql, /regexp_match\(description, '<!--rx-manual-fashion/i);
assert.match(sql, /fashion_type = COALESCE/i);
assert.match(sql, /condition = COALESCE/i);
assert.match(sql, /category = 'moda'/i);
assert.match(sql, /tipo-moda-/i);
assert.match(sql, /active = false/i);
assert.match(sql, /key IN \('tecnologia', 'moda', 'hogar'\)/i);
assert.doesNotMatch(sql, /CREATE POLICY|ALTER POLICY|DROP POLICY|GRANT |REVOKE /i);

console.log('Taxonomía y migración: 11 comprobaciones correctas.');
"));
assert.match(sql, /regexp_match\(description, '<!--rx-manual-fashion/i);
assert.match(sql, /fashion_type = COALESCE/i);
assert.match(sql, /condition = COALESCE/i);
assert.match(sql, /category = 'moda'/i);
assert.match(sql, /tipo-moda-/i);
assert.match(sql, /active = false/i);
assert.match(sql, /key IN \('tecnologia', 'moda', 'hogar'\)/i);
assert.doesNotMatch(sql, /CREATE POLICY|ALTER POLICY|DROP POLICY|GRANT |REVOKE /i);

console.log('Taxonomía y migración: 9 comprobaciones correctas.');
