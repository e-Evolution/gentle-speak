---
title: Anfitriones
parent: Español
nav_order: 6
lang: es
translation: hosts.md
---

# Anfitriones
{: .no_toc }

gentle-speak habla en cada anfitrión interactivo que ejecuta Pi por ti. Esta página los enumera, explica cómo se detecta cada uno y cómo el foco decide cuándo se habla un resultado.

1. TOC
{:toc}

---

## Anfitriones compatibles

| Anfitrión | Cómo se detecta | Fuente de foco |
|-----------|-----------------|----------------|
| Terminal TUI | una sesión raíz en la terminal interactiva | los avisos de foco de la terminal, Herdr, la app al frente, el tecleo |
| Gentle Dot | una sesión RPC raíz en el motor de Gentle Dot | ninguna: habla al instante |
| Gentle Shell Desktop (GPUI) | `GENTLE_SHELL_GPUI_INSTANCE` apunta a un archivo existente | el `workspaces.json` de la app |
| Rex | `REX_BLOCK` y `REX_SERVER` están definidas | `rex block get <bloque> --json` |
| Herdr | `HERDR_ENV=1` y `HERDR_PANE_ID` están definidas | `herdr pane get <panel>` |

La detección mira primero la sesión. Las sesiones RPC, print, JSON y las hijas delegadas nunca hablan, con una excepción: la sesión raíz de un anfitrión de la tabla. Gana la primera coincidencia, en este orden: terminal, Gentle Dot, Gentle Shell Desktop, Rex, Herdr.

Una sesión de terminal que corre dentro de Herdr conserva la comprobación de foco propia de la terminal, que ya consulta a Herdr; consulta [Uso](uso.md#foco-con-varios-paneles). Gentle Shell Desktop, Rex y Herdr usan su propia sonda cuando la sesión no es una TUI de terminal.

## Foco y espera

La voz automática y la herramienta `speak` siguen la misma regla en todos los anfitriones:

- **Con foco**: el resultado se habla al instante.
- **Sin foco**: solo se conserva el último resultado de esa sesión y se habla cuando vuelves. Se descarta al apagar la voz, pulsar detener, recargar o cerrar.
- **Desconocido**: el resultado se habla en orden y empieza con el nombre del proyecto, por ejemplo `my-project: …`. Una sonda que falla, agota el tiempo (700 ms) o no puede leer su estado cuenta como desconocida, así que la voz nunca se bloquea ni se retiene para siempre.

Gentle Dot no tiene comprobación de foco y habla al instante.

### Gentle Shell Desktop

gentle-speak lee `workspaces.json`, que está junto al `instance.json` indicado por `GENTLE_SHELL_GPUI_INSTANCE`, y busca la pestaña cuyo archivo de sesión es el de esta sesión. Ese archivo lo da el gestor de sesiones de Pi; `PI_SESSION_FILE`, si está definida, lo reemplaza. La sesión tiene foco solo cuando su pestaña es la activa del espacio de trabajo actual y, en una pestaña dividida, su panel es el enfocado. Una sesión con foco habla al instante; las demás pestañas guardan solo su última respuesta y la dicen cuando entrás a esa pestaña.

Una sesión que ninguna pestaña de un `workspaces.json` legible contiene (por ejemplo una sesión auxiliar oculta) no es una conversación que veas, así que nunca habla. Un archivo ausente, ilegible o mal formado, o una sesión sin archivo de sesión conocido, significan foco desconocido.

### Rex

gentle-speak ejecuta `rex block get <bloque> --json --server <servidor>` con los valores de `REX_BLOCK` y `REX_SERVER`, y lee la marca `focused` del bloque. Si `rex` no está instalado o su respuesta no trae la marca, el foco es desconocido.

### Herdr

gentle-speak ejecuta `herdr pane get $HERDR_PANE_ID` y lee `result.pane.focused`. `HERDR_BIN_PATH` solo se respeta como ruta absoluta a un ejecutable llamado `herdr`.

## Ajustes

Cada anfitrión tiene un interruptor en el `speak-settings.json` de la terminal; consulta [Configuración](configuracion.md#ajustes).

| Clave | Por defecto | Efecto |
|-------|-------------|--------|
| `gpuiSpeech` | `true` | `false` mantiene en silencio a Gentle Shell Desktop |
| `rexSpeech` | `true` | `false` mantiene en silencio a Rex |
| `herdrSpeech` | `true` | `false` mantiene en silencio a Herdr |

Una clave ausente cuenta como `true`. Un valor que no es booleano invalida todo el archivo de ajustes, como con cualquier otra clave. Gentle Dot tiene su propio `dotSpeech` y su propio archivo de ajustes; consulta [Gentle Dot](gentle-dot.md).

El interruptor `enabled` activa y desactiva la voz automática; las claves por anfitrión deciden si un anfitrión puede hablar en absoluto.
