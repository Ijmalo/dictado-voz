// Abre dist/dictado.html como lo haría un doble clic (file://) en Chrome, con una grabación haciendo de micrófono, y
// recorre la aplicación.
//   node pruebas/navegador.mjs <dictado|archivos|editor> <micrófono.wav> <carpeta de salida> [archivos de audio…]
// Necesita Playwright (PLAYWRIGHT: un archivo desde el que se pueda importar) y Chrome (ruta en CHROME).
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium } = createRequire(process.env.PLAYWRIGHT || import.meta.url)("playwright");
const [prueba, mic, salida, ...audios] = process.argv.slice(2);
mkdirSync(salida, { recursive: true });
const b = await chromium.launch({
  executablePath: process.env.CHROME, headless: true,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${mic}%noloop`],
});
const p = await (await b.newContext({ viewport: { width: 1320, height: 820 }, acceptDownloads: true, colorScheme: process.env.OSCURO ? "dark" : "light" })).newPage();
const consola = [], red = [];
let mal = 0;
p.on("console", m => (m.type() === "error" || m.type() === "warning") && consola.push(m.text()));
p.on("pageerror", e => consola.push(String(e.stack || e)));
p.on("request", r => /^https?:/.test(r.url()) && red.push(r.url()));
const ver = (que, bien, extra = "") => { if (!bien) mal++; console.log(bien ? "  bien " : "  MAL  ", que, extra); };
const hasta = (f, t = 60000) => p.waitForFunction(f, null, { timeout: t, polling: 60 });
const listo = (t) => hasta(() => !document.querySelector("#abrir").disabled && !document.querySelector("#abrir").hidden && document.querySelector("#tarea").hidden, t);
const texto = () => p.evaluate(() => document.querySelector(".tiptap").innerText.trim());
const foto = n => p.screenshot({ path: `${salida}/${prueba}-${n}.png` });
const bajar = async (menu, cual, nombre) => {
  await p.click(menu);
  const [d] = await Promise.all([p.waitForEvent("download"), p.click(cual)]);
  await d.saveAs(`${salida}/${nombre}`);
  return d.suggestedFilename();
};
const avisos = () => p.$$eval(".aviso span", l => l.map(x => x.textContent));

const t0 = Date.now();
await p.goto(new URL("../dist/dictado.html", import.meta.url).href);
await listo();
console.log(prueba + ": listo en", Date.now() - t0, "ms");

if (prueba === "dictado") {
  await foto("1-vacio");
  await p.click("#dictar");
  await hasta(() => document.body.classList.contains("dictando"));
  await p.waitForTimeout(13500);
  await foto("2-dictando");
  ver("se ve texto provisional", await p.evaluate(() => !!document.querySelector(".provisional")?.textContent.trim()));
  // Corregir una palabra anterior mientras se dicta.
  const antes = await texto();
  await p.evaluate(() => { const s = document.querySelector("[data-p$=':0']"); const r = document.createRange(); r.selectNodeContents(s); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await p.keyboard.type("Nunca");
  await p.click("#pausar");
  const pausa = await p.textContent("#tiempo");
  await p.waitForTimeout(1200);
  ver("la pausa detiene el tiempo", pausa === await p.textContent("#tiempo"));
  await p.click("#pausar");
  await p.waitForTimeout(12000);
  await p.click("#dictar");
  await hasta(() => !document.querySelector("#tarea").hidden);
  await foto("3-vuelta");
  await listo();
  console.log("  texto:", (await texto()).replace(/\n+/g, " ¶ "), "\n  avisos:", await avisos());
  ver("respeta la corrección hecha durante el dictado", (await texto()).startsWith("Nunca se han"), antes.slice(0, 30));
  // Ir al audio desde una palabra.
  const w = p.locator("[data-p]", { hasText: "lingüísticos" }).first();
  await w.click();
  await p.waitForTimeout(400);
  ver("pulsar una palabra lleva a su momento", /0:(1\d|2\d)/.test(await p.textContent("#tiempo")), await p.textContent("#tiempo"));
  await p.keyboard.press("F8");
  await p.waitForTimeout(1500);
  ver("suena y resalta la palabra", await p.evaluate(() => !!document.querySelector(".suena")), await p.evaluate(() => document.querySelector(".suena")?.textContent));
  await p.hover("#onda", { position: { x: 200, y: 20 } });
  await foto("4-sonando");
  await p.keyboard.press("F8");
  await p.click("#onda", { position: { x: 5, y: 20 } });
  await p.waitForTimeout(300);
  ver("pulsar la onda mueve el audio", (await p.textContent("#tiempo")) === "0:00");
  console.log("  audio:", await bajar("#bajar-audio", "[data-audio=mp3]", "voz.mp3"), "|", await bajar("#bajar-audio", "[data-audio=wav]", "voz.wav"));
  // Todo sigue ahí al recargar.
  const t = await texto(), tot = await p.textContent("#total");
  await p.waitForTimeout(1000);
  await p.reload();
  await listo();
  await p.waitForTimeout(500);
  ver("al recargar siguen el texto y el audio", (await texto()) === t && (await p.textContent("#total")) === tot, tot);
  await p.locator("[data-p]", { hasText: "lingüísticos" }).first().click();
  await p.waitForTimeout(400);
  ver("y las palabras siguen enlazadas", (await p.textContent("#tiempo")) !== "0:00");
  await p.click("#vuelta");
  await listo();
  ver("repetir la segunda vuelta no toca nada más", (await texto()) === t, String(await avisos()));
}

if (prueba === "archivos") {
  for (const a of audios) {
    if (a !== audios[0]) await p.click("#nueva");
    const t = Date.now();
    await p.setInputFiles("#archivo", a);
    await p.waitForTimeout(200);
    await listo(300000);
    const nombre = a.split("/").pop(), txt = await texto();
    ver(nombre, a.endsWith(".wma") ? /No puedo leer/.test(await avisos()) : /población original/.test(txt), `${Date.now() - t} ms, ${await p.textContent("#total")}, título «${await p.inputValue("#titulo")}», ${txt.slice(0, 50)}`);
  }
  ver("están en la lista", (await p.$$(".ficha")).length === audios.length - 1, (await p.$$(".ficha")).length);
  await p.fill("#filtro", "subcultura");
  ver("la búsqueda filtra", (await p.$$(".ficha")).length === audios.length - 1);
  await foto("1-lista");
  await p.click(".ficha:nth-of-type(2) > button:first-child").catch(() => {});
  await p.waitForTimeout(400);
  console.log("  srt:", await bajar("#exportar", "[data-exportar=srt]", "sub.srt"));
  await p.locator(".ficha").first().hover();
  await p.locator(".ficha .icono").first().click();
  await p.click("#conf-si");
  await p.waitForTimeout(500);
  ver("se elimina una", (await p.$$(".ficha")).length === audios.length - 2);
}

if (prueba === "editor") {
  const orden = o => p.click(`[data-orden=${o}]`), k = t => p.keyboard.type(t), tecla = t => p.keyboard.press(t);
  await p.fill("#titulo", "Informe: prueba/uno");
  await p.click(".tiptap");
  await p.selectOption("#estilo", "1"); await k("Informe de la reunión"); await tecla("Enter");
  await k("Texto normal con "); await orden("bold"); await k("negrita"); await orden("bold"); await k(", "); await orden("italic"); await k("cursiva"); await orden("italic");
  await k(", "); await orden("underline"); await k("subrayado"); await orden("underline"); await k(", "); await orden("strike"); await k("tachado"); await orden("strike");
  await k(" y "); await orden("highlight"); await k("resaltado"); await orden("highlight"); await k(": «ñandú», 5 € & <b>."); await tecla("Enter");
  await p.selectOption("#estilo", "2"); await k("Acuerdos"); await tecla("Enter");
  await orden("bulletList"); await k("Primer punto"); await tecla("Enter"); await k("Segundo punto"); await tecla("Enter"); await tecla("Tab"); await k("Punto anidado"); await tecla("Enter"); await tecla("Enter"); await tecla("Enter");
  await orden("orderedList"); await k("Uno"); await tecla("Enter"); await k("Dos"); await tecla("Enter"); await tecla("Enter");
  await orden("blockquote"); await k("Una cita con cierta longitud para ver la sangría."); await tecla("Enter"); await tecla("Enter");
  await p.click("[data-alinear=justify]");
  await k("Párrafo justificado que tiene que ocupar varios renglones para comprobar que los espacios se reparten bien entre las palabras de cada renglón, menos en el último, que se queda como está."); await tecla("Enter");
  await p.click("[data-alinear=right]"); await k("A la derecha"); await tecla("Enter");
  await p.click("[data-alinear=center]"); await k("Centrado");
  await foto("1-formato");
  await tecla("Control+f"); await p.fill("#buscar", "punto"); await p.fill("#cambio", "apartado");
  ver("cuenta los resultados", (await p.textContent("#cuenta")).endsWith("3"), await p.textContent("#cuenta"));
  await tecla("Enter"); await foto("2-buscar"); await p.click("#reemplazar-todo");
  ver("reemplaza todos", !/punto/i.test(await texto()) && (await texto()).match(/apartado/g)?.length === 3);
  await tecla("Escape"); await p.click("[data-orden=undo]");
  ver("deshacer lo revierte", /Primer punto/.test(await texto()));
  for (const f of ["txt", "pdf", "docx", "odt"]) console.log("  exporta", await bajar("#exportar", `[data-exportar=${f}]`, "doc." + f));
  await p.click("#exportar"); await foto("3-menu"); await tecla("Escape");
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await p.click("#copiar");
  await p.waitForTimeout(200);
  ver("copia con formato", await p.evaluate(async () => { const [i] = await navigator.clipboard.read(); return i.types.includes("text/html") && (await (await i.getType("text/html")).text()).includes("negrita"); }));
  await p.click("#ajustes"); await foto("4-ajustes");
  await p.fill("#aj-vocabulario", "Martelly\nONU, CEP"); await p.click("#dlg-ajustes .pie button");
  await p.setInputFiles("#archivo", audios[0]); await p.waitForTimeout(200); await listo();
  ver("el vocabulario se aplica", /CEP/.test(await texto()), (await texto()).split("\n").at(-1));
  await p.click("#nueva"); await p.waitForTimeout(500); await p.keyboard.press("Control+z");
  ver("la nueva empieza vacía y sin deshacer de la otra", (await texto()) === "");
}
ver("sin red y sin errores", !red.length && !consola.length, [...red, ...consola].join("\n"));
await b.close();
process.exit(mal ? 1 : 0);
