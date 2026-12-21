# dsh-breeder

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

`dsh-breeder` es un complemento experimental de DeepSeek Harness para comparar instrucciones de tareas y estrategias de revisión sobre una misma solicitud antes de aplicarlas en un proyecto.

## Funciones

- **Revisión y comparación de texto en el chat**: Ejecuta flujos de solo borrador, revisión condicional o revisión con corrección dentro de una sesión de proyecto, compáralos sobre el mismo borrador y registra valoraciones del usuario.
- **Instrucción predeterminada incluida**: Incorpora una instrucción de sistema verificada para `deepseek-v4.1-flash-1214` (ámbito `general`) con controles de preferencia en **Settings → Breeder**.
- **Interfaz de gestión de flujos**: Consulta sesiones, ejecuciones, aprobaciones y ajustes de proyecto desde Harness o desde el administrador local independiente (`bun run ui`).
- **Benchmarks y scripts de evolución sin conexión**: Reproduce casos fijos y tareas aisladas en QuickJS localmente. Las llamadas de pago al modelo permanecen bloqueadas salvo aprobación explícita por CLI.

## Instalación

Requiere [Bun](https://bun.sh) y una compilación de escritorio compatible de DeepSeek Harness.

```sh
bun install --frozen-lockfile
bun run pack:plugin
```

Instala el archivo `.cache/dsh-breeder-<version>.tgz` generado como complemento local en DeepSeek Harness, reinicia la aplicación y abre una sesión de proyecto.

## Uso

### Comandos en Harness

Ejecuta `/breeder` dentro de una sesión de proyecto abierta. `/breeder doctor` y `/breeder lang <code>` funcionan sin un directorio de proyecto activo.

| Comando | Comportamiento |
| --- | --- |
| `/breeder` | Indica abrir la gestión de flujos en **Settings → Breeder**. |
| `/breeder demo` | Reproduce datos de flujo incluidos sin conexión (no es un benchmark real). |
| `/breeder race` | Ejecuta una comparación de flujos para el directorio del proyecto activo. |
| `/breeder status` | Muestra el estado de flujo guardado para el directorio del proyecto activo. |
| `/breeder migrate` | Ejecuta la migración de flujo para el directorio del proyecto activo. |
| `/breeder run <arg>` | Encola una solicitud de ejecución para el administrador en **Settings → Breeder**. |
| `/breeder compare <arg>` | Encola una solicitud de comparación para el administrador en **Settings → Breeder**. |
| `/breeder verify <arg>` | Encola una solicitud de verificación para el administrador en **Settings → Breeder**. |
| `/breeder review ...` | Ejecuta los comandos de revisión y comparación de texto (descritos abajo). |
| `/breeder doctor` | Informa el estado de conexión de la sesión y del cliente de Settings. |
| `/breeder lang <code>` | Establece el idioma de salida de la sesión (`en`, `ko`, `zh-Hans`, `hi`, `es`, `fr`). |
| `/breeder stop` | Solicita detener el servidor administrador activo para la sesión. |

### Comandos de revisión de texto

Los comandos de revisión se ejecutan únicamente tras confirmarse en un plazo de 2 minutos dentro de la misma sesión y proyecto.

| Comando | Comportamiento | Llamadas al modelo |
| --- | --- | --- |
| `/breeder review <request>` | Genera un borrador, realiza una revisión independiente y revisa una vez si se detectan problemas. | 2–3 |
| `/breeder review --single <request>` | Genera un borrador sin revisión. | 1 |
| `/breeder review --auto <request>` | Aplica reglas locales: omite la revisión en transformaciones de una línea de hasta 300 caracteres; la ejecuta si hay números, código, restricciones o incertidumbre. | 1–3 |
| `/breeder review --compare <request>` | Ejecuta la revisión completa y la compara con la ruta condicional sobre el mismo borrador. | 2–3 |
| `/breeder review confirm <code>` | Confirma y ejecuta la solicitud de revisión pendiente. | Según la vista previa |
| `/breeder review cancel` | Cancela la solicitud de revisión pendiente o en curso. | 0 |
| `/breeder review --rate <code> <rating>` | Valora una comparación como `both`, `full`, `auto` o `neither` (si ambas respuestas son idénticas solo se permite `both` o `neither`). | 0 |
| `/breeder review --draft <code> <pass\|fail>` | Valora el borrador previo a la corrección cuando la revisión completa modificó la respuesta y `--auto` también ejecutó revisión. | 0 |
| `/breeder review --stats` | Muestra estadísticas de comparaciones completadas, valoraciones e interrupciones recientes para la sesión y el proyecto actuales. | 0 |
| `/breeder review --clear` | Borra las estadísticas de comparaciones e interrupciones de la sesión y el proyecto actuales. | 0 |

### Panel Settings

Abre **Settings → Breeder** para consultar:

- La última instrucción del sistema aplicada a la sesión actual (conservada en memoria hasta para 100 sesiones).
- Las instrucciones predeterminadas incluidas y las preferencias de tarea/objetivo por sesión (los cambios se aplican en el siguiente turno).
- Los registros de comparación de revisión de la sesión y el proyecto actuales, de 10 en 10, con controles de valoración.

Consultar o valorar comparaciones en Settings no llama a ningún modelo ni envía el texto de las respuestas a la pantalla de configuración.

### Interfaz independiente y CLI

Ejecuta `bun run ui` (o `Breeder.cmd` / `Breeder.sh`) para iniciar el administrador local independiente.

| Comando | Propósito |
| --- | --- |
| `bun run build` | Compila los paquetes del complemento y el script del cliente en `dist/`. |
| `bun run doctor` | Comprueba el aislamiento QuickJS WASM y ejecuta una tarea de reproducción sin conexión. |
| `bun run benchmark` | Ejecuta el benchmark con datos fijos sin conexión (`scripts/benchmark.ts`). |
| `bun run benchmark:policies` | Compara políticas de instrucciones y agrupación de herramientas en tareas de corrección del repositorio. |
| `bun run benchmark:repository` | Evalúa políticas de comparación de diseños en regresiones fijadas de Git. |
| `bun run evolve:tools` | Evalúa variantes de políticas de uso de herramientas. |
| `bun run evolve:design` | Compara planificación de diseño único frente a A/B antes de implementar. |
| `bun run evolve:adaptive` | Enruta la comparación de diseños según la complejidad de la tarea con sondas aisladas. |
| `bun run check:release` | Verifica `VERSION`, la integridad del catálogo incluido, el contenido del archivo y la carga sin conexión. |

Los scripts de benchmark y evolución se ejecutan sin conexión por defecto. La ejecución con API real requiere `DEEPSEEK_API_KEY`, `--approve-paid` y `--max-cost <USD>`. `benchmark:policies` y `benchmark:repository` requieren además `--approve-sources <suite-hash>` antes de enviar extractos del repositorio.

## Predeterminado incluido

`src/default-catalog.json` incluye una instrucción `general` verificada (`doc:baseline:~planning3`) para `deepseek-v4.1-flash-1214`:

> Preserve existing behavior; make the smallest change and emit minimal output.

| Métrica (18 paired tasks) | Base (Baseline) | Candidata (Candidate) |
| --- | --- | --- |
| Aprobadas | 18 / 18 | 18 / 18 |
| Tokens totales | 9,245 | 7,424 |
| Tiempo transcurrido | 28,451 ms | 25,476 ms |

## Privacidad y límites

- **Requisito de modelo**: La revisión en el chat solo acepta modelos de `deepseek-account` verificados como DeepSeek V4.1 Flash 1214 (el ID fijo `deepseek-v4.1-flash-1214` o el alias `deepseek-flash` con metadatos `DeepSeek-V4.1-Flash` / `1214`), priorizando el ID fijo.
- **Alcance de solicitud**: Las solicitudes de revisión están limitadas a 4,000 caracteres. La revisión no lee conversaciones previas ni archivos del proyecto, no modifica archivos y no ejecuta pruebas. La solicitud y el borrador se envían al modelo; al corregir también se envían los comentarios de revisión. La corrección no vuelve a revisarse.
- **Almacenamiento en memoria**: El texto de las solicitudes y las respuestas no se guarda en las estadísticas. Las comparaciones completadas y las ejecuciones interrumpidas se mantienen solo en memoria hasta para 100 combinaciones de sesión y proyecto (últimas 100 entradas cada una) y se pierden al cerrar.
- **Métricas y facturación**: Las llamadas interrumpidas o fallidas se excluyen de los promedios de tokens y tiempo, aunque las llamadas ya iniciadas pueden consumir cuota de la cuenta. La tasa de éxito usa solo las entradas valoradas directamente. Si ambas rutas producen la misma respuesta, se reutiliza el resultado.
- **Sin aprobación automática**: El enrutamiento por palabras clave es heurístico y puede no reflejar la dificultad real. El complemento no califica automáticamente la calidad de las respuestas ni aprueba políticas de despliegue.
