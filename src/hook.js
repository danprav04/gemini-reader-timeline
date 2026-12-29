/*
 * Gemini Reader Timeline — MAIN-world audio capture hook.
 * Runs at document_start strictly on https://gemini.google.com/*.
 * Zero dependencies, zero globals leaked to page scripts beyond a non-enumerable guard flag.
 */
(function () {
  'use strict';

  const GUARD_KEY = '__grtHookInstalledV1';
  if (globalThis[GUARD_KEY]) return;
  try {
    Object.defineProperty(globalThis, GUARD_KEY, {
      value: true,
      enumerable: false,
      writable: false,
      configurable: false,
    });
  } catch {
    return;
  }

  const CHANNEL = 'gemini-reader-timeline:v1';
  const SOURCE_HOOK = 'hook';
  const SOURCE_UI = 'ui';

  const MAX_BLOB_ENTRIES = 16;
  const MAX_BLOB_BYTES = 40 * 1024 * 1024; // 40 MB single-blob cap
  const MAX_BLOB_CACHE_BYTES = 64 * 1024 * 1024; // 64 MB total LRU cap
  const MAX_MSE_ENTRIES = 8;
  const MAX_MSE_BYTES = 64 * 1024 * 1024; // 64 MB per MediaSource stream
  const MAX_MSE_CACHE_BYTES = 96 * 1024 * 1024; // 96 MB total across all MSE streams
  const MAX_SAVED_CLIPS = 100;
  const MAX_SAVED_CACHE_BYTES = 256 * 1024 * 1024; // 256 MB tab-scoped audio cache cap
  const MAX_PAUSE_ANALYZE_BYTES = 12 * 1024 * 1024; // 12 MB cap for local pause detection
  const TICK_INTERVAL_MS = 180;
  const TINY_UNLOCK_DATA_URL_BYTES = 256;

  // Save native references before anything else on the page can touch them.
  const origPlay = HTMLMediaElement.prototype.play;
  const origPause = HTMLMediaElement.prototype.pause;
  const origLoad = HTMLMediaElement.prototype.load;
  const origCreateObjectURL = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
    ? URL.createObjectURL
    : null;
  const origRevokeObjectURL = typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
    ? URL.revokeObjectURL
    : null;
  const origAddSourceBuffer = typeof MediaSource !== 'undefined' && MediaSource.prototype && typeof MediaSource.prototype.addSourceBuffer === 'function'
    ? MediaSource.prototype.addSourceBuffer
    : null;
  const origEndOfStream = typeof MediaSource !== 'undefined' && MediaSource.prototype && typeof MediaSource.prototype.endOfStream === 'function'
    ? MediaSource.prototype.endOfStream
    : null;
  const origAppendBuffer = typeof SourceBuffer !== 'undefined' && SourceBuffer.prototype && typeof SourceBuffer.prototype.appendBuffer === 'function'
    ? SourceBuffer.prototype.appendBuffer
    : null;

  const internalElements = new WeakSet();
  const blobCache = new Map(); // blobUrl -> { blob, mimeType, size, createdAt }
  const mseByInstance = new WeakMap(); // MediaSource -> record
  const mseByUrl = new Map(); // blobUrl -> record
  const mseBySourceBuffer = new WeakMap(); // SourceBuffer -> record
  const savedClips = new Map(); // clipId -> tab-scoped saved audio snapshot (LRU)

  let preferredRate = 1;
  let startPausedPref = true;
  let expectBackgroundUntilMs = 0;
  let clipSeq = 0;
  let activeClip = null;
  let tickTimer = null;
  let mseEmitTimer = null;

  function isAudioElement(el) {
    if (!el || typeof el !== 'object') return false;
    if (internalElements.has(el)) return false;
    if (typeof HTMLAudioElement !== 'undefined' && el instanceof HTMLAudioElement) return true;
    return typeof el.tagName === 'string' && el.tagName.toUpperCase() === 'AUDIO';
  }

  function shouldCacheBlob(blob) {
    if (!(blob instanceof Blob)) return false;
    if (blob.size <= 0 || blob.size > MAX_BLOB_BYTES) return false;
    const mime = (blob.type || '').toLowerCase();
    if (!mime) return true;
    if (mime.startsWith('audio/')) return true;
    if (mime === 'application/octet-stream' || mime === 'binary/octet-stream') return true;
    if (mime.startsWith('video/webm') || mime === 'application/ogg') return true;
    // Skip clearly non-audio assets so uploaded images/PDFs/videos never consume cache.
    if (
      mime.startsWith('image/') ||
      mime.startsWith('text/') ||
      mime.startsWith('font/') ||
      mime.startsWith('video/') ||
      mime.includes('javascript') ||
      mime.includes('json') ||
      mime.includes('pdf') ||
      mime.includes('wasm') ||
      mime.includes('xml') ||
      mime.includes('html') ||
      mime.includes('css') ||
      mime.includes('csv') ||
      mime.includes('svg') ||
      mime.includes('zip') ||
      mime.includes('gzip') ||
      mime.includes('tar') ||
      mime.includes('rar') ||
      mime.includes('msword') ||
      mime.includes('officedocument') ||
      mime.includes('spreadsheet') ||
      mime.includes('presentation')
    ) {
      return false;
    }
    return true;
  }

  function isAudioMseMime(mime) {
    const lower = String(mime || '').trim().toLowerCase();
    if (!lower) return true;
    if (lower.startsWith('audio/')) return true;
    if (lower.startsWith('video/webm')) return false;
    if (lower.startsWith('video/')) return false;
    return false;
  }

  function stripCodecParams(mime) {
    return String(mime || '').split(';')[0].trim().toLowerCase();
  }

  function getTotalCachedBlobBytes() {
    let total = 0;
    for (const entry of blobCache.values()) {
      total += entry.size;
    }
    return total;
  }

  function evictBlobCache() {
    const pinnedSrc = activeClip ? activeClip.liveSrc : null;
    while (blobCache.size > MAX_BLOB_ENTRIES || getTotalCachedBlobBytes() > MAX_BLOB_CACHE_BYTES) {
      let evictKey = null;
      for (const key of blobCache.keys()) {
        if (key !== pinnedSrc) {
          evictKey = key;
          break;
        }
      }
      if (!evictKey) break;
      blobCache.delete(evictKey);
    }
  }

  function getTotalCachedMseBytes() {
    let total = 0;
    for (const record of mseByUrl.values()) {
      total += record.totalBytes || 0;
    }
    return total;
  }

  function evictMseCache() {
    const pinnedSrc = activeClip ? activeClip.liveSrc : null;
    while (mseByUrl.size > MAX_MSE_ENTRIES || getTotalCachedMseBytes() > MAX_MSE_CACHE_BYTES) {
      let evictKey = null;
      for (const key of mseByUrl.keys()) {
        if (key !== pinnedSrc) {
          evictKey = key;
          break;
        }
      }
      if (!evictKey) break;
      mseByUrl.delete(evictKey);
    }
  }

  function hasExplicitSource(media) {
    if (!media) return false;
    if (media.srcObject) return true;
    if (typeof media.getAttribute === 'function') {
      const attr = media.getAttribute('src');
      if (typeof attr === 'string' && attr.trim().length > 0) return true;
    } else if (typeof media.src === 'string' && media.src.trim().length > 0) {
      return true;
    }
    try {
      const sourceEl = media.querySelector && media.querySelector('source[src]');
      if (sourceEl) {
        const sAttr = typeof sourceEl.getAttribute === 'function' ? sourceEl.getAttribute('src') : sourceEl.src;
        if (typeof sAttr === 'string' && sAttr.trim().length > 0) return true;
      }
    } catch {
      // Ignore query failures.
    }
    return false;
  }

  function getMediaSrc(media) {
    if (!media) return '';
    // If src attribute was explicitly cleared (e.g. audio.src = '' or removeAttribute('src')),
    // treat source as empty even if currentSrc is momentarily stale or media.src resolves to page URL.
    if (!hasExplicitSource(media)) return '';
    if (typeof media.currentSrc === 'string' && media.currentSrc) return media.currentSrc;
    if (typeof media.src === 'string' && media.src) return media.src;
    try {
      const sourceEl = media.querySelector && media.querySelector('source[src]');
      if (sourceEl && sourceEl.src) return sourceEl.src;
    } catch {
      // Ignore query failures on unusual hosts.
    }
    return '';
  }

  function dataUrlToBlob(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUrl.slice(5, commaIdx);
    const body = dataUrl.slice(commaIdx + 1);
    const isBase64 = /;base64/i.test(header);
    const mime = stripCodecParams(header.replace(/;base64/gi, '')) || 'audio/mpeg';
    try {
      if (isBase64) {
        const binary = atob(body.replace(/\s+/g, ''));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        return new Blob([bytes], { type: mime });
      }
      const decoded = decodeURIComponent(body);
      return new Blob([decoded], { type: mime });
    } catch {
      return null;
    }
  }

  function applyRateAndPitch(media, rate) {
    if (!media) return;
    const target = Number.isFinite(rate) && rate >= 0.25 && rate <= 4 ? rate : 1;
    try {
      if (Math.abs(media.playbackRate - target) > 0.001) {
        media.playbackRate = target;
      }
    } catch {
      // Ignore if media rejects playbackRate momentarily.
    }
    try {
      if ('preservesPitch' in media) {
        media.preservesPitch = true;
      } else if ('webkitPreservesPitch' in media) {
        media.webkitPreservesPitch = true;
      }
    } catch {
      // Ignore unsupported property writes.
    }
  }

  function readTimeRanges(ranges) {
    const out = [];
    if (!ranges || typeof ranges.length !== 'number') return out;
    for (let i = 0; i < ranges.length; i++) {
      try {
        const start = ranges.start(i);
        const end = ranges.end(i);
        if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
          out.push([start, end]);
        }
      } catch {
        break;
      }
    }
    return out;
  }

  function getMaxRangeEnd(ranges) {
    let maxEnd = 0;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges[i][1] > maxEnd) maxEnd = ranges[i][1];
    }
    return maxEnd;
  }

  function getMinRangeStart(ranges) {
    if (ranges.length === 0) return 0;
    let minStart = ranges[0][0];
    for (let i = 1; i < ranges.length; i++) {
      if (ranges[i][0] < minStart) minStart = ranges[i][0];
    }
    return minStart;
  }

  function getActiveMedia(clip) {
    if (!clip) return null;
    if (clip.usingFallback && clip.fallbackAudio) return clip.fallbackAudio;
    if (!clip.liveDead && clip.liveAudio) return clip.liveAudio;
    if (clip.fallbackAudio) return clip.fallbackAudio;
    return null;
  }

  function hasDownloadableSource(clip) {
    if (!clip) return false;
    if (clip.fallbackBlob && clip.fallbackBlob.size > 0) return true;
    if (clip.mseRecord && clip.mseRecord.chunks.length > 0 && clip.mseRecord.totalBytes > 0) return true;
    if (clip.remoteUrl) return true;
    return false;
  }

  function hasFallbackPlaybackSource(clip) {
    if (!clip) return false;
    if (clip.fallbackUrl) return true;
    if (clip.fallbackBlob && clip.fallbackBlob.size > 0) return true;
    if (clip.mseRecord && clip.mseRecord.chunks.length > 0 && clip.mseRecord.totalBytes > 0) return true;
    if (clip.remoteUrl) return true;
    return false;
  }

  function getTotalSavedClipBytes() {
    let total = 0;
    for (const entry of savedClips.values()) {
      total += entry.size || 0;
    }
    return total;
  }

  function evictSavedClips() {
    const pinnedId = activeClip ? activeClip.id : null;
    const evictedIds = [];
    while (savedClips.size > MAX_SAVED_CLIPS || getTotalSavedClipBytes() > MAX_SAVED_CACHE_BYTES) {
      let evictKey = null;
      for (const key of savedClips.keys()) {
        if (key !== pinnedId) {
          evictKey = key;
          break;
        }
      }
      if (evictKey === null) break;
      savedClips.delete(evictKey);
      evictedIds.push(evictKey);
    }
    if (evictedIds.length > 0) {
      postToUi({
        type: 'CACHE_EVICTED',
        source: SOURCE_HOOK,
        channel: CHANNEL,
        clipIds: evictedIds,
      });
    }
  }

  function ensureFallbackBlob(clip) {
    if (!clip) return null;
    if (clip.mseRecord && clip.mseRecord.chunks.length > 0 && clip.mseRecord.totalBytes > 0) {
      if (clip.fallbackBlobDirty || !clip.fallbackBlob) {
        const baseMime = stripCodecParams(clip.mseRecord.mimeType) || stripCodecParams(clip.mimeType) || 'audio/mpeg';
        const assembled = new Blob(clip.mseRecord.chunks, { type: baseMime });
        if (clip.fallbackUrl && origRevokeObjectURL) {
          try {
            origRevokeObjectURL.call(URL, clip.fallbackUrl);
          } catch {
            // Ignore revoke failures.
          }
          clip.fallbackUrl = null;
        }
        clip.fallbackBlob = assembled;
        clip.mimeType = baseMime;
        clip.fallbackBlobDirty = false;
      }
      return clip.fallbackBlob;
    }
    return clip.fallbackBlob && clip.fallbackBlob.size > 0 ? clip.fallbackBlob : null;
  }

  function ensureFallbackUrl(clip) {
    if (!clip || !origCreateObjectURL) return clip ? clip.remoteUrl : null;
    const blob = ensureFallbackBlob(clip);
    if (blob && blob.size > 0) {
      if (!clip.fallbackUrl) {
        clip.fallbackUrl = origCreateObjectURL.call(URL, blob);
      }
      return clip.fallbackUrl;
    }
    return clip.remoteUrl || null;
  }

  function getCacheableBlob(clip) {
    if (!clip || clip.isMediaStream) return null;
    if (clip.mseRecord) {
      const rec = clip.mseRecord;
      if (rec.truncated || rec.chunks.length === 0 || rec.totalBytes <= 0) return null;
      const bufferedAll = (
        Number.isFinite(clip.lastDuration) &&
        clip.lastDuration > 0 &&
        getMaxRangeEnd(clip.lastBuffered || []) >= clip.lastDuration - 0.5
      );
      if (!rec.complete && !bufferedAll) return null;
      return ensureFallbackBlob(clip);
    }
    const blob = clip.fallbackBlob;
    if (!blob || blob.size <= 0) return null;
    if (clip.liveSrc && clip.liveSrc.startsWith('data:') && blob.size < TINY_UNLOCK_DATA_URL_BYTES) {
      return null;
    }
    return blob;
  }

  function saveClipSnapshot(clip) {
    const blob = getCacheableBlob(clip);
    if (!blob || blob.size > MAX_SAVED_CACHE_BYTES) return false;

    const prev = savedClips.get(clip.id);
    const duration = Number.isFinite(clip.lastDuration) && clip.lastDuration > 0
      ? clip.lastDuration
      : (prev ? prev.duration : null);
    const mimeType = clip.mimeType || blob.type || (prev ? prev.mimeType : '');
    const pauses = Array.isArray(clip.pauses) && clip.pauses.length > 0
      ? clip.pauses
      : (prev ? prev.pauses : []);
    const pausesDuration = clip.pausesDuration || (prev ? prev.pausesDuration : null);
    const pausesAnalyzedBlobSize = clip.pausesAnalyzedBlobSize || (prev ? prev.pausesAnalyzedBlobSize : 0);
    let lastTime = Number.isFinite(clip.lastTime) && clip.lastTime >= 0
      ? clip.lastTime
      : (prev ? prev.lastTime : 0);
    if (Number.isFinite(duration) && duration > 0) {
      lastTime = Math.min(lastTime, duration);
    }

    const entry = {
      clipId: clip.id,
      blob,
      mimeType,
      size: blob.size,
      duration,
      lastTime,
      ended: Boolean(clip.ended),
      pauses,
      pausesDuration,
      pausesAnalyzedBlobSize,
      savedAt: Date.now(),
    };
    savedClips.delete(clip.id);
    savedClips.set(clip.id, entry);
    evictSavedClips();
    return true;
  }

  function snapshotFromMedia(clip, media) {
    if (!clip || !media) return;
    const isLive = media === clip.liveAudio;
    const srcNow = getMediaSrc(media);

    // If Gemini wiped src or reset the live element, never overwrite preserved timing with 0/NaN.
    if (isLive && (clip.liveDead || (!srcNow && !media.srcObject) || (media.readyState === 0 && media.networkState === 0))) {
      clip.liveDead = true;
      return;
    }

    if (clip.silentPreload) {
      // Keep UI paused at 0:00 while audio generates silently in the background.
      const dPre = media.duration;
      if (Number.isFinite(dPre) && dPre > 0) {
        clip.lastDuration = dPre;
      } else if (dPre === Infinity && (!Number.isFinite(clip.lastDuration) || clip.lastDuration <= 0)) {
        clip.lastDuration = Infinity;
      }
      const bufPre = readTimeRanges(media.buffered);
      const seekPre = readTimeRanges(media.seekable);
      if (bufPre.length > 0) clip.lastBuffered = bufPre;
      if (seekPre.length > 0) clip.lastSeekable = seekPre;
      clip.paused = true;
      clip.ended = false;
      return;
    }

    const t = media.currentTime;
    // Ignore spurious 0 reset when a live element reports readyState 0 while we already tracked playback,
    // or while a restored/fallback element is still waiting for metadata to apply pendingFallbackSeek.
    if (
      Number.isFinite(t) &&
      t >= 0 &&
      !(isLive && t === 0 && media.readyState === 0 && clip.lastTime > 0.05) &&
      !(!isLive && clip.pendingFallbackSeek !== null)
    ) {
      clip.lastTime = t;
    }

    const d = media.duration;
    if (Number.isFinite(d) && d > 0) {
      clip.lastDuration = d;
    } else if (d === Infinity) {
      if (!Number.isFinite(clip.lastDuration) || clip.lastDuration <= 0) {
        clip.lastDuration = Infinity;
      }
    }

    const buffered = readTimeRanges(media.buffered);
    const seekable = readTimeRanges(media.seekable);
    if (buffered.length > 0 || (isLive && !clip.liveDead)) {
      clip.lastBuffered = buffered;
    }
    if (seekable.length > 0 || (isLive && !clip.liveDead)) {
      clip.lastSeekable = seekable;
    }

    clip.paused = Boolean(media.paused);
    clip.ended = Boolean(media.ended);
  }

  function buildStatePayload(reason) {
    if (!activeClip) {
      return {
        type: 'STATE',
        source: SOURCE_HOOK,
        channel: CHANNEL,
        reason: reason || 'empty',
        hasClip: false,
        playbackRate: preferredRate,
      };
    }

    const media = getActiveMedia(activeClip);
    const duration = activeClip.lastDuration;
    const hasFiniteDuration = Number.isFinite(duration) && duration > 0;
    const seekable = activeClip.lastSeekable || [];
    const buffered = activeClip.lastBuffered || [];
    const seekableEnd = getMaxRangeEnd(seekable);
    const seekableStart = getMinRangeStart(seekable);
    const isStream = !hasFiniteDuration && (duration === Infinity || Boolean(activeClip.mseRecord && !activeClip.mseRecord.complete) || seekableEnd > 0);
    const isLiveStreamObject = Boolean(activeClip.isMediaStream);

    let canSeek = false;
    if (!isLiveStreamObject) {
      if (hasFiniteDuration) {
        canSeek = true;
      } else if (seekable.length > 0 && seekableEnd > seekableStart) {
        canSeek = true;
      } else if (hasFallbackPlaybackSource(activeClip) && activeClip.lastTime > 0 && seekableEnd > 0) {
        canSeek = true;
      }
    }

    return {
      type: 'STATE',
      source: SOURCE_HOOK,
      channel: CHANNEL,
      reason: reason || 'update',
      hasClip: true,
      clipId: activeClip.id,
      dismissed: activeClip.dismissed,
      currentTime: Number.isFinite(activeClip.lastTime) ? activeClip.lastTime : 0,
      duration: hasFiniteDuration ? duration : null,
      durationIsFinite: hasFiniteDuration,
      durationIsInfinity: duration === Infinity,
      isStream,
      paused: activeClip.paused,
      ended: activeClip.ended,
      generating: Boolean(activeClip.silentPreload),
      backgroundOnly: Boolean(activeClip.backgroundOnly),
      startPaused: startPausedPref,
      seeking: Boolean(media && media.seeking),
      playbackRate: preferredRate,
      buffered,
      seekable,
      seekableStart,
      seekableEnd,
      canSeek,
      canDownload: hasDownloadableSource(activeClip),
      canResume: !activeClip.liveDead || hasFallbackPlaybackSource(activeClip),
      audioCached: savedClips.has(activeClip.id),
      isFallback: activeClip.usingFallback || (activeClip.liveDead && hasFallbackPlaybackSource(activeClip)),
      liveDead: activeClip.liveDead,
      mimeType: activeClip.mimeType || '',
    };
  }

  function postToUi(payload) {
    try {
      window.postMessage(payload, window.location.origin === 'null' ? '*' : window.location.origin);
    } catch {
      try {
        window.postMessage(payload, '*');
      } catch {
        // Ignore cross-origin posting edge cases.
      }
    }
  }

  function emitState(reason) {
    postToUi(buildStatePayload(reason));
  }

  function stopTick() {
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function syncTick() {
    if (activeClip && !activeClip.paused && !activeClip.dismissed && !(activeClip.liveDead && !activeClip.usingFallback)) {
      if (tickTimer === null) {
        tickTimer = setInterval(() => {
          if (!activeClip || activeClip.paused || activeClip.dismissed || (activeClip.liveDead && !activeClip.usingFallback)) {
            stopTick();
            return;
          }
          const media = getActiveMedia(activeClip);
          if (media) {
            snapshotFromMedia(activeClip, media);
          }
          emitState('tick');
        }, TICK_INTERVAL_MS);
      }
    } else {
      stopTick();
    }
  }

  function scheduleMseEmit() {
    if (mseEmitTimer !== null) return;
    mseEmitTimer = setTimeout(() => {
      mseEmitTimer = null;
      if (activeClip) emitState('mse-chunk');
    }, 250);
  }

  function detachListeners(media, bindings) {
    if (!media || !bindings) return;
    for (const [evt, fn] of bindings) {
      try {
        media.removeEventListener(evt, fn);
      } catch {
        // Ignore detached element cleanup errors.
      }
    }
  }

  function canFinalizeStartPause(clip, media) {
    if (!clip || !clip.pendingStartPause || clip.playPromisePending) return false;
    if (clip.mseRecord) return Boolean(clip.mseRecord.complete);
    if (clip.fallbackBlob && clip.fallbackBlob.size > 0) return true;
    if (media && Number.isFinite(media.duration) && media.duration > 0) {
      const buffered = readTimeRanges(media.buffered);
      if (getMaxRangeEnd(buffered) >= media.duration - 0.25) return true;
    }
    return false;
  }

  function restoreMuted(clip) {
    if (!clip) return;
    if (clip.liveAudio && clip.mutedForPreload) {
      try {
        clip.liveAudio.muted = Boolean(clip.origMuted);
      } catch {
        // Ignore muted restore failures.
      }
      clip.mutedForPreload = false;
    }
  }

  function finalizeStartPause(clip, reason) {
    if (!clip || activeClip !== clip || !clip.pendingStartPause) return;
    const media = clip.liveAudio;
    clip.pendingStartPause = false;
    clip.silentPreload = false;
    if (media && !clip.liveDead) {
      try {
        origPause.call(media);
      } catch {
        // Ignore pause failures.
      }
      try {
        media.currentTime = 0;
      } catch {
        // Ignore seek failures before metadata.
      }
    }
    restoreMuted(clip);
    clip.lastTime = 0;
    clip.paused = true;
    clip.ended = false;
    saveClipSnapshot(clip);
    syncTick();
    emitState(reason || 'start-paused-ready');
  }

  function cleanupClip(clip) {
    if (!clip) return;
    stopTick();
    restoreMuted(clip);
    if (clip.liveAudio && clip.liveBindings) {
      detachListeners(clip.liveAudio, clip.liveBindings);
    }
    if (clip.fallbackAudio) {
      try {
        origPause.call(clip.fallbackAudio);
      } catch {
        // Ignore pause errors.
      }
      if (clip.fallbackBindings) {
        detachListeners(clip.fallbackAudio, clip.fallbackBindings);
      }
      try {
        clip.fallbackAudio.removeAttribute('src');
        clip.fallbackAudio.load();
      } catch {
        // Ignore teardown errors.
      }
    }
    if (clip.fallbackUrl && origRevokeObjectURL) {
      try {
        origRevokeObjectURL.call(URL, clip.fallbackUrl);
      } catch {
        // Ignore revoke errors.
      }
    }
    clip.liveBindings = null;
    clip.fallbackBindings = null;
    clip.fallbackAudio = null;
    clip.fallbackUrl = null;
    clip.fallbackBlob = null;
  }

  function attachClipListeners(clip, media, isFallback) {
    const bindings = [];
    const on = (evt, handler) => {
      media.addEventListener(evt, handler);
      bindings.push([evt, handler]);
    };

    const isCurrentActiveSource = () => {
      if (activeClip !== clip) return false;
      return isFallback ? clip.usingFallback : !clip.usingFallback;
    };

    on('play', () => {
      if (activeClip !== clip) return;
      if (!isFallback && clip.usingFallback) {
        // Gemini restarted playback on its own live element — switch cleanly back to live.
        if (clip.fallbackAudio) {
          try { origPause.call(clip.fallbackAudio); } catch { /* ignore */ }
        }
        clip.usingFallback = false;
        clip.liveDead = false;
      }
      applyRateAndPitch(media, preferredRate);
      if (!isFallback && clip.silentPreload) {
        clip.paused = true;
        clip.ended = false;
        snapshotFromMedia(clip, media);
        emitState('generating');
        if (canFinalizeStartPause(clip, media)) {
          finalizeStartPause(clip, 'start-paused-ready');
        }
        return;
      }
      clip.paused = false;
      clip.ended = false;
      clip.dismissed = false;
      clip.backgroundOnly = false;
      snapshotFromMedia(clip, media);
      syncTick();
      emitState('play');
    });

    on('playing', () => {
      if (!isCurrentActiveSource()) return;
      applyRateAndPitch(media, preferredRate);
      if (!isFallback && clip.silentPreload) {
        clip.paused = true;
        clip.ended = false;
        snapshotFromMedia(clip, media);
        if (canFinalizeStartPause(clip, media)) {
          finalizeStartPause(clip, 'start-paused-ready');
        } else {
          emitState('generating');
        }
        return;
      }
      clip.paused = false;
      clip.ended = false;
      snapshotFromMedia(clip, media);
      syncTick();
      emitState('playing');
    });

    on('pause', () => {
      if (!isCurrentActiveSource()) return;
      snapshotFromMedia(clip, media);
      clip.paused = true;
      saveClipSnapshot(clip);
      syncTick();
      emitState('pause');
    });

    on('ended', () => {
      if (!isCurrentActiveSource()) return;
      if (!isFallback && clip.silentPreload) {
        finalizeStartPause(clip, 'start-paused-ready');
        return;
      }
      snapshotFromMedia(clip, media);
      if (Number.isFinite(clip.lastDuration) && clip.lastDuration > 0) {
        clip.lastTime = clip.lastDuration;
      }
      clip.paused = true;
      clip.ended = true;
      saveClipSnapshot(clip);
      syncTick();
      emitState('ended');
    });

    on('canplaythrough', () => {
      if (!isCurrentActiveSource()) return;
      if (!isFallback && clip.silentPreload && canFinalizeStartPause(clip, media)) {
        finalizeStartPause(clip, 'start-paused-ready');
      }
    });

    on('timeupdate', () => {
      if (!isCurrentActiveSource()) return;
      snapshotFromMedia(clip, media);
      emitState('timeupdate');
    });

    on('loadedmetadata', () => {
      if (activeClip !== clip) return;
      applyRateAndPitch(media, preferredRate);
      if (isFallback && clip.pendingFallbackSeek !== null) {
        const target = clip.pendingFallbackSeek;
        clip.pendingFallbackSeek = null;
        try {
          const bounds = getSeekBounds(clip, media);
          const clamped = bounds ? clamp(target, bounds.min, bounds.max) : Math.max(0, target);
          media.currentTime = clamped;
          clip.lastTime = clamped;
        } catch {
          // Ignore seek errors on metadata load.
        }
        if (clip.fallbackPreMuted) {
          media.muted = false;
          clip.fallbackPreMuted = false;
        }
      }
      if (isCurrentActiveSource()) {
        snapshotFromMedia(clip, media);
        saveClipSnapshot(clip);
        emitState('loadedmetadata');
      }
    });

    on('durationchange', () => {
      if (!isCurrentActiveSource()) return;
      snapshotFromMedia(clip, media);
      saveClipSnapshot(clip);
      emitState('durationchange');
    });

    on('progress', () => {
      if (!isCurrentActiveSource()) return;
      snapshotFromMedia(clip, media);
      if (!isFallback && clip.silentPreload && canFinalizeStartPause(clip, media)) {
        finalizeStartPause(clip, 'start-paused-ready');
        return;
      }
      emitState('progress');
    });

    on('seeking', () => {
      if (!isCurrentActiveSource()) return;
      snapshotFromMedia(clip, media);
      emitState('seeking');
    });

    on('seeked', () => {
      if (!isCurrentActiveSource()) return;
      snapshotFromMedia(clip, media);
      emitState('seeked');
    });

    on('emptied', () => {
      if (activeClip !== clip) return;
      if (!isFallback) {
        // Gemini cleared/destroyed its audio element. Preserve lastTime, lastDuration, and blob!
        const srcNow = getMediaSrc(media);
        if (!srcNow || (media.readyState === 0 && media.networkState === 0)) {
          clip.liveDead = true;
          if (!clip.usingFallback) {
            clip.paused = true;
            syncTick();
          }
          ensureFallbackUrl(clip);
          emitState('live-emptied');
        }
      }
    });

    on('error', () => {
      if (activeClip !== clip) return;
      if (!isFallback) {
        clip.liveDead = true;
        if (!clip.usingFallback) {
          clip.paused = true;
          syncTick();
        }
        ensureFallbackUrl(clip);
        emitState('live-error');
      } else {
        if (clip.fallbackPreMuted) {
          media.muted = false;
          clip.fallbackPreMuted = false;
        }
        clip.paused = true;
        syncTick();
        emitState('fallback-error');
      }
    });

    return bindings;
  }

  function clamp(val, min, max) {
    if (max < min) return min;
    return Math.max(min, Math.min(max, val));
  }

  function getSeekBounds(clip, media) {
    if (!clip || clip.isMediaStream) return null;
    const seekable = media ? readTimeRanges(media.seekable) : (clip.lastSeekable || []);
    const seekableEnd = getMaxRangeEnd(seekable);
    const seekableStart = getMinRangeStart(seekable);

    const dur = media && Number.isFinite(media.duration) && media.duration > 0
      ? media.duration
      : (Number.isFinite(clip.lastDuration) && clip.lastDuration > 0 ? clip.lastDuration : NaN);

    if (Number.isFinite(dur) && dur > 0) {
      if (seekable.length > 0 && seekableEnd > seekableStart) {
        return {
          min: 0,
          max: clip.usingFallback ? dur : Math.min(dur, Math.max(seekableEnd, clip.lastTime > seekableEnd ? clip.lastTime : seekableEnd)),
        };
      }
      return { min: 0, max: dur };
    }

    // Streaming / Infinity / NaN duration: constrain seeking strictly to audio.seekable.
    if (seekable.length > 0 && seekableEnd > seekableStart) {
      return { min: seekableStart, max: seekableEnd };
    }
    return null;
  }

  function ensureFallbackAudio(clip) {
    const url = ensureFallbackUrl(clip);
    if (!url) return null;

    if (!clip.fallbackAudio) {
      const el = new Audio();
      internalElements.add(el);
      el.preload = 'auto';
      clip.fallbackAudio = el;
      clip.fallbackBindings = attachClipListeners(clip, el, true);
    }

    const needLoad = clip.fallbackAudio.src !== url;
    if (needLoad) {
      clip.fallbackAudio.src = url;
    }
    applyRateAndPitch(clip.fallbackAudio, preferredRate);
    return { audio: clip.fallbackAudio, needLoad };
  }

  function switchToFallback(targetTime, shouldPlay) {
    const clip = activeClip;
    if (!clip) return;
    const setup = ensureFallbackAudio(clip);
    if (!setup) {
      emitState('fallback-unavailable');
      return;
    }
    const { audio, needLoad } = setup;

    if (clip.liveAudio && !clip.liveDead) {
      try {
        origPause.call(clip.liveAudio);
      } catch {
        // Ignore live pause failures.
      }
    }

    clip.usingFallback = true;
    const safeTarget = Number.isFinite(targetTime) && targetTime >= 0 ? targetTime : clip.lastTime;
    clip.lastTime = safeTarget;
    if (Number.isFinite(clip.lastDuration) && safeTarget < clip.lastDuration - 0.1) {
      clip.ended = false;
    }

    if (audio.readyState >= 1 && !needLoad) {
      if (clip.fallbackPreMuted) {
        audio.muted = false;
        clip.fallbackPreMuted = false;
      }
      const bounds = getSeekBounds(clip, audio);
      const clamped = bounds ? clamp(safeTarget, bounds.min, bounds.max) : safeTarget;
      try {
        audio.currentTime = clamped;
        clip.lastTime = clamped;
      } catch {
        clip.pendingFallbackSeek = clamped;
      }
    } else {
      clip.pendingFallbackSeek = safeTarget;
      // Avoid playing a brief 0:00 syllable blip while metadata loads on the fallback element.
      if (shouldPlay && safeTarget > 0.05) {
        audio.muted = true;
        clip.fallbackPreMuted = true;
      }
      if (needLoad) {
        try {
          audio.load();
        } catch {
          // Ignore load errors.
        }
      }
    }

    applyRateAndPitch(audio, preferredRate);

    if (shouldPlay) {
      clip.dismissed = false;
      const p = origPlay.call(audio);
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          if (activeClip === clip && clip.usingFallback) {
            if (clip.fallbackPreMuted) {
              audio.muted = false;
              clip.fallbackPreMuted = false;
            }
            clip.paused = true;
            syncTick();
            emitState('play-blocked');
          }
        });
      }
    } else {
      try {
        origPause.call(audio);
      } catch {
        // Ignore pause errors.
      }
      clip.paused = true;
      syncTick();
      emitState('seek');
    }
  }

  function extractPausesFromAudioBuffer(decoded) {
    if (!decoded || !decoded.duration || decoded.numberOfChannels <= 0) return [];
    const sr = decoded.sampleRate;
    const totalSamples = decoded.length;
    const winSamples = Math.max(1, Math.floor(sr * 0.02)); // 20ms RMS window
    const numFrames = Math.floor(totalSamples / winSamples);
    if (numFrames < 20) return [];

    const chCount = decoded.numberOfChannels;
    const channels = [];
    for (let c = 0; c < chCount; c++) {
      channels.push(decoded.getChannelData(c));
    }

    const rms = new Float32Array(numFrames);
    for (let f = 0; f < numFrames; f++) {
      const start = f * winSamples;
      let sumSq = 0;
      for (let i = 0; i < winSamples; i++) {
        let s = 0;
        for (let c = 0; c < chCount; c++) s += channels[c][start + i];
        s /= chCount;
        sumSq += s * s;
      }
      rms[f] = Math.sqrt(sumSq / winSamples);
    }

    // Adaptive speech energy threshold from 85th percentile RMS.
    const sampleStep = Math.max(1, Math.floor(numFrames / 400));
    const sampled = [];
    for (let f = 0; f < numFrames; f += sampleStep) sampled.push(rms[f]);
    sampled.sort((a, b) => a - b);
    const p85 = sampled[Math.floor(sampled.length * 0.85)] || 0;
    if (p85 <= 0.002) return [];
    const threshold = Math.max(0.006, Math.min(0.032, p85 * 0.11));

    const frameSec = winSamples / sr;
    const minSilenceFrames = Math.ceil(0.14 / frameSec);
    const maxBlipFrames = Math.floor(0.06 / frameSec);
    const pauses = [];

    let runStart = -1;
    let blipCount = 0;
    for (let f = 0; f < numFrames; f++) {
      if (rms[f] < threshold) {
        if (runStart === -1) runStart = f;
        blipCount = 0;
      } else if (runStart !== -1) {
        blipCount += 1;
        if (blipCount > maxBlipFrames) {
          const runEnd = f - blipCount + 1;
          if (runEnd - runStart >= minSilenceFrames) {
            const start = runStart * frameSec;
            const end = runEnd * frameSec;
            if (start > 0.15 && end < decoded.duration - 0.15) {
              pauses.push({ start, end, mid: (start + end) * 0.5 });
            }
          }
          runStart = -1;
          blipCount = 0;
        }
      }
    }

    // Keep up to 160 longest pauses, returned sorted by mid timestamp.
    if (pauses.length > 160) {
      pauses.sort((a, b) => (b.end - b.start) - (a.end - a.start));
      pauses.length = 160;
      pauses.sort((a, b) => a.mid - b.mid);
    }
    return pauses;
  }

  function postPauses(clip) {
    if (!clip || !Array.isArray(clip.pauses) || clip.pauses.length === 0) return;
    postToUi({
      type: 'PAUSES',
      source: SOURCE_HOOK,
      channel: CHANNEL,
      clipId: clip.id,
      duration: clip.pausesDuration || null,
      pauses: clip.pauses,
    });
  }

  function analyzeClipPauses(clip) {
    if (!clip || typeof OfflineAudioContext === 'undefined') return;
    ensureFallbackUrl(clip);
    const blob = clip.fallbackBlob;
    if (!blob || blob.size <= 0 || blob.size > MAX_PAUSE_ANALYZE_BYTES) return;
    if (clip.pausesAnalyzedBlobSize === blob.size || clip.pausesAnalyzing) return;

    const capturedId = clip.id;
    const blobSize = blob.size;
    clip.pausesAnalyzing = true;

    blob
      .arrayBuffer()
      .then((buf) => {
        const ctx = new OfflineAudioContext(1, 1, 22050);
        return ctx.decodeAudioData(buf);
      })
      .then((decoded) => {
        if (!activeClip || activeClip.id !== capturedId) return;
        const pauses = extractPausesFromAudioBuffer(decoded);
        activeClip.pauses = pauses;
        activeClip.pausesDuration = decoded.duration;
        activeClip.pausesAnalyzedBlobSize = blobSize;
        activeClip.pausesAnalyzing = false;
        saveClipSnapshot(activeClip);
        postPauses(activeClip);
      })
      .catch(() => {
        if (activeClip && activeClip.id === capturedId) {
          activeClip.pausesAnalyzedBlobSize = blobSize;
          activeClip.pausesAnalyzing = false;
        }
      });
  }

  function tryFetchBlobFallback(clip, url) {
    if (!clip || !url || !url.startsWith('blob:')) return;
    const capturedId = clip.id;
    fetch(url)
      .then((res) => (res && res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || blob.size <= 0 || blob.size > MAX_BLOB_BYTES) return;
        if (!activeClip || activeClip.id !== capturedId) return;
        if (activeClip.fallbackBlob) return;
        activeClip.fallbackBlob = blob.slice(0, blob.size, blob.type);
        activeClip.mimeType = blob.type || activeClip.mimeType || '';
        ensureFallbackUrl(activeClip);
        saveClipSnapshot(activeClip);
        emitState('blob-recovered');
        analyzeClipPauses(activeClip);
        if (activeClip.silentPreload && canFinalizeStartPause(activeClip, activeClip.liveAudio)) {
          finalizeStartPause(activeClip, 'start-paused-ready');
        }
      })
      .catch(() => {
        // Blob URL may already have been revoked or inaccessible.
      });
  }

  function captureAudio(audio, src) {
    // Skip tiny silent autoplay-unlock data URLs so they never clobber a real Listen clip.
    if (src && src.startsWith('data:') && src.length < TINY_UNLOCK_DATA_URL_BYTES * 2 && activeClip) {
      const quickBlob = dataUrlToBlob(src);
      if (quickBlob && quickBlob.size < TINY_UNLOCK_DATA_URL_BYTES) {
        return false;
      }
    }

    const isSameClip = Boolean(
      activeClip &&
      activeClip.liveAudio === audio &&
      activeClip.liveSrc === src &&
      !activeClip.liveDead
    );

    if (isSameClip) {
      activeClip.dismissed = false;
      activeClip.backgroundOnly = false;
      if (activeClip.usingFallback && activeClip.fallbackAudio) {
        try { origPause.call(activeClip.fallbackAudio); } catch { /* ignore */ }
        activeClip.usingFallback = false;
      }
      applyRateAndPitch(audio, preferredRate);
      snapshotFromMedia(activeClip, audio);
      syncTick();
      emitState('resume-live');
      return true;
    }

    // Snapshot/save & dispose previous clip cleanly so returning to it plays immediately.
    if (activeClip) {
      const prevMedia = getActiveMedia(activeClip);
      if (prevMedia) snapshotFromMedia(activeClip, prevMedia);
      saveClipSnapshot(activeClip);
      cleanupClip(activeClip);
      activeClip = null;
    }

    const isBackgroundTrigger = expectBackgroundUntilMs > Date.now();
    if (isBackgroundTrigger) {
      expectBackgroundUntilMs = 0;
    }
    const shouldStartPaused = Boolean(isBackgroundTrigger || startPausedPref);
    const origMuted = Boolean(audio.muted);
    let mutedForPreload = false;
    if (shouldStartPaused) {
      try {
        audio.muted = true;
        mutedForPreload = true;
      } catch {
        // Ignore muted write errors.
      }
    }

    clipSeq += 1;
    const clip = {
      id: clipSeq,
      liveAudio: audio,
      liveSrc: src,
      liveBindings: null,
      liveDead: false,
      fallbackAudio: null,
      fallbackBindings: null,
      fallbackBlob: null,
      fallbackUrl: null,
      fallbackBlobDirty: false,
      pendingFallbackSeek: null,
      fallbackPreMuted: false,
      remoteUrl: null,
      mseRecord: null,
      isMediaStream: Boolean(audio.srcObject && !src),
      mimeType: '',
      usingFallback: false,
      lastTime: shouldStartPaused ? 0 : (Number.isFinite(audio.currentTime) ? audio.currentTime : 0),
      lastDuration: Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (audio.duration === Infinity ? Infinity : NaN),
      lastBuffered: readTimeRanges(audio.buffered),
      lastSeekable: readTimeRanges(audio.seekable),
      paused: shouldStartPaused,
      ended: false,
      dismissed: isBackgroundTrigger,
      backgroundOnly: isBackgroundTrigger,
      silentPreload: shouldStartPaused,
      pendingStartPause: shouldStartPaused,
      playPromisePending: false,
      origMuted,
      mutedForPreload,
      pauses: [],
      pausesDuration: null,
      pausesAnalyzedBlobSize: 0,
      pausesAnalyzing: false,
    };

    if (src.startsWith('blob:')) {
      const cachedBlob = blobCache.get(src);
      const mseRecord = mseByUrl.get(src);
      if (cachedBlob) {
        // Refresh insertion order for true LRU eviction.
        blobCache.delete(src);
        blobCache.set(src, cachedBlob);
        clip.fallbackBlob = cachedBlob.blob;
        clip.mimeType = cachedBlob.mimeType || '';
        ensureFallbackUrl(clip);
      } else if (mseRecord) {
        mseByUrl.delete(src);
        mseByUrl.set(src, mseRecord);
        clip.mseRecord = mseRecord;
        clip.mimeType = stripCodecParams(mseRecord.mimeType) || '';
        clip.fallbackBlobDirty = true;
      } else {
        // Secondary fallback in case the blob URL was created before our hook or in another realm.
        tryFetchBlobFallback(clip, src);
      }
    } else if (src.startsWith('data:')) {
      const parsed = dataUrlToBlob(src);
      if (parsed) {
        clip.fallbackBlob = parsed;
        clip.mimeType = parsed.type || '';
        ensureFallbackUrl(clip);
      }
    } else if (src.startsWith('https://') || src.startsWith('http://')) {
      clip.remoteUrl = src;
    }

    clip.liveBindings = attachClipListeners(clip, audio, false);
    activeClip = clip;
    applyRateAndPitch(audio, preferredRate);
    saveClipSnapshot(clip);
    syncTick();
    emitState('capture');
    if (clip.fallbackBlob) {
      analyzeClipPauses(clip);
    }
    return true;
  }

  function restoreClip(entry, opts) {
    if (!entry || !entry.blob || entry.blob.size <= 0) return false;
    const show = !opts || opts.show !== false;
    const shouldPlay = Boolean(opts && opts.play);

    expectBackgroundUntilMs = 0;
    savedClips.delete(entry.clipId);
    savedClips.set(entry.clipId, entry);

    if (activeClip && activeClip.id === entry.clipId) {
      if (show) {
        activeClip.dismissed = false;
        activeClip.backgroundOnly = false;
      }
      if (shouldPlay) {
        handleCommand({ type: 'PLAY' });
      } else {
        syncTick();
        emitState('restore-active');
      }
      if (activeClip.pauses && activeClip.pauses.length > 0) {
        postPauses(activeClip);
      }
      return true;
    }

    if (activeClip) {
      const prevMedia = getActiveMedia(activeClip);
      if (prevMedia) snapshotFromMedia(activeClip, prevMedia);
      saveClipSnapshot(activeClip);
      cleanupClip(activeClip);
      activeClip = null;
    }

    const hasFiniteDur = Number.isFinite(entry.duration) && entry.duration > 0;
    const restartFromStart = Boolean(entry.ended);
    const safeTime = !restartFromStart && Number.isFinite(entry.lastTime) && entry.lastTime >= 0
      ? (hasFiniteDur ? Math.min(entry.lastTime, entry.duration) : entry.lastTime)
      : 0;
    const clip = {
      id: entry.clipId,
      liveAudio: null,
      liveSrc: '',
      liveBindings: null,
      liveDead: true,
      fallbackAudio: null,
      fallbackBindings: null,
      fallbackBlob: entry.blob,
      fallbackUrl: null,
      fallbackBlobDirty: false,
      pendingFallbackSeek: null,
      fallbackPreMuted: false,
      remoteUrl: null,
      mseRecord: null,
      isMediaStream: false,
      mimeType: entry.mimeType || entry.blob.type || '',
      usingFallback: true,
      lastTime: safeTime,
      lastDuration: hasFiniteDur ? entry.duration : NaN,
      lastBuffered: hasFiniteDur ? [[0, entry.duration]] : [],
      lastSeekable: hasFiniteDur ? [[0, entry.duration]] : [],
      paused: true,
      ended: false,
      dismissed: !show,
      backgroundOnly: false,
      silentPreload: false,
      pendingStartPause: false,
      playPromisePending: false,
      origMuted: false,
      mutedForPreload: false,
      pauses: Array.isArray(entry.pauses) ? entry.pauses : [],
      pausesDuration: entry.pausesDuration || null,
      pausesAnalyzedBlobSize: entry.pausesAnalyzedBlobSize || 0,
      pausesAnalyzing: false,
    };
    activeClip = clip;

    if (shouldPlay) {
      let targetTime = safeTime;
      if (clip.ended && hasFiniteDur && safeTime >= entry.duration - 0.15) {
        targetTime = 0;
        clip.ended = false;
      }
      switchToFallback(targetTime, true);
    } else {
      const setup = ensureFallbackAudio(clip);
      if (setup) {
        if (safeTime > 0) {
          clip.pendingFallbackSeek = safeTime;
        }
        if (setup.needLoad) {
          try {
            setup.audio.load();
          } catch {
            // Ignore load errors.
          }
        }
      }
      syncTick();
      emitState('restored');
    }

    if (clip.pauses && clip.pauses.length > 0) {
      postPauses(clip);
    } else if (clip.fallbackBlob && clip.pausesAnalyzedBlobSize !== clip.fallbackBlob.size) {
      analyzeClipPauses(clip);
    }
    return true;
  }

  function handleCommand(cmd) {
    if (!cmd || typeof cmd !== 'object') return;
    const action = cmd.type;

    if (action === 'PING') {
      if (Number.isFinite(cmd.playbackRate) && cmd.playbackRate >= 0.25 && cmd.playbackRate <= 4) {
        preferredRate = cmd.playbackRate;
        if (activeClip) {
          applyRateAndPitch(activeClip.liveAudio, preferredRate);
          applyRateAndPitch(activeClip.fallbackAudio, preferredRate);
        }
      }
      if (typeof cmd.startPaused === 'boolean') {
        startPausedPref = cmd.startPaused;
      }
      emitState('pong');
      if (activeClip && activeClip.pauses && activeClip.pauses.length > 0) {
        postPauses(activeClip);
      }
      return;
    }

    if (action === 'SET_PREFS') {
      if (typeof cmd.startPaused === 'boolean') {
        startPausedPref = cmd.startPaused;
      }
      if (activeClip) {
        emitState('prefs');
      }
      return;
    }

    if (action === 'EXPECT_BACKGROUND') {
      if (cmd.enabled === false) {
        expectBackgroundUntilMs = 0;
      } else {
        const ms = Number.isFinite(cmd.timeoutMs) && cmd.timeoutMs > 0 ? Math.min(cmd.timeoutMs, 30_000) : 15_000;
        expectBackgroundUntilMs = Date.now() + ms;
      }
      return;
    }

    if (action === 'SHOW') {
      if (!activeClip) return;
      activeClip.dismissed = false;
      activeClip.backgroundOnly = false;
      syncTick();
      emitState('show');
      return;
    }

    if (action === 'RESTORE_CLIP') {
      const reqId = Number(cmd.clipId);
      const entry = savedClips.get(reqId);
      if (!entry || !entry.blob || entry.blob.size <= 0) {
        postToUi({
          type: 'RESTORE_FAILED',
          source: SOURCE_HOOK,
          channel: CHANNEL,
          clipId: reqId,
        });
        return;
      }
      restoreClip(entry, {
        show: cmd.show !== false,
        play: Boolean(cmd.play),
      });
      return;
    }

    if (action === 'SET_RATE') {
      const rate = Number(cmd.rate);
      if (!Number.isFinite(rate) || rate < 0.25 || rate > 4) return;
      preferredRate = rate;
      if (activeClip) {
        applyRateAndPitch(activeClip.liveAudio, preferredRate);
        applyRateAndPitch(activeClip.fallbackAudio, preferredRate);
        emitState('rate');
      }
      return;
    }

    if (!activeClip) return;

    if (action === 'PAUSE') {
      const media = getActiveMedia(activeClip);
      activeClip.pendingStartPause = false;
      activeClip.silentPreload = false;
      restoreMuted(activeClip);
      if (media) {
        snapshotFromMedia(activeClip, media);
        try { origPause.call(media); } catch { /* ignore */ }
      }
      activeClip.paused = true;
      syncTick();
      emitState('pause-cmd');
      return;
    }

    if (action === 'PLAY') {
      const clip = activeClip;
      const wasSilentPreload = Boolean(clip.silentPreload);
      clip.pendingStartPause = false;
      clip.silentPreload = false;
      clip.backgroundOnly = false;
      restoreMuted(clip);
      let targetTime = wasSilentPreload ? 0 : clip.lastTime;
      if (clip.ended && Number.isFinite(clip.lastDuration) && clip.lastTime >= clip.lastDuration - 0.15) {
        targetTime = 0;
        clip.ended = false;
      }

      if (clip.usingFallback || clip.liveDead) {
        switchToFallback(targetTime, true);
        return;
      }

      const live = clip.liveAudio;
      if (!live) {
        switchToFallback(targetTime, true);
        return;
      }

      // If Gemini called audio.src = '', hasExplicitSource() already returns false.
      const srcNow = getMediaSrc(live);
      if (!srcNow && !live.srcObject) {
        clip.liveDead = true;
        switchToFallback(targetTime, true);
        return;
      }

      if (targetTime === 0 && (wasSilentPreload || clip.lastTime > 0.1)) {
        try { live.currentTime = 0; } catch { /* ignore */ }
        clip.lastTime = 0;
      }
      applyRateAndPitch(live, preferredRate);
      clip.dismissed = false;
      const p = origPlay.call(live);
      if (p && typeof p.catch === 'function') {
        p.catch((err) => {
          if (activeClip !== clip) return;
          if (err && err.name === 'AbortError') return;
          // If Gemini revoked the blob URL or tore down the element, transparently switch to fallback.
          if (hasFallbackPlaybackSource(clip)) {
            clip.liveDead = true;
            switchToFallback(targetTime, true);
          } else {
            clip.paused = true;
            syncTick();
            emitState('play-error');
          }
        });
      }
      return;
    }

    if (action === 'TOGGLE') {
      handleCommand({ type: activeClip.paused || activeClip.ended ? 'PLAY' : 'PAUSE' });
      return;
    }

    if (action === 'SEEK') {
      if (cmd.clipId !== undefined && cmd.clipId !== null && activeClip.id !== cmd.clipId) {
        return;
      }
      const target = Number(cmd.time);
      if (!Number.isFinite(target)) return;
      seekTo(target, Boolean(cmd.play));
      return;
    }

    if (action === 'SKIP') {
      const delta = Number(cmd.delta);
      if (!Number.isFinite(delta)) return;
      const media = getActiveMedia(activeClip);
      const baseTime = media && !activeClip.liveDead && Number.isFinite(media.currentTime)
        ? media.currentTime
        : activeClip.lastTime;
      seekTo(baseTime + delta);
      return;
    }

    if (action === 'REPLAY') {
      const clip = activeClip;
      clip.pendingStartPause = false;
      clip.silentPreload = false;
      clip.backgroundOnly = false;
      clip.dismissed = false;
      restoreMuted(clip);
      clip.ended = false;
      clip.lastTime = 0;
      if (clip.usingFallback || clip.liveDead || !clip.liveAudio) {
        switchToFallback(0, true);
        return;
      }
      const srcNow = getMediaSrc(clip.liveAudio);
      if (!srcNow && !clip.liveAudio.srcObject) {
        clip.liveDead = true;
        switchToFallback(0, true);
        return;
      }
      try {
        clip.liveAudio.currentTime = 0;
      } catch {
        switchToFallback(0, true);
        return;
      }
      applyRateAndPitch(clip.liveAudio, preferredRate);
      const p = origPlay.call(clip.liveAudio);
      if (p && typeof p.catch === 'function') {
        p.catch((err) => {
          if (activeClip !== clip || (err && err.name === 'AbortError')) return;
          if (hasFallbackPlaybackSource(clip)) {
            clip.liveDead = true;
            switchToFallback(0, true);
          }
        });
      }
      emitState('replay');
      return;
    }

    if (action === 'DOWNLOAD') {
      triggerDownload(activeClip);
      return;
    }

    if (action === 'DISMISS') {
      activeClip.dismissed = true;
      stopTick();
      emitState('dismissed');
    }
  }

  function seekTo(rawTarget, autoPlay) {
    const clip = activeClip;
    if (!clip) return;
    const media = getActiveMedia(clip);
    const bounds = getSeekBounds(clip, media);
    if (!bounds) {
      emitState('seek-unavailable');
      return;
    }
    const clamped = clamp(rawTarget, bounds.min, bounds.max);
    const shouldPlay = Boolean(autoPlay) || (!clip.paused && !clip.ended);

    if (autoPlay) {
      clip.pendingStartPause = false;
      clip.silentPreload = false;
      clip.backgroundOnly = false;
      clip.dismissed = false;
      restoreMuted(clip);
    }

    if (clip.usingFallback || clip.liveDead || !clip.liveAudio) {
      switchToFallback(clamped, shouldPlay);
      return;
    }

    const srcNow = getMediaSrc(clip.liveAudio);
    if (!srcNow && !clip.liveAudio.srcObject) {
      clip.liveDead = true;
      switchToFallback(clamped, shouldPlay);
      return;
    }

    try {
      const live = clip.liveAudio;
      live.currentTime = clamped;
      clip.lastTime = clamped;
      if (Number.isFinite(clip.lastDuration) && clamped < clip.lastDuration - 0.1) {
        clip.ended = false;
      }
      if (autoPlay) {
        const wasPaused = Boolean(live.paused || clip.ended);
        applyRateAndPitch(live, preferredRate);
        if (!wasPaused) {
          clip.paused = false;
          syncTick();
          emitState('seek');
        } else {
          emitState('seek');
          const p = origPlay.call(live);
          if (p && typeof p.catch === 'function') {
            p.catch((err) => {
              if (activeClip !== clip) return;
              if (err && err.name === 'AbortError') return;
              if (hasFallbackPlaybackSource(clip)) {
                clip.liveDead = true;
                switchToFallback(clamped, true);
              } else {
                clip.paused = true;
                syncTick();
                emitState('play-error');
              }
            });
          }
        }
      } else {
        emitState('seek');
      }
    } catch {
      if (hasFallbackPlaybackSource(clip)) {
        clip.liveDead = true;
        switchToFallback(clamped, shouldPlay);
      }
    }
  }

  function extFromMime(mime) {
    const m = stripCodecParams(mime);
    if (m === 'audio/mpeg' || m === 'audio/mp3') return 'mp3';
    if (m === 'audio/ogg' || m === 'audio/opus' || m === 'application/ogg') return 'ogg';
    if (m === 'audio/webm' || m === 'video/webm') return 'webm';
    if (m === 'audio/wav' || m === 'audio/x-wav' || m === 'audio/wave') return 'wav';
    if (m === 'audio/mp4' || m === 'audio/aac' || m === 'audio/x-m4a' || m === 'audio/m4a') return 'm4a';
    if (m === 'audio/flac') return 'flac';
    return '';
  }

  async function sniffAudioExtension(blob) {
    const fromMime = extFromMime(blob.type);
    if (fromMime) return fromMime;
    try {
      const buf = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
      if (buf.length >= 3 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'mp3'; // ID3
      if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3'; // MPEG sync
      if (buf.length >= 4 && buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return 'ogg'; // OggS
      if (buf.length >= 12 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
          buf[8] === 0x57 && buf[9] === 0x41 && buf[10] === 0x56 && buf[11] === 0x45) return 'wav'; // RIFF..WAVE
      if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm'; // EBML
      if (buf.length >= 8 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) return 'm4a'; // ftyp
      if (buf.length >= 4 && buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) return 'flac'; // fLaC
    } catch {
      // Fall back to default extension.
    }
    return 'mp3';
  }

  function makeDownloadFilename(ext) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    return `gemini-listen-${stamp}.${ext}`;
  }

  async function triggerDownload(clip) {
    try {
      ensureFallbackUrl(clip);
      let blob = clip.fallbackBlob;
      if (!blob && (clip.remoteUrl || (clip.liveSrc && !clip.liveDead))) {
        const fetchTarget = clip.remoteUrl || clip.liveSrc;
        let allowed = false;
        try {
          const parsed = new URL(fetchTarget, window.location.href || window.location.origin);
          allowed = parsed.protocol === 'blob:' || parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.origin === window.location.origin);
        } catch {
          allowed = false;
        }
        if (!allowed) throw new Error('disallowed-url');
        const res = await fetch(fetchTarget);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        blob = await res.blob();
      }
      if (!blob || blob.size === 0 || !origCreateObjectURL) {
        postToUi({ type: 'DOWNLOAD_RESULT', source: SOURCE_HOOK, channel: CHANNEL, ok: false, reason: 'no-audio-blob' });
        return;
      }

      const ext = await sniffAudioExtension(blob);
      const filename = makeDownloadFilename(ext);
      const dlUrl = origCreateObjectURL.call(URL, blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = filename;
      a.rel = 'noopener';
      a.style.display = 'none';
      const root = document.body || document.documentElement;
      root.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => {
        try {
          if (origRevokeObjectURL) origRevokeObjectURL.call(URL, dlUrl);
        } catch {
          // Ignore revoke errors.
        }
      }, 60_000);

      postToUi({ type: 'DOWNLOAD_RESULT', source: SOURCE_HOOK, channel: CHANNEL, ok: true, filename });
    } catch (err) {
      postToUi({
        type: 'DOWNLOAD_RESULT',
        source: SOURCE_HOOK,
        channel: CHANNEL,
        ok: false,
        reason: err && err.message ? err.message : 'download-failed',
      });
    }
  }

  // --- Monkey-patches (minimal surface, strictly pass-through) ---

  if (origCreateObjectURL) {
    URL.createObjectURL = function createObjectURL(obj) {
      const url = origCreateObjectURL.apply(this, arguments);
      try {
        if (typeof obj === 'object' && obj !== null) {
          if (typeof Blob !== 'undefined' && obj instanceof Blob && shouldCacheBlob(obj)) {
            blobCache.set(url, {
              blob: obj.slice(0, obj.size, obj.type),
              mimeType: obj.type || '',
              size: obj.size,
              createdAt: Date.now(),
            });
            evictBlobCache();
          } else if (typeof MediaSource !== 'undefined' && obj instanceof MediaSource) {
            const record = {
              url,
              mimeType: '',
              chunks: [],
              totalBytes: 0,
              truncated: false,
              complete: false,
              createdAt: Date.now(),
            };
            mseByInstance.set(obj, record);
            mseByUrl.set(url, record);
            evictMseCache();
          }
        }
      } catch {
        // Never interfere with Gemini's URL creation.
      }
      return url;
    };
  }

  if (origAddSourceBuffer) {
    MediaSource.prototype.addSourceBuffer = function addSourceBuffer(mimeType) {
      const sb = origAddSourceBuffer.apply(this, arguments);
      try {
        const record = mseByInstance.get(this);
        if (record && isAudioMseMime(mimeType)) {
          record.mimeType = String(mimeType || '');
          mseBySourceBuffer.set(sb, record);
        }
      } catch {
        // Never break MSE setup.
      }
      return sb;
    };
  }

  if (origEndOfStream) {
    MediaSource.prototype.endOfStream = function endOfStream() {
      const res = origEndOfStream.apply(this, arguments);
      try {
        const record = mseByInstance.get(this);
        if (record) {
          record.complete = true;
          if (activeClip && activeClip.mseRecord === record) {
            activeClip.fallbackBlobDirty = true;
            saveClipSnapshot(activeClip);
            if (activeClip.silentPreload) {
              finalizeStartPause(activeClip, 'start-paused-ready');
            } else {
              emitState('mse-complete');
            }
            analyzeClipPauses(activeClip);
          }
        }
      } catch {
        // Ignore bookkeeping errors.
      }
      return res;
    };
  }

  if (origAppendBuffer) {
    SourceBuffer.prototype.appendBuffer = function appendBuffer(data) {
      let copy = null;
      const record = mseBySourceBuffer.get(this);
      if (record && !record.truncated && data) {
        try {
          if (ArrayBuffer.isView(data)) {
            copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
          } else if (data instanceof ArrayBuffer) {
            copy = data.slice(0);
          }
        } catch {
          copy = null;
        }
      }

      const res = origAppendBuffer.apply(this, arguments);

      if (record && copy && copy.byteLength > 0) {
        if (record.totalBytes + copy.byteLength <= MAX_MSE_BYTES) {
          record.chunks.push(copy);
          record.totalBytes += copy.byteLength;
          evictMseCache();
          if (activeClip && activeClip.mseRecord === record) {
            activeClip.fallbackBlobDirty = true;
            scheduleMseEmit();
          }
        } else {
          record.truncated = true;
        }
      }
      return res;
    };
  }

  HTMLMediaElement.prototype.load = function load() {
    try {
      if (activeClip && activeClip.liveAudio === this && !activeClip.liveDead) {
        const hasSrc = hasExplicitSource(this);
        const curSrc = getMediaSrc(this);
        if (!hasSrc || (activeClip.liveSrc && curSrc && curSrc !== activeClip.liveSrc)) {
          // Snapshot current playback position BEFORE native load() resets currentTime to 0.
          snapshotFromMedia(activeClip, this);
          activeClip.liveDead = true;
          if (!activeClip.usingFallback) {
            activeClip.paused = true;
            syncTick();
          }
          ensureFallbackUrl(activeClip);
          emitState('live-load-reset');
        }
      }
    } catch {
      // Never break page media loading.
    }
    return origLoad.apply(this, arguments);
  };

  HTMLMediaElement.prototype.play = function play() {
    let captured = null;
    try {
      if (isAudioElement(this)) {
        const src = getMediaSrc(this);
        if (src || this.srcObject) {
          if (captureAudio(this, src)) {
            captured = activeClip;
          }
        }
      }
    } catch {
      // Never break page audio playback.
    }
    if (captured) captured.playPromisePending = true;
    const result = origPlay.apply(this, arguments);
    if (captured && result && typeof result.then === 'function') {
      // Observe settle/rejection without altering or swallowing the promise returned to the page.
      result.then(
        () => {
          if (activeClip === captured && captured.liveAudio === this) {
            captured.playPromisePending = false;
            if (captured.pendingStartPause && canFinalizeStartPause(captured, this)) {
              finalizeStartPause(captured, 'start-paused-ready');
            }
          }
        },
        () => {
          if (activeClip === captured && captured.liveAudio === this && !captured.usingFallback) {
            captured.playPromisePending = false;
            captured.pendingStartPause = false;
            captured.silentPreload = false;
            restoreMuted(captured);
            captured.paused = true;
            syncTick();
            emitState('play-rejected');
          }
        },
      );
    } else if (captured) {
      captured.playPromisePending = false;
    }
    return result;
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (window.location.origin !== 'null' && event.origin && event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.channel !== CHANNEL || data.source !== SOURCE_UI) return;
    handleCommand(data);
  });

  // Notify isolated content script immediately in case it mounted first.
  postToUi({
    type: 'HOOK_READY',
    source: SOURCE_HOOK,
    channel: CHANNEL,
  });
})();
