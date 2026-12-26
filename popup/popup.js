(function () {
  'use strict';

  const STORAGE_KEY_RATE = 'grt_playback_rate';
  const STORAGE_KEY_START_PAUSED = 'grt_start_paused';
  const STORAGE_KEY_AUTO_GENERATE = 'grt_auto_generate';
  const DEFAULT_SPEED = 1;
  const DEFAULT_START_PAUSED = true;
  const DEFAULT_AUTO_GENERATE = false;

  const speedButtons = Array.from(document.querySelectorAll('.speed-btn'));
  const startPausedEl = document.getElementById('toggle-start-paused');
  const autoGenerateEl = document.getElementById('toggle-auto-generate');
  const statusEl = document.getElementById('save-status');
  const versionEl = document.getElementById('version-badge');
  let statusTimer = null;

  if (versionEl && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) {
    try {
      const manifest = chrome.runtime.getManifest();
      if (manifest && manifest.version) {
        versionEl.textContent = 'v' + manifest.version;
      }
    } catch {
      // Keep default text from HTML.
    }
  }

  function renderActiveSpeed(rate) {
    for (const btn of speedButtons) {
      const val = Number(btn.dataset.speed);
      const active = Math.abs(val - rate) < 0.005;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function renderToggles(startPaused, autoGenerate) {
    if (startPausedEl) startPausedEl.checked = Boolean(startPaused);
    if (autoGenerateEl) autoGenerateEl.checked = Boolean(autoGenerate);
  }

  function showStatus(text, highlight) {
    if (!statusEl) return;
    if (statusTimer !== null) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    statusEl.textContent = text;
    statusEl.classList.toggle('is-saved', Boolean(highlight));
    if (highlight) {
      statusTimer = setTimeout(() => {
        statusEl.textContent = 'Saved locally';
        statusEl.classList.remove('is-saved');
        statusTimer = null;
      }, 1200);
    }
  }

  function loadPrefs() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        chrome.storage.local.get(
          [STORAGE_KEY_RATE, STORAGE_KEY_START_PAUSED, STORAGE_KEY_AUTO_GENERATE],
          (items) => {
            if (chrome.runtime && chrome.runtime.lastError) {
              renderActiveSpeed(DEFAULT_SPEED);
              renderToggles(DEFAULT_START_PAUSED, DEFAULT_AUTO_GENERATE);
              return;
            }
            const raw = items ? Number(items[STORAGE_KEY_RATE]) : NaN;
            const rate = Number.isFinite(raw) && raw >= 0.25 && raw <= 4 ? raw : DEFAULT_SPEED;
            const startPaused = items && typeof items[STORAGE_KEY_START_PAUSED] === 'boolean'
              ? items[STORAGE_KEY_START_PAUSED]
              : DEFAULT_START_PAUSED;
            const autoGenerate = items && typeof items[STORAGE_KEY_AUTO_GENERATE] === 'boolean'
              ? items[STORAGE_KEY_AUTO_GENERATE]
              : DEFAULT_AUTO_GENERATE;
            renderActiveSpeed(rate);
            renderToggles(startPaused, autoGenerate);
          },
        );
        return;
      } catch {
        // Fall through to default rendering.
      }
    }
    renderActiveSpeed(DEFAULT_SPEED);
    renderToggles(DEFAULT_START_PAUSED, DEFAULT_AUTO_GENERATE);
  }

  function saveKey(key, value, message) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        chrome.storage.local.set({ [key]: value }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            showStatus('Save failed', false);
            return;
          }
          showStatus(message, true);
        });
      } catch {
        showStatus('Save failed', false);
      }
    }
  }

  for (const btn of speedButtons) {
    btn.addEventListener('click', () => {
      const rate = Number(btn.dataset.speed);
      if (Number.isFinite(rate) && rate >= 0.25 && rate <= 4) {
        renderActiveSpeed(rate);
        saveKey(STORAGE_KEY_RATE, rate, 'Updated ' + rate + '×');
      }
    });
  }

  if (startPausedEl) {
    startPausedEl.addEventListener('change', () => {
      const next = Boolean(startPausedEl.checked);
      saveKey(STORAGE_KEY_START_PAUSED, next, next ? 'Start paused on' : 'Start paused off');
    });
  }

  if (autoGenerateEl) {
    autoGenerateEl.addEventListener('change', () => {
      const next = Boolean(autoGenerateEl.checked);
      saveKey(STORAGE_KEY_AUTO_GENERATE, next, next ? 'Auto-generate on' : 'Auto-generate off');
    });
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    try {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        const rateChange = changes[STORAGE_KEY_RATE];
        if (rateChange && Number.isFinite(rateChange.newValue)) {
          renderActiveSpeed(Number(rateChange.newValue));
        }
        const spChange = changes[STORAGE_KEY_START_PAUSED];
        if (spChange && typeof spChange.newValue === 'boolean' && startPausedEl) {
          startPausedEl.checked = spChange.newValue;
        }
        const agChange = changes[STORAGE_KEY_AUTO_GENERATE];
        if (agChange && typeof agChange.newValue === 'boolean' && autoGenerateEl) {
          autoGenerateEl.checked = agChange.newValue;
        }
      });
    } catch {
      // Ignore storage listener errors.
    }
  }

  loadPrefs();
})();
