# Primer arranque desde cero

## Preparación

Usar Node 24, pnpm y Rust estable con las dependencias nativas de Tauri. Para Windows se necesitan MSVC, WebView2 y LLVM. Para Android se requieren JDK, SDK, NDK, el destino Rust aarch64-linux-android y las herramientas de Gradle. Revisa scripts/setup-tauri.ps1 antes de usar pnpm setup:tauri porque configura variables persistentes de desarrollo.

Instala las dependencias del README. Hay tres archivos de configuración independientes. Traslada solo los nombres definidos en los ejemplos de la rama actual. Conserva cualquier archivo local que ya exista. El siguiente ejemplo crea únicamente los que faltan.

```powershell
foreach ($folder in '.', 'server', 'admin') {
  $path = Join-Path $folder '.env'
  if (!(Test-Path -LiteralPath $path)) {
    Copy-Item -LiteralPath (Join-Path $folder '.env.example') -Destination $path
  }
}
```

## Supabase de desarrollo

1. Crea un proyecto vacío dedicado a desarrollo. Habilita Google como proveedor de Supabase Auth y utiliza una clave de firma asimétrica ES256 o RS256. Registra la dirección de callback de Supabase en el cliente web de Google. Configura como retornos de Supabase el origen del panel con barra final y el retorno de Tauri en http://127.0.0.1:*/** para el puerto efímero y su estado PKCE. Limita los retornos del proyecto al ámbito necesario.
2. En Android asocia el identificador de aplicación de src-tauri/tauri.conf.json y la huella de firma de la variante que vas a probar con un cliente Android de Google. La credencial nativa usa como audiencia GEMA_GOOGLE_WEB_CLIENT_ID. Configura ese cliente web en el proveedor Google del proyecto.
3. Usa una conexión directa con TLS verificado como GEMA_MIGRATION_URL en server/.env. Ejecuta `npm --prefix server run migrate`. Este es el ejecutor de migraciones del proyecto. Crea un historial con sumas de comprobación y un bloqueo transaccional. Reaplicar un archivo ya registrado con contenido diferente produce un error.
4. Crea los roles de conexión gema_api y gema_sync con credenciales independientes en el proyecto de desarrollo. Concede replicación lógica al segundo según las opciones del proveedor. Ejecuta infra/permissions.sql una vez como propietario. La cuenta de Express debe conectarse como gema_api. Usa la conexión de gema_sync en PowerSync. Restringe el acceso de red a estos servicios. El esquema gema permanece privado y las categorías no tienen políticas de acceso para clientes anónimos ni para el rol authenticated.
5. Para iniciar Express usa GEMA_POSTGRES_URL con el rol de ejecución y verificación TLS. Inyecta únicamente los secretos de ejecución al desplegar el servidor. Reserva la credencial de migración para la tarea de migración.

## API y credenciales

En server/.env, SUPABASE_URL debe corresponder exactamente al emisor del proyecto sin el sufijo /auth/v1. Usa el puerto y el origen de administración indicados en el ejemplo. Para las dos claves privadas genera 32 bytes independientes por clave en Base64. Ejecuta este comando dos veces en un terminal privado y guarda los resultados por separado en GEMA_PROFILE_KEY_BASE64 y GEMA_SYNC_KEY_BASE64.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

La primera clave firma el desbloqueo del operador. La segunda firma exclusivamente las credenciales de réplica. Configura GEMA_SYNC_KID para rotarlas. Los clientes reciben la clave publicable de Supabase, el identificador OAuth público y los endpoints. Mantén las claves privadas, la contraseña de la base y las claves privilegiadas de Supabase fuera de las compilaciones.

Para dos terminales de prueba, establece GEMA_TRIAL_DEVICES=2 y una cantidad positiva de días en GEMA_TRIAL_DAYS antes de dar de alta un negocio. El valor inicial de cero días deja el negocio suspendido hasta que el panel active su licencia. Al activarla revisa también la fecha de vencimiento, que puede estar ya en el pasado. GEMA_TRUST_PROXY_HOPS debe reflejar el número real de proxies de confianza. Desarrollando directamente usa cero.

## PowerSync

- Conecta la instancia de desarrollo a PostgreSQL mediante el rol de replicación y la publicación powersync. Comprueba la posibilidad de abrir un slot de replicación lógica y la lectura de public.categories con RLS habilitado. Usa la configuración de replicación admitida por el proveedor del proyecto.
- Configura autenticación JWT personalizada con audiencia powersync y el identificador de clave de Express. Para un JWK simétrico usa kty oct, alg HS256 y el valor k obtenido al convertir los bytes de GEMA_SYNC_KEY_BASE64 a Base64URL sin relleno. Conserva este JWK en PowerSync y el servidor.
- Instala infra/replication.yaml en la instancia y valida la consulta. El identificador autorizado procede del claim firmado business_id. Usa la URL HTTPS de la instancia en GEMA_POWERSYNC_URL.
- Comprueba el estado de la publicación y el atraso de la réplica. Antes de habilitarla en otra base, revisa los roles, los permisos y los filtros de cada tabla nueva.

## Panel y primer acceso

1. En admin/.env configura las tres variables VITE del ejemplo. El origen del panel en el navegador debe coincidir con GEMA_ADMIN_ORIGIN y con el retorno autorizado de Google en Supabase.
2. Inicia el servidor y el panel con los comandos del README. Accede con Google al panel para registrar la cuenta. El primer acceso de una cuenta sin autorización devuelve 403.
3. Como propietario de la base de desarrollo, comprueba la identidad en Supabase Auth y coteja el UUID con el correo en gema.accounts. Asigna el permiso por UUID. Sustituye el marcador por el UUID verificado.

```sql
insert into gema.administrators(account_id)
select id from gema.accounts where id = '<UUID_VERIFICADO>'::uuid and not suspended
on conflict (account_id) do update set enabled=true
returning account_id;
```

4. Verifica que la sentencia devolvió exactamente una fila y reintenta la consulta en el panel. Para retirar el permiso cambia enabled a false. Una cuenta propietaria de negocio requiere este mismo procedimiento para operar el panel de plataforma.
5. Configura las variables públicas del .env raíz y recompila Tauri. Entra con Google, crea un negocio, habilita la licencia desde el panel, elige el negocio, registra la instalación y configura el PIN. Para Android usa endpoints HTTPS alcanzables desde el dispositivo. La dirección de loopback de Windows pertenece al propio teléfono cuando se usa desde Android.

## Compilaciones y despliegue

```powershell
pnpm tauri build --debug --no-bundle --target x86_64-pc-windows-msvc
pnpm tauri android build --debug --target aarch64
```

El panel se publica desde admin/dist con HTTPS, encabezados de seguridad y una política de scripts restringida al origen. La API se ejecuta con npm --prefix server start tras su build, detrás de TLS y con el origen CORS exacto. Comprueba /health/ready. Configura el proxy para entregar eventos de /api/admin/changes sin almacenamiento intermedio. El canal de eventos actual vive en una instancia de Express. Para varias réplicas se requiere distribuir las invalidaciones entre procesos y compartir los límites de solicitudes. Los cambios de negocio y permisos siempre se verifican en PostgreSQL.

Para revertir una prueba, detén los clientes y vuelve al artefacto anterior del mismo proyecto de ensayo. Conserva los recibos y las colas y valida la compatibilidad del esquema antes de cambiar el binario. Las migraciones se corrigen con un archivo incremental. Los entornos externos se configuran por separado.

Referencias de integración de [Google en Supabase](https://supabase.com/docs/guides/auth/social-login/auth-google), [JWT de Supabase](https://supabase.com/docs/guides/auth/jwts) y [parámetros autenticados de PowerSync](https://docs.powersync.com/sync/streams/parameters).
