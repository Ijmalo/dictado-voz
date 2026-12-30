// El documento del editor (JSON de TipTap) a TXT, PDF, Word (.docx), OpenDocument (.odt) y subtítulos (.srt), sin
// bibliotecas. Cada función devuelve un Blob.

const limpiar = t => t.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").toWellFormed();
const xml = s => limpiar(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const CAB = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ---- El documento como lista de bloques ----
//
//   {titulo: 0 | 1-3, cita, alin: left | center | right | justify, tramos: [{t, bold?, italic?, underline?, strike?, highlight?}],
//    lista: null | {id, nivel: 1…, num: 0 (punto) | 1…, primero: lleva la marca}}
//
// Un tramo con t = "\n" es un salto de línea.

function bloques(doc) {
  const res = [];
  let listas = 0;
  const bajar = (nodos, cita, lista) => {
    for (const n of nodos || []) {
      if (n.type === "blockquote") bajar(n.content, true, lista);
      else if (n.type === "bulletList" || n.type === "orderedList") {
        const id = ++listas, nivel = (lista?.nivel || 0) + 1;
        n.content.forEach((item, i) => {
          const l = { id, nivel, num: n.type === "orderedList" ? (n.attrs?.start || 1) + i : 0, primero: true };
          bajar(item.content, cita, l);
        });
      } else {
        const tramos = (n.content || []).map(t => t.type === "hardBreak" ? { t: "\n" }
          : { t: limpiar(t.text || ""), ...Object.fromEntries((t.marks || []).map(m => [m.type, true])) });
        res.push({ titulo: n.type === "heading" ? n.attrs.level : 0, cita, alin: n.attrs?.textAlign || "left", tramos, lista: lista && { ...lista } });
        if (lista) lista.primero = false;
      }
    }
  };
  bajar(doc.content, false, null);
  return res;
}

const marcaDe = l => !l?.primero ? "" : l.num ? `${l.num}.` : "•";

// ---- Texto plano: con marca UTF-8 y saltos de Windows, para que las tildes salgan bien en cualquier programa ----

export function aTxt(doc) {
  let t = "", previa = null;
  for (const b of bloques(doc)) {
    const sangria = b.lista ? "   ".repeat(b.lista.nivel - 1) : "";
    const linea = b.tramos.map(x => x.t).join("");
    const seguido = b.lista && previa && b.lista.primero;
    t += (t ? (seguido ? "\n" : "\n\n") : "") + sangria + (b.lista ? (marcaDe(b.lista) || " ").padEnd(3) : "") + linea;
    previa = b.lista;
  }
  return new Blob(["\ufeff" + t.replace(/\n/g, "\r\n") + "\r\n"], { type: "text/plain" });
}

// ---- ZIP sin comprimir (los .docx y .odt son archivos ZIP) ----

const TABLA_CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(b) {
  let c = 0xffffffff;
  for (const v of b) c = TABLA_CRC[(c ^ v) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

// archivos: [nombre, texto o Uint8Array]
export function zip(archivos, tipo) {
  const partes = [], indice = [];
  const f = new Date();
  const hora = f.getHours() << 11 | f.getMinutes() << 5 | f.getSeconds() >> 1;
  const dia = f.getFullYear() - 1980 << 9 | f.getMonth() + 1 << 5 | f.getDate();
  let pos = 0;
  for (const [nombre, contenido] of archivos) {
    const n = new TextEncoder().encode(nombre), d = typeof contenido === "string" ? new TextEncoder().encode(contenido) : contenido;
    const comun = new DataView(new ArrayBuffer(26));
    comun.setUint16(0, 20, true);
    comun.setUint16(2, 0x0800, true);  // nombres en UTF-8
    comun.setUint16(6, hora, true);
    comun.setUint16(8, dia, true);
    comun.setUint32(10, crc32(d), true);
    comun.setUint32(14, d.length, true);
    comun.setUint32(18, d.length, true);
    comun.setUint16(22, n.length, true);
    const fin = new DataView(new ArrayBuffer(14));
    fin.setUint32(10, pos, true);
    partes.push(Uint8Array.of(0x50, 0x4b, 3, 4), comun, n, d);
    indice.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), comun, fin, n);
    pos += 30 + n.length + d.length;
  }
  const largo = indice.reduce((s, p) => s + p.byteLength, 0);
  const cola = new DataView(new ArrayBuffer(22));
  cola.setUint32(0, 0x06054b50, true);
  cola.setUint16(8, archivos.length, true);
  cola.setUint16(10, archivos.length, true);
  cola.setUint32(12, largo, true);
  cola.setUint32(16, pos, true);
  return new Blob([...partes, ...indice, cola], { type: tipo });
}

// ---- Word ----

export function aDocx(doc) {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const TIPO = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const numeradas = new Map();  // cada lista numerada empieza su propia cuenta

  const tramo = r => {
    const f = (r.bold ? "<w:b/>" : "") + (r.italic ? "<w:i/>" : "") + (r.strike ? "<w:strike/>" : "") +
      (r.highlight ? '<w:highlight w:val="yellow"/>' : "") + (r.underline ? '<w:u w:val="single"/>' : "");
    const t = r.t === "\n" ? "<w:br/>" : r.t.split("\t").map(x => `<w:t xml:space="preserve">${xml(x)}</w:t>`).join("<w:tab/>");
    return `<w:r>${f && `<w:rPr>${f}</w:rPr>`}${t}</w:r>`;
  };
  const cuerpo = bloques(doc).map(b => {
    let p = "";
    if (b.titulo) p += `<w:pStyle w:val="Heading${b.titulo}"/>`;
    else if (b.cita) p += '<w:pStyle w:val="Quote"/>';
    if (b.lista?.primero) {
      const { id, num, nivel } = b.lista;
      if (num && !numeradas.has(id)) numeradas.set(id, { n: numeradas.size + 2, desde: num, nivel });
      p += `<w:numPr><w:ilvl w:val="${Math.min(nivel, 9) - 1}"/><w:numId w:val="${num ? numeradas.get(id).n : 1}"/></w:numPr>`;
    } else if (b.lista) p += `<w:ind w:left="${b.lista.nivel * 425}"/>`;
    if (b.alin !== "left") p += `<w:jc w:val="${b.alin === "justify" ? "both" : b.alin}"/>`;
    return `<w:p>${p && `<w:pPr>${p}</w:pPr>`}${b.tramos.map(tramo).join("")}</w:p>`;
  }).join("");

  const niveles = f => Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/>${f(i)}<w:lvlJc w:val="left"/>` +
    `<w:pPr><w:ind w:left="${(i + 1) * 425}" w:hanging="425"/></w:pPr></w:lvl>`).join("");
  const numeracion = `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${niveles(() => '<w:numFmt w:val="bullet"/><w:lvlText w:val="•"/>')}</w:abstractNum>` +
    `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${niveles(i => `<w:numFmt w:val="decimal"/><w:lvlText w:val="%${i + 1}."/>`)}</w:abstractNum>` +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
    [...numeradas.values()].map(l => `<w:num w:numId="${l.n}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${Math.min(l.nivel, 9) - 1}"><w:startOverride w:val="${l.desde}"/></w:lvlOverride></w:num>`).join("");
  const titulo = (n, tam) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${tam}"/><w:szCs w:val="${tam}"/></w:rPr></w:style>`;
  const parte = (n, t) => `<Override PartName="/word/${n}.xml" ContentType="${TIPO}.${t}+xml"/>`;

  return zip([
    ["[Content_Types].xml", CAB + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' + parte("document", "document.main") + parte("styles", "styles") + parte("numbering", "numbering") + parte("footer1", "footer") + "</Types>"],
    ["_rels/.rels", CAB + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ["word/_rels/document.xml.rels", CAB + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="${REL}/footer" Target="footer1.xml"/></Relationships>`],
    ["word/styles.xml", CAB + `<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>` +
      '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-ES"/>' +
      '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' + titulo(1, 36) + titulo(2, 28) + titulo(3, 24) +
      '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="567" w:right="567"/></w:pPr><w:rPr><w:i/></w:rPr></w:style></w:styles>'],
    ["word/numbering.xml", CAB + `<w:numbering ${W}>${numeracion}</w:numbering>`],
    ["word/footer1.xml", CAB + `<w:ftr ${W}><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>'],
    ["word/document.xml", CAB + `<w:document ${W} xmlns:r="${REL}"><w:body>${cuerpo}<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/>` +
      '<w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'],
  ], TIPO + ".document");
}

// ---- OpenDocument ----

export function aOdt(doc) {
  const TIPO = "application/vnd.oasis.opendocument.text";
  const NS = ["office", "style", "text"].map(n => `xmlns:${n}="urn:oasis:names:tc:opendocument:xmlns:${n}:1.0"`).join(" ") +
    ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.3"';
  const automaticos = new Map();  // propiedades -> [nombre, estilo]
  const estilo = (familia, padre, props) => {
    const clave = familia + padre + props;
    if (!automaticos.has(clave)) {
      const nombre = (familia === "text" ? "T" : "P") + (automaticos.size + 1);
      automaticos.set(clave, [nombre, `<style:style style:name="${nombre}" style:family="${familia}"${padre && ` style:parent-style-name="${padre}"`}><style:${familia}-properties ${props}/></style:style>`]);
    }
    return automaticos.get(clave)[0];
  };
  const tramo = r => {
    if (r.t === "\n") return "<text:line-break/>";
    // ODF junta los espacios seguidos y se come los del principio: van como <text:s/>.
    const t = xml(r.t).replace(/^ +| {2,}/g, e => `<text:s text:c="${e.length}"/>`).replace(/\t/g, "<text:tab/>");
    const f = [r.bold && 'fo:font-weight="bold"', r.italic && 'fo:font-style="italic"', r.highlight && 'fo:background-color="#ffef9e"',
      r.underline && 'style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"',
      r.strike && 'style:text-line-through-style="solid"'].filter(Boolean).join(" ");
    return f ? `<text:span text:style-name="${estilo("text", "", f)}">${t}</text:span>` : t;
  };
  const parrafo = b => {
    const padre = b.titulo ? `Heading_20_${b.titulo}` : b.cita ? "Quotations" : "Standard";
    const nombre = b.alin === "left" ? padre : estilo("paragraph", padre, `fo:text-align="${{ right: "end" }[b.alin] || b.alin}"`);
    const dentro = b.tramos.map(tramo).join("");
    return b.titulo ? `<text:h text:style-name="${nombre}" text:outline-level="${b.titulo}">${dentro}</text:h>` : `<text:p text:style-name="${nombre}">${dentro}</text:p>`;
  };
  let cuerpo = "";
  const abiertas = [];  // identificadores de las listas en las que se está
  const cerrarHasta = n => { while (abiertas.length > n) { cuerpo += "</text:list-item></text:list>"; abiertas.pop(); } };
  for (const b of bloques(doc)) {
    const l = b.lista;
    if (!l) cerrarHasta(0);
    else {
      cerrarHasta(l.nivel);
      if (abiertas[l.nivel - 1] !== l.id) {
        cerrarHasta(l.nivel - 1);
        cuerpo += `<text:list text:style-name="${l.num ? "Numeros" : "Puntos"}"><text:list-item${l.num > 1 ? ` text:start-value="${l.num}"` : ""}>`;
        abiertas.push(l.id);
      } else if (l.primero) cuerpo += "</text:list-item><text:list-item>";
    }
    cuerpo += parrafo(b);
  }
  cerrarHasta(0);

  const nivelesDe = f => Array.from({ length: 9 }, (_, i) => f(i + 1, '<style:list-level-properties text:list-level-position-and-space-mode="label-alignment">' +
    `<style:list-level-label-alignment text:label-followed-by="listtab" fo:text-indent="-0.75cm" fo:margin-left="${((i + 1) * 0.75).toFixed(2)}cm"/></style:list-level-properties>`)).join("");
  const listas = `<text:list-style style:name="Puntos">${nivelesDe((n, p) => `<text:list-level-style-bullet text:level="${n}" text:bullet-char="•">${p}</text:list-level-style-bullet>`)}</text:list-style>` +
    `<text:list-style style:name="Numeros">${nivelesDe((n, p) => `<text:list-level-style-number text:level="${n}" style:num-format="1" style:num-suffix=".">${p}</text:list-level-style-number>`)}</text:list-style>`;
  const titulo = (n, tam) => `<style:style style:name="Heading_20_${n}" style:display-name="Heading ${n}" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard" style:default-outline-level="${n}">` +
    `<style:paragraph-properties fo:margin-top="0.5cm" fo:margin-bottom="0.18cm" fo:keep-with-next="always"/><style:text-properties fo:font-size="${tam}pt" fo:font-weight="bold"/></style:style>`;

  return zip([
    ["mimetype", TIPO],  // tiene que ir el primero y sin comprimir
    ["META-INF/manifest.xml", CAB.replace(' standalone="yes"', "") + '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">' +
      `<manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${TIPO}"/>` +
      '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' +
      '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>'],
    ["styles.xml", CAB + `<office:document-styles ${NS}><office:font-face-decls><style:font-face style:name="Calibri" svg:font-family="Calibri"/></office:font-face-decls>` +
      '<office:styles><style:style style:name="Standard" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.28cm" fo:line-height="115%"/>' +
      '<style:text-properties style:font-name="Calibri" fo:font-size="11pt" fo:language="es" fo:country="ES"/></style:style>' + titulo(1, 18) + titulo(2, 14) + titulo(3, 12) +
      '<style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="1cm" fo:margin-right="1cm"/><style:text-properties fo:font-style="italic"/></style:style>' +
      '<style:style style:name="Footer" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center" fo:margin-bottom="0cm"/></style:style></office:styles>' +
      '<office:automatic-styles><style:page-layout style:name="A4"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin="2.5cm" fo:margin-bottom="1.4cm"/><style:footer-style><style:header-footer-properties fo:min-height="1.1cm" fo:margin-top="0.5cm"/></style:footer-style></style:page-layout></office:automatic-styles>' +
      '<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="A4"><style:footer><text:p text:style-name="Footer"><text:page-number text:select-page="current">1</text:page-number></text:p></style:footer></style:master-page></office:master-styles></office:document-styles>'],
    ["content.xml", CAB + `<office:document-content ${NS}><office:automatic-styles>${[...automaticos.values()].map(e => e[1]).join("")}${listas}</office:automatic-styles>` +
      `<office:body><office:text>${cuerpo}</office:text></office:body></office:document-content>`],
  ], TIPO);
}

// ---- PDF: A4, Helvetica (la trae todo lector de PDF, así que no hay que incrustar letras) ----

// Códigos 128-159 de Windows-1252, que no coinciden con Unicode.
const CP1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
// Anchuras de Helvetica y Helvetica Bold en milésimas, del código 32 al 255. Las cursivas miden lo mismo.
const NORMAL = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500,
  556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
  334, 260, 334, 584, 0, 556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222,
  333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737,
  370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667,
  667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778,
  584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278,
  278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
];
const NEGRITA = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611,
  556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389,
  280, 389, 584, 0, 556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500,
  500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370,
  556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722,
  722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584,
  778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278,
  278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
];

// Código en Windows-1252, o 0 si esa letra no existe en el PDF.
function codigo(c) {
  const u = c.codePointAt(0);
  if (u >= 32 && u < 127 || u >= 160 && u < 256) return u;
  const i = CP1252.indexOf(c);
  return i >= 0 && u > 255 ? 128 + i : 0;
}
const paraPdf = t => limpiar(t).normalize("NFC").replace(/\t/g, "    ").replace(/[\u2002-\u200a\u202f]/g, " ").replace(/\u2212/g, "-");

// Los caracteres (emojis, otros alfabetos…) que el PDF no puede escribir.
export function fueraDelPdf(texto) {
  return [...new Set([...paraPdf(texto)].filter(c => c !== "\n" && !codigo(c)))];
}

export function aPdf(doc, titulo) {
  const ANCHO = 595.28, ALTO = 841.89, MARGEN = 71;
  const paginas = [];
  let y = 0;
  const num = n => +n.toFixed(2);

  const pieza = (texto, r, tam) => {
    const b = [...texto].map(c => codigo(c) || 63), tabla = r.bold ? NEGRITA : NORMAL;
    return { b, r, ancho: b.reduce((s, c) => s + tabla[c - 32], 0) * tam / 1000 };
  };

  // Un bloque a renglones de piezas; una palabra (varias piezas si cambia de formato) no se parte salvo que no quepa sola.
  function renglones(tramos, util, tam) {
    const res = [];
    let linea = [], largo = 0, palabra = [];
    const cerrar = ultimo => {
      while (linea.at(-1)?.espacio) linea.pop();
      res.push({ piezas: linea, ultimo });
      linea = [];
      largo = 0;
    };
    const meter = p => { linea.push(p); largo += p.ancho; };
    const volcar = () => {
      const an = palabra.reduce((s, p) => s + p.ancho, 0);
      if (largo + an > util && linea.length) cerrar(false);
      if (an <= util) palabra.forEach(meter);
      else for (const p of palabra) for (const c of p.b) {
        const l = pieza(" ", p.r, tam);
        l.b = [c];
        l.ancho = (p.r.bold ? NEGRITA : NORMAL)[c - 32] * tam / 1000;
        if (largo + l.ancho > util) cerrar(false);
        meter(l);
      }
      palabra = [];
    };
    for (const r of tramos) {
      for (const t of paraPdf(r.t).match(/\n| +|[^ \n]+/g) || []) {
        if (t === "\n") { volcar(); cerrar(true); }
        else if (t[0] === " ") { volcar(); if (linea.length || !res.length) meter({ ...pieza(t, r, tam), espacio: true }); }
        else palabra.push(pieza(t, r, tam));
      }
    }
    volcar();
    cerrar(true);
    return res;
  }

  function escribir(piezas, x, tam, extra = 0) {
    const ops = paginas.at(-1);
    for (const p of piezas) {
      const an = p.ancho + (p.espacio ? extra : 0);
      if (p.r.highlight) ops.push(`1 0.94 0.62 rg ${num(x)} ${num(y - tam * 0.25)} ${num(an)} ${num(tam * 1.15)} re f 0 g`);
      const fuente = 1 + (p.r.bold ? 1 : 0) + (p.r.italic ? 2 : 0);
      if (!p.espacio || !extra) ops.push(`BT /F${fuente} ${tam} Tf ${num(x)} ${num(y)} Td <${p.b.map(c => c.toString(16).padStart(2, "0")).join("")}> Tj ET`);
      if (p.r.underline) ops.push(`${num(x)} ${num(y - tam * 0.14)} ${num(an)} ${num(tam * 0.06)} re f`);
      if (p.r.strike) ops.push(`${num(x)} ${num(y + tam * 0.26)} ${num(an)} ${num(tam * 0.06)} re f`);
      x += an;
    }
  }

  const pasar = () => { paginas.push([]); y = ALTO - MARGEN; };
  pasar();
  let previo = null;
  for (const b of bloques(doc)) {
    const tam = [11, 18, 14, 12][b.titulo], inter = tam * 1.45;
    const izq = MARGEN + (b.lista?.nivel || 0) * 20 + (b.cita ? 24 : 0), util = ANCHO - MARGEN - (b.cita ? 24 : 0) - izq;
    const tramos = b.titulo ? b.tramos.map(r => ({ ...r, bold: true })) : b.cita ? b.tramos.map(r => ({ ...r, italic: true })) : b.tramos;
    if (previo) y -= b.titulo ? 14 : b.lista && previo.lista ? 2 : 8;
    // Un título no se queda solo al pie de la página.
    if (b.titulo && y - inter * 3 < MARGEN) pasar();
    renglones(tramos, util, tam).forEach((l, i) => {
      if (y - inter < MARGEN) pasar();
      y -= inter;
      const marca = i ? "" : marcaDe(b.lista);
      if (marca) { const m = pieza(marca, {}, tam); escribir([m], izq - 6 - m.ancho, tam); }
      const an = l.piezas.reduce((s, p) => s + p.ancho, 0), huecos = l.piezas.filter(p => p.espacio).length;
      const x = b.alin === "center" ? izq + (util - an) / 2 : b.alin === "right" ? izq + util - an : izq;
      escribir(l.piezas, x, tam, b.alin === "justify" && !l.ultimo && huecos ? (util - an) / huecos : 0);
    });
    previo = b;
  }
  if (paginas.length > 1) paginas.forEach((ops, i) => {
    const p = pieza(`${i + 1} / ${paginas.length}`, {}, 9);
    ops.push(`0.4 g BT /F1 9 Tf ${num((ANCHO - p.ancho) / 2)} 40 Td <${p.b.map(c => c.toString(16)).join("")}> Tj ET`);
  });

  const utf16 = s => "<FEFF" + [...Array(s.length)].map((_, i) => s.charCodeAt(i).toString(16).padStart(4, "0")).join("") + ">";
  const n = paginas.length, letra = f => `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica${f} /Encoding /WinAnsiEncoding >>`;
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R /Lang (es-ES) >>",
    `<< /Type /Pages /Count ${n} /Kids [${paginas.map((_, i) => `${8 + 2 * i} 0 R`).join(" ")}] >>`,
    `<< /Title ${utf16(titulo)} >>`,
    letra(""), letra("-Bold"), letra("-Oblique"), letra("-BoldOblique"),
  ];
  paginas.forEach((ops, i) => {
    const s = ops.join("\n");
    objetos.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ANCHO} ${ALTO}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R /F4 7 0 R >> >> /Contents ${9 + 2 * i} 0 R >>`,
      `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  let pdf = "%PDF-1.4\n";  // todo es ASCII: un carácter, un byte
  const pos = objetos.map((o, i) => { const p = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${pos.map(p => String(p).padStart(10, "0") + " 00000 n \n").join("")}` +
    `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([pdf], { type: "application/pdf" });
}

// ---- Subtítulos: el texto como está ahora, con el tiempo de las palabras reconocidas ----

// bloques: de editor.porBloques(). tiempo(id): la palabra {a, b} si es de la grabación elegida, o null.
export function aSrt(bloquesConId, tiempo) {
  const MAX_LETRAS = 84, MAX_SEGUNDOS = 6;
  const rotulos = [];
  for (const b of bloquesConId) {
    let r = null;
    for (const p of b) {
      const t = tiempo(p.id);
      if (!t) { if (r) r.texto += p.texto; continue; }
      const corta = r && (r.texto.length + p.texto.trim().length > MAX_LETRAS || t.b - r.a > MAX_SEGUNDOS || t.a - r.b > 1 || /[.!?…]\s*$/.test(r.texto) && r.texto.length > 25);
      if (!r || corta) rotulos.push(r = { a: t.a, b: t.b, texto: "" });
      r.texto += p.texto;
      r.b = Math.max(r.b, t.b);
    }
  }
  rotulos.sort((x, y) => x.a - y.a);
  const hora = s => new Date(Math.round(s * 1000)).toISOString().slice(11, 23).replace(".", ",");
  const partir = t => {
    t = limpiar(t).replace(/\s+/g, " ").trim();
    if (t.length <= 42) return t;
    let corte = -1;
    for (let i = 0; i < t.length; i++) if (t[i] === " " && Math.abs(i - t.length / 2) < Math.abs(corte - t.length / 2)) corte = i;
    return corte < 0 ? t : t.slice(0, corte) + "\r\n" + t.slice(corte + 1);
  };
  const srt = rotulos.map((r, i) => `${i + 1}\r\n${hora(r.a)} --> ${hora(Math.min(r.b + 0.3, Math.max(r.b, rotulos[i + 1]?.a ?? Infinity)))}\r\n${partir(r.texto)}\r\n`).join("\r\n");
  return new Blob(["\ufeff" + srt], { type: "application/x-subrip" });
}
