#!/usr/bin/env node
/**
 * Zero-dependency Chrome Web Store API v2 uploader & publisher.
 * Uses a Google Cloud Service Account JSON key (RS256 JWT -> OAuth2 access token)
 * and Node's built-in crypto/fetch. Never logs private keys, JWTs, or tokens.
 *
 * Usage:
 *   CWS_SERVICE_ACCOUNT_KEY='<json>' node .github/scripts/publish-cws-v2.mjs \
 *     --zip dist-release/reader-timeline-for-gemini-cws-1.2.0.zip \
 *     --publisher-id <uuid> \
 *     --item-id <32-char-id> \
 *     [--publish-type DEFAULT_PUBLISH|STAGED_PUBLISH] \
 *     [--cancel-pending] [--upload-only] [--dry-run]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';

const CWS_SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const UPLOAD_BASE = 'https://chromewebstore.googleapis.com/upload/v2';
const API_BASE = 'https://chromewebstore.googleapis.com/v2';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ITEM_ID_RE = /^[a-p]{32}$/;
const PUBLISH_TYPES = new Set(['DEFAULT_PUBLISH', 'STAGED_PUBLISH']);
const POLL_INTERVAL_MS = 5000;
const MAX_POLL_ATTEMPTS = 12;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const key = token.slice(2);
    if (key === 'upload-only' || key === 'dry-run' || key === 'cancel-pending') {
      args[key] = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for --${key}`);
    }
    args[key] = value;
    i++;
  }
  return args;
}

function base64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadServiceAccount(args) {
  let raw = '';
  if (args['key-file']) {
    raw = fs.readFileSync(args['key-file'], 'utf8');
  } else if (process.env.CWS_SERVICE_ACCOUNT_KEY) {
    raw = process.env.CWS_SERVICE_ACCOUNT_KEY;
  } else {
    throw new Error('Missing service account credentials. Provide CWS_SERVICE_ACCOUNT_KEY env var or --key-file <path>.');
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('CWS service account credentials are not valid JSON.');
  }
  if (!parsed || typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string') {
    throw new Error('Service account JSON must contain string fields "client_email" and "private_key".');
  }
  const tokenUri = typeof parsed.token_uri === 'string' && parsed.token_uri.startsWith('https://')
    ? parsed.token_uri
    : DEFAULT_TOKEN_URI;
  return {
    clientEmail: parsed.client_email,
    privateKey: parsed.private_key,
    tokenUri,
  };
}

async function fetchAccessToken(sa) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: CWS_SCOPE,
      aud: sa.tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = base64Url(signer.sign(sa.privateKey));
  const assertion = `${unsigned}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const res = await fetch(sa.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`OAuth token exchange failed (HTTP ${res.status}): ${text.slice(0, 400)}`);
  }
  const json = JSON.parse(text);
  if (!json.access_token) {
    throw new Error('OAuth token response did not include access_token.');
  }
  return json.access_token;
}

async function readJsonResponse(res, label) {
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new Error(`${label} failed (HTTP ${res.status}): ${text.slice(0, 600)}`);
  }
  if (json === null) {
    throw new Error(`${label} returned non-JSON response: ${text.slice(0, 300)}`);
  }
  return json;
}

function isInProgressState(state) {
  return state === 'IN_PROGRESS' || state === 'UPLOAD_IN_PROGRESS';
}

function appendSummary(lines) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  fs.appendFileSync(summaryPath, lines.join('\n') + '\n', 'utf8');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const zipPath = args.zip;
  const publisherId = args['publisher-id'] || process.env.CWS_PUBLISHER_ID || '';
  const itemId = args['item-id'] || process.env.CWS_ITEM_ID || '';
  const publishType = args['publish-type'] || process.env.CWS_PUBLISH_TYPE || 'DEFAULT_PUBLISH';
  const cancelPending = Boolean(args['cancel-pending']);
  const uploadOnly = Boolean(args['upload-only']);
  const dryRun = Boolean(args['dry-run']);

  if (!zipPath || !fs.existsSync(zipPath)) {
    throw new Error(`Missing or unreadable --zip file: ${zipPath}`);
  }
  if (!UUID_RE.test(publisherId)) {
    throw new Error(`Invalid Chrome Web Store publisher ID (expected UUID): ${publisherId}`);
  }
  if (!ITEM_ID_RE.test(itemId)) {
    throw new Error(`Invalid Chrome Web Store item ID (expected 32 chars [a-p]): ${itemId}`);
  }
  if (!PUBLISH_TYPES.has(publishType)) {
    throw new Error(`Invalid --publish-type: ${publishType} (expected DEFAULT_PUBLISH or STAGED_PUBLISH)`);
  }

  const zipBuf = fs.readFileSync(zipPath);
  const resource = `publishers/${publisherId}/items/${itemId}`;
  const uploadUrl = `${UPLOAD_BASE}/${resource}:upload`;
  const statusUrl = `${API_BASE}/${resource}:fetchStatus`;
  const cancelUrl = `${API_BASE}/${resource}:cancelSubmission`;
  const publishUrl = `${API_BASE}/${resource}:publish`;

  if (dryRun) {
    console.log(JSON.stringify({ dryRun: true, zipBytes: zipBuf.length, uploadUrl, statusUrl, cancelUrl, publishUrl, publishType, cancelPending, uploadOnly }, null, 2));
    return;
  }

  const sa = loadServiceAccount(args);
  const accessToken = await fetchAccessToken(sa);
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  const attemptUpload = async () => {
    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/zip',
      },
      body: zipBuf,
    });
    const text = await res.text();
    return { res, text };
  };

  console.log(`Uploading ${zipPath} (${zipBuf.length} bytes) to Chrome Web Store API v2...`);
  let { res: uploadRes, text: uploadText } = await attemptUpload();

  if (!uploadRes.ok && cancelPending && uploadRes.status === 400 && uploadText.includes('NOT_UPDATEABLE')) {
    console.log('Active review blocks upload (NOT_UPDATEABLE); cancelling pending submission...');
    const cancelRes = await fetch(cancelUrl, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    const cancelText = await cancelRes.text();
    if (!cancelRes.ok) {
      throw new Error(`CWS cancelSubmission failed (HTTP ${cancelRes.status}): ${cancelText.slice(0, 600)}`);
    }
    console.log('Pending submission cancelled. Waiting 3s before retrying upload...');
    await sleep(3000);
    ({ res: uploadRes, text: uploadText } = await attemptUpload());
  }

  let uploadJson = null;
  try {
    uploadJson = uploadText ? JSON.parse(uploadText) : {};
  } catch {
    uploadJson = null;
  }
  if (!uploadRes.ok) {
    throw new Error(`CWS upload failed (HTTP ${uploadRes.status}): ${uploadText.slice(0, 600)}`);
  }
  if (uploadJson === null) {
    throw new Error(`CWS upload returned non-JSON response: ${uploadText.slice(0, 300)}`);
  }
  console.log('Upload response:', JSON.stringify(uploadJson));

  let uploadState = uploadJson.uploadState;
  if (uploadState === 'FAILED') {
    throw new Error(`CWS upload returned FAILED: ${JSON.stringify(uploadJson)}`);
  }

  if (isInProgressState(uploadState)) {
    for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt++) {
      console.log(`Upload processing (${uploadState}); polling fetchStatus (${attempt}/${MAX_POLL_ATTEMPTS})...`);
      await sleep(POLL_INTERVAL_MS);
      const statusRes = await fetch(statusUrl, { method: 'GET', headers: authHeaders });
      const statusJson = await readJsonResponse(statusRes, 'CWS fetchStatus');
      uploadState = statusJson.lastAsyncUploadState;
      console.log('fetchStatus lastAsyncUploadState:', uploadState);
      if (uploadState === 'SUCCEEDED') break;
      if (uploadState === 'FAILED') {
        throw new Error(`CWS async upload FAILED: ${JSON.stringify(statusJson)}`);
      }
    }
    if (uploadState !== 'SUCCEEDED') {
      throw new Error(`Timed out waiting for CWS upload to complete (last state: ${uploadState}).`);
    }
  }

  let publishJson = null;
  if (!uploadOnly) {
    console.log(`Submitting item for review (${publishType})...`);
    const pubRes = await fetch(publishUrl, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ publishType }),
    });
    publishJson = await readJsonResponse(pubRes, 'CWS publish');
    console.log('Publish response:', JSON.stringify(publishJson));
  }

  appendSummary([
    '',
    '### Chrome Web Store API v2',
    '',
    '| Field | Value |',
    '| --- | --- |',
    `| \`item_id\` | \`${itemId}\` |`,
    `| \`upload_state\` | \`${uploadState || 'SUCCEEDED'}\` |`,
    `| \`crx_version\` | \`${uploadJson.crxVersion || 'pending'}\` |`,
    `| \`publish_type\` | \`${uploadOnly ? 'UPLOAD_ONLY' : publishType}\` |`,
    `| \`publish_state\` | \`${publishJson?.state || (uploadOnly ? 'skipped' : 'submitted')}\` |`,
  ]);
}

main().catch((err) => {
  console.error(`::error::${err && err.message ? err.message : String(err)}`);
  process.exit(1);
});
