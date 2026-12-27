# RamiroX Market — Moda, ropa y calzado de marca

Tienda web centrada en **moda, ropa, calzado, zapatillas y accesorios**, con tecnología y hogar como categorías secundarias. Usa frontend estático (HTML, CSS y JavaScript) servido mediante **Cloudflare Worker + Static Assets**. El Worker gestiona rutas de API protegidas; las pruebas y la validación de despliegue se ejecutan con Node.js. Está adaptada al flujo de venta cubano: el cliente consulta el catálogo, elige artículos y confirma su pedido por WhatsApp.

---

## 1. Empezar

Abrir `public/index.html` directamente en el navegador, o servirlo en la LAN para probar desde el móvil:

```bash
npm run serve
```

La consola muestra la URL local y las URLs de red (`http://192.168.x.x:8080/`).
Abre la URL de LAN desde el teléfono conectado al mismo Wi-Fi.

**Panel de administración:** `public/admin.html`

El acceso usa **Supabase Auth** con correo y contraseña. Las cuentas se crean en
Supabase → **Authentication → Users** (sin invitación por correo: se crean con contraseña
temporal creada por el administrador y nacen `pending` hasta que se les asigna rol).
**No se usa SMTP para recuperar contraseñas:** si un empleado se la olvida, el administrador
restablece desde Supabase (ver [`docs/PASSWORD-RESET.md`](docs/PASSWORD-RESET.md)). Cada
usuario puede cambiar su propia contraseña desde el panel (**Mi cuenta**) estando logueado.
La puesta en marcha está en [`docs/SUPABASE-SETUP.md`](docs/SUPABASE-SETUP.md).

---

## 2. Configurar la tienda (un solo archivo)

Todo lo específico del cliente vive en **`public/js/config.js`**:

| Opción | Qué hace |
| --- | --- |
| `whatsappPhone` | Número que recibe los pedidos. Formato internacional sin `+`. Cuba: `5358382989`. |
| `brand.name` | Nombre de la tienda (encabezado y pie). La marca actual es **RamiroX Market**. |
| `brand.tagline` | Eslogan bajo el nombre. |
| `brand.studio` / `brand.studioWhatsApp` | Crédito y enlace del desarrollador en el pie. |
| `currency` / `locale` | Moneda y formato de números/fechas. |
| `categories` | Categorías iniciales de respaldo. Las categorías reales se administran en el panel y se comparten por Supabase. |
| `checkout.minNameLength` / `minAddressLength` | Validación mínima de nombre y dirección de entrega. |
| `checkout.minPhoneDigits` / `maxPhoneDigits` | Validación del teléfono (obligatorio; confirman los pedidos por llamada). |

Cambiar el número de WhatsApp **no requiere tocar ningún otro archivo**. Después de editar,
recarga con `Ctrl+F5` (o borra la caché) para ver los cambios.

La conexión a Supabase vive en **`public/js/supabase-config.js`** (URL del proyecto y clave
`publishable`). Esa clave es pública por diseño: la seguridad la dan las políticas RLS.

---

## 3. Cómo se cierra un pedido (Vale de pedido)

1. El cliente abre el catálogo, filtra y añade productos (el carrito se guarda en su navegador).
2. Al abrir el carrito llena el **Vale de pedido**: nombre completo, **teléfono (obligatorio)**,
   método de entrega (mensajería a domicilio; la recogida solo aparece si el administrador la habilita), dirección
   (solo si es domicilio), código de vendedor si lo tiene y una nota opcional.
3. Pulsa **Completar Pedido en WhatsApp**:
   - el servidor valida precio, stock, teléfono y dirección con `create_order()`,
   - se guarda el pedido en Supabase, se descuenta el inventario y se registra el vendedor
     responsable y sus comisiones en una transacción,
   - solo después de confirmar el registro se abre WhatsApp con el **vale ya redactado** (Nº de pedido tipo `TR-AAMMDD-NNN`, productos, subtotal confirmado por el servidor, teléfono, entrega y vendedor; la mensajería queda pendiente de acuerdo y no se suma al subtotal).
4. La tienda llama al teléfono del cliente para confirmar disponibilidad y entrega, acuerda
   directamente con él el coste de mensajería cuando corresponda (no se calcula automáticamente),
   envía el mensajero (o prepara la recogida) y cobra **en efectivo al recibir la mercancía**.

> **Sin conexión:** si el pedido no se puede guardar, no se abre WhatsApp ni se vacía el carrito.
> El cliente conserva los productos y puede reintentar cuando se restablezca la conexión; no se
> considera realizado ningún pedido. La recogida solo debe anunciarse cuando esté habilitada en
> la configuración de la tienda. Actualiza los pedidos confirmados desde **Pedidos** (pendiente → contactado → entregado).

### Precios con proveedores y comisiones

Los **administradores** gestionan los números de negocio de cada producto desde el panel:

| Campo | Para qué sirve |
| --- | --- |
| **Costo del proveedor** | Lo que pagas al proveedor local por unidad. Se guarda en `product_costs` (oculto para el público y para vendedores). |
| **Precio de venta** | Lo que ve el cliente y paga en efectivo. |
| **Comisión del vendedor (%)** | Porcentaje del precio de venta que gana quien vende (rondas entre 0 y 100%). |
| **Proveedor** | Nombre del proveedor local; alimenta un autocompletado en el formulario. |

El formulario muestra en vivo el **margen** (precio − costo) y la **comisión en $**.
En cada pedido se **congelan** costo, comisión, proveedor y precio por línea, para que
cambios posteriores no alteren ventas ya registradas.

### Vendedores y referidos

Todo usuario del panel (`admin` o `staff`) recibe automáticamente un **código de referido**
único (p. ej. `a1b2c3d4e5f6`) al crearse su perfil. Desde **Mi cuenta** copia su enlace
personal `${origin}/?ref=CODIGO` y su **comisión acumulada** de las ventas que le atribuyó
el sistema.

Cuando un cliente entra con ese enlace (o escribe el código a mano en el vale), el pedido
queda asociado a ese vendedor: la comisión de cada línea se calcula al precio de venta
vigente y se suma a su liquidación. **Admin y vendedores comparten el mismo sistema de
referidos**: un administrador que vende también gana comisión.

### Contraseñas y creación de usuarios (sin SMTP)

- **Crear cuenta:** Supabase → Authentication → Users → *Add user* con contraseña temporal
  (Auto Confirm). El perfil nace en `pending` con su código de referido; se le asigna rol
  `admin` o `staff` con SQL (ver "Crear un usuario" más abajo).
- **Restablecer contraseña de un empleado:** el administrador lo hace desde Supabase
  (Authentication → Users → … → *Send password recovery*, o actualizándola a mano), o el
  propio usuario la cambia desde **Mi cuenta** si aún tiene sesión.
- **No hay correos automáticos** para no depender de servicios de SMTP limitados desde Cuba.

---

## 4. Datos y copias de seguridad

El catálogo, los pedidos, los perfiles y la auditoría viven en **Supabase** (Postgres).
En el navegador solo quedan dos claves de caché:

| Clave | Contenido |
| --- | --- |
| `rx_store_products` | Última copia del catálogo (para pintar sin esperar a la red) |
| `rx_store_cart` | Carrito del visitante |
| `rx_sb_session` | Sesión del panel en `sessionStorage` (se borra al cerrar la pestaña) |

**Backup:** panel → *Exportar JSON* (catálogo) y *Pedidos → Exportar pedidos*.
**Restaurar:** panel → *Importar JSON* (agrega los productos del archivo al catálogo actual).

Para un respaldo completo de la base (incluidos pedidos y auditoría) usa el panel de Supabase
o `pg_dump` con la cadena de conexión del proyecto.

---

## 5. Límites de esta versión (importante)

- **Depende de Supabase.** El catálogo se cachea, pero el panel, el checkout y la sincronización
  necesitan conexión. Si el proyecto está pausado (plan gratuito inactivo ~1 semana), hay que
  reactivarlo desde el panel de Supabase.
- **Las cuentas se gestionan en Supabase.** Crear empleados, cambiar roles o recuperar contraseñas
  se hace en **Authentication → Users**; el panel solo permite cambiar la propia contraseña.
- **No hay pagos, envíos ni facturación.** El cierre es por WhatsApp.
- **Descripción de productos:** el panel admite hasta **3.000 caracteres** al crear o editar
  un producto (cinco veces el límite anterior).
- **Productos con proveedor y stock flexible:** el stock queda opcional en el formulario para
  productos gestionados directamente por proveedores. La casilla **Disponible con proveedor**
  aparece en todos los productos: al marcarla fija el stock local en cero, muestra el estado
  al cliente y permite hacer pedidos sin descontar inventario local; al desmarcarla, un producto
  con stock cero queda agotado. Los productos con stock positivo siguen usando el control normal.
  También se admite ciudad/municipio y dirección del proveedor si el catálogo necesita ese dato
  extra. La ubicación se guarda en `product_locations`, protegida por RLS para que solo
  administradores la consulten o modifiquen.
- **Subida local de imágenes:** el administrador puede elegir varias fotos desde móvil o portátil;
  se reducen y convierten a WebP/JPEG en el navegador y se guardan en el bucket `product-images`
  de Supabase Storage. Límite: 8 MB por imagen convertida.
- **Categorías dinámicas y compartidas:** una categoría creada desde el formulario se guarda en
  `public.categories` y aparece en la tienda de todos los dispositivos, sin editar `config.js`.
- **Comisiones enlazadas:** el porcentaje y la comisión fija se recalculan en vivo para que el
  administrador no tenga que duplicar reglas manualmente.
- **El stock puede desincronizarse** si se vende por otro canal; ajústalo desde el panel.
- **Las imágenes de demo son locales** (`public/img/`, WebP de 800/400 px). Reemplázalas por
  fotos reales del negocio cuando las tengas.

### Roles y permisos

| Acción | `admin` | `staff` |
| --- | :---: | :---: |
| Ver catálogo y pedidos | ✅ | Solo los suyos (con enlace de referido) |
| Editar producto (precio, stock, nombre, fotos) | ✅ | ✅ |
| Ver costo / comisión / proveedor | ✅ | ❌ |
| Crear producto | ✅ | ❌ |
| Eliminar producto | ✅ | ❌ |
| Importar catálogo JSON | ✅ | ❌ |
| Exportar catálogo y pedidos | ✅ | ✅ |
| Cambiar estado de un pedido | ✅ | ❌ |
| Eliminar un pedido | ✅ | ❌ |
| Ver auditoría | ✅ | ✅ |
| Vaciar auditoría | ✅ | ❌ |
| Ver productos inactivos | ✅ | ❌ |
| Cambiar su propia contraseña | ✅ | ✅ |
| Crear usuarios / asignar roles | Supabase | ❌ |

`admin` y `staff` **no** se diferencian solo por los usuarios: el staff puede vender y ajustar
stock, pero no puede crear/borrar productos, gestionar pedidos ni vaciar la auditoría. La
creación de usuarios no está en el panel para ninguno de los dos: se gestiona en Supabase. El checkout de clientes funciona como invitado; el acceso Google y la vinculación de pedidos de clientes no forman parte de esta entrega.

> RLS es seguridad **por fila**, no por columna: `staff` puede editar toda la ficha del producto.
> Si quieres limitarlo a precio y stock, se hace con un RPC o con permisos por columna.

La migración `20261029120000_security_hardening.sql` corrige el acceso a pedidos de cuentas
pendientes, restringe la escritura de auditoría a personal aprobado y mueve las ubicaciones de
proveedores fuera del catálogo público. La migración `20261031120000_supplier_availability.sql`
añade la disponibilidad con proveedor y actualiza la validación del pedido en el servidor.

**Estado del proyecto activo (verificado en lectura el 2026-12-07):** ambas migraciones y las
versiones posteriores figuran aplicadas en el historial remoto. No vuelvas a ejecutarlas en
este proyecto. Para una instalación nueva, aplica las migraciones versionadas en orden y
verifica el estado antes de habilitar el catálogo.

#### Crear un usuario

1. **Authentication → Users → Add user → Create new user**.
2. Correo, contraseña y **Auto Confirm User**.
3. Asignar el rol en `profiles` (SQL Editor o Table Editor):

```sql
insert into public.profiles (id, name, role)
select id, split_part(email, '@', 1), 'staff'
from auth.users
where email = 'empleado@tudominio.com'
on conflict (id) do update set role = 'staff';
```

4. El empleado entra en `/admin` con ese correo. Los cambios de rol se aplican al recargar o
   volver a iniciar sesión.

---

## 6. Recomendaciones para Cuba

- **Número:** configura `whatsappPhone` con `53` + número, sin `+`, espacios ni guiones.
  Verifica que la cuenta sea WhatsApp Business y que pueda recibir mensajes de números nuevos.
- **Prueba el enlace en el móvil**, no solo en la computadora: abre la tienda desde Chrome,
  desde el navegador interno de Instagram/Facebook y desde el de WhatsApp. El código usa un
  enlace real (`<a>`) en lugar de `window.open` justamente para esos navegadores.
- **Datos móviles:** las imágenes son WebP locales de 800 y 400 px, con `srcset` y
  `loading="lazy"`. El teléfono descarga la versión de 400 px en las tarjetas y la de 800 px
  solo al abrir el detalle.
- **Compartir el catálogo:** publica el sitio (Netlify, GitHub Pages, hosting estático) y comparte
  el enlace o un QR por WhatsApp/Telegram. El pedido siempre llega al chat del negocio.
- **Backup semanal:** exporta el catálogo y los pedidos a un archivo y guárdalo fuera del teléfono.

---

## 7. Despliegue

La interfaz se entrega como assets estáticos, pero la aplicación se ejecuta como **Cloudflare Worker con Static Assets** y rutas API. `npm run build` valida la configuración y los assets; no compila el frontend. Los archivos públicos viven en **`public/`**; `worker/` contiene la lógica del Worker y `tests/`, `scripts/`, `docs/` y `package.json` son tooling/documentación y no se publican como assets.

1. `public/` contiene `index.html`, `admin.html`, `css/`, `js/`, `_headers`, `robots.txt` y `sitemap.xml`.
2. `wrangler.jsonc` declara `assets.directory: "./public"`.
3. `public/admin.html` incluye `noindex, nofollow`; `robots.txt` y `_headers` lo refuerzan.
4. Recomendado: HTTPS. Es obligatorio para que el navegador envíe las peticiones a Supabase sin
   advertencias de contenido mixto.
5. Si actualizas `public/js/config.js`, fuerza recarga en los dispositivos que ya visitaron la tienda.

### Cloudflare Workers (producción actual)

El sitio se despliega como **Worker con static assets**, no como Pages.

| Ajuste | Valor |
| --- | --- |
| Worker name | `tiendaramiro` |
| Build command | `npm run build` (opcional, solo valida que existan los archivos) |
| Deploy command | `npx wrangler deploy` |
| Assets directory | `public` (lo define `wrangler.jsonc`) |
| Production branch | `main` |

Con el repo conectado, cada `git push` a `main` dispara el build y el deploy.

### SEO y visibilidad

- La tienda publica título, descripción, URL canónica, vistas previas Open Graph/Twitter y datos
  estructurados `OnlineStore`; `robots.txt` enlaza el sitemap público en `public/sitemap.xml`.
- Tras publicar en un dominio definitivo, actualiza la URL en `public/index.html`, `public/robots.txt`
  y `public/sitemap.xml`, y registra ese dominio en Google Search Console y Bing Webmaster Tools.
- El catálogo se carga desde Supabase con JavaScript y actualmente tiene una sola URL pública.
  Los datos estructurados no sustituyen páginas indexables por producto; si el SEO de cada artículo
  es prioritario, conviene crear páginas estáticas por producto o prerenderizar el catálogo en el build.
- Escribe nombres y descripciones originales y útiles, añade fotos propias con texto alternativo y
  mantén el stock y precios actualizados. No añadas listas de palabras clave repetidas.

**Por qué falló el build anterior:** sin `wrangler.jsonc`, Wrangler tomaba la raíz del repo
(`assets.directory: "."`), leía 3.611 archivos e intentaba subir
`node_modules/workerd/bin/workerd` (134 MiB), por encima del límite de 25 MiB por archivo.
Ahora el deploy solo mira `public/`, así que `node_modules`, tests y documentación quedan fuera.

Nota: Cloudflare ejecuta `bun install` porque hay `package.json`; instala `jsdom` (devDependency)
en el entorno de build, pero **no se publica** porque está fuera de `public/`.

Archivos incluidos para producción:

- `public/_headers`: cabeceras de seguridad y `noindex` para el panel.
- `public/robots.txt`: bloquea `/admin.html` en buscadores.

Si en el dashboard aparece un campo de *output directory*, ponlo en `public` (o déjalo vacío:
manda `wrangler.jsonc`).

### Proteger el panel

El panel ya no guarda credenciales en el código: el login lo valida **Supabase Auth** y las
políticas RLS limitan qué puede leer y escribir cada rol. Aun así, conviene:

1. **Cloudflare Access** (Zero Trust): política sobre `/admin` y `/admin.html` para que solo pase
   el correo del dueño. El plan gratuito cubre hasta 50 usuarios. Es una capa extra, no un
   sustituto del login. Guía: [`docs/CLOUDFLARE-ACCESS.md`](docs/CLOUDFLARE-ACCESS.md).
2. **Registro público cerrado** en Supabase (Authentication → Providers → Email). Ya está
   documentado en la guía.
3. **Cerrar sesión** en equipos compartidos: la sesión vive en `sessionStorage` y se borra al
   cerrar la pestaña.

### Supabase

El proyecto ya está integrado. El análisis de rendimiento y límites está en
[`docs/SUPABASE.md`](docs/SUPABASE.md); la puesta en marcha y el esquema, en
[`docs/SUPABASE-SETUP.md`](docs/SUPABASE-SETUP.md). Para instalaciones existentes, aplica
[`20261027120000_product_media_categories.sql`](supabase/migrations/20261027120000_product_media_categories.sql)
y luego [`20261027130000_product_images_bucket.sql`](supabase/migrations/20261027130000_product_images_bucket.sql),
tras las migraciones anteriores; la última crea el bucket de imágenes y agrega sus políticas
si no existen.

Opciones gratuitas de hosting: Cloudflare Workers, Netlify, GitHub Pages.

---

## 8. Pruebas

```bash
npm install        # solo para desarrollo (jsdom)
npm test           # utilidades + integración
```

- `tests/utils.test.js`: escape de HTML, dinero en centavos, almacenamiento tolerante a fallos,
  normalización de productos y caché del catálogo.
- `tests/integration.test.js`: carga `public/index.html`, `public/admin.html` y
  `public/reset-password.html` en jsdom con un **Supabase simulado** (fetch interceptado).
  Cubre catálogo, stock, checkout RPC con vale (teléfono, entrega y vendedor), XSS, login,
  usuario pendiente, roles, CRUD con costos y comisiones, pedidos, auditoría y cambio de contraseña.

Estado actual: **18 + 27 comprobaciones en verde**.

---

## 9. Estructura

```
public/index.html         Tienda (archivo publicable)
public/admin.html         Panel de administración (archivo publicable)
public/reset-password.html  Restablecer contraseña desde el correo
public/css/store.css      Estilos de la tienda (tokens y componentes compartidos)
public/css/admin.css      Estilos del panel y del login
public/img/               Imágenes WebP locales (800 y 400 px)
public/js/config.js       Configuración del cliente (editar solo esto)
public/js/supabase-config.js  URL y clave publishable de Supabase
public/js/supabase.js     Cliente Auth + REST y acceso a datos
public/js/utils.js        Escape HTML, storage seguro, dinero, foco, toasts
public/js/data.js         Normalización de productos y caché del catálogo
public/js/cart.js         Carrito, stock, checkout y WhatsApp
public/js/store.js        Catálogo, filtros, búsqueda y modal
public/js/admin.js        Login, roles, CRUD de catálogo, pedidos y auditoría
public/js/reset-password.js  Formulario de nueva contraseña
public/_headers           Cabeceras de Cloudflare (incluye caché de /img)
public/robots.txt         Bloqueo de /admin en buscadores
wrangler.jsonc            Configuración del Worker (assets: ./public)
scripts/serve.js          Servidor estático para probar en la LAN
scripts/build.js          Verificación previa al deploy
supabase/migrations/      Esquema SQL, RLS y función create_order()
supabase/seed.sql         Productos de demostración (solo base nueva)
tests/                    Pruebas con Node + jsdom
docs/SUPABASE.md          Análisis de la migración a Supabase
docs/SUPABASE-SETUP.md    Guía de puesta en marcha
docs/PASSWORD-RESET.md    Configurar recuperación de contraseña
docs/SMTP.md              Configurar SMTP (Gmail, SMTP2GO, Brevo)
docs/CLOUDFLARE-ACCESS.md Proteger /admin con Cloudflare Access
```

---

## 10. Próximos pasos sugeridos

1. **Cloudflare Access** sobre `/admin` (ver [`docs/CLOUDFLARE-ACCESS.md`](docs/CLOUDFLARE-ACCESS.md)).
2. **Reemplazar las fotos de demo** por fotos reales del negocio en `public/img/products/`.
3. **Mensajería negociada directamente con el comprador**; no se calcula ni se estima automáticamente y queda fuera del subtotal de productos.
4. **Filtros y paginación** de pedidos por fecha/estado (hoy se listan los últimos 100).
5. **Protección anti-spam** en `create_order()`: Cloudflare Turnstile o límite por IP.
6. **WhatsApp Cloud API** en una Edge Function para enviar la confirmación automática.
7. **Tests E2E** con Playwright sobre el navegador real (jsdom no valida layout ni CSS).

---

## 11. Cambios de esta revisión

- **Vale de pedido:** el checkout captura teléfono obligatorio, método de entrega
  (domicilio/recogida), dirección, código de vendedor y pago en efectivo al recibir.
  El WhatsApp incluye el Nº de vale (`TR-AAMMDD-NNN`); `create_order()` exige teléfono.
- **Negocio:** costos de proveedor, precio de venta y comisión del vendedor configurable
  como **% del precio o $ fijo por unidad**, con vista previa de margen en el panel y
  comisiones congeladas por línea en cada pedido.
- **Referidos:** todo usuario del panel tiene código y enlace `?ref=` propio; el vale
  atribuye la venta y "Mi cuenta" muestra la comisión acumulada.
- **Reportes (admin):** pestaña 📊 con KPIs (facturación, pedidos, artículos, comisiones,
  ticket promedio), gráfico de ventas por día, ranking por vendedor y productos más vendidos,
  filtrable a 7/30 días o todo el historial.
- **Compartir producto:** botón de WhatsApp en cada tarjeta y en el modal para mandarle
  el producto (nombre, precio y enlace) directamente a un cliente.
- **Imagen comercial:** marca y textos reales (RamiroX Market), hero orientado al cliente
  (entrega por mensajero, pago en efectivo).
- **Sin SMTP:** se retiró la recuperación de contraseña por correo del login; los
  restablecimientos se hacen desde Supabase o desde "Mi cuenta".
- **Backend:** migración a Supabase. Catálogo, pedidos, perfiles y auditoría en Postgres con RLS.
  `create_order()` valida precio/stock y descuenta inventario en una transacción.
- **Autenticación:** Supabase Auth con correo y contraseña. Se eliminaron los usuarios locales,
  los hashes SHA-256, `sessionStorage` casero y las credenciales demo del código.
- **Roles:** `admin`/`staff` desde la tabla `profiles`; las cuentas nuevas nacen `pending` y no
  ven nada hasta que un administrador las aprueba. RLS aplica los permisos en el servidor.
- **Pedidos:** visibles desde cualquier dispositivo, con estado (pendiente/contactado/entregado/
  cancelado), exportación y eliminación.
- **Seguridad:** todo el HTML dinámico se escapa, sin `onclick` inline, URLs de imagen validadas
  y `JSON.parse` protegido. La clave `publishable` es pública; la `service_role` no se usa.
- **Carrito:** valida stock real, no permite superarlo, revalida al cerrar el pedido y contempla
  el envío por WhatsApp si no hay conexión.
- **Dinero:** cálculo en centavos enteros y formato con `Intl`.
- **Accesibilidad:** catálogo navegable por teclado, diálogos con foco atrapado, `aria-live`,
  contraste AA y `prefers-reduced-motion`.
- **Rendimiento/SEO:** caché del catálogo, `srcset`, favicon, Open Graph, `noscript`.
- **Mantenimiento:** configuración centralizada, pruebas automatizadas, guía de Supabase y README.


---

## 12. Administración móvil y asistente IA de productos

El panel de administración incorpora un flujo de asistencia para preparar borradores de productos desde fotografías:

1. El administrador selecciona hasta **cinco fotos** desde la cámara o la galería del móvil.
2. El navegador reescala y convierte las imágenes a **WebP** (JPEG como alternativa), limita tamaño/dimensiones y elimina metadatos EXIF al recodificarlas.
3. El Worker valida el origen, la sesión Supabase, el rol `admin`, el formato real de imagen y los límites de carga.
4. DeepSeek Flash Vision puede analizar las fotos y consultar fuentes web para proponer un borrador estructurado.
5. El administrador revisa y corrige los datos antes de guardar. Las fotos seleccionadas solo se suben a Supabase Storage al guardar manualmente el producto.

La IA puede sugerir nombre, categoría existente, marca, descripción, distintivo, tipo/condición de moda y texto de variantes. También puede recomendar el orden de las fotografías.

**La IA nunca debe decidir ni modificar precio, costo, stock, proveedor, comisión, ubicación o cantidades de inventario.** No crea productos ni publica automáticamente. La búsqueda web sirve para contrastar información; las imágenes de terceros no se copian al catálogo.

### Estado de activación y coste

- El código del asistente está integrado en `main` (PR #26). La disponibilidad efectiva del endpoint en producción debe comprobarse por separado; no se probó aquí la llamada IA ni se consumió API.
- El endpoint responde con servicio no disponible mientras no exista el secreto backend `DEEPSEEK_API_KEY`.
- Antes de enviar fotos, el panel exige confirmar que las imágenes optimizadas se transmiten a DeepSeek. No deben incluir datos personales de clientes ni información confidencial. La política de privacidad de DeepSeek indica almacenamiento/procesamiento en China para sus servicios y excluye de su alcance el tratamiento de usuarios finales de aplicaciones API; sus términos de Open Platform responsabilizan al desarrollador de informar y obtener consentimiento o base legal. Consulta la [política de privacidad](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html) y los [términos de Open Platform](https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html) antes de activar el servicio.
- La clave solo puede configurarse como secreto del Worker; nunca en JavaScript público, archivos del repositorio, issues o chats.
- **La clave no está configurada y no se ha realizado ninguna llamada pagada a DeepSeek** durante esta implementación.
- Configurar la clave requiere una decisión separada del propietario sobre saldo y límite de gasto. No forma parte del merge de código.
- Esta primera entrega no incluye cuota diaria persistente ni rate limiting persistente. El administrador debe revisar fuentes y campos inciertos.

Documentación técnica: [`docs/ADMIN-AI-PRODUCT-ASSISTANT.md`](docs/ADMIN-AI-PRODUCT-ASSISTANT.md).

---

## 13. Moda e inventario por variantes

La sección de Moda contempla ropa, calzado y accesorios, con marca, condición del artículo, tallas/colores y disponibilidad por variante cuando corresponde. La condición física (`Nuevo con etiquetas`, `Nuevo`, `Como nuevo`) no equivale al stock.

**Estado verificado el 2026-12-07:** la migración `supabase/migrations/20261206130000_fashion_inventory_lifecycle.sql` figura aplicada en el historial remoto y las tablas/columnas requeridas existen en el proyecto activo. Esta auditoría fue de solo lectura: no ejecutó migraciones ni modificó datos. El catálogo activo todavía no contiene productos de moda ni variantes disponibles; la sección está preparada técnicamente, pero falta cargar productos reales de esa categoría.

---

## 14. Verificación y proceso de integración

- Cada cambio se desarrolla en una rama y se revisa contra el SHA actual de `main`.
- La integración requiere pruebas y build satisfactorios sobre el commit exacto, revisión de seguridad y comprobación de Preview de Cloudflare cuando hay archivos desplegables.
- El merge a `main` puede activar automáticamente un build/despliegue de producción en Cloudflare. Por eso, cada merge exige aprobación de lanzamiento para el SHA exacto y verificación posterior del build y la versión de producción.
- Una Preview correcta no demuestra que producción esté actualizada. Tampoco un build exitoso demuestra por sí solo que la versión esté sirviendo tráfico.
- No se ejecutan migraciones ni se modifican datos comerciales reales como parte de las pruebas.
