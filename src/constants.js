(function () {
  'use strict';

  const GRT = (globalThis.__GRT = globalThis.__GRT || {});

  GRT.CONSTANTS = Object.freeze({
    CHANNEL: 'gemini-reader-timeline:v1',
    SOURCE_HOOK: 'hook',
    SOURCE_UI: 'ui',
    STORAGE_KEYS: Object.freeze({
      playbackRate: 'grt_playback_rate',
      position: 'grt_card_position',
      minimized: 'grt_card_minimized',
      startPaused: 'grt_start_paused',
      autoGenerate: 'grt_auto_generate',
    }),
    DEFAULT_START_PAUSED: true,
    DEFAULT_AUTO_GENERATE: false,
    SPEEDS: Object.freeze([0.75, 1, 1.25, 1.5, 1.75, 2]),
    DEFAULT_SPEED: 1,
    SKIP_SECONDS: 5,
    VIEWPORT_MARGIN: 12,
    DEFAULT_OFFSET_RIGHT: 20,
    DEFAULT_OFFSET_BOTTOM: 20,
  });

  GRT.formatTime = function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const secStr = secs < 10 ? '0' + secs : String(secs);
    if (hrs > 0) {
      const minStr = mins < 10 ? '0' + mins : String(mins);
      return hrs + ':' + minStr + ':' + secStr;
    }
    return mins + ':' + secStr;
  };

  GRT.formatSpeed = function formatSpeed(rate) {
    const num = Number(rate);
    if (!Number.isFinite(num)) return '1×';
    const formatted = Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
    return formatted + '×';
  };

  const SPOKEN_SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'BUTTON', 'INPUT', 'TEXTAREA',
    'SELECT', 'OPTION', 'MAT-ICON', 'AUDIO', 'VIDEO', 'CANVAS', 'IFRAME',
    'TEMPLATE', 'MODEL-THOUGHTS',
  ]);
  const SPOKEN_SKIP_CLASSES = [
    'katex-mathml',
    'mjx-assistive-mml',
    'sr-only',
    'cdk-visually-hidden',
    'code-block-decoration',
    'header-container',
    'response-footer',
    'action-buttons',
    'thoughts-container',
  ];
  const BIDI_ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

  function isThoughtsNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (tag === 'MODEL-THOUGHTS') return true;
    const testId = el.getAttribute && el.getAttribute('data-test-id');
    if (testId === 'model-thoughts') return true;
    if (el.classList && el.classList.contains('thoughts-container')) return true;
    return false;
  }

  function isInsideThoughts(el, stopAt) {
    let cur = el;
    while (cur && cur !== stopAt) {
      if (isThoughtsNode(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function firstNonThoughtMatch(root, selector) {
    if (typeof root.querySelectorAll === 'function') {
      try {
        const list = root.querySelectorAll(selector);
        for (const el of list) {
          if (!isInsideThoughts(el, root)) return el;
        }
        return null;
      } catch {
        // Fall through to querySelector fallback.
      }
    }
    if (typeof root.querySelector === 'function') {
      try {
        const hit = root.querySelector(selector);
        if (hit && !isInsideThoughts(hit, root)) return hit;
      } catch {
        // Ignore selector errors.
      }
    }
    return null;
  }

  GRT.getSpokenContainer = function getSpokenContainer(respEl) {
    if (!respEl) return respEl;
    return (
      firstNonThoughtMatch(respEl, 'message-content, .model-response-text') ||
      firstNonThoughtMatch(respEl, '.markdown') ||
      respEl
    );
  };

  function isSkippedForSignature(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (SPOKEN_SKIP_TAGS.has(tag)) return true;
    const ariaHidden = el.getAttribute && el.getAttribute('aria-hidden');
    if (ariaHidden === 'true') return true;
    const role = el.getAttribute && el.getAttribute('role');
    if (role === 'button' || role === 'toolbar' || role === 'menu') return true;
    const testId = el.getAttribute && el.getAttribute('data-test-id');
    if (testId === 'model-thoughts') return true;
    if (el.classList) {
      for (const cls of SPOKEN_SKIP_CLASSES) {
        if (el.classList.contains(cls)) return true;
      }
    }
    return false;
  }

  GRT.getSpokenTextSignature = function getSpokenTextSignature(respEl) {
    if (!respEl) return '';
    const container = GRT.getSpokenContainer(respEl);
    if (!container) return '';
    let raw = '';
    if (typeof document !== 'undefined' && typeof document.createTreeWalker === 'function' && typeof NodeFilter !== 'undefined') {
      try {
        const parts = [];
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
          acceptNode(node) {
            const val = node.nodeValue;
            if (!val || !val.trim()) return NodeFilter.FILTER_SKIP;
            let cur = node.parentElement;
            while (cur && cur !== container) {
              if (isSkippedForSignature(cur)) return NodeFilter.FILTER_REJECT;
              cur = cur.parentElement;
            }
            return NodeFilter.FILTER_ACCEPT;
          },
        });
        let node;
        while ((node = walker.nextNode())) {
          parts.push(node.nodeValue || '');
        }
        raw = parts.join(' ');
      } catch {
        raw = container.textContent || '';
      }
    } else {
      raw = container.textContent || '';
    }
    return raw.replace(BIDI_ZERO_WIDTH_RE, '').replace(/\s+/g, ' ').trim();
  };
})();
