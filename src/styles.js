(function () {
  'use strict';

  const GRT = (globalThis.__GRT = globalThis.__GRT || {});

  GRT.PLAYER_CSS = `
    :host {
      all: initial;
    }

    *, *::before, *::after {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    .grt-root {
      --grt-bg: rgba(20, 21, 24, 0.94);
      --grt-surface: #0F1012;
      --grt-control: #1A1B1F;
      --grt-control-hover: #24262C;
      --grt-control-active: #2E3138;
      --grt-border: rgba(255, 255, 255, 0.08);
      --grt-border-strong: rgba(255, 255, 255, 0.14);
      --grt-text: #EDEDED;
      --grt-text-secondary: #A1A1AA;
      --grt-text-muted: #8E8E98;
      --grt-accent: #8AB4F8;
      --grt-accent-soft: rgba(138, 180, 248, 0.15);
      --grt-accent-border: rgba(138, 180, 248, 0.36);
      --grt-accent-text: #C8DEFF;
      --grt-green: #34D399;
      --grt-amber: #FBBF24;
      --grt-font: 'Inter', 'Google Sans Text', 'Segoe UI Variable Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;

      position: fixed;
      right: 20px;
      bottom: 20px;
      width: 316px;
      max-width: calc(100vw - 24px);
      font-family: var(--grt-font);
      font-size: 13px;
      line-height: 1.4;
      color: var(--grt-text);
      background: var(--grt-bg);
      -webkit-backdrop-filter: blur(20px) saturate(145%);
      backdrop-filter: blur(20px) saturate(145%);
      border: 1px solid var(--grt-border);
      border-radius: 14px;
      box-shadow:
        inset 0 1px 0 0 rgba(255, 255, 255, 0.12),
        0 18px 42px -10px rgba(0, 0, 0, 0.7),
        0 4px 12px -2px rgba(0, 0, 0, 0.42);
      pointer-events: auto;
      user-select: none;
      -webkit-user-select: none;
      direction: ltr;
      text-align: left;
      overflow: visible;
      transform-origin: bottom right;
      transition: opacity 150ms cubic-bezier(0.16, 1, 0.3, 1), transform 150ms cubic-bezier(0.16, 1, 0.3, 1);
      opacity: 1;
      transform: translate3d(0, 0, 0) scale(1);
    }

    .grt-root.grt-hidden {
      opacity: 0;
      transform: translate3d(0, 8px, 0) scale(0.97);
      pointer-events: none;
    }

    .grt-root.grt-minimized {
      width: max-content;
      min-width: 0;
      border-radius: 999px;
    }

    /* Header (draggable handle) */
    .grt-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 10px 8px 12px;
      background: rgba(255, 255, 255, 0.02);
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: 14px 14px 0 0;
      cursor: grab;
      touch-action: none;
    }

    .grt-header:active {
      cursor: grabbing;
    }

    .grt-minimized .grt-header {
      display: none;
    }

    .grt-title-group {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }

    .grt-status-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
      background: var(--grt-text-muted);
      transition: background 140ms ease, box-shadow 140ms ease;
    }

    .grt-status-dot.playing {
      background: var(--grt-accent);
      box-shadow: 0 0 8px rgba(138, 180, 248, 0.72);
      animation: grt-pulse 1.8s ease-in-out infinite;
    }

    .grt-status-dot.saved {
      background: var(--grt-green);
      box-shadow: 0 0 7px rgba(52, 211, 153, 0.45);
    }

    .grt-status-dot.stream {
      background: var(--grt-amber);
      box-shadow: 0 0 7px rgba(251, 191, 36, 0.55);
    }

    @keyframes grt-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.65; transform: scale(0.9); }
    }

    .grt-brand-icon {
      width: 14px;
      height: 14px;
      color: var(--grt-accent);
      flex-shrink: 0;
    }

    .grt-title {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: var(--grt-text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .grt-badge {
      font-size: 10px;
      font-weight: 500;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.09);
      color: var(--grt-text-secondary);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .grt-badge.is-hidden {
      display: none;
    }

    .grt-badge.is-stream {
      background: rgba(251, 191, 36, 0.12);
      border-color: rgba(251, 191, 36, 0.3);
      color: #FDE68A;
    }

    .grt-badge.is-saved {
      background: rgba(52, 211, 153, 0.11);
      border-color: rgba(52, 211, 153, 0.28);
      color: #A7F3D0;
    }

    .grt-header-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }

    .grt-icon-btn {
      appearance: none;
      -webkit-appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      border-radius: 7px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--grt-text-secondary);
      cursor: pointer;
      transition: background 110ms ease, color 110ms ease, border-color 110ms ease, transform 80ms ease;
    }

    .grt-icon-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.07);
      border-color: rgba(255, 255, 255, 0.08);
      color: var(--grt-text);
    }

    .grt-icon-btn:active:not(:disabled) {
      transform: scale(0.94);
      background: rgba(255, 255, 255, 0.1);
    }

    .grt-icon-btn:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }

    .grt-icon-btn.is-success {
      color: var(--grt-green);
      background: rgba(52, 211, 153, 0.12);
    }

    .grt-icon-btn.is-error {
      color: #FCA5A5;
      background: rgba(239, 68, 68, 0.14);
    }

    .grt-sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    .grt-icon-btn.is-close:hover:not(:disabled) {
      color: #FCA5A5;
      background: rgba(239, 68, 68, 0.14);
      border-color: rgba(239, 68, 68, 0.24);
    }

    .grt-icon-btn svg {
      width: 14px;
      height: 14px;
      display: block;
    }

    button:focus-visible {
      outline: none;
      box-shadow:
        0 0 0 2px #141518,
        0 0 0 4px rgba(138, 180, 248, 0.78);
    }

    /* Main expanded body */
    .grt-body {
      padding: 12px 14px 11px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .grt-minimized .grt-body {
      display: none;
    }

    /* Scrubber */
    .grt-scrubber-wrap {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .grt-scrubber {
      position: relative;
      height: 22px;
      display: flex;
      align-items: center;
      cursor: pointer;
      touch-action: none;
    }

    .grt-scrubber.is-disabled {
      cursor: default;
      opacity: 0.5;
    }

    .grt-scrubber:focus-visible {
      outline: none;
      border-radius: 6px;
      box-shadow: 0 0 0 2px rgba(138, 180, 248, 0.55);
    }

    .grt-track {
      position: relative;
      width: 100%;
      height: 4px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.1);
      overflow: hidden;
      transition: height 110ms cubic-bezier(0.16, 1, 0.3, 1);
    }

    .grt-scrubber:hover:not(.is-disabled) .grt-track,
    .grt-scrubber.is-dragging .grt-track {
      height: 6px;
    }

    .grt-buffered-layer {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }

    .grt-buffered-seg {
      position: absolute;
      top: 0;
      bottom: 0;
      background: rgba(255, 255, 255, 0.2);
      border-radius: 999px;
    }

    .grt-progress-fill {
      position: absolute;
      top: 0;
      left: 0;
      bottom: 0;
      width: 0%;
      background: linear-gradient(90deg, #74A4F6 0%, #9CC1FA 100%);
      border-radius: 999px;
      pointer-events: none;
    }

    .grt-thumb {
      position: absolute;
      top: 50%;
      left: 0%;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #F4F7FF;
      border: 1.5px solid var(--grt-accent);
      box-shadow: 0 1px 6px rgba(0, 0, 0, 0.55), 0 0 0 0 rgba(138, 180, 248, 0.35);
      transform: translate(-50%, -50%) scale(0.85);
      pointer-events: none;
      transition: transform 110ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 110ms ease;
    }

    .grt-scrubber:hover:not(.is-disabled) .grt-thumb,
    .grt-scrubber.is-dragging .grt-thumb {
      transform: translate(-50%, -50%) scale(1.12);
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.6), 0 0 0 4px rgba(138, 180, 248, 0.22);
    }

    .grt-scrubber.is-disabled .grt-thumb {
      display: none;
    }

    .grt-hover-tip {
      position: absolute;
      bottom: 24px;
      left: 0;
      transform: translateX(-50%);
      padding: 2px 6px;
      border-radius: 5px;
      background: #212227;
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
      color: var(--grt-text);
      font-size: 11px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      pointer-events: none;
      opacity: 0;
      transition: opacity 90ms ease;
      white-space: nowrap;
    }

    .grt-hover-tip.visible {
      opacity: 1;
    }

    .grt-time-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: var(--grt-text-secondary);
      letter-spacing: 0.01em;
    }

    .grt-time-current {
      color: var(--grt-text);
    }

    /* Transport row */
    .grt-transport {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
    }

    .grt-ctrl-btn {
      appearance: none;
      -webkit-appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 2px;
      height: 32px;
      min-width: 32px;
      padding: 0 8px;
      border-radius: 9px;
      border: 1px solid var(--grt-border);
      background: var(--grt-control);
      box-shadow: inset 0 1px 0 0 rgba(255, 255, 255, 0.08);
      color: var(--grt-text);
      font-family: inherit;
      font-size: 11px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      transition: background 110ms ease, border-color 110ms ease, transform 75ms ease, color 110ms ease;
    }

    .grt-ctrl-btn:hover:not(:disabled) {
      background: var(--grt-control-hover);
      border-color: var(--grt-border-strong);
    }

    .grt-ctrl-btn:active:not(:disabled) {
      transform: scale(0.95);
      background: var(--grt-control-active);
    }

    .grt-ctrl-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }

    .grt-ctrl-btn svg {
      width: 14px;
      height: 14px;
      flex-shrink: 0;
    }

    .grt-play-btn {
      appearance: none;
      -webkit-appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      border-radius: 999px;
      border: 1px solid rgba(138, 180, 248, 0.42);
      background: linear-gradient(180deg, #9AC0FA 0%, #7BA9F7 100%);
      color: #0B1018;
      box-shadow:
        inset 0 1px 0 0 rgba(255, 255, 255, 0.45),
        0 4px 14px -2px rgba(138, 180, 248, 0.42);
      cursor: pointer;
      transition: filter 110ms ease, transform 75ms ease, box-shadow 110ms ease;
    }

    .grt-play-btn:hover:not(:disabled) {
      filter: brightness(1.06);
      box-shadow:
        inset 0 1px 0 0 rgba(255, 255, 255, 0.52),
        0 6px 18px -2px rgba(138, 180, 248, 0.55);
    }

    .grt-play-btn:active:not(:disabled) {
      transform: scale(0.94);
    }

    .grt-play-btn svg {
      width: 17px;
      height: 17px;
      display: block;
    }

    /* Speed pills segmented control */
    .grt-speed-row {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 2px;
      padding: 3px;
      border-radius: 9px;
      background: var(--grt-surface);
      border: 1px solid rgba(255, 255, 255, 0.06);
    }

    .grt-speed-btn {
      appearance: none;
      -webkit-appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 24px;
      border-radius: 6px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--grt-text-secondary);
      font-family: inherit;
      font-size: 11px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      transition: background 110ms ease, color 110ms ease, border-color 110ms ease, transform 75ms ease;
    }

    .grt-speed-btn:hover {
      color: var(--grt-text);
      background: rgba(255, 255, 255, 0.05);
    }

    .grt-speed-btn:active {
      transform: scale(0.94);
    }

    .grt-speed-btn.is-active {
      background: var(--grt-accent-soft);
      border-color: var(--grt-accent-border);
      color: var(--grt-accent-text);
      box-shadow: inset 0 1px 0 0 rgba(255, 255, 255, 0.12);
    }

    /* Footer shortcut hints */
    .grt-hint-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 6px 8px;
      font-size: 10px;
      color: var(--grt-text-muted);
      letter-spacing: 0.01em;
    }

    .grt-kbd {
      display: inline-flex;
      align-items: center;
      padding: 1px 4px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.09);
      color: var(--grt-text-secondary);
      font-family: ui-monospace, 'Cascadia Mono', 'SF Mono', Consolas, monospace;
      font-size: 9.5px;
      font-weight: 500;
      line-height: 1.25;
    }

    .grt-hint-item {
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }

    /* Minimized pill view */
    .grt-mini-bar {
      display: none;
      align-items: center;
      gap: 6px;
      padding: 5px 7px 5px 10px;
      cursor: grab;
      touch-action: none;
    }

    .grt-mini-bar:active {
      cursor: grabbing;
    }

    .grt-minimized .grt-mini-bar {
      display: flex;
    }

    .grt-mini-play {
      width: 26px;
      height: 26px;
      border-radius: 999px;
      border: 1px solid rgba(138, 180, 248, 0.42);
      background: var(--grt-accent-soft);
      color: var(--grt-accent-text);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
      transition: background 110ms ease, transform 75ms ease;
    }

    .grt-mini-play:hover {
      background: rgba(138, 180, 248, 0.25);
    }

    .grt-mini-play:active {
      transform: scale(0.92);
    }

    .grt-mini-play svg {
      width: 12px;
      height: 12px;
    }

    .grt-mini-time {
      font-size: 11px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: var(--grt-text);
      white-space: nowrap;
      padding: 0 2px;
    }

    .grt-mini-speed {
      font-size: 10.5px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      padding: 2px 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.09);
      color: var(--grt-text-secondary);
      white-space: nowrap;
    }

    @media (prefers-reduced-motion: reduce) {
      .grt-root,
      .grt-status-dot,
      .grt-track,
      .grt-thumb,
      .grt-hover-tip,
      .grt-icon-btn,
      .grt-ctrl-btn,
      .grt-play-btn,
      .grt-mini-play,
      .grt-speed-btn {
        transition: none !important;
        animation: none !important;
      }
    }
  `;
})();
