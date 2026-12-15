<#
.SYNOPSIS
  Instala arnes en esta máquina con un solo comando: la CLI, tu config privada, las skills
  de terceros, la granja (si tienes Rust) y el navegador Obscura. Se puede repetir: solo
  actualiza lo que falta.

.EXAMPLE
  # Desde un clon de arnes:
  .\install.ps1 -Config https://github.com/<tu-usuario>/arnes-config

.EXAMPLE
  # Sin clonar nada antes:
  & ([scriptblock]::Create((irm https://raw.githubusercontent.com/kiloa121/arnes/main/install.ps1))) -Config <url>

.NOTES
  Qué toca fuera de la carpeta de arnes, y cómo deshacerlo:
  - `npm link` añade el comando `arnes` (deshacer: npm unlink -g arnes).
  - ~/.arnes: tu config, clonada de -Config (deshacer: borrar la carpeta tras `arnes global remove`).
  - `arnes sync --global` fusiona su parte en ~/.claude, ~/.codex, ~/.config/opencode, ~/.cursor
    y ~/.copilot, con copia previa en ~/.arnes/.state/backups (deshacer: arnes global remove).
  - granja: `cargo install` la deja en ~/.cargo/bin (deshacer: cargo uninstall granja).
  - Obscura en ~/.local/share/obscura, verificado por SHA-256 (deshacer: borrar la carpeta).
  No instala Node, Git ni Rust por ti, no toca el registro ni crea servicios.
#>
param(
  [string]$Config,
  [string]$Dir,
  [switch]$SinGranja,
  [switch]$SinObscura
)
$ErrorActionPreference = 'Stop'
$Casa = $env:USERPROFILE

$ArnesRepo = 'https://github.com/kiloa121/arnes'
$ObscuraVersion = 'v0.2.9'
$ObscuraZip = 'obscura-x86_64-windows.zip'
$ObscuraSha256 = '3f0b770e5eee4aa2f3de8c0fff871cab47f5ec3c315312f7659b420acc9554e9'

function Paso($t) { Write-Host "`n> $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "  ok  $t" -ForegroundColor Green }
function Aviso($t) { Write-Host "  !   $t" -ForegroundColor Yellow }
function Ejecutar {
  param([string]$Exe, [string[]]$Argv)
  & $Exe @Argv
  if ($LASTEXITCODE -ne 0) { throw "falló: $Exe $($Argv -join ' ') (código $LASTEXITCODE)" }
}

Paso 'Requisitos'
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'falta Git: winget install Git.Git' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'falta Node >= 24: winget install OpenJS.NodeJS' }
$nodeMajor = [int]((node -p 'process.versions.node').Split('.')[0])
if ($nodeMajor -lt 24) { throw "arnes necesita Node >= 24 (tienes $nodeMajor): winget upgrade OpenJS.NodeJS" }
Ok "git y node $nodeMajor"

Paso 'arnes'
if (-not $Dir) {
  $aqui = if ($PSScriptRoot) { $PSScriptRoot } else { '' }
  $Dir = if ($aqui -and (Test-Path (Join-Path $aqui 'src/cli/main.ts'))) { $aqui } else { Join-Path $Casa 'arnes' }
}
if (Test-Path (Join-Path $Dir '.git')) {
  Ejecutar git @('-C', $Dir, 'pull', '--ff-only', '--quiet')
  Ok "actualizado en $Dir"
} else {
  Ejecutar git @('clone', '--quiet', $ArnesRepo, $Dir)
  Ok "clonado en $Dir"
}
Push-Location $Dir
try {
  Ejecutar npm @('install', '--silent', '--no-fund', '--no-audit')
  Ejecutar npm @('link', '--silent')
} finally { Pop-Location }
Ok 'comando `arnes` disponible'

Paso 'Tu config (~/.arnes)'
$home_arnes = Join-Path $Casa '.arnes'
if (Test-Path (Join-Path $home_arnes '.git')) {
  Ejecutar git @('-C', $home_arnes, 'pull', '--ff-only', '--quiet')
  Ok 'actualizada desde su repo'
} elseif ($Config) {
  if (Test-Path $home_arnes) { throw "ya existe $home_arnes sin git: renómbrala y repite (no se pisa nada)" }
  Ejecutar git @('clone', '--quiet', $Config, $home_arnes)
  Ok "clonada de $Config"
} elseif (-not (Test-Path (Join-Path $home_arnes 'arnes.yaml'))) {
  Ejecutar node @((Join-Path $Dir 'src/cli/main.ts'), 'global', 'init')
  Aviso 'config nueva creada. Súbela a un repo PRIVADO para tenerla en otras máquinas.'
}

Paso 'Skills de terceros (perfil base)'
Ejecutar node @((Join-Path $Dir 'src/cli/main.ts'), 'update', '--profile', 'base')

if (-not $SinObscura) {
  Paso "Navegador Obscura $ObscuraVersion"
  $obscuraDir = Join-Path $Casa '.local/share/obscura'
  if (Test-Path (Join-Path $obscuraDir 'obscura.exe')) {
    Ok 'ya instalado'
  } else {
    $zip = Join-Path ([IO.Path]::GetTempPath()) $ObscuraZip
    $url = "https://github.com/h4ckf0r0day/obscura/releases/download/$ObscuraVersion/$ObscuraZip"
    Invoke-WebRequest -UseBasicParsing $url -OutFile $zip
    $hash = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
    if ($hash -ne $ObscuraSha256) { Remove-Item $zip; throw "SHA-256 de Obscura no coincide ($hash): no se instala" }
    New-Item -ItemType Directory -Force $obscuraDir | Out-Null
    Expand-Archive -Force $zip $obscuraDir
    Remove-Item $zip
    # El zip puede traer una carpeta: se aplana para que quede obscura.exe en la raíz.
    $exe = Get-ChildItem -Recurse $obscuraDir -Filter obscura.exe | Select-Object -First 1
    if ($exe -and $exe.DirectoryName -ne $obscuraDir) {
      Get-ChildItem $exe.DirectoryName | Move-Item -Destination $obscuraDir
    }
    Ok "en $obscuraDir (SHA-256 verificado)"
  }
}

if (-not $SinGranja) {
  Paso 'Granja (Rust)'
  $cargo = (Get-Command cargo -ErrorAction SilentlyContinue).Source
  $cargoCasa = Join-Path $Casa '.cargo/bin/cargo.exe'
  if (-not $cargo -and (Test-Path $cargoCasa)) { $cargo = $cargoCasa }
  if ($cargo) {
    Ejecutar $cargo @('install', '--quiet', '--locked', '--path', (Join-Path $Dir 'granja'))
    Ok 'comando `granja` en ~/.cargo/bin'
  } else {
    Aviso 'sin Rust: instálalo (https://rustup.rs, toolchain GNU en Windows) y repite para tener la granja'
  }
}

Paso 'Aplicar a tus IAs'
& node (Join-Path $Dir 'src/cli/main.ts') sync --global --quiet
if ($LASTEXITCODE -ne 0) { Aviso 'hay archivos editados a mano que no se pisaron: revisa con `arnes sync --global`' } else { Ok 'config aplicada' }
& node (Join-Path $Dir 'src/cli/main.ts') global status

Write-Host "`nListo. Abre una terminal nueva para que se vean los comandos nuevos." -ForegroundColor Green
