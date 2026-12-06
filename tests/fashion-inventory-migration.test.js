// Verificaciones estáticas de la migración propuesta de inventario de moda.
// No conecta con Supabase ni ejecuta SQL o modifica datos reales.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const migrationPath = path.join(__dirname, '..', 'supabase/migrations/20261206130000_fashion_inventory_lifecycle.sql');
const sql = fs.readFileSync(migrationPath, 'utf8');

const checks = [
  ['la migración está marcada como propuesta no aplicada', /NO ejecutar en Supabase/i],
  ['la política distingue lotes únicos y reponibles', /unique_lot[\s\S]*replenishable/i],
  ['la cantidad inicial se divide entre 1–2 y más de 2', /initial_stock_total between 1 and 2[\s\S]*initial_stock_total > 2/i],
  ['la tabla de variantes conserva inventario inicial y actual', /create table if not exists public\.product_variants[\s\S]*initial_stock integer[\s\S]*stock integer/i],
  ['la cantidad inicial de variante no puede modificarse', /new\.initial_stock is distinct from old\.initial_stock/i],
  ['el estado disponible de variante se deriva del stock', /new\.active := new\.stock > 0/i],
  ['el acceso de servicio a variantes está explícitamente concedido', /grant select, insert, update, delete on table public\.product_variants to service_role/i],
  ['las variantes históricas no pueden borrarse', /Las variantes históricas no se eliminan/i],
  ['los productos de moda solo admiten retirada lógica', /prevent_fashion_product_hard_delete[\s\S]*Los productos de moda se retiran lógicamente/i],
  ['la RPC bloquea producto y variante antes de descontar', /from public\.products[\s\S]*for update[\s\S]*from public\.product_variants[\s\S]*for update/i],
  ['el pedido conserva la etiqueta de variante como snapshot', /v_variant := v_variant_row\.label[\s\S]*insert into public\.order_items[\s\S]*variant/i],
  ['el lote único se retira cuando el stock agregado llega a cero', /inventory_policy = 'unique_lot' and v_remaining_stock = 0 then false/i],
  ['el producto reponible permanece activo al agotarse', /when inventory_policy = 'unique_lot' and v_remaining_stock = 0 then false[\s\S]*else active/i],
  ['se conserva el cálculo de comisión fija', /if v_commission_type = 'amount' then[\s\S]*v_commission_unit := v_commission_fixed/i],
  ['los productos existentes conservan su ruta de compatibilidad', /else[\s\S]*array_length\(v_product\.variants/i],
  ['el stock agregado ignora variantes inactivas', /sum\(stock\)[\s\S]*where product_id = v_product_id and active/i],
  ['un lote único no admite reposición de variantes', /new\.stock > old\.stock[\s\S]*inventory_policy = 'unique_lot'[\s\S]*Un lote único agotado no puede reponerse/i],
  ['la política no puede cambiar tras publicar', /old\.inventory_policy is not null[\s\S]*new\.inventory_policy is distinct from old\.inventory_policy/i],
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
