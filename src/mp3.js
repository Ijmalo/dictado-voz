// Hilo que convierte una grabación a MP3 con lamejs.   recibe {trozos: [Int16Array…], hz}   envía {avance} y {mp3: Blob}
import { Mp3Encoder } from "@breezystack/lamejs";

onmessage = ({ data: { trozos, hz } }) => {
  const lame = new Mp3Encoder(1, hz, 64), partes = [];
  trozos.forEach((t, i) => {
    partes.push(lame.encodeBuffer(t));
    if (i % 6 === 0) postMessage({ avance: i / trozos.length });
  });
  partes.push(lame.flush());
  postMessage({ mp3: new Blob(partes, { type: "audio/mpeg" }) });
};
