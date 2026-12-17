// Contratos estáticos de promociones por sección y tipos de Moda personalizados.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const migration = read('supabase/migrations/20261214162641_product_promotions.sql');
const data = read('public/js/data.js');
const api = read('public/js/supabase.js');
const admin = read('public/js/admin.js');
const html = read('public/admin.html');
const worker = read('worker/index.mjs');
const checks = [
  ['se reservan id=1 para tienda e id=2 para Moda', /values \(1, false, 0\), \(2, false, 0\)[\s\S]*on conflict \(id\) do nothing/i.test(migration)],
  ['se mantienen las mismas políticas RLS y permisos', /store_promotions_public_read[\s\S]*store_promotions_admin_all/i.test(migration) && !/fashion_promotions|create policy .*fashion/i.test(migration)],
  ['la RPC aplica la promoción según categoría en backend', /v_fashion_discount_percent[\s\S]*where id = 2[\s\S]*when v_product\.category = 'moda' then v_fashion_discount_percent/i.test(migration)],
  ['se conserva el modo individual acumulable', /discount_mode = 'stack'[\s\S]*least\(100, v_global_discount_percent \+ v_product_discount_percent\)/i.test(migration)],
  ['se permite tipo personalizado con longitud y caracteres acotados', /products_fashion_type_custom_check[\s\S]*fashion_type ~ '\^\[\[:alnum:\]\]\[\[:alnum:\] -\]\{1,39\}\$'/i.test(migration)],
  ['el catálogo normaliza tipos personalizados', /function normalizeFashionType[\s\S]*function formatFashionTypeLabel/i.test(data) && /fashionType: normalizeFashionType\(fashionType\)/i.test(data)],
  ['la API consulta la fila de promoción según sección', /scope === 'fashion' \? 2 : 1/i.test(api)],
  ['el panel contiene formularios independientes de promoción', /id="storePromotionForm"[\s\S]*id="fashionPromotionForm"/i.test(html) && /handleSaveStorePromotion\(event, 'fashion'\)/i.test(admin)],
  ['el formulario permite escribir tipos personalizados', /id="pFashionType" class="form-control" list="fashionTypeOptions"/i.test(html) && /normalizeFashionType\(document\.getElementById\('pFashionType'\)/i.test(admin)],
  ['la IA valida tipos personalizados y no usa una lista cerrada', /rawFashionType[\s\S]*fashionType = \/\^\[\\p\{L\}/i.test(worker) && !/fashionType: \{ type: \["string", "null"\], enum:/i.test(worker)
];
let failures = 0;
for (const [name, ok] of checks) {
  if (ok) console.log('  ok  ' + name);
  else { failures += 1; console.error('  FAIL ' + name); }
}
console.log('\n' + (checks.length - failures) + '/' + checks.length + ' comprobaciones correctas');
if (failures) process.exitCode = 1;
