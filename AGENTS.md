# Gema Business

## Alcance

- Trabaja en este repositorio. Los proyectos de referencia sirven para entender los flujos y el diseño visual. Toda integración nueva usa la API Express de server, el panel admin, Supabase y PowerSync de este proyecto.
- Lee docs/arquitectura.md y el módulo que se va a extender. Limita cada cambio al caso de uso solicitado y sus contratos, permisos y pruebas.
- Mantén el idioma español para los mensajes de usuario. Conserva los componentes, estilos, paginación y estados de carga y error compartidos de la aplicación.

## Contratos y seguridad

- Rust controla los comandos, secretos, acceso a SQLite, validación local y ciclo de la réplica. React usa los bindings y TanStack Query. Regenera src/bindings.ts con pnpm bindings tras cambiar IPC.
- Los permisos se comprueban en Rust y Express. Deriva la identidad del JWT verificado y el negocio del perfil. Aplica el filtro por negocio en todas las consultas, claves foráneas, transacciones y streams.
- Mantén los secretos en el gestor de secretos o en archivos de entorno ignorados. Utiliza claves publicables en Tauri y Vite. Excluye tokens, PIN y cadenas de conexión de los registros.
- Las mutaciones offline deben poder repetirse con el mismo identificador. Confirma la cola solo tras una respuesta válida. Protege la cola frente al cambio de usuario y de negocio.
- Extiende el esquema con migraciones nuevas y revisa los permisos en infra. Usa una base aislada de desarrollo. Las acciones destructivas y el despliegue a servicios externos requieren autorización explícita.

## Verificación

- Usa pnpm en la raíz y npm con los archivos de bloqueo de server y admin. Mantén TypeScript estricto y consultas SQL parametrizadas.
- Ejecuta las verificaciones del README relevantes para el cambio. Prueba acceso denegado, separación por negocio, rollback y reintentos. Para cambios de replicación sigue docs/aceptacion.md.
- Comunica qué pruebas se ejecutaron, qué dependencias externas faltan y los riesgos observados. Diferencia una compilación de una prueba de uso en dispositivo.
