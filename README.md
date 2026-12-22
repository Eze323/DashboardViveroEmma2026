# Vivero Emma

Panel de gestión para Vivero Emma, construido con Nuxt 4 y Nuxt UI 4.

## Desarrollo

Instala las dependencias y ejecuta el servidor local:

```bash
pnpm install
pnpm dev
```

Abre `http://localhost:3000`.

## Secciones del panel

- Resumen de ventas e inventario
- Ventas, productos, clientes, compras, proveedores y precios por maceta
- Facturas/tickets internos, ubicaciones y zonas
- Categorías, vendedores, premios y embalaje
- Usuarios, accesos y configuración

El panel requiere iniciar sesión con el correo y la contraseña de una cuenta existente en `users` con rol `admin`, `encargado` o `vendedor`. La contraseña debe estar guardada como hash bcrypt (compatible con los formatos `$2a$`, `$2b$` y `$2y$`); el panel nunca almacena ni devuelve la contraseña. Los roles se comprueban en el servidor tanto al iniciar sesión como en cada API protegida. Configura `JWT_SECRET` con una clave aleatoria de al menos 32 caracteres para firmar sesiones. La sesión dura 8 horas y se conserva en una cookie firmada con `HttpOnly`, `SameSite=Lax`, `Path=/` y `Secure` en producción. El servidor vuelve a consultar el usuario y su rol vigente al validar cada sesión.

La gestión de usuarios (incluidos cambios de rol y contraseña) y las operaciones administrativas sobre productos requieren rol `admin`. El resumen consolidado del dashboard también está restringido a `admin`; `encargado` y `vendedor` acceden a las demás rutas protegidas permitidas por el panel. Las acciones críticas registran quién actuó, la entidad, sus estados anterior/nuevo, la IP de la petición y la fecha en `audit_logs`.

En las ventas nuevas, el vendedor se establece en el servidor con el nombre de la cuenta autenticada. Se puede añadir un cliente desde el formulario de venta; el servidor busca primero un cliente activo con el mismo nombre y solo crea uno si no existe, todo dentro de la transacción de la venta.

El login permite hasta 5 intentos fallidos por correo durante 15 minutos; al alcanzar el límite bloquea nuevos intentos durante 15 minutos. Este control usa PostgreSQL y requiere aplicar `server/migrations/0002_auth_login_limits.sql` antes de desplegar la actualización.

El backend usa Drizzle ORM con PostgreSQL y la conexión `DATABASE_URL` (o `DIRECT_URL`). Las consultas de gestión se paginan en el servidor (20 registros por página, máximo 100) y permiten buscar y filtrar archivados. Productos, clientes, proveedores, usuarios, ubicaciones, zonas y listas de precios se archivan/restauran en lugar de borrarse físicamente; las ventas se cancelan y sus líneas anteriores se conservan al editar. Las compras y ventas actualizan el inventario dentro de transacciones, y las plantas pueden tener un precio por tamaño de maceta con stock compartido. Los productos nuevos reciben un SKU persistente automático. Los tickets PDF son comprobantes internos no fiscales, preparados para compartir desde dispositivos compatibles. Las secciones sin una tabla correspondiente todavía muestran datos de demostración.

La consulta de categorías usa caché de Nitro con revalidación en segundo plano y una vigencia máxima de cinco minutos; crear, editar, archivar o restaurar productos invalida ese agregado. El panel muestra esqueletos durante la carga y notificaciones para errores y acciones, permite cambiar optimistamente la visibilidad de productos y exportar el inventario o historial activo a CSV. La sección de productos también genera una lista de precios PDF; ventas y facturas conservan la descarga/compartición de comprobantes PDF.

Las migraciones aditivas de `server/migrations/0001_business_archive.sql` a `server/migrations/0008_resilient_cash_operations.sql` deben ejecutarse en orden antes de habilitar las funciones correspondientes. La migration 0005 crea las categorías relacionales y el historial de movimientos de inventario; la 0006 prepara los comprobantes electrónicos; la 0008 agrega idempotencia de ventas, medios de pago y estados/detalles fiscales. Estas migraciones no eliminan tablas, columnas ni registros. Este repositorio versiona migraciones SQL en `server/migrations`; aplicar los cambios a una base de datos es un paso operativo explícito y no se ejecuta durante el build.

Los productos ahora guardan `category_id` como clave foránea y mantienen el nombre legado de categoría sincronizado. Las reposiciones y los cambios de precio masivos se registran en `stock_movements` dentro de la misma transacción; también se registran ajustes manuales, compras y cambios de inventario por ventas.

Pinia comparte en memoria los datos recientes del catálogo y del borrador de venta. El borrador se conserva en `sessionStorage` mientras la pestaña siga abierta, incluyendo la clave UUID del intento de cobro para reintentos idempotentes; no guarda datos personales ni precios. Los precios, el stock y las ventas persistidas siempre se vuelven a consultar o validar contra PostgreSQL al guardar.

## Producción

```bash
pnpm build
pnpm preview
```

### Facturación electrónica ARCA/AFIP

La emisión se inicia desde una venta completada y requiere aplicar las migraciones hasta `server/migrations/0008_resilient_cash_operations.sql`. Los estados fiscales son `not_invoiced`, `pending`, `issued` y `error`; las respuestas ambiguas de ARCA se señalan por separado y requieren conciliación antes de emitir nuevamente. Los errores de preparación se pueden reintentar desde el historial, y la venta se registra antes de solicitar el CAE. El cierre diario está disponible en `/admin/caja` y calcula importes por medio de pago a través de `GET /api/cash-close?date=YYYY-MM-DD`. El backend usa `@afipsdk/afip.js` para WSFE y requiere autorizar ese Web Service para el certificado en ARCA. El SDK transmite las solicitudes a Afip SDK; revisa sus condiciones y política de tratamiento de datos antes de enviar información fiscal de clientes.

Configura estas variables solo en el entorno del servidor (en Netlify, como variables de runtime):

- `AFIP_CUIT`: CUIT emisor, 11 dígitos.
- `AFIP_ACCESS_TOKEN`: token de Afip SDK.
- `AFIP_PRODUCTION`: `false` para homologación o `true` para producción.
- `AFIP_CERT` y `AFIP_KEY`: contenido PEM del certificado y clave privada, requeridos en producción y siempre como par.
- `AFIP_POINT_OF_SALE`: punto de venta habilitado para WSFE.
- `AFIP_ISSUER_IVA_CONDITION`: `monotributo` o `responsable_inscripto`; determina Factura C o B, respectivamente.
- `AFIP_VAT_RATE`: para Responsable Inscripto, alícuota única de todos los artículos: `2.5`, `5`, `10.5`, `21` o `27`.
- `AFIP_ISSUER_NAME`, `AFIP_ISSUER_ADDRESS`, `AFIP_ISSUER_IVA_LABEL`, `AFIP_ISSUER_GROSS_INCOME` y `AFIP_ACTIVITY_START_DATE`: datos que se imprimen en la factura.

El catálogo aún no guarda alícuotas por producto; por eso la emisión de Factura B se limita a ventas cuyos artículos comparten la alícuota configurada. Receptores responsables inscriptos requieren Factura A y se rechazan porque ese tipo todavía no está habilitado. Un resultado remoto ambiguo queda en estado `unknown` y bloquea reintentos automáticos; antes de corregirlo hay que conciliar el punto de venta en ARCA. El PDF fiscal incluye el CAE, su vencimiento y el QR oficial.

El proyecto incluye la configuración de compilación de Netlify y usa el preset de Netlify de Nitro. Netlify instala las dependencias con pnpm y compila con `pnpm build`. En las variables de entorno del sitio agrega los secretos de runtime (no los incluyas en el repositorio ni en archivos `.env` versionados):

- `NUXT_JWT_SECRET`: clave aleatoria de al menos 32 caracteres.
- `NUXT_DATABASE_URL`: conexión PostgreSQL existente; preferí la URL del pooler si el proveedor la ofrece.

Estas variables deben estar disponibles para las funciones en producción y para el contexto de deploy preview. La configuración local usa `JWT_SECRET` y `DATABASE_URL` (o `DIRECT_URL`) desde `.env`. El build no requiere secretos; las rutas de gestión permiten escrituras autenticadas mediante el panel. El proyecto puede desplegarse en un sitio Netlify una vez conectados el repositorio, la base y las variables de entorno.
