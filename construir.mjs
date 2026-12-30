// Junta src/ y recursos/ en un solo archivo que se abre con doble clic: dist/dictado.html
//   node construir.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const raiz = new URL(".", import.meta.url);
const leer = r => readFileSync(new URL(r, raiz), "utf8");
const RECURSOS = ["motor-relaxed.wasm", "motor.wasm", "silero_vad.onnx", "tinypar.tpar", "modelo.tzf"];

const piezas = {
  "licencias": () => leer("licencias/tinyasr-LICENSE.txt").replace(/&/g, "&amp;").replace(/</g, "&lt;") + "\n\n" + leer("licencias/silero-vad-LICENSE.txt"),
  "recursos": () => RECURSOS.map(n =>
    `<script id="r-${n}" type="application/octet-stream">${readFileSync(new URL(`recursos/${n}.gz`, raiz)).toString("base64")}</script>`).join("\n"),
};
const html = leer("src/index.html").replace(/\/\*\{(.+?)\}\*\//g, (_, n) => {
  const t = piezas[n] ? piezas[n]() : leer("src/" + n);
  if (n.endsWith(".js") && /<\/script/i.test(t)) throw new Error(`src/${n} contiene </script`);
  return t;
});
mkdirSync(new URL("dist/", raiz), { recursive: true });
writeFileSync(new URL("dist/dictado.html", raiz), html);
console.log(`dist/dictado.html: ${(html.length / 1e6).toFixed(1)} MB`);
