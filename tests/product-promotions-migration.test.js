// Verificaciones estáticas de la migración propuesta de promociones.
// No conecta con Supabase ni ejecuta SQL o modifica datos reales.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const migrationDir = path.join(__dirname, '..', 'supabase/migrations');
const migrationFile = fs.readdirSync(migrationDir).find((name) => name.endsWith('_product_promotions.sql'));
if (!migrationFile) throw new Error('No se encontró la fuente de migración de promociones.');
const migrationPath = path.join(migrationDir, migrationFile);
const sql = fs.readFileSync(migrationPath, 'utf8');

const checks = [
  ['la migración se identifica como propuesta no aplicada', /NO aplicar en Supabase/i],
  ['la promoción general es singleton y tiene fechas de vigencia', /create table if not exists public\.store_promotions[\s\S]*id smallint primary key[\s\S]*starts_at timestamptz[\s\S]*ends_at timestamptz/i],
  ['el descuento general admite valores de 0 a 100', /store_promotions_discount_percent_check check \(discount_percent >= 0 and discount_percent <= 100\)/i],
  ['el descuento por producto permite modo independiente o acumulable', /discount_mode in \('independent', 'stack'\)/i],
  ['los porcentajes por producto están limitados', /products_discount_percent_check[\s\S]*discount_percent >= 0 and discount_percent <= 100/i],
  ['la lectura pública de promociones no ejecuta helpers privados', /store_promotions_public_read[\s\S]*for select to anon[\s\S]*using \(enabled = true\)/i],
  ['la escritura de promociones queda restringida a administradores', /store_promotions_admin_all[\s\S]*private\.is_admin\(\)/i],
  ['el pedido captura precio de lista y descuento por línea', /list_unit_price_cents integer[\s\S]*discount_percent numeric[\s\S]*discount_cents integer/i],
  ['el servidor obtiene la promoción general según vigencia', sql.includes('starts_at is null or starts_at <= now()') && sql.includes('ends_at is null or ends_at > now()') && sql.includes('from public.store_promotions')],
  ['el modo acumulable suma porcentajes con límite del 100%', /discount_mode = 'stack'[\s\S]*least\(100, v_applied_discount_percent \+ v_product_discount_percent\)/i],
  ['el modo independiente sustituye el descuento general', /else[\s\S]*v_applied_discount_percent := v_product_discount_percent/i],
  ['el precio neto se calcula en el servidor desde price_cents', /v_discount_cents := round\(v_list_unit_price_cents \* v_applied_discount_percent \/ 100\)[\s\S]*v_final_unit_price_cents := greatest\(0, v_list_unit_price_cents - v_discount_cents\)/i],
  ['la RPC ignora precios o descuentos aportados por el navegador', /v_list_unit_price_cents := v_product\.price_cents/i],
  ['el pedido guarda precio neto y snapshot del precio original', /unit_price_cents, quantity,[\s\S]*list_unit_price_cents, discount_percent, discount_cents[\s\S]*v_final_unit_price_cents[\s\S]*v_list_unit_price_cents/i],
  ['los totales de pedido suman el precio neto', /v_total := v_total \+ \(v_final_unit_price_cents \* v_qty\)/i],
  ['el cálculo de comisiones mantiene la base de precio original', /round\(v_product\.price_cents \* v_commission_percent \/ 100\)/i],
  ['se conserva la función privada SECURITY DEFINER y search_path fijo', /security definer[\s\S]*set search_path = pg_catalog/i],
  ['no se borran productos, pedidos ni líneas históricas', !/delete from public\.(products|orders|order_items)/i.test(sql)]
];

let failures = 0;
for (const [name, condition] of checks) {
  try {
    if (condition instanceof RegExp) assert.match(sql, condition);
    else assert.ok(condition, 'No se permiten borrados de registros comerciales');
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}: ${error.message}`);
  }
}
console.log(`\n${checks.length - failures}/${checks.length} comprobaciones estáticas correctas`);
if (failures) process.exitCode = 1;
