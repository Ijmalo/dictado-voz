// La página: une el motor, el audio, el editor, el almacén y la exportación.
import { HZ, Grabacion, abrirMicrofono, leerArchivo, sesionDeAudio } from "./audio.js";
import { convertir, palabraEn, unir } from "./palabras.js";
import { crearEditor } from "./editor.js";
import { crearReproductor, reloj } from "./reproductor.js";
import { aDocx, aOdt, aPdf, aSrt, aTxt, fueraDelPdf, zip } from "./exportar.js";
import * as almacen from "./almacen.js";

const $ = id => document.getElementById(id);
const todos = s => document.querySelectorAll(s);
const icono = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const nuevoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// Pantalla táctil sin ratón: el teclado tapa media pantalla, así que solo se edita después de pulsar Editar, y tocar una
// palabra lleva al audio.
const TACTIL = matchMedia("(hover: none) and (pointer: coarse)").matches;
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
const INSTALADA = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
const WEB = window.RECURSOS;  // solo en la versión publicada: nombre -> [dirección, bytes]

// Dónde están el motor y los modelos. En el archivo suelto, al final del mismo HTML y en base64. En la versión publicada
// se descargan la primera vez y se quedan en el navegador.
async function recurso(nombre) {
  if (!WEB) {
    const el = $("r-" + nombre), datos = el.textContent;
    el.remove();
    return datos;
  }
  const [url] = WEB[nombre];
  const guardados = await window.caches?.open("dictado-recursos").catch(() => null);
  const antes = await guardados?.match(url);
  if (antes) { bajados += WEB[nombre][1]; return antes.arrayBuffer(); }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} al descargar ${url}`);
  const partes = [], lector = r.body.getReader();
  for (let p; !(p = await lector.read()).done;) {
    partes.push(p.value);
    bajados += p.value.length;
    contarDescarga();
  }
  const datos = await new Blob(partes).arrayBuffer();
  await guardados?.put(url, new Response(datos)).catch(() => {});  // sin sitio: se volverá a descargar
  return datos;
}
let bajados = 0;
function contarDescarga() {
  const total = Object.values(WEB).reduce((s, r) => s + r[1], 0);
  if (estado === "cargando") $("estado").textContent = `Descargando el modelo de voz, solo esta vez… ${Math.min(100, Math.round(100 * bajados / total))} %`;
}

function hiloDe(id) {
  return new Worker(URL.createObjectURL(new Blob([$(id).textContent], { type: "text/javascript" })));
}

// ---- Ajustes ----

const ajustes = { idioma: "es", micro: "", vocabulario: [], vuelta: true, modo: "dark", velocidad: 1, lista: true, juntos: { texto: "docx", audio: "mp3" } };
try { Object.assign(ajustes, JSON.parse(localStorage.getItem("dictado.ajustes"))); } catch { /* los de fábrica */ }
function guardarAjustes() {
  try { localStorage.setItem("dictado.ajustes", JSON.stringify(ajustes)); } catch { /* duran lo que la página */ }
}
const paraElMotor = () => ({ idioma: ajustes.idioma, vocabulario: ajustes.vocabulario });

// ---- Estado ----

// cargando, listo, abriendo (micrófono o archivo), dictando, cerrando (última frase), transcribiendo (un archivo o la
// segunda vuelta) o roto
let estado = "cargando";
let ficha = null;       // la transcripción abierta, como en la lista
let clips = [];         // sus grabaciones
let clip = null;        // la elegida
const grabaciones = new Map();  // id de clip -> Grabacion ya leída

const libre = () => estado === "listo" || estado === "cargando" || estado === "roto";

function cambiar(nuevo) {
  estado = nuevo;
  const dictando = estado === "dictando";
  document.body.classList.toggle("dictando", dictando);
  $("dictar").disabled = !["listo", "dictando"].includes(estado) && !(estado === "transcribiendo" && tarea?.vuelta);
  $("dictar").innerHTML = dictando ? icono("square") + "<span>Parar</span>" : icono("mic") + "<span>Dictar</span>";
  $("pausar").hidden = !dictando;
  $("abrir").hidden = dictando || estado === "cerrando";
  $("abrir").disabled = estado !== "listo";
  $("tarea").hidden = estado !== "transcribiendo";
  $("estado").textContent = { cargando: "Cargando el modelo de voz…", abriendo: "Abriendo…", cerrando: "Terminando el texto…" }[estado] || "";
  pintarClips();
}

// accion: {texto, hacer}, un botón dentro del aviso
function avisar(texto, error = false, accion = null) {
  const a = document.createElement("div");
  a.className = "aviso" + (error ? " error" : "");
  a.append(Object.assign(document.createElement("span"), { textContent: texto }));
  if (accion) {
    const b = Object.assign(document.createElement("button"), { className: "accion", textContent: accion.texto });
    b.onclick = () => { a.remove(); accion.hacer(); };
    a.append(b);
  }
  const x = Object.assign(document.createElement("button"), { className: "icono", innerHTML: icono("x"), title: "Cerrar" });
  x.onclick = () => a.remove();
  a.append(x);
  $("avisos").append(a);
  while ($("avisos").children.length > 3) $("avisos").firstChild.remove();
  setTimeout(() => a.remove(), accion ? 60000 : error ? 14000 : 8000);
}

function confirmar(titulo, texto, si) {
  $("conf-titulo").textContent = titulo;
  $("conf-texto").textContent = texto;
  $("conf-si").textContent = si;
  const d = $("dlg-confirmar");
  d.returnValue = "no";
  d.showModal();
  return new Promise(r => { d.onclose = () => r(d.returnValue === "si"); });
}

// ---- Editor ----

const ed = crearEditor({
  elemento: $("editor"),
  vacio: TACTIL ? "Pulsa Dictar y habla, abre un archivo de audio o pulsa Editar para escribir." : undefined,
  alCambiar: () => { guardarPronto(); contarPalabras(); },
  alSeleccionar: () => queueMicrotask(pintarBarra),
  alPulsarPalabra(id) {
    const c = clips.find(k => id.startsWith(k.id + ":"));
    if (!c || !libre()) return;
    const p = palabraDe(c, id);
    if (p) elegir(c).then(() => sonido.saltar(p.a));
  },
});
const palabraDe = (c, id) => {
  const i = +id?.slice(c.id.length + 1);
  return id?.startsWith(c.id + ":") ? c.palabras.find(p => p.i === i) || c.viejas?.find(p => p.i === i) : null;
};

const ordenes = {
  undo: c => c.undo(), redo: c => c.redo(), bold: c => c.toggleBold(), italic: c => c.toggleItalic(), underline: c => c.toggleUnderline(),
  strike: c => c.toggleStrike(), highlight: c => c.toggleHighlight(), bulletList: c => c.toggleBulletList(), orderedList: c => c.toggleOrderedList(),
  blockquote: c => c.toggleBlockquote(),
  limpiar: c => ["bold", "italic", "underline", "strike", "highlight"].reduce((k, m) => k.unsetMark(m), c).clearNodes().unsetTextAlign(),
};
const cadena = () => ed.editor.chain().focus();
todos("[data-orden]").forEach(b => { b.onclick = () => ordenes[b.dataset.orden](cadena()).run(); });
todos("[data-alinear]").forEach(b => { b.onclick = () => cadena().setTextAlign(b.dataset.alinear).run(); });
todos("#barra button").forEach(b => { b.onmousedown = e => e.preventDefault(); b.setAttribute("aria-label", b.title); });
$("estilo").onchange = () => {
  const nivel = +$("estilo").value;
  (nivel ? cadena().setHeading({ level: nivel }) : cadena().setParagraph()).run();
};

function pintarBarra() {
  const e = ed.editor;
  todos("[data-orden]").forEach(b => {
    const o = b.dataset.orden;
    if (o === "undo" || o === "redo") b.disabled = !e.can()[o]();
    else if (o !== "limpiar") { b.classList.toggle("puesto", e.isActive(o)); b.setAttribute("aria-pressed", e.isActive(o)); }
  });
  todos("[data-alinear]").forEach(b => {
    const si = e.isActive({ textAlign: b.dataset.alinear }) || b.dataset.alinear === "left" && !["center", "right", "justify"].some(a => e.isActive({ textAlign: a }));
    b.classList.toggle("puesto", si);
  });
  $("estilo").value = [1, 2, 3].find(n => e.isActive("heading", { level: n })) || 0;
}

function contarPalabras() {
  const n = ed.editor.storage.characterCount.words();
  $("palabras").textContent = n ? `${n.toLocaleString("es")} ${n === 1 ? "palabra" : "palabras"}` : "";
  $("copiar").disabled = $("exportar").disabled = ed.vacio();
}

function editar(si) {
  ed.editor.setEditable(si, false);
  document.body.classList.toggle("leyendo", !si);
  $("editar").innerHTML = si ? icono("check") + "<span>Hecho</span>" : icono("pencil") + "<span>Editar</span>";
  if (si && TACTIL) ed.editor.commands.focus();
  else if (TACTIL) document.activeElement?.blur();
}
$("editar").hidden = !TACTIL;
$("editar").onclick = () => editar(!ed.editor.isEditable);

// Pulsar en el hueco de debajo del texto lleva el cursor al final.
$("papel").onclick = e => { if (ed.editor.isEditable && e.target === $("papel") || e.target === $("editor")) ed.editor.commands.focus("end"); };

// Mantiene a la vista lo que se dicta o lo que suena, sin pelearse con quien esté leyendo otra parte.
function acompanar(donde, soloSiCerca) {
  if (!donde) return;
  const c = $("papel").getBoundingClientRect();
  const fuera = donde.bottom > c.bottom - 50 ? donde.bottom - c.bottom + 90 : donde.top < c.top + 20 ? donde.top - c.top - 60 : 0;
  if (fuera && !(soloSiCerca && Math.abs(fuera) > c.height * 0.6)) $("papel").scrollTop += fuera;
}

// ---- Guardar y abrir transcripciones ----

let temporizador = 0, sinGuardar = false, sinAlmacen = false;

function falloAlGuardar(e) {
  $("guardado").textContent = "Sin guardar";
  if (!sinAlmacen) avisar(`No puedo guardar en este navegador (${e?.name || e}). Exporta el texto antes de cerrar.`, true);
  sinAlmacen = true;
}

function guardarPronto() {
  if (!ficha) return;
  sinGuardar = true;
  $("guardado").textContent = "Guardando…";
  clearTimeout(temporizador);
  temporizador = setTimeout(guardarYa, 700);
}

async function guardarYa() {
  clearTimeout(temporizador);
  if (!sinGuardar) return;
  sinGuardar = false;
  const texto = ed.texto();
  const nueva = !fichas.some(f => f.id === ficha.id);
  if (nueva && !texto.trim() && !clips.length && !ficha.titulo) { $("guardado").textContent = ""; return; }
  if (!ficha.tituloPropio) {
    const linea = texto.trim().split("\n")[0];
    const corto = linea.split(/\s+/).slice(0, 7).join(" ");
    ficha.titulo = corto.length < linea.length ? corto.replace(/[\s.,;:]+$/, "") + "…" : corto.replace(/\.$/, "");
    if (document.activeElement !== $("titulo")) $("titulo").value = ficha.titulo;
  }
  ficha.cambiado = Date.now();
  ficha.segundos = clips.reduce((s, c) => s + c.segundos, 0);
  ficha.extracto = texto.slice(0, 2000);
  if (nueva) fichas.unshift(ficha);
  try {
    await almacen.guardar({ ...ficha }, { id: ficha.id, contenido: ed.json(), clips });
    if (!sinGuardar) $("guardado").textContent = "Guardado";
  } catch (e) { falloAlGuardar(e); }
  pintarLista();
}

let fichas = [];

function nueva() {
  ficha = { id: nuevoId(), titulo: "", tituloPropio: false, creado: Date.now(), cambiado: Date.now(), segundos: 0, extracto: "" };
  mostrar(null, []);
}

function mostrar(contenido, suyos) {
  clips = suyos;
  clip = null;
  grabaciones.clear();
  sonido.poner(null);
  ed.abrir(contenido);
  $("titulo").value = ficha.titulo;
  $("guardado").textContent = "";
  $("papel").scrollTop = 0;
  contarPalabras();
  pintarLista();
  pintarClips();
  if (clips.length) elegir(clips[0]);
  if (TACTIL) editar(false);
}

async function abrir(f) {
  if (f.id === ficha?.id) return;
  if (!libre()) return avisar("Para el dictado o espera a que termine la transcripción antes de cambiar.");
  await guardarYa();
  const d = await almacen.leer(f.id);
  ficha = f;
  mostrar(d?.contenido, d?.clips || []);
  if (estrecha()) verLista(false);
}

async function eliminar(f) {
  if (f.id === ficha.id && !libre()) return avisar("Espera a que termine la transcripción.");
  if (!await confirmar("Eliminar transcripción", `Se borrarán el texto y las grabaciones de «${f.titulo || "Sin título"}». No se puede deshacer.`, "Eliminar")) return;
  const d = await almacen.leer(f.id);
  fichas = fichas.filter(x => x.id !== f.id);
  if (f.id === ficha.id) { clearTimeout(temporizador); sinGuardar = false; }
  await almacen.borrar(f.id, (d?.clips || []).map(c => c.id));
  if (f.id === ficha.id) nueva(); else pintarLista();
}

const sinTildes = t => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function pintarLista() {
  const busca = sinTildes($("filtro").value.trim());
  const visibles = fichas.filter(f => !busca || sinTildes(f.titulo + " " + f.extracto).includes(busca)).sort((a, b) => b.cambiado - a.cambiado);
  const hoy = new Date().setHours(0, 0, 0, 0), dia = 864e5;
  const grupo = t => t >= hoy ? "Hoy" : t >= hoy - dia ? "Ayer" : t >= hoy - 7 * dia ? "Esta semana" : "Antes";
  const lista = $("lista"), alto = lista.scrollTop;
  lista.replaceChildren();
  let g = "";
  for (const f of visibles) {
    if (grupo(f.cambiado) !== g) lista.append(Object.assign(document.createElement("h2"), { textContent: g = grupo(f.cambiado) }));
    const fila = document.createElement("div");
    fila.className = "ficha" + (f.id === ficha?.id ? " actual" : "");
    const b = document.createElement("button"), t = new Date(f.cambiado);
    const cuando = f.cambiado >= hoy ? t.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }) : t.toLocaleDateString("es", { day: "numeric", month: "short", year: t.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
    b.append(Object.assign(document.createElement("span"), { textContent: f.titulo || "Sin título" }),
      Object.assign(document.createElement("small"), { textContent: cuando + (f.segundos >= 1 ? `  ·  ${reloj(f.segundos)} de audio` : "") }));
    b.onclick = () => abrir(f);
    if (f.id === ficha?.id) b.setAttribute("aria-current", "true");
    const x = Object.assign(document.createElement("button"), { className: "icono", innerHTML: icono("trash-2"), title: "Eliminar" });
    x.setAttribute("aria-label", "Eliminar " + (f.titulo || "Sin título"));
    x.onclick = () => eliminar(f);
    fila.append(b, x);
    lista.append(fila);
  }
  if (!visibles.length) lista.append(Object.assign(document.createElement("p"), { textContent: busca ? "No hay ninguna que lo contenga." : "Aquí aparecerán tus transcripciones." }));
  lista.scrollTop = alto;
}

$("nueva").onclick = async () => {
  if (!libre()) return avisar("Para el dictado o espera a que termine la transcripción antes de empezar otra.");
  await guardarYa();
  nueva();
  if (!TACTIL) ed.editor.commands.focus();
  else if (estrecha()) verLista(false);
};
$("filtro").oninput = pintarLista;
$("titulo").oninput = () => { ficha.titulo = $("titulo").value.trim(); ficha.tituloPropio = ficha.titulo !== ""; guardarPronto(); };
$("titulo").onkeydown = e => { if (e.key === "Enter") ed.editor.commands.focus(); };

const estrecha = () => matchMedia("(max-width: 860px)").matches;
function verLista(si) {
  if (!estrecha()) { ajustes.lista = si; guardarAjustes(); }
  document.body.classList.toggle("sin-lista", !si);
  $("mostrar").hidden = si;
}
$("ocultar").onclick = () => verLista(false);
$("mostrar").onclick = () => verLista(true);
$("velo").onclick = () => verLista(false);

// ---- Grabaciones ----

const sonido = crearReproductor({
  lienzo: $("onda"),
  rotulo: $("rotulo"),
  textoEn(t) {
    const p = clip && palabraEn(clip.palabras, t), i = p ? clip.palabras.indexOf(p) : -1;
    return i < 0 ? "" : unir(clip.palabras.slice(Math.max(0, i - 2), i + 4));
  },
  alAvanzar(t) {
    $("tiempo").textContent = reloj(t);
    const p = clip && palabraEn(clip.palabras, t);
    const donde = ed.suena(p && (sonido.sonando || t > 0) ? `${clip.id}:${p.i}` : null);
    if (sonido.sonando) acompanar(donde, false);
  },
  alCambiar() {
    $("reproducir").innerHTML = icono(sonido.sonando ? "pause" : "play");
    $("reproducir").setAttribute("aria-label", sonido.sonando ? "Pausar" : "Reproducir");
  },
});
// construir.mjs busca los iconos por llamadas con el nombre escrito: icono("pause") icono("play")

async function elegir(c) {
  if (clip === c && grabaciones.has(c.id)) return;
  clip = c;
  if (!grabaciones.has(c.id)) {
    try { grabaciones.set(c.id, Grabacion.deTrozos(await almacen.leerAudio(c.id) || [])); }
    catch (e) { return avisar(`No puedo leer el audio de «${c.nombre}» (${e?.name || e}).`, true); }
    if (clip !== c) return;
    c.segundos = grabaciones.get(c.id).segundos;
  }
  sonido.poner(grabaciones.get(c.id), false);
  ed.suena(null);
  $("tiempo").textContent = "0:00";
  pintarClips();
}

function pintarClips() {
  const enVivo = estado === "dictando" || estado === "cerrando", ocupado = !libre();
  $("clips").hidden = !clips.length;
  $("sonido").hidden = !clip;
  $("total").textContent = reloj(clip?.segundos || 0);
  $("pestanas").replaceChildren(...clips.map(c => {
    const b = document.createElement("button");
    b.role = "tab";
    b.setAttribute("aria-selected", c === clip);
    b.innerHTML = c.archivo ? icono("file-audio") : icono("mic");
    b.append(Object.assign(document.createElement("span"), { textContent: c.nombre }));
    if (!(enVivo && c === clip)) b.append(Object.assign(document.createElement("small"), { textContent: reloj(c.segundos) }));
    b.disabled = ocupado && c !== clip;
    b.title = c.nombre;
    b.onclick = () => elegir(c);
    return b;
  }));
  $("acciones").hidden = ocupado || !clip;
  $("vuelta").classList.toggle("hecha", !!clip?.vuelta);
  $("vuelta").disabled = estado !== "listo";
  $("vuelta").innerHTML = clip?.vuelta ? icono("check") + "<span>Repetir segunda vuelta</span>" : icono("sparkles") + "<span>Segunda vuelta</span>";
}

function crearClip(datos) {
  const c = { id: nuevoId(), creado: Date.now(), idioma: ajustes.idioma, segundos: 0, vuelta: false, siguiente: 0, palabras: [], viejas: [], ...datos };
  clips.push(c);
  clip = c;
  return c;
}

const guardarTrozo = c => (n, trozo) => almacen.guardarAudio(c.id, n, trozo).catch(falloAlGuardar);

$("reproducir").onclick = () => sonido.alternar();
$("atras").onclick = () => sonido.saltar(sonido.tiempo - 3);
$("adelante").onclick = () => sonido.saltar(sonido.tiempo + 3);
$("velocidad").onchange = () => { ajustes.velocidad = +$("velocidad").value; sonido.velocidad(ajustes.velocidad); guardarAjustes(); };

$("borrar-clip").onclick = async () => {
  const c = clip;
  if (!await confirmar("Eliminar grabación", `Se borrará el audio de «${c.nombre}». El texto se queda como está. No se puede deshacer.`, "Eliminar")) return;
  clips = clips.filter(k => k !== c);
  grabaciones.delete(c.id);
  clip = null;
  sonido.poner(null);
  ed.suena(null);
  pintarClips();
  sinGuardar = true;
  await guardarYa();
  await almacen.borrarAudio(c.id).catch(falloAlGuardar);
  if (clips.length) elegir(clips.at(-1));
};

// ---- Motor ----

let motor;
let tarea = null;  // lo que se está transcribiendo: {clip, vuelta: ¿es la segunda vuelta?, palabras, acabar}

async function arrancar() {
  motor = hiloDe("src-motor");
  motor.onmessage = ({ data: m }) => {
    if (m.tipo === "listo") cambiar("listo");
    else if (m.tipo === "eventos") for (const e of m.ev) alOir(e);
    else if (m.tipo === "parado") dictadoTerminado();
    else if (m.tipo === "pide") darTrozo();
    else if (m.tipo === "archivohecho") tarea.acabar(m);
    else if (m.tipo === "error") falloDelMotor(m.texto);
  };
  motor.onerror = e => falloDelMotor(e.message || "no se pudo iniciar");
  try {
    const [rapido, normal, vad, parrafos, modelo] = await Promise.all(["motor-relaxed.wasm", "motor.wasm", "silero_vad.onnx", "tinypar.tpar", "modelo.tzf"].map(recurso));
    motor.postMessage({ tipo: "iniciar", motores: [rapido, normal], modelo, vad, parrafos });
    if (estado === "cargando") $("estado").textContent = "Cargando el modelo de voz…";
  } catch (e) {
    cambiar("roto");
    $("estado").textContent = "Sin modelo de voz.";
    avisar(`No he podido descargar el modelo de voz (${e.message}). Comprueba la conexión y recarga la página: solo hace falta la primera vez.`, true);
  }
}

// El siguiente trozo de la grabación que se está transcribiendo.
function darTrozo() {
  const g = grabaciones.get(tarea.clip.id), x = tarea.cancelado ? null : g.trozoFloat(tarea.n);
  $("avance").value = tarea.n++ / g.trozos.length;
  motor.postMessage({ tipo: "trozo", x, cancelado: !!tarea.cancelado }, x ? [x.buffer] : []);
}

function falloDelMotor(motivo) {
  micro?.cerrar();
  micro = null;
  if (clip) grabaciones.get(clip.id)?.volcar();
  ed.acabarVoz();
  sinGuardar = true;
  guardarYa();
  const enVuelta = tarea?.vuelta;
  tarea = null;
  dormir(true);
  cambiar("roto");
  $("estado").textContent = "Recarga la página para volver a dictar.";
  avisar(enVuelta ? `La segunda vuelta ha fallado (${motivo}) y no se ha aplicado: el texto es el del dictado en vivo.`
    : `El reconocimiento de voz ha fallado (${motivo}). Tu texto y tu audio están guardados.`, true);
}

function alOir(e) {
  if (e.type === "partial") {
    ed.provisional(unir(convertir([...e.open, ...e.tail])));
    acompanar(ed.dondeEscribe(), true);
  } else if (e.type === "commit") {
    const palabras = convertir(e.words);
    if (tarea?.vuelta) return void tarea.palabras.push(...palabras);
    for (const p of palabras) p.i = clip.siguiente++;
    clip.palabras.push(...palabras);
    ed.insertar(clip.id, palabras);
    acompanar(ed.dondeEscribe(), true);
  } else if (e.type === "replace") {
    ed.combinar(clip, convertir(e.words));  // las mismas palabras, ya repartidas en párrafos
  }
}

// Transcribe entera una grabación. vuelta: compara con el texto que ya hay, en vez de escribirlo.
async function transcribir(c, vuelta, rotulo) {
  tarea = { clip: c, vuelta, palabras: [], n: 0, cancelado: false };
  $("avance").value = 0;
  $("tarea-texto").textContent = rotulo;
  if (!vuelta) ed.empezarVoz(true);
  cambiar("transcribiendo");
  dormir(false);
  const { cancelado } = await new Promise(r => {
    tarea.acabar = r;
    motor.postMessage({ tipo: "archivo", ...paraElMotor() });
  });
  const { palabras } = tarea;
  tarea = null;
  dormir(true);
  if (!vuelta) ed.acabarVoz();
  // Si no oye nada donde antes había palabras, algo ha ido mal: no se borra el texto por eso.
  const vacia = vuelta && !palabras.length && c.palabras.length > 0;
  const cambios = vuelta && !cancelado && !vacia ? ed.combinar(c, palabras) : null;
  if (!cancelado && !vacia) { c.vuelta = true; c.idioma = ajustes.idioma; }
  cambiar("listo");
  sonido.dibujar();
  guardarPronto();
  return { cancelado, vacia, cambios };
}

async function segundaVuelta(automatica) {
  const c = clip;
  const { cancelado, vacia, cambios } = await transcribir(c, true, automatica ? "Segunda vuelta" : `Segunda vuelta de ${c.nombre}`);
  if (cancelado) return avisar("Segunda vuelta cancelada: el texto se queda como estaba. Puedes lanzarla después con su botón.");
  if (vacia) return avisar("La segunda vuelta no ha reconocido nada y no se ha aplicado: el texto se queda como estaba.", true);
  const { hechos, parrafos, omitidos } = cambios, uno = (n, s, p) => `${n} ${n === 1 ? s : p}`;
  const resultado = hechos ? `He corregido el texto en ${uno(hechos, "sitio", "sitios")}.`
    : parrafos ? "Ha oído las mismas palabras; solo he repartido el texto en párrafos."
    : omitidos ? "No he cambiado nada."
    : "No ha encontrado nada que corregir, así que el texto no cambia.";
  avisar(`Segunda vuelta hecha sobre ${reloj(c.segundos)} de audio. ${resultado}` +
    (omitidos ? ` He respetado ${uno(omitidos, "sitio que habías", "sitios que habías")} cambiado tú.` : ""));
}
$("vuelta").onclick = () => segundaVuelta(false);
$("cancelar").onclick = () => { if (tarea) tarea.cancelado = true; };

// ---- Dictado ----

let micro = null, enPausa = false;

// Con la pantalla apagada, el móvil corta el micrófono y frena la transcripción.
let vela = null;
async function dormir(si) {
  if (si) { vela?.release().catch(() => {}); vela = null; return; }
  try { vela ||= await navigator.wakeLock?.request("screen"); } catch { /* no quiere: seguimos igual */ }
}
addEventListener("visibilitychange", () => { if (!document.hidden && vela?.released) { vela = null; dormir(libre()); } });

const FALLOS_MICRO = {
  NotAllowedError: IOS ? "Safari no tiene permiso para usar el micrófono. Pulsa el icono de la página, junto a la dirección, y permite el micrófono en Ajustes del sitio web."
    : "El navegador no tiene permiso para usar el micrófono. Permítelo en el icono junto a la dirección. Si ya lo está, mira en Windows: Configuración > Privacidad y seguridad > Micrófono.",
  NotFoundError: "No encuentro ningún micrófono conectado.",
  NotReadableError: "No puedo abrir el micrófono. Puede que lo esté usando otro programa.",
  NotSupportedError: "Este navegador no deja usar el micrófono en esta página. La página tiene que abrirse con https o como archivo en el ordenador.",
};

async function dictar() {
  if (estado === "dictando") return parar();
  if (estado === "transcribiendo" && tarea?.vuelta) {  // la segunda vuelta puede esperar; el dictado no
    const acabada = new Promise(r => { const { acabar } = tarea; tarea.acabar = m => { acabar(m); setTimeout(r); }; });
    tarea.cancelado = true;
    await acabada;
  }
  if (estado !== "listo") return;
  sonido.parar();
  cambiar("abriendo");
  $("estado").textContent = "Abriendo el micrófono… Si el navegador pide permiso, acéptalo.";
  let c, g, pico = 0, oidos = 0, tratado = false, avisado = false;
  const alRecibir = x => {
    if (estado !== "dictando" || enPausa) return;
    g.anadir(x);
    pico = Math.max(pico, g.picos.at(-1));
    c.segundos = g.segundos;
    oidos += x.length / HZ;
    $("tiempo").textContent = reloj(c.segundos);
    sonido.dibujar();
    // Dos segundos de silencio absoluto: hay equipos que solo dan sonido con el tratamiento de voz del navegador.
    if (oidos >= 2 && pico < 0.001) {
      if (!tratado) { tratado = true; oidos = 0; reabrir(); }
      else if (!avisado) { avisado = true; avisar(`No llega sonido de «${micro?.nombre || "el micrófono"}». Mira si está silenciado, o elige otro en Ajustes.`, true); }
    }
    motor.postMessage({ tipo: "audio", x }, [x.buffer]);
  };
  const alCortarse = () => { if (estado === "dictando") { parar(); avisar("El micrófono se ha desconectado. Lo grabado está guardado.", true); } };
  const alInterrumpirse = si => {
    if (estado !== "dictando") return;
    if (si) avisar("El sistema ha silenciado el micrófono. Lo que digas ahora no se graba.", true);
    else avisar("El micrófono vuelve a funcionar.");
  };
  const pedir = () => abrirMicrofono({ alRecibir, alCortarse, alInterrumpirse, aparato: ajustes.micro, tratado });
  const reabrir = async () => {
    micro?.cerrar();
    micro = null;
    try {
      const m = await pedir();
      if (estado === "dictando") micro = m; else m.cerrar();
    } catch { if (estado === "dictando") parar(); }
  };
  try { micro = await pedir(); }
  catch (e) {
    cambiar("listo");
    return avisar(FALLOS_MICRO[e.name] || `No puedo abrir el micrófono (${e.message || e.name}).`, true);
  }
  const numero = 1 + Math.max(0, ...clips.map(k => +/^Dictado (\d+)$/.exec(k.nombre)?.[1] || 0));
  c = crearClip({ nombre: `Dictado ${numero}` });
  g = new Grabacion(guardarTrozo(c));
  grabaciones.set(c.id, g);
  enPausa = false;
  dormir(false);
  ed.suena(null);
  ed.empezarVoz(!ed.editor.isEditable);
  motor.postMessage({ tipo: "empezar", ...paraElMotor() });
  sonido.poner(g, true);
  $("tiempo").textContent = "0:00";
  cambiar("dictando");
  guardarPronto();
}

function parar() {
  micro?.cerrar();
  micro = null;
  grabaciones.get(clip.id).volcar();
  dormir(true);
  pausar(false);
  cambiar("cerrando");
  motor.postMessage({ tipo: "parar" });
}

function pausar(si) {
  enPausa = si;
  $("pausar").innerHTML = si ? icono("mic") + "<span>Seguir</span>" : icono("pause") + "<span>Pausar</span>";
}
$("pausar").onclick = () => pausar(!enPausa);

function dictadoTerminado() {
  ed.acabarVoz();
  sonido.poner(grabaciones.get(clip.id));
  $("tiempo").textContent = "0:00";
  cambiar("listo");
  guardarPronto();
  if (!clip.palabras.length) avisar("No he oído ninguna palabra. Escucha la grabación para ver si el micrófono funciona.");
  else if (ajustes.vuelta) segundaVuelta(true);
}
$("dictar").onclick = dictar;

// ---- Archivos de audio ----

async function abrirArchivos(archivos) {
  if (estado !== "listo") return avisar("Espera a que termine lo que está en marcha antes de abrir otro audio.");
  sonido.parar();
  const fallos = [];
  for (const [i, a] of archivos.entries()) {
    const cual = archivos.length > 1 ? `${a.name} (${i + 1} de ${archivos.length})` : a.name;
    cambiar("abriendo");
    $("estado").textContent = `Leyendo ${cual}…`;
    let x;
    try { x = await leerArchivo(a); } catch { fallos.push(a.name); continue; }
    if (!ficha.titulo && ed.vacio()) { ficha.titulo = $("titulo").value = a.name.replace(/\.[^.]+$/, ""); ficha.tituloPropio = true; }
    const c = crearClip({ nombre: a.name, archivo: true, segundos: x.length / HZ });
    const g = await Grabacion.deFloat(x, guardarTrozo(c));
    grabaciones.set(c.id, g);
    sonido.poner(g);
    const { cancelado } = await transcribir(c, false, `Transcribiendo ${cual}`);
    if (cancelado) { avisar("Transcripción cancelada. Queda lo que ya estaba escrito."); break; }
    if (!c.palabras.length) avisar(`No he encontrado voz en ${a.name}.`);
  }
  cambiar("listo");
  if (fallos.length) avisar(`No puedo leer ${fallos.join(", ")}. Admito MP3, WAV, M4A, AAC, OGG, OPUS, FLAC, WebM y MP4.`, true);
}
$("abrir").onclick = () => $("archivo").click();
$("archivo").onchange = () => { const l = [...$("archivo").files]; $("archivo").value = ""; if (l.length) abrirArchivos(l); };

const conArchivos = e => e.dataTransfer?.types.includes("Files");
addEventListener("dragover", e => { if (conArchivos(e)) { e.preventDefault(); $("soltar").hidden = estado !== "listo"; } }, true);
addEventListener("dragleave", e => { if (!e.relatedTarget) $("soltar").hidden = true; });
addEventListener("drop", e => {
  if (!conArchivos(e)) return;
  e.preventDefault();
  e.stopPropagation();
  $("soltar").hidden = true;
  abrirArchivos([...e.dataTransfer.files]);
}, true);

// ---- Copiar y exportar ----

$("copiar").onclick = async () => {
  const html = ed.editor.getHTML().replace(/<span data-p="[^"]*">|<\/span>/g, ""), texto = ed.texto();
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([texto], { type: "text/plain" }) })]);
    $("copiar").innerHTML = icono("check") + "<span>Copiado</span>";
    setTimeout(() => { $("copiar").innerHTML = icono("copy") + "<span>Copiar</span>"; }, 1600);
  } catch { avisar("El navegador no me deja copiar. Selecciona el texto y pulsa Ctrl+C.", true); }
};

const paraArchivo = t => (t || "Transcripción").replace(/[\\/:*?"<>|\u0000-\u001f…]+/g, " ").replace(/\s+/g, " ").replace(/[. ]+$/, "").trim().slice(0, 100) || "Transcripción";

// En el ordenador, a la carpeta de descargas. En el móvil, la hoja de compartir, que deja guardar en Archivos o enviarlo.
async function descargar(blob, nombre) {
  const archivo = TACTIL && new File([blob], nombre, { type: blob.type });
  if (archivo && navigator.canShare?.({ files: [archivo] })) {
    try { return await navigator.share({ files: [archivo] }); }
    catch (e) {
      if (e.name === "AbortError") return;
      // Safari solo deja compartir justo después de pulsar, y crear el archivo puede haber tardado.
      if (e.name === "NotAllowedError") return avisar(`${nombre} está listo.`, false, { texto: "Guardar", hacer: () => descargar(blob, nombre) });
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const TEXTOS = { txt: aTxt, docx: aDocx, odt: aOdt, pdf: d => aPdf(d, paraArchivo(ficha.titulo)) };

function avisarDelPdf(formato) {
  const fuera = formato === "pdf" ? fueraDelPdf(ed.texto()) : [];
  if (fuera.length) avisar(`El PDF no puede escribir estos caracteres y ha puesto «?»: ${fuera.join(" ")}  En Word y ODT salen bien.`, true);
}

function exportar(formato) {
  const nombre = paraArchivo(ficha.titulo);
  if (formato === "srt") {
    if (!clip?.palabras.length) return avisar("Los subtítulos necesitan una grabación o un archivo de audio transcrito.");
    return descargar(aSrt(ed.porBloques(), id => palabraDe(clip, id)), nombre + ".srt");
  }
  descargar(TEXTOS[formato](ed.json()), `${nombre}.${formato}`);
  avisarDelPdf(formato);
}
todos("[data-exportar]").forEach(b => { b.onclick = () => exportar(b.dataset.exportar); });

// alAvanzar(0..1)
function aMp3(g, alAvanzar) {
  return new Promise((ok, mal) => {
    const hilo = hiloDe("src-mp3");
    hilo.onmessage = ({ data: m }) => { if (m.mp3) { hilo.terminate(); ok(m.mp3); } else alAvanzar(m.avance); };
    hilo.onerror = () => { hilo.terminate(); mal(new Error("no he podido crear el MP3; prueba con WAV")); };
    hilo.postMessage({ trozos: g.trozos, hz: HZ });
  });
}

const contarMp3 = de => v => { if (estado === "listo") $("estado").textContent = `Creando el MP3${de}… ${Math.round(100 * v)} %`; };
const audioDe = (g, formato, de = "") => formato === "wav" ? g.wav() : aMp3(g, contarMp3(de));

async function preparando(f) {
  $("bajar-audio").disabled = $("exportar").disabled = true;
  try { await f(); }
  catch (e) { avisar(`No he podido preparar la descarga: ${e.message}.`, true); }
  if (libre()) $("estado").textContent = "";
  $("bajar-audio").disabled = false;
  contarPalabras();
}

function bajarAudio(formato) {
  const c = clip;
  const nombre = c.archivo ? paraArchivo(c.nombre.replace(/\.[^.]+$/, "")) : paraArchivo(`${ficha.titulo || "Transcripción"} - ${c.nombre}`);
  preparando(async () => descargar(await audioDe(grabaciones.get(c.id), formato), `${nombre}.${formato}`));
}
todos("[data-audio]").forEach(b => { b.onclick = () => bajarAudio(b.dataset.audio); });

// ---- Texto y audio a la vez, en un ZIP ----

$("juntos").onclick = () => {
  if (!clips.length) return avisar("Esta transcripción no tiene audio. Descarga solo el texto.");
  $("ju-texto").value = ajustes.juntos.texto;
  $("ju-audio").value = ajustes.juntos.audio;
  $("ju-cuantas").textContent = clips.length > 1 ? `Se incluyen las ${clips.length} grabaciones de esta transcripción.` : "";
  $("dlg-juntos").returnValue = "";
  $("dlg-juntos").showModal();
};
$("dlg-juntos").onclose = () => {
  if ($("dlg-juntos").returnValue !== "si") return;
  const { texto, audio } = ajustes.juntos = { texto: $("ju-texto").value, audio: $("ju-audio").value };
  guardarAjustes();
  preparando(async () => {
    const nombre = paraArchivo(ficha.titulo), usados = new Set();
    const dentro = [[`${nombre}.${texto}`, new Uint8Array(await TEXTOS[texto](ed.json()).arrayBuffer())]];
    for (const [i, c] of clips.entries()) {
      const g = grabaciones.get(c.id) || Grabacion.deTrozos(await almacen.leerAudio(c.id) || []);
      const blob = await audioDe(g, audio, clips.length > 1 ? ` ${i + 1} de ${clips.length}` : "");
      let n = paraArchivo(c.archivo ? c.nombre.replace(/\.[^.]+$/, "") : c.nombre);
      while (usados.has(n)) n += " (otra)";
      usados.add(n);
      dentro.push([`${n}.${audio}`, new Uint8Array(await blob.arrayBuffer())]);
    }
    descargar(zip(dentro, "application/zip"), nombre + ".zip");
    avisarDelPdf(texto);
  });
};

// ---- Menús ----

function cerrarMenus() {
  todos(".menu:not([hidden])").forEach(m => { m.hidden = true; m.previousElementSibling.setAttribute("aria-expanded", "false"); });
}
todos(".desplegable > button").forEach(b => {
  b.onclick = e => {
    const m = b.nextElementSibling, abrirlo = m.hidden;
    cerrarMenus();
    m.hidden = !abrirlo;
    b.setAttribute("aria-expanded", abrirlo);
    if (abrirlo) m.querySelector("button").focus({ focusVisible: e.detail === 0 });
    e.stopPropagation();
  };
  b.nextElementSibling.onkeydown = e => {
    const l = [...b.nextElementSibling.querySelectorAll("button")], i = l.indexOf(document.activeElement);
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (d) { e.preventDefault(); l[(i + d + l.length) % l.length].focus(); }
  };
});
addEventListener("click", cerrarMenus);

// ---- Buscar y reemplazar ----

function pintarCuenta() {
  const { total, actual } = ed.contar();
  $("cuenta").textContent = !$("buscar").value ? "" : !total ? "Nada" : actual ? `${actual} de ${total}` : `${total}`;
  $("reemplazar").disabled = $("reemplazar-todo").disabled = $("siguiente").disabled = $("anterior").disabled = !total;
}
const buscar = () => { ed.buscar($("buscar").value, $("cambio").value); pintarCuenta(); };
function abrirBuscador() {
  const { from, to } = ed.editor.state.selection, elegido = ed.editor.state.doc.textBetween(from, to, " ");
  $("buscador").hidden = false;
  if (elegido && elegido.length < 80) $("buscar").value = elegido;
  buscar();
  $("buscar").select();
}
function cerrarBuscador() {
  $("buscador").hidden = true;
  ed.buscar("");
  ed.editor.commands.focus();
}
const irA = f => { f(); acompanar(ed.editor.view.coordsAtPos(ed.editor.state.selection.from)); pintarCuenta(); };
$("abrir-buscar").onclick = () => $("buscador").hidden ? abrirBuscador() : cerrarBuscador();
$("cerrar-buscar").onclick = cerrarBuscador;
$("buscar").oninput = $("cambio").oninput = buscar;
$("buscador").onsubmit = e => { e.preventDefault(); irA(ed.siguiente); };
$("anterior").onclick = () => irA(ed.anterior);
$("reemplazar").onclick = () => irA(ed.reemplazar);
$("reemplazar-todo").onclick = () => {
  const { total } = ed.contar();
  ed.reemplazarTodo();
  pintarCuenta();
  avisar(total === 1 ? "Un cambio hecho." : `${total} cambios hechos.`);
};
$("buscador").onkeydown = e => {

  if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); irA(ed.anterior); }
};

// ---- Ventana de ajustes ----

function aplicarModo() {
  document.documentElement.style.colorScheme = ajustes.modo;
  const noche = ajustes.modo === "dark" || ajustes.modo === "light dark" && matchMedia("(prefers-color-scheme: dark)").matches;
  $("modo").innerHTML = noche ? icono("sun") + "Modo día" : icono("moon") + "Modo noche";
  $("modo").onclick = () => { ajustes.modo = noche ? "light" : "dark"; guardarAjustes(); aplicarModo(); };
  document.querySelector("meta[name=theme-color]").content = noche ? "#0b1424" : "#ffffff";
  sonido.dibujar();
}

$("ajustes").onclick = async () => {
  $("aj-idioma").value = ajustes.idioma;
  $("aj-vocabulario").value = ajustes.vocabulario.join("\n");
  $("aj-vuelta").checked = ajustes.vuelta;
  $("aj-modo").value = ajustes.modo;
  $("dlg-ajustes").showModal();
  navigator.storage?.estimate?.().then(({ usage, quota }) => {
    const mb = n => n > 1e9 ? `${(n / 1e9).toLocaleString("es", { maximumFractionDigits: 1 })} GB` : `${Math.round(n / 1e6)} MB`;
    $("espacio").textContent = `Ocupado: ${mb(usage)} de los ${mb(quota)} que deja usar este navegador. Una hora de audio ocupa unos 115 MB.`;
  }).catch(() => {});
  const aparatos = (await navigator.mediaDevices?.enumerateDevices().catch(() => []) || []).filter(d => d.kind === "audioinput" && d.label && !["default", "communications"].includes(d.deviceId));
  $("aj-micro").replaceChildren($("aj-micro").options[0], ...aparatos.map(d => new Option(d.label, d.deviceId)));
  $("aj-micro").value = aparatos.some(d => d.deviceId === ajustes.micro) ? ajustes.micro : "";
};
$("aj-idioma").onchange = () => { ajustes.idioma = $("aj-idioma").value; guardarAjustes(); };
$("aj-micro").onchange = () => { ajustes.micro = $("aj-micro").value; guardarAjustes(); };
$("aj-vuelta").onchange = () => { ajustes.vuelta = $("aj-vuelta").checked; guardarAjustes(); };
$("aj-modo").onchange = () => { ajustes.modo = $("aj-modo").value; guardarAjustes(); aplicarModo(); };
$("aj-vocabulario").oninput = () => {
  ajustes.vocabulario = $("aj-vocabulario").value.split(/[\n,;]/).map(t => t.trim()).filter(Boolean).slice(0, 32);
  guardarAjustes();
};

// ---- Teclado y cierre ----

addEventListener("keydown", e => {
  if (e.key === "Escape") { cerrarMenus(); if (!$("buscador").hidden && !document.querySelector("dialog[open]")) cerrarBuscador(); }
  if (document.querySelector("dialog[open]")) return;
  const hacer = e.ctrlKey && e.code === "Space" ? dictar
    : e.ctrlKey && e.key.toLowerCase() === "f" ? abrirBuscador
    : e.ctrlKey && e.key.toLowerCase() === "s" ? guardarYa
    : { F7: $("atras").onclick, F8: $("reproducir").onclick, F9: $("adelante").onclick }[e.key];
  if (!hacer) return;
  e.preventDefault();
  if (!e.repeat || e.key === "F7" || e.key === "F9") hacer();
}, true);
addEventListener("visibilitychange", () => { if (document.hidden) guardarYa(); });
addEventListener("beforeunload", e => { guardarYa(); if (!libre()) e.preventDefault(); });

// ---- Arranque ----

// El texto que quedó guardado con la primera versión, que solo tenía uno.
async function traerTextoAntiguo() {
  const antiguo = localStorage.getItem("dictado.texto");
  if (!antiguo?.trim() || fichas.length) return;
  ed.editor.commands.setContent(antiguo.trim().split(/\n{2,}/).map(p => ({ type: "paragraph", content: [{ type: "text", text: p.replace(/\n/g, " ") }] })));
  sinGuardar = true;
  await guardarYa();
  if (!sinAlmacen) localStorage.removeItem("dictado.texto");
}

async function iniciar() {
  aplicarModo();
  verLista(ajustes.lista && !estrecha());
  editar(!TACTIL);
  $("velocidad").value = ajustes.velocidad;
  sonido.velocidad(ajustes.velocidad);
  try { await almacen.abrir(); fichas = await almacen.listar(); } catch (e) { falloAlGuardar(e); }
  if (fichas.length) {
    const [ultima] = fichas, d = await almacen.leer(ultima.id);
    ficha = ultima;
    mostrar(d?.contenido, d?.clips || []);
  } else nueva();
  await traerTextoAntiguo().catch(() => {});
  cambiar(estado);
}
iniciar();
sesionDeAudio("playback");
$("aj-instalar").hidden = !(WEB && IOS && !INSTALADA);
document.body.classList.toggle("tactil", TACTIL);

new ResizeObserver(() => document.body.style.setProperty("--alto-panel", $("panel").offsetHeight + "px")).observe($("panel"));

// El teclado del móvil no encoge la página: se ajusta a lo que queda a la vista.
if (TACTIL && window.visualViewport) {
  visualViewport.onresize = () => {
    const tapado = innerHeight - visualViewport.height * visualViewport.scale > 150;  // y no una ampliación con dos dedos
    document.body.classList.toggle("tecleando", tapado);
    document.body.style.height = tapado ? visualViewport.height + "px" : "";
    if (tapado) scrollTo(0, 0);
  };
}

// La versión publicada funciona sin conexión después de abrirla una vez.
if (WEB) navigator.serviceWorker?.register("sw.js").catch(() => {});
// Los modelos van detrás de este código en el HTML: se espera a tenerlos, con la página ya pintada.
addEventListener("DOMContentLoaded", () => requestAnimationFrame(() => setTimeout(arrancar)));
