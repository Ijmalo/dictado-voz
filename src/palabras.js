// De los sucesos del motor a palabras con tiempo, y comparación entre dos pasadas. Sin nada de la página.
import { diffArrays } from "diff";

// words: [{text, start, end, join?}] del motor, donde "\n" y "\n\n" son saltos. Devuelve palabras sin numerar.
export function convertir(words) {
  const res = [];
  let salto = false;
  for (const w of words) {
    if (/^\n+$/.test(w.text)) { salto = true; continue; }
    const p = { t: w.text, a: +w.start.toFixed(2), b: +w.end.toFixed(2) };
    if (salto) p.s = 1;
    if (w.join) p.j = 1;
    salto = false;
    res.push(p);
  }
  return res;
}

export function unir(palabras) {
  let t = "";
  for (const p of palabras) t += (t && !p.j ? " " : "") + p.t;
  return t;
}

// En qué se diferencian: [{igual: true, v0, n0, largo}] o [{igual: false, v0, v1, n0, n1}], en orden.
export function comparar(viejas, nuevas) {
  const res = [];
  let v = 0, n = 0;
  for (const c of diffArrays(viejas.map(p => p.t), nuevas.map(p => p.t))) {
    const largo = c.value.length;
    if (!c.added && !c.removed) {
      res.push({ igual: true, v0: v, n0: n, largo });
      v += largo;
      n += largo;
      continue;
    }
    let ult = res.at(-1);
    if (!ult || ult.igual) res.push(ult = { igual: false, v0: v, v1: v, n0: n, n1: n });
    if (c.removed) ult.v1 = v += largo;
    else ult.n1 = n += largo;
  }
  return res;
}

// La palabra que suena en el segundo t, o null.
export function palabraEn(palabras, t) {
  let a = 0, b = palabras.length - 1, r = null;
  while (a <= b) {
    const m = a + b >> 1;
    if (palabras[m].a <= t) { r = palabras[m]; a = m + 1; } else b = m - 1;
  }
  return r && t < r.b + 0.6 ? r : null;
}
