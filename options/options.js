import { FILTER_GROUPS, BUILTIN_FILTERS, getFiltersByGroup } from '../data/filter-catalog.js';
import { icon } from '../shared/icons.js';
import { ACCENT_PRESETS, FONT_PRESETS, applyTheme, watchSystemTheme } from '../shared/theme.js';
import { SUPPORTED_LANGUAGES, initI18n, t, applyI18nToDom, formatDateTime, formatNumber, getEffectiveLocale } from '../shared/i18n.js';
import { POPULAR_EXTERNAL_LISTS, UBO_PRIORITY_IDS, loadSettings, saveSettings, sanitizeImportedSettings } from '../shared/storage.js';
import { compileFilterText, normalizeAllowlistDomain } from '../shared/filter-parser.js';
import { WARNING_SOUND_KINDS, playWarningSound } from '../shared/sound.js';

let settings = null;
let activeTab = 'filters';
let activeFilterGroup = null;
let filterSearch = '';
let filterStatusMode = 'all';
let userRuleSearch = '';
let userRuleSyntaxOpen = false;
let userRuleBulkMode = false;
let isCheckingUpdates = false;
let diagnostics = null;
let allowlistDraft = '';
let userRulesDraft = '';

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
  setTimeout(() => el.remove(), 2600);
}

async function persist(partial, notifySw = true) {
  settings = await saveSettings(partial);
  if (notifySw) {
    await chrome.runtime.sendMessage({ type: 'COBALT_SETTINGS_UPDATED' });
  }
}

function setSidebarIcons() {
  document.getElementById('sidebarLogo').innerHTML = icon('cobaltLogo');
  const topSearch = document.getElementById('topSearchIcon');
  if (topSearch) topSearch.innerHTML = icon('search');
  for (const el of document.querySelectorAll('.nav-icon[data-icon]')) {
    el.innerHTML = icon(el.dataset.icon);
  }
  const mf = chrome.runtime.getManifest?.();
  if (mf?.version) {
    document.getElementById('sidebarVer').textContent = `v${mf.version}`;
  }
}

function setActiveNav() {
  for (const btn of document.querySelectorAll('#sidebarNav .nav-item')) {
    btn.classList.toggle('active', btn.dataset.tab === activeTab);
  }
}

function countGroupState(groupId) {
  if (groupId === 'custom') {
    const list = settings.customLists || [];
    const enabledCount = list.filter((l) => l.enabled).length;
    return {
      total: list.length,
      enabled: enabledCount,
      checked: list.length > 0 && settings.customListsGroupEnabled !== false && enabledCount > 0,
    };
  }
  const items = getFiltersByGroup(groupId);
  const groupPresets = POPULAR_EXTERNAL_LISTS.filter((p) => p.group === groupId);
  const managed = settings.managedFeeds || [];
  const enabledBuiltin = items.filter((f) => settings.enabledFilters.includes(f.id)).length;
  const enabledManaged = groupPresets.filter((p) => managed.some((m) => m.id === p.id && m.enabled)).length;
  return {
    total: items.length + groupPresets.length,
    enabled: enabledBuiltin + enabledManaged,
    checked: enabledBuiltin + enabledManaged > 0,
  };
}

function pageHero(iconName, title, subtitle = '') {
  return `
    <div class="page-hero-head">
      <span class="page-hero-badge">${icon(iconName)}</span>
      <div>
        <h1 class="page-title">${esc(title)}</h1>
        ${subtitle ? `<p class="page-subtitle">${esc(subtitle)}</p>` : ''}
      </div>
    </div>
  `;
}

// ── Render: Filters ─────────────────────────────────────────────
function renderFiltersRoot() {
  const q = filterSearch.trim().toLowerCase();
  const groups = FILTER_GROUPS.filter((g) => {
    const st = countGroupState(g.id);
    if (filterStatusMode === 'enabled' && !st.checked) return false;
    if (filterStatusMode === 'disabled' && st.checked) return false;
    if (!q) return true;
    const gName = t(g.nameKey).toLowerCase();
    const gDesc = t(g.descKey).toLowerCase();
    if (gName.includes(q) || gDesc.includes(q)) return true;
    const subItems = g.id === 'custom' ? (settings.customLists || []) : getFiltersByGroup(g.id);
    return subItems.some((item) => `${item.name} ${item.description || ''} ${(item.tags || []).join(' ')}`.toLowerCase().includes(q));
  });

  const rowsHtml = groups.length
    ? groups.map((g) => {
        const st = countGroupState(g.id);
        const showSubCount = st.enabled > 0 && st.total > 0;
        return `
          <div class="group-row ${st.checked ? 'is-enabled' : ''}" data-group-id="${esc(g.id)}">
            <button type="button" class="group-click-area" data-open-group="${esc(g.id)}">
              <span class="group-icon">${icon(g.icon)}</span>
              <span class="group-meta">
                <div class="group-name">${esc(t(g.nameKey))}</div>
                <div class="group-desc">${esc(t(g.descKey))}</div>
                ${showSubCount ? `<div class="group-enabled-count">${esc(t('enabledOf', [st.enabled, st.total]))}</div>` : ''}
              </span>
            </button>
            <span class="row-vertical-divider" aria-hidden="true"></span>
            <div class="group-toggle-cell">
              <label class="cobalt-switch" title="Toggle ${esc(t(g.nameKey))}">
                <input type="checkbox" data-toggle-group="${esc(g.id)}" ${st.checked ? 'checked' : ''} />
                <span class="cobalt-switch-track"></span>
              </label>
            </div>
          </div>
        `;
      }).join('')
    : `<div class="empty-state">${icon('search')}<div>${esc(t('noMatchingFilters'))}</div></div>`;

  return `
    ${pageHero('filter', t('filtersTitle'), 'Manage built-in and custom blocking lists')}

    <button type="button" class="update-row" id="btnCheckUpdates" ${isCheckingUpdates ? 'disabled' : ''}>
      <span class="update-icon ${isCheckingUpdates ? 'spin' : ''}">${icon('refresh')}</span>
      <div>
        <div class="update-title">${esc(isCheckingUpdates ? t('checkingUpdates') : t('checkForUpdates'))}</div>
        <div class="update-sub">${esc(t('lastChecked'))}: ${esc(formatDateTime(settings.lastCheckedUpdates))}</div>
      </div>
    </button>

    <div class="filter-search-bar">
      <input type="text" id="filterSearchInput" value="${esc(filterSearch)}" placeholder="${esc(t('searchPlaceholder'))}" aria-label="Search filters" />
      <span class="search-divider" aria-hidden="true"></span>
      <div class="search-dropdown-wrap">
        <select id="filterStatusSelect" aria-label="Filter status">
          <option value="all" ${filterStatusMode === 'all' ? 'selected' : ''}>${esc(t('filterAll'))}</option>
          <option value="enabled" ${filterStatusMode === 'enabled' ? 'selected' : ''}>${esc(t('filterEnabled'))}</option>
          <option value="disabled" ${filterStatusMode === 'disabled' ? 'selected' : ''}>${esc(t('filterDisabled'))}</option>
        </select>
        <span class="search-dropdown-chevron">${icon('chevronDown')}</span>
      </div>
    </div>

    <div class="group-list">${rowsHtml}</div>

    <div class="section-heading">Updates</div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Keep filter lists up to date</div>
          <div class="setting-desc">Automatically downloads updates for your enabled blocklists</div>
        </div>
        <div class="setting-control">
          <select class="field-select" id="updateIntervalSelect">
            <option value="6" ${settings.updateIntervalHours === 6 ? 'selected' : ''}>Every 6 hours</option>
            <option value="12" ${settings.updateIntervalHours === 12 ? 'selected' : ''}>Every 12 hours</option>
            <option value="24" ${settings.updateIntervalHours === 24 ? 'selected' : ''}>Every 24 hours</option>
            <option value="48" ${settings.updateIntervalHours === 48 ? 'selected' : ''}>Every 48 hours</option>
            <option value="168" ${settings.updateIntervalHours === 168 ? 'selected' : ''}>Weekly</option>
          </select>
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="autoUpdate" ${settings.autoUpdate ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>
    </div>
  `;
}

function renderCustomGroupDetail() {
  const customLists = settings.customLists || [];

  const installedHtml = customLists.length
    ? customLists.map((l) => {
        const isWarnOn = Boolean(l.isSecurityFeed && l.mode !== 'whitelist');
        const warnCat = l.warningCategory || 'Content warning';
        const isSecCat = /security|phish|malware|scam|crypto|ip/i.test(warnCat);
        return `
        <div class="filter-item-row">
          <div class="filter-item-main">
            <div class="filter-item-title">
              <span>${esc(l.name)}</span>
              <span class="badge">${esc(l.source === 'file' ? 'File' : 'URL')}</span>
              ${l.mode === 'whitelist' ? '<span class="badge badge-accent">Whitelist</span>' : ''}
              ${isWarnOn ? `<span class="badge ${isSecCat ? 'badge-danger' : 'badge-accent'}">${esc(warnCat)}</span>` : ''}
              ${l.error ? `<span class="badge badge-warn">Error: ${esc(l.error)}</span>` : ''}
            </div>
            ${l.url ? `<div class="filter-item-desc" style="word-break:break-all;font-family:var(--c-mono);font-size:11.5px;">${esc(l.url)}</div>` : ''}
            <div class="filter-item-meta">
              <span>${formatNumber(l.ruleCount || 0)} rules</span>
              ${l.cosmeticCount ? `<span>${formatNumber(l.cosmeticCount)} cosmetic</span>` : ''}
              ${l.threatCount ? `<span>${formatNumber(l.threatCount)} warning entries</span>` : ''}
              <span>Updated: ${esc(formatDateTime(l.lastUpdated))}</span>
              ${l.mode !== 'whitelist' ? `
                <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;color:var(--c-text-secondary);">
                  <span>Screen warning</span>
                  <span class="cobalt-switch" style="transform:scale(0.82);transform-origin:left center;">
                    <input type="checkbox" data-toggle-custom-warn="${esc(l.id)}" ${isWarnOn ? 'checked' : ''} />
                    <span class="cobalt-switch-track"></span>
                  </span>
                </label>
              ` : ''}
            </div>
          </div>
          <div class="filter-item-actions">
            <button class="btn-icon" title="Delete list" data-delete-custom="${esc(l.id)}">${icon('trash')}</button>
            <label class="cobalt-switch">
              <input type="checkbox" data-toggle-custom="${esc(l.id)}" ${l.enabled ? 'checked' : ''} />
              <span class="cobalt-switch-track"></span>
            </label>
          </div>
        </div>
      `;
      }).join('')
    : `<div class="empty-state">${icon('custom')}<div>No custom filter lists yet.</div><div style="font-size:12px;margin-top:4px;">Add your own list from a URL, import a file, or download the template below.</div></div>`;

  return `
    <button type="button" class="back-btn" id="btnBackFilters">${icon('arrowLeft')}<span>${esc(t('backToFilters'))}</span></button>
    ${pageHero('custom', t('groupCustom'), 'Add your own filter lists from a URL or local file')}

    <div class="custom-add-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div style="font-weight:600;font-size:13.5px;">${esc(t('addFromUrl'))}</div>
        <button class="btn btn-outlined btn-sm" id="btnDownloadCustomTemplate">${icon('download')}<span>Download template</span></button>
      </div>
      <div class="custom-add-row">
        <input type="text" class="field-input" id="customUrlName" placeholder="Name (optional)" />
        <input type="url" class="field-input" id="customUrlInput" placeholder="https://example.com/filter.txt" />
        <button class="btn btn-primary" id="btnAddCustomUrl">${icon('plus')}<span>Add</span></button>
        <button class="btn btn-outlined" id="btnImportFilterFile">${icon('upload')}<span>${esc(t('addFromFile'))}</span></button>
      </div>
      <div class="custom-opts-row" style="gap:16px;align-items:center;flex-wrap:wrap;">
        <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;">
          <span class="cobalt-switch">
            <input type="checkbox" id="customIsSecurity" />
            <span class="cobalt-switch-track"></span>
          </span>
          <span>Show warning screen</span>
        </label>
        <select class="field-select" id="customWarnCategory" aria-label="Warning type" style="min-width:170px;" disabled>
          <option value="Content warning">Content warning</option>
          <option value="Adult content">Adult content</option>
          <option value="Distraction / Focus">Distraction / Focus</option>
          <option value="Security threat">Security threat</option>
        </select>
        <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" id="customIsWhitelist" />
          <span>Treat as whitelist</span>
        </label>
      </div>
    </div>

    <div class="section-heading" style="margin-top:8px;">Your custom lists (${customLists.length})</div>
    ${installedHtml}
  `;
}

function renderLiveLinkChecksCard() {
  const liveReady = Boolean(settings.warningPageEnabled && settings.linkScannerEnabled !== false);
  const liveDis = liveReady ? '' : 'disabled';
  const liveStyle = liveReady ? '' : 'opacity:0.5;';

  return `
    <div class="section-heading">Live Link Checks</div>
    ${liveReady ? '' : '<p style="margin:-4px 2px 10px;font-size:12px;color:var(--c-text-secondary);">Turn on Warning screen and Highlight flagged links in General to use live checks.</p>'}
    <div class="settings-card" style="${liveStyle}">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Cloudflare Security DNS (1.1.1.2)</div>
          <div class="setting-desc">Free, no API key needed. Checks links over DNS when enabled</div>
        </div>
        <div class="setting-control">
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="cloudflareDnsCheckEnabled" ${settings.cloudflareDnsCheckEnabled ? 'checked' : ''} ${liveDis} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Quad9 Security DNS (9.9.9.9)</div>
          <div class="setting-desc">Free, no API key needed. Checks links over DNS when enabled</div>
        </div>
        <div class="setting-control">
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="quad9DnsCheckEnabled" ${settings.quad9DnsCheckEnabled ? 'checked' : ''} ${liveDis} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Google Safe Browsing</div>
          <div class="setting-desc">Optional. Enter your own API key to check links against Google's threat list</div>
        </div>
        <div class="setting-control">
          <input type="password" class="setting-key-input" data-api-key="googleSafeBrowsingKey" placeholder="API key" autocomplete="off" spellcheck="false" value="${esc(settings.googleSafeBrowsingKey || '')}" ${liveDis} />
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="googleSafeBrowsingEnabled" ${settings.googleSafeBrowsingEnabled ? 'checked' : ''} ${liveDis} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">VirusTotal</div>
          <div class="setting-desc">Optional. Enter your own API key (checks up to 3 new domains per page)</div>
        </div>
        <div class="setting-control">
          <input type="password" class="setting-key-input" data-api-key="virusTotalApiKey" placeholder="API key" autocomplete="off" spellcheck="false" value="${esc(settings.virusTotalApiKey || '')}" ${liveDis} />
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="virusTotalEnabled" ${settings.virusTotalEnabled ? 'checked' : ''} ${liveDis} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>
    </div>
  `;
}

const BUILTIN_OVERLAP_MAP = {
  ext_ubo_filters: ['ad_base'],
  ext_adguard_base: ['ad_base'],
  ext_easylist: ['ad_base'],
  ext_hagezi_pro: ['ad_base', 'privacy_trackers'],
  ext_oisd_big: ['ad_base', 'privacy_trackers'],
  ext_ubo_privacy: ['privacy_trackers'],
  ext_easyprivacy: ['privacy_trackers'],
  ext_ubo_annoy_cookies: ['annoy_cookies'],
  ext_ubo_annoy_others: ['annoy_popups', 'annoy_widgets'],
  ext_ubo_badware: ['sec_malware'],
  ext_ubo_resource_abuse: ['sec_miners'],
  ext_hagezi_tif_abp: ['sec_malware'],
  ext_hagezi_tif_domains: ['sec_malware'],
  ext_hagezi_fake: ['sec_scams'],
  ext_urlhaus: ['sec_malware'],
  ext_phishing_army: ['sec_malware'],
  ext_openphish: ['sec_malware'],
  ext_phishing_filter: ['sec_malware'],
  ext_spam404: ['sec_scams', 'sec_malware'],
};

const CONFLICT_PAIRS = [
  ['ext_hagezi_tif_abp', 'ext_hagezi_tif_domains', 'These are the same HaGeZi Threat Intelligence feed in two formats. Enabling both duplicates rules and wastes rule budget.'],
  ['ext_easylist', 'ext_adguard_base', 'EasyList and AdGuard Base heavily overlap and may cause redundant cosmetic rules or occasional site breakage.'],
  ['ext_hagezi_nsfw', 'ext_oisd_nsfw', 'Both cover adult domains — running both increases memory and rule count with minimal extra coverage.'],
  ['ext_hagezi_nsfw', 'ext_stevenblack_porn', 'Both cover adult domains — running both duplicates many entries.'],
  ['ext_oisd_nsfw', 'ext_stevenblack_porn', 'Both cover adult domains — running both duplicates many entries.'],
];

function getRuleWarnings(targetId, isBuiltin) {
  const warnings = [];
  const enabledBuiltins = new Set(settings.enabledFilters || []);
  const enabledManaged = new Set((settings.managedFeeds || []).filter((m) => m.enabled).map((m) => m.id));

  if (!isBuiltin) {
    const overlaps = (BUILTIN_OVERLAP_MAP[targetId] || []).filter((bid) => enabledBuiltins.has(bid));
    if (overlaps.length > 0) {
      const names = overlaps.map((bid) => BUILTIN_FILTERS.find((f) => f.id === bid)?.name || bid).join(', ');
      warnings.push(`Cobalt's built-in ruleset (${names}) already covers core rules in this list.`);
    }
    for (const [a, b, msg] of CONFLICT_PAIRS) {
      if (targetId === a && enabledManaged.has(b)) warnings.push(msg);
      if (targetId === b && enabledManaged.has(a)) warnings.push(msg);
    }
    if (['ext_hagezi_pro', 'ext_oisd_big'].includes(targetId) && (enabledManaged.has('ext_easylist') || enabledManaged.has('ext_adguard_base'))) {
      warnings.push('Combining large all-in-one DNS lists with EasyList or AdGuard Base may increase false positives and slow down pages.');
    }
    if (targetId === 'ext_abp_anti_cv' && enabledManaged.has('ext_ubo_filters')) {
      warnings.push('uBlock Origin Filters and ABP Anti-Circumvention both target anti-adblock scripts and can occasionally conflict.');
    }
  } else if (targetId === 'other_experimental') {
    warnings.push('Aggressive experimental rules can hide legitimate page elements or break certain websites.');
  } else if (targetId === 'annoy_anti_adblock' && enabledManaged.has('ext_abp_anti_cv')) {
    warnings.push('ABP Anti-Circumvention is also enabled; running both together can occasionally cause conflicting fixes.');
  }
  return warnings;
}

function showOverlapWarningModal(listName, warnings) {
  return new Promise((resolve) => {
    const existing = document.getElementById('cobaltOverlapModal');
    if (existing) existing.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'cobaltOverlapModal';
    backdrop.className = 'overlap-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    const modal = document.createElement('div');
    modal.className = 'overlap-modal';

    const title = document.createElement('h3');
    title.className = 'overlap-title';
    title.textContent = `Heads up: ${listName}`;

    const body = document.createElement('ul');
    body.className = 'overlap-list';
    for (const w of warnings) {
      const li = document.createElement('li');
      li.textContent = w;
      body.appendChild(li);
    }

    const note = document.createElement('p');
    note.className = 'overlap-note';
    note.textContent = 'You can still enable it if you prefer — any overlap or breakage is up to you.';

    const actions = document.createElement('div');
    actions.className = 'overlap-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-outlined btn-sm';
    cancelBtn.textContent = 'Cancel';

    const enableBtn = document.createElement('button');
    enableBtn.type = 'button';
    enableBtn.className = 'btn btn-primary btn-sm';
    enableBtn.textContent = 'Enable anyway';

    const finish = (ok) => {
      backdrop.remove();
      resolve(ok);
    };
    cancelBtn.addEventListener('click', () => finish(false));
    enableBtn.addEventListener('click', () => finish(true));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) finish(false);
    });

    actions.append(cancelBtn, enableBtn);
    modal.append(title, body, note, actions);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    enableBtn.focus();
  });
}

function renderAnnoyanceCleanupCard() {
  const row = (key, title, desc, checked) => `
    <div class="setting-row">
      <div class="setting-info">
        <div class="setting-title">${esc(title)}</div>
        <div class="setting-desc">${esc(desc)}</div>
      </div>
      <div class="setting-control">
        <label class="cobalt-switch">
          <input type="checkbox" data-bool-setting="${key}" ${checked ? 'checked' : ''} />
          <span class="cobalt-switch-track"></span>
        </label>
      </div>
    </div>
  `;
  return `
    <div class="section-heading">Page cleanup</div>
    <div class="settings-card">
      ${row('smartCookieReject', 'Auto-reject cookie banners', 'Clicks Reject All on supported cookie popups instead of accepting tracking cookies', settings.smartCookieReject)}
      ${row('clearScrollLock', 'Unlock frozen pages', 'Fixes pages that stop scrolling after a popup or cookie banner is hidden', settings.clearScrollLock)}
      ${row('antiAdblockScriptlets', 'Hide anti-adblock walls', 'Reduces "disable your ad blocker" popups on supported websites', settings.antiAdblockScriptlets)}
    </div>
  `;
}

const UNSTABLE_LIST_REASONS = {
  other_experimental: 'Aggressive heuristics that may hide legitimate elements or break sites.',
  annoy_anti_adblock: 'Defuses anti-adblock scripts; can occasionally interfere with site scripts.',
  ext_adguard_base: 'Overlaps Cobalt Base Filter and EasyList; may cause duplicate cosmetic rules.',
  ext_easylist: 'Overlaps Cobalt Base Filter and AdGuard Base; may increase breakage risk.',
  ext_abp_anti_cv: 'Aggressive anti-circumvention rules; may conflict with built-in anti-adblock rules.',
  ext_hagezi_pro: 'Broad DNS blocklist that heavily overlaps built-in ad and tracker rules.',
  ext_oisd_big: 'Broad all-in-one list that overlaps built-in ad and tracker rules.',
  ext_hagezi_tif_domains: 'Duplicate plain-domain copy of HaGeZi Threat Intelligence (Mini).',
  ext_anudeep_whitelist: 'Overrides block rules with high-priority allows; may let some trackers through.',
};

function renderStandardGroupDetail(groupId) {
  const group = FILTER_GROUPS.find((g) => g.id === groupId);
  if (!group) return renderFiltersRoot();
  const items = getFiltersByGroup(groupId);
  const groupPresets = POPULAR_EXTERNAL_LISTS.filter((p) => p.group === groupId);
  const managedMap = new Map((settings.managedFeeds || []).map((m) => [m.id, m]));
  const st = countGroupState(groupId);
  const rulesetBaseUrl = 'https://github.com/pvrzz/cobalt/blob/main/rulesets';

  const stableBuiltins = items.filter((f) => !UNSTABLE_LIST_REASONS[f.id]);
  const unstableBuiltins = items.filter((f) => UNSTABLE_LIST_REASONS[f.id]);
  const stablePresets = groupPresets.filter((p) => !UNSTABLE_LIST_REASONS[p.id]);
  const unstablePresets = groupPresets.filter((p) => UNSTABLE_LIST_REASONS[p.id]);

  const renderBuiltinRow = (f, isUnstable = false) => {
    const enabled = settings.enabledFilters.includes(f.id);
    const badge = isUnstable
      ? '<span class="badge badge-warn">May interfere</span>'
      : f.defaultEnabled
        ? '<span class="badge badge-accent">Default</span>'
        : '';
    return `
      <div class="filter-item-row">
        <div class="filter-item-main">
          <div class="filter-item-title">
            <span>${esc(f.name)}</span>
            ${badge}
          </div>
          <div class="filter-item-desc">${esc(f.description)}${isUnstable ? ` <span style="color:var(--c-text-secondary);">${esc(UNSTABLE_LIST_REASONS[f.id])}</span>` : ''}</div>
          <div class="filter-item-meta">
            <span>v${esc(f.version)}</span>
            <span>Built-in</span>
            ${groupId === 'security' ? '<span style="color:var(--c-danger);">Shows warning page</span>' : ''}
            <a class="rule-source-link" href="${rulesetBaseUrl}/${encodeURIComponent(f.id)}.json" target="_blank" rel="noopener noreferrer">View rules ${icon('externalLink')}</a>
          </div>
        </div>
        <div class="filter-item-actions">
          <label class="cobalt-switch">
            <input type="checkbox" data-toggle-filter="${esc(f.id)}" ${enabled ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>
    `;
  };

  const renderPresetRow = (p, isUnstable = false) => {
    const installed = managedMap.get(p.id);
    const isEnabled = Boolean(installed?.enabled);
    const chip = isUnstable
      ? '<span class="badge badge-warn">May interfere</span>'
      : p.mode === 'whitelist'
        ? '<span class="badge badge-accent">Whitelist</span>'
        : p.isPriority
          ? '<span class="badge badge-accent">Priority</span>'
          : p.isSecurityFeed
            ? '<span class="badge badge-danger">Warning page</span>'
            : '';
    return `
      <div class="filter-item-row">
        <div class="filter-item-main">
          <div class="filter-item-title">
            <span>${esc(installed?.name || p.name)}</span>
            ${chip}
            ${installed?.error ? '<span class="badge badge-warn">Error</span>' : ''}
          </div>
          <div class="filter-item-desc">${esc(p.description)}${isUnstable ? ` <span style="color:var(--c-text-secondary);">${esc(UNSTABLE_LIST_REASONS[p.id])}</span>` : ''}</div>
          ${p.isIpsum ? `
            <div class="ipsum-bar">
              <label for="ipsumLevelSel">Strictness:</label>
              <select id="ipsumLevelSel" class="field-select">
                ${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}" ${Number(settings.ipsumLevel || 3) === n ? 'selected' : ''}>Level ${n}${n === 3 ? ' (default)' : ''}</option>`).join('')}
              </select>
            </div>
          ` : ''}
          <div class="filter-item-meta">
            <span>${esc(p.format || 'Filter')}</span>
            ${installed ? `<span>${formatNumber(installed.ruleCount || 0)} rules</span>` : ''}
            ${installed?.threatCount ? `<span>${formatNumber(installed.threatCount)} warning entries</span>` : ''}
            ${installed?.lastUpdated ? `<span>Updated ${esc(formatDateTime(installed.lastUpdated))}</span>` : ''}
            <a class="rule-source-link" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">View list ${icon('externalLink')}</a>
          </div>
        </div>
        <div class="filter-item-actions">
          <label class="cobalt-switch">
            <input type="checkbox" data-toggle-managed="${esc(p.id)}" ${isEnabled ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>
    `;
  };

  const builtinHtml = stableBuiltins.length
    ? `
      <div class="section-heading" style="margin-top:8px;">Built-in lists</div>
      <div class="filter-list-card">
        ${stableBuiltins.map((f) => renderBuiltinRow(f, false)).join('')}
      </div>
    `
    : '';

  const remoteSectionHtml = stablePresets.length
    ? `
      <div class="section-heading">External &amp; community lists</div>
      <div class="filter-list-card">
        ${stablePresets.map((p) => renderPresetRow(p, false)).join('')}
      </div>
    `
    : '';

  const unstableRows = [
    ...unstableBuiltins.map((f) => renderBuiltinRow(f, true)),
    ...unstablePresets.map((p) => renderPresetRow(p, true)),
  ];
  const unstableSectionHtml = unstableRows.length
    ? `
      <div class="section-heading">Unstable &amp; may interfere</div>
      <div style="font-size:12.5px;color:var(--c-text-secondary);margin:-4px 2px 10px;">
        Lists that overlap Cobalt&rsquo;s built-in rules, use strict heuristics, or can occasionally affect site behavior.
      </div>
      <div class="filter-list-card">
        ${unstableRows.join('')}
      </div>
    `
    : '';

  return `
    <button type="button" class="back-btn" id="btnBackFilters">${icon('arrowLeft')}<span>${esc(t('backToFilters'))}</span></button>
    <div class="page-header-row">
      <div>
        ${pageHero(group.icon, t(group.nameKey), `${t(group.descKey)} · ${t('enabledOf', [st.enabled, st.total])}`)}
      </div>
      <label class="cobalt-switch" title="Toggle entire category">
        <input type="checkbox" data-toggle-group="${esc(group.id)}" ${st.checked ? 'checked' : ''} />
        <span class="cobalt-switch-track"></span>
      </label>
    </div>

    ${builtinHtml}

    ${groupId === 'annoyances' ? renderAnnoyanceCleanupCard() : ''}
    ${groupId === 'security' ? renderLiveLinkChecksCard() : ''}

    ${remoteSectionHtml}
    ${unstableSectionHtml}
  `;
}

// ── Render: Tracking Protection ─────────────────────────────────
function renderTracking() {
  const tp = Boolean(settings.trackingProtection);
  const row = (key, title, desc, checked, extraDisabled = false) => `
    <div class="setting-row" style="${extraDisabled ? 'opacity:0.5;' : ''}">
      <div class="setting-info">
        <div class="setting-title">${esc(title)}</div>
        <div class="setting-desc">${desc}</div>
      </div>
      <div class="setting-control">
        <label class="cobalt-switch">
          <input type="checkbox" data-bool-setting="${key}" ${checked ? 'checked' : ''} ${extraDisabled ? 'disabled' : ''} />
          <span class="cobalt-switch-track"></span>
        </label>
      </div>
    </div>
  `;

  return `
    ${pageHero('privacy', 'Tracking protection', 'Protects your online activity and personal data from web trackers')}

    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Enable tracking protection</div>
          <div class="setting-desc">Applies all tracking, fingerprinting, and privacy header defenses below</div>
        </div>
        <div class="setting-control">
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="trackingProtection" ${tp ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>
    </div>

    <div class="section-heading">General</div>
    <div class="settings-card">
      ${row('blockTrackers', 'Block trackers', 'Blocks trackers and web analytics using Cobalt Tracking Protection rules', settings.blockTrackers, !tp)}
      ${row('stripTrackingParams', 'Remove tracking parameters from URLs', 'Removes utm_*, fbclid, gclid, msclkid, and tracking parameters from page URLs', settings.stripTrackingParams, !tp)}
      ${row('blockFingerprinting', 'Block fingerprinting', 'Blocks common fingerprinting scripts to make your browser harder to track', settings.blockFingerprinting, !tp)}
      ${row('hideSearchQueries', 'Hide search queries', 'Hides your searches from websites opened from search results', settings.hideSearchQueries, !tp)}
      ${row('sendGpcDnt', 'Ask websites not to track me', 'Send <span style="color:var(--c-primary);">Global Privacy Control</span> and <span style="color:var(--c-primary);">Do Not Track</span> signals', settings.sendGpcDnt, !tp)}
    </div>

    <div class="section-heading">Miscellaneous</div>
    <div class="settings-card">
      ${row('preventWebrtcLeak', 'Protect your IP from WebRTC leaks', 'Helps keep your real IP address hidden when using a VPN or proxy', settings.preventWebrtcLeak, !tp)}
      ${row('removeXClientData', 'Hide browser metadata header', 'Removes the X-Client-Data request header', settings.removeXClientData, !tp)}
    </div>
  `;
}

// ── Render: Allowlist ───────────────────────────────────────────
function buildLineNumbers(text) {
  const count = Math.max(10, String(text || '').split('\n').length);
  return Array.from({ length: count }, (_, i) => i + 1).join('\n');
}

function renderAllowlist() {
  const savedText = (settings.allowlist || []).join('\n');
  const dirty = allowlistDraft !== savedText;

  return `
    ${pageHero('checkCircle', t('allowlistTitle'), settings.invertAllowlist
      ? 'Inverted mode is ON: Cobalt blocks ads and trackers ONLY on websites listed below.'
      : "Cobalt doesn't block ads and trackers on websites from the list.")}

    <div class="editor-header-row">
      <div class="editor-header-title">
        <span class="syntax-badge">//*</span>
        <span>Allowlist</span>
        <span class="badge">${(settings.allowlist || []).length} domains</span>
      </div>
      <label class="cobalt-switch">
        <input type="checkbox" data-bool-setting="allowlistEnabled" ${settings.allowlistEnabled !== false ? 'checked' : ''} />
        <span class="cobalt-switch-track"></span>
      </label>
    </div>

    <div class="code-editor-shell">
      <div class="line-gutter" id="allowlistGutter">${buildLineNumbers(allowlistDraft)}</div>
      <textarea class="code-editor-textarea" id="allowlistEditor" spellcheck="false" placeholder="example.com&#10;bank.example.org">${esc(allowlistDraft)}</textarea>
    </div>

    <div class="editor-actions">
      <button class="btn btn-primary" id="btnSaveAllowlist" ${dirty ? '' : 'disabled'}>${esc(t('save'))}</button>
      <span style="font-size:12.5px;color:var(--c-text-secondary);">Enter one domain per line (e.g. <code>example.com</code>).</span>
    </div>

    <div class="section-heading">Behavior</div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Invert allowlist</div>
          <div class="setting-desc">Block ads and trackers only on websites in this list</div>
        </div>
        <div class="setting-control">
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="invertAllowlist" ${settings.invertAllowlist ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>
    </div>
  `;
}

// ── Render: User Rules ──────────────────────────────────────────
function renderUserRules() {
  const lines = (settings.userRules || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const q = userRuleSearch.trim().toLowerCase();
  const filtered = lines.filter((l) => !q || l.toLowerCase().includes(q));
  const compiled = compileFilterText(settings.userRules || '', 1, 2499, 50);

  return `
    ${pageHero('code', t('userRulesTitle'), 'Your rules for blocking and unblocking ads or entire websites')}

    <div class="editor-header-row">
      <div class="editor-header-title">
        <span class="syntax-badge">//*</span>
        <span>User rules</span>
        <span class="badge">${compiled.stats.dnrCount} DNR · ${compiled.stats.cosmeticCount} cosmetic</span>
      </div>
      <label class="cobalt-switch">
        <input type="checkbox" data-bool-setting="userRulesEnabled" ${settings.userRulesEnabled !== false ? 'checked' : ''} />
        <span class="cobalt-switch-track"></span>
      </label>
    </div>

    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
      <button type="button" class="syntax-link" id="btnToggleSyntax">${icon('info')}<span>Rule syntax</span></button>
      <button type="button" class="btn btn-outlined btn-sm" id="btnToggleBulk">${userRuleBulkMode ? 'List view' : 'Edit as text'}</button>
    </div>

    ${userRuleSyntaxOpen ? `
      <div class="syntax-panel">
        <div style="display:grid;gap:6px;">
          <div><code>||ads.example.com^</code> — Block domain and all subdomains</div>
          <div><code>@@||trusted.example.com^</code> — Allow / exception rule</div>
          <div><code>example.com##.promo-banner</code> — Hide CSS element on domain</div>
          <div><code>127.0.0.1 tracker.example.com</code> — Hosts file syntax</div>
          <div><code>203.0.113.10</code> — Block IPv4 address</div>
        </div>
      </div>
    ` : ''}

    ${userRuleBulkMode ? `
      <div class="code-editor-shell">
        <div class="line-gutter" id="userRulesGutter">${buildLineNumbers(userRulesDraft)}</div>
        <textarea class="code-editor-textarea" id="userRulesEditor" spellcheck="false" placeholder="||example-ads.com^&#10;@@||safe.example.com^&#10;example.com##.annoying-popup">${esc(userRulesDraft)}</textarea>
      </div>
      <div class="editor-actions">
        <button class="btn btn-primary" id="btnSaveUserRules">${esc(t('save'))}</button>
      </div>
    ` : `
      <div class="filter-search-bar" style="margin-bottom:10px;">
        <input type="text" id="userRuleSearchInput" value="${esc(userRuleSearch)}" placeholder="${esc(t('searchPlaceholder'))}" />
      </div>

      <div class="create-rule-bar">
        <input type="text" class="field-input" id="newRuleInput" placeholder="||ads.example.com^ or example.com##.banner" />
        <button class="btn btn-tonal" id="btnCreateRule">${icon('plus')}<span>Create rule</span></button>
      </div>

      ${filtered.length === 0
        ? `<div class="empty-state">${icon('code')}<div>${lines.length === 0 ? 'No rules yet' : 'No matching rules found'}</div></div>`
        : `<div style="border:1px solid var(--c-border);border-radius:var(--c-radius-md);overflow:hidden;background:var(--c-surface);">
            ${filtered.map((rule) => `
              <div class="rule-list-item">
                <span class="rule-list-text">${esc(rule)}</span>
                <button class="btn-icon" data-delete-rule="${esc(rule)}" title="Remove rule">${icon('trash')}</button>
              </div>
            `).join('')}
          </div>`
      }
    `}
  `;
}

// ── Render: General (clean core settings & quick links) ─────────
function renderGeneral() {
  return `
    ${pageHero('settings', t('generalTitle'), 'Core filtering mode, security warnings, and backup controls')}

    <div class="section-heading" style="margin-top:6px;">Protection</div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Filtering mode</div>
          <div class="setting-desc">Choose how aggressively Cobalt blocks ads and page elements</div>
        </div>
        <div class="setting-control">
          <select class="field-select" id="filteringModeSelect">
            <option value="none" ${settings.filteringMode === 'none' ? 'selected' : ''}>Off</option>
            <option value="basic" ${settings.filteringMode === 'basic' ? 'selected' : ''}>Basic</option>
            <option value="optimal" ${settings.filteringMode === 'optimal' ? 'selected' : ''}>Optimal</option>
            <option value="complete" ${settings.filteringMode === 'complete' ? 'selected' : ''}>Complete</option>
          </select>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Block search ads and promoted results</div>
          <div class="setting-desc">Hides sponsored search results and promoted feed placements</div>
        </div>
        <div class="setting-control">
          <label class="cobalt-switch">
            <input type="checkbox" id="toggleSearchAds" ${settings.enabledFilters.includes('ad_search') ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Warning screen for dangerous sites</div>
          <div class="setting-desc">Show a warning page before opening flagged phishing, scam, or malware sites</div>
        </div>
        <div class="setting-control">
          <button class="btn btn-outlined btn-sm" id="btnPreviewWarning">Preview</button>
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="warningPageEnabled" ${settings.warningPageEnabled ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Highlight flagged links on pages</div>
          <div class="setting-desc">Color malicious links red and show why they were flagged on hover</div>
        </div>
        <div class="setting-control">
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="linkScannerEnabled" ${settings.linkScannerEnabled !== false ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>
    </div>

    <div class="section-heading">Backup &amp; reset</div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Settings backup</div>
          <div class="setting-desc">Save or restore your filters, allowlist, user rules, and preferences (API keys excluded)</div>
        </div>
        <div class="setting-control">
          <button type="button" class="btn btn-outlined btn-sm" id="btnExportSettings">${icon('download')}<span>Export</span></button>
          <button type="button" class="btn btn-outlined btn-sm" id="btnImportSettings">${icon('upload')}<span>Import</span></button>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Reset settings</div>
          <div class="setting-desc">Restore all Cobalt preferences and filters to their defaults</div>
        </div>
        <div class="setting-control">
          <button type="button" class="btn btn-outlined btn-sm" style="color:var(--c-danger);border-color:var(--c-danger);" id="btnResetSettings">Reset</button>
        </div>
      </div>
    </div>

    <div class="section-heading">Support</div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Report an issue or vulnerability</div>
          <div class="setting-desc">Open a bug report or privately disclose a security issue on GitHub</div>
        </div>
        <div class="setting-control">
          <a class="btn btn-outlined btn-sm" href="https:
          <a class="btn btn-outlined btn-sm" href="https://github.com/pvrzz/cobalt/security/advisories/new" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">${icon('security')}<span>Report vulnerability</span></a>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Support Cobalt</div>
          <div class="setting-desc">Cobalt is free and open source — consider sponsoring development</div>
        </div>
        <div class="setting-control">
          <a class="btn btn-tonal btn-sm" href="https://github.com/sponsors/pvrzz" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="#f28b82" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
            <span>Sponsor</span>
          </a>
        </div>
      </div>
    </div>
  `;
}

// ── Render: Customization (Dedicated Tab) ───────────────────────
function renderCustomization() {
  const detectedLang = getEffectiveLocale();
  const isCustomFont = settings.fontPreset === 'custom';

  return `
    ${pageHero('palette', 'Customization', 'Theme, colors, font, language, alert sounds, and toolbar preferences')}

    <div class="section-heading" style="margin-top:6px;">Appearance</div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Color mode</div>
          <div class="setting-desc">Follows your browser or system theme automatically</div>
        </div>
        <div class="setting-control">
          <select class="field-select" id="themeModeSelect">
            <option value="system" ${settings.themeMode === 'system' ? 'selected' : ''}>System default</option>
            <option value="light" ${settings.themeMode === 'light' ? 'selected' : ''}>Light</option>
            <option value="dark" ${settings.themeMode === 'dark' ? 'selected' : ''}>Dark</option>
          </select>
        </div>
      </div>

      <div class="setting-row" style="align-items:flex-start;flex-direction:column;gap:8px;">
        <div class="setting-info">
          <div class="setting-title">${esc(t('accentColor'))}</div>
          <div class="setting-desc">Choose a preset, use your system accent, or pick any custom color</div>
        </div>
        <div class="swatch-grid">
          ${ACCENT_PRESETS.map((p) => `
            <button type="button" class="swatch-btn ${settings.accentPreset === p.id ? 'active' : ''}" data-accent-preset="${esc(p.id)}">
              <span class="swatch-dot" style="background:${p.id === 'custom' ? esc(settings.customAccent) : p.swatch};"></span>
              <span>${esc(p.label)}</span>
            </button>
          `).join('')}
          <input type="color" id="customAccentInput" value="${esc(settings.customAccent || '#3b82f6')}" title="Pick custom accent color" style="width:34px;height:30px;padding:0;border:none;background:transparent;cursor:pointer;" />
        </div>
        <div class="custom-preview-bar" style="width:100%;">
          <div class="custom-preview-sample">
            <span class="badge badge-accent">Live preview</span>
            <span style="font-size:13px;">The quick brown fox jumps over the lazy dog</span>
          </div>
          <div class="custom-preview-sample">
            <label class="cobalt-switch" aria-hidden="true">
              <input type="checkbox" checked tabindex="-1" />
              <span class="cobalt-switch-track"></span>
            </label>
            <button type="button" class="btn btn-primary btn-sm" tabindex="-1">Primary</button>
          </div>
        </div>
      </div>
    </div>

    <div class="section-heading">Font &amp; Language</div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">${esc(t('fontSetting'))}</div>
          <div class="setting-desc">Matches your browser's default font</div>
        </div>
        <div class="setting-control">
          <select class="field-select" id="fontPresetSelect">
            ${FONT_PRESETS.map((f) => `<option value="${esc(f.id)}" ${settings.fontPreset === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
          </select>
        </div>
      </div>

      ${isCustomFont ? `
        <div class="setting-row">
          <div class="setting-info">
            <div class="setting-title">Custom font family name</div>
            <div class="setting-desc">Any font installed on your system (e.g. Inter, Segoe UI, Consolas)</div>
          </div>
          <div class="setting-control">
            <input type="text" class="field-input" id="customFontInput" value="${esc(settings.customFont || '')}" placeholder="e.g. Inter" />
            <button class="btn btn-outlined btn-sm" id="btnApplyFont">Apply</button>
          </div>
        </div>
      ` : ''}

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">${esc(t('languageSetting'))}</div>
          <div class="setting-desc">Current language: <strong>${esc(detectedLang)}</strong></div>
        </div>
        <div class="setting-control">
          <select class="field-select" id="languageSelect">
            ${SUPPORTED_LANGUAGES.map((l) => `<option value="${esc(l.id)}" ${settings.language === l.id ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}
          </select>
        </div>
      </div>
    </div>

    <div class="section-heading">Warning Sounds</div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Play sound on warning screens</div>
          <div class="setting-desc">Play an alert sound when a dangerous site is blocked</div>
        </div>
        <div class="setting-control">
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="warningSoundEnabled" ${settings.warningSoundEnabled === true ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Preview sounds</div>
          <div class="setting-desc">Test the alert sound for each warning type</div>
        </div>
        <div class="setting-control">
          <select class="field-select" id="testSoundKind" aria-label="Warning sound type" style="max-width:190px;">
            ${WARNING_SOUND_KINDS.map((k) => `<option value="${esc(k.id)}">${esc(k.label)}</option>`).join('')}
          </select>
          <button class="btn btn-outlined btn-sm" id="btnTestSound">Play</button>
        </div>
      </div>
    </div>

    <div class="section-heading">Toolbar &amp; Menus</div>
    <div class="settings-card">
      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Show blocked count on toolbar icon</div>
          <div class="setting-desc">Displays the number of items blocked on the current tab</div>
        </div>
        <div class="setting-control">
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="showBadgeCount" ${settings.showBadgeCount ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <div class="setting-title">Add Cobalt to right-click context menu</div>
          <div class="setting-desc">Quick access to element picker, annoyance clearer, and site pause</div>
        </div>
        <div class="setting-control">
          <label class="cobalt-switch">
            <input type="checkbox" data-bool-setting="enableContextMenu" ${settings.enableContextMenu ? 'checked' : ''} />
            <span class="cobalt-switch-track"></span>
          </label>
        </div>
      </div>
    </div>
  `;
}

// ── Render: Rule Limits ─────────────────────────────────────────
function renderLimits() {
  const d = diagnostics || {};
  const pct = (val, max) => Math.min(100, Math.round(((val || 0) / Math.max(1, max)) * 100));
  const stats = d.stats || { totalBlocked: 0, totalCosmetic: 0, totalAnnoyances: 0, totalWarnings: 0, byDomain: {} };
  const topDomains = Object.entries(stats.byDomain || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);

  return `
    ${pageHero('activity', 'Rule limits', 'Your browser limits the number of rules that can be applied')}

    <div class="limit-group">
      <h2 class="limit-group-title">Dynamic rules</h2>
      <div class="limit-item">
        <div class="limit-desc">User-added rules, such as user rules, allowlisted websites, and custom filters</div>
        <div class="limit-value">${formatNumber(d.dynamicRulesCount || 0)} of ${formatNumber(d.maxDynamicRules || 30000)}</div>
        <div class="meter-track"><div class="meter-fill" style="width:${pct(d.dynamicRulesCount, d.maxDynamicRules || 30000)}%"></div></div>
      </div>
      <div class="limit-item">
        <div class="limit-desc">Unsafe dynamic rules (used for modifiers such as $redirect or modifyHeaders) — included in user-added rules</div>
        <div class="limit-value">${formatNumber(d.unsafeDynamicCount || 0)} of ${formatNumber(d.maxUnsafeDynamicRules || 5000)}</div>
      </div>
      <div class="limit-item">
        <div class="limit-desc">Regex rules — included in user-added rules</div>
        <div class="limit-value">${formatNumber(d.regexDynamicCount || 0)} of ${formatNumber(d.maxRegexDynamicRules || 1000)}</div>
      </div>
    </div>

    <div class="limit-group">
      <h2 class="limit-group-title">Static rulesets</h2>
      <div class="limit-item">
        <div class="limit-desc">Built-in filters, such as Block annoyances or Language-specific filters</div>
        <div class="limit-value">${formatNumber(d.enabledStaticRulesets || 0)} of ${formatNumber(d.maxEnabledRulesets || 50)}</div>
        <div class="meter-track"><div class="meter-fill" style="width:${pct(d.enabledStaticRulesets, d.maxEnabledRulesets || 50)}%"></div></div>
      </div>
    </div>

    <div class="limit-group">
      <h2 class="limit-group-title">Static rules</h2>
      <div class="limit-item">
        <div class="limit-desc">Rules from built-in filters</div>
        <div class="limit-value">${formatNumber(d.enabledStaticRuleCount || 0)} of ${formatNumber(d.maxStaticRules || 330000)}</div>
        <div class="meter-track"><div class="meter-fill" style="width:${pct(d.enabledStaticRuleCount, d.maxStaticRules || 330000)}%"></div></div>
      </div>
      <div class="limit-item">
        <div class="limit-desc">Regex rules — included in the above</div>
        <div class="limit-value">${formatNumber(d.enabledStaticRegexCount || 0)} of ${formatNumber(d.maxStaticRegexRules || 1000)}</div>
      </div>
    </div>

    <div class="section-heading">Active Threat Intelligence Warning Index</div>
    <div class="intel-grid">
      <div class="intel-card"><div class="intel-val">${formatNumber(d.threatDomainCount || 0)}</div><div class="intel-lbl">Flagged domains</div></div>
      <div class="intel-card"><div class="intel-val">${formatNumber(d.threatUrlCount || 0)}</div><div class="intel-lbl">Flagged full URLs</div></div>
      <div class="intel-card"><div class="intel-val">${formatNumber(d.threatIpCount || 0)}</div><div class="intel-lbl">Malicious IPs</div></div>
      <div class="intel-card"><div class="intel-val">${formatNumber(d.whitelistDomainCount || 0)}</div><div class="intel-lbl">Whitelisted domains</div></div>
    </div>

    <div class="section-heading">Lifetime Local Statistics</div>
    <div class="intel-grid">
      <div class="intel-card"><div class="intel-val">${formatNumber(stats.totalBlocked)}</div><div class="intel-lbl">Network blocked</div></div>
      <div class="intel-card"><div class="intel-val">${formatNumber(stats.totalCosmetic)}</div><div class="intel-lbl">Cosmetic hidden</div></div>
      <div class="intel-card"><div class="intel-val">${formatNumber(stats.totalAnnoyances)}</div><div class="intel-lbl">Annoyances cleared</div></div>
      <div class="intel-card"><div class="intel-val">${formatNumber(stats.totalWarnings || 0)}</div><div class="intel-lbl">Security warnings</div></div>
    </div>

    <div class="action-bar-card" style="margin-top:14px;">
      <button type="button" class="btn btn-tonal btn-sm" id="btnOpenLoggerLink">${icon('terminal')}<span>Open filtering log</span></button>
      <button type="button" class="btn btn-outlined btn-sm" style="color:var(--c-danger);border-color:var(--c-danger);" id="btnClearStats">Clear statistics</button>
    </div>

    ${topDomains.length ? `
      <div class="section-heading">Top blocked websites</div>
      <div style="background:var(--c-surface);border:1px solid var(--c-border);border-radius:var(--c-radius-md);padding:4px 16px;">
        ${topDomains.map(([dom, cnt]) => `<div class="top-domain-row"><span>${esc(dom)}</span><strong>${formatNumber(cnt)}</strong></div>`).join('')}
      </div>
    ` : ''}
  `;
}

// ── Main Render Dispatcher ──────────────────────────────────────
function render() {
  setActiveNav();
  const root = document.getElementById('viewRoot');
  if (activeTab === 'filters') {
    if (activeFilterGroup === 'custom') root.innerHTML = renderCustomGroupDetail();
    else if (activeFilterGroup) root.innerHTML = renderStandardGroupDetail(activeFilterGroup);
    else root.innerHTML = renderFiltersRoot();
  } else if (activeTab === 'tracking') {
    root.innerHTML = renderTracking();
  } else if (activeTab === 'allowlist') {
    root.innerHTML = renderAllowlist();
  } else if (activeTab === 'user_rules') {
    root.innerHTML = renderUserRules();
  } else if (activeTab === 'general') {
    root.innerHTML = renderGeneral();
  } else if (activeTab === 'customization') {
    root.innerHTML = renderCustomization();
  } else if (activeTab === 'limits') {
    root.innerHTML = renderLimits();
  }
  applyI18nToDom(document);
  bindViewEvents();
}

function bindViewEvents() {
  const root = document.getElementById('viewRoot');

  // Common boolean toggles
  for (const input of root.querySelectorAll('input[data-bool-setting]')) {
    input.addEventListener('change', async () => {
      const key = input.dataset.boolSetting;
      await persist({ [key]: input.checked });
      if (key === 'trackingProtection' || key === 'invertAllowlist' || key === 'allowlistEnabled' || key === 'userRulesEnabled' || key === 'warningPageEnabled' || key === 'linkScannerEnabled') {
        render();
      }
      toast('Setting updated');
    });
  }

  // Filters: check for updates
  document.getElementById('btnCheckUpdates')?.addEventListener('click', async () => {
    if (isCheckingUpdates) return;
    isCheckingUpdates = true;
    render();
    const res = await chrome.runtime.sendMessage({ type: 'COBALT_CHECK_UPDATES' });
    isCheckingUpdates = false;
    settings = await loadSettings();
    render();
    if (res?.errorCount > 0) {
      toast(`Checked updates (${res.updatedCount} updated, ${res.errorCount} failed)`);
    } else {
      toast(t('updatesUpToDate'));
    }
  });

  // Filters: search & status dropdown
  const searchEl = document.getElementById('filterSearchInput');
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      filterSearch = searchEl.value;
      const pos = searchEl.selectionStart;
      render();
      const ref = document.getElementById('filterSearchInput');
      if (ref) { ref.focus(); ref.setSelectionRange(pos, pos); }
    });
  }
  document.getElementById('filterStatusSelect')?.addEventListener('change', (e) => {
    filterStatusMode = e.target.value;
    render();
  });

  // Filters: drill-down & back
  for (const btn of root.querySelectorAll('[data-open-group]')) {
    btn.addEventListener('click', () => {
      activeFilterGroup = btn.dataset.openGroup;
      render();
    });
  }
  document.getElementById('btnBackFilters')?.addEventListener('click', () => {
    activeFilterGroup = null;
    render();
  });

  // Filters: group master toggle
  for (const chk of root.querySelectorAll('input[data-toggle-group]')) {
    chk.addEventListener('change', async () => {
      const gid = chk.dataset.toggleGroup;
      if (gid === 'custom') {
        await persist({ customListsGroupEnabled: chk.checked });
      } else {
        const items = getFiltersByGroup(gid).map((f) => f.id);
        const set = new Set(settings.enabledFilters);
        if (chk.checked) items.forEach((id) => set.add(id));
        else items.forEach((id) => set.delete(id));
        const groupPresetIds = new Set(POPULAR_EXTERNAL_LISTS.filter((p) => p.group === gid).map((p) => p.id));
        const hasInstalledPreset = (settings.managedFeeds || []).some((m) => groupPresetIds.has(m.id));
        if (gid === 'adult' && chk.checked && !hasInstalledPreset) {
          chk.disabled = true;
          toast('Downloading OISD NSFW...');
          const res = await chrome.runtime.sendMessage({
            type: 'COBALT_ADD_CUSTOM_URL',
            presetId: 'ext_oisd_nsfw',
          });
          settings = await loadSettings();
          render();
          if (!res?.ok) toast(`Failed: ${res?.error || 'Could not download list'}`);
          else toast(`Enabled ${res.entry.name}`);
          return;
        }
        const managedFeeds = (settings.managedFeeds || []).map((m) =>
          groupPresetIds.has(m.id) ? { ...m, enabled: chk.checked } : m
        );
        await persist({ enabledFilters: [...set], managedFeeds });
      }
      render();
    });
  }

  // Managed curated feed toggle (auto-fetches when toggled ON for the first time, warns on overlap/conflicts)
  for (const chk of root.querySelectorAll('input[data-toggle-managed]')) {
    chk.addEventListener('change', async () => {
      const presetId = chk.dataset.toggleManaged;
      const preset = POPULAR_EXTERNAL_LISTS.find((p) => p.id === presetId);
      if (chk.checked) {
        const warnings = getRuleWarnings(presetId, false);
        if (warnings.length > 0) {
          const proceed = await showOverlapWarningModal(preset?.name || presetId, warnings);
          if (!proceed) {
            chk.checked = false;
            return;
          }
        }
      }
      const existing = (settings.managedFeeds || []).find((m) => m.id === presetId);
      if (chk.checked && !existing) {
        chk.disabled = true;
        toast('Downloading filter list...');
        const res = await chrome.runtime.sendMessage({
          type: 'COBALT_ADD_CUSTOM_URL',
          presetId,
          ipsumLevel: settings.ipsumLevel || 3,
        });
        settings = await loadSettings();
        render();
        if (!res?.ok) toast(`Failed: ${res?.error || 'Could not download list'}`);
        else toast(`Enabled ${res.entry.name}`);
        return;
      }
      const managedFeeds = (settings.managedFeeds || []).map((m) =>
        m.id === presetId ? { ...m, enabled: chk.checked } : m
      );
      await persist({ managedFeeds });
      render();
    });
  }

  // Filters: individual built-in toggle (warns on experimental / conflicting lists)
  for (const chk of root.querySelectorAll('input[data-toggle-filter]')) {
    chk.addEventListener('change', async () => {
      const fid = chk.dataset.toggleFilter;
      if (chk.checked) {
        const def = BUILTIN_FILTERS.find((f) => f.id === fid);
        const warnings = getRuleWarnings(fid, true);
        if (warnings.length > 0) {
          const proceed = await showOverlapWarningModal(def?.name || fid, warnings);
          if (!proceed) {
            chk.checked = false;
            return;
          }
        }
      }
      const set = new Set(settings.enabledFilters);
      if (chk.checked) set.add(fid);
      else set.delete(fid);
      await persist({ enabledFilters: [...set] });
      render();
    });
  }

  // Custom group: install / sync uBlock Origin Priority Pack
  document.getElementById('btnInstallUboPack')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Syncing...';
    const res = await chrome.runtime.sendMessage({ type: 'COBALT_INSTALL_UBO_PACK', forceRefresh: true });
    settings = await loadSettings();
    render();
    if (res?.failed > 0) {
      toast(`Synced uBlock Origin (${res.added} added, ${res.updated} updated, ${res.failed} failed)`);
    } else {
      toast(`uBlock Origin Priority Pack synced (${res.added + res.updated} lists)`);
    }
  });

  // Custom group: warning slider + category sync & template download
  const syncCustomWarnControls = () => {
    const isSec = document.getElementById('customIsSecurity');
    const isWl = document.getElementById('customIsWhitelist');
    const catSel = document.getElementById('customWarnCategory');
    if (!isSec || !isWl || !catSel) return;
    if (isWl.checked) {
      isSec.checked = false;
      isSec.disabled = true;
      catSel.disabled = true;
    } else {
      isSec.disabled = false;
      catSel.disabled = !isSec.checked;
    }
  };
  document.getElementById('customIsSecurity')?.addEventListener('change', syncCustomWarnControls);
  document.getElementById('customIsWhitelist')?.addEventListener('change', syncCustomWarnControls);
  document.getElementById('btnDownloadCustomTemplate')?.addEventListener('click', () => {
    const template = [
      '! Title: My Custom Cobalt List',
      '! Toggle "Show warning screen" when importing to show Cobalt\'s warning page on visit.',
      '! Supported formats (one rule per line):',
      '!   ||example.com^             (Adblock domain rule)',
      '!   example.org                (Plain domain)',
      '!   127.0.0.1 tracker.example  (Hosts format)',
      '!   https://bad.example/path   (Exact URL)',
      '!   203.0.113.10               (Public IPv4 address)',
      '!   @@||trusted.example.com^   (Allow / exception rule)',
      '!   example.com##.promo-banner (Element hiding rule)',
      '',
      '||distracting-site.example^',
      'another-site.example',
      '',
    ].join('\n');
    const blob = new Blob([template], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cobalt-custom-filter-template.txt';
    a.click();
    URL.revokeObjectURL(url);
    toast('Downloaded template');
  });

  // Custom group: add from URL
  document.getElementById('btnAddCustomUrl')?.addEventListener('click', async (e) => {
    const url = document.getElementById('customUrlInput').value.trim();
    const name = document.getElementById('customUrlName').value.trim();
    const mode = document.getElementById('customIsWhitelist').checked ? 'whitelist' : 'block';
    const isSecurityFeed = mode !== 'whitelist' && document.getElementById('customIsSecurity').checked;
    const warningCategory = isSecurityFeed ? (document.getElementById('customWarnCategory')?.value || 'Content warning') : null;
    if (!url || !/^https?:\/\//i.test(url)) return toast('Enter a valid http(s) filter URL');
    const btn = e.currentTarget;
    btn.disabled = true;
    toast('Fetching & compiling list...');
    const res = await chrome.runtime.sendMessage({ type: 'COBALT_ADD_CUSTOM_URL', url, name, isSecurityFeed, warningCategory, mode });
    btn.disabled = false;
    if (!res?.ok) return toast(`Failed: ${res?.error || 'Could not fetch URL'}`);
    settings = await loadSettings();
    render();
    toast(`Added "${res.entry.name}" (${res.entry.ruleCount} DNR rules)`);
  });

  // Custom group: import from file
  document.getElementById('btnImportFilterFile')?.addEventListener('click', () => {
    document.getElementById('hiddenFilterFile').click();
  });

  // Custom group: one-click subscribe preset
  for (const btn of root.querySelectorAll('button[data-subscribe-preset]')) {
    btn.addEventListener('click', async () => {
      const presetId = btn.dataset.subscribePreset;
      btn.disabled = true;
      btn.textContent = 'Adding...';
      const res = await chrome.runtime.sendMessage({
        type: 'COBALT_ADD_CUSTOM_URL',
        presetId,
        ipsumLevel: settings.ipsumLevel || 3,
      });
      if (!res?.ok) {
        btn.disabled = false;
        btn.textContent = 'Add';
        return toast(`Failed: ${res?.error || 'Could not download list'}`);
      }
      settings = await loadSettings();
      render();
      toast(res.alreadyExists ? 'Already subscribed' : `Subscribed to ${res.entry.name}`);
    });
  }

  // IPsum level selector
  document.getElementById('ipsumLevelSel')?.addEventListener('change', async (e) => {
    const level = Number(e.target.value);
    toast(`Updating IPsum to level ${level}+...`);
    await chrome.runtime.sendMessage({ type: 'COBALT_SET_IPSUM_LEVEL', level });
    settings = await loadSettings();
    render();
    toast(`IPsum set to level ${level}+`);
  });

  // Custom list toggle / delete
  for (const chk of root.querySelectorAll('input[data-toggle-custom]')) {
    chk.addEventListener('change', async () => {
      const id = chk.dataset.toggleCustom;
      const customLists = (settings.customLists || []).map((l) => (l.id === id ? { ...l, enabled: chk.checked } : l));
      await persist({ customLists });
      render();
    });
  }
  for (const chk of root.querySelectorAll('input[data-toggle-custom-warn]')) {
    chk.addEventListener('change', async () => {
      const id = chk.dataset.toggleCustomWarn;
      const customLists = (settings.customLists || []).map((l) =>
        l.id === id
          ? { ...l, isSecurityFeed: chk.checked, warningCategory: chk.checked ? (l.warningCategory || 'Content warning') : null }
          : l
      );
      await persist({ customLists });
      render();
      toast(chk.checked ? 'Screen warning enabled' : 'Screen warning disabled');
    });
  }
  for (const btn of root.querySelectorAll('button[data-delete-custom]')) {
    btn.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'COBALT_DELETE_CUSTOM_LIST', id: btn.dataset.deleteCustom });
      settings = await loadSettings();
      render();
      toast('Custom list removed');
    });
  }

  // Allowlist editor
  const alEditor = document.getElementById('allowlistEditor');
  const alGutter = document.getElementById('allowlistGutter');
  if (alEditor && alGutter) {
    alEditor.addEventListener('input', () => {
      allowlistDraft = alEditor.value;
      alGutter.textContent = buildLineNumbers(allowlistDraft);
      const saveBtn = document.getElementById('btnSaveAllowlist');
      if (saveBtn) saveBtn.disabled = allowlistDraft === (settings.allowlist || []).join('\n');
    });
    alEditor.addEventListener('scroll', () => { alGutter.scrollTop = alEditor.scrollTop; });
  }
  document.getElementById('btnSaveAllowlist')?.addEventListener('click', async () => {
    const parsed = [...new Set(allowlistDraft.split(/\r?\n/).map(normalizeAllowlistDomain).filter(Boolean))];
    await persist({ allowlist: parsed });
    allowlistDraft = parsed.join('\n');
    render();
    toast(`Saved ${parsed.length} allowlisted domains`);
  });

  // User rules
  document.getElementById('btnToggleSyntax')?.addEventListener('click', () => {
    userRuleSyntaxOpen = !userRuleSyntaxOpen;
    render();
  });
  document.getElementById('btnToggleBulk')?.addEventListener('click', () => {
    userRuleBulkMode = !userRuleBulkMode;
    userRulesDraft = settings.userRules || '';
    render();
  });
  const urSearch = document.getElementById('userRuleSearchInput');
  if (urSearch) {
    urSearch.addEventListener('input', () => {
      userRuleSearch = urSearch.value;
      const pos = urSearch.selectionStart;
      render();
      const ref = document.getElementById('userRuleSearchInput');
      if (ref) { ref.focus(); ref.setSelectionRange(pos, pos); }
    });
  }
  document.getElementById('btnCreateRule')?.addEventListener('click', async () => {
    const inp = document.getElementById('newRuleInput');
    const rule = inp.value.trim();
    if (!rule) return;
    await chrome.runtime.sendMessage({ type: 'COBALT_ADD_USER_RULE', rule });
    settings = await loadSettings();
    userRulesDraft = settings.userRules || '';
    render();
    toast('Rule created');
  });
  for (const btn of root.querySelectorAll('button[data-delete-rule]')) {
    btn.addEventListener('click', async () => {
      const target = btn.dataset.deleteRule;
      const remaining = (settings.userRules || '').split(/\r?\n/).filter((l) => l.trim() && l.trim() !== target);
      await persist({ userRules: remaining.join('\n') });
      userRulesDraft = settings.userRules || '';
      render();
      toast('Rule deleted');
    });
  }
  const urEditor = document.getElementById('userRulesEditor');
  const urGutter = document.getElementById('userRulesGutter');
  if (urEditor && urGutter) {
    urEditor.addEventListener('input', () => {
      userRulesDraft = urEditor.value;
      urGutter.textContent = buildLineNumbers(userRulesDraft);
    });
    urEditor.addEventListener('scroll', () => { urGutter.scrollTop = urEditor.scrollTop; });
  }
  document.getElementById('btnSaveUserRules')?.addEventListener('click', async () => {
    await persist({ userRules: userRulesDraft });
    render();
    toast('User rules saved & compiled');
  });

  // General: Theme, Accent, Font, Language, Mode, Search Ads, Warning preview, Export/Import
  document.getElementById('themeModeSelect')?.addEventListener('change', async (e) => {
    await persist({ themeMode: e.target.value }, false);
    applyTheme(settings);
    toast('Theme mode updated');
  });
  for (const btn of root.querySelectorAll('button[data-accent-preset]')) {
    btn.addEventListener('click', async () => {
      await persist({ accentPreset: btn.dataset.accentPreset }, true);
      applyTheme(settings);
      render();
    });
  }
  document.getElementById('customAccentInput')?.addEventListener('change', async (e) => {
    await persist({ accentPreset: 'custom', customAccent: e.target.value }, false);
    applyTheme(settings);
    render();
  });
  document.getElementById('fontPresetSelect')?.addEventListener('change', async (e) => {
    await persist({ fontPreset: e.target.value }, false);
    applyTheme(settings);
    render();
  });
  document.getElementById('btnApplyFont')?.addEventListener('click', async () => {
    const val = document.getElementById('customFontInput').value.trim();
    await persist({ fontPreset: 'custom', customFont: val }, false);
    applyTheme(settings);
    toast('Font applied');
  });
  document.getElementById('languageSelect')?.addEventListener('change', async (e) => {
    await persist({ language: e.target.value }, false);
    await initI18n(settings.language);
    render();
    toast('Language updated');
  });
  document.getElementById('filteringModeSelect')?.addEventListener('change', async (e) => {
    const mode = e.target.value;
    await persist({ filteringMode: mode, enabled: mode !== 'none' });
    toast(`Filtering mode: ${mode}`);
  });
  document.getElementById('toggleSearchAds')?.addEventListener('change', async (e) => {
    const set = new Set(settings.enabledFilters);
    if (e.target.checked) set.add('ad_search');
    else set.delete('ad_search');
    await persist({ enabledFilters: [...set] });
    toast('Search ad filter updated');
  });
  document.getElementById('btnPreviewWarning')?.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('blocked/warning.html?demo=phishing') });
  });
  document.getElementById('btnTestSound')?.addEventListener('click', async () => {
    const kind = document.getElementById('testSoundKind')?.value || 'phishing';
    const ok = await playWarningSound(kind);
    toast(ok ? `Played ${kind} alert` : 'Could not play sound');
  });
  const ALLOWED_API_KEYS = new Set(['googleSafeBrowsingKey', 'virusTotalApiKey']);
  document.querySelectorAll('[data-api-key]').forEach((input) => {
    input.addEventListener('change', async () => {
      const key = input.dataset.apiKey;
      if (!ALLOWED_API_KEYS.has(key)) return;
      const val = String(input.value || '').trim().slice(0, 160);
      await persist({ [key]: val });
      toast(val ? 'API key saved' : 'API key cleared');
    });
  });

  document.getElementById('btnExportSettings')?.addEventListener('click', () => {
    const safeExport = { ...settings, googleSafeBrowsingKey: '', virusTotalApiKey: '' };
    const blob = new Blob([JSON.stringify(safeExport, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cobalt-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Settings exported');
  });
  document.getElementById('btnImportSettings')?.addEventListener('click', () => {
    document.getElementById('hiddenBackupFile').click();
  });

  // Additional settings
  document.getElementById('updateIntervalSelect')?.addEventListener('change', async (e) => {
    await persist({ updateIntervalHours: Number(e.target.value) });
    toast('Update schedule updated');
  });
  document.getElementById('btnOpenLoggerLink')?.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('logger/logger.html') });
  });
  document.getElementById('btnClearStats')?.addEventListener('click', async () => {
    if (!confirm('Clear all local blocking statistics?')) return;
    await chrome.runtime.sendMessage({ type: 'COBALT_CLEAR_STATS' });
    toast('Statistics cleared');
  });
  document.getElementById('btnResetSettings')?.addEventListener('click', async () => {
    if (!confirm('Reset all Cobalt settings, custom lists, allowlist, and user rules to defaults?')) return;
    const res = await chrome.runtime.sendMessage({ type: 'COBALT_RESET_DEFAULTS' });
    settings = res?.settings || (await loadSettings());
    allowlistDraft = (settings.allowlist || []).join('\n');
    userRulesDraft = settings.userRules || '';
    await initI18n(settings.language);
    applyTheme(settings);
    render();
    toast('Cobalt reset to defaults');
  });
}

// ── File Upload Handlers ────────────────────────────────────────
document.getElementById('hiddenFilterFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  const text = await file.text();
  const mode = document.getElementById('customIsWhitelist')?.checked ? 'whitelist' : 'block';
  const isSecurityFeed = mode !== 'whitelist' && Boolean(document.getElementById('customIsSecurity')?.checked);
  const warningCategory = isSecurityFeed ? (document.getElementById('customWarnCategory')?.value || 'Content warning') : null;
  const res = await chrome.runtime.sendMessage({
    type: 'COBALT_ADD_CUSTOM_FILE',
    name: file.name,
    text,
    isSecurityFeed,
    warningCategory,
    mode,
  });
  if (!res?.ok) return toast('Failed to import filter file');
  settings = await loadSettings();
  render();
  toast(`Imported "${file.name}" (${res.entry.ruleCount} DNR rules)`);
});

document.getElementById('hiddenBackupFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const clean = sanitizeImportedSettings(parsed);
    await persist(clean);
    allowlistDraft = (settings.allowlist || []).join('\n');
    userRulesDraft = settings.userRules || '';
    await initI18n(settings.language);
    applyTheme(settings);
    render();
    toast('Settings imported successfully');
  } catch {
    toast('Invalid Cobalt JSON backup file');
  }
});

// ── Sidebar Navigation ──────────────────────────────────────────
document.getElementById('sidebarNav').addEventListener('click', async (e) => {
  const btn = e.target.closest('.nav-item[data-tab]');
  if (!btn) return;
  activeTab = btn.dataset.tab;
  activeFilterGroup = null;
  if (activeTab === 'allowlist') allowlistDraft = (settings.allowlist || []).join('\n');
  if (activeTab === 'user_rules') userRulesDraft = settings.userRules || '';
  if (activeTab === 'limits') {
    diagnostics = await chrome.runtime.sendMessage({ type: 'COBALT_GET_DIAGNOSTICS' });
  }
  render();
});

document.getElementById('navOpenLogger').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('logger/logger.html') });
});

// Top Chrome Settings search pill live navigation
const SECURITY_JUMP_KEYWORDS = ['cloudflare', 'quad9', 'virustotal', 'safe browsing', 'dns', 'api'];
const ANNOYANCE_JUMP_KEYWORDS = ['cookie reject', 'scroll', 'frozen', 'unlock', 'anti-adblock'];

const GLOBAL_TAB_KEYWORDS = {
  tracking: ['track', 'cookie param', 'utm', 'fingerprint', 'gpc', 'dnt', 'webrtc', 'x-client-data', 'metadata', 'referer', 'search quer'],
  allowlist: ['allowlist', 'whitelist', 'exception', 'pause site', 'trusted', 'invert'],
  user_rules: ['user rule', 'custom rule', 'syntax', 'cosmetic'],
  general: ['mode', 'warning', 'phish', 'export', 'import', 'preview', 'search ad', 'link', 'backup', 'reset', 'sponsor', 'issue', 'vuln', 'report'],
  customization: ['theme', 'color', 'accent', 'font', 'language', 'locale', 'sound', 'audio', 'chime', 'badge', 'context menu', 'appearance', 'dark', 'light'],
  filters: ['auto-update', 'update'],
  limits: ['limit', 'budget', 'static', 'dynamic', 'regex', 'diagnostic', 'stat', 'clear stat', 'threat index', 'logger'],
};

document.getElementById('globalSearchInput')?.addEventListener('input', async (e) => {
  const q = e.target.value.trim().toLowerCase();
  if (!q) {
    filterSearch = '';
    if (activeTab === 'filters') render();
    return;
  }
  if (SECURITY_JUMP_KEYWORDS.some((w) => w.includes(q) || q.includes(w))) {
    activeTab = 'filters';
    activeFilterGroup = 'security';
    filterSearch = '';
    render();
    return;
  }
  if (ANNOYANCE_JUMP_KEYWORDS.some((w) => w.includes(q) || q.includes(w))) {
    activeTab = 'filters';
    activeFilterGroup = 'annoyances';
    filterSearch = '';
    render();
    return;
  }
  const matchedTab = Object.entries(GLOBAL_TAB_KEYWORDS).find(([, words]) =>
    words.some((w) => w.includes(q) || q.includes(w))
  )?.[0];
  if (matchedTab) {
    activeTab = matchedTab;
    activeFilterGroup = null;
    if (matchedTab === 'limits') {
      diagnostics = await chrome.runtime.sendMessage({ type: 'COBALT_GET_DIAGNOSTICS' });
    }
  } else {
    activeTab = 'filters';
    activeFilterGroup = null;
    filterSearch = q;
  }
  render();
});

async function init() {
  settings = await loadSettings();
  allowlistDraft = (settings.allowlist || []).join('\n');
  userRulesDraft = settings.userRules || '';
  await initI18n(settings.language);
  applyTheme(settings);
  watchSystemTheme(() => settings);
  setSidebarIcons();

  const hash = location.hash.replace('#', '');
  if (['general', 'filters', 'tracking', 'allowlist', 'user_rules', 'customization', 'limits'].includes(hash)) {
    activeTab = hash;
  }
  if (activeTab === 'limits') {
    diagnostics = await chrome.runtime.sendMessage({ type: 'COBALT_GET_DIAGNOSTICS' });
  }
  render();
}

init();
