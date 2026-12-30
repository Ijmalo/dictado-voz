// Pasa grabaciones de FLEURS (español) por src/motor.js como si llegaran del micrófono y mide errores y velocidad.
//   node pruebas/precision.mjs <carpeta es_419 de FLEURS> [cuántas] [beam] [ahorro] [motor]
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
const [dir, cuantas = "24", beam = "4", ahorro = "1", motor = "motor-relaxed"] = process.argv.slice(2);
const raiz = new URL("..", import.meta.url).pathname;
const rec = n => { const b = readFileSync(`${raiz}recursos/${n}.gz`); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
let alRecibir;
const g = { WebAssembly, TextDecoder, TextEncoder, Uint8Array, Float32Array, Blob, DecompressionStream, Response, performance, atob, JSON, Promise, Error, String,
  postMessage: m => alRecibir(m) };
vm.createContext(g);
vm.runInContext(readFileSync(raiz + "src/motor.js", "utf8").replace(/const BEAM = \d+/, "const BEAM = " + beam).replace(/const AHORRO = \d+/, "const AHORRO = " + ahorro), g);
const errores = [];
let palabras = [], listo;
alRecibir = m => {
  if (m.tipo === "error") errores.push(m), console.error(m);
  if (m.tipo === "listo") listo = m;
  if (m.tipo === "eventos") for (const e of m.ev) {
    if (e.type === "commit") palabras.push(...e.words);
    if (e.type === "replace") palabras = [...e.words];
  }
};
const enviar = d => g.onmessage({ data: d });
await enviar({ tipo: "iniciar", motores: [rec(motor + ".wasm")], modelo: rec("modelo.tzf"), vad: rec("silero_vad.onnx"), parrafos: rec("tinypar.tpar"), idioma: "es" });
console.log("carga", listo.ms.toFixed(0), "ms; idiomas", listo.idiomas.join(" "));
const norm = s => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ");
function dist(a, b) { let f = b.map((_, i) => i + 1); f.unshift(0); a.forEach((p, i) => { let d = f[0]; f[0] = i + 1; b.forEach((q, j) => { const t = f[j + 1]; f[j + 1] = Math.min(t + 1, f[j] + 1, d + (p !== q)); d = t; }); }); return f[b.length]; }
let err = 0, tot = 0, seg = 0, cpu = 0, peor = 0;
const filas = readFileSync(dir + "/dev.tsv", "utf8").split("\n").map(l => l.split("\t")).filter(l => l[1] && existsSync(`${dir}/audio/dev/${l[1]}`)).sort((a, b) => a[1] < b[1] ? -1 : 1).slice(0, +cuantas);
for (const f of filas) {
  const b = readFileSync(`${dir}/audio/dev/${f[1]}`), i = b.indexOf("data") + 8;
  const pcm = new Float32Array(b.buffer.slice(b.byteOffset + i, b.byteOffset + i + ((b.length - i) & ~3)));
  palabras = [];
  await enviar({ tipo: "empezar" });
  for (let o = 0; o < pcm.length; o += 640) { const t = performance.now(); await enviar({ tipo: "audio", x: pcm.slice(o, o + 640) }); const d = performance.now() - t; cpu += d; peor = Math.max(peor, d); }
  const t = performance.now(); await enviar({ tipo: "parar" }); cpu += performance.now() - t;
  const texto = palabras.map((w, k) => (k && !w.join ? " " : "") + w.text).join("");
  const r = norm(f[3]), h = norm(texto), d = dist(r, h);
  err += d; tot += r.length; seg += pcm.length / 16000;
  if (filas.indexOf(f) < 5) console.log(`  [${d}/${r.length}] ${texto}\n        ref: ${f[2]}`);
}
console.log(`beam ${beam} ahorro ${ahorro} ${motor}: ${filas.length} audios, ${seg.toFixed(0)} s, WER ${(100 * err / tot).toFixed(1)} %, ${(seg * 1000 / cpu).toFixed(1)}x tiempo real, peor bloque ${peor.toFixed(0)} ms`);
if (errores.length) process.exit(1);
