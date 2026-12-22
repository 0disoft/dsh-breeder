<p align="center">
  <img src="icon.png" alt="Breeder" width="72" />
</p>

<h1 align="center">Breeder</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-breeder"><img src="https://img.shields.io/npm/v/dsh-breeder" alt="npm version" /></a>
</p>

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Breeder (`dsh-breeder`) lleva instrucciones probadas en benchmarks a DeepSeek Harness. Aplica automáticamente guías verificadas incluidas en el paquete a las conversaciones compatibles, para que aproveches el resultado de los experimentos sin ejecutarlos por tu cuenta. Solo las instrucciones que superan una evaluación independiente se incluyen en la distribución.

## Funciones principales

- **Guía integrada automática**: añade una instrucción de sistema verificada sin llamadas adicionales al modelo.
- **Sin configuración ni clave API**: funciona desde el primer momento con los valores predeterminados incluidos.
- **Control del usuario**: activa o desactiva la aplicación automática de forma global o por proyecto y elige objetivos en **Settings → Breeder**.
- **Revisión de texto opcional**: ejecuta borradores, revisión condicional o comparaciones completas a demanda con tu cuenta de DeepSeek.

## Instalación

Instala `dsh-breeder` desde npm sin clonar el repositorio ni compilar desde el código fuente.

1. **Interfaz de DeepSeek Harness**: abre **Settings → Plugins** (o el Plugin Market), añade el paquete npm `dsh-breeder`, pulsa **Install** y actívalo.
2. **CLI de Harness**:
   ```sh
   dsh plugin --profile web add dsh-breeder
   ```
3. Reinicia DeepSeek Harness y abre una sesión de proyecto.
4. Comprueba en **Settings → Breeder** que las instrucciones automáticas estén activadas.

Las instrucciones integradas, **Settings → Breeder**, `/breeder doctor` y `/breeder review` no requieren Bun. Bun solo se usa para la interfaz del administrador de flujos, `/breeder demo`/`race`/`status`/`migrate`, compilaciones desde fuente y scripts de benchmark.

## Aplicación automática

Las instrucciones automáticas están **activadas de forma predeterminada** para todos los modelos y proveedores en un proyecto abierto. Si no hay instrucciones específicas para el modelo, Breeder usa la instrucción general evaluada con DeepSeek V4.1 Flash 1214. Los resultados pueden variar en otros modelos. Las reglas se aplican en este orden.

1. Comparación en vivo o experimento enrutado activo
2. Política por modelo aprobada para el proyecto o tipo de tarea
3. Pila de estrategias aprobada para el proyecto
4. Estado de reversión conservado o variable `BREEDER_GOAL`
5. Interruptor automático (`Off` desactiva la inyección)
6. Instrucción predeterminada integrada coincidente

Para desactivarla, entra en **Settings → Breeder** y cambia **Automatically apply built-in instructions across projects** o **This project** a **Off** (aplica desde el siguiente turno). **Restore recommended settings** reactiva los valores compartidos y elimina la excepción del proyecto sin borrar aprobaciones.

## Calidad, equilibrio y economía

En **Settings → Breeder**, **Quality**, **Balanced** y **Economy** ordenan las instrucciones candidatas cuando varias coinciden con una tarea:

- **Quality**: tareas aprobadas → menor pico de tokens por tarea → tokens totales.
- **Balanced**: tareas aprobadas → tokens totales.
- **Economy**: tokens totales → tareas aprobadas.

Actualmente el paquete incluye **una sola** instrucción `general` verificada (`doc:baseline:~planning3`), así que los tres objetivos seleccionan esa misma instrucción.

## Evolución y verificación

Las instrucciones se desarrollan fuera de tus conversaciones mediante un flujo controlado:

`Generación de candidatas → Comparación base → Validación independiente → Repeticiones y control de regresiones → Selección ganadora → Revisión y empaquetado → Aplicación automática`

Las herramientas de investigación (`src/strategy.ts`, `src/tool-evolution.ts`, `src/design-study.ts`, `scripts/`) prueban diseños A/B, revisión condicional, llamadas agrupadas a herramientas y preservación del comportamiento previo. Esos candidatos son distintos de la única instrucción integrada (`doc:baseline:~planning3`). Breeder nunca hace llamadas no autorizadas, no modifica su propio código ni se reentrena en tu equipo.

## Resultados de benchmark

Instrucción integrada `doc:baseline:~planning3` (`deepseek-v4.1-flash-1214`):

> Preserve existing behavior; make the smallest change and emit minimal output.

| Métrica (18 tareas emparejadas) | Base (sin instrucción extra) | `doc:baseline:~planning3` | Cambio |
| --- | --- | --- | --- |
| Aprobadas | 18 / 18 | 18 / 18 | Mantenido |
| Tokens totales | 9,245 | 7,424 | −19.7% |
| Tiempo total | 28,451 ms | 25,476 ms | −10.5% |

**Límites**: resultados obtenidos en una evaluación interna de 18 tareas reservadas (`benchmarks/3.25.0/`) frente a la base. No es una clasificación externa ni garantiza ahorros iguales en proyectos reales. Un 100% en este conjunto pequeño no mide capacidad general de programación, y varios candidatos evaluados rindieron peor que la base.

## Revisión de texto opcional

Ejecuta revisiones puntuales con tu cuenta de DeepSeek. Los comandos que llaman al modelo requieren confirmar con `/breeder review confirm <code>` en un plazo de 2 minutos.

| Comando | Uso |
| --- | --- |
| `/breeder` | Indica abrir la gestión de flujos en **Settings → Breeder**. |
| `/breeder doctor` | Muestra el estado de la sesión y del cliente de Settings. |
| `/breeder review <request>` | Borrador, revisión independiente y una corrección si hace falta (2–3 llamadas). |
| `/breeder review --auto <request>` | Omite la revisión en transformaciones de una línea ≤300 caracteres (1–3 llamadas). |
| `/breeder review --compare <request>` | Compara revisión completa y ruta condicional sobre un borrador (2–3 llamadas). |

```text
/breeder review --auto Acorta esta frase: Guarda tu trabajo y vuelve a abrir la ventana.
```

Los comandos locales como `/breeder review --stats`, `--rate` y `cancel` no realizan llamadas al modelo. Consulta [docs/commands.md](docs/commands.md) para ver todos los comandos, incluidos `/breeder demo` y `/breeder migrate` (que devuelve un plan y una firma sin migrar de inmediato).

## Privacidad y coste

| Modo | Llamadas extra | Impacto en contexto / coste | Clave API |
| --- | --- | --- | --- |
| Instrucción integrada | 0 | Añade texto al prompt del sistema (no son 0 tokens de entrada; sin llamadas aparte) | No |
| `/breeder review` opcional | 1–3 por ejecución | Usa cuota de la cuenta DeepSeek | No (cuenta) |
| Benchmarks en vivo | Límite del script | Solo con flags de aprobación de pago | Sí (`DEEPSEEK_API_KEY`) |

Solo para `/breeder review`: límite de 4,000 caracteres con modelos de cuenta verificados como DeepSeek V4.1 Flash 1214; no lee conversaciones previas ni archivos del proyecto, no edita archivos y no ejecuta pruebas. Las estadísticas no guardan texto ni respuestas (solo en memoria, hasta 100 pares sesión/proyecto × 100 entradas, se borran al salir). El chat normal de Harness mantiene su acceso habitual a archivos.

## Documentación para desarrolladores y licencia

- Referencia completa de comandos: [docs/commands.md](docs/commands.md)
- Compilación desde fuente (`bun install --frozen-lockfile`, `bun run pack:plugin`), scripts sin conexión y benchmarks: [docs/development.md](docs/development.md)
- Licencia: no especificada (no existen archivo `LICENSE` ni campo `license` en `package.json`).
