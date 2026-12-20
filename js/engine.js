// Kinetic Typography - drawing engine (browser port of kinetic_subs.py).
// Layout: each lyric line becomes one tilted block of rows. Runs of plain ("basic") words wrap into small rows, runs of
// key words into big rows; the block shrinks until it fits the largest free area of the safe zone (minus no-text boxes).
export const FORMATS = {
  vertical:  { size: [1080, 1920], safe: [60, 235, 905, 1395] },   // below the Shorts header, above caption, left of buttons
  landscape: { size: [1920, 1080], safe: [96, 54, 1824, 1026] },   // 5% margins
};
export const MODES = ["word", "slide", "chunk", "static"];
export const STOP = new Set(("a an the i im me my you youre your to of and or but for in on at is it its be just so that this " +
  "with have has could would should can cant dont doesnt never any maybe once thats get got some").split(" "));
export const norm = s => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const STYLE_DEFAULT = {
  small: { font: "Oswald", color: "#ece0c4", size: 112, caps: true },
  key:   { font: "UnifrakturMaguntia", color: "#ce1c2c", size: 260, caps: false },
  scale: 1.0,
};
export function styleOf(p) {
  const s = p.style || {};
  return { scale: +(s.scale ?? 1), small: { ...STYLE_DEFAULT.small, ...(s.small || {}) }, key: { ...STYLE_DEFAULT.key, ...(s.key || {}) } };
}
export function emphAuto(ln) {
  let best = 0, bl = -1;
  ln.words.forEach((w, i) => { const n = norm(w.text); if (!STOP.has(n) && n.length > bl) { bl = n.length; best = i } });
  if (bl < 0) ln.words.forEach((w, i) => { const n = norm(w.text).length; if (n > bl) { bl = n; best = i } });
  return best;
}
export function emphSet(ln) {                       // key words: "emph" is a list of word indexes; null = automatic
  const e = ln.emph;
  if (e === null || e === undefined) return ln.words.length ? [emphAuto(ln)] : [];
  return [...new Set((Array.isArray(e) ? e : [e]).map(Number))].filter(i => i >= 0 && i < ln.words.length).sort((a, b) => a - b);
}
export function retime(lines) {
  // A line appears at its first word, but never before the previous line's last word ended; it stays until 0.8 s after
  // its last word, cut 0.05 s before the next line appears.
  for (const ln of lines) ln.words.sort((a, b) => a.start - b.start);
  let prevEnd = null;
  for (const ln of lines) {
    if (!ln.words.length) continue;
    let s = ln.words[0].start; if (prevEnd !== null && prevEnd + 0.02 > s) s = prevEnd + 0.02;
    ln.start = +s.toFixed(3); prevEnd = ln.words[ln.words.length - 1].end;
  }
  lines.forEach((ln, k) => {
    if (!ln.words.length) return;
    const nxt = lines.slice(k + 1).find(l => l.words.length), e = ln.words[ln.words.length - 1].end + 0.8;
    ln.end = +Math.max(ln.start + 0.3, nxt ? Math.min(e, nxt.start - 0.05) : e).toFixed(3);
  });
  return lines;
}
export function freeRects(safe, boxes, step = 20) {  // large empty rectangles of the safe zone avoiding every box
  const [x0, y0, x1, y1] = safe, gx = [], gy = [];
  for (let x = x0; x <= x1; x += step) gx.push(x);
  for (let y = y0; y <= y1; y += step) gy.push(y);
  const hit = r => boxes.some(b => !(r[2] <= b[0] || r[0] >= b[2] || r[3] <= b[1] || r[1] >= b[3]));
  const best = [];
  for (let i = 0; i < gx.length; i++) for (let j = 0; j < gy.length; j++) {
    const ax = gx[i], ay = gy[j];
    for (let q = gx.length - 1; q > i; q--) {
      const bx = gx[q]; if (bx - ax < 300) break;
      let lo = j + 1, hi = gy.length - 1, r = null;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (!hit([ax, ay, bx, gy[m]])) { r = [ax, ay, bx, gy[m]]; lo = m + 1 } else hi = m - 1 }
      if (r && r[3] - r[1] >= 300) { best.push(r); break }
    }
  }
  best.sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
  return best.slice(0, 12);
}
export function textArea(p) {
  const r = freeRects(FORMATS[p.format].safe, p.boxes || []);
  if (!r.length) throw new Error("No free space: the no-text boxes cover the whole safe area");
  return r[0];
}
const fontCss = (fam, size) => `${size}px "${fam}", serif`;
const showText = (txt, kind, st) => st[kind].caps ? txt.toUpperCase() : txt;
const keyText = t => t.replace(/[,.;:!?-]+$/, "");                 // no stray end punctuation on big words (keeps "-$1,111")
const mctx = (typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(8, 8) : document.createElement("canvas")).getContext("2d");
function measure(txt, fam, size) { mctx.font = fontCss(fam, size); return mctx.measureText(txt).width }
function hexRgb(h) { h = h.replace("#", ""); return [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16)) }

export function layoutLine(ln, rect, angle, st) {
  const keys = new Set(emphSet(ln)), ws = ln.words, kind = i => keys.has(i) ? "key" : "small";
  const rw = rect[2] - rect[0], rh = rect[3] - rect[1], runs = [];
  ws.forEach((w, i) => { const last = runs[runs.length - 1]; if (last && kind(last[last.length - 1]) === kind(i)) last.push(i); else runs.push([i]) });
  let rows, heights, widths, size, wid, gap, total;
  for (let sc = 1; sc >= 0.3; sc -= 0.04) {
    size = { small: Math.max(8, Math.round(st.small.size * st.scale * sc)), key: Math.max(8, Math.round(st.key.size * st.scale * sc)) };
    gap = size.small * 0.28;
    const cache = {};
    wid = i => cache[i] ??= measure(showText(kind(i) === "key" ? keyText(ws[i].text) : ws[i].text, kind(i), st), st[kind(i)].font, size[kind(i)]);
    rows = [];
    for (const run of runs) {
      let cur = [], w = 0;
      for (const i of run) { if (cur.length && w + gap + wid(i) > rw * 0.92) { rows.push(cur); cur = []; w = 0 } w += (cur.length ? gap : 0) + wid(i); cur.push(i) }
      if (cur.length) rows.push(cur);
    }
    heights = rows.map(r => size[kind(r[0])] * (kind(r[0]) === "key" ? 0.78 : 0.95));
    widths = rows.map(r => r.reduce((a, i) => a + wid(i), 0) + gap * (r.length - 1));
    total = heights.reduce((a, b) => a + b, 0);
    if (Math.max(...widths) <= rw * 0.95 && total <= rh * 0.92) break;
  }
  const cx0 = (rect[0] + rect[2]) / 2, cy0 = (rect[1] + rect[3]) / 2, out = {}, a = -angle * Math.PI / 180;
  let y = cy0 - total / 2;
  rows.forEach((r, k) => {
    const w = widths[k], stag = rows.length > 1 && kind(r[0]) === "small" ? 0.12 * rw * (k % 2 ? 1 : -1) : 0;
    let x = cx0 - w / 2 + Math.max(-(rw - w) / 2, Math.min((rw - w) / 2, stag)); const yc = y + heights[k] / 2;
    for (const i of r) {
      const ww = wid(i), dx = x + ww / 2 - cx0, dy = yc - cy0;
      out[i] = { cx: cx0 + dx * Math.cos(a) - dy * Math.sin(a), cy: cy0 + dx * Math.sin(a) + dy * Math.cos(a), size: size[kind(i)], kind: kind(i) };
      x += ww + gap;
    }
    y += heights[k];
  });
  return out;
}
export function wordImage(txt, kind, size, angle, st) {
  // one word, drawn once (outline, glow or dark halo), pre-rotated, on its own canvas
  const s = st[kind], t = showText(txt, kind, st), font = fontCss(s.font, size);
  mctx.font = font; const tw = Math.ceil(mctx.measureText(t).width), th = Math.ceil(size * 1.25);
  const pad = Math.ceil(kind === "key" ? size / 5 : 24), W = tw + pad * 2, H = th + pad * 2;
  const a = angle * Math.PI / 180, RW = Math.ceil(Math.abs(W * Math.cos(a)) + Math.abs(H * Math.sin(a))), RH = Math.ceil(Math.abs(W * Math.sin(a)) + Math.abs(H * Math.cos(a)));
  const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(RW, RH) : Object.assign(document.createElement("canvas"), { width: RW, height: RH });
  const g = c.getContext("2d"), [r, gr, b] = hexRgb(s.color);
  g.translate(RW / 2, RH / 2); g.rotate(-a); g.font = font; g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
  if (kind === "key") {
    g.shadowColor = `rgba(${Math.min(255, r * 1.15 + 25)},${Math.min(255, gr * 1.15 + 25)},${Math.min(255, b * 1.15 + 25)},0.95)`; g.shadowBlur = size / 6;
    g.fillStyle = s.color; g.fillText(t, 0, 0); g.fillText(t, 0, 0);
    g.shadowBlur = 0; g.lineWidth = Math.max(2, size / 30); g.strokeStyle = `rgb(${r * 0.22 | 0},${gr * 0.22 | 0},${b * 0.22 | 0})`; g.strokeText(t, 0, 0);
    g.fillText(t, 0, 0);
  } else {
    g.shadowColor = "rgba(0,0,0,0.9)"; g.shadowBlur = 14; g.lineWidth = Math.max(2, size / 18); g.strokeStyle = "#190610"; g.strokeText(t, 0, 0);
    g.shadowBlur = 0; g.fillStyle = s.color; g.fillText(t, 0, 0);
  }
  return c;
}
export function buildLine(p, k, area, cache) {
  const ln = p.lines[k], st = styleOf(p), ang = k % 2 === 0 ? -6 : 5;
  const key = JSON.stringify([ln.words.map(w => [w.text, w.start, w.end]), ln.emph, area, st, ang]);
  if (cache && cache.has(key)) { const c = cache.get(key); return { ...c, start: ln.start, end: ln.end } }
  const pl = layoutLine(ln, area, ang, st), words = ln.words.map((w, i) => {
    const q = pl[i]; return { ...w, ...q, img: wordImage(q.kind === "key" ? keyText(w.text) : w.text, q.kind, Math.round(q.size), ang, st) };
  });
  words.forEach((w, i) => { let j = i; while (j > 0 && words[j - 1].kind === w.kind) j--; w.chunkT = words[j].start });  // Chunk Pop
  const out = { start: ln.start, end: ln.end, angle: ang, wlist: words };
  if (cache) { cache.set(key, out); if (cache.size > 400) cache.delete(cache.keys().next().value) }
  return out;
}
export function build(p, cache) {
  retime(p.lines);
  const area = textArea(p);
  return { size: FORMATS[p.format].size, area, lines: p.lines.map((_, k) => buildLine(p, k, area, cache)) };
}
const easeOut = x => { x = Math.min(1, Math.max(0, x)); return 1 - (1 - x) ** 3 };
export function drawFrame(g, t, built, mode) {   // draws the text layer of time t (transparent canvas)
  const [W] = built.size;
  for (const ln of built.lines) {
    if (!(ln.start - (mode === "slide" ? 0.3 : 0) <= t && t < ln.end + 0.2)) continue;
    const fade = t >= ln.end ? 1 - easeOut((t - ln.end) / 0.18) : 1;
    const slide = mode === "slide" ? (1 - easeOut((t - ln.start + 0.25) / 0.35)) * (ln.angle < 0 ? -W * 0.35 : W * 0.35) : 0;
    for (const w of ln.wlist) {
      const t0 = mode === "word" ? Math.max(w.start, ln.start) : mode === "chunk" ? Math.max(w.chunkT, ln.start) : ln.start - (mode === "slide" ? 0.25 : 0);
      if (t < t0) continue;
      const u = (t - t0) / (w.kind === "key" ? 0.16 : 0.12), op = easeOut(u) * fade;
      const pop = mode === "word" || mode === "chunk", sc = pop ? 1 + (w.kind === "key" ? 0.55 : 0.25) * (1 - easeOut(u)) : 1;
      const iw = w.img.width * sc, ih = w.img.height * sc;
      if (pop && w.kind === "key" && u < 1) { g.globalAlpha = 0.25 * op; g.drawImage(w.img, w.cx - iw / 2 - 40 * (1 - u), w.cy - ih / 2, iw, ih) }
      g.globalAlpha = op; g.drawImage(w.img, w.cx + slide - iw / 2, w.cy - ih / 2, iw, ih);
    }
  }
  g.globalAlpha = 1;
}
export function rippleAll(lines, li, i) {
  // push every word the edited word now overlaps, keeping each one's length, through the whole song (across lines);
  // stops at the first word with room, never below 0 s
  const all = []; lines.forEach((l, a) => l.words.forEach((w, b) => all.push({ w, a, b })));
  const g = all.findIndex(x => x.a === li && x.b === i), mv = (w, d) => { w.start = +(w.start + d).toFixed(3); w.end = +(w.end + d).toFixed(3) };
  for (let j = g + 1; j < all.length; j++) { const o = all[j - 1].w.end - all[j].w.start; if (o <= 0.0005) break; mv(all[j].w, o) }
  for (let j = g - 1; j >= 0; j--) { let o = all[j].w.end - all[j + 1].w.start; if (o <= 0.0005) break; o = Math.min(o, all[j].w.start); mv(all[j].w, -o); if (all[j].w.start <= 0) break }
}
export function drawShortsUI(g, W, H) {              // generic YouTube Shorts feed screen (positions measured from screenshots)
  const k = W / 1080, S = v => v * k, wht = "rgba(255,255,255,0.92)";
  const grad = g.createLinearGradient(0, S(1350), 0, H); grad.addColorStop(0, "rgba(0,0,0,0)"); grad.addColorStop(1, "rgba(0,0,0,0.6)");
  g.fillStyle = grad; g.fillRect(0, S(1350), W, H - S(1350)); g.fillStyle = "rgba(15,15,15,0.92)"; g.fillRect(0, S(1700), W, H - S(1700));
  g.fillStyle = wht; g.font = `${S(30)}px system-ui`; g.fillText("12:30", S(40), S(46));
  g.font = `bold ${S(48)}px system-ui`; g.fillText("Shorts", S(40), S(175));
  g.strokeStyle = wht; g.lineWidth = S(4); for (const x of [857, 947]) { g.beginPath(); g.arc(S(x), S(157), S(22), 0, 7); g.stroke() }
  g.beginPath(); g.arc(S(1029), S(157), S(29), 0, 7); g.fill();
  g.font = `${S(26)}px system-ui`; g.textAlign = "center";
  ["3K", "Dislike", "1.2K", "Share", ""].forEach((lab, i) => { const y = S(760 + i * 175); g.fillRect(S(945), y, S(65), S(62)); g.fillText(lab, S(977), y + S(98)) });
  g.fillStyle = "rgba(120,120,120,0.92)"; g.fillRect(S(935), S(1600), S(85), S(85)); g.fillStyle = wht; g.textAlign = "left";
  g.font = `${S(36)}px system-ui`; g.fillText("Lyric video caption text", S(60), S(1450)); g.font = `${S(32)}px system-ui`; g.fillText("\u25B6  Cut from ...", S(60), S(1515));
  g.beginPath(); g.arc(S(95), S(1627), S(35), 0, 7); g.fill(); g.font = `bold ${S(34)}px system-ui`; g.fillText("Your channel", S(150), S(1640));
  g.fillStyle = "rgba(255,255,255,0.25)"; g.fillRect(S(420), S(1596), S(195), S(64)); g.fillStyle = wht; g.fillText("Subscribe", S(435), S(1640));
  g.font = `${S(24)}px system-ui`; g.textAlign = "center";
  ["Home", "Shorts", "", "Subscriptions", "Library"].forEach((lab, i) => { const cx = S(108 + i * 216); g.strokeRect(cx - S(26), S(1735), S(52), S(52)); g.fillText(lab, cx, S(1820)) });
  g.textAlign = "left";
}
