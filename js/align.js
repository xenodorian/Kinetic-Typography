// Lining up the true lyrics with what Whisper heard (port of kinetic_subs.align) + raw-Whisper line grouping.
import { norm, retime } from "./engine.js";

export function opcodes(a, b) {
  // difflib-style opcodes from a longest-common-subsequence table: [op, i0, i1, j0, j1], op = equal|replace|delete|insert
  const n = a.length, m = b.length, L = new Int32Array((n + 1) * (m + 1)), at = (i, j) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[at(i, j)] = a[i] === b[j] ? L[at(i + 1, j + 1)] + 1 : Math.max(L[at(i + 1, j)], L[at(i, j + 1)]);
  const out = []; let i = 0, j = 0, i0 = 0, j0 = 0;
  const flush = () => { if (i0 < i || j0 < j) out.push([i0 < i && j0 < j ? "replace" : i0 < i ? "delete" : "insert", i0, i, j0, j]) };
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      flush(); const s = i, t = j; while (i < n && j < m && a[i] === b[j]) { i++; j++ } out.push(["equal", s, i, t, j]); i0 = i; j0 = j;
    } else if (L[at(i + 1, j)] >= L[at(i, j + 1)]) i++; else j++;
  }
  i = n; j = m; flush();
  return out;
}
export function align(whisper, lyricLines) {
  // matching words copy Whisper's times; a mismatched stretch shares the time Whisper gave it (by letter count);
  // lyric words Whisper missed share the gap between their neighbours
  const L = []; lyricLines.forEach((line, li) => line.split(/\s+/).forEach(w => { if (norm(w)) L.push([li, w]) }));
  const a = L.map(x => norm(x[1])), b = whisper.map(w => norm(w.text)), times = new Array(L.length).fill(null), fixes = [];
  for (const [op, i0, i1, j0, j1] of opcodes(a, b)) {
    if (op === "equal") for (let k = 0; k < i1 - i0; k++) times[i0 + k] = [whisper[j0 + k].start, whisper[j0 + k].end];
    else if (op === "replace") {
      const t0 = whisper[j0].start, t1 = whisper[j1 - 1].end, lens = a.slice(i0, i1).map(x => Math.max(1, x.length)), tot = lens.reduce((p, q) => p + q, 0);
      let c = t0; for (let k = 0; k < i1 - i0; k++) { const d = (t1 - t0) * lens[k] / tot; times[i0 + k] = [c, c + d]; c += d }
      fixes.push(`heard '${whisper.slice(j0, j1).map(w => w.text).join(" ")}' -> '${L.slice(i0, i1).map(x => x[1]).join(" ")}'`);
    } else if (op === "insert") fixes.push(`dropped extra '${whisper.slice(j0, j1).map(w => w.text).join(" ")}'`);
    else fixes.push(`added missing '${L.slice(i0, i1).map(x => x[1]).join(" ")}'`);
  }
  for (let i = 0; i < L.length; i++) if (!times[i]) {
    let j = i; while (j < L.length && !times[j]) j++;
    const t0 = i ? times[i - 1][1] : (j < L.length ? times[j][0] - 0.3 : 0), t1 = j < L.length ? times[j][0] : t0 + 0.3 * (j - i), n = j - i;
    for (let k = 0; k < n; k++) times[i + k] = [t0 + (t1 - t0) * k / n, t0 + (t1 - t0) * (k + 1) / n];
  }
  const lines = lyricLines.map((text, li) => ({ text, emph: null, words: L.map((x, i) => [x, i]).filter(([x]) => x[0] === li).map(([x, i]) => ({ text: x[1], start: +times[i][0].toFixed(3), end: +times[i][1].toFixed(3) })) }))
    .filter(l => l.words.length);
  return { lines: retime(lines), fixes };
}
export function whisperToLines(whisper) {          // no lyrics text: group raw words into lines
  const lines = []; let cur = [];
  const push = () => { if (cur.length) lines.push({ text: cur.map(w => w.text).join(" "), words: cur, emph: null }); cur = [] };
  for (const w of whisper) {
    const last = cur[cur.length - 1];
    if (last && (w.start - last.end > 0.6 || cur.length >= 7 || /[.!?]$/.test(last.text))) push();
    cur.push({ text: w.text, start: +w.start.toFixed(3), end: +w.end.toFixed(3) });
  }
  push(); return retime(lines);
}
export function parsePronHints(text) {             // "word = how it is sung" per line
  const out = {}; for (const ln of (text || "").split(/\r?\n/)) { const i = ln.indexOf("="); if (i > 0) { const k = ln.slice(0, i).trim(), v = ln.slice(i + 1).trim(); if (k && v) out[k.toLowerCase()] = v } }
  return out;
}
