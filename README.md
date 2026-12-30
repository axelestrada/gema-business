# Gema Business · fase 1

Aplicación de escritorio y Android para administrar negocios y trabajar con categorías sin conexión. El cliente Tauri, la API Express y el panel web se construyen desde este repositorio. La base de desarrollo parte de un proyecto Supabase vacío.

- [Arquitectura y decisiones](docs/arquitectura.md)
- [Instalación y primer administrador](docs/desarrollo.md)
- [Prueba de aceptación con dos dispositivos](docs/aceptacion.md)
- [Convenciones de desarrollo](AGENTS.md)

## Verificación local

Usa Node 24, pnpm, npm, Rust estable y los prerrequisitos nativos de Tauri 2. Ejecuta en la raíz del proyecto.

```powershell
pnpm install --frozen-lockfile
npm --prefix server ci
npm --prefix admin ci
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --lib
pnpm typecheck
pnpm lint
pnpm build
npm --prefix server run typecheck
npm --prefix server test
npm --prefix server run build
npm --prefix admin run typecheck
npm --prefix admin run build
```

Las pruebas del servidor abren HTTP local y aplican las migraciones a PostgreSQL en memoria. Instala también las dependencias de administración para que las pruebas verifiquen los esquemas de respuesta del panel. Las pruebas de Rust regeneran los contratos IPC y ejercitan PowerSync en memoria. La verificación del proveedor de identidad, la replicación y los dispositivos reales se detalla en la guía de aceptación.

## Ejecución

Tras completar la configuración de desarrollo, inicia cada proceso en una terminal distinta.

```powershell
npm --prefix server run dev
npm --prefix admin run dev
pnpm tauri dev
```

El comando de Vite aislado sirve para trabajar en componentes. Los comandos nativos, la sesión y la base local requieren el proceso Tauri.
