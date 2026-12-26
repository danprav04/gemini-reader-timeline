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
})();
