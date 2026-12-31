import { icon } from '../shared/icons.js';
import { applyTheme, watchSystemTheme } from '../shared/theme.js';
import { initI18n } from '../shared/i18n.js';
import { loadSettings } from '../shared/storage.js';

let logs = [];
let activeKind = 'all';
let search = '';
let paused = false;
let timer = null;
let currentSettings = null;

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function toast(msg) {
  const host = document.getElementById('toastHost');
  const el = document.createElement('div');
  el.className = 'cobalt-toast';
  el.innerHTML = `${icon('check')}<span>${esc(msg)}</span>`;
  host.appendChild(el);
  setTimeout(() => el.remove(), 2400);
}

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function badgeClass(kind) {
  if (kind === 'blocked' || kind === 'warning') return 'badge-danger';
  if (kind === 'allowed') return 'badge-accent';
  if (kind === 'annoyance') return 'badge-warn';
  return '';
}

function render() {
  const q = search.trim().toLowerCase();
  const filtered = logs.filter((entry) => {
    if (activeKind !== 'all' && entry.kind !== activeKind) return false;
    if (!q) return true;
    return `${entry.url} ${entry.source} ${entry.type} ${entry.initiator} ${entry.kind}`.toLowerCase().includes(q);
  });

  const body = document.getElementById('logBody');
  const empty = document.getElementById('emptyLog');
  if (filtered.length === 0) {
    body.innerHTML = '';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';

  body.innerHTML = filtered.slice(0, 300).map((item) => {
    const time = new Date(item.timestamp).toLocaleTimeString([], { hour12: false });
    const dom = getDomain(item.url);
    const canAct = Boolean(dom) && (item.kind === 'blocked' || item.kind === 'allowed');
    const actBtn = canAct
      ? item.kind === 'blocked'
        ? `<button class="btn btn-outlined btn-sm" data-action="allow" data-domain="${esc(dom)}">Allow</button>`
        : `<button class="btn btn-outlined btn-sm" data-action="block" data-domain="${esc(dom)}">Block</button>`
      : '';
    return `
      <tr>
        <td class="time-cell">${esc(time)}</td>
        <td><span class="badge ${badgeClass(item.kind)}">${esc(item.kind)}</span></td>
        <td>${esc(item.type || '—')}</td>
        <td>${esc(item.source || '—')}</td>
        <td class="url-cell">${esc(item.url || '')}</td>
        <td>${actBtn}</td>
      </tr>
    `;
  }).join('');
}

async function fetchLogs() {
  if (paused) return;
  const res = await chrome.runtime.sendMessage({ type: 'COBALT_GET_LOGS' });
  logs = Array.isArray(res?.logs) ? res.logs : [];
  render();
}

function scrubSensitiveText(input) {
  return String(input || '')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[redacted-email]')
    .replace(/[A-Za-z]:\\Users\\[^\s"'<>]+/gi, '[redacted-path]')
    .replace(/\/(?:Users|home)\/[^\s"'<>]+/g, '[redacted-path]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[redacted-ip]')
    .replace(/\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b/gi, '[redacted-ip]')
    .replace(/\b[a-f0-9]{24,}\b/gi, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
}

function sanitizeUrlForReport(raw, domainsOnly) {
  const text = String(raw || '').trim();
  if (!text) return '—';
  try {
    const u = new URL(text);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return `${u.protocol}[redacted]`;
    }
    const host = scrubSensitiveText(u.hostname.replace(/^www\./, ''));
    if (domainsOnly) return host;
    const cleanPath = scrubSensitiveText(u.pathname)
      .split('/')
      .map((seg) => (seg.length > 28 || /\d{5,}/.test(seg) ? '[redacted]' : seg))
      .join('/');
    return `${host}${cleanPath}`;
  } catch {
    return scrubSensitiveText(text).slice(0, 100);
  }
}

function buildSafeLogReport(domainsOnly = true) {
  const s = currentSettings || {};
  const version = chrome.runtime.getManifest?.().version || 'unknown';
  const builtinCount = Array.isArray(s.enabledFilters) ? s.enabledFilters.length : 0;
  const managedCount = Array.isArray(s.managedFeeds) ? s.managedFeeds.filter((m) => m.enabled).length : 0;
  const customCount = Array.isArray(s.customLists) ? s.customLists.filter((c) => c.enabled).length : 0;

  const lines = [
    '### Cobalt Bug Report (Sanitized)',
    '',
    `- **Cobalt version:** ${version}`,
    `- **Filtering mode:** ${s.filteringMode || 'unknown'}`,
    `- **Enabled lists:** ${builtinCount} built-in, ${managedCount} curated, ${customCount} custom (URLs omitted)`,
    `- **Warning page:** ${s.warningPageEnabled ? 'on' : 'off'} | **Link scanner:** ${s.linkScannerEnabled !== false ? 'on' : 'off'}`,
    `- **Live checks:** Cloudflare=${s.cloudflareDnsCheckEnabled ? 'on' : 'off'}, Quad9=${s.quad9DnsCheckEnabled ? 'on' : 'off'}, SafeBrowsing=${s.googleSafeBrowsingEnabled ? 'on' : 'off'}, VirusTotal=${s.virusTotalEnabled ? 'on' : 'off'}`,
    `- **Privacy:** Allowlist entries, user rules, API keys, query strings, emails, IPs, and local paths are excluded.`,
    '',
    '### Recent Events (up to 40, sanitized)',
  ];

  const subset = logs.slice(0, 40);
  if (subset.length === 0) {
    lines.push('_No events captured yet._');
  } else {
    lines.push('| Status | Type | Source | Target |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const item of subset) {
      const kind = scrubSensitiveText(item.kind || 'unknown').replace(/\|/g, '/');
      const type = scrubSensitiveText(item.type || 'other').replace(/\|/g, '/');
      const source = scrubSensitiveText(item.source || '—').replace(/\|/g, '/');
      const target = sanitizeUrlForReport(item.url, domainsOnly).replace(/\|/g, '/');
      lines.push(`| ${kind} | ${type} | ${source} | \`${target}\` |`);
    }
  }
  lines.push('', '### What happened?', '_Describe the issue here._');
  return lines.join('\n');
}

async function init() {
  const settings = await loadSettings();
  currentSettings = settings;
  await initI18n(settings.language);
  applyTheme(settings);
  watchSystemTheme(() => settings);
  document.getElementById('loggerLogo').innerHTML = icon('cobaltLogo');

  document.getElementById('searchInput').addEventListener('input', (e) => {
    search = e.target.value;
    render();
  });

  document.getElementById('kindFilters').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-kind]');
    if (!btn) return;
    activeKind = btn.dataset.kind;
    for (const b of document.querySelectorAll('#kindFilters .pill')) {
      b.classList.toggle('active', b === btn);
    }
    render();
  });

  document.getElementById('btnPauseLive').addEventListener('click', (e) => {
    paused = !paused;
    e.currentTarget.textContent = paused ? 'Resume stream' : 'Pause stream';
  });

  document.getElementById('btnRefresh').addEventListener('click', () => {
    const prev = paused;
    paused = false;
    fetchLogs().finally(() => { paused = prev; });
  });

  document.getElementById('btnClear').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'COBALT_CLEAR_LOGS' });
    logs = [];
    render();
    toast('Request log cleared');
  });

  document.getElementById('logBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const domain = btn.dataset.domain;
    const rule = btn.dataset.action === 'allow' ? `@@||${domain}^` : `||${domain}^`;
    await chrome.runtime.sendMessage({ type: 'COBALT_ADD_USER_RULE', rule });
    toast(`Added rule: ${rule}`);
  });

  const safeModal = document.getElementById('safeModal');
  const safePreview = document.getElementById('safePreviewText');
  const chkDomainsOnly = document.getElementById('chkDomainsOnly');
  const refreshSafePreview = () => {
    safePreview.value = buildSafeLogReport(chkDomainsOnly.checked);
  };

  document.getElementById('btnSafeReport').addEventListener('click', () => {
    refreshSafePreview();
    safeModal.hidden = false;
  });
  document.getElementById('btnCloseSafeModal').addEventListener('click', () => {
    safeModal.hidden = true;
  });
  safeModal.addEventListener('click', (e) => {
    if (e.target === safeModal) safeModal.hidden = true;
  });
  chkDomainsOnly.addEventListener('change', refreshSafePreview);

  document.getElementById('btnCopySafe').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(safePreview.value);
      toast('Safe report copied');
    } catch {
      safePreview.select();
      toast('Select text and copy manually');
    }
  });

  document.getElementById('btnDownloadSafe').addEventListener('click', () => {
    const blob = new Blob([safePreview.value], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cobalt-safe-report-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Safe report downloaded');
  });

  await fetchLogs();
  timer = setInterval(fetchLogs, 2000);
  window.addEventListener('unload', () => clearInterval(timer));
}

init();
