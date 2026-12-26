# Gemini Reader Timeline

A lightweight, zero-dependency Chrome Extension (Manifest V3) scoped strictly to `https://gemini.google.com/*` that adds a floating dark-mode audio controller with a scrubbable timeline directly onto Gemini's built-in **Listen** (Read Aloud) voice.

Because it attaches to Gemini's native `<audio>` playback instead of using third-party TTS, **Hebrew, English, and mixed math responses keep Gemini's exact native voice**.

## Features

- **Detached & dynamic audio capture:** Intercepts `HTMLMediaElement.prototype.play`, `URL.createObjectURL`, `URL.revokeObjectURL`, and `MediaSource` / `SourceBuffer.appendBuffer` at `document_start` in the `MAIN` world so even detached `new Audio()` elements and chunked streams are captured immediately.
- **Resilient playback fallback:** Keeps a cloned `Blob` (or assembled MSE audio stream) and private object URL for the last Listen clip. Even if Gemini pauses/clears the `<audio>` element or revokes its `blob:` URL, you can still pause, resume, scrub, skip, replay, and download from any timestamp without restarting from `0:00`.
- **Streaming-safe timeline:** When `audio.duration` is `Infinity` or `NaN`, displays elapsed time and a live range indicator while constraining seeking strictly to `audio.seekable`.
- **Isolated dark-mode UI:** Rendered inside a **closed Shadow DOM** card anchored to the bottom-right corner — draggable by its header (double-click to reset), collapsible to a compact pill, and dismissible (reappears automatically on the next Listen click).
- **Scrubbable seek bar:** Smooth progress bar with buffered range indicator, hover timestamp preview, and click-or-drag seeking without restarting playback.
- **`Alt + Click` jump on response text:** Hold `Alt` and hover over any English, Hebrew (RTL), or mixed math text in a Gemini response to preview the target timestamp (with a non-invasive Shadow DOM word highlight), then click to jump directly there. Combines Hebrew/English/math/punctuation duration weighting with local acoustic silence-gap alignment (`OfflineAudioContext.decodeAudioData`) so jumps snap cleanly to sentence starts and speech pauses.
- **Transport controls:** Play / Pause, `-5s`, `+5s`, and Replay from start.
- **Speed pills:** Quick toggles for `0.75×`, `1×`, `1.25×`, `1.5×`, `1.75×`, and `2×` with `preservesPitch = true`, persisted across sessions via `chrome.storage.local` (with `localStorage` fallback).
- **Audio download:** Header button downloads the captured Gemini Listen clip (sniffing MIME/magic bytes for `.mp3`, `.wav`, `.ogg`, `.webm`, `.m4a`, or `.flac`).

## Keyboard Shortcuts

Active **only** when a Listen clip is loaded (not dismissed) and focus is **not** inside an `<input>`, `<textarea>`, `<select>`, or `contenteditable` / `textbox` element. Uses physical key codes so shortcuts work identically on English and Hebrew keyboard layouts (and ignores `AltGr`).

| Shortcut | Action |
| --- | --- |
| `Alt + Click` (on response text) | Jump audio directly to that point in the text |
| `Alt + Space` | Play / Pause |
| `Alt + Left` | Seek `-5s` |
| `Alt + Right` | Seek `+5s` |
| `Alt + [` | Decrease playback speed |
| `Alt + ]` | Increase playback speed |

## Install Unpacked (`chrome://extensions`)

1. Download or clone this repository (no build step required).
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `gemini-reader-timeline` folder (containing `manifest.json`).
5. Open `https://gemini.google.com/` and click **Listen** on any response — the floating controller appears automatically in the bottom-right corner.

## Project Layout

```text
manifest.json                 MV3 config (storage permission only, gemini.google.com only)
src/
  hook.js                     MAIN-world capture hook, Blob/MSE fallback engine, downloader
  constants.js                Shared constants and time/speed formatters
  styles.js                   Scoped dark-mode CSS injected into the closed Shadow DOM
  player.js                   Floating card & minimized pill UI, scrubber, drag controller
  text-seek.js                Alt+Click text-to-audio seeking, RTL/math weighting, overlay
  content.js                  ISOLATED-world storage bridge, message bus, keyboard shortcuts
icons/                        16, 32, 48, 128 PNG icons
scripts/generate_icons.py     Reproducible Pillow icon generator
tests/verify.mjs              Zero-dependency unit & static checks
.github/
  scripts/pack-crx3.mjs       Zero-dependency CRX3 packer
  workflows/release.yml       Automated signed CRX3 + update.xml GitHub Release pipeline
```

## Permissions & Privacy

- **Permissions:** `storage` only (persists playback speed, card position, and collapsed state locally).
- **Scope:** Runs strictly on `https://gemini.google.com/*` top frame (`all_frames: false`).
- **No external requests:** Audio never leaves your browser. Zero telemetry, zero analytics, zero third-party dependencies.

## Verification

```bash
node tests/verify.mjs
```

## License

[MIT](LICENSE)
