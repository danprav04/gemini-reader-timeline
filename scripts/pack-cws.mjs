#!/usr/bin/env node
/**
 * Zero-dependency Chrome Web Store ZIP packager and policy preflight validator.
 * Produces dist-release/reader-timeline-for-gemini-cws-<version>.zip without
 * update_url, key, dev files, secrets, or symlinks.
 *
 * Run: node scripts/pack-cws.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT, 'dist-release');

const INCLUDE_ROOT_FILES = ['manifest.json'];
const INCLUDE_DIRS = ['icons', 'src', 'popup'];
const FORBIDDEN_EXTS = new Set(['.pem', '.key', '.map', '.zip', '.crx', '.log', '.tmp']);
const FORBIDDEN_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.env']);
const ASCII_PATH_RE = /^[A-Za-z0-9._\-/]+$/;

// CRC-32 table (IEEE 802.3)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readPngDimensions(buf, relPath) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(sig)) {
    throw new Error(`Invalid PNG signature: ${relPath}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    colorType: buf[25],
  };
}

function collectFiles() {
  const files = [];

  for (const rel of INCLUDE_ROOT_FILES) {
    const abs = path.join(ROOT, rel);
    const stat = fs.lstatSync(abs);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Expected regular file: ${rel}`);
    }
    files.push({ rel, abs });
  }

  for (const dir of INCLUDE_DIRS) {
    const dirAbs = path.join(ROOT, dir);
    const walk = (curAbs, curRel) => {
      const entries = fs.readdirSync(curAbs).sort();
      for (const name of entries) {
        const entryAbs = path.join(curAbs, name);
        const entryRel = `${curRel}/${name}`;
        const stat = fs.lstatSync(entryAbs);
        if (stat.isSymbolicLink()) {
          throw new Error(`Symlinks are not allowed in CWS package: ${entryRel}`);
        }
        if (FORBIDDEN_NAMES.has(name) || name.startsWith('.env.')) {
          throw new Error(`Forbidden file in CWS package: ${entryRel}`);
        }
        if (stat.isDirectory()) {
          walk(entryAbs, entryRel);
          continue;
        }
        const ext = path.extname(name).toLowerCase();
        if (FORBIDDEN_EXTS.has(ext)) {
          throw new Error(`Forbidden extension in CWS package: ${entryRel}`);
        }
        if (!ASCII_PATH_RE.test(entryRel)) {
          throw new Error(`Non-ASCII or unsafe filename in CWS package: ${entryRel}`);
        }
        files.push({ rel: entryRel, abs: entryAbs });
      }
    };
    walk(dirAbs, dir);
  }

  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return files;
}

function validateManifestAndSources(files) {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  if (manifest.manifest_version !== 3) {
    throw new Error('manifest_version must be 3');
  }
  if (manifest.update_url !== undefined) {
    throw new Error('manifest.json must NOT contain update_url for Chrome Web Store');
  }
  if (manifest.key !== undefined) {
    throw new Error('manifest.json must NOT contain key for Chrome Web Store');
  }
  if (!manifest.name || manifest.name.length > 75) {
    throw new Error(`manifest.name must be 1..75 chars (got ${manifest.name?.length ?? 0})`);
  }
  if (!manifest.description || manifest.description.length > 132) {
    throw new Error(`manifest.description must be 1..132 chars (got ${manifest.description?.length ?? 0})`);
  }
  if (!/^\d+(?:\.\d+){0,3}$/.test(String(manifest.version || ''))) {
    throw new Error(`Invalid manifest.version: ${manifest.version}`);
  }
  if (manifest.host_permissions !== undefined) {
    throw new Error('Unexpected host_permissions present in manifest.json');
  }
  if (JSON.stringify(manifest.permissions) !== JSON.stringify(['storage'])) {
    throw new Error(`Unexpected permissions in manifest.json: ${JSON.stringify(manifest.permissions)}`);
  }

  const fileSet = new Set(files.map((f) => f.rel));
  for (const [sizeStr, iconRel] of Object.entries(manifest.icons || {})) {
    const size = Number(sizeStr);
    if (!fileSet.has(iconRel)) {
      throw new Error(`Missing manifest icon: ${iconRel}`);
    }
    const dim = readPngDimensions(fs.readFileSync(path.join(ROOT, iconRel)), iconRel);
    if (dim.width !== size || dim.height !== size) {
      throw new Error(`Icon ${iconRel} is ${dim.width}x${dim.height}, expected ${size}x${size}`);
    }
  }

  if (manifest.action?.default_popup && !fileSet.has(manifest.action.default_popup)) {
    throw new Error(`Missing action.default_popup: ${manifest.action.default_popup}`);
  }

  for (const cs of manifest.content_scripts || []) {
    for (const jsRel of cs.js || []) {
      if (!fileSet.has(jsRel)) {
        throw new Error(`Missing content_script file: ${jsRel}`);
      }
    }
  }

  // Static safety check on shipped JS/HTML.
  const bannedPatterns = [
    { re: /\beval\s*\(/, label: 'eval(' },
    { re: /\bnew\s+Function\b/, label: 'new Function' },
    { re: /\bdocument\.write\s*\(/, label: 'document.write(' },
    { re: /\.innerHTML\s*=/, label: '.innerHTML =' },
    { re: /\.outerHTML\s*=/, label: '.outerHTML =' },
    { re: /\.insertAdjacentHTML\s*\(/, label: '.insertAdjacentHTML(' },
    { re: /<script[^>]+src\s*=\s*["']https?:/i, label: 'remote <script src>' },
    { re: /<link[^>]+href\s*=\s*["']https?:/i, label: 'remote <link href>' },
  ];

  for (const f of files) {
    if (!f.rel.endsWith('.js') && !f.rel.endsWith('.html')) continue;
    const content = fs.readFileSync(f.abs, 'utf8');
    for (const { re, label } of bannedPatterns) {
      if (re.test(content)) {
        throw new Error(`Disallowed pattern "${label}" found in ${f.rel}`);
      }
    }
  }

  return manifest;
}

/**
 * Writes a deterministic ZIP archive (fixed timestamp 2020-01-01 00:00:00,
 * UTF-8 flag clear for pure ASCII paths, POSIX permissions 0644, DEFLATE).
 */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // DOS time/date for 2020-01-01 00:00:00
  const modTime = 0x0000;
  const modDate = ((2020 - 1980) << 9) | (1 << 5) | 1;

  for (const { rel, data } of entries) {
    const nameBuf = Buffer.from(rel, 'ascii');
    const crc = crc32(data);
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : data;

    // Local file header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0, 6); // general purpose bit flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(modTime, 10);
    lfh.writeUInt16LE(modDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, payload);

    // Central directory header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE((3 << 8) | 20, 4); // version made by: Unix, 2.0
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(modTime, 12);
    cdh.writeUInt16LE(modDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk number start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs (regular file 0644)
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function main() {
  const files = collectFiles();
  const manifest = validateManifestAndSources(files);
  const entries = files.map((f) => ({ rel: f.rel, data: fs.readFileSync(f.abs) }));
  const zipBuf = buildZip(entries);

  fs.mkdirSync(DIST_DIR, { recursive: true });
  const outName = `reader-timeline-for-gemini-cws-${manifest.version}.zip`;
  const outPath = path.join(DIST_DIR, outName);
  fs.writeFileSync(outPath, zipBuf);

  console.log(`Built CWS package: ${path.relative(ROOT, outPath)}`);
  console.log(`Entries (${entries.length}): ${entries.map((e) => e.rel).join(', ')}`);
  console.log(`Size: ${zipBuf.length} bytes (${(zipBuf.length / 1024).toFixed(1)} KiB)`);
  console.log(`Name (${manifest.name.length}/75): ${manifest.name}`);
  console.log(`Description (${manifest.description.length}/132): ${manifest.description}`);
}

main();
