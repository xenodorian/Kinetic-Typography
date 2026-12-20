// Exports. Browsers' WebCodecs encoders drop alpha, so: (1) WebM via MediaRecorder from a canvas (Chrome/Edge keep the
// transparency in VP8/VP9 WebM), recorded in real time; (2) the same on a green screen for any editor with chroma key;
// (3) a frame-perfect transparent PNG sequence in a .zip.
import { drawFrame } from "./engine.js";

const pickType = () => ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(t => MediaRecorder.isTypeSupported(t));

export function recordWebM(built, mode, duration, { green = false, fps = 30, bitrate = 12e6, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const [W, H] = built.size, c = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = c.getContext("2d", { alpha: !green });
    const type = pickType(); if (!type) return reject(new Error("This browser cannot record WebM video"));
    const stream = c.captureStream(fps), rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bitrate }), parts = [];
    rec.ondataavailable = e => e.data.size && parts.push(e.data);
    rec.onstop = () => resolve(new Blob(parts, { type: "video/webm" }));
    rec.onerror = e => reject(e.error || new Error("Recording failed"));
    const t0 = performance.now();
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      if (green) { g.fillStyle = "#00ff00"; g.fillRect(0, 0, W, H) } else g.clearRect(0, 0, W, H);
      drawFrame(g, Math.min(t, duration), built, mode); onProgress && onProgress(t / duration);
      if (t < duration + 0.3) requestAnimationFrame(tick); else rec.stop();
    };
    rec.start(1000); requestAnimationFrame(tick);
  });
}
export async function pngZip(built, mode, duration, { fps = 30, onProgress, signal } = {}) {
  const { Zip, ZipPassThrough } = await import("https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js");
  const [W, H] = built.size, c = new OffscreenCanvas(W, H), g = c.getContext("2d"), n = Math.ceil(duration * fps), parts = [];
  let done, fail; const finished = new Promise((r, j) => { done = r; fail = j });
  const zip = new Zip((err, data, final) => { if (err) return fail(err); parts.push(data); if (final) done() });
  for (let k = 0; k < n; k++) {
    if (signal && signal.aborted) throw new Error("Cancelled");
    g.clearRect(0, 0, W, H); drawFrame(g, k / fps, built, mode);
    const png = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    const f = new ZipPassThrough(`frame_${String(k).padStart(5, "0")}.png`); zip.add(f); f.push(png, true);
    if (k % 10 === 0) { onProgress && onProgress(k / n); await new Promise(r => setTimeout(r)) }
  }
  zip.end(); await finished; return new Blob(parts, { type: "application/zip" });
}
export function download(blob, name) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 4000);
}
