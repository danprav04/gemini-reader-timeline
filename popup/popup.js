(function () {
  'use strict';

  const STORAGE_KEY_RATE = 'grt_playback_rate';
  const DEFAULT_SPEED = 1;
  const speedButtons = Array.from(document.querySelectorAll('.speed-btn'));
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

  function loadRate() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        chrome.storage.local.get([STORAGE_KEY_RATE], (items) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            renderActiveSpeed(DEFAULT_SPEED);
            return;
          }
          const raw = items ? Number(items[STORAGE_KEY_RATE]) : NaN;
          const rate = Number.isFinite(raw) && raw >= 0.25 && raw <= 4 ? raw : DEFAULT_SPEED;
          renderActiveSpeed(rate);
        });
        return;
      } catch {
        // Fall through to default rendering.
      }
    }
    renderActiveSpeed(DEFAULT_SPEED);
  }

  function saveRate(rate) {
    renderActiveSpeed(rate);
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        chrome.storage.local.set({ [STORAGE_KEY_RATE]: rate }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            showStatus('Save failed', false);
            return;
          }
          showStatus('Updated ' + rate + '×', true);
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
        saveRate(rate);
      }
    });
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    try {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        const change = changes[STORAGE_KEY_RATE];
        if (change && Number.isFinite(change.newValue)) {
          renderActiveSpeed(Number(change.newValue));
        }
      });
    } catch {
      // Ignore storage listener errors.
    }
  }

  loadRate();
})();
