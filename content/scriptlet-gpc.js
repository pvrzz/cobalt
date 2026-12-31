(() => {
  if (window.__cobaltGpcApplied) return;
  window.__cobaltGpcApplied = true;
  const def = (name, val) => {
    try {
      Object.defineProperty(navigator, name, {
        get: () => val,
        configurable: true,
        enumerable: true,
      });
    } catch {

    }
  };
  def('globalPrivacyControl', true);
  def('doNotTrack', '1');
})();
