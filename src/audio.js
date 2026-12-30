// Todo el audio de la aplicación va a 16 kHz mono, que es lo que oye el modelo: micrófono, archivos y grabaciones.

export const HZ = 16000;

// Remuestreo dentro del hilo de audio: filtro paso bajo (sinc con ventana de Hann) y trozos de 40 ms.
// Se graba a la frecuencia propia del aparato porque pedir 16 kHz al navegador da silencio en algunos equipos.
const PROCESADOR = `
const FASES = 64, SALIDA = 640;
class Remuestreo extends AudioWorkletProcessor {
  constructor() {
    super();
    this.paso = sampleRate / 16000;
    const corte = Math.min(1, 1 / this.paso) * 0.92;
    this.radio = Math.ceil(10 * Math.max(1, this.paso));
    this.filtros = [];
    for (let f = 0; f <= FASES; f++) {
      const h = new Float32Array(2 * this.radio);
      let suma = 0;
      for (let k = 0; k < h.length; k++) {
        const d = k - this.radio + 1 - f / FASES, u = Math.PI * d * corte;
        const v = Math.abs(d) >= this.radio ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * d / this.radio);
        suma += h[k] = (Math.abs(u) < 1e-9 ? 1 : Math.sin(u) / u) * v;
      }
      for (let k = 0; k < h.length; k++) h[k] /= suma;
      this.filtros.push(h);
    }
    this.cola = new Float32Array(2 * this.radio);
    this.t = this.radio;
    this.sal = new Float32Array(SALIDA);
    this.n = 0;
  }
  process([entrada]) {
    const canales = entrada.length;
    if (!canales) return true;
    const largo = entrada[0].length, a = new Float32Array(this.cola.length + largo);
    a.set(this.cola);
    for (let c = 0; c < canales; c++) for (let i = 0; i < largo; i++) a[this.cola.length + i] += entrada[c][i] / canales;
    while (this.t + this.radio < a.length) {
      const base = Math.floor(this.t), h = this.filtros[Math.round((this.t - base) * FASES)];
      let s = 0;
      for (let k = 0; k < h.length; k++) s += h[k] * a[base - this.radio + 1 + k];
      this.sal[this.n++] = s;
      if (this.n === SALIDA) {
        this.port.postMessage(this.sal, [this.sal.buffer]);
        this.sal = new Float32Array(SALIDA);
        this.n = 0;
      }
      this.t += this.paso;
    }
    this.t -= largo;
    this.cola = a.slice(largo);
    return true;
  }
}
registerProcessor("remuestreo", Remuestreo);`;

// Con data: y no con blob:, que Chrome rechaza aquí cuando la página se abre con doble clic (file://).
const URL_PROCESADOR = "data:text/javascript," + encodeURIComponent(PROCESADOR);

// Safari en iPhone y iPad baja el volumen o usa el auricular mientras cree que se está grabando: se le dice qué toca.
export function sesionDeAudio(tipo) {
  if (navigator.audioSession) navigator.audioSession.type = tipo;
}

// Abre el micrófono y llama a alRecibir(Float32Array) cada 40 ms. alCortarse(): lo han desenchufado o bloqueado.
// alInterrumpirse(sí o no): el sistema lo ha silenciado un rato (una llamada, otra aplicación, la pantalla apagada).
// Sin el tratamiento de voz del navegador, porque el modelo se entrenó con audio sin tratar. Hay que llamarla desde una
// pulsación: Safari no deja arrancar el audio después.
export async function abrirMicrofono({ alRecibir, alCortarse, alInterrumpirse, aparato, tratado = false }) {
  if (!navigator.mediaDevices) throw new DOMException("", "NotSupportedError");
  sesionDeAudio("play-and-record");
  const ctx = new AudioContext();
  let flujo;
  try {
    flujo = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: tratado, noiseSuppression: tratado, autoGainControl: tratado,
        ...(aparato && { deviceId: { ideal: aparato } }),
      },
    });
    await ctx.audioWorklet.addModule(URL_PROCESADOR);
    const nodo = new AudioWorkletNode(ctx, "remuestreo", { numberOfOutputs: 0 });
    nodo.port.onmessage = ev => alRecibir(ev.data);
    ctx.createMediaStreamSource(flujo).connect(nodo);
    if (ctx.state !== "running") await ctx.resume();
    const pista = flujo.getAudioTracks()[0];
    pista.onended = alCortarse;
    pista.onmute = () => alInterrumpirse(true);
    pista.onunmute = () => { ctx.resume(); alInterrumpirse(false); };
    const alVolver = () => { if (!document.hidden && ctx.state !== "running") ctx.resume().catch(() => {}); };
    document.addEventListener("visibilitychange", alVolver);
    return {
      nombre: pista.label,
      cerrar() {
        document.removeEventListener("visibilitychange", alVolver);
        nodo.port.onmessage = pista.onended = pista.onmute = pista.onunmute = null;
        pista.stop();
        ctx.close();
        sesionDeAudio("playback");
      },
    };
  } catch (e) {
    flujo?.getTracks().forEach(t => t.stop());
    ctx.close();
    sesionDeAudio("playback");
    throw e;
  }
}

// Descodifica un archivo de audio (o el sonido de un vídeo) con los códecs del propio navegador.
export async function leerArchivo(archivo) {
  const datos = await archivo.arrayBuffer();
  const audio = await new OfflineAudioContext(1, 1, HZ).decodeAudioData(datos);
  const mono = audio.getChannelData(0);
  const canales = audio.numberOfChannels;
  for (let c = 1; c < canales; c++) {
    const otro = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += otro[i];
  }
  if (canales > 1) for (let i = 0; i < mono.length; i++) mono[i] /= canales;
  return mono.slice();
}

// ---- Grabaciones en memoria: muestras de 16 bits en trozos de 10 s, y el pico de cada 40 ms para dibujar la onda ----

const TROZO = 10 * HZ, PASO = HZ / 25;

export class Grabacion {
  // alCompletar(n, trozo): hay un trozo lleno (o el último, al cerrar) que guardar.
  constructor(alCompletar = () => {}) {
    this.trozos = [];
    this.picos = [];
    this.largo = 0;
    this.alCompletar = alCompletar;
    this.resto = new Int16Array(TROZO);
    this.n = 0;
  }

  static deTrozos(trozos) {
    const g = new Grabacion();
    for (const t of trozos) g.anadirTrozo(t);
    return g;
  }

  get segundos() { return (this.largo + this.n) / HZ; }

  anadirTrozo(t) {
    this.trozos.push(t);
    this.largo += t.length;
    this.medir(t);
  }

  medir(t) {
    for (let i = 0; i < t.length; i += PASO) {
      let p = 0;
      for (let k = i, fin = Math.min(i + PASO, t.length); k < fin; k++) p = Math.max(p, Math.abs(t[k]));
      this.picos.push(p / 32768);
    }
  }

  // Audio de una vez (un archivo).
  static async deFloat(x, alCompletar) {
    const g = new Grabacion(alCompletar);
    for (let i = 0; i < x.length; i += TROZO) {
      const t = Int16Array.from(x.subarray(i, i + TROZO), v => Math.max(-1, Math.min(1, v)) * 32767);
      g.anadirTrozo(t);
      await alCompletar(g.trozos.length - 1, t);
    }
    return g;
  }

  // Audio según llega del micrófono, en bloques de 40 ms.
  anadir(x) {
    let p = 0;
    for (const v of x) {
      this.resto[this.n++] = Math.max(-1, Math.min(1, v)) * 32767;
      p = Math.max(p, Math.abs(v));
    }
    this.picos.push(p);
    if (this.n + PASO > TROZO) this.volcar();
  }

  volcar() {
    if (!this.n) return;
    const t = this.resto.slice(0, this.n);
    this.trozos.push(t);
    this.largo += t.length;
    this.n = 0;
    this.alCompletar(this.trozos.length - 1, t);
  }

  trozoFloat(n) {
    const t = this.trozos[n];
    return t ? Float32Array.from(t, v => v / 32768) : null;
  }

  wav() {
    const b = new DataView(new ArrayBuffer(44)), bytes = this.largo * 2;
    const poner = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    poner(0, "RIFF"); b.setUint32(4, 36 + bytes, true); poner(8, "WAVEfmt "); b.setUint32(16, 16, true);
    b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, HZ, true); b.setUint32(28, HZ * 2, true);
    b.setUint16(32, 2, true); b.setUint16(34, 16, true); poner(36, "data"); b.setUint32(40, bytes, true);
    return new Blob([b, ...this.trozos], { type: "audio/wav" });
  }
}
