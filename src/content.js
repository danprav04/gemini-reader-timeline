(function () {
  'use strict';

  const GRT = (globalThis.__GRT = globalThis.__GRT || {});
  const { CONSTANTS, FloatingPlayer, TextSeeker, ResponseButtonController } = GRT;

  if (globalThis.__grtContentLoaded) return;
  globalThis.__grtContentLoaded = true;

  const {
    CHANNEL,
    SOURCE_HOOK,
    SOURCE_UI,
    STORAGE_KEYS,
    SPEEDS,
    DEFAULT_SPEED,
    DEFAULT_START_PAUSED,
    DEFAULT_AUTO_GENERATE,
    SKIP_SECONDS,
  } = CONSTANTS;

  const prefs = {
    playbackRate: DEFAULT_SPEED,
    position: null,
    minimized: false,
    startPaused: DEFAULT_START_PAUSED,
    autoGenerate: DEFAULT_AUTO_GENERATE,
  };

  let lastState = { hasClip: false, dismissed: false };

  function postToHook(payload) {
    const msg = Object.assign({ channel: CHANNEL, source: SOURCE_UI }, payload);
    try {
      window.postMessage(msg, window.location.origin === 'null' ? '*' : window.location.origin);
    } catch {
      try {
        window.postMessage(msg, '*');
      } catch {
        // Ignore posting errors.
      }
    }
  }

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function loadPrefs() {
    return new Promise((resolve) => {
      if (hasChromeStorage()) {
        try {
          chrome.storage.local.get(
            [
              STORAGE_KEYS.playbackRate,
              STORAGE_KEYS.position,
              STORAGE_KEYS.minimized,
              STORAGE_KEYS.startPaused,
              STORAGE_KEYS.autoGenerate,
            ],
            (items) => {
              if (chrome.runtime && chrome.runtime.lastError) {
                resolve(loadPrefsLocalFallback());
                return;
              }
              if (items && typeof items === 'object') {
                applyLoadedPrefs(items);
              }
              resolve();
            }
          );
          return;
        } catch {
          // Fall through to localStorage fallback.
        }
      }
      loadPrefsLocalFallback();
      resolve();
    });
  }

  function loadPrefsLocalFallback() {
    try {
      const rateRaw = localStorage.getItem(STORAGE_KEYS.playbackRate);
      const posRaw = localStorage.getItem(STORAGE_KEYS.position);
      const minRaw = localStorage.getItem(STORAGE_KEYS.minimized);
      const spRaw = localStorage.getItem(STORAGE_KEYS.startPaused);
      const agRaw = localStorage.getItem(STORAGE_KEYS.autoGenerate);
      applyLoadedPrefs({
        [STORAGE_KEYS.playbackRate]: rateRaw ? JSON.parse(rateRaw) : undefined,
        [STORAGE_KEYS.position]: posRaw ? JSON.parse(posRaw) : undefined,
        [STORAGE_KEYS.minimized]: minRaw ? JSON.parse(minRaw) : undefined,
        [STORAGE_KEYS.startPaused]: spRaw ? JSON.parse(spRaw) : undefined,
        [STORAGE_KEYS.autoGenerate]: agRaw ? JSON.parse(agRaw) : undefined,
      });
    } catch {
      // Ignore storage access errors.
    }
  }

  function applyLoadedPrefs(items) {
    const rate = Number(items[STORAGE_KEYS.playbackRate]);
    if (Number.isFinite(rate) && rate >= 0.25 && rate <= 4) {
      prefs.playbackRate = rate;
    }
    const pos = items[STORAGE_KEYS.position];
    if (pos && Number.isFinite(pos.right) && Number.isFinite(pos.bottom)) {
      prefs.position = { right: pos.right, bottom: pos.bottom };
    }
    if (typeof items[STORAGE_KEYS.minimized] === 'boolean') {
      prefs.minimized = items[STORAGE_KEYS.minimized];
    }
    if (typeof items[STORAGE_KEYS.startPaused] === 'boolean') {
      prefs.startPaused = items[STORAGE_KEYS.startPaused];
    }
    if (typeof items[STORAGE_KEYS.autoGenerate] === 'boolean') {
      prefs.autoGenerate = items[STORAGE_KEYS.autoGenerate];
    }
  }

  function savePref(key, value) {
    if (hasChromeStorage()) {
      try {
        const ignoreLastError = () => {
          void (chrome.runtime && chrome.runtime.lastError);
        };
        if (value === null || value === undefined) {
          chrome.storage.local.remove(key, ignoreLastError);
        } else {
          chrome.storage.local.set({ [key]: value }, ignoreLastError);
        }
        return;
      } catch {
        // Fall through to localStorage fallback.
      }
    }
    try {
      if (value === null || value === undefined) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, JSON.stringify(value));
      }
    } catch {
      // Ignore storage errors.
    }
  }

  function setRate(rate) {
    const num = Number(rate);
    if (!Number.isFinite(num) || num < 0.25 || num > 4) return;
    prefs.playbackRate = num;
    savePref(STORAGE_KEYS.playbackRate, num);
    player.setPlaybackRateLocal(num);
    postToHook({ type: 'SET_RATE', rate: num });
  }

  function stepSpeed(direction) {
    const current = prefs.playbackRate;
    let nearestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < SPEEDS.length; i++) {
      const diff = Math.abs(SPEEDS[i] - current);
      if (diff < bestDiff) {
        bestDiff = diff;
        nearestIdx = i;
      }
    }
    const nextIdx = Math.max(0, Math.min(SPEEDS.length - 1, nearestIdx + direction));
    if (SPEEDS[nextIdx] !== current) {
      setRate(SPEEDS[nextIdx]);
    }
  }

  const player = new FloatingPlayer(
    {
      onToggle: () => postToHook({ type: 'TOGGLE' }),
      onSeek: (time) => postToHook({ type: 'SEEK', time }),
      onSkip: (delta) => postToHook({ type: 'SKIP', delta }),
      onReplay: () => postToHook({ type: 'REPLAY' }),
      onSetRate: (rate) => setRate(rate),
      onDownload: () => postToHook({ type: 'DOWNLOAD' }),
      onDismiss: () => postToHook({ type: 'DISMISS' }),
      onPositionChange: (pos) => {
        prefs.position = pos;
        savePref(STORAGE_KEYS.position, pos);
      },
      onMinimizedChange: (min) => {
        prefs.minimized = min;
        savePref(STORAGE_KEYS.minimized, min);
      },
    },
    prefs
  );

  // Sync cross-tab speed changes via chrome.storage.onChanged.
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    try {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        const rateChange = changes[STORAGE_KEYS.playbackRate];
        if (rateChange && Number.isFinite(rateChange.newValue)) {
          const next = Number(rateChange.newValue);
          if (next !== prefs.playbackRate && next >= 0.25 && next <= 4) {
            prefs.playbackRate = next;
            player.setPlaybackRateLocal(next);
            postToHook({ type: 'SET_RATE', rate: next });
          }
        }
        const spChange = changes[STORAGE_KEYS.startPaused];
        if (spChange && typeof spChange.newValue === 'boolean') {
          prefs.startPaused = spChange.newValue;
          postToHook({ type: 'SET_PREFS', startPaused: prefs.startPaused });
        }
        const agChange = changes[STORAGE_KEYS.autoGenerate];
        if (agChange && typeof agChange.newValue === 'boolean') {
          prefs.autoGenerate = agChange.newValue;
        }
      });
    } catch {
      // Ignore storage listener errors.
    }
  }

  function isEditableElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    const ce = el.getAttribute && el.getAttribute('contenteditable');
    if (ce !== null && ce !== undefined && ce.toLowerCase() !== 'false') return true;
    const role = el.getAttribute && el.getAttribute('role');
    if (role) {
      const r = role.toLowerCase();
      if (r === 'textbox' || r === 'searchbox' || r === 'combobox') return true;
    }
    return false;
  }

  function isEditableEventTarget(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    for (const node of path) {
      if (isEditableElement(node)) return true;
    }
    let active = document.activeElement;
    let depth = 0;
    while (active && depth < 10) {
      if (isEditableElement(active)) return true;
      if (active.shadowRoot && active.shadowRoot.activeElement) {
        active = active.shadowRoot.activeElement;
        depth += 1;
      } else {
        break;
      }
    }
    return false;
  }

  function isEditablePointerTarget(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    for (const node of path) {
      if (isEditableElement(node)) return true;
    }
    return false;
  }

  const responseButton = ResponseButtonController
    ? new ResponseButtonController({
      getState: () => lastState,
      getPrefs: () => prefs,
      onExpectBackground: (enabled) => postToHook({ type: 'EXPECT_BACKGROUND', enabled, timeoutMs: 15000 }),
      onShowPlayer: () => postToHook({ type: 'SHOW' }),
      onRestoreClip: (clipId, opts) => postToHook({
        type: 'RESTORE_CLIP',
        clipId,
        show: !(opts && opts.show === false),
        play: Boolean(opts && opts.play),
      }),
    })
    : null;

  const textSeeker = TextSeeker
    ? new TextSeeker({
      getState: () => lastState,
      getActiveResponseEl: () => (responseButton ? responseButton.getActiveResponseEl() : null),
      onSeek: (time) => postToHook({ type: 'SEEK', time, play: true, clipId: lastState.clipId }),
      isEditableEventTarget,
      isEditablePointerTarget,
    })
    : null;

  window.addEventListener(
    'keydown',
    (event) => {
      if (!lastState.hasClip || lastState.dismissed) return;
      if (event.isComposing || event.key === 'Process') return;
      // Strictly Alt only (excludes Ctrl/Meta/Shift and AltGr on Hebrew/international layouts).
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (isEditableEventTarget(event)) return;

      // Match physical key codes so shortcuts work identically on English & Hebrew layouts.
      switch (event.code) {
        case 'ArrowLeft':
          event.preventDefault();
          event.stopPropagation();
          postToHook({ type: 'SKIP', delta: -SKIP_SECONDS });
          break;
        case 'ArrowRight':
          event.preventDefault();
          event.stopPropagation();
          postToHook({ type: 'SKIP', delta: SKIP_SECONDS });
          break;
        case 'Space':
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) {
            postToHook({ type: 'TOGGLE' });
          }
          break;
        case 'BracketLeft':
          event.preventDefault();
          event.stopPropagation();
          stepSpeed(-1);
          break;
        case 'BracketRight':
          event.preventDefault();
          event.stopPropagation();
          stepSpeed(1);
          break;
        default:
          break;
      }
    },
    true
  );

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (window.location.origin !== 'null' && event.origin && event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.channel !== CHANNEL || data.source !== SOURCE_HOOK) return;

    if (data.type === 'HOOK_READY') {
      postToHook({ type: 'PING', playbackRate: prefs.playbackRate, startPaused: prefs.startPaused });
      return;
    }

    if (data.type === 'STATE') {
      lastState = data;
      if (textSeeker && data.hasClip) {
        textSeeker.clearPausesIfNewClip(data.clipId);
      }
      player.updateState(data);
      if (responseButton) {
        responseButton.onStateUpdate(data);
      }
      return;
    }

    if (data.type === 'PAUSES') {
      if (textSeeker && Array.isArray(data.pauses)) {
        textSeeker.setPauses(data.clipId, data.pauses);
      }
      return;
    }

    if (data.type === 'RESTORE_FAILED') {
      if (responseButton && typeof responseButton.onRestoreFailed === 'function') {
        responseButton.onRestoreFailed(data.clipId);
      }
      return;
    }

    if (data.type === 'CACHE_EVICTED') {
      if (responseButton && Array.isArray(data.clipIds) && typeof responseButton.removeCachedClipIds === 'function') {
        responseButton.removeCachedClipIds(data.clipIds);
      }
      return;
    }

    if (data.type === 'DOWNLOAD_RESULT') {
      player.showDownloadFeedback(Boolean(data.ok));
    }
  });

  // Load persisted settings first, then sync with the MAIN-world hook.
  loadPrefs().then(() => {
    player.minimized = prefs.minimized;
    player.position = prefs.position;
    player.setPlaybackRateLocal(prefs.playbackRate);
    postToHook({ type: 'PING', playbackRate: prefs.playbackRate, startPaused: prefs.startPaused });
  });
})();
