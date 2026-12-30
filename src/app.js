// La página: une el motor, el audio y la exportación.

const IDIOMA = "es";
const CLAVE = "dictado.texto";  // copia de seguridad del texto en este navegador
const $ = id => document.getElementById(id);

// Dónde están el motor y los modelos: incrustados al final de este mismo HTML, en base64. La versión publicada en
// https solo tendrá que cambiar esta función para descargarlos (el motor también acepta ArrayBuffer).
function recurso(nombre) {
  const el = $("r-" + nombre), datos = el.textContent;
  el.remove();
  return datos;
}

// ---- Estado: cargando, listo, abriendo, dictando, cerrando, transcribiendo o roto ----

let estado = "cargando";
let micro = null;
let nombre = "";        // nombre de los archivos descargados
let borrado = null;     // texto recién borrado, por si hay que deshacer
let base = "";          // texto que ya había al empezar
let firmes = [];        // palabras definitivas de esta grabación
let segundos = 0;

function avisar(texto, error = false) {
  $("estado").textContent = texto;
  $("estado").classList.toggle("error", error);
}

function cambiar(nuevo) {
  estado = nuevo;
  const escribiendo = ["dictando", "cerrando", "transcribiendo"].includes(estado);
  document.body.classList.toggle("dictando", estado === "dictando");
  $("dictar").disabled = !["listo", "dictando"].includes(estado);
  $("dictar").querySelector("span").textContent = estado === "dictando" ? "Parar" : "Dictar";
  $("abrir").disabled = !["listo", "transcribiendo"].includes(estado);
  $("abrir").textContent = estado === "transcribiendo" ? "Cancelar" : "Abrir audio…";
  $("nivel").hidden = estado !== "dictando";
  $("avance").hidden = estado !== "transcribiendo";
  $("texto").hidden = escribiendo;
  $("vivo").hidden = !escribiendo;
  botonesDeTexto();
}

function botonesDeTexto() {
  const util = !$("texto").hidden && $("texto").value.trim() !== "";
  $("copiar").disabled = !util;
  document.querySelectorAll("[data-formato]").forEach(b => b.disabled = !util);
  $("borrar").textContent = borrado !== null ? "Deshacer borrado" : "Borrar";
  $("borrar").disabled = $("texto").hidden || (!util && borrado === null);
}

// ---- Texto ----

function unirPalabras(ps) {
  let t = "";
  for (const p of ps) {
    if (p.text.startsWith("\n")) t = t.trimEnd() + p.text;
    else t += (t && !t.endsWith("\n") && !p.join ? " " : "") + p.text;
  }
  return t;
}

// Lo nuevo sigue en la misma línea si la frase anterior quedó a medias, y si no empieza párrafo.
function separador(antes) {
  if (!antes || /\s$/.test(antes)) return "";
  return /[.!?…:"»”)]$/.test(antes) && !antes.endsWith("...") ? "\n\n" : " ";
}

function guardar(texto) {
  try { localStorage.setItem(CLAVE, texto); } catch { /* sin almacenamiento: no hay copia de seguridad */ }
}

function empezarEscritura() {
  borrado = null;
  base = $("texto").value;
  base += separador(base);
  firmes = [];
  $("base").textContent = base;
  $("firme").textContent = $("provisional").textContent = "";
}

function pintar(eventos) {
  const vivo = $("vivo");
  const alFinal = vivo.scrollTop + vivo.clientHeight >= vivo.scrollHeight - 60;
  for (const e of eventos) {
    if (e.type === "commit") firmes.push(...e.words);
    else if (e.type === "replace") firmes = e.words;
    if (e.type === "commit" || e.type === "replace") {
      $("firme").textContent = unirPalabras(firmes);
      $("provisional").textContent = "";
      guardar(base + $("firme").textContent);
    } else if (e.type === "partial") {
      const t = unirPalabras([...e.open, ...e.tail]);
      $("provisional").textContent = (t && firmes.length ? " " : "") + t;
    }
  }
  if (alFinal) vivo.scrollTop = vivo.scrollHeight;
}

// Pasa lo escrito a la caja editable.
function acabarEscritura() {
  const nuevo = unirPalabras(firmes);
  const texto = $("texto");
  texto.value = nuevo ? base + nuevo : base.trimEnd();
  guardar(texto.value);
  cambiar("listo");
  texto.scrollTop = texto.scrollHeight;
  return nuevo !== "";
}

// ---- Motor ----

let motor, alAcabarArchivo;

function arrancar() {
  const url = URL.createObjectURL(new Blob([$("src-motor").textContent], { type: "text/javascript" }));
  motor = new Worker(url);
  motor.onmessage = ({ data: m }) => {
    if (m.tipo === "listo") { cambiar("listo"); avisar("Listo. Todo se hace en este ordenador, sin conexión."); }
    else if (m.tipo === "eventos") pintar(m.ev);
    else if (m.tipo === "parado") avisar(acabarEscritura() ? "Ya puedes corregir el texto." : "No he oído ninguna palabra. Acércate al micrófono y prueba otra vez.");
    else if (m.tipo === "avance") $("avance").value = m.hecho;
    else if (m.tipo === "archivohecho") alAcabarArchivo(m);
    else if (m.tipo === "error") falloDelMotor(m.texto);
  };
  motor.onerror = e => falloDelMotor(e.message || "no se pudo iniciar");
  motor.postMessage({
    tipo: "iniciar", idioma: IDIOMA,
    motores: [recurso("motor-relaxed.wasm"), recurso("motor.wasm")],
    modelo: recurso("modelo.tzf"), vad: recurso("silero_vad.onnx"), parrafos: recurso("tinypar.tpar"),
  });
}

function falloDelMotor(motivo) {
  soltarMicro();
  if (!$("vivo").hidden) acabarEscritura();
  cambiar("roto");
  avisar(`El reconocimiento de voz ha fallado (${motivo}). Tu texto está guardado: recarga la página para seguir.`, true);
}

// ---- Dictado ----

function soltarMicro() { micro?.cerrar(); micro = null; }

const FALLOS_MICRO = {
  NotAllowedError: "El navegador no tiene permiso para usar el micrófono. Permítelo en el icono junto a la dirección. Si ya lo está, mira en Windows: Configuración > Privacidad y seguridad > Micrófono.",
  NotFoundError: "No encuentro ningún micrófono conectado.",
  NotReadableError: "No puedo abrir el micrófono. Puede que lo esté usando otro programa.",
  NotSupportedError: "Este navegador no deja usar el micrófono en esta página. Prueba con Edge o Chrome.",
};

async function dictar() {
  if (estado === "dictando") return parar();
  if (estado !== "listo") return;
  cambiar("abriendo");
  avisar("Abriendo el micrófono… Si el navegador pide permiso, acéptalo.");
  let pico = 0, oidos = 0, tratado = false;
  const recibir = x => {
    if (estado !== "dictando") return;
    const p = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    dibujarNivel(p);
    pico = Math.max(pico, p);
    segundos += x.length / 16000;
    oidos += x.length / 16000;
    // Dos segundos de silencio absoluto: hay equipos que solo dan sonido con el tratamiento de voz del navegador.
    if (oidos >= 2 && pico < 0.001) {
      if (!tratado) { tratado = true; oidos = 0; reabrir(); }
      else avisar(`No llega sonido de «${micro.nombre || "el micrófono"}». Mira si está silenciado o si es el micrófono correcto.`, true);
    } else avisar(`Escuchando  ${reloj(segundos)}`);
    motor.postMessage({ tipo: "audio", x }, [x.buffer]);
  };
  const cortado = () => { if (estado === "dictando") parar(); };
  const reabrir = async () => {
    soltarMicro();
    try {
      const m = await abrirMicrofono(recibir, cortado, true);
      if (estado === "dictando") micro = m; else m.cerrar();
    } catch (e) { if (estado === "dictando") { parar(); } }
  };
  try {
    micro = await abrirMicrofono(recibir, cortado);
  } catch (e) {
    cambiar("listo");
    return avisar(FALLOS_MICRO[e.name] || `No puedo abrir el micrófono (${e.message || e.name}).`, true);
  }
  segundos = 0;
  nombre ||= "dictado " + fecha();
  empezarEscritura();
  niveles.fill(0);
  motor.postMessage({ tipo: "empezar" });
  cambiar("dictando");
  avisar("Escuchando  0:00");
}

function parar() {
  soltarMicro();
  cambiar("cerrando");
  avisar("Terminando el texto…");
  motor.postMessage({ tipo: "parar" });
}

const reloj = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// Los últimos segundos de volumen, para ver de un vistazo que el micrófono oye.
const niveles = new Float32Array(30);
function dibujarNivel(p) {
  niveles.copyWithin(0, 1);
  niveles[niveles.length - 1] = p;
  const c = $("nivel"), escala = devicePixelRatio || 1;
  const an = c.width = c.clientWidth * escala, al = c.height = c.clientHeight * escala;
  const g = c.getContext("2d"), paso = an / niveles.length;
  g.fillStyle = getComputedStyle(c).color;
  niveles.forEach((v, i) => {
    const db = Math.max(0, 1 + 20 * Math.log10(v + 1e-6) / 55), h = Math.max(2 * escala, db * al);
    g.fillRect(i * paso, (al - h) / 2, paso * 0.55, h);
  });
}

// ---- Archivos de audio ----

async function transcribir(archivos) {
  if (estado !== "listo") return;
  const fallos = [];
  let hechos = 0, cancelado = false;
  for (const [i, a] of archivos.entries()) {
    const cual = archivos.length > 1 ? `${a.name} (${i + 1} de ${archivos.length})` : a.name;
    cambiar("abriendo");
    avisar(`Leyendo ${cual}…`);
    let x;
    try { x = await leerArchivo(a); } catch { fallos.push(a.name); continue; }
    if (!$("texto").value.trim()) nombre = a.name.replace(/\.[^.]+$/, "");
    empezarEscritura();
    $("avance").value = 0;
    cambiar("transcribiendo");
    avisar(`Transcribiendo ${cual}, ${reloj(x.length / 16000)}`);
    const fin = await new Promise(r => { alAcabarArchivo = r; motor.postMessage({ tipo: "archivo", x }, [x.buffer]); });
    if (acabarEscritura()) hechos++;
    if (fin.cancelado) { cancelado = true; break; }
  }
  cambiar("listo");
  if (fallos.length) avisar(`No puedo leer ${fallos.join(", ")}. Admito MP3, WAV, M4A, AAC, OGG, OPUS, FLAC, WebM y MP4.`, true);
  else if (cancelado) avisar("Cancelado. He dejado lo que ya estaba transcrito.");
  else avisar(hechos ? "Transcripción terminada. Ya puedes corregir el texto." : "No he encontrado voz en el audio.");
}

// ---- Copiar, borrar y descargar ----

async function copiar() {
  const t = $("texto");
  try { await navigator.clipboard.writeText(t.value); }
  catch { t.select(); document.execCommand("copy"); }
  $("copiar").textContent = "Copiado";
  setTimeout(() => $("copiar").textContent = "Copiar", 1500);
}

function borrar() {
  const t = $("texto");
  if (borrado !== null) { t.value = borrado; borrado = null; }
  else { borrado = t.value; t.value = ""; nombre = ""; }
  guardar(t.value);
  botonesDeTexto();
}

function fecha() {
  const d = new Date(), dos = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}.${dos(d.getMinutes())}`;
}

function descargar(formato) {
  const texto = $("texto").value;
  const titulo = nombre || "dictado " + fecha();
  const hacer = { txt: aTxt, pdf: t => aPdf(t, titulo), docx: aDocx, odt: aOdt }[formato];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(hacer(texto));
  a.download = `${titulo}.${formato}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  const fuera = formato === "pdf" ? fueraDelPdf(texto) : [];
  if (fuera.length) avisar(`El PDF no puede escribir estos caracteres y ha puesto «?»: ${fuera.join(" ")}  En Word y ODT salen bien.`, true);
  else avisar(`Descargado: ${a.download}`);
}

// ---- Botones y teclas ----

$("dictar").onclick = dictar;
$("abrir").onclick = () => estado === "transcribiendo" ? motor.postMessage({ tipo: "cancelar" }) : $("archivo").click();
$("archivo").onchange = () => { const l = [...$("archivo").files]; $("archivo").value = ""; if (l.length) transcribir(l); };
$("copiar").onclick = copiar;
$("borrar").onclick = borrar;
document.querySelectorAll("[data-formato]").forEach(b => b.onclick = () => descargar(b.dataset.formato));
$("licencias").onclick = () => $("dlg-licencias").showModal();
$("texto").oninput = () => { borrado = null; guardar($("texto").value); botonesDeTexto(); };

addEventListener("keydown", e => {
  if (e.ctrlKey && e.code === "Space" && !e.repeat) { e.preventDefault(); dictar(); }
});
addEventListener("dragover", e => { e.preventDefault(); document.body.classList.toggle("soltar", estado === "listo"); });
addEventListener("dragleave", e => { if (!e.relatedTarget) document.body.classList.remove("soltar"); });
addEventListener("drop", e => {
  e.preventDefault();
  document.body.classList.remove("soltar");
  if (e.dataTransfer.files.length) transcribir([...e.dataTransfer.files]);
});
addEventListener("beforeunload", e => { if (!$("vivo").hidden) e.preventDefault(); });

try { $("texto").value = localStorage.getItem(CLAVE) || ""; } catch { /* sin almacenamiento */ }
// Los modelos van detrás de este código en el HTML: se espera a tenerlos, con la página ya pintada.
addEventListener("DOMContentLoaded", () => requestAnimationFrame(() => setTimeout(arrancar)));
