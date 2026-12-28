# Auditoría de lanzamiento — RamiroX Market
**Fecha:** 2026-12-27  
**Repositorio auditado:** `RAMIR007/TiendaRamiro`  
**Commit de `main` al iniciar la auditoría:** `1e0954caec2592d67f2c45c03be640edc1d94eb7`  
**Alcance:** GitHub, código, CI, web pública, metadatos sociales y Supabase en modo estrictamente de solo lectura.

## Decisión ejecutiva

**No declarar la tienda lista para un lanzamiento comercial completo todavía.** La base funcional del catálogo y el checkout está integrada y las pruebas automatizadas recientes son satisfactorias, pero se encontraron bloqueos verificables: el esquema remoto de promociones no coincide con la migración versionada, las promociones independientes de Moda no tienen su fila remota, el inventario de moda actual utiliza stock compartido (no stock por talla/color), la protección contra contraseñas filtradas está desactivada y no hay evidencia de una prueba real completa de compra ni de la versión exacta activa en Cloudflare.

La actualización visual de Moda como categoría principal se implementa en una rama separada y no se considera publicada hasta verificar CI, merge y despliegue.

## 1. GitHub, ramas y CI

- `main` apunta a `1e0954caec2592d67f2c45c03be640edc1d94eb7`.
- PR #43 (validación de campos obligatorios del producto) ya está fusionada.
- La única PR abierta encontrada al auditar fue #44, una actualización Dependabot de `jsdom`; no forma parte del cambio de posicionamiento de Moda y no se fusionó.
- La ejecución de calidad de `main` #49985075983 terminó en `success`.
- La auditoría de dependencias #50879000186 terminó en `success`.
- Las pruebas PostgreSQL efímeras de inventario, promociones y configuración #49978856584 terminaron en `success`.
- Para PR #43, las pruebas de navegador #49984692981 y el preflight de release #49984692876 terminaron en `success`.
- Estas pruebas usan fixtures/sistemas efímeros; no equivalen a una compra real ni demuestran qué versión de Worker está atendiendo producción.

## 2. Catálogo real — lectura de Supabase

Proyecto confirmado por la URL pública del frontend: `zpttucawhdmhgqeuzaup` (RamiroTienda).

Consulta agregada de solo lectura:

- 22 productos registrados y 22 activos.
- 12 productos activos pertenecen a `moda` y otros 2 están clasificados en `zapatos-de-mujer`; los 14 son artículos de moda/calzado.
- Los 14 tienen stock positivo e imágenes.
- Los 12 productos de la categoría `moda` conservan metadatos en el marcador reversible `rx-manual-fashion:v1`.
- Los 2 zapatos están en la categoría separada `zapatos-de-mujer`, sin metadatos estructurados de moda; la marca y la talla aparecen en el nombre de cada producto.
- Hay 0 filas en `public.product_variants`.

**Implicación:** el catálogo principal de Moda reúne 14 artículos después de agrupar las categorías de ropa y calzado. Los 12 productos de `moda` usan opciones heredadas con stock compartido; los 2 zapatos no tienen tallas estructuradas y la talla se lee en el título. Ninguno tiene inventario relacional por combinación. No debe anunciarse disponibilidad por talla como stock garantizado hasta confirmar cada pieza y, si se desea control por talla/color, registrar variantes con existencias verificadas.

## 3. Bloqueo de promociones por divergencia de esquema

La migración versionada `20261214162641_product_promotions.sql` define:
- `store_promotions.id IN (1, 2)`;
- fila `id=1` para Tecnología/Hogar y fila `id=2` para Moda;
- un CHECK de tipo de moda que permite tipos personalizados acotados.

La lista de migraciones remotas incluye la versión `20261214162641`, pero la lectura del esquema remoto encontró:
- `store_promotions_id_check` todavía restringido a `id = 1`;
- solo existe la fila `id=1`; no existe la fila de Moda `id=2`;
- `products_fashion_type_check` todavía limita el tipo a `ropa`, `calzado` y `accesorio`, en lugar del CHECK personalizado descrito por la migración actual.

La promoción general remota está activa al 20% y termina en `2027-01-01 16:00:00+00`. La configuración remota de recogida tiene `allow_pickup=false`.

**Impacto:** el frontend consulta y actualiza la promoción de Moda mediante `id=2`. Una actualización PATCH sin representación puede devolver una respuesta vacía aunque no haya actualizado ninguna fila. Se corrigió en esta rama para exigir la fila devuelta y mostrar un error explícito cuando no exista. Eso evita afirmar falsamente que el descuento de Moda se guardó, pero no crea la fila ni modifica el esquema.

**Propuesta pendiente de autorización:** reconciliar el esquema mediante una migración nueva y forward-only (no editar una migración histórica), crear la fila de Moda desactivada y alinear el CHECK de tipos personalizados. Ejecutar esa migración en Supabase, cambiar constraints o permisos requiere autorización expresa específica. No se ejecutó SQL de escritura ni se modificó el esquema.

## 4. Seguridad y rendimiento

Los checks actuales de Supabase no muestran una incidencia crítica en el resultado recibido, pero sí:
- **Warning de seguridad:** protección contra contraseñas filtradas desactivada. Debe revisarla y habilitarla el propietario en Auth.
- 5 advertencias de inicialización de funciones Auth en políticas RLS (impacto de rendimiento).
- 6 grupos de políticas permisivas duplicadas para el mismo rol/acción.
- 2 claves foráneas sin índice de cobertura.
- 4 índices reportados como no utilizados.

No se cambiaron Auth, RLS, policies, grants, RPC ni funciones `SECURITY DEFINER`.

## 5. Experiencia pública y checkout

La lectura pública del sitio confirmó que la página servía el título y los metadatos antiguos centrados en “Tecnología, moda y hogar”. El texto del hero afirmaba que también se podía recoger en tienda, aunque la configuración remota actual tiene `allow_pickup=false`. Esta afirmación se elimina en la actualización de esta rama.

La documentación del proyecto y el código describen:
- checkout de invitado;
- validación de precios y stock en `create_order()` del servidor;
- creación del pedido y descuento de inventario dentro de la transacción;
- apertura de WhatsApp solo después de confirmar el registro;
- mensajería negociada con el comprador y no sumada al subtotal.

No hay pedidos reales en la tabla durante esta auditoría. No se creó ningún pedido como prueba. El contrato actual no demuestra una clave de idempotencia persistente ante una respuesta perdida después de que el servidor haya guardado el pedido; ese escenario necesita una solución de backend aprobada antes de asumir garantía absoluta contra duplicados.

La ruta pública `/share/{id}` se comprobó con un producto de Moda: entrega título, precio, disponibilidad e imagen Open Graph/Twitter válidos. `robots.txt` excluye `/admin` y `/admin.html`. El `sitemap.xml` actual contiene únicamente la portada; no enumera fichas compartibles de productos, por lo que la indexación orgánica individual del catálogo queda pendiente.

La extracción pública no ejecuta todos los recorridos JavaScript ni permite iniciar sesión en el panel. No se realizó automatización de navegador de pago ni se usaron credenciales.

## 6. Cambios de esta rama

- Moda queda seleccionada por defecto en la portada.
- Moda aparece primero en la navegación; las categorías de ropa/calzado (por ejemplo, zapatos de mujer) se agrupan bajo Moda y “Todo el catálogo” pasa al final.
- La portada incluye también los productos que están guardados bajo categorías específicas de calzado, sin modificar sus registros.
- La identidad, el título, las descripciones SEO y las vistas previas sociales pasan a priorizar moda, ropa y calzado de marca.
- El buscador se orienta a ropa, calzado, marcas y tallas.
- Se elimina del hero la afirmación de recogida en tienda mientras la opción esté desactivada.
- Las pruebas E2E se ajustan para comprobar la portada centrada en Moda y para seleccionar explícitamente “Todo el catálogo” en recorridos que prueban Tecnología.
- La persistencia de promociones ahora exige una fila devuelta por Supabase; una fila inexistente produce un error visible en vez de una confirmación falsa.

## 7. Condiciones antes del lanzamiento

1. Fusionar esta rama solo después de que los checks de calidad, navegador y preflight de la PR estén verdes.
2. Resolver con autorización específica la divergencia de esquema de promociones y probar la fila de Moda en Supabase.
3. Confirmar físicamente tallas, colores, condiciones, precios e inventario de los 12 artículos; migrar a variantes individuales solo después de aprobar el cambio de esquema y los datos.
4. Revisar la protección contra contraseñas filtradas en Supabase Auth.
5. Validar manualmente el acceso administrativo y revisar productos/fotos/precios en el móvil.
6. Verificar el build y el identificador de la versión exacta de Cloudflare que sirve tráfico, más smoke público después del despliegue.
7. Completar QA de checkout con entorno de prueba aislado y fixtures; nunca crear pedidos, pagos ni compras reales como prueba.

**Límite de esta auditoría:** no se desplegó, no se promovió una preview a producción, no se alteraron productos ni precios, no se ejecutaron migraciones ni escrituras en Supabase, y no se tocaron secretos, dominios o DNS.
