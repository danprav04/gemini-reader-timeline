/*
 * Gemini Reader Timeline — Alt+Click text-to-audio seeking engine.
 * Works across English, Hebrew (RTL), mixed bidi text, lists, and math expressions.
 * Uses spoken-duration weighting + optional acoustic silence-gap alignment (zero DOM mutation).
 */
(function () {
  'use strict';

  const GRT = (globalThis.__GRT = globalThis.__GRT || {});
  const {
    formatTime,
    getSpokenContainers: sharedGetSpokenContainers,
    isNonSpokenSemanticElement: sharedIsNonSpokenSemantic,
  } = GRT;

  const RESPONSE_SELECTORS = [
    'model-response',
    'message-content',
    '.model-response-text',
    '[data-test-id="model-response"]',
    '.response-container',
    'article',
  ];

  const RESPONSE_OWNER_SELECTORS = [
    'model-response',
    '[data-test-id="model-response"]',
    '.response-container',
  ];

  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'SVG',
    'BUTTON',
    'INPUT',
    'TEXTAREA',
    'SELECT',
    'OPTION',
    'MAT-ICON',
    'AUDIO',
    'VIDEO',
    'CANVAS',
    'IFRAME',
    'TEMPLATE',
  ]);

  const SKIP_CLASS_NAMES = [
    'katex-mathml',
    'mjx-assistive-mml',
    'sr-only',
    'cdk-visually-hidden',
    'code-block-decoration',
    'header-container',
    'response-footer',
    'action-buttons',
  ];

  const BLOCK_TAGS = new Set([
    'P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'BLOCKQUOTE', 'PRE', 'TR', 'TD', 'TH', 'DT', 'DD', 'HR', 'BR',
    'SECTION', 'HEADER', 'FOOTER', 'ARTICLE', 'UL', 'OL', 'TABLE',
  ]);

  const INTERACTIVE_TAGS = new Set(['A', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'LABEL', 'SUMMARY']);
  const PROSE_PROTECTED_TAGS = new Set([
    'MODEL-RESPONSE', 'MODEL-RESPONSE-CONTENT', 'RESPONSE-CONTAINER',
    'STRUCTURED-CONTENT-CONTAINER', 'MESSAGE-CONTENT', 'PRE', 'CODE', 'CODE-BLOCK',
    'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'P', 'LI', 'UL', 'OL',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'STRONG', 'EM',
    'B', 'I', 'U', 'S', 'SUP', 'SUB', 'MARK', 'SMALL', 'LABEL', 'SPAN',
  ]);
  const TRACE_STATUS_RE = /^(?:complete|completed|finished|done|הושלם|in\s+progress|working\.{0,3}|thinking\.{0,3}|running\.{0,3})$/i;
  const CARD_PROTECTED_DESCENDANT_SEL = 'message-content, .model-response-text, .markdown, model-response, pre, code-block, table';

  const HEBREW_RE = /[\u0590-\u05FF]/;
  const LATIN_RE = /[A-Za-z]/;
  const DIGIT_RE = /[0-9]/;
  const WORD_CHAR_RE = /[A-Za-z0-9\u0590-\u05FF]/;
  const MATH_SYMBOL_RE = /[=+−×÷±≈≠≤≥<>∞∑∏∫√∂∇∆ΔΘΛΞΠΣΦΨΩαβγδεθλμνξπρστυφχψω∈∉⊂⊆∪∩→↔⇒⇔∀∃°^²³]/;
  const PAUSE_PUNCT_RE = /[,;:–—]/;
  const PAREN_PUNCT_RE = /[()[\]{}]/;
  const QUOTE_PUNCT_RE = /["'״׳]/;
  const SENTENCE_END_RE = /[.?!׃]/;
  const WHITESPACE_RE = /\s/;

  const LISTEN_LABEL_RE = /\b(listen|read\s*aloud|play\s*audio|stop\s*(?:listening|reading|audio)?|pause\s*(?:listening|reading|audio)?)\b|האזן|האזנה|הקרא|הקראה|עצור|השהה/i;

  // --- Spoken-weight calculation (exposed for unit tests) ---

  function charWeight(ch, nextCh, isInCodeBlock, prevCh) {
    if (WHITESPACE_RE.test(ch)) return 0.12;
    if (HEBREW_RE.test(ch)) {
      const code = ch.charCodeAt(0);
      // Hebrew punctuation geresh/gershayim/maqaf/sof-pasuq live inside U+0590..U+05FF.
      if (code === 0x05BE) return 0.15; // Maqaf (Hebrew hyphen)
      if (code === 0x05F3 || code === 0x05F4) {
        return (prevCh && WORD_CHAR_RE.test(prevCh)) || (nextCh && WORD_CHAR_RE.test(nextCh)) ? 0.05 : 0.2;
      }
      if (code === 0x05C3) return 6.5; // Sof pasuq
      // Niqqud/cantillation marks are silent combining marks; letters carry ~1.55x Latin duration.
      if (code >= 0x0591 && code <= 0x05C7) return 0;
      return isInCodeBlock ? 1.0 : 1.55;
    }
    if (LATIN_RE.test(ch)) return isInCodeBlock ? 0.55 : 1.0;
    if (DIGIT_RE.test(ch)) return 2.1;
    if (ch === '-') {
      // Hyphen inside words/slugs (e.g. small-steps-prep-course, brick-by-brick) is a soft separator, not minus.
      if (prevCh && nextCh && WORD_CHAR_RE.test(prevCh) && WORD_CHAR_RE.test(nextCh)) {
        return 0.15;
      }
      // Standalone/leading minus before a digit or expression (e.g. -5, x - y).
      return 4.2;
    }
    if (MATH_SYMBOL_RE.test(ch)) return 4.2;
    if (SENTENCE_END_RE.test(ch)) {
      // Avoid counting decimal points (e.g. 3.14) or abbreviations inside words as sentence breaks.
      if (ch === '.' && nextCh && !WHITESPACE_RE.test(nextCh)) return 0.4;
      return 6.5;
    }
    if (PAUSE_PUNCT_RE.test(ch)) return 2.2;
    if (PAREN_PUNCT_RE.test(ch)) return 0.7;
    if (QUOTE_PUNCT_RE.test(ch)) {
      // Hebrew geresh/gershayim and English apostrophes (e.g. צ'אט, א', צה"ל, don't) are orthographic, not pauses.
      if ((prevCh && WORD_CHAR_RE.test(prevCh)) || (nextCh && WORD_CHAR_RE.test(nextCh))) return 0.05;
      return 0.2;
    }
    return 0.8;
  }

  function hasNonTransparentColor(color) {
    if (!color || color === 'transparent') return false;
    const m = /^rgba?\(([^)]+)\)$/i.exec(String(color).trim());
    if (!m) return true;
    const parts = m[1].split(',').map((s) => Number(s.trim()));
    if (parts.length >= 4 && Number.isFinite(parts[3])) {
      return parts[3] > 0.02;
    }
    return true;
  }

  function hasCardSurface(el, cs) {
    if (!cs) return false;
    const radius = parseFloat(cs.borderTopLeftRadius || '0') || 0;
    const bg = cs.backgroundColor || '';
    let parentBg = '';
    try {
      if (el.parentElement) parentBg = window.getComputedStyle(el.parentElement).backgroundColor || '';
    } catch {
      parentBg = '';
    }
    const distinctBg = hasNonTransparentColor(bg) && bg !== parentBg;
    const borderW = parseFloat(cs.borderTopWidth || '0') || 0;
    const visibleBorder = borderW >= 1 && hasNonTransparentColor(cs.borderTopColor || '');
    return (distinctBg || visibleBorder) && radius >= 8;
  }

  function hasClippedTextDescendant(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return false;
    let nodes;
    try {
      nodes = el.querySelectorAll('div, p, span');
    } catch {
      return false;
    }
    const limit = Math.min(nodes.length, 24);
    for (let i = 0; i < limit; i++) {
      const child = nodes[i];
      try {
        const cs = window.getComputedStyle(child);
        const clamp = cs.webkitLineClamp || cs.getPropertyValue && cs.getPropertyValue('-webkit-line-clamp') || '';
        if (clamp && clamp !== 'none' && clamp !== '0') return true;
        if (cs.textOverflow === 'ellipsis') return true;
        if (
          (cs.overflow === 'hidden' || cs.overflowY === 'hidden') &&
          typeof child.scrollHeight === 'number' &&
          typeof child.clientHeight === 'number' &&
          child.clientHeight > 0 &&
          child.scrollHeight > child.clientHeight + 4
        ) {
          return true;
        }
      } catch {
        // Ignore computed-style errors.
      }
    }
    return false;
  }

  function containsProtectedProse(el) {
    if (!el || typeof el.querySelector !== 'function') return false;
    try {
      return Boolean(el.querySelector(CARD_PROTECTED_DESCENDANT_SEL));
    } catch {
      return false;
    }
  }

  function isAgentTraceElement(el) {
    if (!el || el.nodeType !== 1 || typeof el.querySelectorAll !== 'function') return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (PROSE_PROTECTED_TAGS.has(tag)) return false;
    if (el.classList && (el.classList.contains('markdown') || el.classList.contains('model-response-text'))) {
      return false;
    }
    if (containsProtectedProse(el)) return false;
    // Never swallow a container holding real prose paragraphs.
    try {
      if (el.querySelector('p')) return false;
    } catch {
      // Ignore query errors.
    }
    const totalLen = (el.textContent || '').trim().length;
    if (totalLen === 0 || totalLen > 900) return false;
    let hasIndicator = false;
    try {
      hasIndicator = Boolean(
        el.querySelector('svg, mat-icon, [fonticon], .google-symbols, .material-symbols-outlined, .material-icons, [aria-expanded], [role="progressbar"], [role="status"], mat-progress-bar, mat-progress-spinner'),
      );
    } catch {
      return false;
    }
    if (!hasIndicator) return false;
    let nodes;
    try {
      nodes = el.querySelectorAll('span, div, p, button, [role="status"]');
    } catch {
      return false;
    }
    const limit = Math.min(nodes.length, 40);
    for (let i = 0; i < limit; i++) {
      const n = nodes[i];
      // Check leaf-ish status labels (e.g. "Complete", "Completed", "הושלם").
      if (n.children && n.children.length > 1) continue;
      const txt = (n.textContent || '').trim();
      if (txt.length > 0 && txt.length <= 24 && TRACE_STATUS_RE.test(txt)) {
        return true;
      }
    }
    return false;
  }

  function isStandaloneCardElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (PROSE_PROTECTED_TAGS.has(tag)) return false;
    // Allow checking <a>, <div>, <section>, <article>, and custom elements (excluding protected prose/code tags).
    if (tag !== 'A' && tag !== 'DIV' && tag !== 'SECTION' && tag !== 'ARTICLE' && !tag.includes('-')) {
      return false;
    }
    if (el.classList && (el.classList.contains('markdown') || el.classList.contains('model-response-text') || el.classList.contains('code-block'))) {
      return false;
    }
    if (containsProtectedProse(el)) return false;
    // Never swallow a large multi-block response wrapper even if styled like a card.
    try {
      if (el.querySelector('h1, h2, h3, h4, ul, ol, blockquote')) return false;
    } catch {
      // Ignore query errors.
    }
    let cs;
    try {
      cs = window.getComputedStyle(el);
    } catch {
      return false;
    }
    const disp = String(cs.display || '');
    if (!disp || disp.startsWith('inline') || disp === 'contents' || disp === 'table-row' || disp === 'table-cell') {
      return false;
    }
    if (!hasCardSurface(el, cs)) return false;
    const textLen = (el.textContent || '').trim().length;
    if (textLen === 0) return false;
    // Check clipped/clamped cards before any length cap (e.g. an 18k-char Skill card clamped to 260px with "See more").
    if (hasClippedTextDescendant(el)) return true;
    if (textLen > 1400) return false;
    const role = el.getAttribute && String(el.getAttribute('role') || '').toLowerCase();
    const isInteractiveCard = (
      tag === 'A' ||
      role === 'button' ||
      role === 'link' ||
      (el.getAttribute && el.getAttribute('tabindex') === '0') ||
      cs.cursor === 'pointer'
    );
    if (isInteractiveCard) return true;
    // Non-interactive rounded surface card with an icon/avatar and no <p> prose block.
    if (typeof el.querySelector === 'function') {
      try {
        const hasIconOrImg = Boolean(
          el.querySelector('svg, mat-icon, img, [fonticon], .google-symbols, .material-symbols-outlined, .material-icons'),
        );
        const hasParagraph = Boolean(el.querySelector('p'));
        if (hasIconOrImg && !hasParagraph) return true;
      } catch {
        // Ignore query failures.
      }
    }
    return false;
  }

  function isSkippedElement(el, stopAt, allowStructural) {
    if (!el || el.nodeType !== 1) return false;
    if (sharedIsNonSpokenSemantic && sharedIsNonSpokenSemantic(el)) return true;
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    if (SKIP_TAGS.has(tag)) return true;
    const ariaHidden = el.getAttribute && el.getAttribute('aria-hidden');
    if (ariaHidden === 'true') return true;
    const role = el.getAttribute && el.getAttribute('role');
    if (role === 'button' || role === 'toolbar' || role === 'menu' || role === 'progressbar') return true;
    if (el.classList) {
      for (const cls of SKIP_CLASS_NAMES) {
        if (el.classList.contains(cls)) return true;
      }
    }
    try {
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return true;
    } catch {
      // Ignore computed-style errors in non-DOM test contexts.
    }
    // Structural guards catch obfuscated Agent trace ("Complete") and Skill/Attachment cards inside prose containers.
    if (allowStructural !== false && el !== stopAt && (isAgentTraceElement(el) || isStandaloneCardElement(el))) {
      return true;
    }
    return false;
  }

  function isInsideCode(el, stopAt) {
    let cur = el;
    while (cur && cur !== stopAt) {
      if (cur.nodeType === 1 && cur.tagName) {
        const t = cur.tagName.toUpperCase();
        // Only treat block code (<pre> or multi-line/block <code>) as fast code.
        // Inline <code> pills (e.g. `small-steps-prep-course`) are spoken at normal word pace.
        if (t === 'PRE') return true;
        if (t === 'CODE') {
          if (cur.textContent && cur.textContent.includes('\n')) return true;
          try {
            const disp = window.getComputedStyle(cur).display;
            if (disp === 'block') return true;
          } catch {
            // Ignore computed-style errors in non-DOM test contexts.
          }
        }
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isInlineDisplay(el) {
    try {
      const disp = window.getComputedStyle(el).display;
      if (disp && (disp.startsWith('inline') || disp === 'contents')) return true;
    } catch {
      // Ignore computed-style errors in non-DOM test contexts.
    }
    return false;
  }

  function findBlockAncestor(node, stopAt) {
    let cur = node && node.nodeType === 1 ? node : node ? node.parentElement : null;
    while (cur && cur !== stopAt) {
      if (cur.nodeType === 1 && BLOCK_TAGS.has(cur.tagName.toUpperCase()) && !isInlineDisplay(cur)) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return stopAt;
  }

  /**
   * Walks spoken text nodes inside `containerOrList` (one container or an ordered array),
   * computing cumulative weights and sentence/block breaks.
   */
  function buildSpeechMap(containerOrList, allowStructural = true) {
    const containers = Array.isArray(containerOrList)
      ? containerOrList.filter(Boolean)
      : (containerOrList ? [containerOrList] : []);
    const entries = []; // { node, startWeight, charOffsets: Float32Array (len+1) }
    const breaks = [];  // { weight, strength: 1 (sentence) | 2 (block/paragraph) }
    const seenNodes = new Set();
    let totalWeight = 0;
    let lastBlock = null;
    let sawContentInBlock = false;
    let lastBreakWeight = -1;

    const pushBreak = (weight, strength, bonus) => {
      if (totalWeight <= 0) return;
      if (weight - lastBreakWeight < 3) {
        // Upgrade existing close break if stronger (e.g. period right before paragraph end).
        if (breaks.length > 0 && strength > breaks[breaks.length - 1].strength) {
          breaks[breaks.length - 1].strength = strength;
        }
        return;
      }
      totalWeight += bonus;
      breaks.push({ weight: weight + bonus * 0.5, strength });
      lastBreakWeight = totalWeight;
    };

    for (let ci = 0; ci < containers.length; ci++) {
      const container = containers[ci];
      if (ci > 0 && sawContentInBlock) {
        pushBreak(totalWeight, 2, 7.5);
        sawContentInBlock = false;
        lastBlock = null;
      }
      const skipCache = new Map();
      const checkSkipped = (el) => {
        if (skipCache.has(el)) return skipCache.get(el);
        const res = isSkippedElement(el, container, allowStructural);
        skipCache.set(el, res);
        return res;
      };

      const walker = document.createTreeWalker(
        container,
        NodeFilter.SHOW_TEXT,
        {
          acceptNode(node) {
            const text = node.nodeValue;
            if (!text || !text.trim()) return NodeFilter.FILTER_SKIP;
            let cur = node.parentElement;
            while (cur && cur !== container) {
              if (checkSkipped(cur)) return NodeFilter.FILTER_REJECT;
              cur = cur.parentElement;
            }
            return NodeFilter.FILTER_ACCEPT;
          },
        },
      );

      let node;
      while ((node = walker.nextNode())) {
        if (seenNodes.has(node)) continue;
        seenNodes.add(node);

        const text = node.nodeValue || '';
        const block = findBlockAncestor(node, container);
        if (lastBlock && block !== lastBlock && sawContentInBlock) {
          pushBreak(totalWeight, 2, 7.5);
          sawContentInBlock = false;
        }
        lastBlock = block;

        const inCode = isInsideCode(node.parentElement, container);
        const startWeight = totalWeight;
        const charOffsets = new Float32Array(text.length + 1);
        charOffsets[0] = 0;

        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          const prevCh = i > 0 ? text[i - 1] : '';
          const nextCh = i + 1 < text.length ? text[i + 1] : '';
          const w = charWeight(ch, nextCh, inCode, prevCh);
          totalWeight += w;
          charOffsets[i + 1] = totalWeight - startWeight;

          if (!WHITESPACE_RE.test(ch)) sawContentInBlock = true;

          if (SENTENCE_END_RE.test(ch)) {
            const isDecimal = ch === '.' && nextCh && !WHITESPACE_RE.test(nextCh);
            if (!isDecimal && i + 1 < text.length && WHITESPACE_RE.test(nextCh)) {
              breaks.push({ weight: totalWeight, strength: 1 });
              lastBreakWeight = totalWeight;
            }
          }
        }

        entries.push({ node, startWeight, charOffsets, text });
      }
    }

    // Safety fallback: if structural heuristics ever excluded everything, retry with semantic-only filtering.
    if (allowStructural && entries.length === 0 && containers.length > 0) {
      return buildSpeechMap(containers, false);
    }

    // Remove trailing break right at the very end of the response.
    while (breaks.length > 0 && breaks[breaks.length - 1].weight >= totalWeight - 1) {
      breaks.pop();
    }

    // Deduplicate breaks that landed within 2 weight units of each other.
    const compactBreaks = [];
    for (const b of breaks) {
      if (compactBreaks.length > 0 && b.weight - compactBreaks[compactBreaks.length - 1].weight < 2) {
        if (b.strength > compactBreaks[compactBreaks.length - 1].strength) {
          compactBreaks[compactBreaks.length - 1] = b;
        }
      } else {
        compactBreaks.push(b);
      }
    }

    return { entries, totalWeight, breaks: compactBreaks };
  }

  /**
   * Aligns text sentence/paragraph breaks against real acoustic silence gaps (monotonic banded DP),
   * then maps `targetWeight` cleanly into `[0, duration]`.
   * Exported for direct unit testing.
   */
  function mapWeightToTime({ targetWeight, totalWeight, breaks, pauses, duration, snapToOnset }) {
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(totalWeight) || totalWeight <= 0) {
      return 0;
    }
    const clampedWeight = Math.max(0, Math.min(totalWeight, targetWeight));
    const baseTime = (clampedWeight / totalWeight) * duration;

    if (!Array.isArray(pauses) || pauses.length === 0) {
      return baseTime;
    }

    // Keep pauses sorted by mid time and within valid duration.
    const cleanPauses = pauses
      .filter((p) => p && Number.isFinite(p.start) && Number.isFinite(p.end) && Number.isFinite(p.mid) && p.end > p.start && p.start > 0.15 && p.end < duration - 0.15)
      .sort((a, b) => a.mid - b.mid);

    if (cleanPauses.length === 0) return baseTime;

    // 1. Build monotonic anchors using banded DP when there are text breaks.
    const textBreaks = Array.isArray(breaks)
      ? breaks.filter((b) => b && b.weight > 0 && b.weight < totalWeight).slice(0, 60)
      : [];
    const maxPauses = cleanPauses.slice(0, 120);

    let anchors = [{ w: 0, t: 0, onset: 0 }];

    if (textBreaks.length > 0 && maxPauses.length > 0) {
      const m = textBreaks.length;
      const n = maxPauses.length;
      const maxBand = Math.max(2.0, Math.min(6.0, duration * 0.12));

      // dp[i][j] = best score matching break i (0..m-1) to pause j (0..n-1)
      // Allow skipping breaks or pauses with a soft penalty so extra/missing pauses never poison alignment.
      const candidates = [];
      for (let i = 0; i < m; i++) {
        const expT = (textBreaks[i].weight / totalWeight) * duration;
        const list = [];
        for (let j = 0; j < n; j++) {
          const p = maxPauses[j];
          const diff = Math.abs(p.mid - expT);
          if (diff <= maxBand) {
            const distPenalty = (diff / maxBand) * 1.05;
            const pauseLen = p.end - p.start;
            // Base match reward so genuine shifted sentence breaks still align;
            // longer silences score higher for paragraph/block breaks than tiny breaths.
            const baseMatch = textBreaks[i].strength >= 2 ? 0.9 : 0.65;
            const strengthBonus = Math.min(0.75, pauseLen * 1.4);
            list.push({ j, score: baseMatch + strengthBonus - distPenalty });
          }
        }
        candidates.push(list);
      }

      const bestAt = Array.from({ length: m }, () => new Map());
      const prevAt = Array.from({ length: m }, () => new Map());

      for (let i = 0; i < m; i++) {
        for (const cand of candidates[i]) {
          let best = cand.score;
          let prev = null;
          for (let pi = i - 1; pi >= 0 && pi >= i - 4; pi--) {
            for (const [pj, pscore] of bestAt[pi]) {
              if (pj >= cand.j) continue;
              const gapRatio = (maxPauses[cand.j].mid - maxPauses[pj].mid) / duration;
              const wRatio = (textBreaks[i].weight - textBreaks[pi].weight) / totalWeight;
              // Penalize local tempo distortion between adjacent matched breaks.
              const tempoPenalty = Math.abs(gapRatio - wRatio) * 4.0;
              const total = pscore + cand.score - tempoPenalty - (i - pi - 1) * 0.15;
              if (total > best) {
                best = total;
                prev = { pi, pj };
              }
            }
          }
          if (best > 0) {
            bestAt[i].set(cand.j, best);
            if (prev) prevAt[i].set(cand.j, prev);
          }
        }
      }

      // Backtrack from highest-scoring matched break.
      let endBest = 0;
      let endNode = null;
      for (let i = 0; i < m; i++) {
        for (const [j, score] of bestAt[i]) {
          if (score > endBest) {
            endBest = score;
            endNode = { pi: i, pj: j };
          }
        }
      }

      const matched = [];
      let cur = endNode;
      while (cur) {
        const br = textBreaks[cur.pi];
        const p = maxPauses[cur.pj];
        matched.push({ w: br.weight, t: p.mid, onset: p.end });
        cur = prevAt[cur.pi].get(cur.pj) || null;
      }
      matched.reverse();
      anchors = anchors.concat(matched);
    }

    anchors.push({ w: totalWeight, t: duration, onset: duration });

    // 2. Interpolate between bracketing anchors.
    let lo = anchors[0];
    let hi = anchors[anchors.length - 1];
    for (let k = 0; k < anchors.length - 1; k++) {
      if (clampedWeight >= anchors[k].w && clampedWeight <= anchors[k + 1].w) {
        lo = anchors[k];
        hi = anchors[k + 1];
        break;
      }
    }

    const spanW = hi.w - lo.w;
    let mapped = spanW > 0
      ? lo.t + ((clampedWeight - lo.w) / spanW) * (hi.t - lo.t)
      : lo.t;

    // 3. Snap cleanly to speech onset when clicking right near the start of a sentence/paragraph.
    if (snapToOnset && lo.w > 0 && (clampedWeight - lo.w) <= 3.5 && lo.onset < duration) {
      mapped = lo.onset;
    } else if (snapToOnset && clampedWeight <= 3.5 && anchors.length > 1) {
      mapped = 0;
    } else if (hi.w - clampedWeight <= 0.1 && hi.w < totalWeight) {
      mapped = hi.onset;
    } else {
      // Gentle micro-snap if a real pause midpoint is within 0.35s.
      let nearest = null;
      let bestDist = 0.35;
      for (const p of cleanPauses) {
        const d = Math.abs(p.mid - mapped);
        if (d < bestDist) {
          bestDist = d;
          nearest = p;
        }
      }
      if (nearest && Math.abs(nearest.end - mapped) <= 0.45) {
        mapped = nearest.end;
      }
    }

    return Math.max(0, Math.min(duration, mapped));
  }

  function findResponseContainer(startEl) {
    if (!startEl || startEl.nodeType !== 1) return null;
    for (const sel of RESPONSE_SELECTORS) {
      try {
        const match = startEl.closest && startEl.closest(sel);
        if (match) {
          // Prefer inner message-content / markdown if available for tightest prose bounds.
          if (sel === 'model-response' || sel === '.response-container' || sel === 'article') {
            const inner = match.querySelector('message-content, .model-response-text, .markdown');
            if (inner && inner.contains(startEl)) return inner;
          }
          return match;
        }
      } catch {
        // Ignore invalid selector errors.
      }
    }
    return null;
  }

  function isInteractiveTarget(el) {
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      const tag = cur.tagName ? cur.tagName.toUpperCase() : '';
      if (INTERACTIVE_TAGS.has(tag)) return true;
      if (cur.isContentEditable) return true;
      const role = cur.getAttribute && cur.getAttribute('role');
      if (role === 'button' || role === 'link' || role === 'textbox' || role === 'searchbox' || role === 'combobox') return true;
      cur = cur.parentElement;
      depth += 1;
    }
    return false;
  }

  function caretFromPoint(x, y, fallbackContainer) {
    let result = null;
    if (typeof document.caretPositionFromPoint === 'function') {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos && pos.offsetNode) {
        if (pos.offsetNode.nodeType === 3) {
          return { node: pos.offsetNode, offset: pos.offset };
        }
        result = { node: pos.offsetNode, offset: pos.offset };
      }
    }
    if (typeof document.caretRangeFromPoint === 'function') {
      const range = document.caretRangeFromPoint(x, y);
      if (range && range.startContainer) {
        if (range.startContainer.nodeType === 3) {
          return { node: range.startContainer, offset: range.startOffset };
        }
        if (!result) result = { node: range.startContainer, offset: range.startOffset };
      }
    }
    // If the browser returned an Element node instead of a Text node, resolve the nearest text node inside it.
    if (result && result.node && result.node.nodeType === 1) {
      const el = result.node;
      if (el.childNodes && el.childNodes[result.offset] && el.childNodes[result.offset].nodeType === 3) {
        return { node: el.childNodes[result.offset], offset: 0 };
      }
      if (fallbackContainer && typeof document.createTreeWalker === 'function' && typeof NodeFilter !== 'undefined' && typeof document.createRange === 'function') {
        try {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
          let best = null;
          let bestDist = Infinity;
          let n;
          while ((n = walker.nextNode())) {
            if (!n.nodeValue || !n.nodeValue.trim() || !fallbackContainer.contains(n)) continue;
            const r = document.createRange();
            if (typeof r.selectNodeContents !== 'function') continue;
            r.selectNodeContents(n);
            const rects = r.getClientRects ? r.getClientRects() : [];
            for (const rect of rects) {
              const dx = x < rect.left ? rect.left - x : (x > rect.right ? x - rect.right : 0);
              const dy = y < rect.top ? rect.top - y : (y > rect.bottom ? y - rect.bottom : 0);
              const d = Math.hypot(dx, dy);
              if (d < bestDist) {
                bestDist = d;
                best = { node: n, offset: 0 };
              }
            }
          }
          if (best && bestDist <= 28) return best;
        } catch {
          // Ignore fallback errors.
        }
      }
    }
    return result;
  }

  function getWordBounds(text, offset) {
    const len = text.length;
    if (len === 0) return { start: 0, end: 0 };
    let idx = Math.max(0, Math.min(len - 1, offset));
    if (WHITESPACE_RE.test(text[idx]) && idx > 0 && !WHITESPACE_RE.test(text[idx - 1])) {
      idx -= 1;
    }
    if (WHITESPACE_RE.test(text[idx])) {
      return { start: idx, end: Math.min(len, idx + 1) };
    }
    let start = idx;
    while (start > 0 && !WHITESPACE_RE.test(text[start - 1])) start -= 1;
    let end = idx + 1;
    while (end < len && !WHITESPACE_RE.test(text[end])) end += 1;
    return { start, end };
  }

  function rectContainsPointNear(rect, x, y, pad) {
    return x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad;
  }

  // --- Closed Shadow DOM hover overlay (zero mutation of Gemini's DOM) ---

  class TextSeekOverlay {
    constructor() {
      this.host = null;
      this.shadow = null;
      this.rectsLayer = null;
      this.pill = null;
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
          'z-index: 2147483646 !important;' +
          'pointer-events: none !important;';
        const shadow = host.attachShadow({ mode: 'closed' });
        const style = document.createElement('style');
        style.textContent = `
          :host { all: initial; }
          .grt-ov-rect {
            position: fixed;
            border-radius: 4px;
            background: rgba(138, 180, 248, 0.24);
            border: 1px solid rgba(138, 180, 248, 0.55);
            box-shadow: 0 0 0 1px rgba(138, 180, 248, 0.12);
            pointer-events: none;
          }
          .grt-ov-pill {
            position: fixed;
            display: inline-flex;
            align-items: center;
            gap: 5px;
            padding: 3px 8px;
            border-radius: 999px;
            background: rgba(20, 21, 24, 0.94);
            border: 1px solid rgba(138, 180, 248, 0.42);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 6px 18px rgba(0, 0, 0, 0.55);
            color: #E8F0FE;
            font-family: 'Inter', 'Segoe UI Variable Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            font-size: 11px;
            font-weight: 500;
            font-variant-numeric: tabular-nums;
            line-height: 1.25;
            white-space: nowrap;
            pointer-events: none;
            transform: translate(-50%, -100%);
            direction: ltr;
          }
          .grt-ov-dot {
            width: 5px;
            height: 5px;
            border-radius: 50%;
            background: #8AB4F8;
            box-shadow: 0 0 6px rgba(138, 180, 248, 0.75);
          }
        `;
        const rectsLayer = document.createElement('div');
        const pill = document.createElement('div');
        pill.className = 'grt-ov-pill';
        const dot = document.createElement('span');
        dot.className = 'grt-ov-dot';
        const label = document.createElement('span');
        pill.append(dot, label);
        pill.style.display = 'none';

        shadow.append(style, rectsLayer, pill);
        this.host = host;
        this.shadow = shadow;
        this.rectsLayer = rectsLayer;
        this.pill = pill;
        this.label = label;
      }
      parent.appendChild(this.host);
      return true;
    }

    show(rects, anchorX, anchorY, text) {
      if (!this.ensureMounted()) return;
      this.rectsLayer.textContent = '';
      for (const r of rects) {
        if (!r || r.width < 1 || r.height < 1) continue;
        const box = document.createElement('div');
        box.className = 'grt-ov-rect';
        box.style.left = `${Math.round(r.left) - 2}px`;
        box.style.top = `${Math.round(r.top) - 1}px`;
        box.style.width = `${Math.round(r.width) + 4}px`;
        box.style.height = `${Math.round(r.height) + 2}px`;
        this.rectsLayer.appendChild(box);
      }

      const clampedX = Math.max(76, Math.min(window.innerWidth - 76, anchorX));
      const clampedY = Math.max(30, anchorY - 10);
      this.label.textContent = text;
      this.pill.style.left = `${Math.round(clampedX)}px`;
      this.pill.style.top = `${Math.round(clampedY)}px`;
      this.pill.style.display = 'inline-flex';
    }

    hide() {
      if (!this.host) return;
      this.rectsLayer.textContent = '';
      this.pill.style.display = 'none';
    }
  }

  function findClosestResponseOwner(el) {
    if (!el || typeof el.closest !== 'function') return null;
    for (const sel of RESPONSE_OWNER_SELECTORS) {
      try {
        const match = el.closest(sel);
        if (match) return match;
      } catch {
        // Ignore invalid selector errors.
      }
    }
    return null;
  }

  function getSpokenContainers(respEl) {
    if (sharedGetSpokenContainers) return sharedGetSpokenContainers(respEl);
    if (!respEl || !respEl.querySelector) return respEl ? [respEl] : [];
    const hit =
      respEl.querySelector('message-content, .model-response-text') ||
      respEl.querySelector('.markdown') ||
      respEl;
    return [hit];
  }

  function sameContainerList(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function canSeekState(state) {
    if (!state || !state.hasClip) return false;
    if (state.liveDead && state.canResume === false) return false;
    return true;
  }

  class TextSeeker {
    constructor(options) {
      this.getState = options.getState;
      this.getActiveResponseEl = typeof options.getActiveResponseEl === 'function'
        ? options.getActiveResponseEl
        : null;
      this.onSeek = options.onSeek;
      this.isEditableEventTarget = options.isEditableEventTarget;
      this.isEditablePointerTarget = typeof options.isEditablePointerTarget === 'function'
        ? options.isEditablePointerTarget
        : options.isEditableEventTarget;
      this.overlay = new TextSeekOverlay();
      this.activeResponseEl = null;
      this.pauses = [];
      this.pausesClipId = null;
      this.altHeld = false;
      this.lastPointer = null;
      this.cachedMap = null;
      this.cachedContainers = null;
      this.cachedClipId = null;
      this.cachedAtMs = 0;
      this.hoverRafId = null;

      this.wireListeners();
    }

    scheduleHoverUpdate() {
      if (this.hoverRafId !== null) return;
      const run = () => {
        this.hoverRafId = null;
        if (this.altHeld && this.lastPointer) {
          this.updateHover(this.lastPointer.x, this.lastPointer.y);
        }
      };
      if (typeof requestAnimationFrame === 'function') {
        this.hoverRafId = requestAnimationFrame(run);
      } else {
        run();
      }
    }

    setPauses(clipId, pauses) {
      this.pausesClipId = clipId;
      this.pauses = Array.isArray(pauses) ? pauses : [];
      if (this.altHeld && this.lastPointer) {
        this.updateHover(this.lastPointer.x, this.lastPointer.y);
      }
    }

    clearPausesIfNewClip(clipId) {
      if (this.pausesClipId !== clipId) {
        this.pausesClipId = clipId;
        this.pauses = [];
        this.cachedMap = null;
        this.cachedContainers = null;
        this.cachedClipId = null;
      }
    }

    getSpeechMap(containers, clipId) {
      const now = performance.now();
      if (
        sameContainerList(this.cachedContainers, containers) &&
        this.cachedClipId === clipId &&
        this.cachedMap &&
        now - this.cachedAtMs < 1500
      ) {
        return this.cachedMap;
      }
      const map = buildSpeechMap(containers);
      this.cachedContainers = containers;
      this.cachedClipId = clipId;
      this.cachedMap = map;
      this.cachedAtMs = now;
      return map;
    }

    getResolvedActiveResponse() {
      const el = this.getActiveResponseEl
        ? this.getActiveResponseEl()
        : this.activeResponseEl;
      return el && el.isConnected ? el : null;
    }

    resolveTargetAtPoint(x, y, rawEventTarget, debugInfo) {
      const fail = (reason, extra) => {
        if (debugInfo) {
          debugInfo.reason = reason;
          if (extra) Object.assign(debugInfo, extra);
        }
        return null;
      };
      const state = this.getState();
      if (!canSeekState(state)) return fail('state-cannot-seek', { hasClip: Boolean(state && state.hasClip), liveDead: Boolean(state && state.liveDead) });

      const activeResp = this.getResolvedActiveResponse();
      if (!activeResp) return fail('no-active-response');

      const elUnder = document.elementFromPoint(x, y);
      if (!elUnder) return fail('no-el-under');
      if (isInteractiveTarget(elUnder)) return fail('interactive-el', { elTag: elUnder.tagName || '' });

      // Strictly bind Alt hover / Alt+Click to the response whose audio is currently loaded/playing.
      if (!activeResp.contains(elUnder)) return fail('outside-active-response', { elTag: elUnder.tagName || '', respTag: activeResp.tagName || '' });
      const underOwner = findClosestResponseOwner(elUnder);
      if (underOwner && underOwner !== activeResp) return fail('foreign-owner', { elTag: elUnder.tagName || '', ownerTag: underOwner.tagName || '' });

      const containers = getSpokenContainers(activeResp);
      const container = containers.find((c) => c && c.contains(elUnder));
      if (!container) return fail('outside-spoken-containers', { elTag: elUnder.tagName || '', containersCount: containers.length });

      if (rawEventTarget) {
        const eventEl = rawEventTarget.nodeType === 1 ? rawEventTarget : rawEventTarget.parentElement;
        if (!eventEl || isInteractiveTarget(eventEl)) return fail('interactive-event-target');
        if (!activeResp.contains(eventEl) || !container.contains(eventEl)) return fail('event-target-mismatch', { eventTag: eventEl.tagName || '' });
        const eventOwner = findClosestResponseOwner(eventEl);
        if (eventOwner && eventOwner !== activeResp) return fail('event-target-foreign-owner');
      }

      const caret = caretFromPoint(x, y, container);
      if (!caret || caret.node.nodeType !== 3 || !container.contains(caret.node)) {
        return fail('no-text-caret', { caretType: caret && caret.node ? caret.node.nodeType : 0, inContainer: Boolean(caret && caret.node && container.contains(caret.node)) });
      }

      const map = this.getSpeechMap(containers, state.clipId);
      if (map.totalWeight <= 0) return fail('empty-speech-map', { containersCount: containers.length });

      const entry = map.entries.find((e) => e.node === caret.node);
      if (!entry) return fail('caret-not-in-speech-map', { entriesCount: map.entries.length, elTag: elUnder.tagName || '' });

      const bounds = getWordBounds(entry.text, caret.offset);
      const wordRange = document.createRange();
      wordRange.setStart(entry.node, bounds.start);
      wordRange.setEnd(entry.node, bounds.end);
      const rects = Array.from(wordRange.getClientRects());
      if (rects.length === 0) return fail('no-word-rects');

      // Require pointer to actually be near the highlighted word (avoids jumping from empty margins).
      if (!rects.some((r) => rectContainsPointNear(r, x, y, 22))) return fail('pointer-too-far-from-word');

      const targetWeight = entry.startWeight + entry.charOffsets[bounds.start];
      const topRect = rects[0];
      const anchorX = topRect.left + topRect.width / 2;
      const anchorY = topRect.top;

      if (!state.durationIsFinite || !state.duration || state.duration <= 0) {
        if (debugInfo) debugInfo.reason = 'duration-not-finite';
        return {
          rects,
          anchorX,
          anchorY,
          time: null,
          label: 'Wait for full audio',
          canJump: false,
        };
      }

      const time = mapWeightToTime({
        targetWeight,
        totalWeight: map.totalWeight,
        breaks: map.breaks,
        pauses: this.pausesClipId === state.clipId ? this.pauses : [],
        duration: state.duration,
        snapToOnset: true,
      });

      const willStart = Boolean(state.paused || state.ended || state.dismissed);

      return {
        rects,
        anchorX,
        anchorY,
        time,
        label: `${willStart ? 'Play' : 'Jump'} ~${formatTime(time)}`,
        canJump: true,
      };
    }

    updateHover(x, y) {
      if (!this.altHeld) {
        this.overlay.hide();
        return;
      }
      const target = this.resolveTargetAtPoint(x, y);
      if (!target) {
        this.overlay.hide();
        return;
      }
      this.overlay.show(target.rects, target.anchorX, target.anchorY, target.label);
    }

    trackListenButtonClick(event) {
      const raw = event.target;
      const target = raw && raw.nodeType === 1 ? raw : (raw && raw.parentElement ? raw.parentElement : null);
      if (!target || typeof target.closest !== 'function') return;
      const btn = target.closest('button, [role="button"]');
      if (!btn) return;
      const label = [
        btn.getAttribute('aria-label') || '',
        btn.getAttribute('title') || '',
        btn.getAttribute('mattooltip') || '',
        btn.textContent || '',
      ].join(' ');
      if (!LISTEN_LABEL_RE.test(label)) return;
      const resp = findResponseContainer(btn);
      if (resp) {
        this.activeResponseEl = resp;
        this.cachedContainers = null;
        this.cachedMap = null;
      }
    }

    wireListeners() {
      // Track which response's Listen button was clicked when no shared provider is supplied.
      if (!this.getActiveResponseEl) {
        window.addEventListener('click', (event) => this.trackListenButtonClick(event), true);
      }

      window.addEventListener('keydown', (event) => {
        if (event.key === 'Alt' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          if (this.isEditableEventTarget(event)) {
            this.altHeld = false;
            this.overlay.hide();
            return;
          }
          const state = this.getState();
          if (canSeekState(state)) {
            this.altHeld = true;
            if (this.lastPointer) this.updateHover(this.lastPointer.x, this.lastPointer.y);
          }
        } else if (event.ctrlKey || event.metaKey || event.key === 'Escape') {
          this.altHeld = false;
          this.overlay.hide();
        }
      }, true);

      window.addEventListener('keyup', (event) => {
        if (event.key === 'Alt') {
          this.altHeld = false;
          this.overlay.hide();
        }
      }, true);

      window.addEventListener('blur', () => {
        this.altHeld = false;
        this.overlay.hide();
      });

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this.altHeld = false;
          this.overlay.hide();
        }
      });

      window.addEventListener('pointermove', (event) => {
        this.lastPointer = { x: event.clientX, y: event.clientY };
        const isPureAlt = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
        if (isPureAlt && !this.altHeld) {
          const state = this.getState();
          if (canSeekState(state)) this.altHeld = true;
        } else if (!isPureAlt && this.altHeld) {
          this.altHeld = false;
        }
        if (this.altHeld) {
          this.scheduleHoverUpdate();
        } else {
          this.overlay.hide();
        }
      }, { passive: true });

      window.addEventListener('scroll', () => {
        if (this.altHeld && this.lastPointer) {
          this.scheduleHoverUpdate();
        }
      }, { passive: true, capture: true });

      // Suppress browser Alt+Click download/selection behavior ONLY when jumping on valid response text.
      // Check only the clicked target (not document.activeElement) so Alt+Click still works while the prompt box stays focused.
      window.addEventListener('mousedown', (event) => {
        if (event.button !== 0 || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (this.isEditablePointerTarget(event)) return;
        const rawTarget = (typeof event.composedPath === 'function' ? event.composedPath()[0] : null) || event.target;
        const target = this.resolveTargetAtPoint(event.clientX, event.clientY, rawTarget);
        if (!target || !target.canJump) return;
        event.preventDefault();
        event.stopPropagation();
      }, true);

      window.addEventListener('click', (event) => {
        if (event.button !== 0 || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (this.isEditablePointerTarget(event)) return;
        const rawTarget = (typeof event.composedPath === 'function' ? event.composedPath()[0] : null) || event.target;
        const debugInfo = {};
        const target = this.resolveTargetAtPoint(event.clientX, event.clientY, rawTarget, debugInfo);
        if (!target || !target.canJump) {
          if (typeof console !== 'undefined' && typeof console.info === 'function' && debugInfo.reason && debugInfo.reason !== 'state-cannot-seek') {
            console.info('[GRT] Alt+Click skipped:', debugInfo);
          }
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        this.overlay.hide();
        this.onSeek(target.time);
      }, true);
    }
  }

  GRT.TextSeeker = TextSeeker;
  GRT.textSeekMath = { charWeight, mapWeightToTime, buildSpeechMap, isAgentTraceElement, isStandaloneCardElement };
})();
