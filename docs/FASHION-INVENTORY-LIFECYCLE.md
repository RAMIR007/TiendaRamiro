# Moda — inventario de piezas únicas y productos reponibles

## Objetivo comercial
La escasez real de artículos únicos es una ventaja de RamiroX Market. El catálogo debe comunicar disponibilidad verdadera y retirar rápidamente las piezas únicas vendidas, sin perder el historial comercial.

## Clasificación al publicar
- **Lote único:** cantidad inicial total de 1 o 2 piezas. No se espera reposición del mismo artículo.
- **Reponible:** cantidad inicial total superior a 2 piezas. Puede agotarse y volver a estar disponible en el futuro.
- La clasificación se fija al publicar y no se recalcula cuando el stock baja por ventas. En productos con tallas/colores, se utiliza la suma de las cantidades iniciales de todas las variantes.
- No inferir que un producto es reponible solo porque el stock actual haya sido reducido a 1 o 2.
- Si el inventario inicial no está confirmado, el publicador debe definir la política antes de publicar.

## Comportamiento al agotarse
### Lote único (1–2 piezas iniciales)
Cuando el stock disponible de todas sus variantes llega a cero:
- Retirar inmediatamente el producto de la tienda pública.
- Excluirlo de categorías, búsqueda, filtros, sitemap y vistas previas sociales.
- Invalidar o mostrar una página de artículo no disponible en los enlaces compartidos; no permitir iniciar una compra.
- Marcar el registro como retirado/archivado para evitar que reaparezca por caché.
- No hacer borrado físico de una fila que esté referenciada por pedidos u otros registros históricos. La retirada pública debe ser completa; el registro interno se conserva para integridad, auditoría y pedidos anteriores.
- No volver a publicar automáticamente el artículo agotado. Una nueva unidad realmente disponible se publica como una nueva disponibilidad/artículo según la política comercial.

### Reponible (más de 2 piezas iniciales)
Cuando el stock llega a cero:
- No eliminar el producto ni su ficha administrativa.
- Mantenerlo como agotado/no comprable, con estado claro en la tienda según el comportamiento de catálogo que se apruebe.
- Permitir reponer stock en el futuro y volver a publicarlo sin recrear el producto ni perder su historial.
- No mostrar variantes agotadas como disponibles.

## Variantes
- La disponibilidad de un artículo con variantes se calcula por variante.
- Un producto único con varias tallas/colores permanece publicado mientras al menos una variante tenga stock; las variantes agotadas se deshabilitan.
- Solo se retira el producto único cuando todas sus variantes están agotadas.
- No utilizar disponibilidad de proveedor para fingir stock de un artículo declarado único.
- No obligar a accesorios a tener talla.

## Condición y atributos
Mantener separados:
- Condición: `Nuevo con etiquetas`, `Nuevo`, `Como nuevo`.
- Política de inventario: lote único o reponible.
- Disponibilidad: disponible, agotado o retirado.
Marca, tipo, talla, sistema de tallas, color y demás atributos se mantienen según la especificación de moda existente.

## Mensajería / entrega — decisión comercial
- No calcular automáticamente el coste de mensajería.
- No estimar tarifas por municipio, peso, distancia o proveedor.
- El coste y las condiciones de mensajería se negocian directamente con el comprador.
- En catálogo/checkout/pedido, indicar que la mensajería está pendiente de acuerdo y no está incluida en el subtotal de productos.
- No presentar el subtotal de productos como total final con entrega incluida.
- La recogida se comunica por separado cuando el comprador la seleccione.
- No crear ni modificar datos reales ni funciones de base de datos para implementar esta decisión sin autorización específica.

## Compatibilidad y seguridad
- Mantener intacto el inventario y las reglas de categorías que no sean moda.
- La política única/reponible debe ser explícita y persistente; no derivarla del stock vivo después de publicar.
- Preferir retirada lógica/archivado a borrado físico para conservar referencias de pedidos, líneas, auditoría y analítica.
- Cualquier campo, tabla, índice, trigger, RPC, política RLS o migración necesaria se presenta primero como propuesta separada. No ejecutar ni aplicar cambios de esquema en esta fase.

## Modelo actual verificado (Supabase, lectura 2026-12-06)
La tabla `public.products` contiene `id`, `name`, `category`, `price_cents`, `stock`, `badge`, `description`, `images`, `variants` (arreglo de texto), `active`, `created_at`, `updated_at` y `supplier_available`. No existen actualmente columnas para marca, condición, tipo de artículo, política único/reponible, stock inicial ni fecha/motivo de retirada. Tampoco existe una tabla relacional de variantes con stock por talla/color.

La función remota `private.create_order` (firmas de 7 y 8 argumentos) bloquea la fila de producto, comprueba `active`, valida el texto de variante, comprueba stock general o disponibilidad de proveedor, guarda una instantánea de nombre/variante/precio/cantidad en `order_items` y descuenta `products.stock`. **No** mantiene inventario por variante ni desactiva/archiva automáticamente un producto cuando el stock llega a cero.

La FK `order_items.product_id → products.id` utiliza `ON DELETE SET NULL`. Las líneas de pedido conservan instantáneas propias de nombre, variante, precio, cantidad, coste y comisión; sin embargo, borrar físicamente el producto elimina el vínculo relacional desde la línea histórica. Por eso, para piezas únicas se recomienda retirada lógica, no borrado físico.

## Propuesta técnica compatible (no aplicada)
### Campos en `products`
- `fashion_type`: ropa, calzado o accesorio.
- `brand`: marca confirmada por quien publica.
- `condition`: conservar los tres valores exactos visibles: `Nuevo con etiquetas`, `Nuevo`, `Como nuevo`.
- `inventory_policy`: `unique_lot` o `replenishable`; se fija al publicar y no cambia cuando baja el stock.
- `initial_stock_total`: fotografía inmutable de la cantidad inicial total al publicar; en artículos con variantes equivale a la suma inicial de sus variantes.
- `retired_at` y `retirement_reason`: auditoría de retirada de lotes únicos agotados.

### Tabla propuesta `product_variants`
- `id`, `product_id`, SKU opcional, talla opcional, sistema de tallas opcional, color, cantidad inicial, stock actual y estado.
- Accesorios sin talla siguen siendo válidos.
- El stock de cada combinación talla/color es independiente. El stock general del producto, si se conserva por compatibilidad, debe ser la suma de sus variantes y no una segunda fuente editable.

### Reglas de servidor que habrá que diseñar
- Para artículos sin variantes, validar y descontar `products.stock` como hoy.
- Para artículos con variantes, recibir un identificador de variante, bloquear la fila de esa variante, validar su stock y descontarlo dentro de la misma transacción.
- Al agotarse una variante, marcar solo esa variante como no disponible.
- Si `inventory_policy = unique_lot` y todas las variantes (o el stock general) llegan a cero, desactivar y archivar el producto en la misma transacción del pedido.
- Si `inventory_policy = replenishable`, conservar la ficha como agotada/no comprable y permitir reposición futura sin recrear el producto.
- No permitir disponibilidad de proveedor para un lote declarado único.
- Mantener `order_items.variant` como instantánea legible de talla/color; cualquier nueva referencia `variant_id` debe ser nullable y preservar la línea histórica si la variante se archiva.
- La retirada debe propagarse a catálogo, búsqueda, filtros, feed, sitemap y vistas sociales. Las cachés de piezas únicas no pueden seguir sirviendo metadatos después de la retirada.

### Límite de autorización
Esta propuesta no autoriza SQL, migraciones, cambios de esquema, RPC, SECURITY DEFINER, grants, RLS ni modificación de inventario real. Cada cambio de base de datos se presentará como una operación concreta para aprobación separada. Hasta entonces, la sección de moda no debe simular control de stock por talla/color.

## Pruebas de aceptación
1. Producto con 1 unidad inicial: se retira de la tienda al venderse la última unidad.
2. Producto con 2 unidades iniciales: se retira al agotarse.
3. Producto con 3 o más unidades iniciales: se conserva y queda agotado al llegar a cero.
4. Producto reponible que vuelve a recibir stock: reaparece disponible sin recrear el producto.
5. Producto único con variantes: sigue visible mientras quede stock en alguna variante y se retira al agotarse la última.
6. Enlaces compartidos, búsqueda, filtros, sitemap y caché no exponen un artículo único retirado.
7. Pedidos históricos conservan sus referencias y datos de línea.
8. Los productos de otras categorías mantienen su comportamiento actual.
9. Checkout muestra subtotal de productos y mensajería pendiente de negociación, sin calcularla.
10. No se ejecutan pedidos reales ni cambios de base de datos durante las pruebas.
