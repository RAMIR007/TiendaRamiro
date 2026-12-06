# Moda — integración de inventario y catálogo

**Estado del código: integrado en la PR #25. Estado de base de datos: migración propuesta, todavía no aplicada.**

## Funcionalidad incluida en la rama

### Administración
- Clasificación del artículo: ropa, calzado o accesorio.
- Marca opcional y condición: `Nuevo con etiquetas`, `Nuevo` o `Como nuevo`.
- Política inicial calculada automáticamente: `unique_lot` para 1–2 unidades; `replenishable` para más de 2. El administrador no puede escoger una política que contradiga la cantidad inicial.
- Editor de variantes talla/color con stock por combinación. Los accesorios pueden usar una etiqueta como `Unitalla` sin talla ni sistema.
- El inventario inicial y la estructura de variantes se bloquean después de publicar.
- La conversión de un producto legacy a moda lo oculta primero del catálogo; solo vuelve a publicarse cuando las variantes y la política quedan guardadas correctamente. Si una operación falla, el producto permanece inactivo.
- En lotes únicos no se puede aumentar stock; el panel permite editar stock de reponibles.
- Retirar productos de moda es una retirada lógica: conserva la ficha, las variantes y las relaciones históricas. Un reponible retirado manualmente puede reactivarse desde el panel.

### Tienda y carrito
- El catálogo carga metadatos y variantes relacionales cuando el esquema está disponible. La selección pública no expone cantidades iniciales ni motivos/fechas internos de retirada.
- Filtros de tipo, marca, talla, condición, disponibilidad y rango de precio.
- Por RLS, el catálogo público recibe solo variantes disponibles; las agotadas no se exponen ni pueden añadirse al carrito. El panel administrativo conserva la vista de todas las variantes para gestionar reposiciones.
- El carrito conserva `variantId` y envía `variant_id` al RPC. El servidor valida y descuenta stock bajo bloqueo transaccional.
- Los artículos únicos desaparecen del catálogo al agotarse todas sus variantes; los reponibles siguen visibles como agotados.
- El stock agregado del producto se muestra como suma de variantes activas.
- Los productos que no son moda mantienen la ruta actual.

### Compatibilidad antes de aplicar la migración
- La consulta de productos intenta leer el esquema extendido.
- Si Supabase aún no tiene las columnas/tabla, la app vuelve a la consulta anterior y mantiene el catálogo existente.
- El panel muestra que la gestión de moda está pendiente y no permite publicar fichas de moda antes de que el esquema esté disponible.
- El Worker de vistas previas sociales también tiene fallback al esquema anterior.

### Enlaces sociales
- Los botones de compartir usan `/share/{product_id}`.
- Cloudflare Worker consulta nombre, imagen, precio y disponibilidad actual.
- Un lote único agotado o inactivo devuelve 404; un reponible agotado conserva su ficha y se muestra como agotado.
- Las vistas previas usan `Cache-Control: no-store`: se consulta el estado actual en cada petición y no se sirven metadatos cacheados de una pieza única vendida.
- El Worker obtiene la URL y la clave publishable desde el archivo público existente `/js/supabase-config.js`; no duplica credenciales en `wrangler.jsonc`.
- El importador JSON legacy rechaza exportaciones que contengan inventario de moda para evitar perder variantes, política y cantidades; los productos de moda se gestionan desde el editor específico.

## Validación automatizada

- `npm test`: pruebas existentes, verificaciones estáticas de migración y pruebas unitarias del Worker.
- `npm run build`: comprueba assets y que Wrangler enruta únicamente `/share/*` al Worker.
- Playwright: filtros, variante disponible/agotada, carrito local, artículos retirados y enlaces WhatsApp/Facebook/Telegram. Las pruebas usan fixtures sintéticos y bloquean escrituras.
- Workflow `Fashion inventory PostgreSQL migration tests`: aplica la migración en un PostgreSQL 17 efímero y comprueba:
  - retirada de lotes únicos con y sin variantes;
  - conservación de reponibles agotados y reposición;
  - bloqueo de cambios a política/cantidad inicial y eliminación de variantes;
  - snapshots de variante y comisiones;
  - compatibilidad del checkout legacy y wrapper de ocho argumentos;
  - grants, políticas RLS y SECURITY DEFINER/search_path de la RPC propuesta.
- El preflight acepta un Supabase Preview omitido únicamente si la omisión está justificada por la configuración del proyecto y pasa el test PostgreSQL exacto de la migración. Si no existe ni Preview exitoso ni test local exitoso, bloquea el merge.

## Límites de despliegue y activación

1. La migración `20261206130000_fashion_inventory_lifecycle.sql` está versionada en GitHub, pero **no se ha ejecutado en Supabase**.
2. La función RPC y los grants/RLS incluidos en el archivo son código propuesto, no cambios remotos.
3. Hasta aplicar la migración con autorización específica, el panel de moda permanece desactivado y el catálogo funciona con el esquema legacy.
4. Aplicar la migración en Supabase, modificar RPC/SECURITY DEFINER, RLS/grants o crear/backfillear productos reales requiere autorización específica posterior.
5. La integración de código no declara la tienda lista para vender. Tras el merge deben verificarse el build de Cloudflare para el SHA exacto, la versión activa, el smoke test público y la activación de la migración por separado.

## Secuencia operativa al autorizar la migración

1. Confirmar que el SHA de producción contiene la migración revisada.
2. Obtener autorización explícita para aplicar exactamente `20261206130000_fashion_inventory_lifecycle.sql`.
3. Ejecutar una sola vez mediante el flujo controlado de migraciones; no usar SQL ad hoc.
4. Verificar columnas, tabla, índices, triggers, funciones, grants y RLS mediante consultas de solo lectura.
5. Comprobar que la app detecta el esquema y habilita el editor de moda.
6. Crear primero un producto sintético en un entorno de prueba autorizado; nunca crear pedidos/pagos reales.
7. No publicar inventario comercial hasta completar las pruebas y revisión humana del catálogo.
