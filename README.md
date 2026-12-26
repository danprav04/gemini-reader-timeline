# Reader Timeline for Gemini

A lightweight, zero-dependency Chrome Extension (Manifest V3) scoped strictly to `https://gemini.google.com/*` that adds a floating dark-mode audio controller with a scrubbable timeline directly onto Gemini's built-in **Listen** (Read Aloud) voice.

Because it attaches to Gemini's native `<audio>` playback instead of using third-party TTS, **Hebrew, English, and mixed math responses keep Gemini's exact native voice**.

> **Disclaimer:** Independent open-source extension — not affiliated with, endorsed by, or sponsored by Google LLC. Gemini is a trademark of Google LLC.

## Features

- **Detached & dynamic audio capture:** Intercepts `HTMLMediaElement.prototype.play`, `HTMLMediaElement.prototype.load`, `URL.createObjectURL`, and `MediaSource` / `SourceBuffer.appendBuffer` at `document_start` in the `MAIN` world so even detached `new Audio()` elements and chunked streams are captured immediately.
- **Resilient playback fallback:** Keeps a cloned `Blob` (or assembled MSE audio stream) and private object URL for the last Listen clip. Even if Gemini pauses/clears the `<audio>` element or revokes its `blob:` URL, you can still pause, resume, scrub, skip, replay, and download from any timestamp without restarting from `0:00`.
- **Streaming-safe timeline:** When `audio.duration` is `Infinity` or `NaN`, displays elapsed time and a live range indicator while constraining seeking strictly to `audio.seekable`.
- **Isolated dark-mode UI:** Rendered inside a **closed Shadow DOM** card anchored to the bottom-right corner — draggable by its header (double-click to reset), collapsible to a compact pill, and dismissible (reappears automatically on the next Listen click).
- **Scrubbable seek bar:** Smooth progress bar with buffered range indicator, hover timestamp preview, and click-or-drag seeking without restarting playback.
- **`Alt + Click` jump on response text:** Hold `Alt` and hover over any English, Hebrew (RTL), or mixed math text in a Gemini response to preview the target timestamp (with a non-invasive Shadow DOM word highlight), then click to jump directly there. Combines Hebrew/English/math/punctuation duration weighting with local acoustic silence-gap alignment (`OfflineAudioContext.decodeAudioData`) so jumps snap cleanly to sentence starts and speech pauses.
- **Transport controls:** Play / Pause, `-5s`, `+5s`, and Replay from start.
- **Start paused & visible Listen pill:** By default, pressing Listen starts paused and muted while audio generates cleanly in the background — click Play when you're ready. A sleek floating **Listen / Open player** pill sits at the top-right of each Gemini reply (inside a closed Shadow DOM) so you never have to hunt through menus.
- **Optional auto-generate on new replies:** Toggle **Auto-generate on new replies** in the toolbar popup to prepare audio silently in the background as soon as a new reply finishes streaming. The floating controller stays hidden until you click the floating **Open player** pill.
- **Speed pills & toolbar popup:** Quick toggles for `0.75×`, `1×`, `1.25×`, `1.5×`, `1.75×`, and `2×` with `preservesPitch = true`, persisted locally and synced across tabs via `chrome.storage.local` (alongside Start paused and Auto-generate toggles, shortcut reference, and local-only privacy disclosure).
- **Audio download:** Header button downloads the captured Gemini Listen clip (sniffing MIME/magic bytes for `.mp3`, `.wav`, `.ogg`, `.webm`, `.m4a`, or `.flac`).

## Keyboard Shortcuts

Active **only** when a Listen clip is loaded (not dismissed) and focus is **not** inside an `<input>`, `<textarea>`, `<select>`, or `contenteditable` / `textbox` element. Uses physical key codes so shortcuts work identically on English and Hebrew keyboard layouts (and ignores `AltGr`).

| Shortcut | Action |
| --- | --- |
| `Alt + Click` (on response text) | Jump audio directly to that point in the text |
| `Alt + Space` | Play / Pause |
| `Alt + Left` | Seek `-5s` *(overrides browser Back while a clip is active)* |
| `Alt + Right` | Seek `+5s` *(overrides browser Forward while a clip is active)* |
| `Alt + [` | Decrease playback speed |
| `Alt + ]` | Increase playback speed |

## Install

- **Chrome Web Store (recommended):** [Install Reader Timeline for Gemini](https://chromewebstore.google.com/detail/bacajkifbejndmihjbnjbfdeocapkoed)
- **Self-hosted / GitHub Releases:** Download the latest release from [GitHub Releases](https://github.com/danprav04/gemini-reader-timeline/releases).

### Install Unpacked (`chrome://extensions`)

1. Download or clone this repository (no build step required).
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `gemini-reader-timeline` folder (containing `manifest.json`).
5. Open `https://gemini.google.com/` and click **Listen** on any response — the floating controller appears automatically in the bottom-right corner.

## Chrome Web Store Packaging

Build a clean, deterministic, Chrome Web Store–ready ZIP (no `update_url`, `key`, dev files, or secrets) and run preflight policy checks:

```bash
node scripts/pack-cws.mjs
```

See [docs/CHROME_WEB_STORE.md](docs/CHROME_WEB_STORE.md) for the complete submission checklist, store listing copy, privacy disclosures, and reviewer instructions.

## Project Layout

```text
manifest.json                 MV3 config (storage permission only, gemini.google.com only)
PRIVACY.md                    Public privacy policy & Limited Use compliance statement
popup/                        Toolbar popup UI (default speed, shortcuts, local-only notice)
src/
  hook.js                     MAIN-world capture hook, Blob/MSE fallback engine, downloader
  constants.js                Shared constants and time/speed formatters
  styles.js                   Scoped dark-mode CSS injected into the closed Shadow DOM
  player.js                   Floating card & minimized pill UI, scrubber, drag controller
  text-seek.js                Alt+Click text-to-audio seeking, RTL/math weighting, overlay
  response-button.js          Visible top-right Listen/Open player pill & optional auto-generator
  content.js                  ISOLATED-world storage bridge, message bus, keyboard shortcuts
icons/                        16, 32, 48, 128 PNG icons (128x128 has 16px transparent margin)
scripts/
  generate_icons.py           Reproducible Pillow icon generator
  pack-cws.mjs                Zero-dependency CWS ZIP packager & static policy checker
docs/CHROME_WEB_STORE.md      Copy-paste submission kit for the Chrome Web Store
tests/verify.mjs              Zero-dependency unit & static checks
.github/
  scripts/pack-crx3.mjs       Zero-dependency CRX3 packer
  scripts/publish-cws-v2.mjs  Zero-dependency Chrome Web Store API v2 uploader & publisher
  workflows/release.yml       Automated signed CRX3 + update.xml + CWS API v2 release pipeline
```

## Permissions & Privacy

- **Permissions:** `storage` only (persists playback speed, start-paused/auto-generate toggles, card position, and collapsed state locally).
- **Scope:** Runs strictly on `https://gemini.google.com/*` top frame (`all_frames: false`).
- **No external requests:** Audio and response text never leave your browser. Zero telemetry, zero analytics, zero third-party dependencies. See [PRIVACY.md](PRIVACY.md).

## Verification

```bash
node tests/verify.mjs
```

## License

[MIT](LICENSE)
