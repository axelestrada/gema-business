# Aceptación de la fase 1

Usar el proyecto de desarrollo descrito en desarrollo.md. Registrar la versión instalada, plataforma, hora, UUID de prueba y resultado de cada caso. Excluir PIN, credenciales y cadenas de conexión de las capturas y registros.

## Verificación automatizada local

- Las pruebas de Rust comprueban límites de sesión, intentos de PIN, contrato de sesión, generación IPC, separación de perfiles y categorías, validación, rollback, borrado lógico y conservación de la cola PowerSync.
- Las pruebas de Express crean PostgreSQL en memoria, aplican las migraciones e inyectan identidades de prueba. El verificador se prueba también con un emisor local firmado. Cubren límites de dispositivo, licencias, invitaciones, acceso al panel, permisos, bloqueo y escrituras idempotentes entre negocios. Los esquemas Zod del panel verifican el resumen y los dispositivos.
- La comprobación de tipos, lint y compilación se ejecuta en los tres clientes de compilación indicados en el README. Ejecutar las comprobaciones nativas antes de concluir un cambio de contrato.

## Casos de integración que requieren servicios configurados

| Caso | Procedimiento | Resultado esperado |
| --- | --- | --- |
| Identidad | Iniciar con Google en Windows y Android, reiniciar y salir. Cancelar el retorno en otra prueba. | Solo la identidad autorizada abre la sesión. El cierre local impide restaurarla. |
| Panel | Acceder con una cuenta común y con una cuenta habilitada en gema.administrators. | La primera recibe 403 y la segunda puede consultar y cambiar una licencia. Comprobar auditoría. |
| Licencias | Crear dos negocios A y B, activar licencia en A con dos dispositivos y suspender B. Intentar registrar una tercera instalación en A. | Se bloquean el exceso de cupo y el negocio suspendido. |
| Perfiles | Invitar a otra cuenta a A como solo lectura y a B con permiso de escritura. Activar B y aceptar con esa cuenta. | El correo invitado controla la aceptación. La edición solo está disponible donde está autorizada. |
| Aislamiento | Alternar entre A y B con la misma cuenta, luego cambiar de usuario en el mismo dispositivo. | La búsqueda, el paginado, las acciones de equipo y el contenido visible pertenecen exclusivamente al perfil activo. |
| Descarga | Abrir A en dos dispositivos. Crear y renombrar una categoría en uno. | El otro recibe el cambio mediante PowerSync y el listado se actualiza sin recarga manual. B conserva su propio catálogo. |
| Desconexión | Quitar la red, crear, editar y desactivar categorías. Reiniciar dentro del plazo, desbloquear con PIN y restaurar la red. | Los datos locales sobreviven. Tras reconectar hay una sola fila por UUID y cada operación tiene recibo. |
| Reintentos | Interrumpir la respuesta después del commit del servidor y reenviar. Simular cambios de descripción y actividad desde equipos distintos. | Una mutación deja un recibo. Los cambios en campos distintos se conservan al converger. |
| Borrado | Eliminar una categoría mientras otro equipo edita una copia desactualizada. | El borrado lógico se mantiene. La escritura rechazada queda pendiente y el cliente señala el problema. |
| Revocación | Cambiar el rol, suspender la cuenta o revocar el dispositivo. Probar una carga y renovar la credencial de réplica. | La API deniega el siguiente acceso protegido y el perfil debe validarse nuevamente. Medir el plazo restante de los tokens ya emitidos. |
| Expiración | Desconectar con sesión validada, probar cinco PIN erróneos y reintentar tras el bloqueo. Volver a intentar al expirar el perfil. | Se aplica el bloqueo y, al vencer la ventana local, se exige conexión. |

## Criterio de cierre

Para aceptar la sincronización se requieren dos instalaciones reales, evidencia de la recepción de cambios y verificación de la cola tras la reconexión. La simulación de red local cubre el contrato de escritura. El flujo completo depende también de Google, Supabase Auth, la publicación lógica y la instancia de PowerSync.
