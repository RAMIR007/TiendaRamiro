# Moda — paquete de inventario y RPC

**Estado: propuesta en rama de GitHub. No aplicada a Supabase.**

## Incluido en este paquete

- `20261206130000_fashion_inventory_lifecycle.sql`: esquema aditivo, RLS de la nueva tabla de variantes, guardas de cantidad inicial inmutable, sincronización de stock agregado y reemplazo forward-only de `private.create_order(text,text,text,text,text,text,jsonb)`.
- `fashion-inventory-migration.test.js`: verificaciones estáticas. No conecta con Supabase.
- `npm test` ejecuta las nuevas comprobaciones.

## Modelo de datos

- Los productos existentes conservan `inventory_policy IS NULL` y continúan por la ruta actual de stock general y variantes de texto.
- Publicar moda exige `fashion_type`, `condition`, `initial_stock_total` y una política fija.
- `unique_lot` requiere 1–2 piezas iniciales; `replenishable` requiere más de 2.
- El inventario por talla/color vive en `product_variants`. Cada fila representa una combinación comprable; `label` se copia a `order_items.variant` como instantánea histórica.
- `products.stock` se sincroniza como suma del stock de variantes activas; no debe editarse como segunda fuente de verdad. Una variante inactiva no aporta disponibilidad pública.
- Las cantidades iniciales y la política no pueden cambiar tras publicar. Las variantes se desactivan, no se borran.
- Los accesorios sin talla siguen siendo válidos: se puede crear una variante sin `size` ni `size_system`, usando una etiqueta descriptiva.

## Secuencia para publicar

Para un artículo con variantes:
1. Crear el producto con `inventory_policy = NULL`.
2. Crear todas las filas de `product_variants` con cantidades iniciales positivas.
3. Actualizar el producto fijando `fashion_type`, `condition`, `initial_stock_total` e `inventory_policy`. El trigger valida que la suma de cantidades iniciales coincida.

Para un artículo sin variantes, publicar con `stock = initial_stock_total`.

## Checkout

- El artículo con variantes debe enviar `variant_id`; la RPC bloquea producto y variante, valida stock, descuenta dentro de la transacción y guarda la etiqueta de variante como snapshot.
- Un lote único se retira lógicamente (`active=false`, `retired_at`, `retirement_reason`) cuando el stock agregado llega a cero.
- Un reponible permanece activo pero no comprable cuando llega a cero.
- Los productos no clasificados siguen usando el flujo existente.
- Se conservan comisiones, snapshots de pedido, checkout invitado y las firmas públicas actuales de siete y ocho argumentos.
- No se permite disponibilidad de proveedor para moda clasificada.

## Integración de aplicación pendiente

Esta PR no modifica todavía el formulario de administración ni la tienda pública. Antes de activar productos de moda, falta:
1. Añadir al panel tipo, marca, condición, política y gestión de stock por variante.
2. Leer y mapear `product_variants` en consultas públicas y administrativas.
3. Mostrar solo variantes disponibles y enviar `variant_id` en el carrito.
4. Excluir lotes únicos retirados del catálogo, búsqueda, filtros, sitemap, feed y vistas previas sociales; invalidar cachés.
5. Añadir pruebas de navegador/integración para ciclo único/reponible, selección de variante y retirada de enlaces compartidos.

Por tanto, este paquete es una **propuesta de implementación de base de datos/RPC**, no una declaración de que la sección de moda está lista para vender.

## Límites de aprobación

Que el SQL exista en GitHub no autoriza su ejecución. Aplicar esta migración, cambiar esquema/RPC/RLS/grants o completar backfills de productos reales requiere una aprobación expresa posterior para la operación exacta. Esta PR no ejecuta SQL ni modifica datos reales.
