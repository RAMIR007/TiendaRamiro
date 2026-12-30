const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const adminHtml = read('public/admin.html');
const adminJs = read('public/js/admin.js');
const supabaseJs = read('public/js/supabase.js');
const storeJs = read('public/js/store.js');
const dataJs = read('public/js/data.js');

assert.match(adminHtml, /<select id="pFashionType"/);
assert.doesNotMatch(adminHtml, /<datalist id="fashionTypeOptions"/);
assert.match(adminHtml, /id="addFashionTypeBtn"/);
assert.match(adminHtml, /id="newFashionTypeInput"/);
assert.match(adminJs, /async function handleCreateFashionType/);
assert.match(adminJs, /active !== false && !String\(category\.key \|\| ''\)\.startsWith\('tipo-moda-'\)/);
assert.match(supabaseJs, /active: category\.active !== false/);
assert.match(supabaseJs, /row\.fashion_type = product\.fashionType \|\| null/);
assert.match(dataJs, /Boolean\(fashionType\) && !inventoryPolicy && inventoryVariants\.length === 0/);
assert.match(storeJs, /product-condition-label/);
assert.match(storeJs, /product\.badge === 'Nuevo' \? 'Recién añadido'/);

console.log('Contrato de taxonomía Moda: 10 comprobaciones correctas.');
