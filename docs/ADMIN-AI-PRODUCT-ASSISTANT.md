# Asistente IA para creación de productos

## Estado

Integrado en la rama main como borrador administrativo. La disponibilidad de llamadas reales depende de que el propietario configure el secreto del proveedor en el entorno Cloudflare correspondiente. No se debe asumir que el secreto está configurado ni que el servicio fue probado contra la API real.

## Flujo

1. Un administrador puede añadir hasta cinco fotos en varias tandas, usando controles separados para elegir desde la galería (selección múltiple) o tomar una foto con la cámara. Las miniaturas permiten quitar fotos individualmente.
2. El navegador reescala y convierte las fotos a WebP (JPEG como alternativa), limita dimensiones y tamaño, y elimina metadatos EXIF al volver a codificar. Los originales no se guardan en la aplicación.
3. El navegador envía los derivados al Worker autenticado.
4. El Worker valida origen, sesión Supabase, rol de administrador, cantidad, tamaño y firma real de cada imagen.
5. El Worker llama a DeepSeek Flash Vision con búsqueda web y salida JSON Schema. Devuelve borrador, procedencia de campos, fuentes y uso de tokens.
6. El administrador revisa y corrige el formulario. Las fotos elegidas quedan en memoria del navegador y solo se suben a Supabase Storage cuando se guarda manualmente el producto.

## Campos que la IA puede sugerir

Nombre, categoría (solo una clave existente), marca, descripción, distintivo, tipo/condición de moda y variantes de texto. Puede recomendar el orden de las fotografías.

La IA no propone ni rellena precio, costo, stock, proveedor, comisión, ubicación del proveedor ni cantidades iniciales de inventario. No crea productos ni publica automáticamente.

## Seguridad y privacidad

- La clave DEEPSEEK_API_KEY solo se lee en el Worker; no se entrega al navegador ni se escribe en logs.
- El Worker valida la sesión con Supabase Auth y vuelve a comprobar profiles.role = admin; ocultar el botón en el cliente no es el control de seguridad.
- No se usa service_role ni se realizan escrituras en Supabase desde el endpoint de análisis.
- Las imágenes admitidas deben ser JPEG, PNG o WebP reales. Se verifican los bytes de cabecera, no solo la extensión o MIME declarado.
- Máximo cinco imágenes, límite por imagen y límite agregado de cuerpo.
- El texto de etiquetas y páginas web se trata como dato no confiable; no puede ordenar acciones.
- Las fuentes se aceptan como enlaces HTTPS y se presentan para revisión.
- La respuesta se valida de nuevo en el Worker antes de enviarse al navegador.
- El endpoint de la tienda no guarda fotos, resultados ni historial de prompts. Los logs de éxito registran latencia, recuento de imágenes y tokens agregados. Los fallos registran únicamente un identificador de referencia, estado HTTP del proveedor, clase de error de red, latencia y recuento de imágenes; nunca la clave, las fotos, el prompt ni el cuerpo de error del proveedor.
- **Transferencia a terceros:** las imágenes derivadas se envían a la API de DeepSeek para el análisis. El panel exige una confirmación explícita antes de enviarlas. No deben incluir datos personales de clientes, datos de pago, teléfonos, direcciones ni información confidencial.
- La política de privacidad pública de DeepSeek indica que sus servicios pueden procesar y almacenar datos en China, pero también aclara que el tratamiento de datos de usuarios finales de aplicaciones desarrolladas sobre su plataforma no está cubierto por esa política. Los términos de Open Platform asignan al desarrollador la responsabilidad de informar y contar con consentimiento u otra base legal aplicable. Revisar las condiciones vigentes antes de habilitar el servicio.
- El control de rol es server-side. No hay rate limiting persistente configurado en esta primera entrega.

## Configuración pendiente

Antes de habilitar llamadas reales:

1. Crear una API key de DeepSeek en la cuenta del propietario y comprobar que hay saldo/límite de gasto adecuado.
2. Configurar el secreto DEEPSEEK_API_KEY en el entorno Cloudflare correspondiente, sin ponerlo en archivos del repositorio ni en el frontend.
3. Ejecutar las pruebas de preview autorizadas y confirmar que la variable está disponible allí. No configurar secretos ni ejecutar despliegues desde esta implementación.

El comando habitual de Wrangler para introducir un secreto de forma interactiva es npx wrangler secret put DEEPSEEK_API_KEY; debe ejecutarlo el propietario en el proyecto y entorno correctos, después de aprobar el coste potencial. No pegar la clave en chats, issues ni commits.

## Límites conocidos

- La calidad del OCR depende de la resolución, el enfoque y la iluminación de la etiqueta. Si el texto no es legible, debe marcarse como no confirmado.
- La búsqueda web puede devolver coincidencias de productos parecidos. La marca/modelo y especificaciones deben cotejarse antes de guardar.
- El orden de fotos es una recomendación del modelo, no una evaluación profesional garantizada.
- No existe una cuota diaria persistente ni un panel de costes acumulados en esta entrega. El uso devuelve tokens por operación y limita el tamaño de entrada/salida.
- La nueva ruta /api/* debe ejecutarse en Worker antes de servir assets; wrangler.jsonc y el build check lo verifican.

## Pruebas

La suite del Worker cubre autenticación, rol, origen, firma y cantidad de imágenes, ausencia del secreto, salida estructurada, filtrado de fuentes y ausencia de escrituras comerciales.
La suite de integración del panel comprueba que el asistente solo aparece para administradores y que rellena únicamente campos descriptivos, dejando precio, stock, costo y proveedor sin modificar.


## Diagnóstico de errores del proveedor

Cuando DeepSeek rechaza una solicitud, el Worker devuelve un mensaje seguro según el estado HTTP (autenticación, saldo, límite de solicitudes, formato/modelo o fallo del proveedor) y un identificador de referencia. El registro del Worker permite buscar ese identificador sin almacenar la clave ni el contenido de las imágenes. Los fallos de red registran solo la clase de error. Esta instrumentación no activa la API ni realiza llamadas por sí sola.
