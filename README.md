# Dictado

Dictado por voz en español que funciona en el navegador del ordenador, sin conexión y sin instalar nada. Es un único
archivo HTML con el modelo de voz dentro: el audio y el texto no salen del equipo.

- Texto en vivo desde el micrófono
- Transcripción de archivos: MP3, WAV, M4A, AAC, OGG, OPUS, FLAC, WebM y MP4 (también arrastrándolos a la página)
- Edición a mano, copiar, y copia de seguridad del texto en el navegador
- Descarga en texto plano, PDF, Word y ODT

## Usarlo

Abre `dictado.html` con doble clic, en Chrome o Edge, y permite el micrófono. `Ctrl + Espacio` empieza y para.

## Construirlo

```
node construir.mjs      # crea dist/dictado.html (47 MB); no necesita instalar dependencias
```

| Ruta | Qué es |
| --- | --- |
| `src/motor.js` | Hilo de reconocimiento (tinyasr en WebAssembly). No depende de la página |
| `src/audio.js` | Micrófono y archivos, a 16 kHz mono |
| `src/exportar.js` | TXT, PDF, DOCX y ODT, sin bibliotecas |
| `src/app.js`, `index.html`, `estilos.css` | La página |
| `recursos/` | Motor y modelos, en gzip |

Para la futura versión en https (móvil) se reutiliza todo. Cambian `recurso()` en `src/app.js`, que descargaría los
modelos en vez de leerlos del HTML, y la política `connect-src` de `index.html`.

## Pruebas

```
node pruebas/precision.mjs <carpeta es_419 de FLEURS> 10
CHROME=/usr/bin/google-chrome node pruebas/navegador.mjs <micrófono.wav> <carpeta de salida> [audios…]
```

La segunda necesita Playwright y abre el HTML por `file://`, con una grabación haciendo de micrófono.

## Detalles que conviene recordar

- Abierto con doble clic, Chrome rechaza un AudioWorklet cargado desde `blob:`; por eso va en una URL `data:`.
- Sin https ni servidor no hay aislamiento de origen, así que el motor usa un solo hilo.
- El modo de ahorro (`AHORRO` en `src/motor.js`) dio el mismo error que el normal en 40 grabaciones de FLEURS (8,1 % de
  palabras, contando como error los números escritos en cifras) y gasta menos procesador.

## Terceros

`recursos/` viene de [tinyasr](https://github.com/dkaraush/tinyasr), commit
`c2e03f26442ab2e4b9e14c3919a85eede2f86d84` (Apache 2.0): `modelo.tzf` es su `en-es-it-pt.tzf`, y `motor*.wasm` su
`web/tinyasr*.wasm`, sin cambios. Incluye Silero VAD (MIT). Los textos están en `licencias/`.
