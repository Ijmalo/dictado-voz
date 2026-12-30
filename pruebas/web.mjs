// Publica dist/web en un servidor propio, dentro de una subcarpeta, y la recorre en Chrome con pantalla táctil. El
// servidor apunta todo lo que recibe: tiene que ser solo la descarga de la aplicación y del modelo.
//   node pruebas/web.mjs <telefono|tableta> <micrófono.wav> <carpeta de salida>
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
const { chromium } = createRequire(process.env.PLAYWRIGHT || import.meta.url)("playwright");
const [cual, mic, salida] = process.argv.slice(2);
mkdirSync(salida, { recursive: true });
const recibido = [], tipos = { html: "text/html; charset=utf-8", js: "text/javascript", png: "image/png", webmanifest: "application/manifest+json" };
const servidor = createServer((q, r) => {
  let cuerpo = 0;
  q.on("data", d => cuerpo += d.length).on("end", () => {
    recibido.push({ metodo: q.method, url: q.url, cuerpo });
    try {
      const n = q.url.replace(/^\/app\//, "").replace(/\?.*/, "") || "index.html", b = readFileSync(new URL("../dist/web/" + n, import.meta.url));
      r.writeHead(200, { "content-type": tipos[n.split(".").pop()] || "application/octet-stream", "content-length": b.length }).end(b);
    } catch { r.writeHead(404).end(); }
  });
});
await new Promise(f => servidor.listen(0, "127.0.0.1", f));
const U = `http://127.0.0.1:${servidor.address().port}/app/`;
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${mic}%noloop`] });
const ctx = await b.newContext({ viewport: cual === "tableta" ? { width: 1024, height: 768 } : { width: 390, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, acceptDownloads: true });
const p = await ctx.newPage(), consola = [];
let mal = 0;
p.on("console", m => (m.type() === "error" || m.type() === "warning") && consola.push(m.text()));
p.on("pageerror", e => consola.push(String(e.stack || e)));
const ver = (que, bien, extra = "") => { if (!bien) mal++; console.log(bien ? "  bien " : "  MAL  ", que, extra); };
const hasta = (f, t = 60000) => p.waitForFunction(f, null, { timeout: t, polling: 60 });
const listo = t => hasta(() => !document.querySelector("#abrir").disabled && !document.querySelector("#abrir").hidden && document.querySelector("#tarea").hidden, t);
const texto = () => p.evaluate(() => document.querySelector(".tiptap").innerText.trim());
const foto = n => p.screenshot({ path: `${salida}/${cual}-${n}.png` });
const cabe = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight);

let t = Date.now();
await p.goto(U); await listo();
console.log(cual + ": primera apertura", Date.now() - t, "ms");
ver("nada se sale de la pantalla", await cabe());
await foto("1-vacio");
await p.tap("#dictar"); await hasta(() => document.body.classList.contains("dictando"));
await p.waitForTimeout(12000);
await foto("2-dictando");
await p.tap("#dictar"); await listo();
await foto("3-hecho");
const escrito = await texto();
ver("dicta", /población original/.test(escrito), escrito.slice(0, 60));
ver("el texto no está en edición hasta pedirlo", await p.evaluate(() => document.querySelector(".tiptap").contentEditable) === "false");
await p.locator("[data-p]").nth(6).tap(); await p.waitForTimeout(300);
ver("tocar una palabra lleva a su momento", (await p.textContent("#tiempo")) !== "0:00", await p.textContent("#tiempo"));
await p.tap("#editar"); await p.waitForTimeout(200);
ver("Editar lo abre", await p.evaluate(() => document.querySelector(".tiptap").contentEditable) === "true");
await foto("4-editando");
ver("sigue cabiendo", await cabe());
await p.tap("#editar");
await p.tap("#exportar"); await foto("5-menu"); await p.tap("#juntos"); await foto("6-juntos");
const [d] = await Promise.all([p.waitForEvent("download"), p.tap("#dlg-juntos .principal")]);
await d.saveAs(`${salida}/${cual}.zip`);
ver("descarga texto y audio juntos", d.suggestedFilename().endsWith(".zip"), d.suggestedFilename());
await p.waitForTimeout(800);
const antes = recibido.length, resumen = {};
for (const r of recibido) resumen[`${r.metodo} ${r.url}`] = (resumen[`${r.metodo} ${r.url}`] || 0) + 1;
console.log("  el servidor ha recibido:", resumen);
ver("solo descargas, sin contenido", recibido.every(r => r.metodo === "GET" && !r.cuerpo && !r.url.includes("?")));
// Sin servidor: ni la página ni el modelo pueden venir de la red.
await p.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
servidor.closeAllConnections(); servidor.close();
t = Date.now();
await p.reload(); await listo();
ver("se abre con el servidor apagado", (await texto()) === escrito, `${Date.now() - t} ms`);
await p.tap("#dictar"); await p.waitForTimeout(6000);
if (await p.evaluate(() => document.body.classList.contains("dictando"))) await p.tap("#dictar");
await listo();
ver("y dicta sin conexión", (await texto()).length > escrito.length + 20);
ver("nada más ha llegado al servidor", recibido.length === antes);
ver("sin errores", !consola.filter(c => !/ERR_CONNECTION_REFUSED/.test(c)).length, consola.join("\n"));
await b.close();
process.exit(mal ? 1 : 0);
