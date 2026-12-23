---
title: Nada de SQL armado pegando texto
pattern: '"(?:SELECT\b[^"\n]*\bFROM|INSERT\s+INTO|UPDATE\s+[\w.\[\]]+\s+SET|DELETE\s+FROM)\b[^"\n]*"\s*(?:\+|\.|%)\s*(?![\s\"''])|''(?:SELECT\b[^''\n]*\bFROM|INSERT\s+INTO|UPDATE\s+[\w.\[\]]+\s+SET|DELETE\s+FROM)\b[^''\n]*''\s*(?:\+|\.|%)\s*(?![\s\"''])|(?<![\w.])`(?:SELECT\b[^`]*\bFROM|INSERT\s+INTO|UPDATE\s+[\w.\[\]]+\s+SET|DELETE\s+FROM)\b[^`]*\$\{|(?<!(?:FromSql|FromSqlInterpolated|ExecuteSql|ExecuteSqlInterpolated|SqlQuery)(?:Async)?\(\s*)\$@?"(?:SELECT\b[^"\n]*\bFROM|INSERT\s+INTO|UPDATE\s+[\w.\[\]]+\s+SET|DELETE\s+FROM)\b[^"\n]*\{|\b[rRbB]?[fF][rR]?(?:\"{1,3}|''{1,3})(?:SELECT\b[^\n]*\bFROM|INSERT\s+INTO|UPDATE\s+[\w.\[\]]+\s+SET|DELETE\s+FROM)\b[^\n]*?\{|Sprintf\(\s*[\"`](?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b'
globs: ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx", "**/*.mjs", "**/*.cjs", "**/*.cs", "**/*.java", "**/*.kt", "**/*.py", "**/*.php", "**/*.go"]
exclude: ["**/*.md", "test/**", "tests/**", "**/test/**", "**/tests/**", "**/__tests__/**", "**/*.test.*", "**/*.spec.*", "**/*_test.*", "**/*.Tests/**", "**/*Tests/**"]
fix: Usa consultas parametrizadas (placeholders ?, @p o $1), el ORM, o una plantilla que parametrice (sql`…` etiquetada, FromSqlInterpolated de EF Core).
---
Pegar valores dentro del SQL es la puerta de la inyección SQL: un valor con comillas cambia la consulta.
