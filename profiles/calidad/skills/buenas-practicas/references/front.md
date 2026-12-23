# Front (web)

Complementa con las skills `diseno-ui` (criterio visual), `web-design-guidelines` (accesibilidad y UX) y, en React, `vercel-react-best-practices` y `vercel-composition-patterns`.

- **Componentes pequeños** con una responsabilidad; los de presentación no llaman a la API: reciben datos y emiten eventos.
- **Estado:** el mínimo y en el sitio más bajo posible; derivado se calcula, no se duplica. Estado global solo para lo realmente compartido.
- **Datos remotos:** una capa de servicios/cliente por recurso; estados de carga, vacío y error siempre contemplados; cancelación al desmontar.
- **Seguridad:** nunca `innerHTML`/`dangerouslySetInnerHTML`/`bypassSecurityTrust*` con datos de fuera sin sanear; tokens fuera de `localStorage` si se puede (cookies `HttpOnly`); la autorización real está en el servidor.
- **Accesibilidad:** HTML semántico, etiquetas reales, foco visible, navegación por teclado, contraste suficiente, `alt` útil.
- **Rendimiento:** carga diferida de rutas/módulos, listas largas virtualizadas, imágenes con tamaño y formato adecuados, sin recalcular en cada render lo que no cambia.
- **Formularios:** validación en cliente para la experiencia y **siempre** también en servidor.
- **Angular:** módulos/rutas con carga diferida, servicios inyectables para datos, `OnPush` cuando aplique, `async` pipe en vez de suscripciones manuales, desuscribirse siempre.
- **Estilos:** variables/tokens de diseño en vez de valores sueltos; sin `!important` salvo utilidades globales justificadas.
