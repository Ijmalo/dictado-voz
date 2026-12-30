# Dictado

Dictado por voz y transcripción de audio en el navegador, sin enviar nada a ningún servidor: el reconocimiento, el
texto y el audio se quedan en el aparato.

| | Para qué | Cómo |
| --- | --- | --- |
| **Archivo único** | Ordenador, sin conexión y sin instalar nada | Abre [`dictado.html`](dictado.html), pulsa el botón de descarga («Download raw file») y ábrelo con doble clic |
| **Versión web** | iPhone, iPad, Android y ordenador | <https://ijmalo.github.io/dictado-voz/> |

- **Dictado en vivo**, con pausa. El texto entra donde está el cursor y se puede corregir el resto mientras tanto.
- **Archivos de audio**: MP3, WAV, M4A, AAC, OGG, OPUS, FLAC, WebM y MP4, también arrastrándolos.
- **Segunda vuelta**: repasa la grabación entera con más contexto y corrige el texto sin pisar lo cambiado a mano.
- **Audio enlazado al texto**: onda, velocidad, clic en una palabra para oírla, descarga en MP3 o WAV.
- **Editor** con títulos, listas, citas, alineación, resaltado, buscar y reemplazar.
- **Exportación** a Word, PDF, ODT, texto plano y subtítulos SRT, o el texto y el audio juntos en un ZIP.
- **Lista de transcripciones** con su audio, guardada en el navegador.
- **Vocabulario propio**, cuatro idiomas (español, inglés, italiano y portugués), modo noche y modo día.

## Usarlo

En el ordenador, con Chrome o Edge. Atajos: `Ctrl + Espacio` dicta y para, `F7`, `F8` y `F9` retroceden, reproducen y
avanzan, `Ctrl + F` busca. En iPhone y iPad, con Safari: abre la versión web y añádela a la pantalla de inicio
(Compartir, Añadir a pantalla de inicio). Desde entonces funciona sin conexión, y Safari no borra lo guardado por
pasar días sin usarla.

Las transcripciones viven en el navegador: si se borran sus datos de navegación, se pierden. Exporta lo importante.

## Privacidad

- `dictado.html` no puede conectarse a ningún sitio: su política de seguridad lleva `connect-src 'none'`.
- La versión web solo puede hablar con su propia dirección, y solo para descargar la página, el icono y el modelo (36 MB,
  una vez). Después no necesita red. `pruebas/web.mjs` comprueba lo que recibe el servidor, y que la aplicación se abre
  y dicta con el servidor apagado.
- El corrector ortográfico, el traductor y las sugerencias del navegador están desactivados en el texto, porque algunos
  navegadores los hacen en sus servidores.

## Construirlo

```
npm install
npm run construir   # crea dist/dictado.html (48 MB) y dist/web/ (37 MB)
npm run publicar    # lo mismo, y copia el archivo único a la raíz del repositorio
```

Con cada versión, `dictado.html` va en la raíz de `main`, y el contenido de `dist/web/`, en la rama `gh-pages`. Esa
carpeta sirve igual en cualquier servidor de archivos con https, en la raíz o en una subcarpeta: no tiene nada propio de
GitHub. El servidor no ejecuta nada.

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
| `src/app.js`, `index.html`, `estilos.css` | La página, la misma para las dos versiones |
| `src/sw.js`, `manifest.webmanifest`, `icono-*.png` | Solo la versión web: abrir sin conexión y añadir a la pantalla de inicio |
| `recursos/` | Motor y modelos, en gzip |

## Pruebas

```
export CHROME=/usr/bin/google-chrome
node pruebas/combinar.mjs                                    # la segunda vuelta sobre texto corregido a mano
node pruebas/navegador.mjs dictado <micrófono.wav> <salida>  # y también: archivos, editor
node pruebas/web.mjs telefono <micrófono.wav> <salida>      # la versión web con pantalla táctil; y también: tableta
node pruebas/precision.mjs <carpeta es_419 de FLEURS> 10
```

Las de navegador y web necesitan Playwright y abren la página en Chrome, con una grabación haciendo de micrófono.

## Detalles que conviene recordar

- Abierto con doble clic, Chrome rechaza un AudioWorklet cargado desde `blob:`; por eso va en una URL `data:`.
- Sin https ni servidor no hay aislamiento de origen, así que el motor usa un solo hilo.
- El modo de ahorro (`AHORRO` en `src/motor.js`) dio el mismo error que el normal en 40 grabaciones de FLEURS (8,1 % de
  palabras, contando como error los números escritos en cifras) y gasta menos procesador.
- En Safari, el `AudioContext` se crea al pulsar y antes de pedir el micrófono; si no, puede quedarse suspendido. La
  pantalla se mantiene encendida mientras se dicta, porque iOS corta el micrófono al bloquearse.
- En pantallas táctiles el texto no se edita hasta pulsar Editar: así, tocar una palabra lleva a su audio sin que salga
  el teclado.
- La segunda vuelta mejora poco el error: en 15 frases de FLEURS dichas de cinco en cinco pasó del 13,3 % al 12,7 %. Un
  archivo abierto ya se transcribe con esa misma pasada, así que repetirla solo cambia algo con otro vocabulario o idioma.

## Terceros

`recursos/` viene de [tinyasr](https://github.com/dkaraush/tinyasr), commit
`c2e03f26442ab2e4b9e14c3919a85eede2f86d84` (Apache 2.0): `modelo.tzf` es su `en-es-it-pt.tzf`, y `motor*.wasm` su
`web/tinyasr*.wasm`, sin cambios. Incluye Silero VAD (MIT). El resto llega por npm: TipTap y ProseMirror (MIT), lamejs
(LGPL 3.0), jsdiff (BSD), Lucide (ISC), Hanken Grotesk y Literata (OFL 1.1). La página incluye los textos de las licencias.

La LGPL de lamejs pide que quien reciba la página pueda cambiar esa biblioteca: va sin comprimir en su propio bloque
(`<script id="src-mp3">`), y este repositorio permite reconstruirla con otra versión.
