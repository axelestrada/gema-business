# Arquitectura de Gema Business

## Decisiones de partida

El análisis del cliente de escritorio identificó los patrones visuales de acceso, selección del negocio, PIN, navegación, formularios y tabla de categorías. Se conservaron como referencia de experiencia. El análisis del servidor y el panel anteriores permitió identificar las tareas que necesita operaciones para habilitar un negocio. Las identidades, los contratos HTTP, la persistencia y los permisos arrancan en un proyecto independiente. Cada cuenta, instalación y negocio adquiere un identificador nuevo.

Elegimos un monolito modular en Express. La activación comprueba membresía, dispositivo, licencia y rol en PostgreSQL. Tener un único escritor permite confirmar la operación comercial, su recibo y la auditoría en la misma transacción. Las migraciones se aplican mediante una conexión diferente de la utilizada durante la ejecución.

## Límites del código

| Ruta | Responsabilidad |
| --- | --- |
| src/app y src/features | Composición de la sesión, presentación, formularios y TanStack Query. Las consultas de negocio usan la membresía activa como clave. |
| src-tauri/src/lib.rs | Comandos Tauri, eventos, autorización de sesión y generación de tipos. |
| src-tauri/src/auth.rs y pin.rs | OAuth, renovación, almacén de credenciales y desbloqueo de perfil. |
| src-tauri/src/memberships.rs | Solicitudes autorizadas al directorio de negocios, altas e invitaciones. |
| src-tauri/src/categories.rs y sync.rs | Consultas tipadas, transacciones locales, autenticación de réplica, subida y observación de cambios. |
| server/src/core | Configuración, identidad, PostgreSQL, errores de transporte y eventos. |
| server/src/modules/tenancy | Negocios, membresías, roles, dispositivos, PIN, prueba de perfil y token de réplica. |
| server/src/modules/categories | Validación de mutaciones, idempotencia, autorización por negocio y persistencia. |
| server/src/modules/admin | Administración de plataforma, licencias, cuentas, equipos, dispositivos y auditoría. |
| admin/src | Aplicación web independiente. Valida respuestas con Zod, consulta Express, solicita invalidaciones y restringe el acceso a los datos al ámbito de la sesión. |
| supabase/migrations e infra | Esquema PostgreSQL, publicación, permisos y filtro de réplica. |

## Cuenta, negocio y operador

1. Google autentica mediante Supabase Auth. En Windows Rust abre el navegador, valida el estado de retorno por loopback e intercambia el código con PKCE. En Android la credencial de Google se intercambia en Rust. El panel web utiliza el flujo PKCE de Supabase y sessionStorage.
2. Express verifica firma, emisor, audiencia y proveedor a través de las claves públicas del proyecto. El identificador de cuenta es el UUID del sujeto. Las invitaciones se aceptan desde la cuenta cuyo correo coincide con el destinatario.
3. La cuenta elige una membresía activa. El dispositivo se registra en ese negocio y consume un cupo de la licencia. El PIN se configura por membresía en la primera entrada online. El verificador del PIN está protegido con sal y scrypt.
4. Express limita la prueba de perfil a la sesión de Supabase, el negocio, la membresía, su versión y la instalación. Rust envía el token de acceso, el identificador de instalación y de membresía y la prueba de perfil. Express comprueba en cada operación protegida que la cuenta sigue habilitada, que la instalación está autorizada y que el rol permite la acción.
5. El propietario configura permisos. Cambiar un rol incrementa la versión de seguridad y exige desbloquear nuevamente los perfiles afectados. El administrador de plataforma se habilita explícitamente en PostgreSQL y tiene un ámbito separado.
6. Rust renueva la sesión de Supabase, protege el material de acceso mediante el almacén del sistema en Windows y Android y devuelve al WebView solo el perfil necesario para la UI. El cierre cancela el observador, desconecta la réplica, limpia la sesión y solicita el cierre remoto cuando hay red.

## Aislamiento y trabajo sin conexión

El negocio define la propiedad de cada categoría. El archivo SQLite se separa además por cuenta y membresía para proteger la cola pendiente en un dispositivo compartido. El cambio de contexto vacía las consultas, cierra el conector y conserva el archivo anterior. El directorio remoto incluye los negocios del usuario, con roles y permisos específicos. Los comandos comparan el identificador solicitado con el perfil que Rust desbloqueó. El servidor vuelve a derivar el negocio de la membresía autorizada.

La primera autenticación, el alta, las invitaciones, los permisos, el registro de dispositivos, la configuración del PIN, la gestión de licencias y la administración requieren red. Una prueba de perfil previa permite reabrir el mismo perfil mediante PIN y usar las categorías locales por un máximo de ocho horas desde su verificación y hasta el vencimiento de la licencia, lo que ocurra primero. El plazo se calcula desde la última validación efectiva. Una denegación remota invalida la autorización. Un dispositivo desconectado puede desconocer una revocación durante ese plazo. Los JWT de réplica duran hasta cinco minutos y se renuevan mediante Express.

El PIN limita intentos y protege el acceso por la aplicación. SQLite conserva el catálogo y la cola en el directorio privado de la aplicación. La protección de los tokens del sistema operativo y el cifrado completo del archivo SQLite son controles distintos. Considerar el acceso al disco en el modelo de amenazas de cada despliegue.

## Categorías como módulo de referencia

La tabla publicada tiene UUID, negocio, nombre, descripción, actividad, borrado lógico y marcas de tiempo. El esquema Rust de PowerSync define la vista local. Los cambios de columnas de las vistas se incorporan actualizando el esquema del SDK. Los pasos que requieran transformar datos pendientes deben incluir una migración específica y una prueba de actualización con cola pendiente.

La búsqueda y la paginación se ejecutan en SQLite. Rust valida, comprueba permisos y escribe solo campos modificados dentro de una transacción. PowerSync guarda una entrada con UUID de mutación. El conector solicita un JWT con el negocio firmado por Express. El stream utiliza esa identidad para filtrar las categorías vigentes. Cada mutación se revalida antes de escribir en PostgreSQL. La API fija el negocio y las fechas del servidor. Un reintento con el mismo identificador y contenido devuelve el recibo previo. El SDK confirma la transacción local después de aceptar todas las entradas.

Las modificaciones sobre campos distintos se combinan. Sobre el mismo campo prevalece la última escritura confirmada por PostgreSQL. El borrado marca la fila y la excluye del stream. Un conflicto permanente conserva la operación en la cola y puede detener las siguientes. El estado de sincronización permite identificar el bloqueo. Evitar borrar la réplica para ocultarlo. El observador nativo envía eventos tipados y React invalida las consultas afectadas, sin consultar periódicamente la tabla.

En esta fase productos queda fuera del esquema funcional. Cuando se añada, usar una clave foránea compuesta por negocio y categoría, validar las referencias activas y proteger el borrado dentro de la misma transacción. Antes de habilitar escrituras del módulo nuevo, probar la carrera entre asignación y eliminación, incluyendo dispositivos offline.

## Añadir un módulo

1. Definir el propietario de los datos, las operaciones autorizadas y las invariantes. Agregar una migración incremental con claves compuestas, índices, acceso del rol de ejecución y auditoría.
2. Incorporar permisos específicos, validación estricta, consultas parametrizadas y casos de uso en server/src/modules. Probar lectura y escritura con dos negocios y roles de distinto alcance.
3. Para datos replicados, agregar tabla a la publicación, filtro por identidad firmada, esquema local, transacciones y subidas idempotentes. Verificar el payload real producido por el SDK y la recuperación de la cola.
4. Crear contratos Rust, registrar los comandos y eventos en lib.rs y ejecutar pnpm bindings. Revisar el diff de src/bindings.ts y consumir los tipos generados.
5. Incorporar componentes y consultas en src/features. Limpiar el caché al cambiar de perfil, traducir errores y probar el módulo en ambos tamaños de pantalla.
6. Ejecutar las verificaciones del README y la matriz de aceptación. Registrar las decisiones específicas y el procedimiento de reversión del cambio.
