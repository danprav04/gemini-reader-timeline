/*
 * Reader Timeline for Gemini — Visible Listen / Open Player button & optional auto-generator.
 * Rendered inside a closed Shadow DOM overlay (zero mutation of Gemini's response DOM).
 * Zero innerHTML, zero external requests, zero dependencies.
 */
(function () {
  'use strict';

  const GRT = (globalThis.__GRT = globalThis.__GRT || {});
  const { formatTime } = GRT;

  const RESPONSE_SELECTORS = [
    'model-response',
    '[data-test-id="model-response"]',
    '.response-container',
  ];

  // Match explicit Listen / Read Aloud buttons (avoiding broad "stop generating" controls).
  const LISTEN_DIRECT_RE = /\b(listen|read\s*aloud|play\s*audio)\b|האזן|האזנה|הקרא|הקראה/i;
  const STOP_GENERATING_RE = /\bstop\s*(generating|response|answer|stream)\b|עצור\s*(?:יצירה|תשובה)/i;
  const MORE_MENU_RE = /\b(more|show\s*more|more\s*options|more\s*actions)\b|אפשרויות\s*נוספות|עוד/i;

  const AUTO_GEN_STABLE_MS = 1800;
  const AUTO_GEN_MIN_TEXT_LEN = 12;
  const MENU_WAIT_MS = 1200;
  const PENDING_AUDIO_TIMEOUT_MS = 90_000;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function createSvg(nodes, attrs) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries(attrs || {})) svg.setAttribute(k, v);
    for (const [tag, nAttrs] of nodes) {
      const child = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(nAttrs)) child.setAttribute(k, v);
      svg.appendChild(child);
    }
    return svg;
  }

  function makeWaveIcon() {
    return createSvg(
      [['path', { d: 'M2.5 6.5v3M5.25 4v8M8 2.5v11M10.75 4.8v6.4M13.5 6.8v2.4' }]],
      { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' },
    );
  }

  function makePlayIcon() {
    return createSvg(
      [['path', { d: 'M4.2 2.8a.75.75 0 0 1 1.13-.65l8.1 4.95a.75.75 0 0 1 0 1.28l-8.1 4.95A.75.75 0 0 1 4.2 12.7V2.8Z' }]],
      { viewBox: '0 0 16 16', fill: 'currentColor' },
    );
  }

  function getButtonLabel(el) {
    if (!el || el.nodeType !== 1) return '';
    return [
      el.getAttribute && (el.getAttribute('aria-label') || ''),
      el.getAttribute && (el.getAttribute('title') || ''),
      el.getAttribute && (el.getAttribute('mattooltip') || ''),
      el.getAttribute && (el.getAttribute('data-test-id') || ''),
      el.textContent || '',
    ].join(' ').trim();
  }

  function isVisibleElement(el) {
    if (!el || !el.isConnected || typeof el.getBoundingClientRect !== 'function') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getResponseElements() {
    const found = [];
    const seen = new Set();
    for (const sel of RESPONSE_SELECTORS) {
      let list;
      try {
        list = document.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of list) {
        if (seen.has(el)) continue;
        // Skip nested container duplicates (e.g. .response-container inside model-response).
        let nested = false;
        for (const prev of seen) {
          if (prev.contains(el) || el.contains(prev)) {
            nested = true;
            break;
          }
        }
        if (nested) continue;
        seen.add(el);
        found.push(el);
      }
      if (found.length > 0) break;
    }
    return found;
  }

  function getResponseTextLength(respEl) {
    if (!respEl) return 0;
    const inner = (respEl.querySelector && respEl.querySelector('message-content, .model-response-text, .markdown')) || respEl;
    const txt = inner.textContent || '';
    return txt.trim().length;
  }

  function isPageGeneratingResponse() {
    try {
      const buttons = document.querySelectorAll('button, [role="button"]');
      for (const btn of buttons) {
        if (!isVisibleElement(btn)) continue;
        if (STOP_GENERATING_RE.test(getButtonLabel(btn))) return true;
      }
    } catch {
      // Ignore query errors.
    }
    return false;
  }

  function findDirectListenButton(respEl) {
    if (!respEl) return null;
    const scopes = [respEl];
    if (respEl.parentElement && respEl.parentElement !== document.body) {
      scopes.push(respEl.parentElement);
    }
    for (const scope of scopes) {
      let buttons;
      try {
        buttons = scope.querySelectorAll('button, [role="button"]');
      } catch {
        continue;
      }
      for (const btn of buttons) {
        const lbl = getButtonLabel(btn);
        if (STOP_GENERATING_RE.test(lbl)) continue;
        if (LISTEN_DIRECT_RE.test(lbl) && !btn.disabled) {
          return btn;
        }
      }
    }
    return null;
  }

  function getIconToken(el) {
    if (!el || !el.querySelector) return '';
    try {
      const iconEl = el.querySelector('[fonticon], mat-icon');
      if (!iconEl) return '';
      return String(iconEl.getAttribute('fonticon') || iconEl.textContent || '').trim().toLowerCase();
    } catch {
      return '';
    }
  }

  function findClosestResponse(el) {
    if (!el || typeof el.closest !== 'function') return null;
    for (const sel of RESPONSE_SELECTORS) {
      try {
        const hit = el.closest(sel);
        if (hit) return hit;
      } catch {
        // ignore
      }
    }
    return null;
  }

  function isMoreMenuButton(btn) {
    if (!btn || btn.disabled) return false;
    const lbl = getButtonLabel(btn);
    const testId = (btn.getAttribute && (btn.getAttribute('data-test-id') || '')).toLowerCase();
    const icon = getIconToken(btn);
    return (
      icon === 'more_horiz' ||
      icon === 'more_vert' ||
      MORE_MENU_RE.test(lbl) ||
      testId.includes('more-menu')
    );
  }

  function findMoreMenuButton(respEl) {
    if (!respEl) return null;
    // Check response message-actions first so we never hit a nested button elsewhere.
    const actionScopes = [];
    try {
      const actions = respEl.querySelector && respEl.querySelector('message-actions');
      if (actions) actionScopes.push(actions);
    } catch {
      // ignore
    }
    actionScopes.push(respEl);
    if (respEl.parentElement && respEl.parentElement !== document.body) {
      actionScopes.push(respEl.parentElement);
    }
    for (const scope of actionScopes) {
      let buttons;
      try {
        buttons = scope.querySelectorAll('button, [role="button"]');
      } catch {
        continue;
      }
      // Prefer buttons near the footer/bottom of the response.
      for (let i = buttons.length - 1; i >= 0; i--) {
        const btn = buttons[i];
        if (isMoreMenuButton(btn)) {
          return btn;
        }
      }
    }
    return null;
  }

  function hasVisibleOpenMenu() {
    let menus;
    try {
      menus = document.querySelectorAll('.cdk-overlay-pane [role="menu"], .mat-mdc-menu-panel');
    } catch {
      return false;
    }
    for (const menu of menus) {
      if (!isVisibleElement(menu)) continue;
      const rect = menu.getBoundingClientRect();
      // Ignore tiny/hidden pre-mounted menus (e.g. Gemini's hidden prompt uploader menu).
      if (rect.width >= 48 && rect.height >= 48) return true;
    }
    return false;
  }

  function findListenItemInOpenMenu() {
    let items;
    try {
      items = document.querySelectorAll(
        '.cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane button, .cdk-overlay-pane .mat-mdc-menu-item, .mat-mdc-menu-panel [role="menuitem"], .mat-mdc-menu-panel button',
      );
    } catch {
      return null;
    }
    for (const item of items) {
      if (!isVisibleElement(item) || item.disabled) continue;
      const rect = item.getBoundingClientRect();
      if (rect.width < 24 || rect.height < 16) continue;
      const lbl = getButtonLabel(item);
      const icon = getIconToken(item);
      if (LISTEN_DIRECT_RE.test(lbl) || icon === 'volume_up' || icon === 'brand_awareness') {
        return item;
      }
    }
    return null;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function dismissOpenMenu() {
    try {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    } catch {
      // Ignore keyboard dispatch issues.
    }
  }

  async function triggerNativeListen(respEl, allowMenuOpen) {
    const direct = findDirectListenButton(respEl);
    if (direct) {
      direct.click();
      return true;
    }
    if (!allowMenuOpen) return false;
    // Only bail if a *visible* overlay menu is already open (Gemini keeps a hidden uploader menu in DOM).
    if (hasVisibleOpenMenu()) return false;

    const moreBtn = findMoreMenuButton(respEl);
    if (!moreBtn) return false;

    moreBtn.click();
    const deadline = Date.now() + MENU_WAIT_MS;
    while (Date.now() < deadline) {
      await sleep(45);
      const item = findListenItemInOpenMenu();
      if (item) {
        item.click();
        return true;
      }
    }
    dismissOpenMenu();
    return false;
  }

  class ResponseButtonController {
    constructor(options) {
      this.getState = options.getState;
      this.getPrefs = options.getPrefs;
      this.onExpectBackground = options.onExpectBackground;
      this.onShowPlayer = options.onShowPlayer;

      this.host = null;
      this.shadow = null;
      this.pill = null;
      this.dot = null;
      this.iconWrap = null;
      this.label = null;

      this.boundResponseEl = null;
      this.hoveredResponseEl = null;
      this.activeAudioResponseEl = null;
      this.activeClipId = null;
      this.pendingAudioResponseEl = null;
      this.pendingAudioAtMs = 0;
      this.lastMenuResponseEl = null;
      this.lastMenuAtMs = 0;

      this.seenResponses = new WeakSet();
      this.autoTriggeredResponses = new WeakSet();
      this.responseTextTracker = new WeakMap(); // el -> { len, changedAt }
      this.lastUrl = typeof location !== 'undefined' ? location.href : '';
      this.autoGenBusy = false;
      this.feedbackTimer = null;
      this.feedbackText = null;
      this.positionRafId = null;
      this.scanTimer = null;
      this.observer = null;
      this.initialized = false;

      this.init();
    }

    init() {
      if (this.initialized) return;
      this.initialized = true;

      // Seed existing responses on initial load so auto-generate never fires retroactively.
      this.seedExistingResponses();

      window.addEventListener('pointermove', (e) => {
        const raw = e.target;
        const el = raw && raw.nodeType === 1 ? raw : (raw && raw.parentElement ? raw.parentElement : null);
        let resp = null;
        if (el && typeof el.closest === 'function') {
          for (const sel of RESPONSE_SELECTORS) {
            try {
              const hit = el.closest(sel);
              if (hit) {
                resp = hit;
                break;
              }
            } catch {
              // ignore
            }
          }
        }
        if (resp !== this.hoveredResponseEl) {
          this.hoveredResponseEl = resp;
          this.schedulePositionUpdate();
        }
      }, { passive: true });

      window.addEventListener('scroll', () => this.schedulePositionUpdate(), { passive: true, capture: true });
      window.addEventListener('resize', () => this.schedulePositionUpdate(), { passive: true });

      // Track manual Listen button & more-menu clicks so active audio stays mapped to its exact response.
      window.addEventListener('click', (e) => {
        const raw = e.target;
        const target = raw && raw.nodeType === 1 ? raw : (raw && raw.parentElement ? raw.parentElement : null);
        if (!target || typeof target.closest !== 'function') return;
        const btn = target.closest('button, [role="button"], [role="menuitem"]');
        if (!btn) return;
        const directResp = findClosestResponse(btn);

        if (directResp && isMoreMenuButton(btn)) {
          this.lastMenuResponseEl = directResp;
          this.lastMenuAtMs = Date.now();
          return;
        }

        const lbl = getButtonLabel(btn);
        const isDirectListen = LISTEN_DIRECT_RE.test(lbl) && !STOP_GENERATING_RE.test(lbl);
        const overlayMenu = !directResp && btn.closest('.cdk-overlay-pane, .mat-mdc-menu-panel');
        const icon = overlayMenu ? getIconToken(btn) : '';
        const isMenuListen = Boolean(overlayMenu && (isDirectListen || icon === 'volume_up' || icon === 'brand_awareness'));
        if (!isDirectListen && !isMenuListen) return;

        let resp = directResp;
        if (
          !resp &&
          overlayMenu &&
          this.lastMenuResponseEl &&
          this.lastMenuResponseEl.isConnected &&
          Date.now() - this.lastMenuAtMs < PENDING_AUDIO_TIMEOUT_MS
        ) {
          resp = this.lastMenuResponseEl;
        }
        if (resp) {
          this.setPendingAudioResponse(resp);
          this.schedulePositionUpdate();
        }
      }, true);

      if (typeof MutationObserver !== 'undefined') {
        this.observer = new MutationObserver(() => this.scheduleScan());
        const startObserve = () => {
          const root = document.body || document.documentElement;
          if (!root) return;
          this.observer.observe(root, { childList: true, subtree: true, characterData: true });
          this.seedExistingResponses();
          this.schedulePositionUpdate();
        };
        if (document.body) {
          startObserve();
        } else {
          document.addEventListener('DOMContentLoaded', startObserve, { once: true });
        }
      }

      // Periodic lightweight check for SPA route switches & settled auto-generation.
      this.scanTimer = setInterval(() => this.tick(), 650);
      this.schedulePositionUpdate();
    }

    seedExistingResponses() {
      for (const el of getResponseElements()) {
        this.seenResponses.add(el);
        this.autoTriggeredResponses.add(el);
      }
    }

    ensureMounted() {
      if (this.host && this.host.isConnected) return true;
      const parent = document.documentElement || document.body;
      if (!parent) return false;
      if (!this.host) {
        const host = document.createElement('div');
        host.style.cssText =
          'all: initial !important;' +
          'position: fixed !important;' +
          'inset: 0 !important;' +
          'width: 0 !important;' +
          'height: 0 !important;' +
          'margin: 0 !important;' +
          'padding: 0 !important;' +
          'border: 0 !important;' +
          'overflow: visible !important;' +
          'z-index: 2147483645 !important;' +
          'pointer-events: none !important;';
        const shadow = host.attachShadow({ mode: 'closed' });
        const style = document.createElement('style');
        style.textContent = `
          :host { all: initial; }
          .grt-resp-btn {
            all: initial;
            box-sizing: border-box;
            position: fixed;
            display: inline-flex;
            align-items: center;
            gap: 6px;
            height: 28px;
            padding: 0 11px 0 9px;
            border-radius: 999px;
            background: rgba(20, 21, 26, 0.92);
            -webkit-backdrop-filter: blur(14px) saturate(140%);
            backdrop-filter: blur(14px) saturate(140%);
            border: 1px solid rgba(138, 180, 248, 0.34);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 6px 18px -4px rgba(0, 0, 0, 0.58);
            color: #E8F0FE;
            font-family: 'Inter', 'Segoe UI Variable Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            font-size: 11.5px;
            font-weight: 500;
            line-height: 1;
            white-space: nowrap;
            cursor: pointer;
            pointer-events: auto;
            direction: ltr;
            transition: background 120ms ease, border-color 120ms ease, transform 80ms ease, opacity 140ms ease;
            opacity: 1;
          }
          .grt-resp-btn:hover {
            background: rgba(30, 33, 44, 0.96);
            border-color: rgba(138, 180, 248, 0.62);
          }
          .grt-resp-btn:active {
            transform: scale(0.96);
          }
          .grt-resp-btn:focus-visible {
            outline: none;
            box-shadow: 0 0 0 2px #14151a, 0 0 0 4px rgba(138, 180, 248, 0.8);
          }
          .grt-resp-btn.is-hidden {
            display: none;
          }
          .grt-resp-btn.is-ready {
            border-color: rgba(52, 211, 153, 0.45);
            color: #D1FAE5;
          }
          .grt-resp-btn.is-generating {
            border-color: rgba(251, 191, 36, 0.48);
            color: #FEF3C7;
          }
          .grt-resp-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            flex-shrink: 0;
            display: none;
          }
          .grt-resp-btn.is-ready .grt-resp-dot {
            display: inline-block;
            background: #34D399;
            box-shadow: 0 0 6px rgba(52, 211, 153, 0.7);
          }
          .grt-resp-btn.is-generating .grt-resp-dot {
            display: inline-block;
            background: #FBBF24;
            box-shadow: 0 0 6px rgba(251, 191, 36, 0.7);
            animation: grt-btn-pulse 1.2s ease-in-out infinite;
          }
          .grt-resp-btn.is-playing .grt-resp-dot {
            display: inline-block;
            background: #8AB4F8;
            box-shadow: 0 0 7px rgba(138, 180, 248, 0.8);
            animation: grt-btn-pulse 1.6s ease-in-out infinite;
          }
          @keyframes grt-btn-pulse {
            0%, 100% { opacity: 1; transform: scale(1); }
            50% { opacity: 0.45; transform: scale(0.82); }
          }
          .grt-resp-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 13px;
            height: 13px;
            color: #8AB4F8;
            flex-shrink: 0;
          }
          .grt-resp-btn.is-ready .grt-resp-icon {
            color: #6EE7B7;
          }
          .grt-resp-icon svg {
            width: 13px;
            height: 13px;
            display: block;
          }
          @media (prefers-reduced-motion: reduce) {
            .grt-resp-btn, .grt-resp-dot {
              transition: none !important;
              animation: none !important;
            }
          }
        `;

        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'grt-resp-btn is-hidden';
        pill.setAttribute('aria-label', 'Listen or open audio timeline');
        const dot = document.createElement('span');
        dot.className = 'grt-resp-dot';
        const iconWrap = document.createElement('span');
        iconWrap.className = 'grt-resp-icon';
        iconWrap.appendChild(makeWaveIcon());
        const label = document.createElement('span');
        label.textContent = 'Listen';
        pill.append(dot, iconWrap, label);

        pill.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.handlePillClick();
        });

        shadow.append(style, pill);
        this.host = host;
        this.shadow = shadow;
        this.pill = pill;
        this.dot = dot;
        this.iconWrap = iconWrap;
        this.label = label;
      }
      parent.appendChild(this.host);
      return true;
    }

    setFeedback(text) {
      this.feedbackText = text;
      if (this.feedbackTimer !== null) clearTimeout(this.feedbackTimer);
      this.schedulePositionUpdate();
      this.feedbackTimer = setTimeout(() => {
        this.feedbackText = null;
        this.feedbackTimer = null;
        this.schedulePositionUpdate();
      }, 2200);
    }

    setPendingAudioResponse(respEl) {
      if (!respEl) return;
      this.pendingAudioResponseEl = respEl;
      this.pendingAudioAtMs = Date.now();
    }

    clearPendingIf(respEl) {
      if (this.pendingAudioResponseEl === respEl) {
        this.pendingAudioResponseEl = null;
        this.pendingAudioAtMs = 0;
      }
    }

    isNewChatTransition(prevUrl, curUrl) {
      try {
        const prevPath = new URL(prevUrl).pathname;
        const curPath = new URL(curUrl).pathname;
        return /^\/app\/?$/.test(prevPath) && /^\/app\/[^/]+/.test(curPath);
      } catch {
        return false;
      }
    }

    getActiveResponseEl() {
      const curUrl = typeof location !== 'undefined' ? location.href : '';
      if (curUrl && this.lastUrl && curUrl !== this.lastUrl && !this.isNewChatTransition(this.lastUrl, curUrl)) {
        return null;
      }
      return this.activeAudioResponseEl && this.activeAudioResponseEl.isConnected
        ? this.activeAudioResponseEl
        : null;
    }

    async handlePillClick() {
      const targetEl = this.boundResponseEl;
      if (!targetEl || !targetEl.isConnected) return;

      const state = this.getState();
      const isActiveTarget = Boolean(
        state &&
        state.hasClip &&
        this.activeAudioResponseEl === targetEl,
      );

      // If audio is already generated/generating for this response, open the floating controller immediately!
      if (isActiveTarget) {
        this.onShowPlayer();
        return;
      }

      // Otherwise trigger Gemini's native Listen button for this response.
      // Keep activeAudioResponseEl bound to the currently playing clip until the new clipId arrives.
      this.setPendingAudioResponse(targetEl);
      this.setFeedback('Starting…');
      const ok = await triggerNativeListen(targetEl, true);
      if (!ok) {
        this.clearPendingIf(targetEl);
        this.setFeedback('Listen button not found');
      } else {
        this.schedulePositionUpdate();
      }
    }

    onStateUpdate(state) {
      if (!state || !state.hasClip) {
        this.activeClipId = null;
        this.activeAudioResponseEl = null;
      } else if (state.clipId !== this.activeClipId) {
        const hasFreshPending = Boolean(
          this.pendingAudioResponseEl &&
          this.pendingAudioResponseEl.isConnected &&
          Date.now() - this.pendingAudioAtMs < PENDING_AUDIO_TIMEOUT_MS,
        );
        this.activeClipId = state.clipId;
        this.activeAudioResponseEl = hasFreshPending ? this.pendingAudioResponseEl : null;
        this.pendingAudioResponseEl = null;
        this.pendingAudioAtMs = 0;
      }
      this.schedulePositionUpdate();
    }

    scheduleScan() {
      // Lightweight coalescing; tick() inspects stability cleanly.
      this.schedulePositionUpdate();
    }

    schedulePositionUpdate() {
      if (this.positionRafId !== null) return;
      const run = () => {
        this.positionRafId = null;
        this.renderButton();
      };
      if (typeof requestAnimationFrame === 'function') {
        this.positionRafId = requestAnimationFrame(run);
      } else {
        run();
      }
    }

    tick() {
      const curUrl = typeof location !== 'undefined' ? location.href : '';
      if (curUrl !== this.lastUrl) {
        const keepConnected = this.isNewChatTransition(this.lastUrl, curUrl);
        this.lastUrl = curUrl;
        // On SPA conversation switch, re-seed existing responses so history isn't auto-generated.
        this.hoveredResponseEl = null;
        if (!keepConnected) {
          this.activeAudioResponseEl = null;
          this.pendingAudioResponseEl = null;
          this.lastMenuResponseEl = null;
          this.pendingAudioAtMs = 0;
          this.lastMenuAtMs = 0;
        } else {
          if (this.activeAudioResponseEl && !this.activeAudioResponseEl.isConnected) this.activeAudioResponseEl = null;
          if (this.pendingAudioResponseEl && !this.pendingAudioResponseEl.isConnected) {
            this.pendingAudioResponseEl = null;
            this.pendingAudioAtMs = 0;
          }
          if (this.lastMenuResponseEl && !this.lastMenuResponseEl.isConnected) {
            this.lastMenuResponseEl = null;
            this.lastMenuAtMs = 0;
          }
        }
        this.seedExistingResponses();
        this.schedulePositionUpdate();
        return;
      }

      const prefs = this.getPrefs();
      const responses = getResponseElements();

      // Track newly appeared responses & their text stability.
      const now = Date.now();
      for (const el of responses) {
        if (!this.seenResponses.has(el)) {
          this.seenResponses.add(el);
          this.responseTextTracker.set(el, { len: getResponseTextLength(el), changedAt: now });
        } else if (!this.autoTriggeredResponses.has(el)) {
          const len = getResponseTextLength(el);
          const prev = this.responseTextTracker.get(el);
          if (!prev || prev.len !== len) {
            this.responseTextTracker.set(el, { len, changedAt: now });
          }
        }
      }

      // Auto-generate audio in the background when enabled and latest response finished.
      if (prefs && prefs.autoGenerate && !this.autoGenBusy && responses.length > 0 && !isPageGeneratingResponse()) {
        const latest = responses[responses.length - 1];
        if (!this.autoTriggeredResponses.has(latest)) {
          const tracker = this.responseTextTracker.get(latest);
          const state = this.getState();
          const isCurrentlyPlayingAloud = Boolean(state && state.hasClip && !state.paused && !state.generating);
          if (
            tracker &&
            tracker.len >= AUTO_GEN_MIN_TEXT_LEN &&
            now - tracker.changedAt >= AUTO_GEN_STABLE_MS &&
            !isCurrentlyPlayingAloud
          ) {
            this.startBackgroundAutoGenerate(latest);
          }
        }
      }

      this.schedulePositionUpdate();
    }

    async startBackgroundAutoGenerate(respEl) {
      if (this.autoGenBusy || !respEl || !respEl.isConnected) return;
      this.autoGenBusy = true;
      this.autoTriggeredResponses.add(respEl);
      try {
        this.setPendingAudioResponse(respEl);
        this.onExpectBackground(true);
        const allowMenu = document.visibilityState === 'visible';
        const ok = await triggerNativeListen(respEl, allowMenu);
        if (!ok) {
          this.onExpectBackground(false);
          this.clearPendingIf(respEl);
        }
      } finally {
        this.autoGenBusy = false;
        this.schedulePositionUpdate();
      }
    }

    pickTargetResponse() {
      const responses = getResponseElements();
      if (responses.length === 0) return null;

      // Prefer hovered response if still connected & visible; otherwise latest response.
      if (this.hoveredResponseEl && this.hoveredResponseEl.isConnected && isVisibleElement(this.hoveredResponseEl)) {
        return this.hoveredResponseEl;
      }
      const latest = responses[responses.length - 1];
      if (latest && isVisibleElement(latest)) return latest;
      return null;
    }

    renderButton() {
      if (!this.ensureMounted()) return;
      const target = this.pickTargetResponse();
      if (!target || getResponseTextLength(target) < 3) {
        this.boundResponseEl = null;
        this.pill.classList.add('is-hidden');
        return;
      }

      const rect = target.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;

      // Hide when the response is completely scrolled out of view.
      if (rect.bottom < 72 || rect.top > vh - 40 || rect.width < 120) {
        this.boundResponseEl = null;
        this.pill.classList.add('is-hidden');
        return;
      }

      this.boundResponseEl = target;
      const state = this.getState();
      const isThisActive = Boolean(state && state.hasClip && this.activeAudioResponseEl === target);

      let mode = 'idle';
      let labelText = 'Listen';
      let titleText = 'Generate audio (starts paused if enabled)';
      let iconKind = 'wave';

      if (this.feedbackText) {
        labelText = this.feedbackText;
      } else if (isThisActive && state.generating) {
        mode = 'generating';
        labelText = state.backgroundOnly ? 'Generating… (open)' : 'Generating…';
        titleText = 'Preparing audio in background — click to open player';
        iconKind = 'wave';
      } else if (isThisActive && !state.paused && !state.ended) {
        mode = 'playing';
        labelText = state.durationIsFinite && state.duration > 0
          ? `Playing · ${formatTime(state.currentTime)}`
          : 'Open player';
        titleText = 'Click to show audio controller';
        iconKind = 'wave';
      } else if (isThisActive) {
        mode = 'ready';
        labelText = state.durationIsFinite && state.duration > 0
          ? `Open player · ${formatTime(state.duration)}`
          : 'Open player';
        titleText = 'Audio ready — click to open floating controller';
        iconKind = 'play';
      }

      this.pill.className = 'grt-resp-btn';
      if (mode === 'generating') this.pill.classList.add('is-generating');
      else if (mode === 'ready') this.pill.classList.add('is-ready');
      else if (mode === 'playing') this.pill.classList.add('is-playing');

      if (this.pill.dataset.grtIcon !== iconKind) {
        this.pill.dataset.grtIcon = iconKind;
        this.iconWrap.replaceChildren(iconKind === 'play' ? makePlayIcon() : makeWaveIcon());
      }
      this.label.textContent = labelText;
      this.pill.setAttribute('title', titleText);
      this.pill.setAttribute('aria-label', labelText);

      // Anchor neatly to the top-right edge of the response, sticking safely within viewport bounds.
      const pillW = this.pill.offsetWidth || 88;
      const top = Math.max(68, Math.min(vh - 90, rect.top + 6));
      const rightEdge = Math.min(vw - 18, Math.max(pillW + 18, rect.right - 6));
      const left = Math.max(12, Math.min(vw - pillW - 12, rightEdge - pillW));

      this.pill.style.top = `${Math.round(top)}px`;
      this.pill.style.left = `${Math.round(left)}px`;
    }
  }

  GRT.ResponseButtonController = ResponseButtonController;
  GRT.responseButtonHelpers = {
    findClosestResponse,
    findDirectListenButton,
    isMoreMenuButton,
    findMoreMenuButton,
    findListenItemInOpenMenu,
    hasVisibleOpenMenu,
    triggerNativeListen,
    LISTEN_DIRECT_RE,
    STOP_GENERATING_RE,
  };
})();
