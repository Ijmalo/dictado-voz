// El editor de texto (TipTap) y lo que lo une al audio: cada palabra reconocida lleva una marca con su clip y su número,
// que sobrevive a las correcciones, al formato y a mover párrafos.
import { Editor, Mark } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { CharacterCount, Placeholder } from "@tiptap/extensions";
import { EditorState, Plugin, PluginKey, Selection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { SearchQuery, findNext, findPrev, getSearchState, replaceAll, replaceNext, search, setSearchState } from "prosemirror-search";
import { comparar } from "./palabras.js";

const Palabra = Mark.create({
  name: "palabra",
  inclusive: false,
  addAttributes: () => ({ id: { default: null, parseHTML: e => e.dataset.p, renderHTML: a => ({ "data-p": a.id }) } }),
  parseHTML: () => [{ tag: "span[data-p]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, 0],
});

// ---- Dónde está cada palabra: id -> {de, a, texto, marcas}. Se calcula una vez por versión del documento ----

const indices = new WeakMap();
function indice(doc) {
  let m = indices.get(doc);
  if (m) return m;
  indices.set(doc, m = new Map());
  doc.descendants((nodo, pos) => {
    const marca = nodo.isText && nodo.marks.find(k => k.type.name === "palabra");
    if (!marca) return;
    const e = m.get(marca.attrs.id);
    if (!e) m.set(marca.attrs.id, { de: pos, a: pos + nodo.nodeSize, texto: nodo.text, marcas: nodo.marks.filter(k => k !== marca) });
    else if (e.a === pos) { e.a += nodo.nodeSize; e.texto += nodo.text; }
    // si está dos veces (copiada y pegada), cuenta la primera
  });
  return m;
}

// ---- Texto en vivo y palabra que suena ----

const claveVoz = new PluginKey("voz");
const pluginVoz = new Plugin({
  key: claveVoz,
  state: {
    init: () => ({ pos: null, provisional: "", suena: null }),
    apply(tr, v) {
      const m = tr.getMeta(claveVoz);
      if (!m && !tr.docChanged) return v;
      return { ...v, pos: v.pos === null ? null : tr.mapping.map(v.pos, -1), ...m };
    },
  },
  props: {
    decorations(estado) {
      const v = claveVoz.getState(estado), d = [];
      const e = v.suena && indice(estado.doc).get(v.suena);
      if (e) d.push(Decoration.inline(e.de, e.a, { class: "suena" }));
      if (v.pos !== null) {
        const antes = estado.doc.resolve(v.pos).nodeBefore?.text;
        d.push(Decoration.widget(v.pos, () => {
          const s = document.createElement("span");
          s.className = "provisional";
          s.textContent = (antes && !/\s$/.test(antes) && v.provisional ? " " : "") + v.provisional;
          return s;
        }, { side: 1, key: "provisional " + v.provisional, ignoreSelection: true }));
      }
      return DecorationSet.create(estado.doc, d);
    },
  },
});

// Escribe palabras en pos y devuelve dónde acaban. Pone los espacios y párrafos que hagan falta.
function poner(tr, pos, clip, palabras, marcas = []) {
  const { schema } = tr.doc.type;
  const antes = () => {
    const $p = tr.doc.resolve(pos);
    return $p.parent.textBetween(0, $p.parentOffset, "", "\n");
  };
  let nodos = [], previo = antes();
  const volcar = () => {
    if (!nodos.length) return;
    tr.insert(pos, nodos);
    pos += nodos.reduce((s, n) => s + n.nodeSize, 0);
    nodos = [];
  };
  for (const p of palabras) {
    if (p.s && previo) {
      volcar();
      if (/ $/.test(antes())) { tr.delete(pos - 1, pos); pos--; }
      tr.split(pos, 1, [{ type: schema.nodes.paragraph }]);
      pos += 2;
      previo = "";
    }
    if (previo && !/\s$/.test(previo) && !p.j) nodos.push(schema.text(" ", marcas));
    nodos.push(schema.text(p.t, [...marcas, schema.marks.palabra.create({ id: `${clip}:${p.i}` })]));
    previo = p.t;
  }
  volcar();
  const sigue = tr.doc.resolve(pos).nodeAfter;
  if (palabras.length && sigue?.isText && /^[\p{L}\p{N}¿¡«"(]/u.test(sigue.text)) tr.insert(pos, schema.text(" "));
  return pos;
}

export function crearEditor({ elemento, vacio = "Pulsa Dictar y habla, abre un archivo de audio o escribe directamente.", alCambiar, alSeleccionar, alPulsarPalabra }) {
  const editor = new Editor({
    element: elemento,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, code: false, codeBlock: false, horizontalRule: false, link: false, trailingNode: false }),
      Highlight,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Placeholder.configure({ placeholder: vacio, showOnlyWhenEditable: false }),
      CharacterCount,
      Palabra,
    ],
    editorProps: {
      attributes: { "aria-label": "Texto", role: "textbox", "aria-multiline": "true",
        // Apagados porque algunos navegadores revisan o completan el texto en sus servidores.
        spellcheck: "false", autocorrect: "off", writingsuggestions: "false", translate: "no", lang: "es" },
      handleClick(vista, pos) {
        const marca = vista.state.doc.nodeAt(pos)?.marks.find(m => m.type.name === "palabra");
        if (marca && vista.state.selection.empty) alPulsarPalabra(marca.attrs.id);
        return false;
      },
    },
    onUpdate: alCambiar,
    onTransaction: alSeleccionar,
  });
  editor.registerPlugin(pluginVoz);
  editor.registerPlugin(search());
  const vista = () => editor.view;
  const voz = () => claveVoz.getState(editor.state);

  return {
    editor,

    // Cambia de documento, con el historial de deshacer vacío.
    abrir(contenido) {
      const { schema, plugins } = editor.state;
      const doc = contenido ? schema.nodeFromJSON(contenido) : schema.topNodeType.createAndFill();
      vista().updateState(EditorState.create({ doc, plugins, selection: Selection.atEnd(doc) }));
      alSeleccionar();
    },

    json: () => editor.getJSON(),
    texto: () => editor.getText({ blockSeparator: "\n\n" }),
    vacio: () => editor.isEmpty,

    // ---- Dictado: desde empezarVoz hasta acabarVoz, lo reconocido entra aquí mientras se puede editar lo demás ----

    // alFinal: detrás de todo; si no, donde está el cursor.
    empezarVoz(alFinal) {
      const { state } = editor;
      const tr = state.tr;
      let pos = alFinal ? Selection.atEnd(state.doc).to : state.selection.to;
      const $p = state.doc.resolve(pos);
      const antes = $p.parent.textBetween(0, $p.parentOffset, "", "\n");
      // Detrás de una frase acabada, párrafo nuevo; en medio de un texto, ahí mismo.
      if (pos === $p.end() && /[.!?…:"»”)]\s*$/.test(antes) && !/\.\.\.\s*$/.test(antes)) {
        tr.split(pos, 1, [{ type: state.schema.nodes.paragraph }]);
        pos += 2;
      }
      vista().dispatch(tr.setMeta(claveVoz, { pos, provisional: "" }));
    },

    insertar(clip, palabras) {
      const tr = editor.state.tr;
      const conCursor = editor.state.selection.empty && editor.state.selection.from === voz().pos;
      const pos = poner(tr, voz().pos, clip, palabras);
      if (conCursor) tr.setSelection(Selection.near(tr.doc.resolve(pos), -1));
      vista().dispatch(tr.setMeta(claveVoz, { pos, provisional: "" }).setMeta("addToHistory", false));
    },

    provisional: texto => vista().dispatch(editor.state.tr.setMeta(claveVoz, { provisional: texto })),

    acabarVoz: () => vista().dispatch(editor.state.tr.setMeta(claveVoz, { pos: null, provisional: "" })),

    dondeEscribe() { return voz().pos === null ? null : vista().coordsAtPos(voz().pos); },

    // ---- Reproducción ----

    suena(id) {
      if (voz().suena === id) return null;
      vista().dispatch(editor.state.tr.setMeta(claveVoz, { suena: id }));
      const e = id && indice(editor.state.doc).get(id);
      return e ? vista().coordsAtPos(e.de) : null;
    },

    // Palabras del documento con el texto que tienen ahora, por bloques: [[{id, texto}…]…]. Lo que se ha escrito a mano
    // entre dos palabras va con la de delante.
    porBloques() {
      const res = [];
      editor.state.doc.descendants(b => {
        if (!b.isTextblock) return;
        const l = [];
        b.forEach(n => {
          const id = n.marks.find(m => m.type.name === "palabra")?.attrs.id;
          const t = n.isText ? n.text : " ";
          if (id && id !== l.at(-1)?.id) l.push({ id, texto: t });
          else if (l.length) l.at(-1).texto += t;
          else l.push({ id: null, texto: t });
        });
        res.push(l);
        return false;
      });
      return res;
    },

    // ---- Segunda vuelta ----

    // Cambia en el texto solo lo que la pasada nueva oye distinto, y respeta lo que se haya tocado a mano: un cambio se
    // aplica si las palabras a las que sustituye siguen como las escribió el motor. Actualiza clip.palabras y devuelve
    // cuántos cambios ha hecho, en cuántos sitios ha partido un párrafo y cuántos cambios se ha saltado.
    combinar(clip, nuevas) {
      const { state } = editor, { doc } = state, donde = indice(doc);
      const viejas = clip.palabras, final = [], retiradas = [], ops = [];
      let omitidos = 0;
      const caracter = pos => (pos >= 0 && pos <= doc.content.size ? doc.textBetween(Math.max(0, pos - 1), pos, "\n", "\n") : "");
      const letra = c => /[\p{L}\p{N}]/u.test(c);
      const lugar = p => {
        const e = p && donde.get(`${clip.id}:${p.i}`);
        return e && e.texto === p.t && !letra(caracter(e.de)) && !letra(caracter(e.a + 1)) ? e : null;
      };
      const seguidas = (e, f) => e.a <= f.de && doc.textBetween(e.a, f.de, "\n", "\n").trim() === "";
      const mismoBloque = (e, f) => doc.resolve(e.de).sameParent(doc.resolve(f.a));

      for (const c of comparar(viejas, nuevas)) {
        if (c.igual) {
          for (let k = 0; k < c.largo; k++) {
            const v = viejas[c.v0 + k], n = nuevas[c.n0 + k];
            final.push({ ...n, i: v.i, s: v.s || n.s });
            const e = n.s && !v.s && donde.get(`${clip.id}:${v.i}`);
            if (e && doc.resolve(e.de).parentOffset > 0) ops.push({ de: e.de, parrafo: true });
          }
          continue;
        }
        const quita = viejas.slice(c.v0, c.v1), pone = nuevas.slice(c.n0, c.n1).map(p => ({ ...p, i: clip.siguiente++ }));
        let op = null;
        if (quita.length) {
          const l = quita.map(lugar);
          if (l.every(Boolean) && l.every((e, k) => !k || seguidas(l[k - 1], e)) && mismoBloque(l[0], l.at(-1))) {
            op = { de: l[0].de, a: l.at(-1).a, pone, marcas: l[0].marcas };
          }
        } else {
          const p = lugar(viejas[c.v0 - 1]), s = lugar(viejas[c.v0]);
          if (p && (c.v0 === viejas.length || s && seguidas(p, s))) op = { de: p.a, a: p.a, pone, marcas: p.marcas };
          else if (!c.v0 && s) op = { de: s.de, a: s.de, pone, marcas: s.marcas };
          else if (!viejas.length) op = { de: Selection.atEnd(doc).to, a: Selection.atEnd(doc).to, pone, marcas: [] };
        }
        if (op) { ops.push(op); final.push(...pone); retiradas.push(...quita); }
        else { omitidos++; final.push(...quita); }
      }

      // De atrás hacia delante, para que cada cambio no mueva a los que faltan.
      const tr = state.tr;
      ops.sort((x, y) => y.de - x.de);
      for (const op of ops) {
        if (op.parrafo) {
          const hueco = caracter(op.de) === " " ? 1 : 0;
          tr.delete(op.de - hueco, op.de).split(op.de - hueco, 1, [{ type: state.schema.nodes.paragraph }]);
        } else if (op.pone.length) {
          tr.delete(op.de, op.a);
          poner(tr, op.de, clip.id, op.pone, op.marcas);
        } else {
          const delante = caracter(op.de) === " " ? 1 : 0, detras = !delante && caracter(op.a + 1) === " " ? 1 : 0;
          tr.delete(op.de - delante, op.a + detras);
        }
      }
      if (tr.docChanged) vista().dispatch(tr);
      clip.palabras = final;
      clip.viejas = [...(clip.viejas || []), ...retiradas];
      return { hechos: ops.filter(o => !o.parrafo).length, parrafos: ops.filter(o => o.parrafo).length, omitidos };
    },

    // ---- Buscar y reemplazar ----

    buscar(texto, cambio = "", mayusculas = false) {
      const consulta = new SearchQuery({ search: texto, replace: cambio, caseSensitive: mayusculas, literal: true });
      vista().dispatch(setSearchState(editor.state.tr, consulta));
      return this.contar();
    },
    contar() {
      const { query } = getSearchState(editor.state), res = { total: 0, actual: 0 };
      if (!query.valid) return res;
      const sel = editor.state.selection;
      for (let p = 0, r; (r = query.findNext(editor.state, p)); p = Math.max(r.to, p + 1)) {
        res.total++;
        if (r.from === sel.from && r.to === sel.to) res.actual = res.total;
      }
      return res;
    },
    siguiente: () => findNext(editor.state, vista().dispatch),
    anterior: () => findPrev(editor.state, vista().dispatch),
    reemplazar: () => replaceNext(editor.state, vista().dispatch),
    reemplazarTodo: () => replaceAll(editor.state, vista().dispatch),
  };
}
