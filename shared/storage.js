import { getDefaultEnabledFilterIds, BUILTIN_FILTERS } from '../data/filter-catalog.js';

export const STORAGE_KEY = 'cobaltSettings';
export const CUSTOM_CONTENT_KEY = 'cobaltCustomListData';
export const STATS_KEY = 'cobaltStats';

export const POPULAR_EXTERNAL_LISTS = [

  {
    id: 'ext_ubo_filters',
    group: 'ad_blocking',
    category: 'uBlock Origin (Default Priority)',
    mode: 'block',
    isPriority: true,
    rulePriority: 30,
    format: 'uBO / ABP + cosmetic',
    name: 'uBlock Origin Filters',
    description: 'Core uBlock Origin filter list covering modern ads, anti-adblock workarounds, and element hiding.',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt',
  },
  {
    id: 'ext_ubo_quick_fixes',
    group: 'ad_blocking',
    category: 'uBlock Origin (Default Priority)',
    mode: 'block',
    isPriority: true,
    rulePriority: 40,
    format: 'uBO Quick fixes',
    name: 'uBlock Origin Quick Fixes',
    description: 'Fast-moving fixes for broken sites, video ad changes, and pop-up bypasses.',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/quick-fixes.txt',
  },
  {
    id: 'ext_ubo_privacy',
    group: 'privacy',
    category: 'uBlock Origin (Default Priority)',
    mode: 'block',
    isPriority: true,
    rulePriority: 30,
    format: 'uBO / ABP',
    name: 'uBlock Origin Privacy',
    description: 'Supplemental tracker, telemetry, and URL-tracking defenses maintained by uBlock Origin.',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/privacy.txt',
  },
  {
    id: 'ext_ubo_unbreak',
    group: 'other',
    category: 'uBlock Origin (Default Priority)',
    mode: 'block',
    isPriority: true,
    rulePriority: 120,
    format: 'uBO Unbreak',
    name: 'uBlock Origin Unbreak',
    description: 'High-priority compatibility rules preventing false positives and site breakage.',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/unbreak.txt',
  },
  {
    id: 'ext_ubo_annoy_cookies',
    group: 'annoyances',
    category: 'uBlock Origin (Default Priority)',
    mode: 'block',
    isPriority: true,
    rulePriority: 30,
    format: 'uBO Annoyances',
    name: 'uBlock Origin Annoyances — Cookies',
    description: 'Removes GDPR cookie banners and consent overlays with minimal breakage.',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/annoyances-cookies.txt',
  },
  {
    id: 'ext_ubo_annoy_others',
    group: 'annoyances',
    category: 'uBlock Origin (Default Priority)',
    mode: 'block',
    isPriority: true,
    rulePriority: 30,
    format: 'uBO Annoyances',
    name: 'uBlock Origin Annoyances — Others',
    description: 'Clears newsletter popups, app prompts, sticky widgets, and floating nag bars.',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/annoyances-others.txt',
  },

  {
    id: 'ext_adguard_base',
    group: 'ad_blocking',
    category: 'Ads & Trackers',
    mode: 'block',
    format: 'AdGuard / ABP + cosmetic',
    name: 'AdGuard Base Filter',
    description: 'AdGuard’s core ad-blocking filter list (filter_2_Base).',
    url: 'https://raw.githubusercontent.com/AdguardTeam/FiltersRegistry/master/filters/filter_2_Base/filter.txt',
  },
  {
    id: 'ext_easylist',
    group: 'ad_blocking',
    category: 'Ads & Trackers',
    mode: 'block',
    format: 'Adblock Plus + cosmetic',
    name: 'EasyList',
    description: 'Primary community-maintained network and cosmetic ad-blocking filter list (includes AI platform ad rules).',
    url: 'https://easylist.to/easylist/easylist.txt',
  },
  {
    id: 'ext_abp_anti_cv',
    group: 'ad_blocking',
    category: 'Ads & Trackers',
    mode: 'block',
    format: 'ABP Anti-CV',
    name: 'Adblock Plus Anti-Circumvention',
    description: 'Counters ad-blocker circumvention and sponsored placements, including on AI assistant platforms.',
    url: 'https://easylist-downloads.adblockplus.org/abp-filters-anti-cv.txt',
  },
  {
    id: 'ext_easyprivacy',
    group: 'privacy',
    category: 'Ads & Trackers',
    mode: 'block',
    format: 'Adblock Plus',
    name: 'EasyPrivacy',
    description: 'Blocks tracking scripts, web analytics, and telemetry beacons.',
    url: 'https://easylist.to/easylist/easyprivacy.txt',
  },
  {
    id: 'ext_hagezi_pro',
    group: 'ad_blocking',
    category: 'Ads & Trackers',
    mode: 'block',
    format: 'Adblock ||domain^',
    name: 'HaGeZi Multi PRO',
    description: 'Comprehensive list blocking ads, trackers, telemetry, scams, and malware.',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/pro.txt',
  },
  {
    id: 'ext_hagezi_popup',
    group: 'ad_blocking',
    category: 'Ads & Trackers',
    mode: 'block',
    format: 'Adblock ||domain^',
    name: 'HaGeZi Pop-Up Ads',
    description: 'Targets aggressive pop-up and redirect ad networks.',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/popupads.txt',
  },
  {
    id: 'ext_oisd_big',
    group: 'ad_blocking',
    category: 'Ads & Trackers',
    mode: 'block',
    format: 'Wildcard / DNS',
    name: 'OISD Big (GitHub Mirror)',
    description: 'Low false-positive all-in-one ad and tracker blocklist (big.oisd.nl mirror).',
    url: 'https://raw.githubusercontent.com/sjhgvr/oisd/refs/heads/main/domainswild2_big.txt',
  },

  {
    id: 'ext_hagezi_fake',
    group: 'security',
    category: 'Phishing, Scams & Fake Sites',
    warningCategory: 'Scam / Fake Site',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Adblock ||domain^',
    name: 'HaGeZi Fake / Scam Sites',
    description: 'Blocks fake shops, subscription traps, and online rip-off websites.',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/fake.txt',
  },
  {
    id: 'ext_phishing_army',
    group: 'security',
    category: 'Phishing, Scams & Fake Sites',
    warningCategory: 'Phishing',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Plain domains',
    name: 'Phishing Army Extended',
    description: 'Extended community phishing domain blocklist (one domain per line).',
    url: 'https://phishing.army/download/phishing_army_blocklist_extended.txt',
  },
  {
    id: 'ext_openphish',
    group: 'security',
    category: 'Phishing, Scams & Fake Sites',
    warningCategory: 'Phishing',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Full URLs',
    name: 'OpenPhish Community Feed',
    description: 'Verified active phishing URLs (triggers warning page on exact link visits).',
    url: 'https://raw.githubusercontent.com/openphish/public_feed/refs/heads/main/feed.txt',
  },
  {
    id: 'ext_phishing_filter',
    group: 'security',
    category: 'Phishing, Scams & Fake Sites',
    warningCategory: 'Phishing',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Plain domains',
    name: 'Phishing Domains Blocklist (malware-filter)',
    description: 'Actively maintained phishing domain blocklist updated every 12 hours.',
    url: 'https://malware-filter.gitlab.io/phishing-filter/phishing-filter-domains.txt',
  },

  {
    id: 'ext_hagezi_tif_abp',
    group: 'security',
    category: 'Malware, Badware & Cryptojacking',
    warningCategory: 'Malware / Threat Intel',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Adblock ||domain^',
    name: 'HaGeZi Threat Intelligence Feeds (Mini, Adblock)',
    description: 'Browser-sized Threat Intelligence Feed covering active malware, phishing, C2, and scams.',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/tif.mini.txt',
  },
  {
    id: 'ext_hagezi_tif_domains',
    group: 'security',
    category: 'Malware, Badware & Cryptojacking',
    warningCategory: 'Malware / Threat Intel',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Plain domains',
    name: 'HaGeZi Threat Intelligence Feeds (Mini, Domains)',
    description: 'Plain-domain Threat Intelligence Feed (browser-sized active malware, phishing, C2, scams).',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/tif.mini-onlydomains.txt',
  },
  {
    id: 'ext_urlhaus',
    group: 'security',
    category: 'Malware, Badware & Cryptojacking',
    warningCategory: 'Malware',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Plain domains',
    name: 'URLHaus Online (malware-filter mirror)',
    description: 'Free public mirror of active online URLHaus malware domains, updated every 12 hours.',
    url: 'https://malware-filter.gitlab.io/urlhaus-filter/urlhaus-filter-domains-online.txt',
  },
  {
    id: 'ext_ubo_badware',
    group: 'security',
    category: 'Malware, Badware & Cryptojacking',
    warningCategory: 'Badware',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Adblock syntax',
    name: 'uBlock Origin Badware Risks',
    description: 'Blocks malicious redirects, fake software downloads, and badware hosts.',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/badware.txt',
  },
  {
    id: 'ext_ubo_resource_abuse',
    group: 'security',
    category: 'Malware, Badware & Cryptojacking',
    warningCategory: 'Cryptojacking / Abuse',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Adblock syntax',
    name: 'uBlock Origin Resource Abuse',
    description: 'Stops browser cryptominers and abusive background scripts.',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/resource-abuse.txt',
  },
  {
    id: 'ext_spam404',
    group: 'security',
    category: 'Malware, Badware & Cryptojacking',
    warningCategory: 'Scam / Malware',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Plain domains',
    name: 'Spam404 Main Blacklist',
    description: 'Known scams, fraudulent sites, and malware domains.',
    url: 'https://raw.githubusercontent.com/Spam404/lists/master/main-blacklist.txt',
  },

  {
    id: 'ext_ipsum',
    group: 'security',
    category: 'Malicious IPs',
    warningCategory: 'Malicious IP',
    mode: 'block',
    isSecurityFeed: true,
    isIpsum: true,
    format: 'Plain IPs (Level 1–8)',
    name: 'IPsum (Level 3+ default)',
    description: 'Threat-intel IPs appearing on multiple public blacklists. Strictness level is configurable.',
    url: 'https://raw.githubusercontent.com/stamparm/ipsum/master/levels/3.txt',
  },
  {
    id: 'ext_cinsscore_ips',
    group: 'security',
    category: 'Malicious IPs',
    warningCategory: 'Malware IP',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Plain IPs',
    name: 'CINS Army Malicious IPs',
    description: 'Active malicious source IP addresses tracked by CINSscore Threat Intelligence.',
    url: 'https://cinsscore.com/list/ci-badguys.txt',
  },
  {
    id: 'ext_emergingthreats_ips',
    group: 'security',
    category: 'Malicious IPs',
    warningCategory: 'Botnet C2 IP',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Plain IPs',
    name: 'Emerging Threats Compromised IPs',
    description: 'Known compromised hosts and active C2 IP addresses from Emerging Threats.',
    url: 'https://rules.emergingthreats.net/blockrules/compromised-ips.txt',
  },

  {
    id: 'ext_hagezi_nsfw',
    group: 'adult',
    category: 'Adult Content',
    warningCategory: 'Adult content',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Adblock ||domain^',
    name: 'HaGeZi NSFW',
    description: 'Comprehensive adult, explicit, and pornographic domain blocklist by HaGeZi.',
    url: 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/nsfw.txt',
  },
  {
    id: 'ext_oisd_nsfw',
    group: 'adult',
    category: 'Adult Content',
    warningCategory: 'Adult content',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Wildcard / DNS',
    name: 'OISD NSFW (Small)',
    description: 'Fast, low false-positive list of major adult websites maintained by OISD (updated daily).',
    url: 'https://raw.githubusercontent.com/sjhgvr/oisd/main/domainswild2_nsfw_small.txt',
  },
  {
    id: 'ext_stevenblack_porn',
    group: 'adult',
    category: 'Adult Content',
    warningCategory: 'Adult content',
    mode: 'block',
    isSecurityFeed: true,
    format: 'Hosts (0.0.0.0)',
    name: 'StevenBlack Porn Hosts',
    description: 'Community-maintained hosts file blocking explicit adult websites.',
    url: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/porn/hosts',
  },

  {
    id: 'ext_anudeep_whitelist',
    group: 'other',
    category: 'Whitelist (False-Positive Prevention)',
    mode: 'whitelist',
    format: 'Plain domains',
    name: 'AnudeepND Whitelist',
    description: 'Trusted domains commonly broken by aggressive blocklists (prevents false positives).',
    url: 'https://raw.githubusercontent.com/anudeepND/whitelist/master/domains/whitelist.txt',
  },
];

export const UBO_PRIORITY_IDS = [
  'ext_ubo_quick_fixes',
  'ext_ubo_filters',
  'ext_ubo_privacy',
  'ext_ubo_unbreak',
  'ext_ubo_annoy_cookies',
  'ext_ubo_annoy_others',
  'ext_ubo_badware',
  'ext_ubo_resource_abuse',
];

export function getIpsumUrl(level = 3) {
  const n = Math.min(8, Math.max(1, Number(level) || 3));
  return `https://raw.githubusercontent.com/stamparm/ipsum/master/levels/${n}.txt`;
}

export function detectRecommendedLangFilterIds() {
  try {
    const uiLang = (chrome?.i18n?.getUILanguage?.() || navigator.language || 'en').toLowerCase().split('-')[0];
    return BUILTIN_FILTERS
      .filter((f) => f.group === 'language' && Array.isArray(f.langCodes) && f.langCodes.includes(uiLang))
      .map((f) => f.id);
  } catch {
    return [];
  }
}

export function getDefaultSettings() {
  const defaultIds = new Set([...getDefaultEnabledFilterIds(), ...detectRecommendedLangFilterIds()]);
  return {
    schemaVersion: 2,
    enabled: true,
    filteringMode: 'optimal',
    enabledFilters: [...defaultIds],
    customLists: [],
    managedFeeds: [],
    customListsGroupEnabled: false,
    autoBootstrapUbo: true,
    ipsumLevel: 3,
    allowlistEnabled: true,
    invertAllowlist: false,
    allowlist: [],
    userRulesEnabled: true,
    userRules: '',
    autoUpdate: true,
    updateIntervalHours: 24,
    lastCheckedUpdates: null,
    smartCookieReject: false,
    clearScrollLock: false,
    antiAdblockScriptlets: false,
    warningPageEnabled: true,
    warningSoundEnabled: false,
    linkScannerEnabled: true,
    cloudflareDnsCheckEnabled: false,
    quad9DnsCheckEnabled: false,
    googleSafeBrowsingEnabled: false,
    googleSafeBrowsingKey: '',
    virusTotalEnabled: false,
    virusTotalApiKey: '',
    showBadgeCount: true,
    enableContextMenu: true,

    trackingProtection: true,
    blockTrackers: true,
    stripTrackingParams: true,
    blockFingerprinting: false,
    hideSearchQueries: true,
    sendGpcDnt: true,
    preventWebrtcLeak: false,
    removeXClientData: true,

    themeMode: 'system',
    accentPreset: 'cobalt',
    customAccent: '#3b82f6',
    fontPreset: 'system',
    customFont: '',
    language: 'auto',
  };
}

export async function loadSettings() {
  const defaults = getDefaultSettings();
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const stored = data?.[STORAGE_KEY] || {};
  const storedCustom = Array.isArray(stored.customLists) ? stored.customLists : [];
  const storedManaged = Array.isArray(stored.managedFeeds) ? stored.managedFeeds : [];
  const presetById = new Map(POPULAR_EXTERNAL_LISTS.map((p) => [p.id, p]));
  const curatedIds = new Set(presetById.keys());
  const legacyRemovedIds = new Set(['ext_evildb_phishing', 'ext_evildb_malware_ips', 'ext_evildb_c2_ips']);

  const userCustomLists = storedCustom.filter((l) => l && !curatedIds.has(l.id) && !legacyRemovedIds.has(l.id));
  const mergedManaged = [
    ...storedManaged,
    ...storedCustom.filter((l) => l && curatedIds.has(l.id) && !storedManaged.some((m) => m.id === l.id)),
  ];
  const migratedManaged = mergedManaged
    .filter((m) => m && !legacyRemovedIds.has(m.id))
    .map((m) => {
      const preset = presetById.get(m.id);
      if (preset && !preset.isIpsum && m.url !== preset.url) {
        return { ...m, url: preset.url, name: preset.name, description: preset.description, error: null };
      }
      return m;
    });
  return {
    ...defaults,
    ...stored,
    enabledFilters: Array.isArray(stored.enabledFilters) ? stored.enabledFilters : defaults.enabledFilters,
    customLists: userCustomLists,
    managedFeeds: migratedManaged,
    allowlist: Array.isArray(stored.allowlist) ? stored.allowlist : [],
  };
}

export async function saveSettings(partial) {
  const current = await loadSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

const VALID_ACCENTS = new Set(['cobalt', 'emerald', 'lavender', 'teal', 'rose', 'amber', 'slate', 'system', 'custom']);
const VALID_FONTS = new Set(['system', 'roboto', 'segoe', 'inter', 'mono', 'custom']);
const VALID_LANGS = new Set(['auto', 'en', 'es', 'fr', 'de', 'zh_CN', 'ja', 'pt_BR']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeApiKey(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 160);
  return /^[a-zA-Z0-9_\-:.]*$/.test(trimmed) ? trimmed : '';
}

function safeHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.toString().slice(0, 1024);
  } catch {
    return '';
  }
}

function sanitizeDomainMap(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_KEYS.has(k) || typeof k !== 'string' || k.length > 253) continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) out[k] = Math.floor(n);
  }
  return out;
}

function sanitizeCustomListEntry(l) {
  if (!l || typeof l !== 'object') return null;
  if (typeof l.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(l.id)) return null;
  if (typeof l.name !== 'string' || !l.name.trim()) return null;
  const source = l.source === 'file' ? 'file' : 'url';
  const url = source === 'url' ? safeHttpUrl(l.url) : '';
  if (source === 'url' && !url) return null;
  const prio = Number(l.rulePriority);
  return {
    id: l.id,
    name: l.name.trim().slice(0, 120),
    url,
    source,
    mode: l.mode === 'whitelist' ? 'whitelist' : 'block',
    category: typeof l.category === 'string' ? l.category.slice(0, 60) : 'Custom',
    format: typeof l.format === 'string' ? l.format.slice(0, 40) : 'Auto-detected',
    isPriority: Boolean(l.isPriority),
    rulePriority: Number.isFinite(prio) ? Math.min(200, Math.max(1, Math.floor(prio))) : 15,
    isSecurityFeed: Boolean(l.isSecurityFeed),
    isIpsum: Boolean(l.isIpsum),
    warningCategory: typeof l.warningCategory === 'string' ? l.warningCategory.slice(0, 40) : null,
    enabled: typeof l.enabled === 'boolean' ? l.enabled : true,
    ruleCount: Math.max(0, Math.floor(Number(l.ruleCount) || 0)),
    cosmeticCount: Math.max(0, Math.floor(Number(l.cosmeticCount) || 0)),
    threatCount: Math.max(0, Math.floor(Number(l.threatCount) || 0)),
    allowCount: Math.max(0, Math.floor(Number(l.allowCount) || 0)),
    lastUpdated: Number.isFinite(Number(l.lastUpdated)) ? Number(l.lastUpdated) : null,
    error: typeof l.error === 'string' ? l.error.slice(0, 200) : null,
  };
}

export async function loadStats() {
  const data = await chrome.storage.local.get(STATS_KEY);
  const s = data?.[STATS_KEY] || {};
  return {
    totalBlocked: Number(s.totalBlocked) || 0,
    totalCosmetic: Number(s.totalCosmetic) || 0,
    totalAnnoyances: Number(s.totalAnnoyances) || 0,
    totalWarnings: Number(s.totalWarnings) || 0,
    byDomain: sanitizeDomainMap(s.byDomain),
  };
}

export function sanitizeImportedSettings(raw) {
  const defaults = getDefaultSettings();
  if (!raw || typeof raw !== 'object') throw new Error('Invalid Cobalt backup file');
  const validIds = new Set(BUILTIN_FILTERS.map((f) => f.id));
  const pickBool = (k) => (typeof raw[k] === 'boolean' ? raw[k] : defaults[k]);
  const cleanLists = Array.isArray(raw.customLists)
    ? raw.customLists.slice(0, 60).map(sanitizeCustomListEntry).filter(Boolean)
    : [];
  const cleanManaged = Array.isArray(raw.managedFeeds)
    ? raw.managedFeeds.slice(0, 60).map(sanitizeCustomListEntry).filter(Boolean)
    : [];
  const cleanAllowlist = Array.isArray(raw.allowlist)
    ? raw.allowlist.slice(0, 500).filter((d) => typeof d === 'string' && d.length <= 253)
    : [];
  const cleanUserRules = typeof raw.userRules === 'string'
    ? raw.userRules.slice(0, 250_000)
    : '';
  return {
    ...defaults,
    enabled: pickBool('enabled'),
    filteringMode: ['none', 'basic', 'optimal', 'complete'].includes(raw.filteringMode) ? raw.filteringMode : defaults.filteringMode,
    enabledFilters: Array.isArray(raw.enabledFilters) ? [...new Set(raw.enabledFilters.filter((id) => validIds.has(id)))] : defaults.enabledFilters,
    customLists: cleanLists,
    managedFeeds: cleanManaged,
    customListsGroupEnabled: pickBool('customListsGroupEnabled'),
    autoBootstrapUbo: pickBool('autoBootstrapUbo'),
    ipsumLevel: Math.min(8, Math.max(1, Math.floor(Number(raw.ipsumLevel) || 3))),
    allowlistEnabled: pickBool('allowlistEnabled'),
    invertAllowlist: pickBool('invertAllowlist'),
    allowlist: cleanAllowlist,
    userRulesEnabled: pickBool('userRulesEnabled'),
    userRules: cleanUserRules,
    autoUpdate: pickBool('autoUpdate'),
    updateIntervalHours: [6, 12, 24, 48, 168].includes(raw.updateIntervalHours) ? raw.updateIntervalHours : defaults.updateIntervalHours,
    smartCookieReject: pickBool('smartCookieReject'),
    clearScrollLock: pickBool('clearScrollLock'),
    antiAdblockScriptlets: pickBool('antiAdblockScriptlets'),
    warningPageEnabled: pickBool('warningPageEnabled'),
    warningSoundEnabled: pickBool('warningSoundEnabled'),
    linkScannerEnabled: pickBool('linkScannerEnabled'),
    cloudflareDnsCheckEnabled: pickBool('cloudflareDnsCheckEnabled'),
    quad9DnsCheckEnabled: pickBool('quad9DnsCheckEnabled'),
    googleSafeBrowsingEnabled: pickBool('googleSafeBrowsingEnabled'),
    googleSafeBrowsingKey: sanitizeApiKey(raw.googleSafeBrowsingKey),
    virusTotalEnabled: pickBool('virusTotalEnabled'),
    virusTotalApiKey: sanitizeApiKey(raw.virusTotalApiKey),
    showBadgeCount: pickBool('showBadgeCount'),
    enableContextMenu: pickBool('enableContextMenu'),
    trackingProtection: pickBool('trackingProtection'),
    blockTrackers: pickBool('blockTrackers'),
    stripTrackingParams: pickBool('stripTrackingParams'),
    blockFingerprinting: pickBool('blockFingerprinting'),
    hideSearchQueries: pickBool('hideSearchQueries'),
    sendGpcDnt: pickBool('sendGpcDnt'),
    preventWebrtcLeak: pickBool('preventWebrtcLeak'),
    removeXClientData: pickBool('removeXClientData'),
    themeMode: ['system', 'light', 'dark'].includes(raw.themeMode) ? raw.themeMode : defaults.themeMode,
    accentPreset: VALID_ACCENTS.has(raw.accentPreset) ? raw.accentPreset : defaults.accentPreset,
    customAccent: typeof raw.customAccent === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.customAccent) ? raw.customAccent : defaults.customAccent,
    fontPreset: VALID_FONTS.has(raw.fontPreset) ? raw.fontPreset : defaults.fontPreset,
    customFont: typeof raw.customFont === 'string' ? raw.customFont.replace(/["'<>\\;{}]/g, '').slice(0, 64) : '',
    language: VALID_LANGS.has(raw.language) ? raw.language : 'auto',
  };
}
