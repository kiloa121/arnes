# Móvil, scripts/CLI e infraestructura

## Móvil

- Arquitectura por capas (UI → estado/ViewModel → repositorio); la UI no llama a la red directamente.
- Funciona sin conexión o degrada con claridad; reintentos y caché local.
- Secretos fuera de la app (no hay forma segura de esconder una clave en un binario); usa un backend.
- Almacenamiento seguro del sistema (Keychain/Keystore) para tokens; nunca en preferencias en texto plano.
- Permisos solo cuando se necesitan y explicados.

## Scripts y CLI

- Fallan rápido y claro: código de salida distinto de 0, mensaje con qué hacer (`set -euo pipefail` en bash; `$ErrorActionPreference = 'Stop'` en PowerShell).
- Idempotentes: ejecutarlos dos veces no rompe nada.
- Rutas y comillas seguras (espacios, caracteres especiales); nada de `rm -rf $VAR` sin comprobar que `VAR` no está vacía.
- Opción `--dry-run` en lo que cambia o borra; confirmación en lo destructivo.
- Ayuda (`--help`) y parámetros con nombre en vez de posiciones mágicas.

## Infraestructura como código y CI

- Todo recurso en código (Terraform, Bicep, Pulumi…), revisado como el resto; `plan`/`what-if` antes de aplicar.
- Estado remoto con bloqueo; módulos reutilizables; variables por entorno.
- Mínimo privilegio en identidades y roles; redes privadas por defecto; cifrado en reposo y en tránsito.
- Etiquetas (propietario, entorno, coste) en todos los recursos.
- Contenedores: imagen base mínima y fijada por versión, usuario no root, sin secretos en la imagen, multi-stage build.
- CI: corre lint + tests + build en cada PR; dependencias en caché; secretos del CI con el menor alcance; despliegue solo desde la rama principal tras aprobar.
