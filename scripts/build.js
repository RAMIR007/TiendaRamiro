// scripts/build.js — Verificación previa al despliegue.
// Comprueba los assets estáticos y la ruta dinámica de vistas previas.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const rootDir = path.join(__dirname, '..');
const publicDir = path.join(rootDir, 'public');

const requiredFiles = [
  'index.html', 'admin.html', 'reset-password.html', 'robots.txt', 'sitemap.xml',
  '_headers', 'css/store.css', 'css/admin.css', 'js/config.js', 'js/utils.js',
  'js/supabase-config.js', 'js/supabase.js', 'js/data.js', 'js/cart.js',
  'js/store.js', 'js/admin.js', 'js/commerce-enhancements.js', 'js/reset-password.js',
  'img/placeholder-800.webp', 'img/placeholder-400.webp', 'img/products/p1-1-800.webp'
];

const missing = requiredFiles.filter((file) => !fs.existsSync(path.join(publicDir, file)));
const workerEntry = path.join(rootDir, 'worker', 'index.mjs');
const wranglerConfig = path.join(rootDir, 'wrangler.jsonc');

if (!fs.existsSync(workerEntry)) missing.push('worker/index.mjs');
if (!fs.existsSync(wranglerConfig)) missing.push('wrangler.jsonc');

if (missing.length > 0) {
  console.error('Faltan archivos necesarios para el despliegue:');
  missing.forEach((file) => console.error(`  - ${file}`));
  process.exit(1);
}

const config = fs.readFileSync(wranglerConfig, 'utf8');
let parsedConfig;
try {
  parsedConfig = JSON.parse(config);
} catch (error) {
  console.error(`wrangler.jsonc no contiene JSON válido: ${error.message}`);
  process.exit(1);
}
const workerSyntax = spawnSync(process.execPath, ['--check', workerEntry], { stdio: 'inherit' });
if (workerSyntax.status !== 0) process.exit(workerSyntax.status || 1);
if (parsedConfig.main !== './worker/index.mjs'
  || parsedConfig.version_metadata?.binding !== 'CF_VERSION_METADATA'
  || parsedConfig.assets?.binding !== 'ASSETS'
  || !parsedConfig.assets?.run_worker_first?.includes('/share/*')
  || !parsedConfig.assets?.run_worker_first?.includes('/api/*')) {
  console.error('La configuración de Wrangler no incluye la metadata de versión o no enruta /share/* y /api/* a través del Worker.');
  process.exit(1);
}

console.log(`public/ listo para desplegar (${requiredFiles.length} archivos verificados); Worker de previews configurado.`);
