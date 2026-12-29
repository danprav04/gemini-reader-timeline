# Privacy Policy — Reader Timeline for Gemini

**Last updated:** December 26, 2026

Reader Timeline for Gemini ("the Extension") is an independent, open-source Chrome extension that adds a floating audio controller and scrubbable timeline to Gemini's built-in **Listen** (Read Aloud) playback on `https://gemini.google.com/*`.

The Extension is **not affiliated with, endorsed by, or sponsored by Google LLC**. Gemini is a trademark of Google LLC.

## Summary

- **No external servers.** The Extension does not send, upload, or transmit any user data, audio, prompts, or browsing activity off your device.
- **No analytics, ads, or tracking.** There is zero telemetry, zero third-party SDKs, and zero remotely hosted code.
- **Local storage only.** Only five small UI preferences are persisted inside your browser.

## Data Handled Strictly Locally

To provide its single purpose (controlling Gemini's Listen audio playback), the Extension processes the following data strictly in memory inside your own browser tab on `https://gemini.google.com/*`:

1. **Active Listen audio stream / blob**
   - Captured temporarily in tab memory so you can pause, resume, scrub, skip, change playback speed, snap `Alt+Click` jumps to silence pauses, and download the clip locally on click.
   - When you click **Download**, the browser saves the audio file directly to your device's Downloads folder. If an in-memory Blob is unavailable, the Extension fetches only the active audio URL played in that tab to save it locally.
   - Audio data is kept in tab-scoped memory so returning to an already-generated response works immediately without regenerating, is discarded when you close the tab (or reload it), and is never written to persistent storage or transmitted to any third party.
2. **Visible response text (transient)**
   - Read strictly on demand inside the active tab when you hold `Alt` and hover/click a Gemini response to estimate the matching timestamp in the audio clip.
   - Response text is never persisted, logged, or transmitted off your device.
3. **UI preferences (`chrome.storage.local`)**
   - `grt_playback_rate` — your selected playback speed (e.g., `1`, `1.25`, `1.5`).
   - `grt_card_position` — the floating controller's dragged screen position.
   - `grt_card_minimized` — whether the controller is collapsed to a pill.
   - `grt_start_paused` — whether clicking Listen starts paused while generating audio silently in the background (default: `true`).
   - `grt_auto_generate` — whether newly completed replies trigger background audio generation automatically without opening the controller pop-up until you click the Listen pill (default: `false`).
   - If `chrome.storage.local` is unexpectedly unavailable, the Extension falls back to the page's local `localStorage` for those same preference keys.

## Permissions Used

- **`storage`**: Used solely to save the five local UI preferences listed above.
- **Host access (`https://gemini.google.com/*` content scripts only)**: Scoped strictly to the top frame (`all_frames: false`) of `gemini.google.com` so the Extension can attach to Gemini's native `<audio>` element and render the floating controller. The Extension requests no `host_permissions`, no `tabs` permission, and no broad `<all_urls>` access.

## Data Sharing, Sale & Limited Use Compliance

The Extension complies with the **Chrome Web Store User Data Policy**, including the **Limited Use** requirements:

- User data is processed strictly as necessary to provide the Extension's single, disclosed purpose of controlling Gemini Listen audio playback.
- The Extension never sells user data, never transfers data to third parties, data brokers, or advertising platforms, never uses data for personalized advertising or creditworthiness/lending, and never transmits data for human review.
- The Extension does not circumvent AI safety guardrails, usage limits, or authentication mechanisms.

## Data Deletion

You can delete all stored preferences at any time by:
- Uninstalling the Extension from `chrome://extensions`, or
- Clearing the Extension's storage in Chrome DevTools / Settings.

## Changes to This Policy

If the Extension's data-handling practices ever change in a future update, this Privacy Policy will be updated and users will be proactively notified before any new data handling takes effect.

## Contact

Questions or issues may be reported via the project repository:
https://github.com/danprav04/gemini-reader-timeline/issues
