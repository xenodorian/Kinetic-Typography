# Kinetic Typography

Kinetic-typography lyric subtitles that run entirely in your browser: transcribe or align the lyrics to a vocal track,
fine-tune every word, style the text, and export a transparent overlay video.

**Live app:** https://xenodorian.github.io/Kinetic-Typography/

## What it does

- **Timing from the audio**
  - *Align lyrics* (most precise): places every word of your lyrics text on the vocal with a wav2vec2 letter model and
    CTC forced alignment. Pronunciation hints (`-$1,111 = negative four ones`) handle numbers and symbols.
  - *Transcribe*: Whisper (tiny / base / small, English or any language) with word timestamps; your lyrics text then
    corrects the words while Whisper's timing is kept.
  - *Snap to the vocal*: moves each word start to the nearest point where the voice comes in (within a window you set).
  - *Check timings*: flags overlaps, words out of order, very short or long words, and starts in silence.
- **Editing**: click a word to put the playhead there, nudge it 0.05 s, set it while listening (`T`), type exact
  times. Pushing a word into its neighbours pushes them along. Insert or delete words, undo with `Ctrl+Z`.
- **Look**: key words (double-click a word) are big and bold, the rest are small and staggered around them. Choose
  fonts (built-in web fonts, fonts on your computer, or a font file), colours, sizes and ALL CAPS.
- **Animation**: word by word, chunk pop (runs of plain words and each key word pop together), slide in, or static.
- **Framing**: vertical (YouTube Shorts safe area, with an optional Shorts UI overlay) or landscape; draw no-text boxes
  over a face or logo; preview over your own background picture.
- **Export**: transparent WebM (Chrome / Edge, recorded in real time), green-screen WebM for chroma key, or an exact
  transparent PNG frame sequence (.zip).
- **Projects** save to a `.json` file only when you click Save.

## Privacy

Audio, pictures and lyrics stay on your computer; nothing is uploaded. The speech models are downloaded once from the
Hugging Face Hub and cached by your browser (Whisper base ≈ 110 MB, wav2vec2 ≈ 95 MB). Projects store file names, not
the audio, so choose the audio again after opening a project.

## Running it locally

It is a static site with no build step. Serve the folder with any web server, for example:

```
python -m http.server 8000
```

then open http://localhost:8000. (Opening `index.html` straight from disk does not work, because browsers block
module scripts and workers on `file://` pages.)

## Notes

- Best in Chrome or Edge (file save dialogs, local fonts, WebM transparency).
- Use an isolated vocal stem for the best timing.
- Third-party code loaded at runtime: [Transformers.js](https://github.com/huggingface/transformers.js),
  [fflate](https://github.com/101arrowz/fflate), Google Fonts.
