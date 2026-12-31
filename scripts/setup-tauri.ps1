$ErrorActionPreference = "Stop"

function Set-DevEnv
{
    param(
        [string]$Name,
        [string]$Value
    )

    [Environment]::SetEnvironmentVariable($Name, $Value, "User")
    [Environment]::SetEnvironmentVariable($Name, $Value, "Process")

    Write-Host "[OK] $Name = $Value" -ForegroundColor Green
}

Write-Host "`nConfigurando entorno Tauri..." -ForegroundColor Cyan

# 1. Detectar Android SDK
$sdkCandidates = @(
    $env:ANDROID_HOME
    $env:ANDROID_SDK_ROOT
    "$env:LOCALAPPDATA\Android\Sdk"
)

$sdk = $sdkCandidates |
    Where-Object { $_ -and (Test-Path $_) } |
    Select-Object -First 1

if (-not $sdk)
{
    throw "Android SDK no encontrado. Instala Android Studio."
}

Set-DevEnv "ANDROID_HOME" $sdk
Set-DevEnv "ANDROID_SDK_ROOT" $sdk

# 2. Detectar Android NDK
$ndkCandidates = @(
    $env:NDK_HOME
    $env:ANDROID_NDK_HOME
)

if (Test-Path "$sdk\ndk")
{
    $ndkCandidates += Get-ChildItem "$sdk\ndk" -Directory |
        Sort-Object { [version]$_.Name } -Descending |
        Select-Object -ExpandProperty FullName
}

$ndk = $ndkCandidates |
    Where-Object {
        $_ -and (Test-Path "$_\toolchains\llvm\prebuilt\windows-x86_64")
    } |
    Select-Object -First 1

if (-not $ndk)
{
    throw "Android NDK no encontrado. Instalalo desde SDK Manager."
}

Set-DevEnv "NDK_HOME" $ndk
Set-DevEnv "ANDROID_NDK_HOME" $ndk

# 3. Detectar LLVM y Clang
$llvm = Join-Path $ndk "toolchains\llvm\prebuilt\windows-x86_64"
$clang = Join-Path $llvm "bin\clang.exe"
$sysroot = Join-Path $llvm "sysroot"

if (-not (Test-Path $clang))
{
    throw "Clang no encontrado en el NDK."
}

# 4. Detectar los encabezados internos de Clang
$resourceDir = (& $clang --print-resource-dir).Trim()
$clangInclude = Join-Path $resourceDir "include"

if (-not (Test-Path "$clangInclude\stdarg.h"))
{
    throw "No se encontro stdarg.h en $clangInclude"
}

Write-Host "[OK] stdarg.h encontrado" -ForegroundColor Green

# 5. Detectar libclang.dll (Nativo de Windows)
$libclangCandidates = @(
    "$env:ProgramFiles\LLVM\bin"
    "${env:ProgramFiles(x86)}\LLVM\bin"
    "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\Llvm\x64\bin"
    "C:\Program Files\Microsoft Visual Studio\2022\BuildTools\VC\Tools\Llvm\x64\bin"
)

$libclang = $libclangCandidates |
    Where-Object { $_ -and (Test-Path "$_\libclang.dll") } |
    Select-Object -First 1

if (-not $libclang) {
    throw "libclang.dll de Windows no encontrado. Instala LLVM con: winget install LLVM.LLVM"
}

Set-DevEnv "LIBCLANG_PATH" $libclang

# 6. Configurar Bindgen exclusivamente para Android
$targets = @{
    "aarch64_linux_android" = "aarch64-linux-android"
    "armv7_linux_androideabi" = "arm-linux-androideabi"
    "i686_linux_android" = "i686-linux-android"
    "x86_64_linux_android" = "x86_64-linux-android"
}

foreach ($target in $targets.Keys)
{
    $triple = $targets[$target]

    $clangArgs = @(
        "--sysroot=`"$sysroot`""
        "-isystem `"$clangInclude`""
        "-isystem `"$sysroot\usr\include`""
        "-isystem `"$sysroot\usr\include\$triple`""
    ) -join " "

    Set-DevEnv "BINDGEN_EXTRA_CLANG_ARGS_$target" $clangArgs
}

# 7. Eliminar configuracion global de Bindgen
# para evitar conflictos al compilar para Windows.
[Environment]::SetEnvironmentVariable(
    "BINDGEN_EXTRA_CLANG_ARGS", $null, "User"
)

Remove-Item Env:BINDGEN_EXTRA_CLANG_ARGS `
    -ErrorAction SilentlyContinue

# 8. Instalar targets de Rust
rustup target add `
    aarch64-linux-android `
    armv7-linux-androideabi `
    i686-linux-android `
    x86_64-linux-android

if ($LASTEXITCODE -ne 0)
{
    throw "No se pudieron instalar los targets de Rust."
}

Write-Host "`n========================================" -ForegroundColor Green
Write-Host " Entorno Tauri configurado correctamente" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green

Write-Host "`nComandos disponibles:"
Write-Host "  pnpm tauri dev"
Write-Host "  pnpm tauri android dev"
