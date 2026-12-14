// Verificaciones estáticas de la migración de disponibilidad de recogida.
// No conecta con Supabase ni crea pedidos o modifica datos reales.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const migrationPath = path.join(__dirname, '..', 'supabase/migrations/20261214163300_store_checkout_settings.sql');
const sql = fs.readFileSync(migrationPath, 'utf8');

const checks = [
  ['la recogida queda desactivada por defecto', /allow_pickup boolean not null default false/i],
  ['la configuración usa una fila singleton', /id smallint primary key default 1 check \(id = 1\)/i],
  ['se crea una fila inicial desactivada sin duplicarla', /insert into public\.store_settings[\s\S]*values \(1, false\)[\s\S]*on conflict \(id\) do nothing/i],
  ['RLS queda habilitada', /alter table public\.store_settings enable row level security/i],
  ['el público solo obtiene lectura', /grant select on table public\.store_settings to anon, authenticated/i],
  ['solo se concede UPDATE a authenticated', /grant update on table public\.store_settings to authenticated/i],
  ['la lectura pública no permite escritura', /store_settings_public_read[\s\S]*for select to anon, authenticated[\s\S]*using \(true\)/i],
  ['la política de escritura exige administrador', /store_settings_admin_update[\s\S]*for update to authenticated[\s\S]*using \(private\.is_admin\(\)\)[\s\S]*with check \(private\.is_admin\(\)\)/i],
  ['la función de trigger usa search_path fijo y no SECURITY DEFINER', /create or replace function private\.enforce_pickup_availability\(\)[\s\S]*language plpgsql[\s\S]*set search_path = pg_catalog[\s\S]*as \$function\$/i.test(sql) && !/create or replace function private\.enforce_pickup_availability\(\)[\s\S]*security definer/i.test(sql)],
  ['el servidor bloquea la fila de configuración para evitar carreras con el cambio del ajuste', sql.includes('from public.store_settings') && sql.includes('where id = 1') && sql.includes('for share')],
  ['el servidor rechaza recogida cuando el ajuste está apagado', /new\.delivery_method = 'recogida'[\s\S]*from public\.store_settings[\s\S]*if not coalesce\(v_allow_pickup, false\)[\s\S]*raise exception/i],
  ['el trigger protege INSERT y cambios de delivery_method', /before insert or update of delivery_method[\s\S]*on public\.orders[\s\S]*execute function private\.enforce_pickup_availability\(\)/i],
  ['la función del trigger no es ejecutable por roles públicos', /revoke all on function private\.enforce_pickup_availability\(\) from public, anon, authenticated/i],
  ['no se crean ni modifican pedidos o productos', !/\b(insert|update|delete)\s+into\s+public\.(orders|order_items|products)\b/i.test(sql)]
];

let failures = 0;
for (const [name, condition] of checks) {
  try {
    if (condition instanceof RegExp) assert.match(sql, condition);
    else assert.ok(condition, 'La migración debe mantener el contrato de seguridad');
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}: ${error.message}`);
  }
}
console.log(`\n${checks.length - failures}/${checks.length} comprobaciones estáticas correctas`);
if (failures) process.exitCode = 1;
