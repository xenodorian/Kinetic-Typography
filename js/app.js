// Kinetic Typography - editor. Everything runs in the browser; nothing is uploaded.
import { FORMATS, STYLE_DEFAULT, styleOf, emphSet, retime, build, drawFrame, rippleAll, drawShortsUI, norm } from "./engine.js";
import { align, whisperToLines, parsePronHints } from "./align.js";
import { decodeFile, mixToWavBlob, mono16k, vocalOnsets, snapToOnsets, auditProject } from "./audio.js";
import { recordWebM, pngZip, download } from "./export.js";

const $ = id => document.getElementById(id);
const BUILTIN_FONTS = ["UnifrakturMaguntia", "Pirata One", "Metal Mania", "Creepster", "Oswald", "Anton", "Bebas Neue", "Teko", "Cinzel", "Playfair Display", "Special Elite", "Georgia", "Impact", "Arial"];
const extraFonts = new Set();
const blankProject = (format = "vertical") => ({ app: "kinetic-typography", version: 1, format, mode: "word", boxes: [], lines: [], whisper: [], style: JSON.parse(JSON.stringify(STYLE_DEFAULT)),
  bg: null, bgName: null, vocalName: null, instName: null, lyricsText: "", pronHints: "", snapWindow: 0.08, asrModel: "onnx-community/whisper-base.en_timestamped", language: "en" });
let P = blankProject(), D = null, cache = new Map(), undo = [], dirty = false, sel = { line: -1, word: -1 }, t = 0, playing = false, showUI = false, boxMode = false;
let fileHandle = null, fileName = "untitled.json", bgImg = null, media = { vocal: null, inst: null, x16: null, onsets: null }, clockStart = 0, playFromT = 0;
const cv = $("cv"), g = cv.getContext("2d"), ov = $("ov"), og = ov.getContext("2d"), aud = $("aud");

// ---------- building + drawing
async function fontsReady() { const st = styleOf(P); await Promise.all(["small", "key"].map(k => document.fonts.load(`40px "${st[k].font}"`).catch(() => {}))) }
function rebuild() {
  try { D = build(P, cache); $("err").textContent = "" } catch (e) { D = null; $("err").textContent = e.message }
  draw(); renderLines();
}
function duration() { return Math.max(1, media.vocal?.duration || 0, media.inst?.duration || 0, ...P.lines.map(l => (l.end || 0) + 0.5)) }
function fit() {
  const [W, H] = FORMATS[P.format].size, wrap = $("stageWrap").getBoundingClientRect(), s = Math.min((wrap.height - 90) / H, (wrap.width - 36) / W);
  const st = $("stage"); st.style.width = W * s + "px"; st.style.height = H * s + "px";
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H }
  ov.width = Math.round(W * s); ov.height = Math.round(H * s); draw(); drawOv();
}
function draw() {
  const [W, H] = FORMATS[P.format].size; g.clearRect(0, 0, W, H); g.fillStyle = "#121214"; g.fillRect(0, 0, W, H);
  if (bgImg) { const s = Math.max(W / bgImg.width, H / bgImg.height); g.drawImage(bgImg, (W - bgImg.width * s) / 2, (H - bgImg.height * s) / 2, bgImg.width * s, bgImg.height * s) }
  if (D) drawFrame(g, t, D, P.mode);
  if (showUI && P.format === "vertical") drawShortsUI(g, W, H);
}
function drawOv() {
  og.clearRect(0, 0, ov.width, ov.height); if (!boxMode) return; const s = ov.width / FORMATS[P.format].size[0], [a, b, c, d] = FORMATS[P.format].safe;
  og.setLineDash([8, 6]); og.strokeStyle = "#5f5"; og.lineWidth = 2; og.strokeRect(a * s, b * s, (c - a) * s, (d - b) * s); og.setLineDash([]);
  if (D) { const [x0, y0, x1, y1] = D.area; og.strokeStyle = "#ffffff66"; og.strokeRect(x0 * s, y0 * s, (x1 - x0) * s, (y1 - y0) * s) }
  for (const bx of P.boxes) { og.fillStyle = "#e0303f44"; og.strokeStyle = "#ff5a66"; og.fillRect(bx[0] * s, bx[1] * s, (bx[2] - bx[0]) * s, (bx[3] - bx[1]) * s); og.strokeRect(bx[0] * s, bx[1] * s, (bx[2] - bx[0]) * s, (bx[3] - bx[1]) * s) }
  if (drag) { og.strokeStyle = "#ffd34d"; og.strokeRect(Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0)) }
}
window.addEventListener("resize", fit);

// ---------- editing state
function setDirty(d) { dirty = d; $("saveBtn").classList.toggle("dirty", d); $("status").innerHTML = d ? '<span style="color:#ffb84d">&#9679; Unsaved changes</span>' : $("status").innerHTML }
function pushUndo() { undo.push(JSON.stringify({ lines: P.lines, boxes: P.boxes, style: P.style, mode: P.mode, format: P.format })); if (undo.length > 150) undo.shift() }
function doUndo() { if (!undo.length) return; Object.assign(P, JSON.parse(undo.pop())); changed() }
function changed() { setDirty(true); rebuild(); drawOv(); inspector(); syncTop() }
window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = "" } });

// ---------- lyrics list
const esc = s => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
function renderLines() {
  const box = $("lines"), keep = box.scrollTop;
  if (!P.lines.length) { box.innerHTML = '<div class="empty">No lyrics yet. Open the <b>Source</b> tab to add the vocal and the lyrics text, then align or transcribe.</div>'; return }
  box.innerHTML = "";
  P.lines.forEach((l, li) => {
    const row = document.createElement("div"), k = emphSet(l); row.className = "ln" + (li === sel.line ? " sel" : "") + (t >= l.start && t < l.end ? " now" : "");
    row.innerHTML = `<span class="t">${(l.start ?? 0).toFixed(2)}</span><span class="x">${l.words.map((w, i) => k.includes(i) ? `<b>${esc(w.text)}</b>` : esc(w.text)).join(" ")}</span>`;
    row.onclick = () => { sel = { line: li, word: -1 }; seek(Math.max(0, l.start - 0.1)); renderLines(); inspector() }; box.appendChild(row);
    if (li === sel.line) {
      const ch = document.createElement("div"); ch.className = "chips";
      l.words.forEach((w, wi) => {
        const c = document.createElement("span"); c.className = "chip" + (k.includes(wi) ? " key" : "") + (wi === sel.word ? " sel" : "") + (t >= w.start ? " played" : "");
        c.textContent = w.text; c.title = `${w.start.toFixed(2)} s - click: playhead here, double-click: key word on/off`;
        c.onclick = e => { e.stopPropagation(); sel.word = wi; ch.querySelectorAll(".chip").forEach(x => x.classList.remove("sel")); c.classList.add("sel"); seek(Math.max(0, w.start - 0.1)); inspector() };
        c.ondblclick = e => { e.stopPropagation(); sel = { line: li, word: wi }; toggleKey() };
        ch.appendChild(c);
      });
      box.appendChild(ch);
    }
  });
  box.scrollTop = keep;
}
const W = () => sel.line >= 0 && sel.word >= 0 ? P.lines[sel.line]?.words[sel.word] : null;
function inspector() { const w = W(); $("insp").classList.toggle("off", !w); if (!w) return; $("wText").value = w.text; $("wStart").value = w.start.toFixed(2); $("wEnd").value = w.end.toFixed(2) }
function editWord(fn) {
  const w = W(); if (!w) return; pushUndo(); fn(w); w.start = Math.max(0, +w.start.toFixed(3)); w.end = Math.max(w.start + 0.05, +w.end.toFixed(3));
  rippleAll(P.lines, sel.line, sel.word); changed();
}
const lineText = l => { l.text = l.words.map(w => w.text).join(" ") };
$("wText").onchange = () => editWord(w => { w.text = $("wText").value.trim() || w.text; lineText(P.lines[sel.line]) });
$("wStart").onchange = () => editWord(w => { const d = w.end - w.start; w.start = +$("wStart").value; if (w.end <= w.start) w.end = w.start + d });
$("wEnd").onchange = () => editWord(w => { const e = +$("wEnd").value; if (e <= w.start + 0.05) { const d = w.end - w.start; w.start = Math.max(0, e - d); w.end = Math.max(e, w.start + 0.05) } else w.end = e });
const nudge = dt => editWord(w => { w.start += dt; w.end += dt });
$("nudgeL").onclick = () => nudge(-0.05); $("nudgeR").onclick = () => nudge(0.05);
const setNow = () => editWord(w => { const d = Math.max(0.1, w.end - w.start); w.start = t; w.end = t + d });
$("setNow").onclick = setNow;
function toggleKey() { if (!W()) return; pushUndo(); const l = P.lines[sel.line], s = new Set(emphSet(l)); s.has(sel.word) ? s.delete(sel.word) : s.add(sel.word); l.emph = [...s].sort((a, b) => a - b); changed() }
$("mkKey").onclick = toggleKey;
$("autoKey").onclick = () => { if (sel.line < 0) return; pushUndo(); P.lines[sel.line].emph = null; changed() };
function insertWord() {
  if (sel.line < 0) return; const l = P.lines[sel.line]; pushUndo();
  const i = sel.word < 0 ? l.words.length - 1 : sel.word, prev = l.words[i], next = l.words[i + 1], s = +(prev ? prev.end : l.start).toFixed(3);
  l.words.splice(i + 1, 0, { text: "word", start: s, end: +(next ? Math.max(s + 0.05, Math.min(s + 0.3, next.start)) : s + 0.3).toFixed(3) });
  if (Array.isArray(l.emph)) l.emph = l.emph.map(k => k > i ? k + 1 : k);
  lineText(l); sel.word = i + 1; changed(); setTimeout(() => { $("wText").focus(); $("wText").select() }, 30);
}
function deleteWord() {
  const w = W(); if (!w) return; const l = P.lines[sel.line];
  if (l.words.length < 2) { $("status").textContent = "A line needs at least one word"; return }
  pushUndo(); const d = sel.word; l.words.splice(d, 1);
  if (Array.isArray(l.emph)) { l.emph = l.emph.filter(k => k !== d).map(k => k > d ? k - 1 : k); if (!l.emph.length) l.emph = null }
  lineText(l); sel.word = Math.min(d, l.words.length - 1); changed();
}
$("insWord").onclick = insertWord; $("delWord").onclick = deleteWord;

// ---------- boxes on the preview
let drag = null;
ov.addEventListener("contextmenu", e => { e.preventDefault(); const s = ov.width / FORMATS[P.format].size[0], x = e.offsetX / s, y = e.offsetY / s;
  const i = P.boxes.findIndex(b => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]); if (i >= 0) { pushUndo(); P.boxes.splice(i, 1); cache.clear(); changed() } });
ov.addEventListener("mousedown", e => { if (!e.button) drag = { x0: e.offsetX, y0: e.offsetY, x1: e.offsetX, y1: e.offsetY } });
ov.addEventListener("mousemove", e => { if (drag) { drag.x1 = e.offsetX; drag.y1 = e.offsetY; drawOv() } });
window.addEventListener("mouseup", () => { if (!drag) return; const s = ov.width / FORMATS[P.format].size[0], d = drag; drag = null;
  const b = [Math.min(d.x0, d.x1) / s, Math.min(d.y0, d.y1) / s, Math.max(d.x0, d.x1) / s, Math.max(d.y0, d.y1) / s].map(Math.round);
  if (b[2] - b[0] > 15 && b[3] - b[1] > 15) { pushUndo(); P.boxes.push(b); changed() } else drawOv() });

// ---------- transport (audio clock when there is audio, wall clock otherwise)
function seek(tt) { t = Math.max(0, Math.min(tt, duration())); if (aud.src) aud.currentTime = t; clockStart = performance.now(); playFromT = t; $("scrub").value = t; tick(); draw() }
function tick() { $("time").textContent = `${t.toFixed(2)} / ${duration().toFixed(2)}` }
$("scrub").oninput = e => seek(+e.target.value);
function play() { if (playing) return; playing = true; $("play").innerHTML = "&#10074;&#10074;"; clockStart = performance.now(); playFromT = t; if (aud.src) { aud.currentTime = t; aud.play().catch(() => {}) } }
function pause() { if (!playing) return; playing = false; $("play").innerHTML = "&#9654;"; if (aud.src) { aud.pause(); t = aud.currentTime } $("scrub").value = t; tick(); draw() }
const togglePlay = () => playing ? pause() : play();
$("play").onclick = togglePlay; $("stop").onclick = () => { pause(); seek(0) };
let lastLine = -2;
(function loop() {
  if (playing) {
    t = aud.src && !aud.paused ? aud.currentTime : playFromT + (performance.now() - clockStart) / 1000;
    if (t >= duration()) { pause(); t = duration() }
    $("scrub").value = t; tick(); draw();
    const cur = P.lines.findIndex(l => t >= l.start && t < l.end); if (cur !== lastLine) { lastLine = cur; renderLines() }
  }
  requestAnimationFrame(loop);
})();

// ---------- top bar
function syncTop() {
  for (const [id, v] of [["mode", P.mode], ["format", P.format]]) for (const b of $(id).children) b.classList.toggle("on", b.dataset.v === v);
  $("proj").textContent = fileName; $("scrub").max = duration().toFixed(2); tick(); syncStyle(); syncSource();
}
for (const id of ["mode", "format"]) for (const b of $(id).children) b.onclick = () => { pushUndo(); P[id] = b.dataset.v; cache.clear(); fit(); changed() };
$("ui").onclick = () => { showUI = !showUI; $("ui").classList.toggle("on", showUI); draw() };
$("boxes").onclick = () => { boxMode = !boxMode; $("boxes").classList.toggle("on", boxMode); ov.classList.toggle("boxes", boxMode); drawOv() };
const tabs = { lyrics: ["tabLyrics", "lyricsPane"], style: ["tabStyle", "stylePane"], source: ["tabSource", "sourcePane"] };
for (const [k, [tb, pn]] of Object.entries(tabs)) $(tb).onclick = () => { for (const [, [b2, p2]] of Object.entries(tabs)) { $(b2).classList.toggle("on", b2 === tb); $(p2).style.display = p2 === pn ? (p2 === "lyricsPane" ? "flex" : "block") : "none" } };

// ---------- files: pick, save, open
function pickFile(accept) { return new Promise(res => { const f = $("fileIn"); f.value = ""; f.accept = accept; f.onchange = () => res(f.files[0] || null); f.click() }) }
const projectJson = () => JSON.stringify(P, null, 1);
async function saveTo(handle) { const w = await handle.createWritable(); await w.write(projectJson()); await w.close() }
async function save(as) {
  try {
    if (window.showSaveFilePicker) {
      if (as || !fileHandle) fileHandle = await window.showSaveFilePicker({ suggestedName: fileName, types: [{ description: "Kinetic Typography project", accept: { "application/json": [".json"] } }] });
      await saveTo(fileHandle); fileName = fileHandle.name;
    } else { download(new Blob([projectJson()], { type: "application/json" }), fileName) }
    setDirty(false); $("status").textContent = "Saved " + new Date().toLocaleTimeString(); syncTop();
  } catch (e) { if (e.name !== "AbortError") $("status").textContent = "Save failed: " + e.message }
}
$("saveBtn").onclick = () => save(false); $("saveAsBtn").onclick = () => save(true);
async function loadProject(text, name, handle) {
  const q = JSON.parse(text); if (!Array.isArray(q.lines)) throw new Error("Not a Kinetic Typography project");
  P = { ...blankProject(q.format || "vertical"), ...q }; fileName = name; fileHandle = handle || null; undo = []; sel = { line: -1, word: -1 }; cache.clear();
  bgImg = null; if (P.bg) { bgImg = new Image(); bgImg.onload = draw; bgImg.src = P.bg }
  $("lyrText").value = P.lyricsText || ""; $("pronHints").value = P.pronHints || ""; setDirty(false); await fontsReady(); fit(); rebuild(); syncTop(); seek(0);
  $("status").textContent = `Opened ${name}` + (P.vocalName && !media.vocal ? ` - choose the audio again in Source (${P.vocalName})` : "");
}
$("openBtn").onclick = async () => {
  if (dirty && !confirm("You have unsaved changes. Open another project and lose them?")) return;
  try {
    if (window.showOpenFilePicker) { const [h] = await window.showOpenFilePicker({ types: [{ description: "Kinetic Typography project", accept: { "application/json": [".json"] } }] }); const f = await h.getFile(); await loadProject(await f.text(), f.name, h) }
    else { const f = await pickFile(".json"); if (f) await loadProject(await f.text(), f.name) }
  } catch (e) { if (e.name !== "AbortError") $("status").textContent = e.message }
};
$("newBtn").onclick = () => { if (dirty && !confirm("You have unsaved changes. Start a new project and lose them?")) return;
  P = blankProject(P.format); fileName = "untitled.json"; fileHandle = null; undo = []; sel = { line: -1, word: -1 }; bgImg = null; cache.clear();
  $("lyrText").value = ""; $("pronHints").value = ""; setDirty(false); fit(); rebuild(); syncTop(); seek(0) };

// ---------- style tab
function fillFonts() {
  const list = [...BUILTIN_FONTS, ...extraFonts];
  for (const k of ["small", "key"]) { const s = $("sFont_" + k), cur = styleOf(P)[k].font; s.innerHTML = ""; for (const f of [...new Set([cur, ...list])]) { const o = document.createElement("option"); o.value = f; o.textContent = f; s.appendChild(o) } s.value = cur }
}
function syncStyle() {
  const st = styleOf(P); $("bgName").textContent = P.bgName || "none"; fillFonts();
  for (const k of ["small", "key"]) { const s = st[k]; $("sColor_" + k).value = s.color; $("sSize_" + k).value = s.size; $("vSize_" + k).textContent = s.size; $("sCaps_" + k).checked = !!s.caps;
    const sm = $("sample_" + k); sm.style.fontFamily = `"${s.font}", serif`; sm.style.color = s.color; sm.style.textTransform = s.caps ? "uppercase" : "none"; sm.style.textShadow = k === "key" ? `0 0 12px ${s.color}` : "0 0 6px #000" }
  $("sScale").value = st.scale; $("vScale").textContent = (+st.scale).toFixed(2);
}
async function setStyle(k, field, v) { pushUndo(); const st = styleOf(P); if (k) st[k][field] = v; else st[field] = v; P.style = st; await fontsReady(); cache.clear(); changed() }
for (const k of ["small", "key"]) {
  $("sFont_" + k).onchange = e => setStyle(k, "font", e.target.value); $("sColor_" + k).onchange = e => setStyle(k, "color", e.target.value);
  $("sSize_" + k).oninput = e => { $("vSize_" + k).textContent = e.target.value }; $("sSize_" + k).onchange = e => setStyle(k, "size", +e.target.value);
  $("sCaps_" + k).onchange = e => setStyle(k, "caps", e.target.checked);
}
$("sScale").oninput = e => { $("vScale").textContent = (+e.target.value).toFixed(2) }; $("sScale").onchange = e => setStyle(null, "scale", +e.target.value);
async function setBackground(file) {
  const url = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file) });
  bgImg = new Image(); bgImg.onload = draw; bgImg.src = url; P.bg = url; P.bgName = file.name; setDirty(true); syncStyle();
}
$("bgPick").onclick = async () => { const f = await pickFile("image/*"); if (f) setBackground(f) };
$("bgClear").onclick = () => { P.bg = null; P.bgName = null; bgImg = null; setDirty(true); syncStyle(); draw() };
$("localFonts").onclick = async () => {
  if (!window.queryLocalFonts) { $("status").textContent = "This browser can't list local fonts; use Add a font file"; return }
  try { const fonts = await window.queryLocalFonts(); fonts.forEach(f => extraFonts.add(f.family)); fillFonts(); $("status").textContent = `${extraFonts.size} local fonts added to the lists` } catch (e) { $("status").textContent = e.message }
};
$("fontFile").onclick = async () => {
  const f = await pickFile(".ttf,.otf,.woff,.woff2"); if (!f) return; const fam = f.name.replace(/\.[^.]+$/, "");
  const face = new FontFace(fam, await f.arrayBuffer()); await face.load(); document.fonts.add(face); extraFonts.add(fam); fillFonts(); $("status").textContent = `Font "${fam}" added`;
};

// ---------- source tab: audio, lyrics, models
function syncSource() {
  $("vocalName").textContent = media.vocal ? P.vocalName : P.vocalName ? `${P.vocalName} (choose again)` : "none";
  $("instName").textContent = media.inst ? P.instName : P.instName ? `${P.instName} (choose again)` : "none";
  $("wModel").value = P.asrModel; $("wLang").value = P.language || "en"; $("snapWin").value = P.snapWindow ?? 0.08;
}
function refreshAudio() { const b = mixToWavBlob(media.vocal, media.inst); if (aud.src) URL.revokeObjectURL(aud.src); if (b) aud.src = URL.createObjectURL(b); else aud.removeAttribute("src"); $("scrub").max = duration().toFixed(2); tick() }
async function setAudio(kind, file) {
  $("status").textContent = `Reading ${file.name}...`; const buf = await decodeFile(file);
  if (kind === "vocal") { media.vocal = buf; media.x16 = mono16k(buf); media.onsets = null; P.vocalName = file.name } else { media.inst = buf; P.instName = file.name }
  setDirty(true); refreshAudio(); syncSource(); $("status").textContent = `${file.name} loaded`;
}
document.querySelectorAll("[data-audio]").forEach(b => b.onclick = async () => { const f = await pickFile("audio/*"); if (f) setAudio(b.dataset.audio, f) });
document.querySelectorAll("[data-clear]").forEach(b => b.onclick = () => { if (b.dataset.clear === "vocal") { media.vocal = media.x16 = media.onsets = null; P.vocalName = null } else { media.inst = null; P.instName = null } setDirty(true); refreshAudio(); syncSource() });
$("lyrText").oninput = () => { P.lyricsText = $("lyrText").value; setDirty(true) };
$("pronHints").oninput = () => { P.pronHints = $("pronHints").value; setDirty(true) };
$("lyrPick").onclick = async () => { const f = await pickFile(".txt,text/plain"); if (f) { $("lyrText").value = P.lyricsText = await f.text(); setDirty(true) } };
$("lyrFromLines").onclick = () => { $("lyrText").value = P.lyricsText = P.lines.map(l => l.text).join("\n"); setDirty(true) };
$("lyrClear").onclick = () => { $("lyrText").value = P.lyricsText = ""; setDirty(true) };
$("wModel").onchange = e => { P.asrModel = e.target.value; setDirty(true) }; $("wLang").onchange = e => { P.language = e.target.value.trim() || "en"; setDirty(true) };
$("snapWin").onchange = e => { P.snapWindow = Math.max(0.01, Math.min(0.5, +e.target.value || 0.08)); setDirty(true) };
const lyricLines = () => (P.lyricsText || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
function onsets() { return media.onsets ??= vocalOnsets(media.x16) }
function keepKeys(newLines) { const old = new Map(P.lines.map(l => [l.text, l.emph])); for (const l of newLines) if (old.has(l.text)) l.emph = old.get(l.text); return newLines }

let worker = null; const job = (msg, pct) => { $("jobLog").textContent = msg; if (pct !== undefined) $("jobBar").style.width = pct + "%" };
function runWorker(msg) {
  worker ??= new Worker(new URL("./models-worker.js", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    worker.onmessage = e => { const d = e.data;
      if (d.type === "progress") job(`Downloading ${d.file.split("/").pop()}... ${d.pct}%`, d.pct);
      else if (d.type === "status") job(d.msg);
      else if (d.type === "error") { job("Failed: " + d.msg, 0); reject(new Error(d.msg)) }
      else resolve(d) };
    worker.postMessage(msg);
  });
}
function needVocal() { if (!media.x16) { job("Choose the vocal track first (Source > Audio)."); return false } return true }
function busy(on) { for (const id of ["alignBtn", "transcribeBtn", "realignBtn", "snapBtn"]) $(id).disabled = on }
function finishLines(lines, note) {
  let moved = 0; if ($("snapOpt").checked && media.x16 && lines.length) moved = snapToOnsets(lines, onsets(), P.snapWindow);
  pushUndo(); P.lines = retime(keepKeys(lines)); sel = { line: -1, word: -1 }; cache.clear(); changed();
  job(`${note}${moved ? `, ${moved} word starts snapped to the vocal` : ""}. Nothing is saved until you save.`, 100);
}
$("alignBtn").onclick = async () => {
  if (!needVocal()) return; const lyr = lyricLines(); if (!lyr.length) { job("Type or import the lyrics text first."); return }
  busy(true); try {
    const hints = parsePronHints(P.pronHints), words = [];
    lyr.forEach((line, li) => line.split(/\s+/).filter(Boolean).forEach(w => {
      const spoken = hints[w.toLowerCase()] || hints[w.replace(/[,.;:!?]+$/, "").toLowerCase()] || w;
      words.push({ li, text: w, spoken: spoken.toUpperCase().replace(/[^A-Z' ]/g, "").replace(/ +/g, "|") || "|" });
    }));
    const r = await runWorker({ type: "align", audio: media.x16, words, model: $("faModel").value });
    let lastEnd = 0; const lines = lyr.map(text => ({ text, emph: null, words: [] }));
    words.forEach((w, i) => { const tm = r.times[i]; const s = tm.start ?? lastEnd, e = Math.max(tm.end ?? s + 0.1, s + 0.05); lines[w.li].words.push({ text: w.text, start: s, end: +e.toFixed(3) }); lastEnd = e });
    finishLines(lines.filter(l => l.words.length), `Aligned ${words.length} words`);
  } catch (e) { job("Alignment failed: " + e.message, 0) } finally { busy(false) }
};
$("transcribeBtn").onclick = async () => {
  if (!needVocal()) return; if (P.lines.length && !confirm("Transcribe again? This replaces all word timings (Ctrl+Z undoes it).")) return;
  busy(true); try {
    const r = await runWorker({ type: "transcribe", audio: media.x16, model: P.asrModel, language: P.language }); P.whisper = r.words;
    const lyr = lyricLines(); let lines, note;
    if (lyr.length) { const a = align(r.words, lyr); lines = a.lines; note = `Heard ${r.words.length} words, ${a.fixes.length} corrections from the lyrics` }
    else { lines = whisperToLines(r.words); note = `Heard ${r.words.length} words (no lyrics text: using Whisper's words)` }
    finishLines(lines, note);
  } catch (e) { job("Transcription failed: " + e.message, 0) } finally { busy(false) }
};
$("realignBtn").onclick = () => { if (!P.whisper?.length) { job("Transcribe first."); return } const lyr = lyricLines(); const a = lyr.length ? align(P.whisper, lyr) : { lines: whisperToLines(P.whisper), fixes: [] }; finishLines(a.lines, `Lined up again (${a.fixes.length} corrections)`) };
$("snapBtn").onclick = () => { if (!needVocal()) return; pushUndo(); const n = snapToOnsets(P.lines, onsets(), P.snapWindow); cache.clear(); changed(); job(`${n} word starts moved to where the voice comes in.`) };
$("auditBtn").onclick = () => {
  const f = auditProject(P.lines, media.x16, media.x16 ? onsets() : null), list = $("auditList"); list.innerHTML = "";
  $("auditStatus").textContent = f.length ? `${f.length} flag(s): ${f.filter(x => x.severity === "high").length} high` : "No issues found." + (media.x16 ? "" : " (Add the vocal to also check silence and onsets.)");
  for (const x of f) { const d = document.createElement("div"); d.className = "af " + x.severity; d.textContent = `${x.time.toFixed(2)}  ${x.msg}`; d.onclick = () => { sel = { line: x.line, word: x.word }; seek(Math.max(0, x.time - 0.1)); $("tabLyrics").click(); renderLines(); inspector() }; list.appendChild(d) }
};
$("auditClear").onclick = () => { $("auditList").innerHTML = ""; $("auditStatus").textContent = "" };

// ---------- export
$("exportBtn").onclick = () => $("exportMenu").classList.toggle("open");
document.querySelectorAll("[data-export]").forEach(b => b.onclick = async () => {
  $("exportMenu").classList.remove("open"); if (!D || !P.lines.length) { $("status").textContent = "Nothing to export yet"; return }
  if (playing) pause(); const dur = Math.max(...D.lines.map(l => l.end)) + 0.5, base = fileName.replace(/\.json$/i, "") + `_${P.format}_${P.mode}`;
  try {
    $("exportBtn").disabled = true;
    if (b.dataset.export === "png") { const blob = await pngZip(D, P.mode, dur, { onProgress: p => $("status").textContent = `Exporting frames ${Math.round(p * 100)}%` }); download(blob, base + "_frames.zip") }
    else { const green = b.dataset.export === "green"; const blob = await recordWebM(D, P.mode, dur, { green, onProgress: p => $("status").textContent = `Recording ${Math.min(100, Math.round(p * 100))}% (real time)` }); download(blob, base + (green ? "_greenscreen" : "") + ".webm") }
    $("status").textContent = "Export finished";
  } catch (e) { $("status").textContent = "Export failed: " + e.message } finally { $("exportBtn").disabled = false }
});
document.addEventListener("click", e => { if (!e.target.closest(".menu")) $("exportMenu").classList.remove("open") });

// ---------- drag and drop anything onto the page
window.addEventListener("dragover", e => { e.preventDefault(); $("drop").classList.remove("hidden") });
window.addEventListener("dragleave", e => { if (!e.relatedTarget) $("drop").classList.add("hidden") });
window.addEventListener("drop", async e => {
  e.preventDefault(); $("drop").classList.add("hidden");
  for (const f of e.dataTransfer.files) {
    if (f.type.startsWith("audio/") || /\.(wav|mp3|flac|ogg|m4a)$/i.test(f.name)) await setAudio(media.vocal && !media.inst ? "inst" : "vocal", f);
    else if (f.type.startsWith("image/")) await setBackground(f);
    else if (/\.json$/i.test(f.name)) { if (!dirty || confirm("Open this project and lose unsaved changes?")) await loadProject(await f.text(), f.name) }
    else if (/\.txt$/i.test(f.name)) { $("lyrText").value = P.lyricsText = await f.text(); setDirty(true); $("tabSource").click() }
  }
});

// ---------- keys
window.addEventListener("keydown", e => {
  if (["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName) && e.target.type !== "range") return;
  if (e.key === " ") { e.preventDefault(); togglePlay() }
  else if (e.ctrlKey && e.key.toLowerCase() === "z") { e.preventDefault(); doUndo() }
  else if (e.ctrlKey && e.key.toLowerCase() === "s") { e.preventDefault(); save(false) }
  else if (e.key === "t" || e.key === "T") { if (W()) setNow() }
  else if (e.key === "k" || e.key === "K") { if (W()) toggleKey() }
  else if (e.key === "Delete") { e.preventDefault(); deleteWord() }
  else if (e.key === "Insert") { e.preventDefault(); insertWord() }
  else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    if (sel.line < 0) return; e.preventDefault(); let { line, word } = sel; word += e.key === "ArrowRight" ? 1 : -1;
    if (word < 0) { line = Math.max(0, line - 1); word = P.lines[line].words.length - 1 } else if (word >= P.lines[line].words.length) { if (line < P.lines.length - 1) { line++; word = 0 } else word-- }
    sel = { line, word }; if (!playing) seek(Math.max(0, P.lines[line].words[word].start - 0.1)); renderLines(); inspector();
  }
});

// ---------- start
(async () => { await document.fonts.ready; await fontsReady(); fit(); rebuild(); syncTop(); tick() })();
window.__kt = { get P() { return P }, get D() { return D }, seek, draw, load: loadProject, setAudio };   // handy for debugging in the console
