// Onda y reproducción de la grabación elegida. Mientras se graba, dibuja lo que va llegando.

const BARRA = 3, HUECO = 2;

export const reloj = s => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, dos = n => String(n).padStart(2, "0");
  return (h ? `${h}:${dos(m)}` : m) + ":" + dos(s % 60);
};

// alAvanzar(t): suena el segundo t. alCambiar(): empieza o para. textoEn(t): qué se dice ahí, para el rótulo flotante.
export function crearReproductor({ lienzo, rotulo, alAvanzar, alCambiar, textoEn }) {
  const audio = new Audio();
  let grabacion = null, enVivo = false, url = null, encima = null, arrastrando = false;
  let ahora = 0;  // el segundo elegido; el audio lo sigue cuando puede: Safari no lo carga hasta que se pulsa reproducir

  const duracion = () => grabacion?.segundos || 0;
  const alto = p => Math.max(0, 1 + 20 * Math.log10(p + 1e-6) / 50);

  function dibujar() {
    const escala = devicePixelRatio || 1, an = lienzo.clientWidth, al = lienzo.clientHeight;
    if (!an) return;
    lienzo.width = an * escala;
    lienzo.height = al * escala;
    const g = lienzo.getContext("2d");
    g.scale(escala, escala);
    if (!grabacion) return;
    const estilo = getComputedStyle(lienzo), color = n => estilo.getPropertyValue(n);
    const pinta = (x, h, c) => {
      g.fillStyle = c;
      g.beginPath();
      g.roundRect(x, (al - h) / 2, BARRA, h, BARRA / 2);
      g.fill();
    };
    const { picos } = grabacion, barras = Math.floor((an + HUECO) / (BARRA + HUECO));
    if (enVivo) {
      // Lo último que ha entrado, a dos bloques de 40 ms por barra, avanzando hacia la izquierda.
      const fin = picos.length >> 1, desde = Math.max(0, fin - barras);
      for (let i = desde; i < fin; i++) pinta((i - desde) * (BARRA + HUECO), Math.max(BARRA, alto(Math.max(picos[2 * i], picos[2 * i + 1])) * al), color("--onda-graba"));
      return;
    }
    const hecho = ahora / duracion();
    for (let i = 0; i < barras; i++) {
      const a = Math.floor(i * picos.length / barras), b = Math.max(a + 1, Math.floor((i + 1) * picos.length / barras));
      let p = 0;
      for (let k = a; k < b; k++) p = Math.max(p, picos[k] || 0);
      pinta(i * (BARRA + HUECO), Math.max(BARRA, alto(p) * al), color((i + 0.5) / barras <= hecho ? "--onda-hecha" : "--onda"));
    }
    const marca = (x, c) => { g.fillStyle = c; g.fillRect(Math.min(an - 2, Math.max(0, x - 1)), 0, 2, al); };
    if (encima !== null) marca(encima * an, color("--suave"));
    marca(hecho * an, color("--onda-hecha"));
  }

  function latido() {
    ahora = audio.currentTime;
    alAvanzar(ahora);
    dibujar();
    if (!audio.paused) requestAnimationFrame(latido);
  }
  audio.onplay = () => { alCambiar(); latido(); };
  audio.onpause = audio.onended = () => { alCambiar(); dibujar(); };
  audio.onloadedmetadata = () => { if (Math.abs(audio.currentTime - ahora) > 0.05) audio.currentTime = ahora; };

  function saltar(t) {
    if (!grabacion || enVivo) return;
    ahora = Math.max(0, Math.min(duracion() - 0.05, t));
    if (audio.readyState) audio.currentTime = ahora;
    alAvanzar(ahora);
    dibujar();
  }

  const fraccion = e => {
    const r = lienzo.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  const quitarRotulo = () => { encima = null; rotulo.hidden = true; dibujar(); };
  lienzo.onpointerdown = e => {
    if (!grabacion || enVivo) return;
    arrastrando = true;
    lienzo.setPointerCapture(e.pointerId);
    saltar(fraccion(e) * duracion());
  };
  lienzo.onpointermove = e => {
    if (!grabacion || enVivo) return;
    encima = fraccion(e);
    const t = encima * duracion(), dicho = textoEn(t);
    if (arrastrando) saltar(t);
    rotulo.hidden = false;
    rotulo.textContent = reloj(t) + (dicho ? `  ${dicho}` : "");
    const an = lienzo.clientWidth, medio = rotulo.offsetWidth / 2;
    rotulo.style.left = lienzo.offsetLeft + Math.max(medio, Math.min(an - medio, encima * an)) + "px";
    dibujar();
  };
  lienzo.onpointerup = e => { arrastrando = false; if (e.pointerType === "touch") quitarRotulo(); };
  lienzo.onpointercancel = () => { arrastrando = false; quitarRotulo(); };
  lienzo.onpointerleave = quitarRotulo;
  lienzo.onkeydown = e => {
    const d = { ArrowLeft: -5, ArrowRight: 5 }[e.key];
    if (d) { e.preventDefault(); saltar(ahora + d); }
  };
  new ResizeObserver(dibujar).observe(lienzo);

  return {
    dibujar,
    saltar,
    duracion,
    get tiempo() { return ahora; },
    get sonando() { return !audio.paused; },
    // vivo: se está grabando en ella.
    poner(g, vivo = false) {
      audio.pause();
      if (url) URL.revokeObjectURL(url);
      grabacion = g;
      enVivo = vivo;
      ahora = 0;
      url = g && !vivo ? URL.createObjectURL(g.wav()) : null;
      if (url) audio.src = url; else audio.removeAttribute("src");
      quitarRotulo();
    },
    alternar() {
      if (!grabacion || enVivo) return;
      if (audio.paused) { if (audio.ended || ahora >= duracion() - 0.1) saltar(0); audio.play(); } else audio.pause();
    },
    parar: () => audio.pause(),
    velocidad(v) { audio.defaultPlaybackRate = audio.playbackRate = v; },
  };
}
