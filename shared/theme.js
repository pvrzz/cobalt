export const ACCENT_PRESETS = [
  { id: 'cobalt', label: 'Cobalt Blue', light: '#0b57d0', dark: '#a8c7fa', toggleDark: '#669df6', toggleLight: '#0b57d0', swatch: '#3b82f6' },
  { id: 'emerald', label: 'Emerald Green', light: '#146c2e', dark: '#6dd58c', toggleDark: '#5ec97e', toggleLight: '#188038', swatch: '#4cc373' },
  { id: 'lavender', label: 'Lavender', light: '#6750a4', dark: '#d0bcff', toggleDark: '#b69df8', toggleLight: '#6750a4', swatch: '#9c7ce8' },
  { id: 'teal', label: 'Teal', light: '#006874', dark: '#7fd4dc', toggleDark: '#5fc2cc', toggleLight: '#006874', swatch: '#2fa8b4' },
  { id: 'rose', label: 'Rose', light: '#b3261e', dark: '#f2b8b5', toggleDark: '#e99691', toggleLight: '#c5221f', swatch: '#e06c65' },
  { id: 'amber', label: 'Amber', light: '#8f5e00', dark: '#f6c96c', toggleDark: '#e8b54f', toggleLight: '#b06000', swatch: '#e5aa3b' },
  { id: 'slate', label: 'Graphite', light: '#444746', dark: '#c4c7c5', toggleDark: '#9aa0a6', toggleLight: '#5f6368', swatch: '#7d8287' },
  { id: 'system', label: 'System accent', light: 'AccentColor', dark: 'AccentColor', toggleDark: 'AccentColor', toggleLight: 'AccentColor', swatch: 'conic-gradient(from 0deg, #4285f4, #34a853, #fbbc04, #ea4335, #4285f4)' },
  { id: 'custom', label: 'Custom color', light: '#0b57d0', dark: '#a8c7fa', toggleDark: '#669df6', toggleLight: '#0b57d0', swatch: '#6366f1' },
];

export const FONT_PRESETS = [
  { id: 'system', label: 'Match Browser / System UI', css: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif' },
  { id: 'roboto', label: 'Roboto', css: '"Roboto", "Segoe UI", system-ui, sans-serif' },
  { id: 'segoe', label: 'Segoe UI', css: '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif' },
  { id: 'inter', label: 'Clean Sans (SF / Helvetica)', css: '-apple-system, "SF Pro Text", "Helvetica Neue", "Segoe UI", sans-serif' },
  { id: 'mono', label: 'Monospace', css: 'ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, monospace' },
  { id: 'custom', label: 'Custom system font...', css: '' },
];

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { r: 59, g: 130, b: 246 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function deriveCustomPalette(hex, isDark) {
  const { r, g, b } = hexToRgb(hex);
  const { h, s } = rgbToHsl(r, g, b);
  const sat = Math.min(82, Math.max(20, s));
  if (isDark) {
    return {
      primary: hslToHex(h, sat, 79),
      onPrimary: hslToHex(h, sat, 14),
      primaryContainer: hslToHex(h, Math.min(48, sat), 28),
      onPrimaryContainer: hslToHex(h, sat, 92),
      toggleOn: hslToHex(h, sat, 79),
      toggleThumbOn: hslToHex(h, sat, 14),
      subtleTint: `hsla(${h}, ${Math.min(40, sat)}%, 65%, 0.14)`,
      focusRing: hslToHex(h, sat, 76),
    };
  }
  return {
    primary: hslToHex(h, sat, 40),
    onPrimary: '#ffffff',
    primaryContainer: hslToHex(h, Math.min(72, sat), 91),
    onPrimaryContainer: hslToHex(h, sat, 18),
    toggleOn: hslToHex(h, sat, 42),
    toggleThumbOn: '#ffffff',
    subtleTint: `hsla(${h}, ${Math.min(55, sat)}%, 45%, 0.10)`,
    focusRing: hslToHex(h, sat, 42),
  };
}

function presetPalette(preset, isDark) {
  if (preset.id === 'system') {
    return {
      primary: 'AccentColor',
      onPrimary: 'AccentColorText',
      primaryContainer: isDark ? 'color-mix(in srgb, AccentColor 24%, #1f1f1f)' : 'color-mix(in srgb, AccentColor 15%, #ffffff)',
      onPrimaryContainer: isDark ? '#e8eaed' : '#1f1f1f',
      toggleOn: 'AccentColor',
      toggleThumbOn: '#ffffff',
      subtleTint: isDark ? 'color-mix(in srgb, AccentColor 14%, transparent)' : 'color-mix(in srgb, AccentColor 10%, transparent)',
      focusRing: 'AccentColor',
    };
  }
  const baseHex = isDark ? preset.dark : preset.light;
  const derived = deriveCustomPalette(baseHex, isDark);
  derived.primary = baseHex;
  derived.toggleOn = baseHex;
  return derived;
}

export function resolveIsDark(mode = 'system') {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyTheme(settings = {}) {
  const mode = settings.themeMode || 'system';
  const isDark = resolveIsDark(mode);
  const root = document.documentElement;
  root.dataset.theme = isDark ? 'dark' : 'light';
  root.style.colorScheme = isDark ? 'dark' : 'light';

  const accentId = settings.accentPreset || 'cobalt';
  let palette;
  if (accentId === 'custom') {
    palette = deriveCustomPalette(settings.customAccent || '#3b82f6', isDark);
  } else {
    const preset = ACCENT_PRESETS.find((p) => p.id === accentId) || ACCENT_PRESETS[0];
    palette = presetPalette(preset, isDark);
  }

  root.style.setProperty('--c-primary', palette.primary);
  root.style.setProperty('--c-on-primary', palette.onPrimary);
  root.style.setProperty('--c-primary-container', palette.primaryContainer);
  root.style.setProperty('--c-on-primary-container', palette.onPrimaryContainer);
  root.style.setProperty('--c-toggle-on', palette.toggleOn);
  root.style.setProperty('--c-toggle-thumb-on', palette.toggleThumbOn);
  root.style.setProperty('--c-tint', palette.subtleTint);
  root.style.setProperty('--c-focus', palette.focusRing);

  const fontPreset = FONT_PRESETS.find((f) => f.id === (settings.fontPreset || 'system')) || FONT_PRESETS[0];
  let fontStack = fontPreset.css;
  if (settings.fontPreset === 'custom' && settings.customFont) {
    const safeName = settings.customFont.replace(/["'<>]/g, '').trim();
    fontStack = safeName ? `"${safeName}", system-ui, sans-serif` : FONT_PRESETS[0].css;
  }
  root.style.setProperty('--c-font', fontStack);
}

let mediaBound = false;
export function watchSystemTheme(getSettings) {
  if (mediaBound || !window.matchMedia) return;
  mediaBound = true;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    const s = typeof getSettings === 'function' ? getSettings() : {};
    if ((s.themeMode || 'system') === 'system') applyTheme(s);
  };
  mq.addEventListener('change', onChange);
}
