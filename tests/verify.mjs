/**
 * Zero-dependency unit & static verification tests for Gemini Reader Timeline.
 * Run: node tests/verify.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;

async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

await test('manifest.json is valid MV3, CWS-compliant, and strictly scoped to gemini.google.com', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'Reader Timeline for Gemini');
  assert.ok(manifest.name.length <= 75, `name exceeds 75 chars: ${manifest.name.length}`);
  assert.ok(manifest.description.length <= 132, `description exceeds 132 chars: ${manifest.description.length}`);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.match(manifest.homepage_url, /^https:\/\//);
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.equal(manifest.update_url, undefined);
  assert.equal(manifest.key, undefined);
  assert.equal(manifest.action.default_popup, 'popup/popup.html');
  assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)), 'Missing popup HTML');

  assert.equal(manifest.content_scripts.length, 2);
  const [mainCs, isoCs] = manifest.content_scripts;
  assert.deepEqual(mainCs.matches, ['https://gemini.google.com/*']);
  assert.equal(mainCs.world, 'MAIN');
  assert.equal(mainCs.run_at, 'document_start');
  assert.equal(mainCs.all_frames, false);

  assert.deepEqual(isoCs.matches, ['https://gemini.google.com/*']);
  assert.equal(isoCs.world, 'ISOLATED');
  assert.equal(isoCs.run_at, 'document_start');
  assert.equal(isoCs.all_frames, false);

  for (const script of [...mainCs.js, ...isoCs.js]) {
    assert.ok(fs.existsSync(path.join(ROOT, script)), `Missing script: ${script}`);
  }
  for (const [sizeStr, iconPath] of Object.entries(manifest.icons)) {
    const full = path.join(ROOT, iconPath);
    assert.ok(fs.existsSync(full), `Missing icon: ${iconPath}`);
    const buf = fs.readFileSync(full);
    const sig = buf.subarray(0, 8);
    assert.deepEqual(sig, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), `Invalid PNG: ${iconPath}`);
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    assert.equal(w, Number(sizeStr), `Icon width mismatch for ${iconPath}`);
    assert.equal(h, Number(sizeStr), `Icon height mismatch for ${iconPath}`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'PRIVACY.md')), 'Missing PRIVACY.md');
  assert.ok(fs.existsSync(path.join(ROOT, 'docs/CHROME_WEB_STORE.md')), 'Missing docs/CHROME_WEB_STORE.md');
});

await test('all shipped JS files parse cleanly and avoid unsafe DOM/remote-code patterns', () => {
  const jsFiles = [
    'src/hook.js',
    'src/constants.js',
    'src/styles.js',
    'src/player.js',
    'src/text-seek.js',
    'src/response-button.js',
    'src/content.js',
    'popup/popup.js',
  ];
  const banned = [
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\bdocument\.write\s*\(/,
    /\.innerHTML\s*=/,
    /\.outerHTML\s*=/,
    /\.insertAdjacentHTML\s*\(/,
  ];
  for (const rel of jsFiles) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    new vm.Script(code, { filename: rel });
    for (const re of banned) {
      assert.equal(re.test(code), false, `Disallowed pattern ${re} in ${rel}`);
    }
  }
  const popupHtml = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8');
  assert.equal(/<script[^>]+src\s*=\s*["']https?:/i.test(popupHtml), false, 'Remote script in popup.html');
  assert.equal(/<link[^>]+href\s*=\s*["']https?:/i.test(popupHtml), false, 'Remote stylesheet in popup.html');
});

await test('player.js every this.refs/r.* property is registered in this.refs', () => {
  const code = fs.readFileSync(path.join(ROOT, 'src/player.js'), 'utf8');
  const refsBlock = /this\.refs\s*=\s*\{([\s\S]*?)\};/.exec(code);
  assert.ok(refsBlock, 'Could not find this.refs object literal');
  const keys = new Set(
    refsBlock[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => s.split(':')[0].trim()),
  );
  const used = new Set();
  for (const m of code.matchAll(/\b(?:r|this\.refs)\.([A-Za-z0-9_]+)/g)) {
    used.add(m[1]);
  }
  const missing = [...used].filter((k) => !keys.has(k));
  assert.deepEqual(missing, [], `Missing keys in this.refs: ${missing.join(', ')}`);
});

await test('constants.js formats timestamps and playback speeds cleanly', () => {
  const ctx = { globalThis: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  const { formatTime, formatSpeed, CONSTANTS } = ctx.globalThis.__GRT;
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(5.9), '0:05');
  assert.equal(formatTime(42), '0:42');
  assert.equal(formatTime(135), '2:15');
  assert.equal(formatTime(3661), '1:01:01');
  assert.equal(formatTime(NaN), '0:00');
  assert.equal(formatTime(Infinity), '0:00');
  assert.equal(formatTime(-10), '0:00');
  assert.equal(formatSpeed(0.75), '0.75×');
  assert.equal(formatSpeed(1), '1×');
  assert.equal(formatSpeed(1.5), '1.5×');
  assert.equal(formatSpeed(2), '2×');
  assert.deepEqual(Array.from(CONSTANTS.SPEEDS), [0.75, 1, 1.25, 1.5, 1.75, 2]);
});

await test('hook.js captures detached audio, clones blobs, survives revokeObjectURL and src wipe, handles Infinity duration', async () => {
  const posted = [];
  const messageListeners = [];
  const createdUrls = [];
  const revokedUrls = [];
  let urlSeq = 0;

  class FakeTimeRanges {
    constructor(ranges = []) {
      this._ranges = ranges;
    }
    get length() { return this._ranges.length; }
    start(i) { return this._ranges[i][0]; }
    end(i) { return this._ranges[i][1]; }
  }

  class FakeHTMLMediaElement {
    constructor(tagName) {
      this.tagName = tagName;
      this.src = '';
      this.currentSrc = '';
      this.srcObject = null;
      this.currentTime = 0;
      this.duration = NaN;
      this.paused = true;
      this.ended = false;
      this.seeking = false;
      this.playbackRate = 1;
      this.preservesPitch = false;
      this.readyState = 4;
      this.buffered = new FakeTimeRanges();
      this.seekable = new FakeTimeRanges();
      this._listeners = new Map();
    }
    addEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      this._listeners.set(type, list.filter((f) => f !== fn));
    }
    dispatch(type) {
      for (const fn of (this._listeners.get(type) || []).slice()) fn();
    }
    load() {
      if (this.src || this.currentSrc) {
        this.currentSrc = this.src || this.currentSrc;
        this.readyState = 4;
        this.dispatch('loadedmetadata');
      }
    }
    querySelector() { return null; }
  }

  const playCalls = [];
  FakeHTMLMediaElement.prototype.play = function () {
    playCalls.push(this);
    if (!this.src && !this.currentSrc) {
      return Promise.reject(Object.assign(new Error('no src'), { name: 'NotSupportedError' }));
    }
    this.paused = false;
    this.dispatch('play');
    return Promise.resolve();
  };
  FakeHTMLMediaElement.prototype.pause = function () {
    this.paused = true;
    this.dispatch('pause');
  };

  class FakeHTMLAudioElement extends FakeHTMLMediaElement {
    constructor(src) {
      super('AUDIO');
      if (src) {
        this.src = src;
        this.currentSrc = src;
      }
    }
  }

  class FakeHTMLVideoElement extends FakeHTMLMediaElement {
    constructor() { super('VIDEO'); }
  }

  class FakeURL {
    static createObjectURL(obj) {
      const u = `blob:https://gemini.google.com/fake-${++urlSeq}`;
      createdUrls.push({ url: u, obj });
      return u;
    }
    static revokeObjectURL(url) {
      revokedUrls.push(url);
    }
  }

  class FakeSourceBuffer {}
  FakeSourceBuffer.prototype.appendBuffer = function () {};
  class FakeMediaSource {
    addSourceBuffer() { return new FakeSourceBuffer(); }
    endOfStream() {}
  }

  const sandbox = {
    HTMLMediaElement: FakeHTMLMediaElement,
    HTMLAudioElement: FakeHTMLAudioElement,
    Audio: FakeHTMLAudioElement,
    URL: FakeURL,
    Blob,
    MediaSource: FakeMediaSource,
    SourceBuffer: FakeSourceBuffer,
    ArrayBuffer,
    Uint8Array,
    atob,
    fetch: async () => ({ ok: false }),
    setTimeout: (fn, ms, ...args) => {
      const handle = setTimeout(fn, ms, ...args);
      if (ms >= 1000 && typeof handle.unref === 'function') handle.unref();
      return handle;
    },
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    console,
    document: {
      body: { appendChild() {} },
      documentElement: { appendChild() {} },
      createElement: () => ({ style: {}, click() {}, remove() {} }),
    },
    window: {
      location: { origin: 'https://gemini.google.com', href: 'https://gemini.google.com/app' },
      postMessage(msg) { posted.push(msg); },
      addEventListener(type, fn) {
        if (type === 'message') messageListeners.push(fn);
      },
    },
  };
  sandbox.globalThis = sandbox;
  const origRevokeFn = sandbox.URL.revokeObjectURL;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/hook.js'), 'utf8'), sandbox);
  assert.equal(sandbox.URL.revokeObjectURL, origRevokeFn, 'URL.revokeObjectURL should not be monkey-patched');

  const sendCmd = (cmd, origin = 'https://gemini.google.com') => {
    const evt = {
      source: sandbox.window,
      origin,
      data: Object.assign({ channel: 'gemini-reader-timeline:v1', source: 'ui' }, cmd),
    };
    for (const fn of messageListeners) fn(evt);
  };
  const lastState = () => [...posted].reverse().find((m) => m.type === 'STATE');

  // -1. Cross-origin spoofed messages are ignored even if source matches.
  sendCmd({ type: 'PING', playbackRate: 2 }, 'https://evil.example');
  assert.equal(lastState(), undefined, 'cross-origin message must be ignored');

  // 0. Ignore <video> elements completely.
  const vid = new FakeHTMLVideoElement();
  vid.src = 'https://gemini.google.com/anim.mp4';
  vid.currentSrc = vid.src;
  await vid.play();
  assert.equal(lastState(), undefined, 'video should not be captured');

  // 1. Set persisted speed before Listen starts (disable startPaused to test active playback path).
  sendCmd({ type: 'PING', playbackRate: 1.5, startPaused: false });
  assert.equal(lastState().hasClip, false);
  assert.equal(lastState().playbackRate, 1.5);

  // 2. Skip caching image blobs.
  const imgUrl = sandbox.URL.createObjectURL(new Blob(['png'], { type: 'image/png' }));
  assert.ok(imgUrl.startsWith('blob:'));

  // 3. Create audio blob, play detached Audio, verify speed + preservesPitch applied.
  const fakeMp3 = new Blob([new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 1, 2, 3])], { type: 'audio/mpeg' });
  const geminiBlobUrl = sandbox.URL.createObjectURL(fakeMp3);
  assert.equal(createdUrls.length, 2); // img + gemini audio

  const detachedAudio = new FakeHTMLAudioElement(geminiBlobUrl);
  detachedAudio.duration = 135;
  detachedAudio.buffered = new FakeTimeRanges([[0, 80]]);
  detachedAudio.seekable = new FakeTimeRanges([[0, 135]]);
  await detachedAudio.play();

  assert.equal(detachedAudio.playbackRate, 1.5);
  assert.equal(detachedAudio.preservesPitch, true);
  // Hook should have created its own private fallback object URL immediately!
  assert.equal(createdUrls.length, 3, 'private fallback URL must be minted');
  const privateFallbackUrl = createdUrls[2].url;
  assert.notEqual(privateFallbackUrl, geminiBlobUrl);

  // 4. Advance playback and seek +5s.
  detachedAudio.currentTime = 42;
  detachedAudio.dispatch('timeupdate');
  assert.equal(lastState().currentTime, 42);
  assert.equal(lastState().duration, 135);
  assert.equal(lastState().canDownload, true);

  sendCmd({ type: 'SKIP', delta: 5 });
  assert.equal(detachedAudio.currentTime, 47);

  // 5. Gemini revokes its blob URL and tears down its audio element
  //    (including stale currentSrc / src="" resolving to page URL during load()).
  sandbox.URL.revokeObjectURL(geminiBlobUrl);
  assert.ok(revokedUrls.includes(geminiBlobUrl));
  detachedAudio.getAttribute = (name) => (name === 'src' ? '' : null);
  detachedAudio.src = 'https://gemini.google.com/app';
  // Keep currentSrc momentarily stale to mirror Chromium's async reset during load().
  detachedAudio.load();
  detachedAudio.currentSrc = '';
  detachedAudio.currentTime = 0;
  detachedAudio.duration = NaN;
  detachedAudio.dispatch('emptied');

  const afterTeardown = lastState();
  assert.equal(afterTeardown.liveDead, true);
  assert.equal(afterTeardown.canResume, true);
  assert.equal(afterTeardown.currentTime, 47, 'lastTime must NOT reset to 0 on emptied');
  assert.equal(afterTeardown.duration, 135, 'lastDuration must NOT reset to NaN on emptied');

  // 6. Resume from exact preserved timestamp using private fallback Audio!
  const beforeFallbackCount = playCalls.length;
  sendCmd({ type: 'PLAY' });
  await Promise.resolve();
  assert.equal(playCalls.length, beforeFallbackCount + 1);
  const fallbackAudio = playCalls[playCalls.length - 1];
  assert.notEqual(fallbackAudio, detachedAudio);
  assert.equal(fallbackAudio.src, privateFallbackUrl);
  assert.equal(fallbackAudio.currentTime, 47);
  assert.equal(fallbackAudio.playbackRate, 1.5);
  assert.equal(fallbackAudio.preservesPitch, true);
  assert.equal(lastState().isFallback, true);

  // 6b. Pause & Replay from start on fallback audio.
  sendCmd({ type: 'PAUSE' });
  assert.equal(fallbackAudio.paused, true);
  sendCmd({ type: 'REPLAY' });
  assert.equal(fallbackAudio.currentTime, 0);
  assert.equal(fallbackAudio.paused, false);

  // 7. Streaming Infinity duration constrains seeking strictly to seekable.
  const streamAudio = new FakeHTMLAudioElement('https://gemini.google.com/stream.mp3');
  streamAudio.duration = Infinity;
  streamAudio.seekable = new FakeTimeRanges([[0, 22.5]]);
  streamAudio.currentTime = 12;
  await streamAudio.play();

  const streamState = lastState();
  assert.equal(streamState.durationIsFinite, false);
  assert.equal(streamState.durationIsInfinity, true);
  assert.equal(streamState.isStream, true);
  assert.equal(streamState.seekableEnd, 22.5);
  assert.equal(streamState.canSeek, true);

  sendCmd({ type: 'SEEK', time: 999 });
  assert.equal(streamAudio.currentTime, 22.5, 'must constrain streaming seek to seekableEnd');

  // 8. Infinity duration with empty seekable disables seeking gracefully.
  streamAudio.seekable = new FakeTimeRanges([]);
  streamAudio.dispatch('progress');
  assert.equal(lastState().canSeek, false);
});

await test('hook.js captures MediaSource audio chunks and enables download/fallback', async () => {
  const posted = [];
  const messageListeners = [];
  const created = [];
  let urlSeq = 0;

  class FakeMediaSource {
    addSourceBuffer() { return new FakeSourceBuffer(); }
    endOfStream() {}
  }
  class FakeSourceBuffer {}
  FakeSourceBuffer.prototype.appendBuffer = function () {};
  class FakeHTMLMediaElement {
    constructor() {
      this.tagName = 'AUDIO';
      this.src = '';
      this.currentSrc = '';
      this.currentTime = 0;
      this.duration = Infinity;
      this.paused = true;
      this.ended = false;
      this.playbackRate = 1;
      this.preservesPitch = false;
      this.readyState = 2;
      this.buffered = { length: 0 };
      this.seekable = { length: 0 };
    }
    addEventListener() {}
    removeEventListener() {}
    load() {
      if (this.src || this.currentSrc) {
        this.currentSrc = this.src || this.currentSrc;
        this.readyState = 4;
        this.dispatch('loadedmetadata');
      }
    }
    querySelector() { return null; }
  }
  FakeHTMLMediaElement.prototype.play = function () { this.paused = false; return Promise.resolve(); };
  FakeHTMLMediaElement.prototype.pause = function () { this.paused = true; };

  const sandbox = {
    HTMLMediaElement: FakeHTMLMediaElement,
    HTMLAudioElement: FakeHTMLMediaElement,
    Audio: FakeHTMLMediaElement,
    URL: {
      createObjectURL(obj) {
        const u = `blob:https://gemini.google.com/mse-${++urlSeq}`;
        created.push({ u, obj });
        return u;
      },
      revokeObjectURL() {},
    },
    Blob,
    MediaSource: FakeMediaSource,
    SourceBuffer: FakeSourceBuffer,
    ArrayBuffer,
    Uint8Array,
    atob,
    fetch: async () => ({ ok: false }),
    setTimeout: (fn, ms, ...args) => {
      const handle = setTimeout(fn, ms, ...args);
      if (ms >= 1000 && typeof handle.unref === 'function') handle.unref();
      return handle;
    },
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    console,
    document: {
      body: { appendChild() {} },
      documentElement: { appendChild() {} },
      createElement: () => ({ style: {}, click() {}, remove() {} }),
    },
    window: {
      location: { origin: 'https://gemini.google.com', href: 'https://gemini.google.com/app' },
      postMessage(msg) { posted.push(msg); },
      addEventListener(type, fn) { if (type === 'message') messageListeners.push(fn); },
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/hook.js'), 'utf8'), sandbox);

  const ms = new FakeMediaSource();
  const mseUrl = sandbox.URL.createObjectURL(ms);
  const sb = ms.addSourceBuffer('audio/webm; codecs=opus');
  const audio = new FakeHTMLMediaElement();
  audio.src = mseUrl;
  audio.currentSrc = mseUrl;
  await audio.play();

  sb.appendBuffer(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2]));
  sb.appendBuffer(new Uint8Array([3, 4, 5, 6]).buffer);
  ms.endOfStream();

  const state = [...posted].reverse().find((m) => m.type === 'STATE');
  assert.equal(state.canDownload, true);
  assert.equal(state.mimeType, 'audio/webm');

  // Trigger download and verify assembled Blob size == 10 bytes.
  const evt = {
    source: sandbox.window,
    origin: 'https://gemini.google.com',
    data: { channel: 'gemini-reader-timeline:v1', source: 'ui', type: 'DOWNLOAD' },
  };
  for (const fn of messageListeners) fn(evt);
  await new Promise((r) => setTimeout(r, 30));

  const dl = posted.find((m) => m.type === 'DOWNLOAD_RESULT');
  assert.equal(dl?.ok, true);
  assert.match(dl.filename, /^gemini-listen-\d{4}-\d{2}-\d{2}-\d{6}\.webm$/);
  const blobs = created.filter((c) => c.obj instanceof Blob);
  assert.ok(blobs.length >= 1);
  assert.equal(blobs[blobs.length - 1].obj.size, 10);
});

await test('text-seek.js weights Hebrew/math accurately and aligns sentence breaks to acoustic silence gaps', () => {
  const ctx = {
    globalThis: {},
    window: { addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800, getComputedStyle: () => ({}) },
    document: { addEventListener() {}, documentElement: null, body: null },
    NodeFilter: { SHOW_TEXT: 4, FILTER_SKIP: 3, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/text-seek.js'), 'utf8'), ctx);
  const { charWeight, mapWeightToTime } = ctx.globalThis.__GRT.textSeekMath;

  // Hebrew letters weigh more than Latin; niqqud marks are silent; math symbols weigh higher; decimal '.' is not a sentence break.
  assert.ok(charWeight('א', 'ב', false) > charWeight('a', 'b', false));
  assert.equal(charWeight('\u05B8', 'א', false), 0); // Qamats niqqud
  assert.ok(charWeight('Δ', ' ', false) > charWeight('x', ' ', false));
  assert.ok(charWeight('.', '1', false) < 1);
  assert.ok(charWeight('.', ' ', false) >= 6);

  // Without pauses, proportional mapping.
  assert.equal(mapWeightToTime({ targetWeight: 50, totalWeight: 100, breaks: [], pauses: [], duration: 20, snapToOnset: true }), 10);

  // With acoustic silence gaps shifted relative to uniform ratio (e.g. slower first sentence),
  // DP snaps sentence 2 start right to the post-silence speech onset (5.6s instead of 4.0s).
  const snapped = mapWeightToTime({
    targetWeight: 21,
    totalWeight: 100,
    breaks: [
      { weight: 20, strength: 1 },
      { weight: 55, strength: 2 },
    ],
    pauses: [
      { start: 5.0, end: 5.6, mid: 5.3 },
      { start: 11.4, end: 12.1, mid: 11.75 },
    ],
    duration: 20,
    snapToOnset: true,
  });
  assert.ok(Math.abs(snapped - 5.6) < 0.05, `Expected snap to 5.6s speech onset, got ${snapped}`);
});

await test('hook.js startPaused mutes & pauses after play settles, and EXPECT_BACKGROUND keeps popup hidden until SHOW', async () => {
  const posted = [];
  const messageListeners = [];
  let urlSeq = 0;

  class FakeTimeRanges {
    constructor(ranges = []) { this._ranges = ranges; }
    get length() { return this._ranges.length; }
    start(i) { return this._ranges[i][0]; }
    end(i) { return this._ranges[i][1]; }
  }

  class FakeHTMLMediaElement {
    constructor() {
      this.tagName = 'AUDIO';
      this.src = '';
      this.currentSrc = '';
      this.srcObject = null;
      this.currentTime = 0;
      this.duration = 60;
      this.paused = true;
      this.ended = false;
      this.muted = false;
      this.playbackRate = 1;
      this.preservesPitch = false;
      this.readyState = 4;
      this.buffered = new FakeTimeRanges([[0, 60]]);
      this.seekable = new FakeTimeRanges([[0, 60]]);
      this._listeners = new Map();
    }
    addEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      this._listeners.set(type, list.filter((f) => f !== fn));
    }
    dispatch(type) {
      for (const fn of (this._listeners.get(type) || []).slice()) fn();
    }
    load() {}
    querySelector() { return null; }
  }
  FakeHTMLMediaElement.prototype.play = function () {
    this.paused = false;
    this.dispatch('play');
    return Promise.resolve();
  };
  FakeHTMLMediaElement.prototype.pause = function () {
    this.paused = true;
    this.dispatch('pause');
  };

  class FakeMediaSource {
    addSourceBuffer() { return new FakeSourceBuffer(); }
    endOfStream() {}
  }
  class FakeSourceBuffer {}
  FakeSourceBuffer.prototype.appendBuffer = function () {};

  const sandbox = {
    HTMLMediaElement: FakeHTMLMediaElement,
    HTMLAudioElement: FakeHTMLMediaElement,
    Audio: FakeHTMLMediaElement,
    URL: {
      createObjectURL() { return `blob:https://gemini.google.com/bg-${++urlSeq}`; },
      revokeObjectURL() {},
    },
    Blob,
    MediaSource: FakeMediaSource,
    SourceBuffer: FakeSourceBuffer,
    ArrayBuffer,
    Uint8Array,
    atob,
    fetch: async () => ({ ok: false }),
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    console,
    document: {
      body: { appendChild() {} },
      documentElement: { appendChild() {} },
      createElement: () => ({ style: {}, click() {}, remove() {} }),
    },
    window: {
      location: { origin: 'https://gemini.google.com', href: 'https://gemini.google.com/app' },
      postMessage(msg) { posted.push(msg); },
      addEventListener(type, fn) { if (type === 'message') messageListeners.push(fn); },
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/hook.js'), 'utf8'), sandbox);

  const sendCmd = (cmd) => {
    const evt = {
      source: sandbox.window,
      origin: 'https://gemini.google.com',
      data: Object.assign({ channel: 'gemini-reader-timeline:v1', source: 'ui' }, cmd),
    };
    for (const fn of messageListeners) fn(evt);
  };
  const lastState = () => [...posted].reverse().find((m) => m.type === 'STATE');

  // Default startPaused is true; request background generation (keeps dismissed: true).
  sendCmd({ type: 'EXPECT_BACKGROUND', enabled: true, timeoutMs: 15000 });
  const blobUrl = sandbox.URL.createObjectURL(new Blob([new Uint8Array([0x49, 0x44, 0x33, 4])], { type: 'audio/mpeg' }));
  const audio = new FakeHTMLMediaElement();
  audio.src = blobUrl;
  audio.currentSrc = blobUrl;

  const playPromise = audio.play();
  // Immediately muted before promise settles so zero sound leaks.
  assert.equal(audio.muted, true);
  await playPromise;
  await Promise.resolve();

  // After play settles, clip must be paused at 0:00, unmuted back to original false, and still hidden.
  assert.equal(audio.paused, true);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.muted, false);
  const bgState = lastState();
  assert.equal(bgState.paused, true);
  assert.equal(bgState.generating, false);
  assert.equal(bgState.dismissed, true);
  assert.equal(bgState.backgroundOnly, true);

  // Clicking the visible Listen/Open player button sends SHOW -> reveals popup without starting playback.
  sendCmd({ type: 'SHOW' });
  const shownState = lastState();
  assert.equal(shownState.dismissed, false);
  assert.equal(shownState.backgroundOnly, false);
  assert.equal(shownState.paused, true);

  // Pressing PLAY unmutes and starts playing cleanly.
  sendCmd({ type: 'PLAY' });
  await Promise.resolve();
  assert.equal(audio.paused, false);
  assert.equal(audio.muted, false);
});

await test('response-button.js detects Listen buttons and ignores Stop generating', () => {
  const ctx = {
    globalThis: {},
    window: { addEventListener() {}, innerWidth: 1280, innerHeight: 800 },
    document: { addEventListener() {}, querySelectorAll: () => [], documentElement: null, body: null },
    location: { href: 'https://gemini.google.com/app' },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout,
    clearTimeout,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/response-button.js'), 'utf8'), ctx);
  const { findDirectListenButton } = ctx.globalThis.__GRT.responseButtonHelpers;

  const stopBtn = { nodeType: 1, disabled: false, getAttribute: (k) => (k === 'aria-label' ? 'Stop generating' : ''), textContent: '' };
  const listenBtn = { nodeType: 1, disabled: false, getAttribute: (k) => (k === 'aria-label' ? 'Listen' : ''), textContent: '' };
  const hebrewListenBtn = { nodeType: 1, disabled: false, getAttribute: (k) => (k === 'aria-label' ? 'האזן לתשובה' : ''), textContent: '' };

  const resp1 = { parentElement: null, querySelectorAll: () => [stopBtn, listenBtn] };
  assert.equal(findDirectListenButton(resp1), listenBtn);
  const resp2 = { parentElement: null, querySelectorAll: () => [stopBtn] };
  assert.equal(findDirectListenButton(resp2), null);
  const resp3 = { parentElement: null, querySelectorAll: () => [hebrewListenBtn] };
  assert.equal(findDirectListenButton(resp3), hebrewListenBtn);
});

await test('response-button.js ignores Gemini hidden uploader [role=menu] and clicks Listen inside more_horiz menu', async () => {
  let menuOpen = false;
  let listenClicked = false;
  const hiddenUploaderMenu = { isConnected: true, getBoundingClientRect: () => ({ width: 0, height: 0 }) };
  const moreBtn = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Show more options' : ''),
    textContent: '',
    querySelector: (sel) => (sel.includes('fonticon') ? { getAttribute: () => 'more_horiz', textContent: '' } : null),
    click() { menuOpen = true; },
  };
  const menuListenItem = {
    nodeType: 1,
    isConnected: true,
    disabled: false,
    getAttribute: () => '',
    textContent: 'Listen',
    querySelector: () => null,
    getBoundingClientRect: () => ({ width: 160, height: 36 }),
    click() { listenClicked = true; },
  };
  const ctx = {
    globalThis: {},
    window: { addEventListener() {}, innerWidth: 1280, innerHeight: 800 },
    document: {
      addEventListener() {},
      dispatchEvent() {},
      querySelector: (sel) => (sel === '[role="menu"]' ? hiddenUploaderMenu : null),
      querySelectorAll: (sel) => {
        if (sel.includes('.cdk-overlay-pane [role="menu"]')) return [];
        if (sel.includes('mat-mdc-menu-panel [role="menuitem"]')) return menuOpen ? [menuListenItem] : [];
        return [];
      },
      documentElement: null,
      body: null,
    },
    location: { href: 'https://gemini.google.com/app' },
    KeyboardEvent: class {},
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout,
    clearTimeout,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/response-button.js'), 'utf8'), ctx);
  const { triggerNativeListen, hasVisibleOpenMenu } = ctx.globalThis.__GRT.responseButtonHelpers;

  assert.equal(hasVisibleOpenMenu(), false, 'hidden uploader menu must not block menu opening');
  const resp = {
    parentElement: null,
    querySelector: (sel) => (sel === 'message-actions' ? { querySelectorAll: () => [moreBtn] } : null),
    querySelectorAll: () => [moreBtn],
  };
  const ok = await triggerNativeListen(resp, true);
  assert.equal(ok, true);
  assert.equal(menuOpen, true);
  assert.equal(listenClicked, true);
});

await test('text-seek.js resolves Play target and seeks on Alt+Click when player is dismissed/background-ready', () => {
  const listeners = new Map();
  const textNode = { nodeType: 3, nodeValue: 'איזה מזל שעשינו חימום היום' };
  const pEl = { nodeType: 1, tagName: 'P', getAttribute: () => null };
  const container = {
    nodeType: 1,
    tagName: 'MESSAGE-CONTENT',
    isConnected: true,
    parentElement: null,
    contains: (n) => n === textNode || n === pEl || n === container,
    querySelector: () => null,
    getAttribute: () => null,
  };
  pEl.parentElement = container;
  pEl.closest = (sel) => (sel === 'message-content' ? container : null);
  const fakeRect = { left: 100, top: 200, right: 180, bottom: 220, width: 80, height: 20 };
  let walked = false;
  const ctx = {
    globalThis: {},
    performance: { now: () => 1000 },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    window: {
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener() {},
      innerWidth: 1280,
      innerHeight: 800,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    },
    document: {
      hidden: false,
      addEventListener() {},
      documentElement: null,
      body: null,
      elementFromPoint: () => pEl,
      caretPositionFromPoint: () => ({ offsetNode: textNode, offset: 5 }),
      createTreeWalker: () => ({
        nextNode() {
          if (walked) return null;
          walked = true;
          return textNode;
        },
      }),
      createRange: () => ({
        setStart() {},
        setEnd() {},
        getClientRects: () => [fakeRect],
      }),
    },
    NodeFilter: { SHOW_TEXT: 4, FILTER_SKIP: 3, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/text-seek.js'), 'utf8'), ctx);

  let state = {
    hasClip: true,
    clipId: 1,
    dismissed: true,
    backgroundOnly: true,
    paused: true,
    ended: false,
    durationIsFinite: true,
    duration: 55,
    liveDead: false,
    canResume: true,
  };
  const sought = [];
  const seeker = new ctx.globalThis.__GRT.TextSeeker({
    getState: () => state,
    getActiveResponseEl: () => container,
    onSeek: (t) => sought.push(t),
    isEditableEventTarget: () => false,
  });

  // Dismissed + background-ready + paused clip must still resolve with "Play ~".
  const readyTarget = seeker.resolveTargetAtPoint(120, 210);
  assert.ok(readyTarget && readyTarget.canJump, 'must resolve target when dismissed/paused');
  assert.ok(readyTarget.label.startsWith('Play ~'), `Expected "Play ~", got "${readyTarget.label}"`);
  assert.ok(readyTarget.time > 0 && readyTarget.time < 55);

  // Playing (not dismissed) clip shows "Jump ~".
  state = Object.assign({}, state, { dismissed: false, paused: false });
  const playingTarget = seeker.resolveTargetAtPoint(120, 210);
  assert.ok(playingTarget.label.startsWith('Jump ~'), `Expected "Jump ~", got "${playingTarget.label}"`);

  // Dead clip with no fallback cannot be jumped to.
  state = Object.assign({}, state, { dismissed: true, paused: true, liveDead: true, canResume: false });
  assert.equal(seeker.resolveTargetAtPoint(120, 210), null);

  // Alt+Click in dismissed background-ready state triggers onSeek immediately.
  state = Object.assign({}, state, { liveDead: false, canResume: true });
  let prevented = false;
  let stopped = false;
  const clickEvt = {
    button: 0,
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    clientX: 120,
    clientY: 210,
    preventDefault() { prevented = true; },
    stopPropagation() { stopped = true; },
  };
  for (const fn of listeners.get('click') || []) fn(clickEvt);
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(sought.length, 1);
  assert.ok(Math.abs(sought[0] - readyTarget.time) < 0.001);
});

await test('hook.js SEEK with play:true starts dismissed/background-ready/silent-preload/fallback clips immediately', async () => {
  const posted = [];
  const messageListeners = [];
  let urlSeq = 0;

  class FakeTimeRanges {
    constructor(ranges = []) { this._ranges = ranges; }
    get length() { return this._ranges.length; }
    start(i) { return this._ranges[i][0]; }
    end(i) { return this._ranges[i][1]; }
  }

  class FakeHTMLMediaElement {
    constructor() {
      this.tagName = 'AUDIO';
      this.src = '';
      this.currentSrc = '';
      this.srcObject = null;
      this.currentTime = 0;
      this.duration = 55;
      this.paused = true;
      this.ended = false;
      this.muted = false;
      this.playbackRate = 1;
      this.preservesPitch = false;
      this.readyState = 4;
      this.networkState = 1;
      this.buffered = new FakeTimeRanges([[0, 55]]);
      this.seekable = new FakeTimeRanges([[0, 55]]);
      this._listeners = new Map();
    }
    addEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      this._listeners.set(type, list.filter((f) => f !== fn));
    }
    dispatch(type) {
      for (const fn of (this._listeners.get(type) || []).slice()) fn();
    }
    load() {
      if (this.src || this.currentSrc) {
        this.currentSrc = this.src || this.currentSrc;
        this.readyState = 4;
        this.dispatch('loadedmetadata');
      }
    }
    querySelector() { return null; }
  }

  let playMode = 'normal';
  let resolveSlowPlay = null;
  let rejectTarget = null;
  const played = [];
  FakeHTMLMediaElement.prototype.play = function () {
    played.push(this);
    if (playMode === 'reject-target' && this === rejectTarget) {
      return Promise.reject(Object.assign(new Error('revoked'), { name: 'NotSupportedError' }));
    }
    this.paused = false;
    this.dispatch('play');
    if (playMode === 'slow') {
      return new Promise((r) => { resolveSlowPlay = r; });
    }
    return Promise.resolve();
  };
  FakeHTMLMediaElement.prototype.pause = function () {
    this.paused = true;
    this.dispatch('pause');
  };

  class FakeMediaSource {
    addSourceBuffer() { return new FakeSourceBuffer(); }
    endOfStream() {}
  }
  class FakeSourceBuffer {}
  FakeSourceBuffer.prototype.appendBuffer = function () {};

  const sandbox = {
    HTMLMediaElement: FakeHTMLMediaElement,
    HTMLAudioElement: FakeHTMLMediaElement,
    Audio: FakeHTMLMediaElement,
    URL: {
      createObjectURL() { return `blob:https://gemini.google.com/altseek-${++urlSeq}`; },
      revokeObjectURL() {},
    },
    Blob,
    MediaSource: FakeMediaSource,
    SourceBuffer: FakeSourceBuffer,
    ArrayBuffer,
    Uint8Array,
    atob,
    fetch: async () => ({ ok: false }),
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    console,
    document: {
      body: { appendChild() {} },
      documentElement: { appendChild() {} },
      createElement: () => ({ style: {}, click() {}, remove() {} }),
    },
    window: {
      location: { origin: 'https://gemini.google.com', href: 'https://gemini.google.com/app' },
      postMessage(msg) { posted.push(msg); },
      addEventListener(type, fn) { if (type === 'message') messageListeners.push(fn); },
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/hook.js'), 'utf8'), sandbox);

  const sendCmd = (cmd) => {
    const evt = {
      source: sandbox.window,
      origin: 'https://gemini.google.com',
      data: Object.assign({ channel: 'gemini-reader-timeline:v1', source: 'ui' }, cmd),
    };
    for (const fn of messageListeners) fn(evt);
  };
  const lastState = () => [...posted].reverse().find((m) => m.type === 'STATE');

  // 1. Background-ready & dismissed clip ("Open player · 0:55").
  sendCmd({ type: 'EXPECT_BACKGROUND', enabled: true, timeoutMs: 15000 });
  const blobUrl = sandbox.URL.createObjectURL(new Blob([new Uint8Array([0x49, 0x44, 0x33, 4])], { type: 'audio/mpeg' }));
  const audio = new FakeHTMLMediaElement();
  audio.src = blobUrl;
  audio.currentSrc = blobUrl;
  await audio.play();
  await Promise.resolve();
  assert.equal(lastState().dismissed, true);
  assert.equal(lastState().paused, true);

  // Plain SEEK (scrubber) while paused must keep it paused and dismissed.
  sendCmd({ type: 'SEEK', time: 10 });
  assert.equal(audio.currentTime, 10);
  assert.equal(audio.paused, true);
  assert.equal(lastState().dismissed, true);

  // SEEK with play:true immediately reveals player, seeks, and starts playing!
  sendCmd({ type: 'SEEK', time: 22.5, play: true });
  await Promise.resolve();
  assert.equal(audio.currentTime, 22.5);
  assert.equal(audio.paused, false);
  assert.equal(audio.muted, false);
  assert.equal(lastState().dismissed, false);
  assert.equal(lastState().backgroundOnly, false);
  assert.equal(lastState().paused, false);

  // 2. While still in silentPreload (muted & playing in background), SEEK play:true unmutes and keeps playing.
  playMode = 'slow';
  sendCmd({ type: 'EXPECT_BACKGROUND', enabled: true, timeoutMs: 15000 });
  const blobUrl2 = sandbox.URL.createObjectURL(new Blob([new Uint8Array([0x49, 0x44, 0x33, 5])], { type: 'audio/mpeg' }));
  const audio2 = new FakeHTMLMediaElement();
  audio2.src = blobUrl2;
  audio2.currentSrc = blobUrl2;
  const slowPromise = audio2.play();
  assert.equal(audio2.muted, true);
  assert.equal(lastState().dismissed, true);
  assert.equal(lastState().generating, true);

  sendCmd({ type: 'SEEK', time: 14, play: true });
  resolveSlowPlay();
  await slowPromise;
  await Promise.resolve();
  assert.equal(audio2.currentTime, 14);
  assert.equal(audio2.muted, false);
  assert.equal(audio2.paused, false);
  assert.equal(lastState().paused, false);
  assert.equal(lastState().generating, false);
  assert.equal(lastState().dismissed, false);

  // 3. If live audio rejects play() during SEEK play:true, seamlessly fall back and play from target time.
  playMode = 'normal';
  sendCmd({ type: 'EXPECT_BACKGROUND', enabled: true, timeoutMs: 15000 });
  const blobUrl3 = sandbox.URL.createObjectURL(new Blob([new Uint8Array([0x49, 0x44, 0x33, 6])], { type: 'audio/mpeg' }));
  const audio3 = new FakeHTMLMediaElement();
  audio3.src = blobUrl3;
  audio3.currentSrc = blobUrl3;
  await audio3.play();
  await Promise.resolve();
  assert.equal(audio3.paused, true);
  assert.equal(lastState().dismissed, true);

  playMode = 'reject-target';
  rejectTarget = audio3;
  sendCmd({ type: 'SEEK', time: 31, play: true });
  await Promise.resolve();
  await Promise.resolve();
  const fb = played[played.length - 1];
  assert.notEqual(fb, audio3);
  assert.equal(fb.currentTime, 31);
  assert.equal(fb.paused, false);
  assert.equal(lastState().isFallback, true);
  assert.equal(lastState().dismissed, false);
  assert.equal(lastState().backgroundOnly, false);
  assert.equal(lastState().paused, false);
});

await test('text-seek.js ignores Alt hover/Alt+Click on other text blocks, thoughts, or when active response is unknown', () => {
  const listeners = new Map();
  const textA = { nodeType: 3, nodeValue: 'First response spoken text here.' };
  const textB = { nodeType: 3, nodeValue: 'Second response different text block.' };
  const textThought = { nodeType: 3, nodeValue: 'Thinking summary text.' };
  const pA = { nodeType: 1, tagName: 'P', getAttribute: () => null };
  const pB = { nodeType: 1, tagName: 'P', getAttribute: () => null };
  const pThought = { nodeType: 1, tagName: 'SPAN', getAttribute: () => null };
  const msgA = {
    nodeType: 1,
    tagName: 'MESSAGE-CONTENT',
    isConnected: true,
    contains: (n) => n === msgA || n === pA || n === textA,
    querySelector: () => null,
    getAttribute: () => null,
  };
  const msgB = {
    nodeType: 1,
    tagName: 'MESSAGE-CONTENT',
    isConnected: true,
    contains: (n) => n === msgB || n === pB || n === textB,
    querySelector: () => null,
    getAttribute: () => null,
  };
  const respA = {
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    isConnected: true,
    contains: (n) => n === respA || msgA.contains(n) || n === pThought || n === textThought,
    querySelector: (sel) => (sel.includes('message-content') ? msgA : null),
    getAttribute: () => null,
  };
  const respB = {
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    isConnected: true,
    contains: (n) => n === respB || msgB.contains(n),
    querySelector: (sel) => (sel.includes('message-content') ? msgB : null),
    getAttribute: () => null,
  };
  pA.parentElement = msgA;
  pB.parentElement = msgB;
  pThought.parentElement = respA;
  pA.closest = (sel) => (sel === 'model-response' ? respA : sel === 'message-content' ? msgA : null);
  pB.closest = (sel) => (sel === 'model-response' ? respB : sel === 'message-content' ? msgB : null);
  pThought.closest = (sel) => (sel === 'model-response' ? respA : null);

  let elUnder = pB;
  let caretNode = textB;
  let walkList = [textB];
  let walkIdx = 0;
  const fakeRect = { left: 100, top: 200, right: 200, bottom: 220, width: 100, height: 20 };

  const ctx = {
    globalThis: {},
    performance: { now: () => 1000 },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    window: {
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener() {},
      innerWidth: 1280,
      innerHeight: 800,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    },
    document: {
      hidden: false,
      addEventListener() {},
      documentElement: null,
      body: null,
      elementFromPoint: () => elUnder,
      caretPositionFromPoint: () => ({ offsetNode: caretNode, offset: 4 }),
      createTreeWalker: () => ({
        nextNode() {
          if (walkIdx >= walkList.length) return null;
          return walkList[walkIdx++];
        },
      }),
      createRange: () => ({ setStart() {}, setEnd() {}, getClientRects: () => [fakeRect] }),
    },
    NodeFilter: { SHOW_TEXT: 4, FILTER_SKIP: 3, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/text-seek.js'), 'utf8'), ctx);

  let activeResp = respA;
  const sought = [];
  const state = {
    hasClip: true,
    clipId: 1,
    dismissed: false,
    paused: false,
    ended: false,
    durationIsFinite: true,
    duration: 40,
    liveDead: false,
    canResume: true,
  };
  const seeker = new ctx.globalThis.__GRT.TextSeeker({
    getState: () => state,
    getActiveResponseEl: () => activeResp,
    onSeek: (t) => sought.push(t),
    isEditableEventTarget: () => false,
  });

  // Clicking Response B while Response A's audio is active must do nothing.
  let prevented = false;
  const fireClick = () => {
    prevented = false;
    const evt = {
      button: 0,
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      clientX: 120,
      clientY: 210,
      preventDefault() { prevented = true; },
      stopPropagation() {},
    };
    for (const fn of listeners.get('click') || []) fn(evt);
  };

  assert.equal(seeker.resolveTargetAtPoint(120, 210), null);
  fireClick();
  assert.equal(prevented, false);
  assert.equal(sought.length, 0);

  // Clicking non-spoken thought summary inside Response A must also do nothing.
  elUnder = pThought;
  caretNode = textThought;
  walkList = [textThought];
  walkIdx = 0;
  assert.equal(seeker.resolveTargetAtPoint(120, 210), null);

  // Clicking when active response is unknown (e.g. after switching chats) must do nothing.
  elUnder = pA;
  caretNode = textA;
  walkList = [textA];
  walkIdx = 0;
  activeResp = null;
  assert.equal(seeker.resolveTargetAtPoint(120, 210), null);
  fireClick();
  assert.equal(sought.length, 0);

  // Clicking the matching active response (Response A) still seeks normally.
  activeResp = respA;
  const hitA = seeker.resolveTargetAtPoint(120, 210);
  assert.ok(hitA && hitA.canJump);
  fireClick();
  assert.equal(prevented, true);
  assert.equal(sought.length, 1);
});

await test('response-button.js tracks active response per clipId, binds more_horiz overlay Listen, and clears on chat switch', async () => {
  const listeners = new Map();
  let currentHref = 'https://gemini.google.com/app';
  const respA = { nodeType: 1, isConnected: true, querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 100, bottom: 200, width: 400, height: 100 }), parentElement: null };
  const respB = { nodeType: 1, isConnected: true, querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 300, bottom: 400, width: 400, height: 100 }), parentElement: null };

  let moreBtnOwner = null;
  const moreBtnA = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Show more options' : ''),
    textContent: '',
    querySelector: (sel) => (sel.includes('fonticon') ? { getAttribute: () => 'more_horiz', textContent: '' } : null),
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return moreBtnOwner || respA;
      return null;
    },
  };
  const menuListenItem = {
    nodeType: 1,
    disabled: false,
    getAttribute: () => '',
    textContent: 'Listen',
    querySelector: () => null,
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel.includes('cdk-overlay-pane')) return {};
      return null;
    },
  };
  const directListenB = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Listen' : ''),
    textContent: '',
    querySelector: () => null,
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return respB;
      return null;
    },
  };

  let state = { hasClip: false };
  const ctx = {
    globalThis: {},
    URL,
    window: {
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      innerWidth: 1280,
      innerHeight: 800,
    },
    document: {
      visibilityState: 'visible',
      addEventListener() {},
      dispatchEvent() {},
      querySelectorAll: () => [],
      documentElement: null,
      body: null,
    },
    location: { get href() { return currentHref; } },
    KeyboardEvent: class {},
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout,
    clearTimeout,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/response-button.js'), 'utf8'), ctx);

  const ctrl = new ctx.globalThis.__GRT.ResponseButtonController({
    getState: () => state,
    getPrefs: () => ({ autoGenerate: false }),
    onExpectBackground() {},
    onShowPlayer() {},
  });
  ctrl.schedulePositionUpdate = () => {};

  const fireClick = (target) => {
    for (const fn of listeners.get('click') || []) fn({ target });
  };

  // 1. Native more_horiz -> overlay menu Listen binds clipId 1 to Response A.
  fireClick(moreBtnA);
  fireClick(menuListenItem);
  assert.equal(ctrl.getActiveResponseEl(), null, 'must not bind before clipId arrives');
  state = { hasClip: true, clipId: 1, paused: false, ended: false };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), respA);

  // 2. Pending click on Response B must keep Response A active until clipId advances to 2.
  fireClick(directListenB);
  assert.equal(ctrl.getActiveResponseEl(), respA, 'must keep Response A active while Response B is pending');
  ctrl.clearPendingIf(directListenB.closest('model-response'));
  assert.equal(ctrl.getActiveResponseEl(), respA, 'failed trigger must preserve Response A');

  // Re-click Listen on Response B, then advance clipId -> promotes to Response B.
  fireClick(directListenB);
  state = { hasClip: true, clipId: 2, paused: false, ended: false };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), respB);

  // 3. New-chat URL transition (/app -> /app/chat-1) preserves connected active response.
  currentHref = 'https://gemini.google.com/app/chat-1';
  assert.equal(ctrl.getActiveResponseEl(), respB);
  ctrl.tick();
  assert.equal(ctrl.getActiveResponseEl(), respB);

  // 4. Switching chats (/app/chat-1 -> /app/chat-2) immediately clears active response before tick().
  currentHref = 'https://gemini.google.com/app/chat-2';
  assert.equal(ctrl.getActiveResponseEl(), null, 'must clear immediately on chat switch');
  ctrl.tick();
  assert.equal(ctrl.getActiveResponseEl(), null);
});

await test('response-button.js never widens to multi-response parent, ignores user-query, guards stale menus, and invalidates on text change', async () => {
  const listeners = new Map();
  let currentHref = 'https://gemini.google.com/app/chat-1';
  let respAText = 'Original spoken reply alpha.';
  const makeMsg = (getText, extraNodes = []) => ({
    nodeType: 1,
    tagName: 'MESSAGE-CONTENT',
    isConnected: true,
    get textContent() { return getText(); },
    querySelectorAll: () => [],
    querySelector: () => null,
    getAttribute: () => null,
    extraNodes,
  });
  const msgA = makeMsg(() => respAText);
  const msgB = makeMsg(() => 'Other reply beta.');
  const thoughtNode = {
    nodeType: 1,
    tagName: 'MODEL-THOUGHTS',
    getAttribute: () => null,
    classList: { contains: () => false },
    parentElement: null,
  };
  const thoughtMarkdown = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: thoughtNode,
    getAttribute: () => null,
    classList: { contains: (c) => c === 'markdown' },
    textContent: 'Internal thinking text',
  };
  const answerMarkdown = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: null,
    getAttribute: () => null,
    classList: { contains: (c) => c === 'markdown' },
    get textContent() { return respAText; },
  };

  let clickedOtherMore = false;
  let clickedOtherListen = false;
  const otherListenBtn = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Listen' : ''),
    textContent: '',
    querySelector: () => null,
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return respB;
      return null;
    },
    click() { clickedOtherListen = true; },
  };
  const otherMoreBtn = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Show more options' : ''),
    textContent: '',
    querySelector: (sel) => (sel.includes('fonticon') ? { getAttribute: () => 'more_horiz', textContent: '' } : null),
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return respB;
      return null;
    },
    click() { clickedOtherMore = true; },
  };
  const sharedParent = {
    nodeType: 1,
    tagName: 'INFINITE-SCROLLER',
    querySelectorAll(sel) {
      if (sel === 'model-response') return [respA, respB];
      if (sel.includes('button')) return [otherListenBtn, otherMoreBtn];
      return [];
    },
  };
  const respA = {
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    isConnected: true,
    parentElement: sharedParent,
    querySelectorAll(sel) {
      if (sel.includes('message-content')) return [];
      if (sel === '.markdown') return [thoughtMarkdown, answerMarkdown];
      return [];
    },
    querySelector: () => null,
    getBoundingClientRect: () => ({ top: 100, bottom: 200, width: 400, height: 100 }),
  };
  const respB = {
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    isConnected: true,
    parentElement: sharedParent,
    querySelectorAll(sel) {
      if (sel.includes('message-content')) return [msgB];
      if (sel.includes('button')) return [otherListenBtn, otherMoreBtn];
      return [];
    },
    querySelector: () => msgB,
    getBoundingClientRect: () => ({ top: 300, bottom: 400, width: 400, height: 100 }),
  };
  thoughtNode.parentElement = respA;
  answerMarkdown.parentElement = respA;

  const userQueryListenBtn = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Listen' : ''),
    textContent: '',
    querySelector: () => null,
    closest(sel) {
      if (sel === 'user-query') return {};
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return respA;
      return null;
    },
  };
  const directListenA = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Listen' : ''),
    textContent: '',
    querySelector: () => null,
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return respA;
      return null;
    },
  };
  let moreBtnOwner = null;
  const moreBtnA = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Show more options' : ''),
    textContent: '',
    querySelector: (sel) => (sel.includes('fonticon') ? { getAttribute: () => 'more_horiz', textContent: '' } : null),
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return moreBtnOwner || respA;
      return null;
    },
  };
  const menuListenItem = {
    nodeType: 1,
    isConnected: true,
    disabled: false,
    getAttribute: () => '',
    textContent: 'Listen',
    querySelector: () => null,
    getBoundingClientRect: () => ({ width: 160, height: 36 }),
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel.includes('cdk-overlay-pane')) return {};
      return null;
    },
    click() {},
  };

  let menuOpen = false;
  let state = { hasClip: false };
  const ctx = {
    globalThis: {},
    URL,
    window: {
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      innerWidth: 1280,
      innerHeight: 800,
    },
    document: {
      visibilityState: 'visible',
      addEventListener() {},
      dispatchEvent() {},
      querySelectorAll(sel) {
        if (sel.includes('.cdk-overlay-pane [role="menu"]')) return [];
        if (sel.includes('mat-mdc-menu-panel [role="menuitem"]')) return menuOpen ? [menuListenItem] : [];
        return [];
      },
      documentElement: null,
      body: null,
    },
    location: { get href() { return currentHref; } },
    KeyboardEvent: class {},
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout,
    clearTimeout,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/response-button.js'), 'utf8'), ctx);

  const { getSpokenContainer } = ctx.globalThis.__GRT;
  const { findDirectListenButton, findMoreMenuButton, triggerNativeListen } = ctx.globalThis.__GRT.responseButtonHelpers;

  // 1. getSpokenContainer skips <model-thoughts> markdown and picks the real answer markdown.
  assert.equal(getSpokenContainer(respA), answerMarkdown);

  // 2. Must NEVER widen into multi-response sharedParent to steal respB's buttons.
  assert.equal(findDirectListenButton(respA), null);
  assert.equal(findMoreMenuButton(respA), null);
  assert.equal(clickedOtherListen, false);
  assert.equal(clickedOtherMore, false);

  // 3. triggerNativeListen defers onBeforeTrigger until clicking the Listen menu item, and cancels if invalid mid-wait.
  const events = [];
  let valid = true;
  const respWithMore = {
    nodeType: 1,
    isConnected: true,
    parentElement: null,
    querySelectorAll: () => [moreBtnA],
    querySelector: () => null,
  };
  moreBtnOwner = respWithMore;
  moreBtnA.click = () => {
    events.push('more');
    setTimeout(() => { menuOpen = true; }, 20);
  };
  menuListenItem.click = () => { events.push('listen'); };
  const ok = await triggerNativeListen(respWithMore, true, {
    isStillValid: () => valid,
    onBeforeMoreClick: () => events.push('before-more'),
    onBeforeTrigger: () => events.push('before-trigger'),
    onMenuDismissed: () => events.push('dismissed'),
  });
  assert.equal(ok, true);
  assert.deepEqual(events, ['before-more', 'more', 'before-trigger', 'listen']);

  // Bail cleanly if URL changes / response detaches while menu is opening.
  menuOpen = false;
  events.length = 0;
  moreBtnA.click = () => {
    events.push('more');
    setTimeout(() => { valid = false; menuOpen = true; }, 10);
  };
  const cancelled = await triggerNativeListen(respWithMore, true, {
    isStillValid: () => valid,
    onBeforeMoreClick: () => events.push('before-more'),
    onBeforeTrigger: () => events.push('before-trigger'),
    onMenuDismissed: () => events.push('dismissed'),
  });
  assert.equal(cancelled, false);
  assert.deepEqual(events, ['before-more', 'more', 'dismissed']);

  moreBtnOwner = respA;
  // 4. Controller ignores user-query Listen, clears lastMenu on Escape / consumption, and invalidates active response on text change.
  const ctrl = new ctx.globalThis.__GRT.ResponseButtonController({
    getState: () => state,
    getPrefs: () => ({ autoGenerate: false }),
    onExpectBackground() {},
    onShowPlayer() {},
  });
  ctrl.schedulePositionUpdate = () => {};
  const fireClick = (target) => {
    for (const fn of listeners.get('click') || []) fn({ target });
  };
  const fireKey = (key) => {
    for (const fn of listeners.get('keydown') || []) fn({ key });
  };

  fireClick(userQueryListenBtn);
  state = { hasClip: true, clipId: 1, paused: false, ended: false };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), null, 'user-query Listen must never bind model response');

  // Escape clears lastMenuResponseEl so subsequent overlay click cannot steal Response A.
  fireClick(moreBtnA);
  fireKey('Escape');
  fireClick(menuListenItem);
  state = { hasClip: true, clipId: 2, paused: false, ended: false };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), null, 'Escape must clear lastMenuResponseEl');

  // Valid click binds Response A; mutating Response A text (regenerate/edit/DOM reuse) invalidates immediately.
  fireClick(directListenA);
  state = { hasClip: true, clipId: 3, paused: false, ended: false };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), respA);

  respAText = 'Regenerated completely different reply.';
  assert.equal(ctrl.getActiveResponseEl(), null, 'mutated/regenerated text must invalidate active response immediately');
});

await test('text-seek.js rejects mismatched event.target and nested response owner', () => {
  const listeners = new Map();
  const textA = { nodeType: 3, nodeValue: 'Active response text.' };
  const pA = { nodeType: 1, tagName: 'P', getAttribute: () => null };
  const pOther = { nodeType: 1, tagName: 'P', getAttribute: () => null };
  const msgA = {
    nodeType: 1,
    tagName: 'MESSAGE-CONTENT',
    isConnected: true,
    contains: (n) => n === msgA || n === pA || n === textA,
    querySelector: () => null,
    getAttribute: () => null,
  };
  const respA = {
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    isConnected: true,
    contains: (n) => n === respA || msgA.contains(n),
    querySelector: (sel) => (sel.includes('message-content') ? msgA : null),
    getAttribute: () => null,
  };
  const nestedResp = {
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    isConnected: true,
  };
  pA.parentElement = msgA;
  pOther.parentElement = null;
  let pAOwner = respA;
  pA.closest = (sel) => (sel === 'model-response' ? pAOwner : null);
  pOther.closest = () => nestedResp;

  let walked = false;
  const fakeRect = { left: 100, top: 200, right: 220, bottom: 220, width: 120, height: 20 };
  const ctx = {
    globalThis: {},
    performance: { now: () => 1000 },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    window: {
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener() {},
      innerWidth: 1280,
      innerHeight: 800,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    },
    document: {
      hidden: false,
      addEventListener() {},
      documentElement: null,
      body: null,
      elementFromPoint: () => pA,
      caretPositionFromPoint: () => ({ offsetNode: textA, offset: 2 }),
      createTreeWalker: () => ({
        nextNode() {
          if (walked) return null;
          walked = true;
          return textA;
        },
      }),
      createRange: () => ({ setStart() {}, setEnd() {}, getClientRects: () => [fakeRect] }),
    },
    NodeFilter: { SHOW_TEXT: 4, FILTER_SKIP: 3, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/text-seek.js'), 'utf8'), ctx);

  const sought = [];
  const state = {
    hasClip: true,
    clipId: 7,
    dismissed: false,
    paused: false,
    ended: false,
    durationIsFinite: true,
    duration: 30,
    liveDead: false,
    canResume: true,
  };
  const seeker = new ctx.globalThis.__GRT.TextSeeker({
    getState: () => state,
    getActiveResponseEl: () => respA,
    onSeek: (t) => sought.push(t),
    isEditableEventTarget: () => false,
  });

  // Event target outside activeResp must be rejected even if elementFromPoint points inside respA.
  let prevented = false;
  const fireClick = (target) => {
    prevented = false;
    const evt = {
      button: 0,
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      clientX: 120,
      clientY: 210,
      target,
      preventDefault() { prevented = true; },
      stopPropagation() {},
    };
    for (const fn of listeners.get('click') || []) fn(evt);
  };
  fireClick(pOther);
  assert.equal(prevented, false);
  assert.equal(sought.length, 0);

  // Nested foreign model-response owner must be rejected.
  pAOwner = nestedResp;
  assert.equal(seeker.resolveTargetAtPoint(120, 210, pA), null);

  // Matching owner and target seeks normally.
  pAOwner = respA;
  fireClick(pA);
  assert.equal(prevented, true);
  assert.equal(sought.length, 1);
});

await test('hook.js ignores SEEK with stale clipId and leaves playPromisePending untouched on tiny unlock data URL', async () => {
  const posted = [];
  const messageListeners = [];
  let urlSeq = 0;

  class FakeTimeRanges {
    constructor(ranges = []) { this._ranges = ranges; }
    get length() { return this._ranges.length; }
    start(i) { return this._ranges[i][0]; }
    end(i) { return this._ranges[i][1]; }
  }

  class FakeHTMLMediaElement {
    constructor() {
      this.tagName = 'AUDIO';
      this.src = '';
      this.currentSrc = '';
      this.srcObject = null;
      this.currentTime = 0;
      this.duration = 40;
      this.paused = true;
      this.ended = false;
      this.muted = false;
      this.playbackRate = 1;
      this.preservesPitch = false;
      this.readyState = 4;
      this.networkState = 1;
      this.buffered = new FakeTimeRanges([[0, 40]]);
      this.seekable = new FakeTimeRanges([[0, 40]]);
      this._listeners = new Map();
    }
    addEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      this._listeners.set(type, list.filter((f) => f !== fn));
    }
    dispatch(type) {
      for (const fn of (this._listeners.get(type) || []).slice()) fn();
    }
    load() {}
    querySelector() { return null; }
  }
  FakeHTMLMediaElement.prototype.play = function () {
    this.paused = false;
    this.dispatch('play');
    return Promise.resolve();
  };
  FakeHTMLMediaElement.prototype.pause = function () {
    this.paused = true;
    this.dispatch('pause');
  };

  const sandbox = {
    HTMLMediaElement: FakeHTMLMediaElement,
    HTMLAudioElement: FakeHTMLMediaElement,
    Audio: FakeHTMLMediaElement,
    URL: { createObjectURL: () => `blob:https://gemini.google.com/cid-${++urlSeq}`, revokeObjectURL() {} },
    Blob,
    MediaSource: class { addSourceBuffer() { return {}; } endOfStream() {} },
    SourceBuffer: class {},
    ArrayBuffer,
    Uint8Array,
    atob,
    fetch: async () => ({ ok: false }),
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    console,
    document: { body: { appendChild() {} }, documentElement: { appendChild() {} }, createElement: () => ({ style: {}, click() {}, remove() {} }) },
    window: {
      location: { origin: 'https://gemini.google.com', href: 'https://gemini.google.com/app' },
      postMessage(msg) { posted.push(msg); },
      addEventListener(type, fn) { if (type === 'message') messageListeners.push(fn); },
    },
  };
  sandbox.SourceBuffer.prototype.appendBuffer = function () {};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/hook.js'), 'utf8'), sandbox);

  const sendCmd = (cmd) => {
    const evt = {
      source: sandbox.window,
      origin: 'https://gemini.google.com',
      data: Object.assign({ channel: 'gemini-reader-timeline:v1', source: 'ui' }, cmd),
    };
    for (const fn of messageListeners) fn(evt);
  };
  const lastState = () => [...posted].reverse().find((m) => m.type === 'STATE');

  const blobUrl = sandbox.URL.createObjectURL(new Blob([new Uint8Array([0x49, 0x44, 0x33, 4])], { type: 'audio/mpeg' }));
  const audio = new FakeHTMLMediaElement();
  audio.src = blobUrl;
  audio.currentSrc = blobUrl;
  await audio.play();
  await Promise.resolve();
  assert.equal(lastState().clipId, 1);

  // Tiny silent unlock data URL must not clobber clipId or leave clip generating.
  const unlock = new FakeHTMLMediaElement();
  unlock.src = 'data:audio/wav;base64,UklGRg==';
  unlock.currentSrc = unlock.src;
  await unlock.play();
  assert.equal(lastState().clipId, 1);

  // Stale clipId SEEK must be ignored.
  audio.currentTime = 5;
  sendCmd({ type: 'SEEK', time: 25, play: true, clipId: 999 });
  assert.equal(audio.currentTime, 5);

  // Matching clipId SEEK works normally.
  sendCmd({ type: 'SEEK', time: 18, play: true, clipId: 1 });
  assert.equal(audio.currentTime, 18);
  assert.equal(audio.paused, false);
});

await test('text-seek.js & constants.js handle Gemini Agent/Neon responses: skip Complete trace & Skill card, fix hyphens/geresh/inline code, support multi-container prose', () => {
  const styles = new WeakMap();
  const ctx = {
    globalThis: {},
    window: {
      addEventListener() {},
      removeEventListener() {},
      innerWidth: 1280,
      innerHeight: 800,
      getComputedStyle: (el) => styles.get(el) || { display: 'block', visibility: 'visible', backgroundColor: 'rgba(0, 0, 0, 0)', borderTopLeftRadius: '0px', borderTopWidth: '0px', cursor: 'text', webkitLineClamp: 'none', textOverflow: 'clip', overflow: 'visible' },
    },
    document: { addEventListener() {}, documentElement: null, body: null },
    NodeFilter: { SHOW_TEXT: 4, FILTER_SKIP: 3, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/text-seek.js'), 'utf8'), ctx);

  const { getSpokenContainers } = ctx.globalThis.__GRT;
  const { charWeight, buildSpeechMap, isAgentTraceElement, isStandaloneCardElement } = ctx.globalThis.__GRT.textSeekMath;

  // 1. Word hyphen (small-steps-prep-course) must NOT be weighted as math minus (4.2).
  assert.ok(charWeight('-', 's', false, 'l') < 0.5, 'word hyphen must be light separator');
  assert.equal(charWeight('-', '5', false, ' '), 4.2, 'standalone/leading minus must keep math weight');
  assert.equal(charWeight('−', '5', false, ' '), 4.2, 'unicode minus must keep math weight');

  // 2. Hebrew geresh / gershayim / apostrophe inside words (צ'אט, א', צה"ל) must NOT be weighted as comma pause (2.2).
  assert.ok(charWeight("'", 'א', false, 'צ') < 0.2, 'Hebrew apostrophe in צ\'אט must be minimal');
  assert.ok(charWeight('׳', ' ', false, 'א') < 0.2, 'Hebrew geresh must be minimal');
  assert.ok(charWeight('"', 'ל', false, 'ה') < 0.2, 'Hebrew gershayim in צה"ל must be minimal');
  assert.ok(charWeight('(', 'פ', false, ' ') < 1.2, 'parenthesis must be lighter than comma');
  assert.equal(charWeight('—', ' ', false, ' '), 2.2, 'em-dash must keep pause weight');

  // 3. Obfuscated Agent trace ("Complete" block with icon) is detected and skipped.
  const statusSpan = { nodeType: 1, tagName: 'SPAN', children: [], textContent: 'Complete' };
  const traceEl = {
    nodeType: 1,
    tagName: 'DIV',
    classList: { contains: () => false },
    textContent: 'עדכון סקיל ההכנה בצעדים קטנים להסבר לוח במצב מחשב Complete',
    querySelector: (sel) => (sel.includes('svg') ? {} : null),
    querySelectorAll: (sel) => (sel.includes('span') ? [statusSpan] : []),
  };
  assert.equal(isAgentTraceElement(traceEl), true, 'obfuscated Complete agent trace must be skipped');

  // Normal prose paragraph containing "Complete" must NOT be flagged as agent trace.
  const proseCompleteP = {
    nodeType: 1,
    tagName: 'P',
    classList: { contains: () => false },
    textContent: 'Complete',
    querySelector: () => ({}),
    querySelectorAll: () => [statusSpan],
  };
  assert.equal(isAgentTraceElement(proseCompleteP), false);

  // 4. Obfuscated bottom Skill card (rounded distinct surface + pointer/line-clamp) is detected and skipped.
  const parentResp = { nodeType: 1, tagName: 'MODEL-RESPONSE' };
  styles.set(parentResp, { display: 'block', visibility: 'visible', backgroundColor: 'rgb(19, 19, 20)', borderTopLeftRadius: '0px', borderTopWidth: '0px', cursor: 'text' });

  const descClamp = { nodeType: 1, tagName: 'DIV', scrollHeight: 120, clientHeight: 40 };
  styles.set(descClamp, { display: 'block', webkitLineClamp: '2', textOverflow: 'ellipsis', overflow: 'hidden' });

  const skillCardEl = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: parentResp,
    classList: { contains: () => false },
    getAttribute: () => null,
    textContent: 'small-steps-prep-course Build a brick-by-brick micro-step mini-course in clear Hebrew',
    querySelector: () => null,
    querySelectorAll: (sel) => (sel.includes('div') ? [descClamp] : []),
  };
  styles.set(skillCardEl, { display: 'flex', visibility: 'visible', backgroundColor: 'rgb(30, 31, 34)', borderTopLeftRadius: '16px', borderTopWidth: '0px', cursor: 'pointer' });
  assert.equal(isStandaloneCardElement(skillCardEl), true, 'obfuscated Skill card must be skipped');

  // Inline code pill (`small-steps-prep-course`) inside a paragraph must NOT be skipped and must be spoken at normal pace.
  const inlineCodePill = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: parentResp,
    classList: { contains: () => false },
    getAttribute: () => null,
    textContent: 'small-steps-prep-course',
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  styles.set(inlineCodePill, { display: 'inline-flex', visibility: 'visible', backgroundColor: 'rgb(43, 45, 48)', borderTopLeftRadius: '6px', borderTopWidth: '1px', borderTopColor: 'rgba(255,255,255,0.1)', cursor: 'text' });
  assert.equal(isStandaloneCardElement(inlineCodePill), false, 'inline pill must NOT be skipped as a card');

  // 5. getSpokenContainers excludes semantic agent-steps and skill-card containers, while preserving MULTIPLE prose containers.
  const semanticTrace = {
    nodeType: 1,
    tagName: 'AGENT-STEPS',
    parentElement: parentResp,
    classList: { contains: () => false },
    getAttribute: () => null,
  };
  const semanticSkill = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: parentResp,
    classList: { contains: () => false },
    getAttribute: (k) => (k === 'data-test-id' ? 'skill-card' : null),
  };
  const mdTrace = { nodeType: 1, tagName: 'DIV', parentElement: semanticTrace, classList: { contains: () => false }, getAttribute: () => null };
  const mdProse1 = { nodeType: 1, tagName: 'MESSAGE-CONTENT', parentElement: parentResp, classList: { contains: () => false }, getAttribute: () => null, contains: () => false };
  const mdProse2 = { nodeType: 1, tagName: 'MESSAGE-CONTENT', parentElement: parentResp, classList: { contains: () => false }, getAttribute: () => null, contains: () => false };
  const mdSkill = { nodeType: 1, tagName: 'DIV', parentElement: semanticSkill, classList: { contains: () => false }, getAttribute: () => null };
  parentResp.querySelectorAll = (sel) => {
    if (sel.includes('message-content')) return [mdTrace, mdProse1, mdProse2, mdSkill];
    return [];
  };
  const containers = getSpokenContainers(parentResp);
  assert.deepEqual(Array.from(containers), [mdProse1, mdProse2], 'must keep all prose containers and drop agent-steps/skill-card');

  // 6. buildSpeechMap over multiple containers skips obfuscated trace & skill card nodes and adds inline pill at normal pace.
  const tTrace = { nodeType: 3, nodeValue: 'עדכון סקיל Complete', parentElement: traceEl };
  const tProse1 = { nodeType: 3, nodeValue: 'עודכן — הוספתי את זה לסקיל ', parentElement: mdProse1 };
  const inlineCodeEl = { nodeType: 1, tagName: 'CODE', parentElement: mdProse1, textContent: 'small-steps-prep-course', classList: { contains: () => false }, getAttribute: () => null };
  styles.set(inlineCodeEl, { display: 'inline', visibility: 'visible' });
  const tCode = { nodeType: 3, nodeValue: 'small-steps-prep-course', parentElement: inlineCodeEl };
  const tProse2 = { nodeType: 3, nodeValue: 'תענה לי בזריזות בצ\'אט.', parentElement: mdProse2 };
  const tSkill = { nodeType: 3, nodeValue: 'Build a brick-by-brick micro-step mini-course', parentElement: skillCardEl };

  const nodeMap = new Map([
    [mdProse1, [tTrace, tProse1, tCode]],
    [mdProse2, [tProse2, tSkill]],
  ]);
  ctx.document.createTreeWalker = (root, _what, filter) => {
    const list = nodeMap.get(root) || [];
    let i = 0;
    return {
      nextNode() {
        while (i < list.length) {
          const n = list[i++];
          if (filter.acceptNode(n) === 1) return n;
        }
        return null;
      },
    };
  };
  traceEl.parentElement = mdProse1;
  skillCardEl.parentElement = mdProse2;
  const speechMap = buildSpeechMap([mdProse1, mdProse2]);
  assert.deepEqual(Array.from(speechMap.entries.map((e) => e.node)), [tProse1, tCode, tProse2], 'must include inline code & prose from both containers while excluding trace & skill card');
  assert.ok(speechMap.breaks.length >= 1, 'must insert block break between separate prose containers');
  const codeEntry = speechMap.entries.find((e) => e.node === tCode);
  const codeTotal = codeEntry.charOffsets[codeEntry.charOffsets.length - 1];
  // 20 Latin letters * 1.0 + 3 hyphens * 0.15 = 20.45 (not 20*0.55 + 3*4.2 = 23.6 with giant hyphen spikes).
  assert.ok(Math.abs(codeTotal - 20.45) < 0.05, `Expected inline code weight ~20.45, got ${codeTotal}`);

  // 7. Regression guards: role="log", <details>, follow-up wrappers, and <p> containers must NEVER hide the response.
  const logWrap = {
    nodeType: 1,
    tagName: 'DIV',
    classList: { contains: () => false },
    getAttribute: (k) => (k === 'role' ? 'log' : null),
    parentElement: null,
  };
  const detailsWrap = {
    nodeType: 1,
    tagName: 'DETAILS',
    classList: { contains: () => false },
    getAttribute: () => null,
    parentElement: logWrap,
  };
  const proseInsideLog = {
    nodeType: 1,
    tagName: 'MESSAGE-CONTENT',
    parentElement: detailsWrap,
    classList: { contains: () => false },
    getAttribute: () => null,
    textContent: 'שלום עולם',
  };
  const respInLog = {
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    querySelectorAll: (sel) => (sel.includes('message-content') ? [proseInsideLog] : []),
    textContent: 'שלום עולם',
  };
  assert.deepEqual(Array.from(getSpokenContainers(respInLog)), [proseInsideLog], 'role="log" and <details> must not strip prose containers');

  // Container with <p> prose must never be treated as an agent trace even if it has an icon and "Complete".
  const traceWithP = {
    nodeType: 1,
    tagName: 'DIV',
    classList: { contains: () => false },
    textContent: 'Complete answer here',
    querySelector: (sel) => (sel === 'p' || sel.includes('svg') ? {} : null),
    querySelectorAll: (sel) => (sel.includes('span') ? [statusSpan] : []),
  };
  assert.equal(isAgentTraceElement(traceWithP), false);

  // If structural heuristics ever rejected every node, buildSpeechMap must retry semantic-only.
  const onlyNode = { nodeType: 3, nodeValue: 'Fallback visible text', parentElement: skillCardEl };
  skillCardEl.parentElement = mdProse2;
  ctx.document.createTreeWalker = (_root, _what, filter) => {
    let done = false;
    return {
      nextNode() {
        if (done) return null;
        done = true;
        return filter.acceptNode(onlyNode) === 1 ? onlyNode : null;
      },
    };
  };
  const fallbackMap = buildSpeechMap([mdProse2]);
  assert.equal(fallbackMap.entries.length, 1, 'semantic fallback must recover text when structural heuristics drop everything');
  assert.equal(fallbackMap.entries[0].node, onlyNode);
});

await test('response-button.js keeps Generating pill & active response across pending waits, clipId handoffs, and hydrated Skill cards', () => {
  const listeners = new Map();
  let state = { hasClip: false };
  let respAText = 'עודכן הוספתי את זה לסקיל וגם לזיכרון כך שמעכשיו בכל פעם שאני מעלה לוח אני מלווה אותו בהסבר מילולי חי';
  const makeResp = (getText) => ({
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    isConnected: true,
    parentElement: null,
    contains: () => false,
    get textContent() { return getText(); },
    querySelectorAll: () => [],
    querySelector: () => null,
    getBoundingClientRect: () => ({ top: 100, bottom: 300, right: 900, width: 700, height: 200 }),
  });
  const respA = makeResp(() => respAText);
  const respB = makeResp(() => 'תשובה שנייה שונה לגמרי בנושא אחר');
  const listenBtnA = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Listen' : ''),
    textContent: '',
    querySelector: () => null,
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return respA;
      return null;
    },
  };
  const listenBtnB = {
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? 'Listen' : ''),
    textContent: '',
    querySelector: () => null,
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return respB;
      return null;
    },
  };
  const fakePill = {
    className: '',
    dataset: {},
    style: {},
    offsetWidth: 96,
    setAttribute() {},
    classList: {
      add(c) {
        fakePill.className = `${fakePill.className} ${c}`.trim();
      },
    },
  };
  const fakeLabel = { textContent: '' };
  const fakeIconWrap = { replaceChildren() {} };

  const ctx = {
    globalThis: {},
    URL,
    window: {
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      innerWidth: 1280,
      innerHeight: 800,
    },
    document: {
      visibilityState: 'visible',
      addEventListener() {},
      dispatchEvent() {},
      createElementNS: () => ({ setAttribute() {}, appendChild() {} }),
      querySelectorAll: (sel) => (sel === 'model-response' ? [respA, respB] : []),
      documentElement: null,
      body: null,
    },
    location: { href: 'https://gemini.google.com/app/chat-1' },
    KeyboardEvent: class {},
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout,
    clearTimeout,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/response-button.js'), 'utf8'), ctx);

  const { isSameSpokenText } = ctx.globalThis.__GRT;
  assert.equal(isSameSpokenText('Yes, Paris.', 'No, London.'), false);
  assert.equal(
    isSameSpokenText(
      respAText,
      respAText + ' Build a brick-by-brick micro-step mini-course in clear Hebrew with past exams and solutions',
    ),
    true,
  );
  assert.equal(
    isSameSpokenText(
      respAText,
      'טקסט אחר לחלוטין שנוצר מחדש אחרי לחיצה על כפתור היצירה מחדש ללא קשר לפתיחה הקודמת',
    ),
    false,
  );

  const ctrl = new ctx.globalThis.__GRT.ResponseButtonController({
    getState: () => state,
    getPrefs: () => ({ autoGenerate: false }),
    onExpectBackground() {},
    onShowPlayer() {},
  });
  ctrl.schedulePositionUpdate = () => {};
  ctrl.ensureMounted = () => true;
  ctrl.pill = fakePill;
  ctrl.label = fakeLabel;
  ctrl.iconWrap = fakeIconWrap;
  ctrl.hoveredResponseEl = respA;

  const fireClick = (target) => {
    for (const fn of listeners.get('click') || []) fn({ target });
  };

  // 1. Clicking Listen clears transient "Starting…" and shows yellow "Generating…" while waiting for clipId.
  ctrl.feedbackText = 'Starting…';
  fireClick(listenBtnA);
  ctrl.renderButton();
  assert.equal(fakeLabel.textContent, 'Generating…');
  assert.ok(fakePill.className.includes('is-generating'));

  // 2. First clipId binds respA and keeps "Generating…".
  state = { hasClip: true, clipId: 1, generating: true, paused: true, ended: false };
  ctrl.onStateUpdate(state);
  ctrl.renderButton();
  assert.equal(ctrl.getActiveResponseEl(), respA);
  assert.equal(fakeLabel.textContent, 'Generating…');

  // 3. Second clipId arriving while previous clip was still generating preserves respA binding.
  state = { hasClip: true, clipId: 2, generating: true, paused: true, ended: false };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), respA);
  ctrl.renderButton();
  assert.equal(fakeLabel.textContent, 'Generating…');

  // 4. Hydrating bottom Skill card description does NOT drop respA binding.
  respAText += ' Build a brick-by-brick micro-step mini-course in clear Hebrew with past exams and solutions';
  assert.equal(ctrl.getActiveResponseEl(), respA);

  // 5. Once finished generating, an unrelated unclicked clipId clears binding instead of sticking to respA.
  state = { hasClip: true, clipId: 2, generating: false, paused: false, ended: false };
  ctrl.onStateUpdate(state);
  state = { hasClip: true, clipId: 3, generating: false, paused: false, ended: false };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), null);

  // 6. Clicking Listen on respB shows "Generating…" on respB and binds clipId 4 to respB.
  ctrl.hoveredResponseEl = respB;
  fireClick(listenBtnB);
  ctrl.renderButton();
  assert.equal(fakeLabel.textContent, 'Generating…');
  state = { hasClip: true, clipId: 4, generating: true, paused: true, ended: false };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), respB);
});

await test('text-seek.js & constants.js allow Alt+Click while prompt box is focused, include sibling .markdown beside empty/trace message-content, and resolve Element carets', () => {
  const listeners = new Map();
  const proseNode = { nodeType: 3, nodeValue: 'עודכן — הוספתי את זה לסקיל.' };
  const pEl = { nodeType: 1, tagName: 'P', getAttribute: () => null, childNodes: [proseNode] };
  const emptyMsg = {
    nodeType: 1,
    tagName: 'MESSAGE-CONTENT',
    isConnected: true,
    textContent: '   ',
    classList: { contains: () => false },
    getAttribute: () => null,
    contains: () => false,
  };
  const siblingMd = {
    nodeType: 1,
    tagName: 'DIV',
    isConnected: true,
    textContent: proseNode.nodeValue,
    classList: { contains: (c) => c === 'markdown' },
    getAttribute: () => null,
    contains: (n) => n === siblingMd || n === pEl || n === proseNode,
  };
  const resp = {
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    isConnected: true,
    contains: (n) => n === resp || emptyMsg.contains(n) || siblingMd.contains(n),
    querySelectorAll(sel) {
      if (sel.includes('message-content')) return [emptyMsg];
      if (sel === '.markdown') return [siblingMd];
      return [];
    },
    getAttribute: () => null,
  };
  pEl.parentElement = siblingMd;
  proseNode.parentElement = pEl;
  pEl.closest = (sel) => (sel === 'model-response' ? resp : null);

  const fakeRect = { left: 100, top: 200, right: 260, bottom: 222, width: 160, height: 22 };
  let walked = false;
  const ctx = {
    globalThis: {},
    performance: { now: () => 1000 },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    window: {
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener() {},
      innerWidth: 1280,
      innerHeight: 800,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', backgroundColor: 'rgba(0,0,0,0)', borderTopLeftRadius: '0px', borderTopWidth: '0px', cursor: 'text' }),
    },
    document: {
      hidden: false,
      addEventListener() {},
      documentElement: null,
      body: null,
      elementFromPoint: () => pEl,
      // Simulate caretPositionFromPoint returning an Element node instead of a Text node.
      caretPositionFromPoint: () => ({ offsetNode: pEl, offset: 0 }),
      createTreeWalker: () => ({
        nextNode() {
          if (walked) return null;
          walked = true;
          return proseNode;
        },
      }),
      createRange: () => ({
        setStart() {},
        setEnd() {},
        getClientRects: () => [fakeRect],
      }),
    },
    NodeFilter: { SHOW_TEXT: 4, FILTER_SKIP: 3, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/text-seek.js'), 'utf8'), ctx);

  const sought = [];
  const state = {
    hasClip: true,
    clipId: 1,
    dismissed: false,
    paused: true,
    ended: false,
    durationIsFinite: true,
    duration: 109,
    liveDead: false,
    canResume: true,
  };
  const seeker = new ctx.globalThis.__GRT.TextSeeker({
    getState: () => state,
    getActiveResponseEl: () => resp,
    onSeek: (t) => sought.push(t),
    // Prompt box is focused (isEditableEventTarget === true), clicked target is prose <p> (isEditablePointerTarget === false).
    isEditableEventTarget: () => true,
    isEditablePointerTarget: () => false,
  });

  let prevented = false;
  const clickEvt = {
    button: 0,
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    clientX: 120,
    clientY: 210,
    target: pEl,
    preventDefault() { prevented = true; },
    stopPropagation() {},
  };
  for (const fn of listeners.get('click') || []) fn(clickEvt);
  assert.equal(prevented, true);
  assert.equal(sought.length, 1);
  assert.ok(seeker.resolveTargetAtPoint(120, 210, pEl)?.canJump);
});

await test('constants.js never filters Gemini STRUCTURED-CONTENT-CONTAINER with processing-state-visible / has-thoughts and prefers tight MESSAGE-CONTENT', () => {
  const ctx = {
    globalThis: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_SKIP: 3, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  const { getSpokenContainers, isNonSpokenSemanticElement } = ctx.globalThis.__GRT;

  const makeClassList = (str) => {
    const arr = str ? str.split(/\s+/).filter(Boolean) : [];
    const set = new Set(arr);
    return {
      contains: (c) => set.has(c),
      [Symbol.iterator]: () => arr[Symbol.iterator](),
    };
  };

  // Exact ancestor structure captured from Gemini Neon.
  const resp = { nodeType: 1, tagName: 'MODEL-RESPONSE', classList: makeClassList(''), getAttribute: () => null };
  const respContainer = { nodeType: 1, tagName: 'RESPONSE-CONTAINER', parentElement: resp, classList: makeClassList('reduced-bottom-padding enable-luminous-sources ng-star-inserted'), getAttribute: () => null };
  const structured = {
    nodeType: 1,
    tagName: 'STRUCTURED-CONTENT-CONTAINER',
    parentElement: respContainer,
    classList: makeClassList('model-response-text has-thoughts processing-state-visible ng-star-inserted'),
    getAttribute: () => null,
    textContent: 'trace + prose + skill card',
    contains: (n) => n === structured || n === divContainer || n === msgContent,
  };
  const divContainer = { nodeType: 1, tagName: 'DIV', parentElement: structured, classList: makeClassList('container'), getAttribute: () => null };
  const msgContent = {
    nodeType: 1,
    tagName: 'MESSAGE-CONTENT',
    parentElement: divContainer,
    classList: makeClassList('ng-star-inserted'),
    getAttribute: () => null,
    textContent: 'בכרטיס העליון של הלוח אנחנו מתחילים מהתמונה הגיאומטרית',
    contains: (n) => n === msgContent || n === md,
  };
  const md = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: msgContent,
    classList: makeClassList('markdown markdown-main-panel md-content tutor-markdown-rendering'),
    getAttribute: () => null,
    textContent: msgContent.textContent,
    contains: (n) => n === md,
  };
  const exactProcessingState = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: structured,
    classList: makeClassList('processing-state'),
    getAttribute: () => null,
  };

  assert.equal(isNonSpokenSemanticElement(structured), false, 'processing-state-visible must NOT skip STRUCTURED-CONTENT-CONTAINER');
  assert.equal(isNonSpokenSemanticElement(exactProcessingState), true, 'exact processing-state element must still be skipped');

  resp.querySelectorAll = (sel) => {
    if (sel === 'message-content') return [msgContent];
    if (sel === '.model-response-text') return [structured];
    if (sel === '.markdown') return [md];
    return [];
  };
  assert.deepEqual(Array.from(getSpokenContainers(resp)), [msgContent], 'must select tight MESSAGE-CONTENT over outer STRUCTURED-CONTENT-CONTAINER');
});

await test('text-seek.js & constants.js exclude 18k-char DIV.attachment-container.action-card / GEM-BANNER inside .markdown while preserving inline RESPONSE-ELEMENT prose', () => {
  const styles = new WeakMap();
  const makeClassList = (str) => {
    const arr = str ? str.split(/\s+/).filter(Boolean) : [];
    const set = new Set(arr);
    return {
      contains: (c) => set.has(c),
      [Symbol.iterator]: () => arr[Symbol.iterator](),
    };
  };
  const ctx = {
    globalThis: {},
    window: {
      addEventListener() {},
      removeEventListener() {},
      innerWidth: 1280,
      innerHeight: 800,
      getComputedStyle: (el) => styles.get(el) || { display: 'block', visibility: 'visible', backgroundColor: 'rgba(0,0,0,0)', borderTopLeftRadius: '0px', borderTopWidth: '0px', cursor: 'text', webkitLineClamp: 'none', textOverflow: 'clip', overflow: 'visible' },
    },
    document: { addEventListener() {}, documentElement: null, body: null },
    NodeFilter: { SHOW_TEXT: 4, FILTER_SKIP: 3, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/text-seek.js'), 'utf8'), ctx);

  const { isNonSpokenSemanticElement } = ctx.globalThis.__GRT;
  const { buildSpeechMap, mapWeightToTime, isStandaloneCardElement } = ctx.globalThis.__GRT.textSeekMath;

  const md = { nodeType: 1, tagName: 'DIV', classList: makeClassList('markdown markdown-main-panel'), getAttribute: () => null };
  const p0 = { nodeType: 1, tagName: 'P', parentElement: md, classList: makeClassList(''), getAttribute: () => null };
  const p1 = { nodeType: 1, tagName: 'P', parentElement: md, classList: makeClassList(''), getAttribute: () => null };
  const inlineRespEl = { nodeType: 1, tagName: 'RESPONSE-ELEMENT', parentElement: p1, classList: makeClassList(''), getAttribute: () => null };
  const p2 = { nodeType: 1, tagName: 'P', parentElement: md, classList: makeClassList(''), getAttribute: () => null };
  const attachCard = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: md,
    classList: makeClassList('attachment-container action-card md-has-block-component'),
    getAttribute: () => null,
  };
  const cardRespEl = { nodeType: 1, tagName: 'RESPONSE-ELEMENT', parentElement: attachCard, classList: makeClassList(''), getAttribute: () => null };
  const gemBanner = {
    nodeType: 1,
    tagName: 'GEM-BANNER',
    parentElement: cardRespEl,
    classList: makeClassList('remy-confirmation-card-v2 lm-enabled'),
    getAttribute: () => null,
  };

  assert.equal(isNonSpokenSemanticElement(attachCard), true, 'attachment-container action-card must be skipped');
  assert.equal(isNonSpokenSemanticElement(gemBanner), true, 'GEM-BANNER must be skipped');
  assert.equal(isNonSpokenSemanticElement(inlineRespEl), false, 'inline RESPONSE-ELEMENT inside prose <p> must be kept');

  const t0 = { nodeType: 3, nodeValue: 'עודכן — הוספתי את זה לסקיל וגם לזיכרון.', parentElement: p0 };
  const t1 = { nodeType: 3, nodeValue: 'לוח 01 של שלב 05:', parentElement: inlineRespEl };
  const t2 = { nodeType: 3, nodeValue: 'בכרטיס העליון של הלוח אנחנו מתחילים מהתמונה הגיאומטרית.', parentElement: p2 };
  const hugeSkillText = 'Build a brick-by-brick micro-step mini-course. '.repeat(400); // ~18,800 chars
  const tCard = { nodeType: 3, nodeValue: hugeSkillText, parentElement: gemBanner };

  const allNodes = [t0, t1, t2, tCard];
  ctx.document.createTreeWalker = (_root, _what, filter) => {
    let i = 0;
    return {
      nextNode() {
        while (i < allNodes.length) {
          const n = allNodes[i++];
          if (filter.acceptNode(n) === 1) return n;
        }
        return null;
      },
    };
  };

  const map = buildSpeechMap(md);
  assert.deepEqual(Array.from(map.entries.map((e) => e.node)), [t0, t1, t2], 'must exclude 18k-char skill card and keep all spoken paragraphs including inline RESPONSE-ELEMENT');
  const p2Entry = map.entries.find((e) => e.node === t2);
  const tAtP2 = mapWeightToTime({ targetWeight: p2Entry.startWeight, totalWeight: map.totalWeight, breaks: map.breaks, pauses: [], duration: 110, snapToOnset: true });
  // Without excluding the 18k-char card, tAtP2 would collapse to < 1s; with it excluded, it maps near ~45-65s.
  assert.ok(tAtP2 > 35 && tAtP2 < 85, `Expected realistic mid-clip timestamp for p2, got ${tAtP2}`);

  // Also verify structural clipped-card detection works on an 18k-char clamped card even with obfuscated class names.
  const clampedChild = { nodeType: 1, tagName: 'DIV', scrollHeight: 4000, clientHeight: 200 };
  styles.set(clampedChild, { display: 'block', webkitLineClamp: 'none', textOverflow: 'clip', overflow: 'hidden' });
  const obfHugeCard = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: md,
    classList: makeClassList('obf-xyz'),
    getAttribute: () => null,
    textContent: hugeSkillText,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel.includes('div') ? [clampedChild] : []),
  };
  styles.set(obfHugeCard, { display: 'block', visibility: 'visible', backgroundColor: 'rgb(30, 31, 34)', borderTopLeftRadius: '16px', borderTopWidth: '0px', cursor: 'auto' });
  assert.equal(isStandaloneCardElement(obfHugeCard), true, 'huge clamped card must be excluded even with obfuscated classes');
});

await test('hook.js saves read clips in tab cache, restores across block switches with time/duration/pauses, handles ended & MSE, and reports RESTORE_FAILED', async () => {
  const posted = [];
  const messageListeners = [];
  const createdUrls = [];
  const revokedUrls = [];
  let urlSeq = 0;
  const urlDurations = new Map();

  class FakeHTMLMediaElement {
    constructor(tag) {
      this.tagName = tag;
      this.src = '';
      this.currentSrc = '';
      this.srcObject = null;
      this.currentTime = 0;
      this.duration = NaN;
      this.paused = true;
      this.ended = false;
      this.muted = false;
      this.playbackRate = 1;
      this.preservesPitch = true;
      this.readyState = 0;
      this.networkState = 1;
      this.buffered = { length: 0, start: () => 0, end: () => 0 };
      this.seekable = { length: 0, start: () => 0, end: () => 0 };
      this._listeners = new Map();
    }
    getAttribute(k) { return k === 'src' ? (this.src || null) : null; }
    removeAttribute(k) { if (k === 'src') { this.src = ''; this.currentSrc = ''; this.readyState = 0; this.networkState = 0; } }
    addEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type) || [];
      this._listeners.set(type, list.filter((f) => f !== fn));
    }
    dispatch(type) {
      for (const fn of (this._listeners.get(type) || []).slice()) fn();
    }
    load() {
      if (this.src || this.currentSrc) {
        this.currentSrc = this.src || this.currentSrc;
        this.readyState = 4;
        const d = urlDurations.get(this.currentSrc) || this.duration || 42;
        this.duration = d;
        this.buffered = { length: 1, start: () => 0, end: () => d };
        this.seekable = { length: 1, start: () => 0, end: () => d };
        this.dispatch('loadedmetadata');
      }
    }
    querySelector() { return null; }
  }

  const playCalls = [];
  FakeHTMLMediaElement.prototype.play = function () {
    playCalls.push(this);
    this.paused = false;
    this.dispatch('play');
    return Promise.resolve();
  };
  FakeHTMLMediaElement.prototype.pause = function () {
    this.paused = true;
    this.dispatch('pause');
  };

  class FakeHTMLAudioElement extends FakeHTMLMediaElement {
    constructor() { super('AUDIO'); }
  }
  const blobByUrl = new Map();
  class FakeURL {
    static createObjectURL(obj) {
      const u = `blob:https://gemini.google.com/cache-${++urlSeq}`;
      createdUrls.push({ url: u, obj });
      blobByUrl.set(u, obj);
      if (obj && obj.type === 'audio/webm') urlDurations.set(u, 30);
      return u;
    }
    static revokeObjectURL(url) { revokedUrls.push(url); }
  }
  class FakeSourceBuffer {}
  FakeSourceBuffer.prototype.appendBuffer = function () {};
  class FakeMediaSource {
    addSourceBuffer() { return new FakeSourceBuffer(); }
    endOfStream() {}
  }
  class FakeOfflineAudioContext {
    decodeAudioData() {
      return Promise.resolve({
        duration: 42,
        numberOfChannels: 1,
        sampleRate: 1000,
        length: 6000,
        getChannelData() {
          const data = new Float32Array(6000);
          data.fill(0.5);
          // 1s silence gap at 2.0s..3.0s
          for (let i = 2000; i < 3000; i++) data[i] = 0;
          return data;
        },
      });
    }
  }

  const sandbox = {
    HTMLMediaElement: FakeHTMLMediaElement,
    HTMLAudioElement: FakeHTMLAudioElement,
    Audio: FakeHTMLAudioElement,
    URL: FakeURL,
    Blob,
    MediaSource: FakeMediaSource,
    SourceBuffer: FakeSourceBuffer,
    OfflineAudioContext: FakeOfflineAudioContext,
    ArrayBuffer,
    Uint8Array,
    Float32Array,
    atob,
    fetch: async () => ({ ok: false }),
    setTimeout: (fn, ms, ...args) => {
      const handle = setTimeout(fn, ms, ...args);
      if (ms >= 1000 && typeof handle.unref === 'function') handle.unref();
      return handle;
    },
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    console,
    document: {
      body: { appendChild() {} },
      documentElement: { appendChild() {} },
      createElement: () => ({ style: {}, click() {}, remove() {} }),
    },
    window: {
      location: { origin: 'https://gemini.google.com', href: 'https://gemini.google.com/app/chat-1' },
      postMessage(msg) { posted.push(msg); },
      addEventListener(type, fn) {
        if (type === 'message') messageListeners.push(fn);
      },
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/hook.js'), 'utf8'), sandbox);

  const sendCmd = (cmd) => {
    const evt = {
      source: sandbox.window,
      origin: 'https://gemini.google.com',
      data: Object.assign({ channel: 'gemini-reader-timeline:v1', source: 'ui' }, cmd),
    };
    for (const fn of messageListeners) fn(evt);
  };
  const lastState = () => [...posted].reverse().find((m) => m.type === 'STATE');
  const lastPauses = () => [...posted].reverse().find((m) => m.type === 'PAUSES');

  sendCmd({ type: 'PING', playbackRate: 1.25, startPaused: false });

  // 1. Play Clip A (blob URL) to 18.5s, let pause analysis finish.
  const blobA = new Blob([new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3, 4])], { type: 'audio/mpeg' });
  const urlA = sandbox.URL.createObjectURL(blobA);
  const audioA = new FakeHTMLAudioElement();
  audioA.src = urlA;
  audioA.currentSrc = urlA;
  audioA.duration = 42;
  audioA.readyState = 4;
  await audioA.play();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(lastState().audioCached, true, 'Clip A must be marked audioCached');
  const clipAId = lastState().clipId;
  assert.ok(lastPauses() && lastPauses().clipId === clipAId && lastPauses().pauses.length > 0, 'Clip A pauses decoded');
  const savedPauseCount = lastPauses().pauses.length;
  audioA.currentTime = 18.5;
  audioA.dispatch('timeupdate');

  // 2. Switch to Clip B (completed MSE stream) and let it end.
  const msB = new FakeMediaSource();
  const urlB = sandbox.URL.createObjectURL(msB);
  const sbB = msB.addSourceBuffer('audio/webm; codecs=opus');
  sbB.appendBuffer(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2]).buffer);
  const audioB = new FakeHTMLAudioElement();
  audioB.src = urlB;
  audioB.currentSrc = urlB;
  audioB.duration = 30;
  audioB.readyState = 4;
  await audioB.play();
  const clipBId = lastState().clipId;
  assert.notEqual(clipBId, clipAId);
  assert.equal(lastState().audioCached, false, 'incomplete MSE clip must not be cached yet');
  msB.endOfStream();
  await Promise.resolve();
  assert.equal(lastState().audioCached, true, 'completed MSE clip must be cached');
  audioB.currentTime = 30;
  audioB.ended = true;
  audioB.dispatch('ended');

  // Also test incomplete MSE clip is NOT cached when switching away.
  const msC = new FakeMediaSource();
  const urlC = sandbox.URL.createObjectURL(msC);
  const sbC = msC.addSourceBuffer('audio/webm; codecs=opus');
  sbC.appendBuffer(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 9]).buffer);
  const audioC = new FakeHTMLAudioElement();
  audioC.src = urlC;
  audioC.currentSrc = urlC;
  await audioC.play();
  const clipCId = lastState().clipId;
  assert.equal(lastState().audioCached, false);

  // Revoke original URLs like Gemini does after cleanup.
  sandbox.URL.revokeObjectURL(urlA);
  sandbox.URL.revokeObjectURL(urlB);

  // 3. Restore Clip A (paused) -> instant load at 18.5s with duration 42, Saved mode, cached pauses re-posted without re-decode.
  posted.length = 0;
  const playCallsBefore = playCalls.length;
  sendCmd({ type: 'RESTORE_CLIP', clipId: clipAId, show: true, play: false });
  assert.equal(lastState().clipId, clipAId);
  assert.equal(lastState().dismissed, false);
  assert.equal(lastState().paused, true);
  assert.equal(lastState().liveDead, true);
  assert.equal(lastState().isFallback, true);
  assert.equal(lastState().canResume, true);
  assert.equal(lastState().canDownload, true);
  assert.equal(lastState().audioCached, true);
  assert.equal(lastState().duration, 42);
  assert.equal(lastState().currentTime, 18.5);
  assert.equal(playCalls.length, playCallsBefore, 'paused restore must not call play()');
  assert.equal(lastPauses().clipId, clipAId);
  assert.equal(lastPauses().pauses.length, savedPauseCount, 'must re-post cached pauses immediately');

  // 4. Restore Clip B (ended MSE clip) with play:true -> restarts cleanly at 0:00 and plays immediately.
  sendCmd({ type: 'RESTORE_CLIP', clipId: clipBId, show: true, play: true });
  assert.equal(lastState().clipId, clipBId);
  assert.equal(lastState().paused, false);
  assert.equal(lastState().ended, false);
  assert.equal(lastState().currentTime, 0, 'ended clip must restart from 0:00');
  assert.equal(lastState().duration, 30);
  assert.equal(lastState().audioCached, true);

  // 5. Restoring incomplete MSE Clip C or unknown clipId emits RESTORE_FAILED.
  sendCmd({ type: 'RESTORE_CLIP', clipId: clipCId, show: true, play: false });
  const failedC = [...posted].reverse().find((m) => m.type === 'RESTORE_FAILED' && m.clipId === clipCId);
  assert.ok(failedC, 'incomplete MSE clip must report RESTORE_FAILED');

  sendCmd({ type: 'RESTORE_CLIP', clipId: 9999, show: true, play: false });
  const failedMissing = [...posted].reverse().find((m) => m.type === 'RESTORE_FAILED' && m.clipId === 9999);
  assert.ok(failedMissing, 'unknown clipId must report RESTORE_FAILED');
});

await test('response-button.js caches generated blocks per chat, restores instantly via pill & native Listen, survives chat round-trip, and handles eviction/failure', async () => {
  const listeners = new Map();
  let currentHref = 'https://gemini.google.com/app';
  let state = { hasClip: false };
  const restored = [];
  let nativeClicksA = 0;

  const makeBtn = (label, resp, onClick) => ({
    nodeType: 1,
    disabled: false,
    getAttribute: (k) => (k === 'aria-label' ? label : ''),
    textContent: '',
    querySelector: () => null,
    click() { if (onClick) onClick(); },
    closest(sel) {
      if (sel.includes('button')) return this;
      if (sel === 'model-response') return resp;
      return null;
    },
  });

  const makeResp = (text) => ({
    nodeType: 1,
    tagName: 'MODEL-RESPONSE',
    isConnected: true,
    parentElement: null,
    contains: () => false,
    textContent: text,
    querySelectorAll: () => [],
    querySelector: () => null,
    getBoundingClientRect: () => ({ top: 100, bottom: 300, right: 900, width: 700, height: 200 }),
  });

  const respA = makeResp('First cached reply with plenty of text to test exact restoration.');
  const respB = makeResp('Second reply that becomes active after the first block was read.');
  const respEmpty = makeResp('');
  const listenBtnA = makeBtn('Listen', respA, () => { nativeClicksA += 1; });
  const listenBtnB = makeBtn('Listen', respB);
  const stopBtnA = makeBtn('Stop listening', respA);

  respA.querySelectorAll = (sel) => (sel.includes('button') ? [listenBtnA] : []);
  respB.querySelectorAll = (sel) => (sel.includes('button') ? [listenBtnB] : []);
  let currentResponses = [respA, respB];

  const fakePill = {
    className: '',
    dataset: {},
    style: {},
    offsetWidth: 110,
    setAttribute() {},
    classList: {
      add(c) { fakePill.className = `${fakePill.className} ${c}`.trim(); },
    },
  };
  const fakeLabel = { textContent: '' };
  const fakeIconWrap = { replaceChildren() {} };

  const ctx = {
    globalThis: {},
    URL,
    window: {
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      innerWidth: 1280,
      innerHeight: 800,
    },
    document: {
      visibilityState: 'visible',
      addEventListener() {},
      dispatchEvent() {},
      createElementNS: () => ({ setAttribute() {}, appendChild() {} }),
      querySelectorAll: (sel) => (sel === 'model-response' ? currentResponses : []),
      documentElement: null,
      body: null,
    },
    location: { get href() { return currentHref; } },
    KeyboardEvent: class {},
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout,
    clearTimeout,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/constants.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/response-button.js'), 'utf8'), ctx);

  let startPaused = true;
  const ctrl = new ctx.globalThis.__GRT.ResponseButtonController({
    getState: () => state,
    getPrefs: () => ({ autoGenerate: false, startPaused }),
    onExpectBackground() {},
    onShowPlayer() {},
    onRestoreClip: (clipId, opts) => restored.push({ clipId, opts }),
  });
  ctrl.schedulePositionUpdate = () => {};
  ctrl.ensureMounted = () => true;
  ctrl.pill = fakePill;
  ctrl.label = fakeLabel;
  ctrl.iconWrap = fakeIconWrap;

  const fireClick = (target) => {
    let prevented = false;
    let stopped = false;
    const evt = {
      target,
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
      stopImmediatePropagation() { stopped = true; },
    };
    for (const fn of listeners.get('click') || []) fn(evt);
    return { prevented, stopped };
  };

  // 1. Generate & cache respA on /app, then transition to /app/chat-1 (must migrate cache key).
  fireClick(listenBtnA);
  state = { hasClip: true, clipId: 1, generating: false, paused: true, ended: false, durationIsFinite: true, duration: 75, audioCached: true };
  ctrl.onStateUpdate(state);
  currentHref = 'https://gemini.google.com/app/chat-1';
  ctrl.tick();

  // 2. Switch to respB (clipId 2). respA pill must stay green "Open player · 1:15".
  fireClick(listenBtnB);
  state = { hasClip: true, clipId: 2, generating: false, paused: false, ended: false, durationIsFinite: true, duration: 20, audioCached: true };
  ctrl.onStateUpdate(state);
  ctrl.hoveredResponseEl = respA;
  ctrl.renderButton();
  assert.equal(fakeLabel.textContent, 'Open player · 1:15');
  assert.ok(fakePill.className.includes('is-ready'));
  assert.equal(ctrl.getCachedEntry(respEmpty), null, 'empty text block must never match cache');

  // 3. Click floating pill on cached respA -> restores clipId 1 immediately without clicking native Listen.
  await ctrl.handlePillClick();
  assert.equal(restored.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(restored[0])), { clipId: 1, opts: { show: true, play: false } });
  assert.equal(nativeClicksA, 0, 'must not trigger native Listen regeneration on cached block');
  // While RESTORE_CLIP is in flight, pill must not flash amber "Generating…".
  ctrl.renderButton();
  assert.equal(fakeLabel.textContent, 'Open player · 1:15');
  // Stale tick for clipId 2 must not drop pendingRestore.
  ctrl.onStateUpdate(state);
  state = { hasClip: true, clipId: 1, generating: false, paused: true, ended: false, durationIsFinite: true, duration: 75, liveDead: true, isFallback: true, audioCached: true };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), respA);

  // 4. Switch back to cached respB (intercepted with startPaused=true), then click native Listen button on respA (startPaused=false).
  const resB = fireClick(listenBtnB);
  assert.equal(resB.prevented, true, 'cached respB native Listen must also restore from cache');
  assert.deepEqual(JSON.parse(JSON.stringify(restored[1])), { clipId: 2, opts: { show: true, play: false } });
  state = { hasClip: true, clipId: 2, generating: false, paused: false, ended: false, durationIsFinite: true, duration: 20, audioCached: true };
  ctrl.onStateUpdate(state);
  startPaused = false;
  const interceptRes = fireClick(listenBtnA);
  assert.equal(interceptRes.prevented, true);
  assert.equal(interceptRes.stopped, true);
  assert.deepEqual(JSON.parse(JSON.stringify(restored[2])), { clipId: 1, opts: { show: true, play: true } });
  // Must NOT intercept Stop/Pause buttons.
  const stopRes = fireClick(stopBtnA);
  assert.equal(stopRes.prevented, false);

  // 5. Complete pending restore for clipId 1, then switch to /app/chat-2 and back to /app/chat-1 with a brand-new DOM node (same clipId 1!).
  state = { hasClip: true, clipId: 1, generating: false, paused: false, ended: false, durationIsFinite: true, duration: 75, liveDead: true, audioCached: true };
  ctrl.onStateUpdate(state);
  currentHref = 'https://gemini.google.com/app/chat-2';
  ctrl.tick();
  assert.equal(ctrl.getActiveResponseEl(), null);
  const respA2 = makeResp(respA.textContent);
  respA2.querySelectorAll = (sel) => (sel.includes('button') ? [makeBtn('Listen', respA2, () => { nativeClicksA += 1; })] : []);
  currentHref = 'https://gemini.google.com/app/chat-1';
  currentResponses = [respA2];
  ctrl.tick();
  ctrl.hoveredResponseEl = respA2;
  ctrl.renderButton();
  assert.equal(fakeLabel.textContent, 'Open player · 1:15', 'cache must survive SPA chat switch & back');
  await ctrl.handlePillClick();
  assert.equal(restored.length, 4);
  // Same clipId 1 returning from hook.js must STILL bind respA2!
  state = { hasClip: true, clipId: 1, generating: false, paused: true, ended: false, durationIsFinite: true, duration: 75, liveDead: true, audioCached: true };
  ctrl.onStateUpdate(state);
  assert.equal(ctrl.getActiveResponseEl(), respA2);

  // 6. RESTORE_FAILED removes stale cache entry and falls back to native Listen once.
  const respA3 = makeResp(respA.textContent);
  const fallbackListenBtn = makeBtn('Listen', respA3, () => { nativeClicksA += 1; });
  respA3.querySelectorAll = (sel) => (sel.includes('button') ? [fallbackListenBtn] : []);
  currentResponses = [respA3];
  ctrl.clearActiveAudio();
  ctrl.hoveredResponseEl = respA3;
  ctrl.renderButton();
  await ctrl.handlePillClick();
  ctrl.onRestoreFailed(1);
  await Promise.resolve();
  assert.equal(nativeClicksA, 1, 'RESTORE_FAILED must fall back to native Listen');
  assert.equal(ctrl.getCachedEntry(respA3), null, 'failed clipId must be removed from cache');

  // 7. CACHE_EVICTED clears both cachedEntries and cachedByEl.
  state = { hasClip: true, clipId: 2, generating: false, paused: true, ended: false, durationIsFinite: true, duration: 20, audioCached: true };
  ctrl.onStateUpdate({ hasClip: true, clipId: 2, generating: false, paused: true, ended: false, durationIsFinite: true, duration: 20, audioCached: true });
  ctrl.removeCachedClipIds([2]);
  assert.equal(ctrl.getCachedEntry(respB), null);
});

console.log(`\nAll ${passed} checks passed.`);
