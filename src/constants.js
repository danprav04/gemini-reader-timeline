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
    'TEMPLATE', 'MODEL-THOUGHTS', 'THOUGHTS-CONTAINER', 'TOOL-CALL',
    'TOOL-CALLS', 'AGENT-STEPS', 'ACTION-STEPS', 'TASK-STEPS',
    'TASK-PROGRESS', 'STEP-LIST', 'EXECUTION-STEPS', 'PROCESSING-STATE',
    'MAT-EXPANSION-PANEL', 'MAT-EXPANSION-PANEL-HEADER', 'MAT-PROGRESS-BAR',
    'MAT-PROGRESS-SPINNER', 'SKILL-CARD', 'SKILLS-CARD', 'SKILL-CHIP',
    'ATTACHMENT-CARD', 'ARTIFACT-CARD', 'SOURCE-CARD', 'SOURCES-CAROUSEL',
    'CITATION-CARD', 'SOURCE-FOOTNOTE', 'GEM-CARD', 'DRIVE-CARD',
    'FILE-CARD', 'MESSAGE-ACTIONS', 'RESPONSE-FOOTER', 'SEARCH-ENTRY-POINT',
    'NAV', 'ASIDE', 'FOOTER', 'DETAILS',
  ]);
  const SPOKEN_SKIP_ROLES = new Set([
    'button', 'toolbar', 'menu', 'status', 'progressbar', 'log', 'navigation',
  ]);
  const NON_SPOKEN_TOKEN_RE = /(?:^|[-_\s])(?:katex-mathml|mjx-assistive-mml|sr-only|cdk-visually-hidden|code-block-decoration|header-container|response-footer|action-buttons|thoughts?-container|model-thoughts?|thought-process|thoughts?-content|thoughts?-wrapper|thinking-(?:panel|container|block|process|header|steps?)|reasoning-(?:panel|container|block|content|steps?)|agent-(?:steps?|trace|progress|actions?|log|status)|task-(?:steps?|progress|log|status|card)|tool-(?:calls?|steps?|trace|use|card|output|result)|execution-(?:trace|steps?|log)|processing-state|step-(?:list|tracker|container|row)|progress-steps?|status-tracker|action-log|chain-of-thought|plan-steps?|work-log|skill-(?:card|chip|preview|attachment|widget|container|banner|footer)|skills-(?:card|list|container)|gem-card|attachment-(?:card|chip|preview|container|list)|artifact-(?:card|chip|preview|container)|file-(?:card|chip|preview|attachment)|drive-(?:card|chip|preview)|source-(?:card|chip|footnote|preview)|sources-(?:card|list|carousel|container)|citation-(?:card|chip|list)|footnote-chip|reference-card|immersive-entry-chip|canvas-card|generated-image|image-card|chart-card|widget-card|suggestion-card|follow-?up|related-prompts?|message-actions|feedback-buttons|extension-header|attribution-container|grounding-chips?|search-entry-point|google-search-widget)(?:$|[-_\s])/i;
  const BIDI_ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

  function hasNonSpokenClass(el) {
    if (!el.classList) return false;
    if (typeof el.classList[Symbol.iterator] === 'function') {
      for (const cls of el.classList) {
        if (NON_SPOKEN_TOKEN_RE.test(cls)) return true;
      }
      return false;
    }
    const rawCls = typeof el.className === 'string' ? el.className : '';
    if (rawCls && NON_SPOKEN_TOKEN_RE.test(rawCls)) return true;
    return false;
  }

  GRT.isNonSpokenSemanticElement = function isNonSpokenSemanticElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (SPOKEN_SKIP_TAGS.has(tag)) return true;
    if (tag && NON_SPOKEN_TOKEN_RE.test(tag)) return true;
    const ariaHidden = el.getAttribute && el.getAttribute('aria-hidden');
    if (ariaHidden === 'true') return true;
    const role = el.getAttribute && el.getAttribute('role');
    if (role && SPOKEN_SKIP_ROLES.has(String(role).toLowerCase())) return true;
    const testId = el.getAttribute && el.getAttribute('data-test-id');
    if (testId && NON_SPOKEN_TOKEN_RE.test(String(testId))) return true;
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
          // Keep the outermost prose container when e.g. .model-response-text is inside message-content.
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

  GRT.getSpokenContainers = function getSpokenContainers(respEl) {
    if (!respEl) return [];
    const primary = allNonSkippedMatches(respEl, 'message-content, .model-response-text');
    if (primary.length > 0) return primary;
    const secondary = allNonSkippedMatches(respEl, '.markdown');
    if (secondary.length > 0) return secondary;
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
    return allParts.join(' ').replace(BIDI_ZERO_WIDTH_RE, '').replace(/\s+/g, ' ').trim();
  };
})();
