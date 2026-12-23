---
title: Nada de claves ni secretos escritos en el código
pattern: 'AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}|\bxox[abposr]-[A-Za-z0-9-]{10,}|\bsk-[A-Za-z0-9_-]{32,}|\bsk_live_[A-Za-z0-9]{24,}'
exclude: ["**/.env", "**/.env.local", "**/.env.*.local", "**/*.md", "test/**", "tests/**", "**/test/**", "**/tests/**", "**/__tests__/**", "**/*.test.*", "**/*.spec.*", "**/*_test.*", "**/*.Tests/**", "**/*Tests/**"]
fix: Lee el secreto de una variable de entorno o del gestor de secretos (Key Vault, Secrets Manager…) y deja en el repo solo un .env.example sin valores reales.
---
Un secreto en el código queda para siempre en el historial de git: cualquiera con acceso al repo (o a una copia) lo tiene.
