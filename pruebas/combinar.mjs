// La segunda vuelta sobre un texto ya corregido a mano: qué cambia y qué respeta. En un navegador, porque usa el editor.
//   node pruebas/combinar.mjs      (PLAYWRIGHT y CHROME como en navegador.mjs)
import { createRequire } from "node:module";
import { build } from "esbuild";
const { chromium } = createRequire(process.env.PLAYWRIGHT || import.meta.url)("playwright");

const raiz = new URL("..", import.meta.url).pathname;
const { outputFiles } = await build({
  stdin: { contents: 'export { crearEditor } from "./src/editor.js"; export { convertir } from "./src/palabras.js";', resolveDir: raiz },
  bundle: true, format: "iife", globalName: "D", write: false,
});
const b = await chromium.launch({ executablePath: process.env.CHROME });
const p = await b.newPage();
await p.setContent("<div id=e></div>");
await p.addScriptTag({ content: outputFiles[0].text });

const casos = await p.evaluate(() => {
  const palabras = t => D.convertir(t.split(/ +/).filter(Boolean).map((w, i) => ({ text: w === "¶" ? "\n\n" : w, start: i, end: i + 0.5 })));
  const nada = () => {};
  const res = [];
  // primera: lo que oyó el dictado; tocar(ed, donde): lo que hace la persona; segunda: lo que oye la vuelta
  function caso(nombre, primera, tocar, segunda, esperado, hechos, omitidos) {
    document.querySelector("#e").replaceChildren();
    const ed = D.crearEditor({ elemento: document.querySelector("#e"), alCambiar: nada, alSeleccionar: nada, alPulsarPalabra: nada });
    const clip = { id: "c", siguiente: 0, palabras: [], viejas: [] };
    ed.abrir(null);
    ed.empezarVoz(true);
    const ps = palabras(primera).map(q => ({ ...q, i: clip.siguiente++ }));
    clip.palabras.push(...ps);
    if (ps.length) ed.insertar("c", ps);
    ed.acabarVoz();
    const de = t => { let r; ed.editor.state.doc.descendants((n, pos) => { if (r === undefined && n.isText && n.text.includes(t)) r = pos + n.text.indexOf(t); }); return r; };
    tocar(ed.editor.commands, de, ed);
    const r = ed.combinar(clip, palabras(segunda));
    const texto = ed.texto().replace(/\n\n/g, " ¶ ");
    // Toda palabra que quede enlazada tiene que encontrarse en el clip.
    const ids = new Set([...clip.palabras, ...clip.viejas].map(q => q.i));
    const sueltas = ed.porBloques().flat().filter(q => q.id && !ids.has(+q.id.slice(2)));
    const repe = clip.palabras.length !== new Set(clip.palabras.map(q => q.i)).size;
    res.push({ nombre, bien: texto === esperado && r.hechos === hechos && r.omitidos === omitidos && !sueltas.length && !repe, texto, esperado, r: JSON.stringify(r), html: ed.editor.getHTML() });
    ed.editor.destroy();
  }
  const a = "hola me llamo Pedro y vivo en Madrit.";
  caso("corrige una palabra", a, nada, "hola me llamo Pedro y vivo en Madrid.", "hola me llamo Pedro y vivo en Madrid.", 1, 0);
  caso("respeta una corrección", a, (c, de) => c.insertContentAt({ from: de("Pedro"), to: de("Pedro") + 5 }, "Petro"), "hola me llamo Petra y vivo en Madrid.", "hola me llamo Petro y vivo en Madrid.", 1, 1);
  caso("respeta letras añadidas a una palabra", a, (c, de) => c.insertContentAt(de("Pedro") + 5, "es"), "hola me llamo Petra y vivo en Madrit.", "hola me llamo Pedroes y vivo en Madrit.", 0, 1);
  caso("respeta lo borrado", a, (c, de) => c.deleteRange({ from: de("vivo"), to: de("vivo") + 5 }), "hola me llamo Pedro y viro en Madrit.", "hola me llamo Pedro y en Madrit.", 0, 1);
  caso("respeta lo escrito entre medias", a, (c, de) => c.insertContentAt(de("vivo"), "ahora mismo "), "hola me llamo Pedro y hoy vivo en Madrit.", "hola me llamo Pedro y ahora mismo vivo en Madrit.", 0, 1);
  caso("añade palabras", a, nada, "hola buenas me llamo Pedro y vivo en Madrit. Adiós.", "hola buenas me llamo Pedro y vivo en Madrit. Adiós.", 2, 0);
  caso("quita palabras", a, nada, "me llamo Pedro vivo en Madrit.", "me llamo Pedro vivo en Madrit.", 2, 0);
  caso("añade al principio", a, nada, "Eh hola me llamo Pedro y vivo en Madrit.", "Eh hola me llamo Pedro y vivo en Madrit.", 1, 0);
  caso("reparte en párrafos", a, nada, "hola me llamo ¶ Pedro y vivo ¶ en Madrid.", "hola me llamo ¶ Pedro y vivo ¶ en Madrid.", 1, 0);
  caso("párrafo dentro de un cambio", a, nada, "hola me llamo Pablo. ¶ Vivo en Madrit.", "hola me llamo Pablo. ¶ Vivo en Madrit.", 1, 0);
  caso("no toca párrafos hechos a mano", a, (c, de) => c.setTextSelection(de("y")) && c.splitBlock(), "hola me llamo Pedro y vivo en Madrid.", "hola me llamo Pedro  ¶ y vivo en Madrid.", 1, 0);
  caso("conserva la negrita", a, (c, de) => c.setTextSelection({ from: de("Madrit"), to: de("Madrit") + 7 }) && c.setBold(), "hola me llamo Pedro y vivo en Madrid.", "hola me llamo Pedro y vivo en Madrid.", 1, 0);
  caso("escribe si antes no había oído nada", "", nada, "hola", "hola", 1, 0);
  caso("todo borrado: no lo vuelve a escribir", a, c => c.clearContent(), "hola me llamo Pedro y vivo en Madrid.", "", 0, 1);
  return res;
});
let mal = 0;
for (const c of casos) {
  const bien = c.bien && (c.nombre !== "conserva la negrita" || /<strong><span[^>]*>Madrid\.|<span[^>]*><strong>Madrid\./.test(c.html));
  if (!bien) mal++;
  console.log(bien ? "  bien " : "  MAL  ", c.nombre, bien ? "" : `\n     sale:   ${c.texto}\n     espera: ${c.esperado}\n     ${c.r}\n     ${c.html}`);
}
await b.close();
process.exit(mal ? 1 : 0);
