# Auditoría de preparación para lanzamiento — 2026-12-07

## Alcance y método

Auditoría de lectura del repositorio `RAMIR007/TiendaRamiro`, ramas/PRs, GitHub Actions, Worker checks, catálogo y metadatos de Supabase. Las pruebas automatizadas usaron fixtures sintéticos. No se crearon pedidos, pagos, productos ni usuarios; no se modificó Supabase, inventario, secretos, DNS ni configuración de producción.

## Estado del código integrado

- PR #27 integrada en `main` mediante squash.
- SHA resultante de `main`: `94ae8c113b23d77fb3ea064285552de9afd68dcb`.
- La PR #27 incorporó la mejora del panel administrativo: resumen, filtros, actualización manual, estados de carga/error y mejor uso en móvil.
- GitHub Actions de `main`: pruebas de integración/utilidades y validación de assets completadas correctamente.
- La suite de Cloudflare para el SHA de `main` terminó en `success`. El smoke público posterior confirmó HTTP 200 para `/`, `/admin.html`, `/reset-password.html`, `/robots.txt`, `/sitemap.xml` y los assets locales detectados.
- El smoke es HTTP/estático: no demuestra por sí solo autenticación, consulta real desde navegador, checkout ni que una versión específica esté sirviendo tráfico. El identificador/version ID de Cloudflare no quedó disponible en la evidencia accesible.

## Estado de Supabase (solo lectura)

- Las 13 versiones de migración que aparecen en el árbol de `main` coinciden con el historial remoto y figuran aplicadas, incluida `20261206130000_fashion_inventory_lifecycle.sql`.
- No se ejecutó ninguna migración ni SQL de escritura.
- Conteos actuales: 11 productos activos, 10 categorías activas, 2 perfiles con rol administrador y 0 pedidos.
- Los 11 productos activos tienen precio positivo, al menos una imagen y disponibilidad de pedido según los campos consultados.
- No hay productos activos de moda ni filas en `product_variants`. La estructura de inventario de moda existe, pero falta cargar artículos reales de esa categoría.
- El bucket `product-images` existe, es público para lectura de imágenes, limita archivos a 8 MiB y acepta WebP/JPEG/PNG. Las políticas consultadas limitan las escrituras al administrador.
- La RPC activa de siete argumentos delega en la función privada `SECURITY DEFINER` con `search_path=pg_catalog`; el cálculo de comisión fija/porcentual y la validación de stock se hacen en servidor con bloqueo de filas. La firma legacy de cuatro argumentos no concede EXECUTE a `anon` ni `authenticated`.
- Las políticas RLS consultadas limitan costos/ubicaciones a administradores y restringen la lectura de pedidos/líneas por propietario, vendedor o administrador según rol.

## Pruebas de experiencia y seguridad

La PR #28 añade pruebas Playwright de administración con sesión y datos sintéticos, bloqueando todas las escrituras a Supabase. En el SHA inicial de esa PR se ejecutaron 42 pruebas: 42 pasaron en Chromium de escritorio y perfil móvil. Incluyen:
- Restauración de sesión administrativa y rechazo de perfiles pendientes.
- Carga del catálogo y KPIs.
- Apertura/cierre del formulario Nuevo Producto.
- Presencia de campos principales y estado inicial del asistente IA.
- Ausencia de desbordamiento horizontal en el panel/modal móvil.
- Recorridos de catálogo, filtros, carrito, validación, mensajería/recogida y errores de checkout.

Las pruebas no guardan productos, no suben imágenes y no crean pedidos reales.

## Agentes y Skills

Se actualizaron los perfiles existentes `customer-journey-tester`, `qa-security` y `ui-ux-designer`, además de la Skill `customer-journey-testing`, para incluir la experiencia administrativa y exigir fixtures sintéticos sin escrituras. No se creó otro agente porque ya existen perfiles especializados de UX, QA, seguridad, release-readiness y gestión de integración; crear duplicados no aportaría cobertura adicional.

## Pendientes que no bloquean el checkout de invitado

1. **Cuentas de clientes / Google OAuth:** el checkout de invitado funciona, pero la vinculación de pedidos y el acceso Google de clientes no están incluidos en la versión integrada. No impiden recibir pedidos como invitado.
2. **Asistente DeepSeek:** el endpoint depende del secreto backend `DEEPSEEK_API_KEY`. No se leyó ni configuró ningún secreto y no se consumió API. El catálogo se puede gestionar manualmente.
3. **Moda:** la estructura está aplicada, pero el catálogo activo no tiene productos de moda ni variantes. No publicar fichas sin confirmar manualmente talla, color, condición, precio y existencias.
4. **Confirmación de pedido ante pérdida de conexión:** la interfaz conserva el carrito y advierte que se contacte con la tienda antes de reintentar. No existe una clave de idempotencia persistente; resolverlo completamente requeriría un cambio de contrato/esquema y queda fuera de esta auditoría.
5. **Endurecimiento de Auth:** el asesor de seguridad informa una advertencia: la protección contra contraseñas filtradas está desactivada. Debe revisarla el propietario en Supabase Auth. No se modificó configuración de Auth, permisos, RLS ni políticas.

## PRs y ramas históricas

No se deben fusionar ramas completas por su número de commits. Las ramas asociadas a funcionalidades ya integradas por PRs anteriores deben conservarse como historial, no volver a fusionarse. Las PRs antiguas de auditoría/documentación y las Dependabot con checks obsoletos requieren actualización o cierre; la PR #5 mezcla cambios de checkout/cuentas con migraciones y cambios de seguridad y no es apta para merge íntegro. Ninguna de esas ramas autoriza ejecutar SQL ni cambiar el esquema activo.

## Criterio de lanzamiento

La tienda tiene catálogo activo, panel administrativo, checkout de invitado con total confirmado por servidor, envío del vale a WhatsApp y smoke público estático satisfactorio. La prueba de navegador del checkout usa RPC simulada y no sustituye una compra real; no se debe crear un pedido real como prueba. Antes de anunciar disponibilidad comercial, el propietario debe confirmar manualmente que puede iniciar sesión en el panel con sus credenciales y que los 11 productos, precios, fotos y existencias representan mercancía real disponible. El coste de mensajería se acuerda directamente con el comprador y no está incluido en el subtotal de productos.

Este documento registra evidencia y limitaciones; no constituye una certificación de que una versión exacta de Cloudflare esté sirviendo tráfico ni una autorización para ejecutar operaciones restringidas.
