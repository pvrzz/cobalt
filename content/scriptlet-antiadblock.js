(() => {
  if (window.__cobaltAntiAbApplied) return;
  try {
    Object.defineProperty(window, '__cobaltAntiAbApplied', { value: true, enumerable: false, configurable: false });
  } catch {
    return;
  }

  const noop = () => {};
  const defGlobal = (name, value) => {
    try {
      if (name in window && window[name] !== undefined && window[name] !== null) return;
      Object.defineProperty(window, name, {
        get: () => value,
        set: noop,
        configurable: true,
        enumerable: false,
      });
    } catch {

    }
  };

  defGlobal('canRunAds', true);
  defGlobal('isAdBlockActive', false);
  defGlobal('adblock', false);
  defGlobal('adBlockEnabled', false);
  defGlobal('adblockDetected', false);
  defGlobal('google_ad_status', 1);

  const stubDetector = {
    onDetected: () => stubDetector,
    onNotDetected: (cb) => { if (typeof cb === 'function') setTimeout(cb, 1); return stubDetector; },
    on: (_detected, cb) => { if (!_detected && typeof cb === 'function') setTimeout(cb, 1); return stubDetector; },
    check: () => false,
    emitEvent: noop,
    clearEvent: noop,
    setOption: () => stubDetector,
  };
  defGlobal('blockAdBlock', stubDetector);
  defGlobal('fuckAdBlock', stubDetector);
  defGlobal('sniffAdBlock', stubDetector);

  if (/(^|\.)youtube\.com$/i.test(location.hostname)) {
    const checkYtAd = () => {
      const player = document.querySelector('.html5-video-player');
      if (!player) return;
      if (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')) {
        const video = player.querySelector('video');
        if (video && Number.isFinite(video.duration) && video.duration > 0) {
          try { video.currentTime = video.duration; } catch {  }
        }
        const skipBtn = document.querySelector(
          '.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, button[id^="skip-button"]'
        );
        if (skipBtn && typeof skipBtn.click === 'function') skipBtn.click();
      }
    };
    setInterval(checkYtAd, 450);
  }

  const origSetTimeout = window.setTimeout;
  window.setTimeout = function patchedSetTimeout(fn, delay, ...args) {
    if (typeof fn === 'string' && /adblock|antiadblock|blockadblock/i.test(fn)) return 0;
    if (typeof fn === 'function') {
      try {
        const src = Function.prototype.toString.call(fn);
        if (src.length < 1800 && /(adblockDetected|blockAdBlock|fuckAdBlock|isAdBlockActive|please disable your ad ?blocker)/i.test(src)) {
          return 0;
        }
      } catch {

      }
    }
    return origSetTimeout.call(this, fn, delay, ...args);
  };
})();
