---
title: Nada de desactivar la verificación de certificados TLS
pattern: 'rejectUnauthorized\s*:\s*false|\bverify\s*=\s*False\b|InsecureSkipVerify\s*:\s*true|ServerCertificateCustomValidationCallback[^;\n]*=>\s*true|DangerousAcceptAnyServerCertificateValidator|\bssl\.CERT_NONE\b|danger_accept_invalid_certs\(\s*true|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*[\"'']?0'
exclude: ["**/*.md", "test/**", "tests/**", "**/test/**", "**/tests/**", "**/__tests__/**", "**/*.test.*", "**/*.spec.*", "**/*_test.*", "**/*.Tests/**", "**/*Tests/**"]
fix: Confía en la CA correcta (añade el certificado raíz o usa el del sistema) en vez de apagar la verificación.
---
Sin verificar el certificado, cualquiera en la red puede hacerse pasar por el servidor y leer o cambiar el tráfico.
