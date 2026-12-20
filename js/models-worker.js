// Runs the speech models off the main thread. Models load from the Hugging Face Hub the first time and are cached by
// the browser afterwards. Messages in: {type:"transcribe", audio, model, language} | {type:"align", audio, words, model}
import { pipeline, AutoModelForCTC, AutoProcessor, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3";
env.allowLocalModels = false;
const post = (type, data) => self.postMessage({ type, ...data });
const progress = p => { if (p.status === "progress" && p.total) post("progress", { file: p.file, pct: Math.round(p.loaded / p.total * 100) }) };
let asr = null, asrName = "", ctc = null, ctcName = "";

function splitPoints(x, maxLen = 28 * 16000) {      // cut long audio at the quietest 0.1 s near every 25-28 s
  const cuts = [0];
  while (x.length - cuts[cuts.length - 1] > maxLen) {
    const s = cuts[cuts.length - 1], lo = s + 22 * 16000, hi = s + maxLen; let best = hi, bestE = Infinity;
    for (let i = lo; i < hi; i += 800) { let e = 0; for (let j = i; j < i + 1600 && j < x.length; j++) e += x[j] * x[j]; if (e < bestE) { bestE = e; best = i + 800 } }
    cuts.push(best);
  }
  cuts.push(x.length); return cuts;
}
async function transcribe({ audio, model, language }) {
  if (!asr || asrName !== model) { post("status", { msg: `Loading ${model}...` }); const small = /tiny|base/.test(model);              // small models: full-precision encoder; bigger ones: 8-bit to keep downloads sane
    asr = await pipeline("automatic-speech-recognition", model, { dtype: { encoder_model: small ? "fp32" : "q8", decoder_model_merged: "q8" }, progress_callback: progress }); asrName = model }
  const cuts = splitPoints(audio), words = [];
  for (let k = 0; k < cuts.length - 1; k++) {        // own chunking: the pipeline's chunk_length_s broke word times in some versions
    post("status", { msg: `Transcribing part ${k + 1} of ${cuts.length - 1}...` });
    const part = audio.subarray(cuts[k], cuts[k + 1]), off = cuts[k] / 16000;
    const opts = { return_timestamps: "word" }; if (!model.includes(".en") && language && language !== "auto") { opts.language = language; opts.task = "transcribe" }
    const r = await asr(part, opts);
    for (const c of r.chunks || []) { const t = (c.text || "").trim(); if (t && c.timestamp && c.timestamp[0] !== null) words.push({ text: t, start: +(c.timestamp[0] + off).toFixed(3), end: +((c.timestamp[1] ?? c.timestamp[0] + 0.2) + off).toFixed(3) }) }
  }
  post("transcribed", { words });
}
async function align({ audio, words, model }) {
  // CTC forced alignment: letter probabilities from wav2vec2 (20 ms frames), then the best path that spells exactly the
  // given words in order (Viterbi over the blank-interleaved letter sequence). Each word = first..last letter frame.
  if (!ctc || ctcName !== model) { post("status", { msg: `Loading ${model}...` }); ctc = { model: await AutoModelForCTC.from_pretrained(model, { dtype: "q8", progress_callback: progress }), proc: await AutoProcessor.from_pretrained(model) }; ctcName = model }
  const vocab = ctc.proc.tokenizer.get_vocab ? ctc.proc.tokenizer.get_vocab() : ctc.proc.tokenizer.model.tokens_to_ids;
  const id = c => (vocab instanceof Map ? vocab.get(c) : vocab[c]), blank = id("<pad>") ?? 0, sep = id("|");
  const step = 20 * 16000, logp = []; let V = 0;            // 20 s pieces, emissions concatenated
  for (let s = 0; s < audio.length; s += step) {
    post("status", { msg: `Listening for letters ${Math.min(100, Math.round(s / audio.length * 100))}%...` });
    const inputs = await ctc.proc(audio.subarray(s, Math.min(audio.length, s + step))), { logits } = await ctc.model(inputs);
    const [, T, v] = logits.dims; V = v; const d = logits.data;
    for (let t = 0; t < T; t++) { let m = -Infinity; for (let k = 0; k < v; k++) m = Math.max(m, d[t * v + k]); let z = 0; for (let k = 0; k < v; k++) z += Math.exp(d[t * v + k] - m);
      const row = new Float32Array(v); for (let k = 0; k < v; k++) row[k] = d[t * v + k] - m - Math.log(z); logp.push(row) }
  }
  const toks = [], wordOf = [];                     // letters of all words, "|" between words
  words.forEach((w, wi) => { const letters = [...w.spoken.toUpperCase()].map(id).filter(x => x !== undefined); if (wi) { toks.push(sep); wordOf.push(-1) }
    (letters.length ? letters : [sep]).forEach(x => { toks.push(x); wordOf.push(wi) }) });
  const T = logp.length, S = 2 * toks.length + 1, lab = s => s % 2 ? toks[(s - 1) >> 1] : blank;
  if (T < toks.length) throw new Error("The audio is too short for these lyrics");
  post("status", { msg: "Lining up the letters with the vocal..." });
  let prev = new Float32Array(S).fill(-Infinity), cur = new Float32Array(S); const bp = new Uint8Array(T * S);
  prev[0] = logp[0][lab(0)]; prev[1] = logp[0][lab(1)];
  for (let t = 1; t < T; t++) {
    const row = logp[t];
    for (let s = 0; s < S; s++) {
      let best = prev[s], b = 0;
      if (s > 0 && prev[s - 1] > best) { best = prev[s - 1]; b = 1 }
      if (s > 1 && s % 2 && lab(s) !== lab(s - 2) && prev[s - 2] > best) { best = prev[s - 2]; b = 2 }
      cur[s] = best + row[lab(s)]; bp[t * S + s] = b;
    }
    [prev, cur] = [cur, prev];
  }
  let s = prev[S - 1] > prev[S - 2] ? S - 1 : S - 2; const first = new Array(words.length).fill(-1), last = new Array(words.length).fill(-1);
  for (let t = T - 1; t >= 0; t--) {
    if (s % 2) { const wi = wordOf[(s - 1) >> 1]; if (wi >= 0) { first[wi] = t; if (last[wi] < 0) last[wi] = t } }
    s -= bp[t * S + s];
  }
  const fr = 0.02, out = words.map((w, i) => ({ start: first[i] >= 0 ? +(first[i] * fr).toFixed(3) : null, end: last[i] >= 0 ? +((last[i] + 1) * fr).toFixed(3) : null }));
  post("aligned", { times: out });
}
self.onmessage = async e => {
  try { if (e.data.type === "transcribe") await transcribe(e.data); else if (e.data.type === "align") await align(e.data) }
  catch (err) { post("error", { msg: String(err && err.message || err) }) }
};
