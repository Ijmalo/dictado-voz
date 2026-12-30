// Hilo de reconocimiento. Carga tinyasr (WebAssembly) y el modelo, y convierte audio en palabras.
// No sabe nada de la página: solo recibe mensajes y contesta con otros.
//
//   recibe  {tipo:"iniciar", motores:[recurso…], modelo, vad, parrafos}
//           {tipo:"empezar", idioma, vocabulario}  {tipo:"audio", x: Float32Array 16 kHz mono}  {tipo:"parar"}
//           {tipo:"archivo", x: Float32Array 16 kHz mono, idioma, vocabulario}  {tipo:"cancelar"}
//   envía   {tipo:"listo", idiomas, ms}  {tipo:"eventos", ev:[…]}  {tipo:"parado"}
//           {tipo:"avance", hecho: 0..1}  {tipo:"archivohecho", cancelado}  {tipo:"error", fase, texto}
//
// Un recurso es una cadena base64 (incrustado en el HTML) o un ArrayBuffer (descargado). Puede ir en gzip.

// Amplitud de la búsqueda en la pasada de contexto completo: 1 = voraz, 4 = la que trae la biblioteca.
const BEAM = 4;
// 1: la biblioteca revisa el texto provisional con menos frecuencia y gasta bastante menos procesador.
const AHORRO = 1;

let x = null;       // funciones exportadas por el WebAssembly
let modelos = 0;    // puntero a tinyasr_models
let sesion = 0;     // puntero a tinyasr_session (0: no se está dictando)
let cancelado = false;

const mem = () => new Uint8Array(x.memory.buffer);

function leerTexto(p) {
  if (!p) return null;
  const m = mem();
  let fin = p;
  while (m[fin]) fin++;
  return new TextDecoder().decode(m.subarray(p, fin));
}

// Copia bytes a la memoria del motor mientras dura f(puntero, longitud).
function conBytes(b, f) {
  const p = x.tinyasr_alloc(b.length);
  mem().set(b, p);
  try { return f(p, b.length); } finally { x.tinyasr_dealloc(p, b.length); }
}

// Llama a f(err, n), que devuelve 0 si falla y deja el motivo escrito en err.
function oError(f, porDefecto) {
  const N = 512, err = x.tinyasr_alloc(N);
  mem()[err] = 0;
  try {
    const r = f(err, N);
    if (!r) throw new Error(leerTexto(err) || porDefecto);
    return r;
  } finally { x.tinyasr_dealloc(err, N); }
}

function deBase64(s) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s);
  const t = atob(s), b = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i);
  return b;
}

async function bytes(recurso) {
  const b = typeof recurso === "string" ? deBase64(recurso) : new Uint8Array(recurso);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return b;
  const flujo = new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(flujo).arrayBuffer());
}

async function iniciar(m) {
  const t = performance.now();
  // El primer motor que este navegador admita: van del más rápido al más compatible.
  let wasm = null;
  for (const r of m.motores) {
    const b = await bytes(r);
    if (WebAssembly.validate(b)) { wasm = b; break; }
  }
  if (!wasm) throw new Error("Este navegador no admite el motor (WebAssembly SIMD)");
  const env = { now: () => performance.now() / 1000 };
  x = (await WebAssembly.instantiate(wasm, { env })).instance.exports;

  const [modelo, vad, parrafos] = await Promise.all([m.modelo, m.vad, m.parrafos].map(bytes));
  modelos = conBytes(modelo, (a, na) => conBytes(vad, (v, nv) =>
    oError((e, n) => x.tinyasr_load(a, na, v, nv, e, n), "No se pudo cargar el modelo")));
  conBytes(parrafos, (p, np) => oError((e, n) => x.tinyasr_set_para(modelos, p, np, e, n), "No se pudo cargar tinypar"));

  const idiomas = [];
  for (let i = 0; i < x.tinyasr_lang_count(modelos); i++) idiomas.push(leerTexto(x.tinyasr_lang(modelos, i)));
  postMessage({ tipo: "listo", idiomas, ms: performance.now() - t });
}

const conTexto = (t, f) => conBytes(new TextEncoder().encode(t + "\0"), f);
const conIdioma = (idioma, f) => conTexto(idioma, l => oError((e, n) => f(l, e, n), "No se pudo empezar"));

// Nombres propios y siglas que el modelo debe preferir. El guion suelto evita que la biblioteca junte la última palabra
// de un término con la primera del siguiente como si fueran un nombre compuesto.
function conVocabulario(poner, objeto, vocabulario) {
  if (vocabulario?.length) conTexto(vocabulario.join(" - "), v => poner(objeto, v, 0, 0, 0));
}

function empezar({ idioma, vocabulario }) {
  if (sesion) terminar();
  sesion = conIdioma(idioma, (l, e, n) => x.tinyasr_session_new(modelos, l, x.tinyasr_clock(), BEAM, AHORRO, e, n));
  conVocabulario(x.tinyasr_session_set_context, sesion, vocabulario);
}

const bytesDe = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

function audio(a) {
  if (!sesion) return;
  const ev = JSON.parse(conBytes(bytesDe(a), p => leerTexto(x.tinyasr_session_push(sesion, p, a.length))));
  if (ev.length) postMessage({ tipo: "eventos", ev });
}

function terminar() {
  if (!sesion) return;
  const ev = JSON.parse(leerTexto(x.tinyasr_session_finish(sesion)));
  x.tinyasr_session_free(sesion);
  sesion = 0;
  postMessage({ tipo: "eventos", ev });
}

// Una grabación entera: solo la pasada de contexto completo, por trozos de 5 s. Entre trozo y trozo se atienden los
// mensajes pendientes, para poder cancelar.
async function archivo({ x: a, idioma, vocabulario }) {
  const TROZO = 5 * 16000;
  cancelado = false;
  const f = conIdioma(idioma, (l, e, n) => x.tinyasr_file_new(modelos, l, BEAM, e, n));
  conVocabulario(x.tinyasr_file_set_context, f, vocabulario);
  const sacar = () => {
    for (let r; (r = x.tinyasr_file_next(f));) postMessage({ tipo: "eventos", ev: [{ type: "commit", words: JSON.parse(leerTexto(r)) }] });
  };
  try {
    for (let i = 0; i < a.length && !cancelado; i += TROZO) {
      const t = a.subarray(i, i + TROZO);
      conBytes(bytesDe(t), p => x.tinyasr_file_push(f, p, t.length));
      sacar();
      postMessage({ tipo: "avance", hecho: Math.min(1, (i + TROZO) / a.length) });
      await new Promise(r => setTimeout(r));
    }
    if (!cancelado) { x.tinyasr_file_finish(f); sacar(); }
  } finally { x.tinyasr_file_free(f); }
  postMessage({ tipo: "archivohecho", cancelado });
}

onmessage = async ({ data: m }) => {
  try {
    if (m.tipo === "iniciar") await iniciar(m);
    else if (m.tipo === "empezar") empezar(m);
    else if (m.tipo === "audio") audio(m.x);
    else if (m.tipo === "parar") { terminar(); postMessage({ tipo: "parado" }); }
    else if (m.tipo === "archivo") await archivo(m);
    else if (m.tipo === "cancelar") cancelado = true;
  } catch (e) {
    postMessage({ tipo: "error", fase: m.tipo, texto: String(e && e.message || e) });
  }
};
