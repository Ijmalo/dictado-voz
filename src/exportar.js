// Texto a TXT, PDF, Word (.docx) y OpenDocument (.odt), sin bibliotecas. Cada función devuelve un Blob.
// Una línea en blanco separa párrafos; un salto simple es un salto de línea dentro del párrafo.

const limpiar = t => t.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").toWellFormed();
const enParrafos = t => limpiar(t).trim().split(/\n{2,}/).map(p => p.split("\n"));
const xml = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const CAB = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ---- Texto plano: con marca UTF-8 y saltos de Windows, para que las tildes salgan bien en cualquier programa ----

function aTxt(texto) {
  return new Blob(["\ufeff" + limpiar(texto).replace(/\n/g, "\r\n")], { type: "text/plain" });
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

function zip(archivos, tipo) {
  const partes = [], indice = [];
  const f = new Date();
  const hora = f.getHours() << 11 | f.getMinutes() << 5 | f.getSeconds() >> 1;
  const dia = f.getFullYear() - 1980 << 9 | f.getMonth() + 1 << 5 | f.getDate();
  let pos = 0;
  for (const [nombre, contenido] of archivos) {
    const n = new TextEncoder().encode(nombre), d = new TextEncoder().encode(contenido);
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

function aDocx(texto) {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const linea = l => l.split("\t").map(t => `<w:t xml:space="preserve">${xml(t)}</w:t>`).join("<w:tab/>");
  const cuerpo = enParrafos(texto).map(p => `<w:p><w:r>${p.map(linea).join("<w:br/>")}</w:r></w:p>`).join("");
  return zip([
    ["[Content_Types].xml", CAB + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'],
    ["_rels/.rels", CAB + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ["word/_rels/document.xml.rels", CAB + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ["word/styles.xml", CAB + `<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>` +
      '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-ES"/>' +
      '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>'],
    ["word/document.xml", CAB + `<w:document ${W}><w:body>${cuerpo}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
      '<w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'],
  ], "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}

// ---- OpenDocument ----

function aOdt(texto) {
  const TIPO = "application/vnd.oasis.opendocument.text";
  const NS = ["office", "style", "text"].map(n => `xmlns:${n}="urn:oasis:names:tc:opendocument:xmlns:${n}:1.0"`).join(" ") +
    ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.3"';
  // ODF junta los espacios seguidos y se come los del principio de línea: van como <text:s/>.
  const linea = l => xml(l).replace(/^ +| {2,}/g, e => `<text:s text:c="${e.length}"/>`).replace(/\t/g, "<text:tab/>");
  const cuerpo = enParrafos(texto).map(p => `<text:p text:style-name="Standard">${p.map(linea).join("<text:line-break/>")}</text:p>`).join("");
  return zip([
    ["mimetype", TIPO],  // tiene que ir el primero y sin comprimir
    ["META-INF/manifest.xml", CAB.replace(' standalone="yes"', "") + '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">' +
      `<manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${TIPO}"/>` +
      '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' +
      '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>'],
    ["styles.xml", CAB + `<office:document-styles ${NS}><office:font-face-decls><style:font-face style:name="Calibri" svg:font-family="Calibri"/></office:font-face-decls>` +
      '<office:styles><style:style style:name="Standard" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.28cm" fo:line-height="115%"/>' +
      '<style:text-properties style:font-name="Calibri" fo:font-size="11pt" fo:language="es" fo:country="ES"/></style:style></office:styles>' +
      '<office:automatic-styles><style:page-layout style:name="A4"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin="2.5cm"/></style:page-layout></office:automatic-styles>' +
      '<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="A4"/></office:master-styles></office:document-styles>'],
    ["content.xml", CAB + `<office:document-content ${NS}><office:body><office:text>${cuerpo}</office:text></office:body></office:document-content>`],
  ], TIPO);
}

// ---- PDF: A4, Helvetica (la trae todo lector de PDF, así que no hay que incrustar letras) ----

// Códigos 128-159 de Windows-1252, que no coinciden con Unicode.
const CP1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
// Anchuras de Helvetica en milésimas, del código 32 al 255.
const ANCHOS = [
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

// Código en Windows-1252, o 0 si esa letra no existe en el PDF.
function codigo(c) {
  const u = c.codePointAt(0);
  if (u >= 32 && u < 127 || u >= 160 && u < 256) return u;
  const i = CP1252.indexOf(c);
  return i >= 0 && u > 255 ? 128 + i : 0;
}
const paraPdf = t => limpiar(t).normalize("NFC").replace(/\t/g, "    ").replace(/[\u2002-\u200a\u202f]/g, " ").replace(/\u2212/g, "-");

// Los caracteres (emojis, otros alfabetos…) que el PDF no puede escribir.
function fueraDelPdf(texto) {
  return [...new Set([...paraPdf(texto)].filter(c => c !== "\n" && !codigo(c)))];
}

function aPdf(texto, titulo) {
  const ANCHO = 595.28, ALTO = 841.89, MARGEN = 71, CUERPO = 11, INTER = 16, ENTRE = 8;
  const bytes = s => [...s].map(c => codigo(c) || 63);
  const mide = b => b.reduce((s, c) => s + ANCHOS[c - 32], 0) * CUERPO / 1000;
  const util = ANCHO - 2 * MARGEN;

  // Parte una línea en renglones que quepan; una palabra más ancha que la página se corta.
  function renglones(l) {
    const res = [];
    let r = [];
    for (const trozo of l.match(/\s*\S+/g) || []) {
      let b = bytes(trozo);
      if (r.length && mide(r) + mide(b) > util) { res.push(r); r = []; b = bytes(trozo.trimStart()); }
      for (const c of b) {
        if (mide(r) + mide([c]) > util) { res.push(r); r = []; }
        r.push(c);
      }
    }
    res.push(r);
    return res;
  }

  const paginas = [];
  let y = 0;
  const poner = r => {
    if (!paginas.length || y < MARGEN) { paginas.push([]); y = ALTO - MARGEN - CUERPO; }
    const hex = r.map(c => c.toString(16).padStart(2, "0")).join("");
    paginas.at(-1).push(`BT /F1 ${CUERPO} Tf ${MARGEN} ${y.toFixed(2)} Td <${hex}> Tj ET`);
    y -= INTER;
  };
  for (const p of enParrafos(paraPdf(texto))) {
    for (const l of p) renglones(l).forEach(poner);
    y -= ENTRE;
  }

  const utf16 = s => "<FEFF" + [...Array(s.length)].map((_, i) => s.charCodeAt(i).toString(16).padStart(4, "0")).join("") + ">";
  const n = paginas.length, objetos = [
    "<< /Type /Catalog /Pages 2 0 R /Lang (es-ES) >>",
    `<< /Type /Pages /Count ${n} /Kids [${paginas.map((_, i) => `${5 + 2 * i} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Title ${utf16(titulo)} >>`,
  ];
  paginas.forEach((ops, i) => {
    const s = ops.join("\n");
    objetos.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ANCHO} ${ALTO}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${6 + 2 * i} 0 R >>`,
      `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  let pdf = "%PDF-1.4\n";  // todo es ASCII: un carácter, un byte
  const pos = objetos.map((o, i) => { const p = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${pos.map(p => String(p).padStart(10, "0") + " 00000 n \n").join("")}` +
    `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([pdf], { type: "application/pdf" });
}
