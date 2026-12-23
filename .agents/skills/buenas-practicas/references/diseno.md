# Diseño y patrones

## Principios

- **Una responsabilidad por unidad** (función, clase, módulo). Si para describirla usas "y", probablemente son dos.
- **Capas:** interfaz (UI, controladores, CLI) → aplicación (casos de uso) → dominio (reglas de negocio) → infraestructura (BD, HTTP, archivos). Las dependencias apuntan hacia dentro: el dominio no conoce la BD ni el framework.
- **Inyección de dependencias:** recibe lo que usas (constructor/parámetros) en vez de crearlo dentro; así se prueba sin red ni BD.
- **Funciones cortas y nombres que explican** qué hacen; nada de abreviaturas crípticas.
- **Inmutabilidad por defecto;** estado mutable solo donde haga falta y bien acotado.
- **Errores explícitos:** tipos de error o resultados de error; nunca `null` mágico ni excepciones tragadas.
- **Composición antes que herencia.** Herencia solo para un "es un" real y estable.
- **YAGNI:** no construyas para requisitos hipotéticos. Tres repeticiones parecidas justifican abstraer; dos, normalmente no.

## Patrones: cuándo sí y cuándo no

| Patrón | Úsalo cuando | No lo uses cuando |
|---|---|---|
| Repositorio | quieres aislar el dominio del almacenamiento o tener varias fuentes | el ORM ya es tu repositorio y solo lo envolverías 1:1 |
| Servicio / caso de uso | una operación de negocio coordina varias piezas | sería un pasamanos de una línea |
| Fábrica | crear el objeto requiere decisiones o configuración | `new X()` basta |
| Estrategia | hay variantes intercambiables de un algoritmo elegidas en tiempo de ejecución | hay una sola variante |
| Adaptador | integras una API externa o librería y quieres tu propia interfaz | la usas en un solo sitio y es estable |
| Observador / eventos | varios interesados reaccionan a algo sin acoplarse | hay un solo consumidor directo |
| Decorador / middleware | añades comportamiento transversal (logs, caché, reintentos) | es lógica de un solo caso |
| CQRS | lecturas y escrituras tienen modelos o cargas muy distintos | es un CRUD sencillo |

## Señales de exceso

Interfaces con una sola implementación sin motivo, capas que solo reenvían llamadas, configuración para cosas que nunca cambian, genéricos que nadie entiende. Simplifica.

## Señales de defecto

Funciones de cientos de líneas, lógica de negocio en controladores o componentes, el mismo bloque copiado en varios sitios, módulos que importan de todos lados, tests imposibles sin levantar todo el sistema.
