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

  const PROSE_ROOT_TAGS = new Set([
    'MODEL-RESPONSE', 'MODEL-RESPONSE-CONTENT', 'RESPONSE-CONTAINER',
    'STRUCTURED-CONTENT-CONTAINER', 'MESSAGE-CONTENT',
  ]);
  const SPOKEN_SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'BUTTON', 'INPUT', 'TEXTAREA',
    'SELECT', 'OPTION', 'MAT-ICON', 'AUDIO', 'VIDEO', 'CANVAS', 'IFRAME',
    'TEMPLATE', 'MODEL-THOUGHTS', 'THOUGHTS-CONTAINER', 'TOOL-CALL',
    'TOOL-CALLS', 'AGENT-STEPS', 'TASK-PROGRESS', 'EXECUTION-STEPS',
    'PROCESSING-STATE', 'MAT-PROGRESS-BAR', 'MAT-PROGRESS-SPINNER',
    'SKILL-CARD', 'SKILLS-CARD', 'SKILL-CHIP', 'ATTACHMENT-CARD',
    'ARTIFACT-CARD', 'SOURCE-CARD', 'SOURCES-CAROUSEL', 'CITATION-CARD',
    'SOURCE-FOOTNOTE', 'GEM-CARD', 'GEM-BANNER', 'REMY-CONFIRMATION-CARD',
    'REMY-CONFIRMATION-CARD-V2', 'DRIVE-CARD', 'FILE-CARD',
    'MESSAGE-ACTIONS', 'RESPONSE-FOOTER', 'SEARCH-ENTRY-POINT',
  ]);
  const SPOKEN_SKIP_ROLES = new Set([
    'button', 'toolbar', 'menu', 'progressbar',
  ]);
  // Exact class/data-test-id matches only — never substring-match state modifier classes
  // like `processing-state-visible` or `has-thoughts` on Gemini's prose wrapper elements.
  const NON_SPOKEN_CLASSES = new Set([
    'katex-mathml', 'mjx-assistive-mml', 'sr-only', 'cdk-visually-hidden',
    'code-block-decoration', 'response-footer', 'action-buttons',
    'thought-container', 'thoughts-container', 'model-thought', 'model-thoughts',
    'thought-process', 'thought-content', 'thoughts-content', 'thoughts-wrapper',
    'thinking-panel', 'thinking-container', 'thinking-block', 'thinking-process',
    'thinking-header', 'thinking-step', 'thinking-steps',
    'reasoning-panel', 'reasoning-container', 'reasoning-block', 'reasoning-content',
    'reasoning-step', 'reasoning-steps',
    'agent-step', 'agent-steps', 'agent-trace', 'agent-progress',
    'task-step', 'task-steps', 'task-progress',
    'tool-call', 'tool-calls', 'tool-step', 'tool-steps', 'tool-trace',
    'execution-trace', 'execution-step', 'execution-steps',
    'processing-state', 'progress-step', 'progress-steps', 'status-tracker',
    'chain-of-thought',
    'skill-card', 'skills-card', 'skill-chip', 'skill-preview', 'skill-attachment',
    'skill-widget', 'skill-banner', 'skill-footer', 'skills-list',
    'gem-card', 'gem-banner', 'remy-confirmation-card', 'remy-confirmation-card-v2',
    'attachment-container', 'action-card',
    'attachment-card', 'attachment-chip', 'attachment-preview',
    'artifact-card', 'artifact-chip', 'artifact-preview',
    'file-card', 'file-chip', 'file-preview', 'file-attachment',
    'drive-card', 'drive-chip', 'drive-preview',
    'source-card', 'source-chip', 'source-footnote', 'source-preview',
    'sources-card', 'sources-list', 'sources-carousel',
    'citation-card', 'citation-chip', 'citation-list', 'footnote-chip',
    'reference-card', 'immersive-entry-chip', 'canvas-card',
    'generated-image', 'image-card', 'chart-card', 'widget-card',
    'message-actions', 'feedback-buttons', 'grounding-chip', 'grounding-chips',
    'search-entry-point', 'google-search-widget',
  ]);
  const BIDI_ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

  function hasNonSpokenClass(el) {
    if (!el.classList) return false;
    if (typeof el.classList[Symbol.iterator] === 'function') {
      for (const cls of el.classList) {
        if (NON_SPOKEN_CLASSES.has(String(cls).toLowerCase())) return true;
      }
      return false;
    }
    const rawCls = typeof el.className === 'string' ? el.className : '';
    if (rawCls) {
      for (const token of rawCls.split(/\s+/)) {
        if (token && NON_SPOKEN_CLASSES.has(token.toLowerCase())) return true;
      }
    }
    return false;
  }

  GRT.isNonSpokenSemanticElement = function isNonSpokenSemanticElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    // Never classify Gemini's core response wrapper elements as non-spoken based on modifier classes.
    if (PROSE_ROOT_TAGS.has(tag)) return false;
    if (el.classList && typeof el.classList.contains === 'function' && (
      el.classList.contains('markdown') ||
      el.classList.contains('model-response-text') ||
      el.classList.contains('response-container')
    )) {
      return false;
    }
    if (SPOKEN_SKIP_TAGS.has(tag)) return true;
    const ariaHidden = el.getAttribute && el.getAttribute('aria-hidden');
    if (ariaHidden === 'true') return true;
    const role = el.getAttribute && el.getAttribute('role');
    if (role && SPOKEN_SKIP_ROLES.has(String(role).toLowerCase())) return true;
    const testId = el.getAttribute && el.getAttribute('data-test-id');
    if (testId && NON_SPOKEN_CLASSES.has(String(testId).toLowerCase())) return true;
    if (hasNonSpokenClass(el)) return true;
    return false;
  };

  function isInsideNonSpoken(el, stopAt) {
    let cur = el;
    while (cur && cur !== stopAt) {
      if (GRT.isNonSpokenSemanticElement(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function dedupeContainers(list) {
    if (list.length <= 1) return list;
    return list.filter((el, idx) => {
      for (let j = 0; j < list.length; j++) {
        if (j === idx) continue;
        const other = list[j];
        if (other && typeof other.contains === 'function' && other !== el && other.contains(el)) {
          return false;
        }
      }
      return true;
    });
  }

  function allNonSkippedMatches(root, selector) {
    const out = [];
    if (typeof root.querySelectorAll === 'function') {
      try {
        const list = root.querySelectorAll(selector);
        for (const el of list) {
          if (!isInsideNonSpoken(el, root) && !GRT.isNonSpokenSemanticElement(el)) {
            out.push(el);
          }
        }
        return dedupeContainers(out);
      } catch {
        // Fall through to querySelector fallback.
      }
    }
    if (typeof root.querySelector === 'function') {
      try {
        const hit = root.querySelector(selector);
        if (hit && !isInsideNonSpoken(hit, root) && !GRT.isNonSpokenSemanticElement(hit)) {
          out.push(hit);
        }
      } catch {
        // Ignore selector errors.
      }
    }
    return out;
  }

  function hasUsableText(el) {
    if (!el) return false;
    if (typeof el.textContent !== 'string') return true; // Keep minimal mock nodes without textContent.
    return el.textContent.trim().length > 0;
  }

  function sortInDocumentOrder(list) {
    if (list.length <= 1) return list;
    return list.slice().sort((a, b) => {
      if (!a || !b || typeof a.compareDocumentPosition !== 'function') return 0;
      const pos = a.compareDocumentPosition(b);
      if (pos & 4) return -1; // Node.DOCUMENT_POSITION_FOLLOWING
      if (pos & 2) return 1;  // Node.DOCUMENT_POSITION_PRECEDING
      return 0;
    });
  }

  GRT.getSpokenContainers = function getSpokenContainers(respEl) {
    if (!respEl) return [];
    // Prefer tight <message-content> elements over outer <structured-content-container class="model-response-text">,
    // which also wraps sibling thoughts/trace/skill cards.
    const messageContents = allNonSkippedMatches(respEl, 'message-content').filter(hasUsableText);
    const primary = messageContents.length > 0
      ? messageContents
      : allNonSkippedMatches(respEl, '.model-response-text').filter(hasUsableText);
    const secondary = allNonSkippedMatches(respEl, '.markdown').filter((el) => {
      if (!hasUsableText(el)) return false;
      for (const p of primary) {
        if (p === el) return false;
        if (typeof p.contains === 'function' && p.contains(el)) return false;
        if (typeof el.contains === 'function' && el.contains(p)) return false;
      }
      return true;
    });
    const combined = sortInDocumentOrder(dedupeContainers(primary.concat(secondary)));
    if (combined.length > 0) return combined;
    return [respEl];
  };

  GRT.getSpokenContainer = function getSpokenContainer(respEl) {
    const list = GRT.getSpokenContainers(respEl);
    return list.length > 0 ? list[0] : respEl;
  };

  GRT.getSpokenTextSignature = function getSpokenTextSignature(respEl) {
    if (!respEl) return '';
    const containers = GRT.getSpokenContainers(respEl);
    if (containers.length === 0) return '';
    const seenNodes = typeof Set !== 'undefined' ? new Set() : null;
    const allParts = [];
    for (const container of containers) {
      if (typeof document !== 'undefined' && typeof document.createTreeWalker === 'function' && typeof NodeFilter !== 'undefined') {
        try {
          const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
              const val = node.nodeValue;
              if (!val || !val.trim()) return NodeFilter.FILTER_SKIP;
              let cur = node.parentElement;
              while (cur && cur !== container) {
                if (GRT.isNonSpokenSemanticElement(cur)) return NodeFilter.FILTER_REJECT;
                cur = cur.parentElement;
              }
              return NodeFilter.FILTER_ACCEPT;
            },
          });
          let node;
          while ((node = walker.nextNode())) {
            if (seenNodes) {
              if (seenNodes.has(node)) continue;
              seenNodes.add(node);
            }
            allParts.push(node.nodeValue || '');
          }
        } catch {
          allParts.push(container.textContent || '');
        }
      } else {
        allParts.push(container.textContent || '');
      }
    }
    const sig = allParts.join(' ').replace(BIDI_ZERO_WIDTH_RE, '').replace(/\s+/g, ' ').trim();
    if (sig) return sig;
    // Never return an empty signature if the selected containers actually hold visible text.
    const fallback = containers.map((c) => (c && c.textContent) || '').join(' ');
    return fallback.replace(BIDI_ZERO_WIDTH_RE, '').replace(/\s+/g, ' ').trim();
  };

  const SIG_WORD_RE = /[a-z0-9\u0590-\u05FF]+/gi;

  GRT.isSameSpokenText = function isSameSpokenText(savedSig, currentSig) {
    if (!savedSig) return true;
    if (!currentSig) return false;
    if (savedSig === currentSig) return true;
    const savedWords = savedSig.toLowerCase().match(SIG_WORD_RE) || [];
    const curWords = currentSig.toLowerCase().match(SIG_WORD_RE) || [];
    if (savedWords.length === 0 || curWords.length === 0) return false;
    // Short replies must match exactly so e.g. "Yes, Paris" vs "No, London" never collides.
    if (Math.min(savedWords.length, curWords.length) < 6) {
      if (savedWords.length !== curWords.length) return false;
      for (let i = 0; i < savedWords.length; i++) {
        if (savedWords[i] !== curWords[i]) return false;
      }
      return true;
    }
    const lenRatio = Math.min(savedWords.length, curWords.length) / Math.max(savedWords.length, curWords.length);
    const savedSet = new Set(savedWords);
    const curSet = new Set(curWords);
    let overlap = 0;
    for (const w of savedSet) {
      if (curSet.has(w)) overlap += 1;
    }
    const union = savedSet.size + curSet.size - overlap;
    if (lenRatio >= 0.65 && union > 0 && overlap / union >= 0.72) return true;
    // Allow peripheral content (e.g. a Skill card description) hydrating later if the opening & prose remain intact.
    const minUnique = Math.min(savedSet.size, curSet.size);
    const savedHead = savedWords.slice(0, 6).join(' ');
    const curHead = curWords.slice(0, 6).join(' ');
    return minUnique >= 10 && savedHead === curHead && overlap / minUnique >= 0.9;
  };
})();
