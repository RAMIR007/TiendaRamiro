// Contratos estáticos de promociones por sección y tipos de Moda personalizados.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const migration = read('supabase/migrations/20261214162641_product_promotions.sql');
const classificationMigration = read('supabase/migrations/20261229122000_align_fashion_promotion_classification.sql');
const data = read('public/js/data.js');
const api = read('public/js/supabase.js');
const admin = read('public/js/admin.js');
const html = read('public/admin.html');
const worker = read('worker/index.mjs');
const checks = [
  ['se reservan id=1 para tienda e id=2 para Moda', migration.includes('values (1, false, 0), (2, false, 0)')],
  ['se mantienen las políticas RLS existentes y no se crea otra tabla', migration.includes('store_promotions_public_read') && migration.includes('store_promotions_admin_all') && !migration.includes('fashion_promotions')],
  ['la RPC aplica la promoción según categoría en backend', migration.includes('v_fashion_discount_percent') && classificationMigration.includes("private.is_fashion_product(v_product.category, v_product.fashion_type, v_product.description)")],
  ['la clasificación de Moda reconoce subcategorías y metadatos manuales', classificationMigration.includes('create or replace function private.is_fashion_product') && classificationMigration.includes('rx-manual-fashion:v1:') && classificationMigration.includes('zapatos?(-|$)')],
  ['el validador SQL de metadatos manuales tiene una expresión regular completa', classificationMigration.includes("return coalesce(v_fashion_type ~ '^[[:alnum:]][[:alnum:] -]{1,39}
  ['el cálculo del frontend usa la misma clasificación de Moda', data.includes('function isFashionProductForPromotion') && data.includes('isFashionProductForPromotion(product)')],
  ['los enlaces compartidos usan la clasificación de Moda', worker.includes('function isFashionProductForPromotion') && worker.includes('isFashionProductForPromotion(product)') && worker.includes('fashion_type')],
  ['se conserva el modo individual acumulable', migration.includes("v_applied_discount_percent := least(100, v_applied_discount_percent + v_product_discount_percent)")],
  ['se permite tipo personalizado con longitud y caracteres acotados', migration.includes('products_fashion_type_custom_check') && migration.includes("fashion_type ~ '^[[:alnum:]][[:alnum:] -]{1,39}$'")],
  ['el catálogo normaliza tipos personalizados', data.includes('function normalizeFashionType') && data.includes('fashionType: normalizeFashionType(fashionType)')],
  ['la API consulta la fila de promoción según sección', api.includes("scope === 'fashion' ? 2 : 1")],
  ['la API confirma que la promoción se guardó y rechaza filas inexistentes', api.includes("prefer: 'return=representation'") && api.includes('if (!updated)') && api.includes('configuración correspondiente no existe')],
  ['el panel contiene formularios independientes de promoción', html.includes('id="storePromotionForm"') && html.includes('id="fashionPromotionForm"') && admin.includes("handleSaveStorePromotion(event, 'fashion')")],
  ['el formulario permite escribir tipos personalizados', html.includes('id="pFashionType" class="form-control" list="fashionTypeOptions"') && admin.includes("normalizeFashionType(document.getElementById('pFashionType')")],
  ['el filtro administrativo descubre tipos personalizados del catálogo', admin.includes('function fillFashionAdminTypeFilter') && admin.includes('fillFashionAdminTypeFilter(allFashion.map((product) => product.fashionType))')],
  ['la IA acepta tipos personalizados con validación acotada', worker.includes('const rawFashionType') && worker.includes('fashionType: { type: ["string", "null"] }') && !worker.includes('fashionType: { type: ["string", "null"], enum:')]
];
let failures = 0;
for (const [name, ok] of checks) {
  if (ok) console.log('  ok  ' + name);
  else { failures += 1; console.error('  FAIL ' + name); }
}
console.log('\n' + (checks.length - failures) + '/' + checks.length + ' comprobaciones correctas');
if (failures) process.exitCode = 1;
, false);")],
  ['el cálculo del frontend usa la misma clasificación de Moda', data.includes('function isFashionProductForPromotion') && data.includes('isFashionProductForPromotion(product)')],
  ['los enlaces compartidos usan la clasificación de Moda', worker.includes('function isFashionProductForPromotion') && worker.includes('isFashionProductForPromotion(product)') && worker.includes('fashion_type')],
  ['se conserva el modo individual acumulable', migration.includes("v_applied_discount_percent := least(100, v_applied_discount_percent + v_product_discount_percent)")],
  ['se permite tipo personalizado con longitud y caracteres acotados', migration.includes('products_fashion_type_custom_check') && migration.includes("fashion_type ~ '^[[:alnum:]][[:alnum:] -]{1,39}$'")],
  ['el catálogo normaliza tipos personalizados', data.includes('function normalizeFashionType') && data.includes('fashionType: normalizeFashionType(fashionType)')],
  ['la API consulta la fila de promoción según sección', api.includes("scope === 'fashion' ? 2 : 1")],
  ['la API confirma que la promoción se guardó y rechaza filas inexistentes', api.includes("prefer: 'return=representation'") && api.includes('if (!updated)') && api.includes('configuración correspondiente no existe')],
  ['el panel contiene formularios independientes de promoción', html.includes('id="storePromotionForm"') && html.includes('id="fashionPromotionForm"') && admin.includes("handleSaveStorePromotion(event, 'fashion')")],
  ['el formulario permite escribir tipos personalizados', html.includes('id="pFashionType" class="form-control" list="fashionTypeOptions"') && admin.includes("normalizeFashionType(document.getElementById('pFashionType')")],
  ['el filtro administrativo descubre tipos personalizados del catálogo', admin.includes('function fillFashionAdminTypeFilter') && admin.includes('fillFashionAdminTypeFilter(allFashion.map((product) => product.fashionType))')],
  ['la IA acepta tipos personalizados con validación acotada', worker.includes('const rawFashionType') && worker.includes('fashionType: { type: ["string", "null"] }') && !worker.includes('fashionType: { type: ["string", "null"], enum:')]
];
let failures = 0;
for (const [name, ok] of checks) {
  if (ok) console.log('  ok  ' + name);
  else { failures += 1; console.error('  FAIL ' + name); }
}
console.log('\n' + (checks.length - failures) + '/' + checks.length + ' comprobaciones correctas');
if (failures) process.exitCode = 1;
