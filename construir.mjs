// Junta src/, recursos/ y las bibliotecas en un solo archivo que se abre con doble clic: dist/dictado.html
//   npm install && npm run construir
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { build } from "esbuild";

const raiz = new URL(".", import.meta.url);
const leer = (r, modo = "utf8") => readFileSync(new URL(r, raiz), modo);
const RECURSOS = ["motor-relaxed.wasm", "motor.wasm", "silero_vad.onnx", "tinypar.tpar", "modelo.tzf"];

// Un módulo y todo lo que importa, en un solo script.
async function empaquetar(entrada) {
  const r = await build({ entryPoints: [new URL(entrada, raiz).pathname], bundle: true, minify: true, format: "iife", target: "es2022", write: false, legalComments: "none", charset: "utf8" });
  return r.outputFiles[0].text;
}

const fuente = (familia, archivo, estilo) => `@font-face { font-family: "${familia}"; font-style: ${estilo}; font-weight: 200 900; ` +
  `src: url(data:font/woff2;base64,${leer(`node_modules/@fontsource-variable/${archivo}.woff2`, "base64")}) format("woff2"); }`;
const licencia = (nombre, ruta) => `${"=".repeat(20)} ${nombre} ${"=".repeat(20)}\n\n${leer(ruta).trim()}\n`;

const iconos = new Set();
const icono = n => { iconos.add(n); return `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`; };

const piezas = {
  "app": await empaquetar("src/app.js"),
  "mp3": await empaquetar("src/mp3.js"),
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
  "recursos": RECURSOS.map(n => `<script id="r-${n}" type="application/octet-stream">${leer(`recursos/${n}.gz`, "base64")}</script>`).join("\n"),
};
for (const n of ["app", "mp3", "motor.js"]) if (/<\/script/i.test(piezas[n])) throw new Error(n + " contiene </script");
for (const m of leer("src/app.js").matchAll(/icono\("([\w-]+)"/g)) iconos.add(m[1]);

let html = leer("src/index.html").replace(/\{\{([\w-]+)\}\}/g, (_, n) => icono(n));
piezas.iconos = `<svg hidden>${[...iconos].map(n => `<symbol id="i-${n}" viewBox="0 0 24 24">${leer(`node_modules/lucide-static/icons/${n}.svg`).replace(/<!--.*?-->|<\/?svg[^>]*>/gs, "").replace(/\s+/g, " ").trim()}</symbol>`).join("")}</svg>`;
html = html.replace(/\/\*\{(.+?)\}\*\//g, (_, n) => piezas[n] ?? (() => { throw new Error("falta " + n); })());

mkdirSync(new URL("dist/", raiz), { recursive: true });
writeFileSync(new URL("dist/dictado.html", raiz), html);
console.log(`dist/dictado.html: ${(html.length / 1e6).toFixed(1)} MB (código: ${(piezas.app.length / 1e3).toFixed(0)} kB)`);
