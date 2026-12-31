(() => {
  if (window.__cobaltFpApplied) return;
  window.__cobaltFpApplied = true;
  const seed = (Math.floor(Math.random() * 255) + 1) & 1;

  const perturb = (canvas) => {
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx || canvas.width < 8 || canvas.height < 8 || canvas.width > 512 || canvas.height > 512) return;
      const img = ctx.getImageData(0, 0, Math.min(8, canvas.width), Math.min(8, canvas.height));
      if (img?.data?.length >= 4) {
        img.data[0] = img.data[0] ^ seed;
        ctx.putImageData(img, 0, 0);
      }
    } catch {

    }
  };

  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function (...args) {
    if (this.width <= 320 && this.height <= 120) perturb(this);
    return origToDataURL.apply(this, args);
  };

  const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
  CanvasRenderingContext2D.prototype.getImageData = function (x, y, w, h) {
    const res = origGetImageData.call(this, x, y, w, h);
    if (w <= 300 && h <= 120 && res?.data?.length >= 16) {
      res.data[0] = res.data[0] ^ seed;
    }
    return res;
  };
})();
