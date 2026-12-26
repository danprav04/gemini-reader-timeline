(function () {
  'use strict';

  const GRT = (globalThis.__GRT = globalThis.__GRT || {});
  const { CONSTANTS, formatTime, formatSpeed } = GRT;

  const ICONS = {
    sparkWave: {
      attrs: { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' },
      nodes: [['path', { d: 'M2.5 6.5v3M5.25 4v8M8 2.5v11M10.75 4.8v6.4M13.5 6.8v2.4' }]],
    },
    play: {
      attrs: { viewBox: '0 0 16 16', fill: 'currentColor' },
      nodes: [['path', { d: 'M4.2 2.8a.75.75 0 0 1 1.13-.65l8.1 4.95a.75.75 0 0 1 0 1.28l-8.1 4.95A.75.75 0 0 1 4.2 12.7V2.8Z' }]],
    },
    pause: {
      attrs: { viewBox: '0 0 16 16', fill: 'currentColor' },
      nodes: [
        ['rect', { x: '3.5', y: '2.5', width: '3.2', height: '11', rx: '1.1' }],
        ['rect', { x: '9.3', y: '2.5', width: '3.2', height: '11', rx: '1.1' }],
      ],
    },
    replay: {
      attrs: { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      nodes: [
        ['path', { d: 'M3.2 8a4.8 4.8 0 1 0 1.4-3.4L3 6.2' }],
        ['path', { d: 'M3 2.8v3.4h3.4' }],
      ],
    },
    back5: {
      attrs: { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      nodes: [
        ['path', { d: 'M7.5 3.6 3.5 8l4 4.4' }],
        ['path', { d: 'M12.5 3.6 8.5 8l4 4.4' }],
      ],
    },
    fwd5: {
      attrs: { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      nodes: [
        ['path', { d: 'M3.5 3.6 7.5 8l-4 4.4' }],
        ['path', { d: 'M8.5 3.6 12.5 8l-4 4.4' }],
      ],
    },
    download: {
      attrs: { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      nodes: [
        ['path', { d: 'M8 2.5v7.6' }],
        ['path', { d: 'm4.8 7.3 3.2 3.2 3.2-3.2' }],
        ['path', { d: 'M2.8 12.8h10.4' }],
      ],
    },
    check: {
      attrs: { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      nodes: [['path', { d: 'm3.2 8.4 3.1 3.1 6.5-6.9' }]],
    },
    minimize: {
      attrs: { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' },
      nodes: [['path', { d: 'M3.5 8.5h9' }]],
    },
    expand: {
      attrs: { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      nodes: [['path', { d: 'M9.5 3h3.5v3.5M6.5 13H3V9.5M13 3 9 7M3 13l4-4' }]],
    },
    close: {
      attrs: { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' },
      nodes: [['path', { d: 'm4 4 8 8M12 4l-8 8' }]],
    },
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function createSvgIcon(iconName) {
    const def = ICONS[iconName];
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries(def.attrs)) {
      svg.setAttribute(k, v);
    }
    for (const [tag, attrs] of def.nodes) {
      const child = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        child.setAttribute(k, v);
      }
      svg.appendChild(child);
    }
    return svg;
  }

  function el(tag, className, attrs) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    return node;
  }

  function setIcon(node, iconName) {
    if (node.dataset.grtIcon === iconName) return;
    node.dataset.grtIcon = iconName;
    node.replaceChildren(createSvgIcon(iconName));
  }

  function clamp(val, min, max) {
    if (max < min) return min;
    return Math.max(min, Math.min(max, val));
  }

  class FloatingPlayer {
    constructor(callbacks, initialPrefs) {
      this.cb = callbacks;
      this.host = null;
      this.shadow = null;
      this.refs = null;
      this.state = {
        hasClip: false,
        dismissed: false,
        paused: true,
        ended: false,
        currentTime: 0,
        duration: null,
        durationIsFinite: false,
        durationIsInfinity: false,
        isStream: false,
        playbackRate: initialPrefs.playbackRate || CONSTANTS.DEFAULT_SPEED,
        buffered: [],
        seekable: [],
        seekableStart: 0,
        seekableEnd: 0,
        canSeek: false,
        canDownload: false,
        canResume: false,
        isFallback: false,
        liveDead: false,
      };
      this.minimized = Boolean(initialPrefs.minimized);
      this.position = initialPrefs.position || null; // { right, bottom }
      this.isDraggingCard = false;
      this.isDraggingScrub = false;
      this.scrubPreviewTime = null;
      this.anchorTime = 0;
      this.anchorWallMs = 0;
      this.rafId = null;
      this.downloadFeedbackTimer = null;
      this.boundOnResize = () => this.applyPosition();
      this.windowListenersAttached = false;
    }

    ensureMounted() {
      if (this.host && this.host.isConnected) return true;
      const mountParent = document.documentElement || document.body;
      if (!mountParent) return false;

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
          'z-index: 2147483647 !important;' +
          'pointer-events: none !important;';
        const shadow = host.attachShadow({ mode: 'closed' });
        const styleEl = document.createElement('style');
        styleEl.textContent = GRT.PLAYER_CSS;
        shadow.appendChild(styleEl);

        this.host = host;
        this.shadow = shadow;
        this.buildDom(shadow);
      }

      mountParent.appendChild(this.host);
      if (!this.windowListenersAttached) {
        window.addEventListener('resize', this.boundOnResize, { passive: true });
        this.windowListenersAttached = true;
      }
      this.applyPosition();
      return true;
    }

    buildDom(shadow) {
      const root = el('div', 'grt-root grt-hidden', {
        role: 'region',
        'aria-label': 'Reader Timeline audio controller',
      });
      if (this.minimized) root.classList.add('grt-minimized');

      // --- Header (drag handle) ---
      const header = el('div', 'grt-header', {
        title: 'Drag to move · Double-click to reset position',
      });

      const titleGroup = el('div', 'grt-title-group');
      const statusDot = el('span', 'grt-status-dot');
      const brandIcon = el('span', 'grt-brand-icon');
      brandIcon.appendChild(createSvgIcon('sparkWave'));
      const title = el('span', 'grt-title');
      title.textContent = 'Reader Timeline';
      const badge = el('span', 'grt-badge is-hidden');
      titleGroup.append(statusDot, brandIcon, title, badge);

      const headerActions = el('div', 'grt-header-actions');

      const downloadBtn = el('button', 'grt-icon-btn', {
        type: 'button',
        'aria-label': 'Download audio clip',
        title: 'Download audio clip',
      });
      setIcon(downloadBtn, 'download');

      const minimizeBtn = el('button', 'grt-icon-btn', {
        type: 'button',
        'aria-label': 'Collapse player',
        title: 'Collapse player',
      });
      setIcon(minimizeBtn, 'minimize');

      const closeBtn = el('button', 'grt-icon-btn is-close', {
        type: 'button',
        'aria-label': 'Hide player',
        title: 'Hide player (reappears on next Listen)',
      });
      setIcon(closeBtn, 'close');

      headerActions.append(downloadBtn, minimizeBtn, closeBtn);
      header.append(titleGroup, headerActions);

      // --- Body ---
      const body = el('div', 'grt-body');

      // Scrubber
      const scrubberWrap = el('div', 'grt-scrubber-wrap');
      const scrubber = el('div', 'grt-scrubber', {
        role: 'slider',
        tabindex: '0',
        'aria-label': 'Audio timeline',
        'aria-valuemin': '0',
        'aria-valuemax': '0',
        'aria-valuenow': '0',
        'aria-valuetext': '0:00',
      });
      const track = el('div', 'grt-track');
      const bufferedLayer = el('div', 'grt-buffered-layer');
      const progressFill = el('div', 'grt-progress-fill');
      track.append(bufferedLayer, progressFill);
      const thumb = el('div', 'grt-thumb');
      const hoverTip = el('div', 'grt-hover-tip');
      scrubber.append(track, thumb, hoverTip);

      const timeRow = el('div', 'grt-time-row');
      const timeCurrent = el('span', 'grt-time-current');
      timeCurrent.textContent = '0:00';
      const timeDuration = el('span', 'grt-time-duration');
      timeDuration.textContent = '0:00';
      timeRow.append(timeCurrent, timeDuration);
      scrubberWrap.append(scrubber, timeRow);

      // Transport
      const transport = el('div', 'grt-transport');

      const replayBtn = el('button', 'grt-ctrl-btn', {
        type: 'button',
        'aria-label': 'Replay from start',
        title: 'Replay from start',
      });
      replayBtn.appendChild(createSvgIcon('replay'));

      const backBtn = el('button', 'grt-ctrl-btn', {
        type: 'button',
        'aria-label': `Skip backward ${CONSTANTS.SKIP_SECONDS} seconds`,
        title: `Skip back ${CONSTANTS.SKIP_SECONDS}s (Alt+←)`,
      });
      const backIcon = el('span');
      backIcon.appendChild(createSvgIcon('back5'));
      const backLbl = el('span');
      backLbl.textContent = `-${CONSTANTS.SKIP_SECONDS}s`;
      backBtn.append(backIcon, backLbl);

      const playBtn = el('button', 'grt-play-btn', {
        type: 'button',
        'aria-label': 'Play',
        title: 'Play / Pause (Alt+Space)',
      });
      setIcon(playBtn, 'play');

      const fwdBtn = el('button', 'grt-ctrl-btn', {
        type: 'button',
        'aria-label': `Skip forward ${CONSTANTS.SKIP_SECONDS} seconds`,
        title: `Skip forward ${CONSTANTS.SKIP_SECONDS}s (Alt+→)`,
      });
      const fwdLbl = el('span');
      fwdLbl.textContent = `+${CONSTANTS.SKIP_SECONDS}s`;
      const fwdIcon = el('span');
      fwdIcon.appendChild(createSvgIcon('fwd5'));
      fwdBtn.append(fwdLbl, fwdIcon);

      transport.append(replayBtn, backBtn, playBtn, fwdBtn);

      // Speed pills
      const speedRow = el('div', 'grt-speed-row', {
        role: 'group',
        'aria-label': 'Playback speed',
      });
      const speedBtns = [];
      for (const speed of CONSTANTS.SPEEDS) {
        const btn = el('button', 'grt-speed-btn', {
          type: 'button',
          'data-speed': String(speed),
          'aria-label': `Set playback speed to ${speed}x`,
          title: `Speed ${formatSpeed(speed)} (Alt+[ / Alt+])`,
        });
        btn.textContent = formatSpeed(speed);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.cb.onSetRate(speed);
        });
        speedBtns.push(btn);
        speedRow.appendChild(btn);
      }

      // Micro keyboard shortcut hints
      const hintRow = el('div', 'grt-hint-row');
      const addHint = (key, label) => {
        const item = el('span', 'grt-hint-item');
        const kbd = el('span', 'grt-kbd');
        kbd.textContent = key;
        const txt = el('span');
        txt.textContent = label;
        item.append(kbd, txt);
        hintRow.appendChild(item);
      };
      addHint('Alt+Space', 'Play');
      addHint('Alt+←/→', '±5s');
      addHint('Alt+[/]', 'Speed');
      addHint('Alt+Click', 'Jump to text');

      body.append(scrubberWrap, transport, speedRow, hintRow);

      // --- Minimized pill ---
      const miniBar = el('div', 'grt-mini-bar', {
        title: 'Drag to move · Double-click to reset position',
      });
      const miniDot = el('span', 'grt-status-dot');
      const miniPlayBtn = el('button', 'grt-mini-play', {
        type: 'button',
        'aria-label': 'Play',
        title: 'Play / Pause (Alt+Space)',
      });
      setIcon(miniPlayBtn, 'play');
      const miniTime = el('span', 'grt-mini-time');
      miniTime.textContent = '0:00 / 0:00';
      const miniSpeed = el('span', 'grt-mini-speed');
      miniSpeed.textContent = formatSpeed(this.state.playbackRate);
      const miniExpandBtn = el('button', 'grt-icon-btn', {
        type: 'button',
        'aria-label': 'Expand player',
        title: 'Expand player',
      });
      setIcon(miniExpandBtn, 'expand');
      const miniCloseBtn = el('button', 'grt-icon-btn is-close', {
        type: 'button',
        'aria-label': 'Hide player',
        title: 'Hide player (reappears on next Listen)',
      });
      setIcon(miniCloseBtn, 'close');

      const statusLive = el('div', 'grt-sr-only', {
        role: 'status',
        'aria-live': 'polite',
        'aria-atomic': 'true',
      });

      miniBar.append(miniDot, miniPlayBtn, miniTime, miniSpeed, miniExpandBtn, miniCloseBtn);

      root.append(header, body, miniBar, statusLive);
      shadow.appendChild(root);

      this.refs = {
        root,
        header,
        statusDot,
        badge,
        downloadBtn,
        minimizeBtn,
        closeBtn,
        scrubber,
        track,
        bufferedLayer,
        progressFill,
        thumb,
        hoverTip,
        timeCurrent,
        timeDuration,
        replayBtn,
        backBtn,
        playBtn,
        fwdBtn,
        speedBtns,
        miniBar,
        miniDot,
        miniPlayBtn,
        miniTime,
        miniSpeed,
        miniExpandBtn,
        miniCloseBtn,
        statusLive,
      };

      this.wireEvents();
    }

    wireEvents() {
      const r = this.refs;

      // Stop clicks/keydowns from confusing Gemini shortcuts when interacting inside player.
      r.root.addEventListener('mousedown', (e) => e.stopPropagation());
      r.root.addEventListener('click', (e) => e.stopPropagation());
      r.root.addEventListener('keydown', (e) => {
        if (!e.altKey && !e.ctrlKey && !e.metaKey) e.stopPropagation();
      });

      r.playBtn.addEventListener('click', () => this.cb.onToggle());
      r.miniPlayBtn.addEventListener('click', () => this.cb.onToggle());
      r.replayBtn.addEventListener('click', () => this.cb.onReplay());
      r.backBtn.addEventListener('click', () => this.cb.onSkip(-CONSTANTS.SKIP_SECONDS));
      r.fwdBtn.addEventListener('click', () => this.cb.onSkip(CONSTANTS.SKIP_SECONDS));
      r.downloadBtn.addEventListener('click', () => {
        if (!r.downloadBtn.disabled) this.cb.onDownload();
      });

      const toggleMinimize = () => {
        this.minimized = !this.minimized;
        r.root.classList.toggle('grt-minimized', this.minimized);
        this.cb.onMinimizedChange(this.minimized);
        requestAnimationFrame(() => this.applyPosition());
      };
      r.minimizeBtn.addEventListener('click', toggleMinimize);
      r.miniExpandBtn.addEventListener('click', toggleMinimize);

      const dismiss = () => this.cb.onDismiss();
      r.closeBtn.addEventListener('click', dismiss);
      r.miniCloseBtn.addEventListener('click', dismiss);

      // Drag handle wiring for both expanded header and minimized pill bar.
      this.wireDrag(r.header);
      this.wireDrag(r.miniBar);

      // Timeline scrubber pointer + keyboard interaction.
      this.wireScrubber();
    }

    wireDrag(handle) {
      let startX = 0;
      let startY = 0;
      let startRight = 0;
      let startBottom = 0;
      let activePointerId = null;

      handle.addEventListener('dblclick', (e) => {
        if (e.target.closest && e.target.closest('button')) return;
        this.position = null;
        this.applyPosition();
        this.cb.onPositionChange(null);
      });

      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest && e.target.closest('button')) return;
        e.stopPropagation();

        const rect = this.refs.root.getBoundingClientRect();
        activePointerId = e.pointerId;
        this.isDraggingCard = true;
        startX = e.clientX;
        startY = e.clientY;
        startRight = window.innerWidth - rect.right;
        startBottom = window.innerHeight - rect.bottom;
        try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      });

      handle.addEventListener('pointermove', (e) => {
        if (!this.isDraggingCard || e.pointerId !== activePointerId) return;
        e.stopPropagation();
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        this.position = {
          right: startRight - dx,
          bottom: startBottom - dy,
        };
        this.applyPosition();
      });

      const endDrag = (e) => {
        if (!this.isDraggingCard || e.pointerId !== activePointerId) return;
        e.stopPropagation();
        this.isDraggingCard = false;
        activePointerId = null;
        try { handle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        const clamped = this.applyPosition();
        if (clamped) {
          this.position = clamped;
          this.cb.onPositionChange(clamped);
        }
      };

      handle.addEventListener('pointerup', endDrag);
      handle.addEventListener('pointercancel', endDrag);
    }

    getTimelineScale() {
      const s = this.state;
      if (s.durationIsFinite && s.duration > 0) {
        return {
          min: 0,
          max: s.duration,
          seekMin: 0,
          seekMax: s.duration,
        };
      }
      const seekEnd = Number.isFinite(s.seekableEnd) && s.seekableEnd > 0 ? s.seekableEnd : 0;
      const seekStart = Number.isFinite(s.seekableStart) && s.seekableStart >= 0 ? s.seekableStart : 0;
      const max = Math.max(seekEnd, s.currentTime || 0, 0);
      return {
        min: 0,
        max,
        seekMin: seekStart,
        seekMax: seekEnd,
      };
    }

    ratioFromPointer(clientX) {
      const rect = this.refs.track.getBoundingClientRect();
      if (!rect || rect.width <= 0) return 0;
      return clamp((clientX - rect.left) / rect.width, 0, 1);
    }

    timeFromRatio(ratio) {
      const scale = this.getTimelineScale();
      if (scale.max <= 0) return 0;
      const raw = ratio * scale.max;
      if (scale.seekMax > scale.seekMin) {
        return clamp(raw, scale.seekMin, scale.seekMax);
      }
      return clamp(raw, 0, scale.max);
    }

    wireScrubber() {
      const scrubber = this.refs.scrubber;
      const tip = this.refs.hoverTip;
      let activePointerId = null;

      const updateHoverTip = (clientX) => {
        if (!this.state.canSeek) {
          tip.classList.remove('visible');
          return;
        }
        const ratio = this.ratioFromPointer(clientX);
        const t = this.timeFromRatio(ratio);
        tip.textContent = formatTime(t);
        tip.style.left = `${(ratio * 100).toFixed(2)}%`;
        tip.classList.add('visible');
      };

      scrubber.addEventListener('pointerenter', (e) => {
        updateHoverTip(e.clientX);
      });

      scrubber.addEventListener('pointerleave', () => {
        if (!this.isDraggingScrub) tip.classList.remove('visible');
      });

      scrubber.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !this.state.canSeek) return;
        e.preventDefault();
        e.stopPropagation();
        activePointerId = e.pointerId;
        this.isDraggingScrub = true;
        scrubber.classList.add('is-dragging');
        try { scrubber.setPointerCapture(e.pointerId); } catch { /* ignore */ }

        const ratio = this.ratioFromPointer(e.clientX);
        this.scrubPreviewTime = this.timeFromRatio(ratio);
        this.renderTimeline(this.scrubPreviewTime);
        updateHoverTip(e.clientX);
      });

      scrubber.addEventListener('pointermove', (e) => {
        updateHoverTip(e.clientX);
        if (!this.isDraggingScrub || e.pointerId !== activePointerId) return;
        e.preventDefault();
        e.stopPropagation();
        const ratio = this.ratioFromPointer(e.clientX);
        this.scrubPreviewTime = this.timeFromRatio(ratio);
        this.renderTimeline(this.scrubPreviewTime);
      });

      const commitScrub = (e, shouldSeek) => {
        if (!this.isDraggingScrub || e.pointerId !== activePointerId) return;
        e.stopPropagation();
        const target = this.scrubPreviewTime;
        this.isDraggingScrub = false;
        activePointerId = null;
        this.scrubPreviewTime = null;
        scrubber.classList.remove('is-dragging');
        try { scrubber.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        if (!scrubber.matches(':hover')) tip.classList.remove('visible');
        if (shouldSeek && Number.isFinite(target)) {
          this.state.currentTime = target;
          this.anchorTime = target;
          this.anchorWallMs = performance.now();
          this.renderTimeline(target);
          this.cb.onSeek(target);
        }
      };

      scrubber.addEventListener('pointerup', (e) => commitScrub(e, true));
      scrubber.addEventListener('pointercancel', (e) => commitScrub(e, false));

      scrubber.addEventListener('keydown', (e) => {
        if (!this.state.canSeek) return;
        const scale = this.getTimelineScale();
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          this.cb.onSkip(-CONSTANTS.SKIP_SECONDS);
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          this.cb.onSkip(CONSTANTS.SKIP_SECONDS);
        } else if (e.key === 'PageDown') {
          e.preventDefault();
          e.stopPropagation();
          this.cb.onSkip(-CONSTANTS.SKIP_SECONDS * 2);
        } else if (e.key === 'PageUp') {
          e.preventDefault();
          e.stopPropagation();
          this.cb.onSkip(CONSTANTS.SKIP_SECONDS * 2);
        } else if (e.key === 'Home') {
          e.preventDefault();
          e.stopPropagation();
          this.cb.onSeek(scale.seekMin || 0);
        } else if (e.key === 'End' && scale.seekMax > 0) {
          e.preventDefault();
          e.stopPropagation();
          this.cb.onSeek(scale.seekMax);
        }
      });
    }

    applyPosition() {
      if (!this.refs) return;
      const root = this.refs.root;
      const margin = CONSTANTS.VIEWPORT_MARGIN;
      const rect = root.getBoundingClientRect();
      const width = rect.width || (this.minimized ? 256 : 316);
      const height = rect.height || (this.minimized ? 40 : 172);

      const desiredRight = this.position ? this.position.right : CONSTANTS.DEFAULT_OFFSET_RIGHT;
      const desiredBottom = this.position ? this.position.bottom : CONSTANTS.DEFAULT_OFFSET_BOTTOM;
      const maxRight = Math.max(margin, window.innerWidth - width - margin);
      const maxBottom = Math.max(margin, window.innerHeight - height - margin);
      const right = Math.round(clamp(desiredRight, margin, maxRight));
      const bottom = Math.round(clamp(desiredBottom, margin, maxBottom));

      root.style.right = `${right}px`;
      root.style.bottom = `${bottom}px`;
      return { right, bottom };
    }

    updateState(nextState) {
      this.state = Object.assign({}, this.state, nextState);
      if (this.state.hasClip && !this.state.dismissed) {
        if (!this.ensureMounted()) return;
      }
      if (!this.refs) return;

      this.anchorTime = Number.isFinite(this.state.currentTime) ? this.state.currentTime : 0;
      this.anchorWallMs = performance.now();

      this.render();
      this.syncRaf();
    }

    setPlaybackRateLocal(rate) {
      this.state.playbackRate = rate;
      if (this.refs) this.render();
    }

    showDownloadFeedback(ok) {
      if (!this.refs) return;
      const btn = this.refs.downloadBtn;
      if (this.downloadFeedbackTimer !== null) {
        clearTimeout(this.downloadFeedbackTimer);
        this.downloadFeedbackTimer = null;
      }
      if (ok) {
        btn.classList.remove('is-error');
        setIcon(btn, 'check');
        btn.classList.add('is-success');
        btn.setAttribute('title', 'Saved audio clip');
        this.refs.statusLive.textContent = 'Audio clip saved.';
        this.downloadFeedbackTimer = setTimeout(() => {
          setIcon(btn, 'download');
          btn.classList.remove('is-success');
          btn.setAttribute('title', 'Download audio clip');
          this.downloadFeedbackTimer = null;
        }, 1600);
      } else {
        btn.classList.remove('is-success');
        setIcon(btn, 'download');
        btn.classList.add('is-error');
        btn.setAttribute('title', 'Could not download audio');
        this.refs.statusLive.textContent = 'Could not download audio clip.';
        this.downloadFeedbackTimer = setTimeout(() => {
          btn.classList.remove('is-error');
          btn.setAttribute('title', 'Download audio clip');
          this.downloadFeedbackTimer = null;
        }, 2000);
      }
    }

    syncRaf() {
      const shouldAnimate =
        this.refs &&
        this.state.hasClip &&
        !this.state.dismissed &&
        !this.state.paused &&
        !this.state.ended &&
        !this.isDraggingScrub;

      if (shouldAnimate) {
        if (this.rafId === null) {
          const step = () => {
            if (!this.refs || !this.state.hasClip || this.state.dismissed || this.state.paused || this.state.ended || this.isDraggingScrub) {
              this.rafId = null;
              return;
            }
            const elapsedSec = ((performance.now() - this.anchorWallMs) / 1000) * (this.state.playbackRate || 1);
            let predicted = this.anchorTime + Math.max(0, elapsedSec);
            if (this.state.durationIsFinite && this.state.duration > 0) {
              predicted = Math.min(predicted, this.state.duration);
            }
            this.renderTimeline(predicted);
            this.rafId = requestAnimationFrame(step);
          };
          this.rafId = requestAnimationFrame(step);
        }
      } else if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    renderBuffered(scale) {
      const layer = this.refs.bufferedLayer;
      const ranges = Array.isArray(this.state.buffered) && this.state.buffered.length > 0
        ? this.state.buffered
        : (Array.isArray(this.state.seekable) ? this.state.seekable : []);

      if (scale.max <= 0 || ranges.length === 0) {
        if (layer.childNodes.length > 0) layer.textContent = '';
        return;
      }

      // Reuse DOM nodes to avoid unnecessary churn during playback.
      while (layer.childNodes.length > ranges.length) {
        layer.removeChild(layer.lastChild);
      }
      for (let i = 0; i < ranges.length; i++) {
        let seg = layer.childNodes[i];
        if (!seg) {
          seg = el('div', 'grt-buffered-seg');
          layer.appendChild(seg);
        }
        const startPct = clamp((ranges[i][0] / scale.max) * 100, 0, 100);
        const endPct = clamp((ranges[i][1] / scale.max) * 100, 0, 100);
        seg.style.left = `${startPct.toFixed(2)}%`;
        seg.style.width = `${Math.max(0, endPct - startPct).toFixed(2)}%`;
      }
    }

    renderTimeline(displayTime) {
      const r = this.refs;
      const s = this.state;
      const scale = this.getTimelineScale();
      const safeTime = Number.isFinite(displayTime) && displayTime >= 0 ? displayTime : 0;

      let pct = 0;
      if (scale.max > 0) {
        pct = clamp((safeTime / scale.max) * 100, 0, 100);
      }
      r.progressFill.style.width = `${pct.toFixed(3)}%`;
      r.thumb.style.left = `${pct.toFixed(3)}%`;

      const curStr = formatTime(safeTime);
      let durStr;
      if (s.durationIsFinite && s.duration > 0) {
        durStr = formatTime(s.duration);
      } else if (s.seekableEnd > 0) {
        durStr = `${formatTime(s.seekableEnd)} · live`;
      } else if (s.isStream || s.durationIsInfinity) {
        durStr = 'Live';
      } else {
        durStr = '--:--';
      }

      r.timeCurrent.textContent = curStr;
      r.timeDuration.textContent = durStr;
      r.miniTime.textContent = s.durationIsFinite && s.duration > 0
        ? `${curStr} / ${durStr}`
        : (s.seekableEnd > 0 ? `${curStr} / ${formatTime(s.seekableEnd)}+` : curStr);

      r.scrubber.classList.toggle('is-disabled', !s.canSeek);
      r.scrubber.setAttribute('aria-disabled', s.canSeek ? 'false' : 'true');
      r.scrubber.setAttribute('aria-valuemin', String(Math.round(scale.seekMin || 0)));
      r.scrubber.setAttribute('aria-valuemax', String(Math.round(scale.seekMax || scale.max || 0)));
      r.scrubber.setAttribute('aria-valuenow', String(Math.round(safeTime)));
      r.scrubber.setAttribute('aria-valuetext', `${curStr} of ${durStr}`);

      this.renderBuffered(scale);
    }

    render() {
      const r = this.refs;
      const s = this.state;
      const visible = Boolean(s.hasClip && !s.dismissed);

      r.root.classList.toggle('grt-hidden', !visible);
      if (!visible) return;

      // Status dot & badge
      const isPlaying = !s.paused && !s.ended && !s.generating;
      const isGenerating = Boolean(s.generating);
      const isStreamingMode = !s.durationIsFinite && (s.isStream || s.durationIsInfinity);
      const isSavedMode = s.liveDead && s.canResume;

      for (const dot of [r.statusDot, r.miniDot]) {
        dot.classList.remove('playing', 'saved', 'stream');
        if (isPlaying) dot.classList.add('playing');
        else if (isGenerating || isStreamingMode) dot.classList.add('stream');
        else if (isSavedMode) dot.classList.add('saved');
      }

      r.badge.className = 'grt-badge';
      if (isGenerating) {
        r.badge.textContent = 'Preparing';
        r.badge.classList.add('is-stream');
      } else if (isStreamingMode) {
        r.badge.textContent = 'Live';
        r.badge.classList.add('is-stream');
      } else if (isSavedMode) {
        r.badge.textContent = 'Saved';
        r.badge.classList.add('is-saved');
      } else {
        r.badge.classList.add('is-hidden');
      }

      // Play / Pause state
      const playIcon = isPlaying ? 'pause' : 'play';
      const playLabel = isPlaying ? 'Pause' : (s.ended ? 'Replay' : 'Play');
      setIcon(r.playBtn, playIcon);
      r.playBtn.setAttribute('aria-label', playLabel);
      r.playBtn.setAttribute('title', `${playLabel} (Alt+Space)`);
      r.playBtn.disabled = !isPlaying && !s.canResume;

      setIcon(r.miniPlayBtn, playIcon);
      r.miniPlayBtn.setAttribute('aria-label', playLabel);
      r.miniPlayBtn.setAttribute('title', `${playLabel} (Alt+Space)`);
      r.miniPlayBtn.disabled = !isPlaying && !s.canResume;

      // Seek / transport buttons
      r.backBtn.disabled = !s.canSeek;
      r.fwdBtn.disabled = !s.canSeek;
      r.replayBtn.disabled = !s.canResume;

      // Download button
      r.downloadBtn.disabled = !s.canDownload;
      if (!r.downloadBtn.classList.contains('is-success') && !r.downloadBtn.classList.contains('is-error')) {
        r.downloadBtn.setAttribute(
          'title',
          s.canDownload ? 'Download audio clip' : 'Audio file not yet available for download'
        );
      }

      // Speed buttons
      for (const btn of r.speedBtns) {
        const val = Number(btn.dataset.speed);
        const active = Math.abs(val - s.playbackRate) < 0.005;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      r.miniSpeed.textContent = formatSpeed(s.playbackRate);

      // Timeline
      const displayTime = this.isDraggingScrub && this.scrubPreviewTime !== null
        ? this.scrubPreviewTime
        : s.currentTime;
      this.renderTimeline(displayTime);
    }
  }

  GRT.FloatingPlayer = FloatingPlayer;
})();
