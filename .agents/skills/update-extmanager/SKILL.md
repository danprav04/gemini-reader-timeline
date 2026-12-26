---
name: update-extmanager
description: >-
  Releases a new version of Gemini Reader Timeline to GitHub Releases (signed CRX3)
  and updates its catalog entry on ExtManager (tools.danprav.me) via global Wrangler D1
  or the Admin Web UI, then verifies live Omaha/CRX endpoints. Use this skill whenever
  the user asks to release, bump, publish, deploy, or update this extension on
  tools.danprav.me or ExtManager.
---

# Update Gemini Reader Timeline on `tools.danprav.me`

Follow this runbook to publish a new signed CRX3 release and update **Gemini Reader Timeline** in ExtManager (`https://tools.danprav.me`).

## Key Identifiers

| Field | Value |
| --- | --- |
| Extension ID | `pblldmajcgaplinmimdlemoeflmlfmoa` |
| GitHub Repo | `danprav04/gemini-reader-timeline` |
| ExtManager D1 Database | `ext-manager-db` (`fb209857-1d82-461d-9159-df9fac5078d3`) |
| ExtManager Backend Dir | `C:\Users\Daniel\Documents\GitHub\ext-manager\backend` |
| Update XML URL (GitHub) | `https://github.com/danprav04/gemini-reader-timeline/releases/latest/download/update.xml` |
| CRX URL Template | `https://github.com/danprav04/gemini-reader-timeline/releases/download/v<VERSION>/gemini-reader-timeline-<VERSION>.crx` |
| Icon URL | `https://raw.githubusercontent.com/danprav04/gemini-reader-timeline/main/icons/icon-128.png` |
| Live Omaha Feed | `https://tools.danprav.me/api/extensions/update.xml` |
| Live CRX Endpoint | `https://tools.danprav.me/api/extensions/crx/pblldmajcgaplinmimdlemoeflmlfmoa.crx` |
| Signing Key | GitHub Actions secret `CRX_PRIVATE_KEY` (local backup at gitignored `keys/crx-key.pem`) |

> **Security:** Never commit, print, or paste `keys/crx-key.pem` or any token/secret contents. The `.github/workflows/release.yml` pipeline only packages `manifest.json`, `icons`, and `src` (`.agents/`, `tests/`, `scripts/`, and `keys/` are excluded automatically).

---

## Step 1: Bump Version, Verify, and Publish GitHub Release

1. Update `"version"` in `manifest.json` using **3-part semver** (`X.Y.Z`, e.g. `1.1.0` → `1.2.0`). The release workflow rejects tags that do not exactly match `v<manifest.version>`.
2. Run the unit & static verification suite:
   ```powershell
   node tests/verify.mjs
   ```
3. Confirm no keys or build artifacts are staged (`git status --short`), then commit, push `main`, tag `v<VERSION>`, and push the tag:
   ```powershell
   git add -A
   git status --short
   git commit -m "chore: release v<VERSION>"
   git push origin main
   git tag v<VERSION>
   git push origin v<VERSION>
   ```
4. Watch the `.github/workflows/release.yml` run until it succeeds and inspect the published assets:
   ```powershell
   Start-Sleep -Seconds 5
   $runId = (gh run list --repo danprav04/gemini-reader-timeline --limit 1 --json databaseId --jq '.[0].databaseId')
   gh run watch $runId --repo danprav04/gemini-reader-timeline --exit-status
   gh release view "v<VERSION>" --repo danprav04/gemini-reader-timeline --json tagName,assets,url
   ```
5. Note the exact byte `size` of `gemini-reader-timeline-<VERSION>.crx` from the release output for Step 3 verification. Confirm all four assets exist:
   - `gemini-reader-timeline-<VERSION>.crx`
   - `gemini-reader-timeline-<VERSION>.zip`
   - `update.xml`
   - `SHA256SUMS.txt`

---

## Step 2: Update the Entry on `tools.danprav.me`

Use **Option A** (CLI/agent workflow) or **Option B** (Web UI).

### Option A: Global Wrangler D1 (Recommended for CLI/Agents)

> **Important gotchas:**
> - Use the **global** `wrangler` binary (`C:\Users\Daniel\AppData\Roaming\npm\wrangler.ps1`, e.g. `4.67.0`), which has `d1 (write)` access and works on Node `22.16.0`.
> - Do **not** use `.\node_modules\.bin\wrangler.cmd` inside `ext-manager/backend` unless Node is upgraded to `>= 22.19.0`.
> - Do **not** rely on the Cloudflare MCP `execute` tool for D1 writes (it currently only has read permissions and fails with code `7500`).
> - Note: Wrangler `4.67.0` prints a harmless warning about `redact_query_string` in `observability` — ignore it.

1. Check global `wrangler` auth (if unauthenticated, ask the user to run `wrangler login`):
   ```powershell
   wrangler whoami
   ```
2. Write a temporary SQL file (outside the repo, e.g. `$env:TEMP\update-grt-<VERSION>.sql`), replacing `<VERSION>` and `<DESCRIPTION>` (escape any single quotes in SQL as `''`). If `crx_url` is set explicitly, updating it immediately busts the 1-hour Worker CRX cache without waiting for the 5-minute `update.xml` resolution cache:
   ```sql
   UPDATE catalog_items
   SET version = '<VERSION>',
       updated_at = unixepoch()
   WHERE id = 'pblldmajcgaplinmimdlemoeflmlfmoa';

   UPDATE chrome_extension_meta
   SET update_xml_url = 'https://github.com/danprav04/gemini-reader-timeline/releases/latest/download/update.xml',
       crx_url = 'https://github.com/danprav04/gemini-reader-timeline/releases/download/v<VERSION>/gemini-reader-timeline-<VERSION>.crx'
   WHERE item_id = 'pblldmajcgaplinmimdlemoeflmlfmoa';

   INSERT INTO audit_logs (actor_email, action, target_type, target_id, metadata_json, ip, created_at)
   VALUES (
     'daniprav@gmail.com',
     'item.update',
     'item',
     'pblldmajcgaplinmimdlemoeflmlfmoa',
     '{"changed_fields":["version","crx_url"],"version":"<VERSION>","source":"wrangler-d1-execute"}',
     NULL,
     unixepoch()
   );
   ```
   *(If you also changed the extension name or description in `manifest.json`, update `name`/`description` in `catalog_items` and include them in `changed_fields`.)*
3. Execute against remote D1 from `C:\Users\Daniel\Documents\GitHub\ext-manager\backend`, then remove the temporary SQL file:
   ```powershell
   $sql = "$env:TEMP\update-grt-<VERSION>.sql"
   Push-Location "C:\Users\Daniel\Documents\GitHub\ext-manager\backend"
   try {
     wrangler d1 execute ext-manager-db --remote --file $sql --yes
   } finally {
     Pop-Location
     Remove-Item $sql -ErrorAction SilentlyContinue
   }
   ```
4. **Do I need to sync Chrome Policy?**
   - **Version-only / URL updates on an already-synced active extension:** **No.** Chrome automatically reads the updated version from `/api/extensions/update.xml` and downloads the new CRX3 from `/api/extensions/crx/pblldmajcgaplinmimdlemoeflmlfmoa.crx`.
   - **Initial registration, re-activation (`is_active: 0 -> 1`), or deletion:** **Yes** — direct D1 SQL bypasses the Worker's `tryAutoSyncChromePolicy()`, so click **Chrome Policy → Sync Allowlist Now** once at `https://tools.danprav.me`.

### Option B: ExtManager Admin Web UI

1. Sign in as admin at `https://tools.danprav.me`.
2. Open **Items** → click **Edit** on **Gemini Reader Timeline**.
3. Update:
   - **Version** → `<VERSION>`
   - **CRX URL** → `https://github.com/danprav04/gemini-reader-timeline/releases/download/v<VERSION>/gemini-reader-timeline-<VERSION>.crx` *(or clear it to resolve automatically from `update_xml_url`, with a 5-minute resolution cache)*
4. Click **Save** (complete step-up Google sign-in if prompted).

---

## Step 3: Verify Live Endpoints

Run both checks after Step 2 and confirm:
1. `update.xml` lists `pblldmajcgaplinmimdlemoeflmlfmoa` with `version="<VERSION>"`.
2. The `.crx` endpoint returns `HTTP/1.1 200 OK`, `Content-Type: application/x-chrome-extension`, and a `Content-Length` equal to the GitHub Release `.crx` asset size from Step 1.

```powershell
curl.exe -fsSL "https://tools.danprav.me/api/extensions/update.xml"
curl.exe -sI "https://tools.danprav.me/api/extensions/crx/pblldmajcgaplinmimdlemoeflmlfmoa.crx" | Select-Object -First 10
```

---

## How Users Receive the Update

- **Automatic:** Chrome polls `https://tools.danprav.me/api/extensions/update.xml` every few hours and updates in place (preserving `chrome.storage`).
- **Instant:** Users open the **ExtManager** popup and click **Update in Chrome**.

## Quick Troubleshooting

- **Release workflow fails on signing key:** Verify `CRX_PRIVATE_KEY` exists with `gh secret list --repo danprav04/gemini-reader-timeline`.
- **Tag mismatch error:** Tag must equal `v<manifest.version>` (e.g. `v1.2.0` for `"version": "1.2.0"`).
- **Stale `.crx` size after update:** Check that both `catalog_items.version` and `chrome_extension_meta.crx_url` were updated (the Worker's 1-hour CRX edge cache key is keyed by `version` and resolved `crx_url`). If `crx_url` is `NULL`, wait up to 5 minutes for the `update_xml_url` resolution cache to expire.
- **Extension disabled/greyed out on Windows after fresh install:** Run **Chrome Policy → Sync Allowlist Now** at `https://tools.danprav.me`, then reload `chrome://policy` or restart Chrome.
