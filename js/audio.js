// Audio: decoding, mixing for playback, 16 kHz mono for the models, vocal onsets (where the voice comes in), timing check.
let ctx = null;
const ac = () => ctx ??= new (window.AudioContext || window.webkitAudioContext)();

export async function decodeFile(file) { return await ac().decodeAudioData(await file.arrayBuffer()) }

export function mixToWavBlob(vocal, inst) {        // vocal + instrumental (0.6) -> stereo 16-bit WAV for the <audio> player
  const bufs = [vocal, inst].filter(Boolean); if (!bufs.length) return null;
  const sr = bufs[0].sampleRate, n = Math.max(...bufs.map(b => Math.round(b.length * sr / b.sampleRate)));
  const L = new Float32Array(n), R = new Float32Array(n);
  bufs.forEach((b, k) => {
    const g = k === 0 && vocal ? 1 : 0.6, rate = b.sampleRate / sr, c0 = b.getChannelData(0), c1 = b.numberOfChannels > 1 ? b.getChannelData(1) : c0;
    for (let i = 0; i < n; i++) { const j = Math.floor(i * rate); if (j >= b.length) break; L[i] += c0[j] * g; R[i] += c1[j] * g }
  });
  const data = new DataView(new ArrayBuffer(44 + n * 4)), str = (o, s) => [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); data.setUint32(4, 36 + n * 4, true); str(8, "WAVEfmt "); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 2, true);
  data.setUint32(24, sr, true); data.setUint32(28, sr * 4, true); data.setUint16(32, 4, true); data.setUint16(34, 16, true); str(36, "data"); data.setUint32(40, n * 4, true);
  for (let i = 0, o = 44; i < n; i++, o += 4) { data.setInt16(o, Math.max(-1, Math.min(1, L[i])) * 32767, true); data.setInt16(o + 2, Math.max(-1, Math.min(1, R[i])) * 32767, true) }
  return new Blob([data], { type: "audio/wav" });
}
export function mono16k(buf) {                      // 16 kHz mono Float32Array (what Whisper / wav2vec2 expect)
  const sr = buf.sampleRate, n = Math.floor(buf.length * 16000 / sr), out = new Float32Array(n), chs = [...Array(buf.numberOfChannels)].map((_, c) => buf.getChannelData(c));
  const step = sr / 16000;
  for (let i = 0; i < n; i++) {                     // box-filter average over each output sample's span (simple anti-alias)
    const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step)); let s = 0;
    for (const ch of chs) for (let j = a; j < b && j < ch.length; j++) s += ch[j];
    out[i] = s / ((b - a) * chs.length);
  }
  return out;
}
function fft(re, im) {                              // in-place radix-2
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) {
      const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr } }
  }
}
export function vocalOnsets(x16) {
  // Follows librosa's onset_detect(backtrack=True) as used by the desktop app: centred frames every 5 ms (80 samples at
  // 16 kHz), 1024-point window, onset strength = mean positive rise of the log-power spectrum (dB, floor 80 dB below the
  // loudest), normalised 0..1; peak picking pre_max 30 ms, pre/post_avg 100 ms, delta 0.05, wait 30 ms; each onset is
  // walked back to the previous local minimum of the strength curve.
  const hop = 80, N = 1024, half = N / 2, frames = Math.floor(x16.length / hop) + 1, nb = N / 2 + 1;
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  const re = new Float32Array(N), im = new Float32Array(N), db = new Float32Array(frames * nb); let top = -Infinity;
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) { let j = f * hop - half + i; if (j < 0) j = -j; if (j >= x16.length) j = 2 * x16.length - j - 2; re[i] = (x16[j] || 0) * win[i]; im[i] = 0 }  // reflect padding (centre=True)
    fft(re, im);
    for (let k = 0; k < nb; k++) { const v = 10 * Math.log10(Math.max(1e-10, re[k] * re[k] + im[k] * im[k])); db[f * nb + k] = v; if (v > top) top = v }
  }
  const floor = top - 80, env = new Float32Array(frames);
  for (let f = 1; f < frames; f++) { let s = 0; for (let k = 0; k < nb; k++) { const d = Math.max(db[f * nb + k], floor) - Math.max(db[(f - 1) * nb + k], floor); if (d > 0) s += d } env[f] = s / nb }
  let mn = Infinity, mx = -Infinity; for (const v of env) { if (v < mn) mn = v; if (v > mx) mx = v }
  for (let f = 0; f < frames; f++) env[f] = (env[f] - mn) / ((mx - mn) || 1);
  const preMax = 6, preAvg = 20, postAvg = 21, wait = 6, delta = 0.05, peaks = []; let last = -Infinity;
  for (let f = 0; f < frames; f++) {
    let isMax = true; for (let j = Math.max(0, f - preMax); j <= f; j++) if (env[j] > env[f]) { isMax = false; break } if (!isMax) continue;
    let s = 0, n = 0; for (let j = Math.max(0, f - preAvg); j < Math.min(frames, f + postAvg); j++) { s += env[j]; n++ }
    if (env[f] >= s / n + delta && f > last + wait) { peaks.push(f); last = f }
  }
  const minima = []; for (let f = 1; f < frames - 1; f++) if (env[f] <= env[f - 1] && env[f] < env[f + 1]) minima.push(f);
  // +0.025 s: measured 2026-12-20 on a sung vocal, these onsets came out a median 0.03 s earlier than the desktop app's
  // librosa onsets (14/14 matched); the constant brings both apps to the same snap points
  let mi = 0; return peaks.map(p => { while (mi + 1 < minima.length && minima[mi + 1] <= p) mi++; const b = minima.length && minima[mi] <= p ? minima[mi] : p; return b * hop / 16000 + 0.025 })
    .filter((v, i, a) => i === 0 || v > a[i - 1] + 0.004);
}
export function snapToOnsets(lines, onsets, window = 0.08) {
  let moved = 0, prev = -1;
  for (const ln of lines) for (const w of ln.words) {
    if (onsets.length) {
      let lo = 0, hi = onsets.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (onsets[m] < w.start) lo = m + 1; else hi = m }
      let o = onsets[lo]; if (lo > 0 && Math.abs(onsets[lo - 1] - w.start) < Math.abs(o - w.start)) o = onsets[lo - 1];
      if (Math.abs(o - w.start) <= window && o > prev + 0.02 && Math.abs(o - w.start) > 0.004) { w.start = +o.toFixed(3); moved++ }
    }
    w.end = +Math.max(w.end, w.start + 0.05).toFixed(3); prev = w.start;
  }
  return moved;
}
export function auditProject(lines, x16, onsets) {
  // flags: words in the wrong order vs the line text, overlaps, very short / long words, starts in silence or far from a vocal onset
  const f = [], add = (li, wi, t, kind, sev, msg) => f.push({ line: li, word: wi, time: +t.toFixed(2), kind, severity: sev, msg });
  const nrm = s => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  let prev = null, rms = null, floor = 0;
  if (x16) {                                         // 10 ms RMS
    const hop = 160, n = Math.floor(x16.length / hop); rms = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < hop; j++) s += x16[i * hop + j] ** 2; rms[i] = Math.sqrt(s / hop) }
    const sorted = Float32Array.from(rms).sort(); floor = Math.max(sorted[Math.floor(sorted.length * 0.95)] * 0.04, 1e-4);
  }
  lines.forEach((ln, li) => {
    const tt = ln.text.split(/\s+/).map(nrm).filter(Boolean), wt = ln.words.map(w => nrm(w.text)).filter(Boolean);
    if (tt.length === wt.length) { const k = tt.findIndex((x, i) => x !== wt[i]); if (k >= 0) add(li, k, ln.words[k]?.start ?? ln.start, "order", "high", `L${li + 1}: word order differs from the line text ('${ln.words[k]?.text}')`) }
    ln.words.forEach((w, wi) => {
      const d = w.end - w.start;
      if (prev && prev.end > w.start + 0.04) add(li, wi, w.start, "overlap", "warn", `L${li + 1} '${w.text}': overlaps '${prev.text}' by ${(prev.end - w.start).toFixed(2)} s`);
      if (d < 0.07) add(li, wi, w.start, "short", "warn", `L${li + 1} '${w.text}': very short (${d.toFixed(2)} s)`);
      else if (d > 1.6) add(li, wi, w.start, "long", "warn", `L${li + 1} '${w.text}': very long (${d.toFixed(2)} s)`);
      if (rms) {
        const i = Math.max(0, Math.min(rms.length - 1, Math.round(w.start * 100)));
        if (Math.max(...rms.slice(Math.max(0, i - 1), i + 3)) < floor) add(li, wi, w.start, "silence", "high", `L${li + 1} '${w.text}': starts in silence`);
        else if (onsets && onsets.length) { const dist = Math.min(...onsets.map(o => Math.abs(o - w.start))); if (dist > 0.14) add(li, wi, w.start, "onset", "warn", `L${li + 1} '${w.text}': ${dist.toFixed(2)} s from the nearest vocal onset`) }
      }
      prev = w;
    });
  });
  return f.sort((a, b) => a.time - b.time || (a.severity === "high" ? -1 : 1));
}
