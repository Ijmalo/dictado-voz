# Dictado

Dictado por voz y transcripción de audio en el navegador del ordenador, sin conexión y sin instalar nada. Es un único
archivo HTML con el modelo de voz dentro: el audio y el texto no salen del equipo.

- **Dictado en vivo**, con pausa. El texto entra donde está el cursor y se puede corregir el resto mientras tanto.
- **Archivos de audio**: MP3, WAV, M4A, AAC, OGG, OPUS, FLAC, WebM y MP4, también arrastrándolos.
- **Segunda vuelta**: repasa la grabación entera con más contexto y corrige el texto sin pisar lo cambiado a mano.
- **Audio enlazado al texto**: onda, velocidad, clic en una palabra para oírla, descarga en MP3 o WAV.
- **Editor** con títulos, listas, citas, alineación, resaltado, buscar y reemplazar.
- **Exportación** a Word, PDF, ODT, texto plano y subtítulos SRT.
- **Lista de transcripciones** con su audio, guardada en el navegador.
- **Vocabulario propio**, cuatro idiomas (español, inglés, italiano y portugués), tema claro y oscuro.

## Usarlo

Abre `dictado.html` con doble clic, en Chrome o Edge, y permite el micrófono. Atajos: `Ctrl + Espacio` dicta y para,
`F7`, `F8` y `F9` retroceden, reproducen y avanzan, `Ctrl + F` busca.

Las transcripciones viven en el navegador: si se borran sus datos de navegación, se pierden. Exporta lo importante.

## Construirlo

```
npm install
npm run construir       # crea dist/dictado.html (48 MB)
```

| Ruta | Qué es |
| --- | --- |
| `src/motor.js` | Hilo de reconocimiento (tinyasr en WebAssembly). No depende de la página |
| `src/audio.js` | Micrófono, archivos y grabaciones en memoria, a 16 kHz mono |
| `src/editor.js` | TipTap, la marca que une cada palabra con su audio y la segunda vuelta (`combinar`) |
| `src/palabras.js` | Palabras con tiempo y comparación entre pasadas |
| `src/reproductor.js` | Onda y reproducción |
| `src/exportar.js` | DOCX, ODT, PDF, TXT y SRT, sin bibliotecas |
| `src/almacen.js` | IndexedDB |
| `src/mp3.js` | Hilo que codifica MP3 |
| `src/app.js`, `index.html`, `estilos.css` | La página |
| `recursos/` | Motor y modelos, en gzip |

Para la futura versión en https (móvil) se reutiliza todo. Cambian `recurso()` en `src/app.js`, que descargaría los
modelos en vez de leerlos del HTML, y la política `connect-src` de `index.html`.

## Pruebas

```
export CHROME=/usr/bin/google-chrome
node pruebas/combinar.mjs                                    # la segunda vuelta sobre texto corregido a mano
node pruebas/navegador.mjs dictado <micrófono.wav> <salida>  # y también: archivos, editor
node pruebas/precision.mjs <carpeta es_419 de FLEURS> 10
```

Las dos primeras necesitan Playwright y abren la página en Chrome, con una grabación haciendo de micrófono.

## Detalles que conviene recordar

- Abierto con doble clic, Chrome rechaza un AudioWorklet cargado desde `blob:`; por eso va en una URL `data:`.
- Sin https ni servidor no hay aislamiento de origen, así que el motor usa un solo hilo.
- El modo de ahorro (`AHORRO` en `src/motor.js`) dio el mismo error que el normal en 40 grabaciones de FLEURS (8,1 % de
  palabras, contando como error los números escritos en cifras) y gasta menos procesador.
- La segunda vuelta mejora poco el error: en 15 frases de FLEURS dichas de cinco en cinco pasó del 13,3 % al 12,7 %. Un
  archivo abierto ya se transcribe con esa misma pasada, así que repetirla solo cambia algo con otro vocabulario o idioma.

## Terceros

`recursos/` viene de [tinyasr](https://github.com/dkaraush/tinyasr), commit
`c2e03f26442ab2e4b9e14c3919a85eede2f86d84` (Apache 2.0): `modelo.tzf` es su `en-es-it-pt.tzf`, y `motor*.wasm` su
`web/tinyasr*.wasm`, sin cambios. Incluye Silero VAD (MIT). El resto llega por npm: TipTap y ProseMirror (MIT), lamejs
(LGPL 3.0), jsdiff (BSD), Lucide (ISC), Hanken Grotesk y Literata (OFL 1.1). La página incluye los textos de las licencias.

Si se reparte la página a otras personas, la LGPL de lamejs pide que puedan reconstruirla con otra versión: hay que
darles acceso a este repositorio o quitar la exportación a MP3.
