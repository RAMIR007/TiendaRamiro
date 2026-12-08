# Pruebas E2E del panel administrativo

La suite `tests/e2e/admin.spec.cjs` valida el flujo de administración con una sesión de Supabase sintética y respuestas REST simuladas.

## Recorridos cubiertos

- Restauración de sesión para un perfil administrador.
- Bloqueo de perfiles con rol `pending`.
- Carga del catálogo, KPIs, categorías, pedidos vacíos y auditoría vacía.
- Apertura y cierre del formulario Nuevo Producto.
- Presencia de los campos básicos, inventario de moda y asistente IA.
- Comprobación de que el formulario abre sin guardar ni subir contenido.
- Ausencia de desbordamiento horizontal en el viewport móvil.

## Barreras de seguridad

- La sesión, el usuario, el perfil, las categorías y el producto son fixtures sintéticos.
- Los endpoints de Supabase se interceptan dentro de Playwright.
- Las solicitudes mutantes se bloquean y se registran; los tests fallan si se intenta escribir en Supabase.
- No se envían pedidos, pagos, mensajes, correos ni imágenes.
- La suite se ejecuta en Chromium de escritorio y perfil móvil mediante el workflow `RamiroX Market browser tests`.

La suite de navegador conserva esas barreras de solo lectura. Las pruebas de integración `npm test` pueden ejercitar altas, ediciones y carga de imágenes únicamente contra un mock en memoria que falla ante rutas no simuladas; esos fixtures no autorizan guardar productos reales.

Estos tests validan interacción y layout, pero no sustituyen una comprobación manual con la cuenta real del administrador ni autorizan escrituras reales.
