// Las transcripciones, guardadas en este navegador (IndexedDB). Nada sale del ordenador.
//
//   fichas      {id, titulo, tituloPropio, creado, cambiado, segundos, extracto}   lo justo para la lista
//   documentos  {id, contenido: JSON del editor, clips: [clip…]}
//   audios      [clip, n] -> Int16Array a 16 kHz, en trozos de 10 s: lo grabado se conserva aunque se cierre la página
//
// Un clip es una grabación o un archivo abierto:
//   {id, nombre, creado, idioma, segundos, vuelta: ¿ha pasado la pasada completa?, siguiente: próximo i de palabra,
//    palabras: [{i, t: texto, a: inicio, b: fin, s?: empieza párrafo, j?: pegada a la anterior}], viejas: [las sustituidas]}

let base;

const promesa = r => new Promise((ok, mal) => { r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });

export async function abrir() {
  const r = indexedDB.open("dictado", 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore("fichas", { keyPath: "id" });
    r.result.createObjectStore("documentos", { keyPath: "id" });
    r.result.createObjectStore("audios");
  };
  base = await promesa(r);
  navigator.storage?.persist?.().catch(() => {});
}

function operar(almacenes, modo, f) {
  const t = base.transaction(almacenes, modo);
  const r = f(...almacenes.map(a => t.objectStore(a)));
  return new Promise((ok, mal) => {
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => mal(t.error);
  });
}

const rango = clip => IDBKeyRange.bound([clip, 0], [clip, Infinity]);

export const listar = async () =>
  (await operar(["fichas"], "readonly", f => f.getAll())).sort((a, b) => b.cambiado - a.cambiado);

export const leer = id => operar(["documentos"], "readonly", d => d.get(id));

export const guardar = (ficha, documento) =>
  operar(["fichas", "documentos"], "readwrite", (f, d) => { f.put(ficha); d.put(documento); });

export const guardarAudio = (clip, n, muestras) =>
  operar(["audios"], "readwrite", a => { a.put(muestras, [clip, n]); });

export const leerAudio = clip => operar(["audios"], "readonly", a => a.getAll(rango(clip)));

export const borrarAudio = clip => operar(["audios"], "readwrite", a => { a.delete(rango(clip)); });

export const borrar = (id, clips) => operar(["fichas", "documentos", "audios"], "readwrite", (f, d, a) => {
  f.delete(id);
  d.delete(id);
  for (const c of clips) a.delete(rango(c));
});
