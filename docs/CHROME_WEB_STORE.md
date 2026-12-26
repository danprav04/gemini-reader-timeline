# Chrome Web Store Submission Kit

Everything you need to upload and publish **Reader Timeline for Gemini** to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).

> **Important:** Upload the package produced by `node scripts/pack-cws.mjs` (`dist-release/reader-timeline-for-gemini-cws-<version>.zip`). **Do NOT** upload the self-hosted GitHub Release ZIP — that CI artifact injects `update_url` for self-hosted CRX3 updates, which Chrome Web Store rejects.

---

## 1. Account & Pre-Upload Requirements

- One-time **$5 USD** Chrome Web Store developer registration fee.
- **2-Step Verification (2SV)** enabled on the publishing Google account (mandatory).
- **EU Digital Services Act (DSA) trader declaration** completed in Account settings:
  - Choose **Non-trader** if publishing as an individual hobbyist/open-source author (no public physical address/phone shown; EU notice states consumer rights do not apply).
  - Choose **Trader** only if acting for a business/trade (verified name, address, phone, and email will be shown publicly).
- **First upload must be manual** via the Developer Dashboard. Subsequent automated updates from a new publisher account **must use Chrome Web Store API v2** (`chromewebstore.googleapis.com`; legacy v1 closed to new publishers on December 10, 2026).

---

## 2. Store Listing Copy (Copy-Paste Ready)

| Field | Value |
| --- | --- |
| **Title** (synced from `manifest.json`, 26/75 chars) | `Reader Timeline for Gemini` |
| **Summary** (synced from `manifest.json`, 129/132 chars) | `Floating audio controller for Gemini Listen: scrubbable timeline, Alt+Click text seek, speed pills, shortcuts, and clip download.` |
| **Category** | `Productivity` (or `Tools`) |
| **Language** | `English` |
| **Homepage URL** | `https://github.com/danprav04/gemini-reader-timeline` |
| **Support URL** | `https://github.com/danprav04/gemini-reader-timeline/issues` |
| **Privacy Policy URL** | Host `PRIVACY.md` at a live HTTPS URL (e.g., enable GitHub Pages and use `https://danprav04.github.io/gemini-reader-timeline/PRIVACY` or `https://raw.githubusercontent.com/danprav04/gemini-reader-timeline/main/PRIVACY.md` — a clean HTML page such as GitHub Pages is preferred) |

### Detailed Description (copy-paste, plain text, ≤16,000 chars)

```text
Reader Timeline for Gemini adds a sleek, dark-mode floating audio controller directly onto Gemini's built-in Listen (Read Aloud) playback.

Because it attaches to Gemini's native audio stream instead of replacing it with third-party text-to-speech, English, Hebrew (RTL), and mixed math responses keep their exact native voice.

FEATURES
- Scrubbable timeline: Smooth progress bar with buffered range indicator, hover timestamp preview, and click-or-drag seeking without restarting from 0:00.
- Alt + Click text seeking: Hold Alt and hover over response text to preview the estimated timestamp, then click to jump there. Uses Hebrew/English/math/punctuation weighting plus local silence-gap alignment so jumps snap cleanly to sentence starts and speech pauses.
- Resilient playback: Keeps an in-tab memory copy of the active Listen clip so pause, resume, scrub, replay, and download keep working even if the page resets its audio element or revokes its blob URL.
- Streaming-safe timeline: Displays elapsed time and live range when duration is unknown, constraining seeking safely to the seekable window.
- Transport controls: Play / Pause, -5s, +5s, and Replay from start.
- Speed pills: Quick toggles from 0.75x to 2x with pitch preservation, synced across tabs and saved locally.
- Clip download: One-click download of the active Listen clip to your computer in its original format.
- Unobtrusive floating UI: Rendered inside a closed Shadow DOM card in the bottom-right corner. Draggable (double-click header to reset), collapsible to a compact pill, and dismissible.

KEYBOARD SHORTCUTS
Active only when a Listen clip is loaded and focus is outside text inputs (physical key codes work on English and Hebrew layouts):
- Alt + Click (on response text): Jump audio to that point
- Alt + Space: Play / Pause
- Alt + Left / Right: Skip -5s / +5s
- Alt + [ / ]: Decrease / Increase speed

Note: While an audio clip is open and not dismissed, Alt+Left and Alt+Right control audio skipping rather than browser Back/Forward navigation.

PRIVACY & LOCAL-ONLY DESIGN
- Scoped strictly to https://gemini.google.com/* (top frame only).
- Requests only the "storage" permission to save your playback speed, card position, and collapsed state locally.
- Audio and visible response text are processed strictly in memory inside your browser and never leave your device. Zero external servers, zero telemetry, zero ads, and zero third-party code.

DISCLAIMER
Independent open-source extension. Not affiliated with, endorsed by, or sponsored by Google LLC. Gemini is a trademark of Google LLC.
```

---

## 3. Privacy Practices Tab (Copy-Paste Ready)

- **Single purpose description:**
  > Adds a floating audio controller with a scrubbable timeline, playback speed controls, keyboard shortcuts, Alt+Click text seeking, and local clip download for Gemini's built-in Listen (Read Aloud) playback on gemini.google.com.

- **`storage` permission justification:**
  > Used strictly to persist three local UI preferences via `chrome.storage.local`: selected playback speed (`grt_playback_rate`), dragged floating player position (`grt_card_position`), and collapsed/expanded state (`grt_card_minimized`). No personal or browsing data is stored or synced externally.

- **Content script host access (`https://gemini.google.com/*`) justification:**
  > Injects the floating audio controller (ISOLATED world) and media-element playback hook (MAIN world) strictly in the top frame of `https://gemini.google.com/*` so the user can pause, resume, scrub, change speed, seek from response text, and download Gemini's built-in Listen audio. No other sites are accessed.

- **Are you using remote code?**
  > **No, I am not using remotely hosted code.** (All JavaScript, CSS, HTML, and SVG icons are bundled directly inside the ZIP.)

- **Data usage disclosures:**
  - Leave all off-device collection checkboxes **unchecked** (no data is transmitted off the user's device or collected by the developer).
  - Double-check all three **Limited Use** certification checkboxes (compliant: zero data sales, zero ads, zero creditworthiness/lending, zero unrelated purposes, zero off-device transmission).

---

## 4. Test Instructions (Dashboard → Privacy / Test Instructions Tab)

Additional instructions (≤500 chars — copy-paste verbatim, 463 chars):

```text
1. Click the toolbar icon to verify the popup (default speed selector persists locally via chrome.storage.local).
2. Open https://gemini.google.com/ while signed into any Google account (Gemini requires login for responses).
3. Submit any prompt, then click "Listen" on the response. The floating dark-mode audio controller appears in the bottom-right corner.
4. Test Play/Pause, scrubbing, speed pills, Alt+Click on response text, collapse pill, and Download.
```

---

## 5. Visual Store Assets Checklist

| Asset | Required Size | Format | Status in Repo |
| --- | --- | --- | --- |
| **Store Icon** | `128 × 128 px` (96×96 art + 16px transparent margin) | 32-bit PNG (with alpha) | Ready: `icons/icon-128.png` |
| **Small Promo Tile** | `440 × 280 px` | 24-bit PNG (**no alpha**) | Ready: `store-assets/small-promo-440x280.png` |
| **Screenshots (1–5)** | `1280 × 800 px` (or `640 × 400 px`) | 24-bit PNG (**no alpha**) | Ready: `store-assets/screenshot-1280x800.png` (recommended: also add 1 live screenshot of the player on `gemini.google.com`) |
| **Marquee Promo Tile** *(optional)* | `1400 × 560 px` | 24-bit PNG (**no alpha**) | Optional |

> **Tip for screenshots:** Open a real Gemini response, click **Listen**, and capture a clean `1280 × 800` screenshot showing the floating player card (and optionally a second showing the `Alt+Click` hover highlight and a third showing the collapsed pill + toolbar popup). Convert to 24-bit RGB PNG (no alpha channel) or JPEG with square corners and no baked-in drop shadows/frames.

---

## 6. Build & Pre-Submission Verification

```bash
node tests/verify.mjs
node scripts/pack-cws.mjs
```

1. Confirm `node tests/verify.mjs` passes with zero errors and exits immediately.
2. Unzip `dist-release/reader-timeline-for-gemini-cws-<version>.zip` to a temp folder, load it unpacked in `chrome://extensions`, and verify zero warnings/errors in the Extensions console.
3. Click the toolbar icon on both a non-Gemini tab and `gemini.google.com` (logged out and logged in) to confirm zero broken states.

---

## 7. Automated Releases via GitHub Actions (CWS API v2)

[`.github/workflows/release.yml`](../.github/workflows/release.yml) automatically uploads the CWS ZIP (no `update_url`) and submits it for review via [`.github/scripts/publish-cws-v2.mjs`](../.github/scripts/publish-cws-v2.mjs) on every `v*` tag push (or manual `workflow_dispatch`) once configured.

> Until the `CWS_SERVICE_ACCOUNT_KEY` secret is added, the workflow safely skips the CWS upload step with a notice and still publishes the GitHub Release assets normally.

### One-Time Setup (~2 minutes)

1. **Google Cloud Console:**
   - Open/create a Google Cloud project and enable the **Chrome Web Store API**.
   - Go to **IAM & Admin → Service Accounts** → create a service account.
   - Open the service account → **Keys → Add Key → Create new key → JSON** and download the `.json` file.
2. **Chrome Web Store Developer Dashboard:**
   - Open **Account** settings and add the service account's `client_email` to grant it publishing access to your publisher profile (`4982ddc0-0120-4785-8f89-b3f00ec875e8`).
3. **GitHub Repository Secrets:**
   - Go to **Settings → Secrets and variables → Actions → New repository secret**.
   - Name: `CWS_SERVICE_ACCOUNT_KEY`
   - Value: paste the entire contents of the downloaded `.json` key file.
   - *(Optional repository variables `CWS_PUBLISHER_ID` and `CWS_ITEM_ID` override the defaults baked into `release.yml`.)*

### Releasing a New Version

1. Bump `"version"` in `manifest.json` (and run `node tests/verify.mjs`).
2. Commit, tag `v<version>`, and push the tag — GitHub Actions tests, builds the signed CRX3 + self-hosted ZIP + CWS ZIP, creates the GitHub Release, uploads the CWS ZIP via API v2, polls until processing finishes, and submits it for review (`DEFAULT_PUBLISH` by default, or choose `STAGED_PUBLISH` via manual `workflow_dispatch`).
