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
- Permitir reponer stock en el futuro y volver a publicarlo sin recrear el artículo ni perder su historial.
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
