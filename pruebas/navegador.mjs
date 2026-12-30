// Abre dist/dictado.html como lo haría un doble clic (file://) en Chrome, con una grabación haciendo de micrófono.
//   node pruebas/navegador.mjs <micrófono.wav> <carpeta de salida> [archivos de audio…]
// Necesita Playwright y Chrome (ruta en CHROME).
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const { chromium } = createRequire(process.env.PLAYWRIGHT || import.meta.url)("playwright");
const [mic, salida, ...audios] = process.argv.slice(2);
const pagina = process.env.PAGINA || new URL("../dist/dictado.html", import.meta.url).href;
const b = await chromium.launch({
  executablePath: process.env.CHROME, headless: true,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${mic}%noloop`],
});
const p = await (await b.newContext({ viewport: { width: 1200, height: 760 }, acceptDownloads: true })).newPage();
const fallos = [], red = [];
const t0 = Date.now(), seg = () => ((Date.now() - t0) / 1000).toFixed(1) + " s";
p.on("console", m => (m.type() === "error" || m.type() === "warning") && fallos.push(m.text()));
p.on("pageerror", e => fallos.push(String(e)));
p.on("request", r => /^https?:/.test(r.url()) && red.push(r.url()));
const estado = () => p.textContent("#estado");
const hasta = (f, t = 60000) => p.waitForFunction(f, null, { timeout: t, polling: 100 });

await p.goto(pagina);
await hasta(() => !document.querySelector("#dictar").disabled);
console.log("listo en", seg(), "| contexto seguro:", await p.evaluate(() => isSecureContext));
await p.screenshot({ path: salida + "/1-listo.png" });

if (mic !== "-") {
  await p.click("#dictar");
  await hasta(() => document.body.classList.contains("dictando"));
  const t1 = Date.now();
  let primera = 0, foto = false;
  while (Date.now() - t1 < +(process.env.SEGUNDOS || 34) * 1000) {
    const v = await p.evaluate(() => document.querySelector("#provisional").textContent + document.querySelector("#firme").textContent);
    if (v && !primera) { primera = Date.now() - t1; console.log("primeras palabras a los", primera, "ms de dictar:", v); }
    if (!foto && Date.now() - t1 > 14000) { foto = true; await p.screenshot({ path: salida + "/2-dictando.png" }); console.log("en vivo a los 14 s:", v); }
    await p.waitForTimeout(100);
  }
  const t2 = Date.now();
  await p.click("#dictar");
  await hasta(() => !document.querySelector("#texto").hidden);
  console.log("parar tarda", Date.now() - t2, "ms\nDICTADO:", await p.inputValue("#texto"));
}
for (const a of audios) {
  const antes = (await p.inputValue("#texto")).length, t = Date.now();
  await p.setInputFiles("#archivo", a);
  await p.waitForTimeout(150);
  await hasta(() => !document.querySelector("#dictar").disabled, 300000);
  console.log(a.split("/").pop(), Date.now() - t, "ms |", await estado(), "|", (await p.inputValue("#texto")).slice(antes).trim().slice(0, 90));
}
await p.click("#texto");
await p.keyboard.press("Control+End");
await p.keyboard.type("\n\nCorregido a mano: «ñandú», 5 € & <b>\n  segunda línea");
await p.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
await p.click("#copiar");
const texto = await p.inputValue("#texto");
console.log("copiado igual:", (await p.evaluate(() => navigator.clipboard.readText())) === texto);
for (const f of ["txt", "pdf", "docx", "odt"]) {
  const [d] = await Promise.all([p.waitForEvent("download"), p.click(`[data-formato=${f}]`)]);
  await d.saveAs(`${salida}/salida.${f}`);
  console.log("descarga", d.suggestedFilename());
}
writeFileSync(salida + "/esperado.txt", texto);
await p.screenshot({ path: salida + "/3-editado.png" });
await p.reload();
await hasta(() => !document.querySelector("#dictar").disabled);
console.log("recupera el texto al recargar:", (await p.inputValue("#texto")) === texto);
await p.click("#borrar");
const vacio = await p.inputValue("#texto") === "";
await p.click("#borrar");
console.log("borrar y deshacer:", vacio && (await p.inputValue("#texto")) === texto);
console.log("peticiones de red:", red.length, "| errores de consola:", fallos.length ? fallos : 0);
await b.close();
