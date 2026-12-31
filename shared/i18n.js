export const SUPPORTED_LANGUAGES = [
  { id: 'auto', label: 'Match browser language' },
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' },
  { id: 'zh_CN', label: '简体中文' },
  { id: 'ja', label: '日本語' },
  { id: 'pt_BR', label: 'Português (Brasil)' },
];

let activeLang = 'auto';
let overrideMessages = null;
let fallbackMessages = null;

export async function initI18n(lang = 'auto') {
  const allowed = new Set(SUPPORTED_LANGUAGES.map((l) => l.id));
  activeLang = allowed.has(lang) ? lang : 'auto';
  overrideMessages = null;
  if (activeLang !== 'auto') {
    try {
      const url = chrome.runtime.getURL(`_locales/${activeLang}/messages.json`);
      const res = await fetch(url);
      if (res.ok) {
        overrideMessages = await res.json();
      }
    } catch {
      overrideMessages = null;
    }
  }
  if (!fallbackMessages) {
    try {
      const url = chrome.runtime.getURL('_locales/en/messages.json');
      const res = await fetch(url);
      if (res.ok) fallbackMessages = await res.json();
    } catch {
      fallbackMessages = null;
    }
  }
  document.documentElement.lang = getEffectiveLocale().replace('_', '-');
}

export function getEffectiveLocale() {
  if (activeLang && activeLang !== 'auto') return activeLang;
  try {
    return chrome.i18n.getUILanguage() || 'en';
  } catch {
    return navigator.language || 'en';
  }
}

function interpolate(str, subs) {
  if (!subs || subs.length === 0) return str;
  const arr = Array.isArray(subs) ? subs : [subs];
  return str.replace(/\$(\d+)/g, (_, n) => {
    const idx = Number(n) - 1;
    return arr[idx] !== undefined ? String(arr[idx]) : '';
  });
}

export function t(key, subs) {
  if (activeLang !== 'auto' && overrideMessages && overrideMessages[key]?.message) {
    return interpolate(overrideMessages[key].message, subs);
  }
  try {
    const msg = chrome.i18n.getMessage(key, Array.isArray(subs) ? subs.map(String) : subs !== undefined ? [String(subs)] : undefined);
    if (msg) return msg;
  } catch {

  }
  if (fallbackMessages && fallbackMessages[key]?.message) {
    return interpolate(fallbackMessages[key].message, subs);
  }
  return key;
}

export function applyI18nToDom(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    el.title = t(el.dataset.i18nTitle);
  }
}

export function formatDateTime(ts) {
  if (!ts) return t('neverChecked');
  try {
    const locale = getEffectiveLocale().replace('_', '-');
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export function formatNumber(n) {
  try {
    const locale = getEffectiveLocale().replace('_', '-');
    return new Intl.NumberFormat(locale).format(n || 0);
  } catch {
    return String(n || 0);
  }
}
