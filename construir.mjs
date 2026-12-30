// Crea las dos formas de la aplicación a partir del mismo código:
//   dist/dictado.html   un solo archivo con todo dentro, que se abre con doble clic y no se conecta a nada
//   dist/web/           la carpeta para publicar en cualquier servidor https, en la raíz o en una subcarpeta
//
//   npm install && npm run construir
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { build } from "esbuild";

const raiz = new URL(".", import.meta.url);
const leer = (r, modo = "utf8") => readFileSync(new URL(r, raiz), modo);
const RECURSOS = ["motor-relaxed.wasm", "motor.wasm", "silero_vad.onnx", "tinypar.tpar", "modelo.tzf"];

// Un módulo y todo lo que importa, en un solo script.
async function empaquetar(entrada, minify = true) {
  const r = await build({ entryPoints: [new URL(entrada, raiz).pathname], bundle: true, minify, format: "iife", target: "es2022", write: false, legalComments: "none", charset: "utf8" });
  return r.outputFiles[0].text;
}

const fuente = (familia, archivo, estilo) => `@font-face { font-family: "${familia}"; font-style: ${estilo}; font-weight: 200 900; ` +
  `src: url(data:font/woff2;base64,${leer(`node_modules/@fontsource-variable/${archivo}.woff2`, "base64")}) format("woff2"); }`;
const licencia = (nombre, ruta) => `${"=".repeat(20)} ${nombre} ${"=".repeat(20)}\n\n${leer(ruta).trim()}\n`;

const iconos = new Set();
const icono = n => { iconos.add(n); return `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`; };

const piezas = {
  "app": await empaquetar("src/app.js"),
  "mp3": await empaquetar("src/mp3.js", false),  // legible y en su propio bloque: la LGPL pide poder cambiar lamejs
  "estilos.css": leer("src/estilos.css").replace("/*{fuentes}*/", () => [
    fuente("Hanken Grotesk Variable", "hanken-grotesk/files/hanken-grotesk-latin-wght-normal", "normal"),
    fuente("Literata Variable", "literata/files/literata-latin-wght-normal", "normal"),
    fuente("Literata Variable", "literata/files/literata-latin-wght-italic", "italic"),
  ].join("\n")),
  "motor.js": leer("src/motor.js"),
  "licencias": [
    licencia("tinyasr", "licencias/tinyasr-LICENSE.txt"), licencia("Silero VAD", "licencias/silero-vad-LICENSE.txt"),
    licencia("TipTap", "node_modules/@tiptap/core/LICENSE.md"), licencia("ProseMirror", "node_modules/prosemirror-model/LICENSE"),
    licencia("lamejs", "node_modules/@breezystack/lamejs/LICENSE"), licencia("LGPL 3.0 (lamejs)", "licencias/LGPL-3.0.txt"), licencia("GPL 3.0 (la completa la LGPL)", "licencias/GPL-3.0.txt"), licencia("jsdiff", "node_modules/diff/LICENSE"),
    licencia("Lucide", "node_modules/lucide-static/LICENSE"), licencia("Hanken Grotesk", "node_modules/@fontsource-variable/hanken-grotesk/LICENSE"),
    licencia("Literata", "node_modules/@fontsource-variable/literata/LICENSE"),
  ].join("\n").replace(/&/g, "&amp;").replace(/</g, "&lt;"),
};
for (const n of ["app", "mp3", "motor.js"]) if (/<\/script/i.test(piezas[n])) throw new Error(n + " contiene </script");
for (const m of leer("src/app.js").matchAll(/icono\("([\w-]+)"/g)) iconos.add(m[1]);

const plantilla = leer("src/index.html").replace(/\{\{([\w-]+)\}\}/g, (_, n) => icono(n));
piezas.iconos = `<svg hidden>${[...iconos].map(n => `<symbol id="i-${n}" viewBox="0 0 24 24">${leer(`node_modules/lucide-static/icons/${n}.svg`).replace(/<!--.*?-->|<\/?svg[^>]*>/gs, "").replace(/\s+/g, " ").trim()}</symbol>`).join("")}</svg>`;
const montar = propias => plantilla.replace(/\/\*\{(.+?)\}\*\//g, (_, n) => propias[n] ?? piezas[n] ?? (() => { throw new Error("falta " + n); })());
const huella = b => createHash("sha256").update(b).digest("hex").slice(0, 10);
const escribir = (r, b) => writeFileSync(new URL("dist/" + r, raiz), b);

// ---- Archivo suelto ----

mkdirSync(new URL("dist/", raiz), { recursive: true });
const suelto = montar({
  "nota-red": "La página no puede conectarse a ningún sitio: el audio y el texto no salen del ordenador.",
  "conexion": "'none'", "imagenes": "", "cabecera": "", "recursos-web": "",
  "recursos": RECURSOS.map(n => `<script id="r-${n}" type="application/octet-stream">${leer(`recursos/${n}.gz`, "base64")}</script>`).join("\n"),
});
escribir("dictado.html", suelto);
console.log(`dist/dictado.html: ${(suelto.length / 1e6).toFixed(1)} MB (código: ${(piezas.app.length / 1e3).toFixed(0)} kB)`);

// ---- Web ----

rmSync(new URL("dist/web/", raiz), { recursive: true, force: true });
mkdirSync(new URL("dist/web/recursos/", raiz), { recursive: true });
// Con la huella en el nombre: cada versión de un recurso tiene su dirección y se puede guardar para siempre. Y con
// extensión .bin, para que ningún servidor lo descomprima por su cuenta al ver un .gz.
const publicados = Object.fromEntries(RECURSOS.map(n => {
  const b = leer(`recursos/${n}.gz`, null), url = `recursos/${n}.${huella(b)}.bin`;
  escribir("web/" + url, b);
  return [n, [url, b.length]];
}));
const web = montar({
  "nota-red": "La página solo puede conectarse a su propia dirección, para descargarse ella y el modelo. El código no envía nada.",
  "conexion": "'self'", "imagenes": "'self'",
  "cabecera": '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="icono-180.png">\n<meta name="apple-mobile-web-app-title" content="Dictado">',
  "recursos-web": `<script>window.RECURSOS = ${JSON.stringify(publicados)};</script>`, "recursos": "",
}).replace("default-src 'none';", "default-src 'none'; manifest-src 'self';").replace("worker-src blob:;", "worker-src blob: 'self';");
escribir("web/index.html", web);
escribir("web/sw.js", leer("src/sw.js").replace("/*{version}*/", huella(web)).replace("/*{recursos}*/", JSON.stringify(Object.values(publicados).map(r => r[0]))));
escribir("web/manifest.webmanifest", leer("src/manifest.webmanifest"));
for (const n of [180, 512]) escribir(`web/icono-${n}.png`, leer(`src/icono-${n}.png`, null));
escribir("web/.nojekyll", "");
console.log(`dist/web/: página de ${(web.length / 1e6).toFixed(1)} MB y ${(Object.values(publicados).reduce((s, r) => s + r[1], 0) / 1e6).toFixed(1)} MB de modelo`);
