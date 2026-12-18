# dsh-breeder

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

dsh-breeder es un complemento experimental de DeepSeek Harness para comparar estrategias de tareas sobre la misma solicitud. Te ayuda a elegir un método de revisión, inspeccionar las ventajas y desventajas y validar resultados en tareas nuevas antes de usar nada en un proyecto.

## Instalar desde el código fuente

Usa Bun y una compilación de escritorio de DeepSeek Harness compatible. Desde la raíz del repositorio ejecuta `bun install --frozen-lockfile` y luego `bun run pack:plugin`. En Harness instala el `.cache/dsh-breeder-<version>.tgz` generado como complemento local, reinicia y abre una sesión de proyecto.

## Primeros pasos

El complemento necesita una sesión de proyecto abierta. Ejecuta `/breeder` para abrir el administrador. `/breeder demo` reproduce datos incluidos sin conexión y no es una medición real de rendimiento. También puedes ejecutar `bun run ui` para una interfaz independiente.

Las funciones experimentales y las políticas de aprobación se gestionan con los comandos `/breeder` en la conversación. Abre **Settings → Breeder** para ver la última instrucción del sistema de la sesión actual, las instrucciones predeterminadas incluidas (actualmente vacías en esta versión) y las valoraciones de comparación de revisión. Los cambios en los valores predeterminados automáticos integrados se aplican desde el siguiente turno de conversación. La última instrucción se conserva en memoria durante un máximo de 100 sesiones y se pierde al reiniciar.

## Comandos de revisión de texto

| Comando | Qué hace | Coste |
| --- | --- | --- |
| `/breeder review <request>` | Borrador más una revisión independiente y, después, una revisión si es necesario. Confirma con `/breeder review confirm <code>` en menos de 2 minutos en la misma sesión de proyecto. | Hasta 3 llamadas al modelo |
| `/breeder review --auto <request>` | Las reglas locales deciden si se ejecuta la revisión. Las solicitudes de hasta 300 caracteres clasificadas como transformación de oración en una sola línea realizan 1 llamada. Números, código, restricciones o incertidumbre usan el flujo de 2 a 3 llamadas. | De 1 a 3 llamadas |
| `/breeder review --compare <request>` | Ejecuta siempre la revisión y compara su respuesta y uso con la ruta condicional sobre el mismo borrador. | Hasta 3 llamadas |
| `/breeder review --rate <code> <rating>` | Valora una comparación. Las valoraciones son `both`, `full`, `auto` o `neither`. Las respuestas idénticas solo permiten `both` o `neither`. | Sin llamada al modelo |
| `/breeder review --stats` | Muestra estadísticas de comparaciones completadas y valoraciones de usuarios para la sesión y el proyecto actuales. | Sin llamada al modelo |
| `/breeder review --clear` | Borra las estadísticas del ámbito actual. | Sin llamada al modelo |

Las solicitudes de revisión deben tener 4.000 caracteres o menos. La cuenta necesita un modelo asignado explícitamente a V4.1 Flash 1214. La revisión no lee conversaciones anteriores ni archivos del proyecto, no modifica archivos y no ejecuta pruebas. La solicitud y el borrador se envían al modelo, y los comentarios de revisión también se envían para una revisión posterior. Una revisión posterior no se revisa de nuevo. Las llamadas ya iniciadas pueden generar uso en la cuenta.

## Privacidad y límites

El texto de la solicitud y las respuestas no se almacenan en las estadísticas. Las estadísticas de comparación se mantienen solo en memoria para un máximo de 100 combinaciones de sesión y proyecto, cada una con las últimas 100 entradas, y desaparecen cuando el complemento se cierra. Settings muestra las comparaciones de la sesión y el proyecto actuales, de 10 en 10. Las vistas de comparación de revisión en Settings no llaman a un modelo ni envían contenido de respuestas a la pantalla de configuración.

## Validar antes de usar

El complemento no califica automáticamente la calidad ni aprueba una política de despliegue. Experimenta libremente, compara resultados, valida en tareas nuevas y aprueba por proyecto antes del uso real. Es posible que las reglas de palabras clave no coincidan con la dificultad real. Las estadísticas cubren solo comparaciones completadas. La tasa de éxito usa solo las entradas que valoraste directamente. Los promedios de tokens y tiempo usan todas las comparaciones completadas, y las llamadas interrumpidas o fallidas se excluyen. Si ambas rutas producen la misma respuesta, ese resultado se reutiliza.
