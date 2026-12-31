import { icon } from '../shared/icons.js';
import { applyTheme, watchSystemTheme } from '../shared/theme.js';
import { initI18n, t, applyI18nToDom, formatNumber } from '../shared/i18n.js';
import { loadSettings, saveSettings } from '../shared/storage.js';

const params = new URLSearchParams(location.search);
const isSidePanel = params.get('view') === 'sidepanel';
if (isSidePanel) document.body.classList.add('is-sidepanel');

let settings = null;
let currentTab = null;
let tabState = null;

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

document.getElementById('brandIcon').innerHTML = icon('cobaltLogo');
document.getElementById('btnCheckUpdates').innerHTML = icon('refresh');
document.getElementById('btnPauseGlobal').innerHTML = icon('power');
document.getElementById('btnSidePanel').innerHTML = icon('sidePanel');
document.getElementById('btnSettings').innerHTML = icon('settings');
document.getElementById('pickIcon').innerHTML = icon('adBlock');
document.getElementById('clearIcon').innerHTML = icon('sparkles');
document.getElementById('loggerIcon').innerHTML = icon('other');
document.getElementById('securityIcon').innerHTML = icon('info');
document.getElementById('footerChevron').innerHTML = icon('chevronRight');

if (isSidePanel) {
  document.getElementById('btnSidePanel').style.display = 'none';
}

function renderState() {
  const hero = document.getElementById('heroCard');
  const siteHost = document.getElementById('siteHost');
  const powerBtn = document.getElementById('powerBtn');
  const powerThumb = document.getElementById('powerThumbIcon');
  const statusPill = document.getElementById('statusPill');

  const host = tabState?.host;
  const pausedGlobal = !settings.enabled || settings.filteringMode === 'none';
  const pausedSite = Boolean(tabState?.pausedSite);
  const paused = pausedGlobal || pausedSite || !host;

  hero.classList.toggle('paused', paused);
  powerBtn.setAttribute('aria-checked', String(!paused));
  powerThumb.innerHTML = paused ? icon('shieldOff') : icon('check');
  siteHost.textContent = host || t('popupInternalPage');

  if (pausedGlobal) statusPill.textContent = t('popupPausedGlobal');
  else if (!host) statusPill.textContent = t('popupInternalPage');
  else if (pausedSite) statusPill.textContent = settings.invertAllowlist ? 'Not in inverted allowlist' : t('popupPausedSite');
  else statusPill.textContent = t('popupProtected');

  const pageCount =
    (tabState?.counts?.network || 0) +
    (tabState?.counts?.cosmetic || 0) +
    (tabState?.counts?.annoyances || 0);
  document.getElementById('statPage').textContent = formatNumber(pageCount);
  document.getElementById('statTotal').textContent = formatNumber(tabState?.totalBlocked || 0);

  const st = tabState?.stats || {};
  document.getElementById('statNetwork').textContent = formatNumber(st.totalBlocked || 0);
  document.getElementById('statCosmetic').textContent = formatNumber(st.totalCosmetic || 0);
  document.getElementById('statAnnoyances').textContent = formatNumber(st.totalAnnoyances || 0);
  document.getElementById('statWarnings').textContent = formatNumber(st.totalWarnings || 0);

  const topSites = Object.entries(st.byDomain || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topEl = document.getElementById('topSitesCard');
  topEl.innerHTML = topSites.length
    ? `<div style="font-weight:600;margin-bottom:4px;color:var(--c-text-secondary);">Top blocked sites</div>` +
      topSites.map(([dom, cnt]) => `<div class="top-site-row"><span>${esc(dom)}</span><strong>${formatNumber(cnt)}</strong></div>`).join('')
    : `<div style="color:var(--c-text-secondary);text-align:center;padding:6px 0;">Browse the web to build local stats.</div>`;

  document.getElementById('btnPick').disabled = !host;
  document.getElementById('btnClear').disabled = !host || paused;
  document.getElementById('btnCheckSecurity').disabled = !host;

  for (const btn of document.querySelectorAll('#modeSegmented button')) {
    btn.classList.toggle('active', btn.dataset.mode === settings.filteringMode);
  }

  const activeCustom = (settings.customLists || []).filter((l) => l.enabled).length;
  const activeManaged = (settings.managedFeeds || []).filter((l) => l.enabled).length;
  const totalActive = (settings.enabledFilters || []).length + activeManaged + activeCustom;
  document.getElementById('filtersSummary').textContent = `${totalActive} active filter lists`;
}

async function refreshTabState() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab || null;
  tabState = await chrome.runtime.sendMessage({
    type: 'COBALT_GET_TAB_STATE',
    tabId: currentTab?.id,
    url: currentTab?.url,
  });
  renderState();
}

async function init() {
  settings = await loadSettings();
  await initI18n(settings.language);
  applyTheme(settings);
  applyI18nToDom();
  watchSystemTheme(() => settings);
  await refreshTabState();
}

document.getElementById('popupTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  for (const b of document.querySelectorAll('#popupTabs .tab-btn')) {
    b.classList.toggle('active', b === btn);
  }
  const tab = btn.dataset.tab;
  document.getElementById('panelActions').hidden = tab !== 'actions';
  document.getElementById('panelStats').hidden = tab !== 'stats';
});

document.getElementById('powerBtn').addEventListener('click', async () => {
  const pausedGlobal = !settings.enabled || settings.filteringMode === 'none';
  if (pausedGlobal) {
    settings = await saveSettings({
      enabled: true,
      filteringMode: settings.filteringMode === 'none' ? 'optimal' : settings.filteringMode,
    });
    await chrome.runtime.sendMessage({ type: 'COBALT_SETTINGS_UPDATED' });
    await refreshTabState();
    return;
  }
  if (!tabState?.host) return;
  await chrome.runtime.sendMessage({
    type: 'COBALT_TOGGLE_SITE',
    host: tabState.host,
    tabId: currentTab?.id,
  });
  await refreshTabState();
});

document.getElementById('btnPauseGlobal').addEventListener('click', async () => {
  const nextEnabled = !settings.enabled;
  settings = await saveSettings({
    enabled: nextEnabled,
    filteringMode: nextEnabled ? (settings.filteringMode === 'none' ? 'optimal' : settings.filteringMode) : 'none',
  });
  await chrome.runtime.sendMessage({ type: 'COBALT_SETTINGS_UPDATED' });
  await refreshTabState();
});

document.getElementById('btnCheckUpdates').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.classList.add('spin');
  btn.disabled = true;
  await chrome.runtime.sendMessage({ type: 'COBALT_CHECK_UPDATES' });
  btn.classList.remove('spin');
  btn.disabled = false;
  await refreshTabState();
});

document.getElementById('modeSegmented').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-mode]');
  if (!btn) return;
  const mode = btn.dataset.mode;
  settings = await saveSettings({ filteringMode: mode, enabled: mode !== 'none' });
  await chrome.runtime.sendMessage({ type: 'COBALT_SETTINGS_UPDATED' });
  await refreshTabState();
});

document.getElementById('btnPick').addEventListener('click', async () => {
  if (!currentTab?.id) return;
  await chrome.runtime.sendMessage({ type: 'COBALT_LAUNCH_PICKER', tabId: currentTab.id });
  if (!isSidePanel) window.close();
});

document.getElementById('btnClear').addEventListener('click', async () => {
  if (!currentTab?.id) return;
  await chrome.runtime.sendMessage({ type: 'COBALT_CLEAR_ANNOYANCES', tabId: currentTab.id });
  if (!isSidePanel) window.close();
});

document.getElementById('btnCheckSecurity').addEventListener('click', async () => {
  if (!currentTab?.url) return;
  const res = await chrome.runtime.sendMessage({
    type: 'COBALT_GET_WARNING',
    url: currentTab.url,
    forceCheck: true,
  });
  const el = document.getElementById('securityResult');
  el.hidden = false;
  const matches = res?.warning?.matches || [];
  if (matches.length > 0) {
    el.className = 'security-result flagged';
    el.innerHTML = `<strong>Flagged (${matches.length})</strong>: ${matches.map((m) => esc(m.listName)).join(', ')}`;
  } else {
    el.className = 'security-result safe';
    el.textContent = `No matches found for ${tabState?.host || 'this page'} across your enabled phishing, malware, scam, and IP lists.`;
  }
});

document.getElementById('btnSettings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  if (!isSidePanel) window.close();
});

document.getElementById('btnOpenFilters').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#filters') });
  if (!isSidePanel) window.close();
});

document.getElementById('btnLogger').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('logger/logger.html') });
  if (!isSidePanel) window.close();
});

document.getElementById('btnSidePanel').addEventListener('click', async () => {
  try {
    const win = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: win.id });
    window.close();
  } catch {
    chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?view=sidepanel') });
  }
});

if (isSidePanel) {
  chrome.tabs.onActivated.addListener(() => refreshTabState());
  chrome.tabs.onUpdated.addListener((_id, info) => {
    if (info.status === 'complete') refreshTabState();
  });
}

init();
