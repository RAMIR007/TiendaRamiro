# Puesta en marcha de Supabase

Guía para dejar la tienda con autenticación real y datos compartidos. Son unos 10 minutos.
No necesitas tarjeta: el plan gratuito alcanza para esta tienda.

---

## 1. Crear el proyecto

1. Entra en <https://supabase.com> y crea una cuenta (con GitHub o correo).
2. **New project**:
   - Nombre: `tiendaramiro`
   - Contraseña de base de datos: genera una y guárdala en un lugar seguro.
   - Región: **East US (North Virginia)** — es la de menor latencia desde Cuba.
3. Espera 2–3 minutos a que termine de aprovisionar.

> El plan gratuito pausa el proyecto tras ~1 semana sin actividad. Para una tienda con
> movimiento alcanza; si se pausa, se reactiva desde el panel.

---

## 2. Crear las tablas y políticas

1. En el proyecto, abre **SQL Editor → New query**.
2. Ejecuta las migraciones, una por una y en este orden:
   - [`20261024120000_init.sql`](../supabase/migrations/20261024120000_init.sql)
   - [`20261025120000_sales.sql`](../supabase/migrations/20261025120000_sales.sql)
   - [`20261026120000_commission_amount.sql`](../supabase/migrations/20261026120000_commission_amount.sql)
   - [`20261027120000_product_media_categories.sql`](../supabase/migrations/20261027120000_product_media_categories.sql)
   - [`20261027130000_product_images_bucket.sql`](../supabase/migrations/20261027130000_product_images_bucket.sql)
   - [`20261029120000_security_hardening.sql`](../supabase/migrations/20261029120000_security_hardening.sql)
   - [`20261031120000_supplier_availability.sql`](../supabase/migrations/20261031120000_supplier_availability.sql)
3. **Solo la primera vez**, ejecuta también
   [`supabase/seed.sql`](../supabase/seed.sql) para cargar los 8 productos de demostración.
4. En **Table Editor** deberías ver, entre otras, las tablas `profiles`, `products`,
   `categories`, `product_costs`, `product_locations`, `orders`, `order_items` y `audit_logs`.
5. En **Storage → Buckets** debe aparecer `product-images`, público para lectura y con
   escrituras restringidas por RLS al rol administrador.

> **Proyecto ya configurado:** aplica cada migración que todavía no esté instalada, en el
> orden anterior. Si ya tienes catálogo, pedidos, categorías y el bucket de imágenes, ejecuta
> `20261029120000_security_hardening.sql` y `20261031120000_supplier_availability.sql`.
> La última agrega la disponibilidad con proveedor y actualiza la validación del checkout.
> No uses la `service_role` desde el navegador.

Las migraciones crean las tablas, activan RLS, definen los roles y agregan la función
`create_order()`, que valida stock y precios en el servidor y descuenta inventario
en una sola transacción. La migración de Storage configura el bucket público `product-images`;
la subida y eliminación de archivos requiere una sesión de administrador. La migración de
seguridad guarda las direcciones de proveedores en una tabla con acceso exclusivo de administrador
y requiere que los perfiles tengan un rol `staff` o `admin` aprobado para ver pedidos propios.
Migra las ubicaciones existentes antes de continuar; el SQL las copia a la nueva tabla y luego
quita esos campos de `products`, para evitar que una consulta pública los exponga.
La migración de disponibilidad añade `products.supplier_available`: si está activa, el producto
se puede pedir sin stock local y el servidor no descuenta inventario; si está desactivada, stock
cero significa agotado. Las funciones de creación de pedidos (incluida la versión antigua de cuatro
argumentos) conservan la atribución de referidos.

> **Si ya habías ejecutado una versión anterior del SQL**, vuelve a ejecutar la migración
> completa. Es idempotente: recrea funciones y políticas y actualiza el rol por defecto a
> `pending`. **No vuelve a insertar productos**: los datos de demo están separados en
> `seed.sql` precisamente para que un producto borrado no reaparezca.

---

## 3. Crear el usuario administrador

1. Ve a **Authentication → Users → Add user → Create new user**.
2. Correo: el que uses para administrar (ej. `ramiro@tudominio.com`).
3. Contraseña: una fuerte. Deja activado **Auto Confirm User**.
4. Copia el correo y ejecuta en el SQL Editor, cambiando el correo. El `insert … on
   conflict` funciona aunque el perfil no se haya creado automáticamente:

```sql
insert into public.profiles (id, name, role)
select id, split_part(email, '@', 1), 'admin'
from auth.users
where email = 'ramiro@tudominio.com'
on conflict (id) do update set role = 'admin';
```

5. Verifica en **Table Editor → profiles** que tu fila tenga `role = admin`.

Este procedimiento es solo para crear el **primer administrador** (arranque inicial).
Después de que la Edge Function `admin-users` esté desplegada, no tendrás que volver
a Authentication ni a Table Editor para gestionar el personal: desde el panel de TiendaRamiro,
pestaña **Usuarios**, podrás crear vendedores (`staff`) y administradores, y consultar
las cuentas existentes.

> Toda cuenta nueva creada por el mecanismo público nace como **`pending`**. La función
> administrativa crea y confirma la identidad mediante Supabase Auth y asigna el rol desde
> el servidor, después de verificar que quien hace la petición sea administrador.

### Cerrar el registro público

**Authentication → Providers → Email**: desactiva **Allow new users to sign up**.
Así nadie puede crearse una cuenta desde la API pública; los usuarios se crean solo
desde el panel de Supabase.

#### ¿Qué hace exactamente ese interruptor?

- Controla el endpoint público `POST /auth/v1/signup`. La `anon key` viaja en el
  navegador, así que sin este paso cualquier persona podría crear cuentas en tu proyecto.
- **No** afecta a los usuarios que creas desde **Authentication → Users** (esos usan la
  API de administración).
- **No** afecta al login de cuentas que ya existen, ni a la recuperación de contraseña.
- En este esquema, una cuenta creada por la puerta pública quedaría en `pending` y no
  podría leer pedidos, pero igual conviene cerrarlo para no acumular cuentas basura.

---

## 4. Obtener las claves

**Project Settings → API**:

| Dato | Dónde está | ¿Es secreto? |
| --- | --- | --- |
| `Project URL` | arriba, `https://xxxx.supabase.co` | No |
| `anon public` | en API Keys | **No** (está pensada para el navegador) |
| `service_role` | en API Keys (oculta) | **SÍ — nunca va al frontend** |

Pásame **solo** la URL y la clave `anon`, junto con el correo del administrador.
No me envíes la contraseña de la base ni la `service_role`.

---

## 5. Cómo queda la integración

Esta versión ya está migrada. Los archivos que intervienen son:

| Archivo | Función |
| --- | --- |
| `public/js/supabase-config.js` | URL del proyecto y clave `publishable` |
| `public/js/supabase.js` | Cliente de Auth y REST (sin SDK) |
| `public/js/admin.js` | Login con Supabase Auth, perfiles/roles, CRUD y pedidos |\n| `public/js/admin-users.js` | Interfaz para listar y crear usuarios desde el panel |\n| `supabase/functions/admin-users/index.ts` | API protegida para listar cuentas y crear usuarios/roles |
| `public/js/cart.js` | Checkout con la RPC `create_order()` |
| `public/js/store.js` | Catálogo y categorías desde Supabase con caché local del catálogo |
| `supabase/migrations/` | Tablas, RLS, trigger de perfiles, `create_order()`, categorías y Storage |

Las imágenes locales se reducen y convierten en el navegador (WebP, con JPEG como alternativa),
se guardan en `product-images` y el catálogo conserva sus URL públicas. El límite por imagen es
8 MB después de la conversión. Las categorías creadas en el panel quedan en `public.categories`
y aparecen en el catálogo en los demás dispositivos.

La gestión de usuarios (crear empleados, cambiar roles) se hace desde **Authentication → Users**
y **Table Editor → profiles**. El panel solo permite cambiar la propia contraseña; así la
`service_role` nunca toca el navegador.

---

## 6. Notas de seguridad

- La clave `publishable` es pública. Lo que protege los datos son las **políticas RLS**, no
  esconder la clave.
- `service_role` salta RLS: solo puede vivir en una Edge Function o en tu máquina.
- RLS ya limita: el público solo ve productos activos, no puede leer pedidos ajenos,
  no puede escribir precios y solo crea pedidos mediante `create_order()`.
- Los pedidos anónimos pueden ser spam. Si aparece, se agrega Cloudflare Turnstile o
  un límite por IP en una Edge Function.
- Guarda la contraseña de la base en un gestor de contraseñas. No se usa en el frontend.

---

## 7. Si algo falla

| Síntoma | Causa probable |
| --- | --- |
| `relation "public.products" does not exist` | El SQL no se ejecutó completo |
| Login responde `Invalid login credentials` | Usuario mal creado o contraseña incorrecta |
| El panel carga pero no ve pedidos | Falta la política RLS o el perfil no tiene rol |
| `new row violates row-level security policy` | El usuario no es `admin` en `profiles` |
| Error `permission denied for function create_order` | Falta el `grant execute` (lo incluye el script) |
