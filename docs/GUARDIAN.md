# Guardián

Bloquea operaciones **destructivas o irreversibles** antes de que cualquier IA las ejecute.
No es una instrucción en el prompt, que la IA puede ignorar: es código determinista que
corre en el hook `pre-tool` de cada agente.

| IA | Cómo se aplica | Verificado en vivo |
| --- | --- | --- |
| Claude Code | hook `PreToolUse` (Bash y MCP) → exit 2 | ✅ bloqueó `git reset --hard` |
| OpenCode 2.x | plugin `.opencode/plugins/arnes-guardian.js` (`permission.evaluate` → deny) | ✅ bloqueó `git reset --hard` |
| Codex | hook `PreToolUse` (mismo contrato que Claude) | según documentación |
| Cursor | `beforeShellExecution` / `beforeMCPExecution` → `permission: deny` | según documentación |
| Copilot | `preToolUse` → `permissionDecision: deny` | según documentación |
| Antigravity | `PreToolUse` → `decision: deny` | formato de hooks.json sin verificar |

## Qué bloquea

| Categoría | Ejemplos bloqueados | Ejemplos permitidos |
| --- | --- | --- |
| git | `push --force`, `push -f`, `push +main`, `reset --hard`, `clean -fdx`, `checkout -- .`, borrar `main/master/develop`, `filter-branch` | `push --force-with-lease`, `reset --soft`, borrar ramas de feature |
| archivos | `rm -rf /`, `~`, `.`, `*`, `--no-preserve-root`, `Remove-Item -Recurse C:\`, `rd /s /q C:\`, `format`, `mkfs`, `dd of=/dev/sda` | `rm -rf node_modules`, `rm -rf ./dist` |
| bases de datos | `DROP DATABASE/TABLE/SCHEMA`, `TRUNCATE`, `DELETE`/`UPDATE` sin `WHERE`, `ef database drop`, `prisma migrate reset`, `rails db:drop`, `migrate:fresh`, `FLUSHALL`, `dropDatabase()` | `DELETE … WHERE`, `ef database update`, `prisma migrate dev` |
| infraestructura | `terraform destroy`, `kubectl delete namespace`, `az group delete`, `aws s3 rb --force`, `docker system prune -a --volumes`, `gh repo delete`, `npm unpublish` | `terraform plan`, `kubectl get` |
| Azure (borrar) | cualquier `az … delete/purge`, `az rest --method delete`, `azd down`, despliegue `--mode Complete` | `az … list/show`, `what-if`, `az webapp log tail` |
| nube (crear o cambiar) | `az … create/update/set/scale/restart`, `azd up/provision/deploy`, `terraform apply`, `pulumi up`: se pausa para que la IA explique qué, por qué, costo y cómo deshacerlo | `az login`, `az account set`, `az extension add`, `az bicep build` |

Revisa comandos de shell y consultas que se mandan a herramientas MCP de base de datos.
**No** revisa el contenido de archivos: escribir una migración con `DROP TABLE` está permitido.
Ejecutarla, no.

Cuando bloquea, la IA recibe un mensaje que le dice que no intente rodear el bloqueo y que
deje la operación en tus manos. Tú siempre puedes ejecutarla manualmente.

## Probar y ajustar

```powershell
arnes guard test "git push --force origin main"   # ✗ BLOQUEADO [git-force-push]
arnes guard test "git push --force-with-lease"    # ✓ permitido
```

```yaml
guardian:
  enabled: true
  disable: [git-clean-force]           # desactivar una regla integrada por id
  allow: ["^git push -f origin mi-rama$"]   # excepciones (regex)
  block:                               # reglas propias (regex)
    - pattern: "kubectl .*--context\\s+prod"
      reason: "nada contra el clúster de producción"
```

## Límites conocidos

- Si el guardián falla internamente, deja pasar la acción para no frenar el trabajo.
- No detecta un comando peligroso escondido dentro de un script que la IA escriba y luego
  ejecute. Mitígalo con los permisos nativos y revisando los diffs.
- Antigravity: el formato de `hooks.json` no está verificado en vivo.
