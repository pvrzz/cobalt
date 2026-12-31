import { BUILTIN_FILTERS, BUILTIN_FILTER_MAP } from '../data/filter-catalog.js';
import {
  STORAGE_KEY,
  CUSTOM_CONTENT_KEY,
  STATS_KEY,
  POPULAR_EXTERNAL_LISTS,
  UBO_PRIORITY_IDS,
  getIpsumUrl,
  loadSettings,
  saveSettings,
  loadStats,
} from '../shared/storage.js';
import { compileFilterText, normalizeAllowlistDomain } from '../shared/filter-parser.js';

const UPDATE_ALARM = 'cobalt-auto-update-filters';
const SCRIPTLET_ID = 'cobalt-main-scriptlets';
const PRIVACY_FLAGS_SCRIPT_ID = 'cobalt-privacy-flags';
const SESSION_WARNINGS_KEY = 'cobaltPendingWarnings';
const SESSION_BYPASS_KEY = 'cobaltSessionBypass';

const ALL_STATIC_IDS = BUILTIN_FILTERS.map((f) => f.id);
const MAX_LOG_ENTRIES = 450;

const tabCounts = new Map();
const requestLog = [];
let cachedSettings = null;
let cachedCustomCosmetic = [];
let cachedUserCosmetic = [];
let statsFlushTimer = null;
let pendingStatDeltas = { totalBlocked: 0, totalCosmetic: 0, totalAnnoyances: 0, totalWarnings: 0, byDomain: {} };

const threatDomains = new Map();
const threatUrls = new Map();
const threatIps = new Map();
const threatAllowDomains = new Set();
let threatIndexBuilt = false;

const sessionBypass = new Set();

const cloudflareDnsCache = new Map();
const quad9DnsCache = new Map();
const gsbCache = new Map();
const vtCache = new Map();
const cfObservedCache = new Map();
const CF_OBSERVED_KEY = 'cobaltObservedCfPhishing';
const CF_OBSERVED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DNS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const GSB_CACHE_TTL_MS = 30 * 60 * 1000;
const VT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const LIVE_CACHE_MAX = 2000;
let cfObservedLoaded = false;

async function loadCfObservedCache() {
  if (cfObservedLoaded) return;
  cfObservedLoaded = true;
  try {
    const raw = (await chrome.storage.local.get(CF_OBSERVED_KEY))?.[CF_OBSERVED_KEY];
    if (!raw || typeof raw !== 'object') return;
    const now = Date.now();
    for (const [host, exp] of Object.entries(raw)) {
      if (FORBIDDEN_KEYS.has(host)) continue;
      if (Number(exp) > now) cfObservedCache.set(host, { expiresAt: Number(exp) });
    }
  } catch {

  }
}

async function recordCfObservedPhishing(host) {
  if (!host || !host.includes('.')) return;
  await loadCfObservedCache();
  const exp = Date.now() + CF_OBSERVED_TTL_MS;
  if (cfObservedCache.size >= 500) {
    const oldest = cfObservedCache.keys().next().value;
    if (oldest) cfObservedCache.delete(oldest);
  }
  cfObservedCache.set(host, { expiresAt: exp });
  try {
    const obj = {};
    for (const [h, v] of cfObservedCache.entries()) obj[h] = v.expiresAt;
    await chrome.storage.local.set({ [CF_OBSERVED_KEY]: obj });
  } catch {

  }
}

function setBoundedCache(map, key, value) {
  if (map.size >= LIVE_CACHE_MAX) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
  map.set(key, value);
}

async function queryCloudflareSecurityDns(host) {
  if (!host || !host.includes('.') || /^[\d.:]+$/.test(host)) return false;
  if (isWhitelistedByFeed(host)) return false;
  const now = Date.now();
  const cached = cloudflareDnsCache.get(host);
  if (cached && cached.expiresAt > now) return cached.flagged;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`https://security.cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=A`, {
      headers: { accept: 'application/dns-json' },
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const data = await res.json();
    const answers = Array.isArray(data?.Answer) ? data.Answer : [];
    const comments = Array.isArray(data?.Comment) ? data.Comment.join(' ') : String(data?.Comment || '');
    const hasBlockedComment = /\b(?:EDE\s*\(\s*(?:15|16|17)\s*\)|censored|filtered|malware|phishing)\b/i.test(comments);
    const flagged = hasBlockedComment || answers.some((a) => a?.data === '0.0.0.0' || a?.data === '::');
    setBoundedCache(cloudflareDnsCache, host, { flagged, expiresAt: now + DNS_CACHE_TTL_MS });
    return flagged;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function buildDnsQueryPacket(host) {
  const labels = host.split('.').filter(Boolean);
  const enc = new TextEncoder();
  const encodedLabels = labels.map((l) => enc.encode(l));
  if (encodedLabels.some((b) => b.length === 0 || b.length > 63)) return null;
  const qLen = encodedLabels.reduce((sum, b) => sum + 1 + b.length, 1);
  const packet = new Uint8Array(12 + qLen + 4);
  packet[2] = 0x01;
  packet[5] = 0x01;
  let offset = 12;
  for (const b of encodedLabels) {
    packet[offset++] = b.length;
    packet.set(b, offset);
    offset += b.length;
  }
  packet[offset++] = 0x00;
  packet[offset++] = 0x00;
  packet[offset++] = 0x01;
  packet[offset++] = 0x00;
  packet[offset] = 0x01;
  return packet;
}

async function queryQuad9SecurityDns(host) {
  if (!host || !host.includes('.') || /^[\d.:]+$/.test(host)) return false;
  if (isWhitelistedByFeed(host)) return false;
  const now = Date.now();
  const cached = quad9DnsCache.get(host);
  if (cached && cached.expiresAt > now) return cached.flagged;

  const query = buildDnsQueryPacket(host);
  if (!query) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch('https://dns.quad9.net/dns-query', {
      method: 'POST',
      headers: {
        'content-type': 'application/dns-message',
        accept: 'application/dns-message',
      },
      body: query,
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length < 12) return false;
    const rcode = buf[3] & 0x0f;
    const nscount = (buf[8] << 8) | buf[9];

    const flagged = rcode === 3 && nscount === 0;
    setBoundedCache(quad9DnsCache, host, { flagged, expiresAt: now + DNS_CACHE_TTL_MS });
    return flagged;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function runHostDnsBatch(hosts, queryFn) {
  const unique = [...new Set(hosts)].slice(0, 60);
  const flaggedHosts = new Set();
  const concurrency = 6;
  for (let i = 0; i < unique.length; i += concurrency) {
    const slice = unique.slice(i, i + concurrency);
    const results = await Promise.all(slice.map(async (h) => ({ h, flagged: await queryFn(h) })));
    for (const r of results) {
      if (r.flagged) flaggedHosts.add(r.h);
    }
  }
  return flaggedHosts;
}

const GSB_THREAT_LABELS = {
  SOCIAL_ENGINEERING: 'Phishing',
  MALWARE: 'Malware',
  UNWANTED_SOFTWARE: 'Unwanted Software',
  POTENTIALLY_HARMFUL_APPLICATION: 'Harmful App',
};

async function queryGoogleSafeBrowsingBatch(urls, apiKey) {
  const hits = new Map();
  if (!apiKey || !urls.length) return hits;
  const now = Date.now();
  const toQuery = [];
  for (const raw of urls.slice(0, 60)) {
    const key = normalizeUrlKey(raw);
    const cached = gsbCache.get(key);
    if (cached && cached.expiresAt > now) {
      if (cached.flagged) hits.set(key, cached.category);
    } else {
      toQuery.push(raw);
    }
  }
  if (toQuery.length === 0) return hits;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client: { clientId: 'cobalt-extension', clientVersion: '1.0.0' },
        threatInfo: {
          threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
          platformTypes: ['ANY_PLATFORM'],
          threatEntryTypes: ['URL'],
          threatEntries: toQuery.map((url) => ({ url })),
        },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return hits;
    const data = await res.json();
    const matchedKeys = new Set();
    for (const m of Array.isArray(data?.matches) ? data.matches : []) {
      const matchedUrl = m?.threat?.url;
      if (!matchedUrl) continue;
      const cat = GSB_THREAT_LABELS[m.threatType] || 'Malware / Phishing';
      const key = normalizeUrlKey(matchedUrl);
      matchedKeys.add(key);
      setBoundedCache(gsbCache, key, { flagged: true, category: cat, expiresAt: now + GSB_CACHE_TTL_MS });
      hits.set(key, cat);
    }
    for (const u of toQuery) {
      const key = normalizeUrlKey(u);
      if (!matchedKeys.has(key)) {
        setBoundedCache(gsbCache, key, { flagged: false, category: '', expiresAt: now + GSB_CACHE_TTL_MS });
      }
    }
  } catch {

  } finally {
    clearTimeout(timer);
  }
  return hits;
}

async function queryVirusTotalBatch(hosts, apiKey) {
  const hits = new Map();
  if (!apiKey || !hosts.length) return hits;
  const now = Date.now();
  const unique = [...new Set(hosts)];
  const toQuery = [];
  for (const h of unique) {
    if (!h || !h.includes('.') || /^[\d.:]+$/.test(h) || isWhitelistedByFeed(h)) continue;
    const cached = vtCache.get(h);
    if (cached && cached.expiresAt > now) {
      if (cached.flagged) hits.set(h, cached.malicious);
    } else if (toQuery.length < 3) {
      toQuery.push(h);
    }
  }
  for (const h of toQuery) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(`https://www.virustotal.com/api/v3/domains/${encodeURIComponent(h)}`, {
        headers: { 'x-apikey': apiKey, accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const data = await res.json();
      const malicious = Number(data?.data?.attributes?.last_analysis_stats?.malicious) || 0;
      const flagged = malicious >= 2;
      setBoundedCache(vtCache, h, { flagged, malicious, expiresAt: now + VT_CACHE_TTL_MS });
      if (flagged) hits.set(h, malicious);
    } catch {

    } finally {
      clearTimeout(timer);
    }
  }
  return hits;
}

const ALLOWED_CUSTOM_WARN_CATEGORIES = new Set([
  'Content warning',
  'Adult content',
  'Distraction / Focus',
  'Security threat',
  'Custom Warning',
]);

function normalizeWarningCategory(raw, isSecurity = false) {
  const s = String(raw || '').trim();
  if (ALLOWED_CUSTOM_WARN_CATEGORIES.has(s)) return s;
  return isSecurity ? 'Security threat' : 'Content warning';
}

const BUILTIN_SECURITY_META = {
  sec_malware: { name: 'Malware & Phishing Protection', category: 'Malware / Phishing' },
  sec_miners: { name: 'Cryptomining Blocker', category: 'Cryptojacking' },
  sec_scams: { name: 'PUP, Adware & Scam Redirects', category: 'Scam / Adware' },
};

function getHostname(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

function normalizeUrlKey(url) {
  try {
    const u = new URL(url);
    return (u.origin + u.pathname + u.search).replace(/\/$/, '').toLowerCase();
  } catch {
    return String(url || '').toLowerCase();
  }
}

function isSiteBypassed(hostname, settings) {
  if (!settings || settings.allowlistEnabled === false) return false;
  const inList = isDomainAllowlisted(hostname, settings.allowlist);
  if (settings.invertAllowlist) {

    return !inList;
  }
  return inList;
}

function isDomainAllowlisted(hostname, allowlist) {
  if (!hostname || !Array.isArray(allowlist) || allowlist.length === 0) return false;
  return allowlist.some((raw) => {
    const d = normalizeAllowlistDomain(raw);
    if (!d) return false;
    return hostname === d || hostname.endsWith('.' + d);
  });
}

function isWhitelistedByFeed(hostname) {
  if (!hostname || threatAllowDomains.size === 0) return false;
  let cur = hostname;
  while (cur.includes('.')) {
    if (threatAllowDomains.has(cur)) return true;
    const dot = cur.indexOf('.');
    cur = cur.slice(dot + 1);
  }
  return false;
}

function addThreatEntry(map, key, meta) {
  if (!key) return;
  let arr = map.get(key);
  if (!arr) {
    arr = [];
    map.set(key, arr);
  }
  if (arr.length < 12 && !arr.some((x) => x.listId === meta.listId && x.pattern === meta.pattern)) {
    arr.push(meta);
  }
}

function getOrCreateTabCount(tabId) {
  let entry = tabCounts.get(tabId);
  if (!entry) {
    entry = { network: 0, cosmetic: 0, annoyances: 0 };
    tabCounts.set(tabId, entry);
  }
  return entry;
}

function pushLog(entry) {
  requestLog.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    ...entry,
  });
  if (requestLog.length > MAX_LOG_ENTRIES) {
    requestLog.splice(0, requestLog.length - MAX_LOG_ENTRIES);
  }
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EXT_ORIGIN_PREFIX = chrome.runtime.getURL('');

function isTrustedExtensionSender(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  if (typeof sender.url === 'string' && sender.url.startsWith(EXT_ORIGIN_PREFIX)) return true;
  if (!sender.tab && sender.origin === EXT_ORIGIN_PREFIX.slice(0, -1)) return true;
  return false;
}

function validateRemoteFilterUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.localhost') || h === '0.0.0.0' || h === '[::1]' || h === '::1') {
      return null;
    }
    if (/^127\./.test(h) || /^169\.254\./.test(h)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function validateSafeNavUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

function queueStatDelta(kind, domain, amount = 1) {
  const safeAmt = Math.min(500, Math.max(0, Math.floor(Number(amount) || 0)));
  if (!safeAmt) return;
  if (kind === 'network') pendingStatDeltas.totalBlocked += safeAmt;
  if (kind === 'cosmetic') pendingStatDeltas.totalCosmetic += safeAmt;
  if (kind === 'annoyance') pendingStatDeltas.totalAnnoyances += safeAmt;
  if (kind === 'warning') pendingStatDeltas.totalWarnings += safeAmt;
  if (domain && typeof domain === 'string' && domain.length <= 253 && !FORBIDDEN_KEYS.has(domain)) {
    pendingStatDeltas.byDomain[domain] = (pendingStatDeltas.byDomain[domain] || 0) + safeAmt;
  }
  if (!statsFlushTimer) statsFlushTimer = setTimeout(flushStats, 2500);
}

async function flushStats() {
  statsFlushTimer = null;
  const delta = pendingStatDeltas;
  pendingStatDeltas = { totalBlocked: 0, totalCosmetic: 0, totalAnnoyances: 0, totalWarnings: 0, byDomain: {} };
  if (!delta.totalBlocked && !delta.totalCosmetic && !delta.totalAnnoyances && !delta.totalWarnings) return;
  try {
    const stats = await loadStats();
    stats.totalBlocked += delta.totalBlocked;
    stats.totalCosmetic += delta.totalCosmetic;
    stats.totalAnnoyances += delta.totalAnnoyances;
    stats.totalWarnings = (stats.totalWarnings || 0) + delta.totalWarnings;
    for (const [dom, cnt] of Object.entries(delta.byDomain)) {
      if (FORBIDDEN_KEYS.has(dom)) continue;
      stats.byDomain[dom] = (stats.byDomain[dom] || 0) + cnt;
    }
    const entries = Object.entries(stats.byDomain);
    if (entries.length > 200) {
      entries.sort((a, b) => b[1] - a[1]);
      stats.byDomain = Object.fromEntries(entries.slice(0, 200));
    }
    await chrome.storage.local.set({ [STATS_KEY]: stats });
  } catch {

  }
}

async function loadSessionBypass() {
  try {
    const data = await chrome.storage.session.get(SESSION_BYPASS_KEY);
    const arr = data?.[SESSION_BYPASS_KEY] || [];
    sessionBypass.clear();
    for (const k of arr) sessionBypass.add(k);
  } catch {

  }
}

async function addSessionBypass(key) {
  sessionBypass.add(key);
  try {
    await chrome.storage.session.set({ [SESSION_BYPASS_KEY]: [...sessionBypass].slice(-200) });
  } catch {

  }
}

async function updateBadgeForTab(tabId, url) {
  try {
    if (!cachedSettings) cachedSettings = await loadSettings();
    const s = cachedSettings;
    const tabUrl = url || (await chrome.tabs.get(tabId).catch(() => null))?.url;
    if (tabUrl && tabUrl.startsWith(chrome.runtime.getURL('blocked/warning.html'))) {
      await chrome.action.setBadgeText({ tabId, text: '!' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#c5221f' });
      return;
    }
    const host = getHostname(tabUrl);
    const paused = !s.enabled || s.filteringMode === 'none' || isSiteBypassed(host, s);
    if (paused) {
      await chrome.action.setBadgeText({ tabId, text: s.showBadgeCount && !host ? '' : 'OFF' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#5f6368' });
      return;
    }
    if (!s.showBadgeCount) {
      await chrome.action.setBadgeText({ tabId, text: '' });
      return;
    }
    const c = tabCounts.get(tabId);
    const total = c ? c.network + c.cosmetic + c.annoyances : 0;
    const text = total > 0 ? (total > 999 ? '999+' : String(total)) : '';
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setBadgeBackgroundColor({
      tabId,
      color: s.accentPreset === 'emerald' ? '#188038' : '#1e4b9e',
    });
  } catch {

  }
}

async function rebuildThreatIndex(settings, contentBag = null) {
  threatDomains.clear();
  threatUrls.clear();
  threatIps.clear();
  threatAllowDomains.clear();

  for (const [id, meta] of Object.entries(BUILTIN_SECURITY_META)) {
    if (!settings.enabledFilters.includes(id)) continue;
    try {
      const res = await fetch(chrome.runtime.getURL(`rulesets/${id}.json`));
      if (!res.ok) continue;
      const rules = await res.json();
      for (const r of rules) {
        if (r.action?.type !== 'block') continue;
        for (const d of r.condition?.requestDomains || []) {
          addThreatEntry(threatDomains, d.toLowerCase(), {
            listId: id,
            listName: meta.name,
            category: meta.category,
            pattern: `||${d}^`,
          });
        }
      }
    } catch {

    }
  }

  const bag = contentBag || (await chrome.storage.local.get(CUSTOM_CONTENT_KEY))?.[CUSTOM_CONTENT_KEY] || {};
  const allRemoteLists = [
    ...(Array.isArray(settings.managedFeeds) ? settings.managedFeeds : []),
    ...(settings.customListsGroupEnabled !== false && Array.isArray(settings.customLists) ? settings.customLists : []),
  ];
  for (const list of allRemoteLists) {
    if (!list.enabled) continue;
    const rawText = bag[list.id] || '';
    if (!rawText) continue;
    const compiled = compileFilterText(rawText, 1, 0, 15, {
      mode: list.mode || 'block',
      maxThreatDomains: list.isSecurityFeed ? 350000 : 25000,
      maxThreatUrls: list.isSecurityFeed ? 50000 : 15000,
      maxThreatIps: list.isSecurityFeed ? 50000 : 15000,
    });
    const idx = compiled.threatIndex;

    if (list.mode === 'whitelist') {
      for (const d of idx.allowDomains) threatAllowDomains.add(d);
      continue;
    }

    const category = list.warningCategory || (list.isSecurityFeed ? 'Security Threat' : null);
    if (!category && idx.threatIps.length === 0 && idx.threatUrls.length === 0) continue;

    const labelCat = category || 'Suspicious / Flagged';
    for (const d of idx.threatDomains) {
      addThreatEntry(threatDomains, d, {
        listId: list.id,
        listName: list.name,
        category: labelCat,
        pattern: d,
      });
    }
    for (const u of idx.threatUrls) {
      addThreatEntry(threatUrls, normalizeUrlKey(u), {
        listId: list.id,
        listName: list.name,
        category: labelCat,
        pattern: u,
      });
    }
    for (const ip of idx.threatIps) {
      addThreatEntry(threatIps, ip, {
        listId: list.id,
        listName: list.name,
        category: list.warningCategory || 'Malicious IP',
        pattern: ip,
      });
    }
  }

  if (settings.userRules) {
    const compiledUser = compileFilterText(settings.userRules, 1, 0, 50);
    for (const d of compiledUser.threatIndex.allowDomains) threatAllowDomains.add(d);
  }

  threatIndexBuilt = true;
}

function checkUrlForWarning(url, settings, forceCheck = false) {
  if (!forceCheck && (!settings.enabled || !settings.warningPageEnabled || settings.filteringMode === 'none')) return null;
  const host = getHostname(url);
  if (!host) return null;
  if (!forceCheck && isSiteBypassed(host, settings)) return null;
  if (isWhitelistedByFeed(host)) return null;

  const urlKey = normalizeUrlKey(url);
  if (!forceCheck && (sessionBypass.has(host) || sessionBypass.has(urlKey))) return null;

  const matches = [];

  if (threatUrls.has(urlKey)) {
    matches.push(...threatUrls.get(urlKey));
  }

  if (threatIps.has(host)) {
    matches.push(...threatIps.get(host));
  }

  let cur = host;
  while (cur.includes('.')) {
    if (threatDomains.has(cur)) {
      matches.push(...threatDomains.get(cur));
    }
    const dot = cur.indexOf('.');
    cur = cur.slice(dot + 1);
  }

  const now = Date.now();
  const cfCached = cloudflareDnsCache.get(host);
  if (settings.cloudflareDnsCheckEnabled && cfCached?.flagged && cfCached.expiresAt > now) {
    matches.push({
      listId: 'cf_security_dns',
      listName: 'Cloudflare Security DNS',
      category: 'Malware / Phishing',
      pattern: `${host} (1.1.1.2)`,
    });
  }
  const q9Cached = quad9DnsCache.get(host);
  if (settings.quad9DnsCheckEnabled && q9Cached?.flagged && q9Cached.expiresAt > now) {
    matches.push({
      listId: 'quad9_security_dns',
      listName: 'Quad9 Security DNS',
      category: 'Malware / Phishing',
      pattern: `${host} (9.9.9.9)`,
    });
  }
  const gsbCached = gsbCache.get(urlKey);
  if (settings.googleSafeBrowsingEnabled && gsbCached?.flagged && gsbCached.expiresAt > now) {
    matches.push({
      listId: 'google_safe_browsing',
      listName: 'Google Safe Browsing',
      category: gsbCached.category || 'Malware / Phishing',
      pattern: urlKey.slice(0, 140),
    });
  }
  const vtCached = vtCache.get(host);
  if (settings.virusTotalEnabled && vtCached?.flagged && vtCached.expiresAt > now) {
    matches.push({
      listId: 'virustotal_api',
      listName: 'VirusTotal',
      category: `${vtCached.malicious} vendors`,
      pattern: host,
    });
  }
  const obsCached = cfObservedCache.get(host);
  if (obsCached && obsCached.expiresAt > now) {
    matches.push({
      listId: 'cf_observed_phishing',
      listName: 'Cloudflare Phishing Warning',
      category: 'Seen on visit',
      pattern: host,
    });
  }

  if (matches.length === 0) return null;

  const seen = new Set();
  const unique = [];
  for (const m of matches) {
    const k = `${m.listId}|${m.pattern}`;
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(m);
    }
  }
  return { url, host, urlKey, matches: unique };
}

async function syncStaticRulesets(settings) {
  const active = settings.enabled && settings.filteringMode !== 'none';
  const want = new Set(active ? settings.enabledFilters.filter((id) => ALL_STATIC_IDS.includes(id)) : []);

  if (active && settings.trackingProtection) {
    if (settings.blockTrackers) want.add('privacy_trackers');
    else want.delete('privacy_trackers');
    if (settings.stripTrackingParams) want.add('privacy_query_params');
    else want.delete('privacy_query_params');
    if (settings.blockFingerprinting) want.add('privacy_fingerprint');
    else want.delete('privacy_fingerprint');
  } else if (active && !settings.trackingProtection) {
    want.delete('privacy_trackers');
    want.delete('privacy_query_params');
    want.delete('privacy_fingerprint');
  }

  const enableRulesetIds = [...want];
  const disableRulesetIds = ALL_STATIC_IDS.filter((id) => !want.has(id));
  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds, disableRulesetIds });
  } catch (err) {
    console.warn('[Cobalt] updateEnabledRulesets error:', err);
  }
}

async function syncDynamicRules(settings) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);
  const addRules = [];

  cachedUserCosmetic = [];
  cachedCustomCosmetic = [];

  const active = settings.enabled && settings.filteringMode !== 'none';

  let allowId = 1;
  if (settings.allowlistEnabled !== false && !settings.invertAllowlist) {
    for (const raw of settings.allowlist || []) {
      if (allowId > 499) break;
      const domain = normalizeAllowlistDomain(raw);
      if (!domain) continue;
      addRules.push({
        id: allowId++,
        priority: 1000,
        action: { type: 'allowAllRequests' },
        condition: { requestDomains: [domain], resourceTypes: ['main_frame'] },
      });
    }
  }

  if (active && settings.trackingProtection) {

    if (settings.sendGpcDnt) {
      addRules.push({
        id: 451,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'Sec-GPC', operation: 'set', value: '1' },
            { header: 'DNT', operation: 'set', value: '1' },
          ],
        },
        condition: {
          urlFilter: '*',
          resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'script', 'image', 'other'],
        },
      });
    }

    if (settings.removeXClientData) {
      addRules.push({
        id: 452,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'X-Client-Data', operation: 'remove' }],
        },
        condition: {
          requestDomains: ['google.com', 'googleapis.com', 'gstatic.com', 'googleusercontent.com', 'youtube.com'],
          resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'script', 'image', 'other'],
        },
      });
    }

    if (settings.hideSearchQueries) {
      addRules.push({
        id: 453,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'Referer', operation: 'remove' }],
        },
        condition: {
          initiatorDomains: [
            'google.com', 'google.co.uk', 'google.ca', 'google.de', 'google.fr', 'google.es', 'google.co.jp',
            'bing.com', 'duckduckgo.com', 'yahoo.com', 'search.yahoo.com', 'search.brave.com', 'yandex.com', 'yandex.ru', 'ecosia.org',
          ],
          domainType: 'thirdParty',
          resourceTypes: ['main_frame'],
        },
      });
    }
  }

  let contentBag = null;
  if (active) {

    if (settings.userRulesEnabled !== false && settings.userRules && settings.userRules.trim()) {
      const compiled = compileFilterText(settings.userRules, 500, 2499, 50);
      addRules.push(...compiled.dnrRules);
      cachedUserCosmetic = compiled.cosmeticRules;
    }

    const managedToRun = Array.isArray(settings.managedFeeds) ? settings.managedFeeds : [];
    const customToRun = settings.customListsGroupEnabled !== false && Array.isArray(settings.customLists) ? settings.customLists : [];
    const combinedLists = [...managedToRun, ...customToRun];
    if (combinedLists.length > 0) {
      contentBag = (await chrome.storage.local.get(CUSTOM_CONTENT_KEY))?.[CUSTOM_CONTENT_KEY] || {};
      let nextId = 3000;
      const perListCap = 3000;
      for (const list of combinedLists) {
        if (!list.enabled || nextId >= 28500) continue;
        const rawText = contentBag[list.id] || '';
        if (!rawText) continue;
        const remaining = 28500 - nextId;
        const prio = Number(list.rulePriority) || (list.isPriority ? 30 : 15);
        const compiled = compileFilterText(rawText, nextId, Math.min(perListCap, remaining), prio, {
          mode: list.mode || 'block',
        });
        addRules.push(...compiled.dnrRules);
        cachedCustomCosmetic.push(...compiled.cosmeticRules);
        nextId = compiled.nextId;
      }
    }
  }

  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  } catch (err) {
    console.warn('[Cobalt] updateDynamicRules error:', err);
  }

  await rebuildThreatIndex(settings, contentBag);
}

async function syncWebRtcPrivacy(settings) {
  try {
    if (!chrome.privacy?.network?.webRTCIPHandlingPolicy) return;
    const protect = settings.enabled && settings.trackingProtection && settings.preventWebrtcLeak;
    await chrome.privacy.network.webRTCIPHandlingPolicy.set({
      value: protect ? 'disable_non_proxied_udp' : 'default',
    });
  } catch {

  }
}

async function syncScriptlets(settings) {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({
      ids: [SCRIPTLET_ID, PRIVACY_FLAGS_SCRIPT_ID],
    }).catch(() => []);
    if (existing.length > 0) {
      await chrome.scripting.unregisterContentScripts({
        ids: existing.map((x) => x.id),
      });
    }

    const wantAntiAdblock =
      settings.enabled &&
      settings.antiAdblockScriptlets &&
      (settings.filteringMode === 'complete' ||
        (settings.filteringMode === 'optimal' && settings.enabledFilters.includes('annoy_anti_adblock')));
    const wantGpcDnt = settings.enabled && settings.trackingProtection && settings.sendGpcDnt;
    const wantFingerprint = settings.enabled && settings.trackingProtection && settings.blockFingerprinting;

    const jsFiles = [];
    if (wantGpcDnt) jsFiles.push('content/scriptlet-gpc.js');
    if (wantFingerprint) jsFiles.push('content/scriptlet-fingerprint.js');
    if (wantAntiAdblock) jsFiles.push('content/scriptlet-antiadblock.js');

    if (jsFiles.length === 0) return;

    const excludeMatches = (settings.allowlist || [])
      .map((raw) => normalizeAllowlistDomain(raw))
      .filter(Boolean)
      .flatMap((d) => [`*://${d}/*`, `*://*.${d}/*`]);

    await chrome.scripting.registerContentScripts([
      {
        id: SCRIPTLET_ID,
        matches: ['http://*/*', 'https://*/*'],
        excludeMatches,
        js: jsFiles,
        runAt: 'document_start',
        world: 'MAIN',
        allFrames: true,
        persistAcrossSessions: true,
      },
    ]);
  } catch (err) {
    console.warn('[Cobalt] syncScriptlets error:', err);
  }
}

async function syncContextMenus(settings) {
  try {
    await chrome.contextMenus.removeAll();
    if (!settings.enableContextMenu) return;
    chrome.contextMenus.create({ id: 'cobalt-root', title: 'Cobalt', contexts: ['page', 'frame', 'image', 'link'] });
    chrome.contextMenus.create({ id: 'cobalt-pick', parentId: 'cobalt-root', title: 'Block element on this page', contexts: ['page', 'frame', 'image', 'link'] });
    chrome.contextMenus.create({ id: 'cobalt-clear', parentId: 'cobalt-root', title: 'Clear annoyances on this page', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'cobalt-sep', parentId: 'cobalt-root', type: 'separator', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'cobalt-toggle-site', parentId: 'cobalt-root', title: 'Pause / Resume on this site', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'cobalt-logger', parentId: 'cobalt-root', title: 'Open request logger', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'cobalt-settings', parentId: 'cobalt-root', title: 'Cobalt settings', contexts: ['page'] });
  } catch {

  }
}

async function syncAlarm(settings) {
  await chrome.alarms.clear(UPDATE_ALARM);
  if (settings.autoUpdate) {
    const periodInMinutes = Math.max(60, (settings.updateIntervalHours || 24) * 60);
    chrome.alarms.create(UPDATE_ALARM, { periodInMinutes });
  }
}

async function syncAll(settings) {
  cachedSettings = settings;
  await Promise.all([
    syncStaticRulesets(settings),
    syncDynamicRules(settings),
    syncWebRtcPrivacy(settings),
    syncScriptlets(settings),
    syncContextMenus(settings),
    syncAlarm(settings),
  ]);
  const tabs = await chrome.tabs.query({}).catch(() => []);
  for (const tab of tabs) {
    if (tab.id) updateBadgeForTab(tab.id, tab.url);
  }
}

async function fetchAndStoreCustomList(list) {
  const safeUrl = validateRemoteFilterUrl(list.url);
  if (!safeUrl) {
    return { ...list, error: 'Blocked invalid or local filter URL' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(safeUrl, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!validateRemoteFilterUrl(res.url || safeUrl)) {
      throw new Error('Redirect to disallowed URL blocked');
    }
    const isLargeFeed = Boolean(list.isSecurityFeed || list.group === 'adult' || list.group === 'security');
    const maxBytes = isLargeFeed ? 8_000_000 : 4_000_000;
    let text = '';
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let received = 0;
      while (received < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
      if (received >= maxBytes) reader.cancel().catch(() => {});
    } else {
      text = (await res.text()).slice(0, maxBytes);
    }
    const compactText = text.length > 1_000_000
      ? text.split(/\r?\n/).filter((ln) => {
          const t = ln.trim();
          if (!t || t.startsWith('!') || t.startsWith('[')) return false;
          if (t.startsWith('#') && !t.startsWith('##') && !t.startsWith('#@#')) return false;
          return true;
        }).join('\n')
      : text;
    const compiled = compileFilterText(compactText, 1, 3000, Number(list.rulePriority) || 15, {
      mode: list.mode || 'block',
      maxThreatDomains: isLargeFeed ? 350000 : 25000,
      maxThreatUrls: isLargeFeed ? 50000 : 15000,
      maxThreatIps: isLargeFeed ? 50000 : 15000,
    });
    const bag = (await chrome.storage.local.get(CUSTOM_CONTENT_KEY))?.[CUSTOM_CONTENT_KEY] || {};
    bag[list.id] = compactText.slice(0, isLargeFeed ? 7_000_000 : 3_000_000);
    await chrome.storage.local.set({ [CUSTOM_CONTENT_KEY]: bag });
    return {
      ...list,
      url: safeUrl,
      ruleCount: compiled.stats.dnrCount,
      cosmeticCount: compiled.stats.cosmeticCount,
      threatCount: compiled.stats.threatCount,
      allowCount: compiled.stats.allowCount,
      lastUpdated: Date.now(),
      error: null,
    };
  } catch (err) {
    return {
      ...list,
      error: err?.message || 'Failed to fetch list',
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function checkForUpdates() {
  const settings = await loadSettings();
  const updatedManaged = [];
  for (const list of settings.managedFeeds || []) {
    if (list.source === 'url' && list.url && list.enabled) {
      updatedManaged.push(await fetchAndStoreCustomList(list));
    } else {
      updatedManaged.push(list);
    }
  }
  const updatedLists = [];
  for (const list of settings.customLists || []) {
    if (list.source === 'url' && list.url) {
      updatedLists.push(await fetchAndStoreCustomList(list));
    } else {
      updatedLists.push(list);
    }
  }
  const next = await saveSettings({
    managedFeeds: updatedManaged,
    customLists: updatedLists,
    lastCheckedUpdates: Date.now(),
  });
  await syncDynamicRules(next);
  cachedSettings = next;
  const allUpdated = [...updatedManaged.filter((l) => l.enabled), ...updatedLists.filter((l) => l.source === 'url')];
  return {
    lastCheckedUpdates: next.lastCheckedUpdates,
    updatedCount: allUpdated.filter((l) => !l.error).length,
    errorCount: allUpdated.filter((l) => l.error).length,
    customLists: updatedLists,
    managedFeeds: updatedManaged,
  };
}

function buildCosmeticPayload(hostname, settings) {
  const paused =
    !settings.enabled ||
    settings.filteringMode === 'none' ||
    settings.filteringMode === 'basic' ||
    isSiteBypassed(hostname, settings);

  if (paused) {
    return { active: false, selectors: [], smartCookieReject: false, clearScrollLock: false, mode: settings.filteringMode };
  }

  const selectorSet = new Set();
  for (const id of settings.enabledFilters) {
    const def = BUILTIN_FILTER_MAP[id];
    if (def?.cosmeticSelectors) {
      for (const s of def.cosmeticSelectors) selectorSet.add(s);
    }
    if (def?.domainCosmeticSelectors) {
      for (const [dom, list] of Object.entries(def.domainCosmeticSelectors)) {
        if (hostname === dom || hostname.endsWith('.' + dom)) {
          for (const s of list) selectorSet.add(s);
        }
      }
    }
  }

  const applyDomainScoped = (rules) => {
    const exceptions = new Set();
    for (const r of rules) {
      const hasDomains = Array.isArray(r.domains) && r.domains.length > 0;
      const matches = !hasDomains || r.domains.some((d) => hostname === d || hostname.endsWith('.' + d));
      if (!matches) continue;
      if (Array.isArray(r.excludeDomains) && r.excludeDomains.some((d) => hostname === d || hostname.endsWith('.' + d))) {
        continue;
      }
      if (r.isException) exceptions.add(r.selector);
      else selectorSet.add(r.selector);
    }
    for (const ex of exceptions) selectorSet.delete(ex);
  };

  applyDomainScoped(cachedCustomCosmetic);
  applyDomainScoped(cachedUserCosmetic);

  return {
    active: true,
    selectors: [...selectorSet],
    smartCookieReject: settings.smartCookieReject && settings.enabledFilters.includes('annoy_cookies'),
    warningPageEnabled: Boolean(settings.warningPageEnabled),
    warningSoundEnabled: Boolean(settings.warningSoundEnabled),
    linkScannerEnabled: Boolean(settings.linkScannerEnabled && settings.warningPageEnabled),
    clearScrollLock:
      settings.clearScrollLock &&
      (settings.enabledFilters.includes('annoy_cookies') ||
        settings.enabledFilters.includes('annoy_popups') ||
        settings.enabledFilters.includes('annoy_anti_adblock')),
    mode: settings.filteringMode,
  };
}

async function launchPicker(tabId) {
  if (!tabId) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/picker.js'] });
  } catch (err) {
    console.warn('[Cobalt] Cannot launch picker:', err);
  }
}

async function triggerClearAnnoyances(tabId) {
  if (!tabId) return;
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'COBALT_CLEAR_ANNOYANCES' });
  } catch {

  }
}

async function toggleSiteAllowlist(hostname, tabId) {
  if (!hostname) return null;
  const settings = await loadSettings();
  const list = [...settings.allowlist];
  const existingIdx = list.findIndex((d) => normalizeAllowlistDomain(d) === hostname);
  let paused;
  if (existingIdx >= 0) {
    list.splice(existingIdx, 1);
    paused = false;
  } else {
    list.push(hostname);
    paused = true;
  }
  const next = await saveSettings({ allowlist: list });
  await syncAll(next);
  if (tabId) await chrome.tabs.reload(tabId).catch(() => {});
  return { paused, allowlist: next.allowlist };
}

chrome.webNavigation.onBeforeNavigate.addListener(async (details) => {
  if (details.frameId !== 0) return;
  const { tabId, url } = details;
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) return;
  if (url.startsWith(chrome.runtime.getURL(''))) return;

  if (!cachedSettings) cachedSettings = await loadSettings();
  if (!threatIndexBuilt) await rebuildThreatIndex(cachedSettings);
  if (!cfObservedLoaded) await loadCfObservedCache();
  if (sessionBypass.size === 0) await loadSessionBypass();

  const hit = checkUrlForWarning(url, cachedSettings);
  if (!hit) return;

  const warnId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const payload = {
    id: warnId,
    url: hit.url,
    host: hit.host,
    urlKey: hit.urlKey,
    matches: hit.matches,
    timestamp: Date.now(),
  };

  try {
    const existing = (await chrome.storage.session.get(SESSION_WARNINGS_KEY))?.[SESSION_WARNINGS_KEY] || {};
    existing[warnId] = payload;

    const keys = Object.keys(existing);
    if (keys.length > 40) delete existing[keys[0]];
    await chrome.storage.session.set({ [SESSION_WARNINGS_KEY]: existing });
  } catch {

  }

  queueStatDelta('warning', hit.host, 1);
  pushLog({
    tabId,
    kind: 'warning',
    source: hit.matches[0]?.listName || 'Security Warning',
    ruleId: 0,
    type: 'main_frame',
    url: hit.url,
    initiator: hit.host,
  });

  const warningUrl = chrome.runtime.getURL(`blocked/warning.html?id=${encodeURIComponent(warnId)}&url=${encodeURIComponent(hit.url)}`);
  chrome.tabs.update(tabId, { url: warningUrl }).catch(() => {});
});

async function installUboPriorityPack(forceRefresh = false) {
  const settings = await loadSettings();
  const managedFeeds = [...(settings.managedFeeds || [])];
  let added = 0;
  let updated = 0;
  let failed = 0;

  for (const id of UBO_PRIORITY_IDS) {
    const preset = POPULAR_EXTERNAL_LISTS.find((p) => p.id === id);
    if (!preset) continue;
    const existingIdx = managedFeeds.findIndex((l) => l.id === id);
    if (existingIdx >= 0 && !forceRefresh) continue;

    const base = existingIdx >= 0
      ? managedFeeds[existingIdx]
      : {
          id: preset.id,
          group: preset.group,
          name: preset.name,
          url: preset.url,
          source: 'url',
          mode: preset.mode || 'block',
          category: preset.category,
          format: preset.format,
          isPriority: true,
          rulePriority: preset.rulePriority || 30,
          isSecurityFeed: Boolean(preset.isSecurityFeed),
          warningCategory: preset.warningCategory || null,
          enabled: true,
          ruleCount: 0,
          cosmeticCount: 0,
          threatCount: 0,
          allowCount: 0,
          lastUpdated: null,
          error: null,
        };

    const fetched = await fetchAndStoreCustomList(base);
    if (fetched.error) {
      failed++;
      if (existingIdx >= 0) managedFeeds[existingIdx] = fetched;
      continue;
    }
    if (existingIdx >= 0) {
      managedFeeds[existingIdx] = fetched;
      updated++;
    } else {
      managedFeeds.unshift(fetched);
      added++;
    }
  }

  const next = await saveSettings({
    managedFeeds,
    lastCheckedUpdates: Date.now(),
  });
  await syncDynamicRules(next);
  cachedSettings = next;
  return { added, updated, failed, managedFeeds };
}

chrome.runtime.onInstalled.addListener(async (details) => {
  const settings = await loadSettings();
  if (details.reason === 'install') {
    settings.lastCheckedUpdates = Date.now();
  }
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
  await loadSessionBypass();
  await syncAll(settings);
  if (settings.autoBootstrapUbo !== false) {
    const hasAnyUbo = (settings.managedFeeds || []).some((l) => UBO_PRIORITY_IDS.includes(l.id));
    if (details.reason === 'install' || !hasAnyUbo) {
      installUboPriorityPack(false).catch(() => {});
    }
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const settings = await loadSettings();
  await loadSessionBypass();
  await syncAll(settings);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === UPDATE_ALARM) checkForUpdates().catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => tabCounts.delete(tabId));

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading') {
    tabCounts.set(tabId, { network: 0, cosmetic: 0, annoyances: 0 });
    updateBadgeForTab(tabId, tab.url);
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'cobalt-pick') await launchPicker(tab.id);
  else if (info.menuItemId === 'cobalt-clear') await triggerClearAnnoyances(tab.id);
  else if (info.menuItemId === 'cobalt-toggle-site') {
    const host = getHostname(tab.url);
    if (host) await toggleSiteAllowlist(host, tab.id);
  } else if (info.menuItemId === 'cobalt-logger') {
    chrome.tabs.create({ url: chrome.runtime.getURL('logger/logger.html') });
  } else if (info.menuItemId === 'cobalt-settings') {
    chrome.runtime.openOptionsPage();
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (command === 'pick-element') await launchPicker(tab.id);
  else if (command === 'clear-annoyances') await triggerClearAnnoyances(tab.id);
  else if (command === 'toggle-site') {
    const host = getHostname(tab.url);
    if (host) await toggleSiteAllowlist(host, tab.id);
  }
});

if (chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
    const { request, rule } = info;
    const isAllow = rule.rulesetId === 'other_unbreak' || (rule.ruleId >= 1 && rule.ruleId <= 499 && rule.rulesetId === '_dynamic');
    const isHeaderMod = rule.ruleId >= 450 && rule.ruleId <= 495 && rule.rulesetId === '_dynamic';
    if (isHeaderMod) return;
    const tabId = request.tabId;
    const initiatorHost = getHostname(request.initiator || request.url);
    if (!isAllow && tabId >= 0) {
      const counts = getOrCreateTabCount(tabId);
      counts.network++;
      updateBadgeForTab(tabId);
      queueStatDelta('network', initiatorHost, 1);
    }
    pushLog({
      tabId,
      kind: isAllow ? 'allowed' : 'blocked',
      source: rule.rulesetId === '_dynamic' ? 'Dynamic / Custom' : rule.rulesetId,
      ruleId: rule.ruleId,
      type: request.type || 'other',
      url: request.url,
      initiator: initiatorHost || '',
    });
  });
}

const VALID_SOUND_KINDS = new Set(['phishing', 'scam', 'cryptojacking', 'malware', 'ip', 'multi']);
let offscreenCreating = null;
let lastOffscreenSoundAt = 0;

async function ensureOffscreenAudio() {
  if (!chrome.offscreen) return false;
  if (await chrome.offscreen.hasDocument()) return true;
  if (offscreenCreating) {
    await offscreenCreating;
    return true;
  }
  offscreenCreating = chrome.offscreen.createDocument({
    url: 'offscreen/audio.html',
    reasons: ['AUDIO_PLAYBACK'],
    justification: 'Play warning alert sounds when enabled by the user.',
  });
  try {
    await offscreenCreating;
    return true;
  } finally {
    offscreenCreating = null;
  }
}

async function playWarningSoundOffscreen(kind = 'phishing') {
  const safeKind = VALID_SOUND_KINDS.has(kind) ? kind : 'phishing';
  const now = Date.now();
  if (now - lastOffscreenSoundAt < 1200) return false;
  lastOffscreenSoundAt = now;
  const ready = await ensureOffscreenAudio();
  if (!ready) return false;
  try {
    const res = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'PLAY_AUDIO',
      kind: safeKind,
    });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

const CONTENT_ALLOWED_MESSAGES = new Set([
  'COBALT_GET_COSMETIC',
  'COBALT_REPORT_COSMETIC',
  'COBALT_ADD_USER_RULE',
  'COBALT_CHECK_LINKS',
  'COBALT_PLAY_WARNING_SOUND',
  'COBALT_REPORT_CF_PHISHING',
]);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target === 'offscreen') return false;
  (async () => {
    const msgType = msg?.type;
    if (!msgType || typeof msgType !== 'string') {
      return sendResponse({ ok: false, error: 'Invalid message' });
    }
    const isExtPage = isTrustedExtensionSender(sender);
    if (!isExtPage && !CONTENT_ALLOWED_MESSAGES.has(msgType)) {
      return sendResponse({ ok: false, error: 'Unauthorized sender' });
    }
    if (!cachedSettings) cachedSettings = await loadSettings();

    switch (msgType) {
      case 'COBALT_PLAY_WARNING_SOUND': {
        if (!cachedSettings.enabled || !cachedSettings.warningPageEnabled || !cachedSettings.warningSoundEnabled) {
          return sendResponse({ ok: false, disabled: true });
        }
        const ok = await playWarningSoundOffscreen(msg.kind);
        return sendResponse({ ok });
      }

      case 'COBALT_REPORT_CF_PHISHING': {
        const host = getHostname(sender?.tab?.url);
        if (host) await recordCfObservedPhishing(host);
        return sendResponse({ ok: Boolean(host) });
      }

      case 'COBALT_CHECK_LINKS': {
        const host = getHostname(sender?.tab?.url);
        if (
          !cachedSettings.enabled ||
          !cachedSettings.linkScannerEnabled ||
          !cachedSettings.warningPageEnabled ||
          cachedSettings.filteringMode === 'none' ||
          isSiteBypassed(host, cachedSettings)
        ) {
          return sendResponse({ ok: true, flagged: {} });
        }
        if (!threatIndexBuilt) await rebuildThreatIndex(cachedSettings);
        await loadCfObservedCache();
        const urls = Array.isArray(msg.urls) ? msg.urls.slice(0, 200) : [];
        const flagged = {};
        const safeItems = [];
        const addMatch = (raw, linkHost, entry) => {
          if (!flagged[raw]) flagged[raw] = { host: linkHost, matches: [] };
          const list = flagged[raw].matches;
          if (list.length < 6 && !list.some((m) => m.listName === entry.listName)) {
            list.push(entry);
          }
        };

        for (const raw of urls) {
          const safe = validateSafeNavUrl(raw);
          if (!safe) continue;
          const linkHost = getHostname(safe);
          if (
            !linkHost ||
            isWhitelistedByFeed(linkHost) ||
            (cachedSettings.allowlistEnabled !== false && !cachedSettings.invertAllowlist && isDomainAllowlisted(linkHost, cachedSettings.allowlist))
          ) {
            continue;
          }
          safeItems.push({ raw, safe, linkHost });
          const hit = checkUrlForWarning(safe, cachedSettings, true);
          if (hit && hit.matches.length > 0) {
            for (const m of hit.matches) {
              addMatch(raw, hit.host, {
                listName: String(m.listName || m.listId || '').slice(0, 80),
                category: String(m.category || 'Threat').slice(0, 40),
                pattern: String(m.pattern || hit.host).slice(0, 140),
              });
            }
          }
        }

        const hosts = safeItems.map((x) => x.linkHost);
        const tasks = [];
        if (cachedSettings.cloudflareDnsCheckEnabled && hosts.length > 0) {
          tasks.push(
            runHostDnsBatch(hosts, queryCloudflareSecurityDns).then((cfFlagged) => {
              for (const item of safeItems) {
                if (cfFlagged.has(item.linkHost)) {
                  addMatch(item.raw, item.linkHost, {
                    listName: 'Cloudflare Security DNS',
                    category: 'Malware / Phishing',
                    pattern: `${item.linkHost} (1.1.1.2)`,
                  });
                }
              }
            })
          );
        }
        if (cachedSettings.quad9DnsCheckEnabled && hosts.length > 0) {
          tasks.push(
            runHostDnsBatch(hosts, queryQuad9SecurityDns).then((q9Flagged) => {
              for (const item of safeItems) {
                if (q9Flagged.has(item.linkHost)) {
                  addMatch(item.raw, item.linkHost, {
                    listName: 'Quad9 Security DNS',
                    category: 'Malware / Phishing',
                    pattern: `${item.linkHost} (9.9.9.9)`,
                  });
                }
              }
            })
          );
        }
        if (cachedSettings.googleSafeBrowsingEnabled && cachedSettings.googleSafeBrowsingKey && safeItems.length > 0) {
          tasks.push(
            queryGoogleSafeBrowsingBatch(safeItems.map((x) => x.safe), cachedSettings.googleSafeBrowsingKey).then((gsbHits) => {
              for (const item of safeItems) {
                const cat = gsbHits.get(normalizeUrlKey(item.safe));
                if (cat) {
                  addMatch(item.raw, item.linkHost, {
                    listName: 'Google Safe Browsing',
                    category: cat,
                    pattern: item.linkHost,
                  });
                }
              }
            })
          );
        }
        if (cachedSettings.virusTotalEnabled && cachedSettings.virusTotalApiKey && hosts.length > 0) {
          tasks.push(
            queryVirusTotalBatch(hosts, cachedSettings.virusTotalApiKey).then((vtHits) => {
              for (const item of safeItems) {
                const count = vtHits.get(item.linkHost);
                if (count) {
                  addMatch(item.raw, item.linkHost, {
                    listName: 'VirusTotal',
                    category: `${count} vendors`,
                    pattern: item.linkHost,
                  });
                }
              }
            })
          );
        }
        if (tasks.length > 0) await Promise.all(tasks);
        return sendResponse({ ok: true, flagged });
      }

      case 'COBALT_GET_COSMETIC': {
        const host = getHostname(sender?.tab?.url || msg.url);
        if (!host) return sendResponse({ active: false, selectors: [] });
        if (cachedUserCosmetic.length === 0 && cachedSettings.userRules) {
          cachedUserCosmetic = compileFilterText(cachedSettings.userRules, 500, 1000).cosmeticRules;
        }
        return sendResponse(buildCosmeticPayload(host, cachedSettings));
      }

      case 'COBALT_REPORT_COSMETIC': {
        const tabId = sender?.tab?.id;
        const host = getHostname(sender?.tab?.url);
        const hidden = Math.min(500, Math.max(0, Math.floor(Number(msg.hiddenCount) || 0)));
        const annoyances = Math.min(500, Math.max(0, Math.floor(Number(msg.annoyanceCount) || 0)));
        if (tabId >= 0 && (hidden > 0 || annoyances > 0)) {
          const counts = getOrCreateTabCount(tabId);
          counts.cosmetic += hidden;
          counts.annoyances += annoyances;
          updateBadgeForTab(tabId);
          if (hidden > 0) queueStatDelta('cosmetic', host, hidden);
          if (annoyances > 0) queueStatDelta('annoyance', host, annoyances);
          const detail = typeof msg.detail === 'string' ? msg.detail.slice(0, 120) : '';
          pushLog({
            tabId,
            kind: annoyances > 0 ? 'annoyance' : 'cosmetic',
            source: annoyances > 0 ? 'Annoyance Clearer' : 'Cosmetic Engine',
            ruleId: 0,
            type: 'dom',
            url: detail || `${host} (${hidden + annoyances} elements)`,
            initiator: host || '',
          });
        }
        return sendResponse({ ok: true });
      }

      case 'COBALT_GET_WARNING': {
        const warnId = msg.id;
        const fallbackUrl = msg.url || '';
        let stored = null;
        if (warnId) {
          const bag = (await chrome.storage.session.get(SESSION_WARNINGS_KEY))?.[SESSION_WARNINGS_KEY] || {};
          stored = bag[warnId] || null;
        }
        if (stored) return sendResponse({ ok: true, warning: stored });
        if (fallbackUrl) {
          if (!threatIndexBuilt) await rebuildThreatIndex(cachedSettings);
          const hit = checkUrlForWarning(fallbackUrl, cachedSettings, Boolean(msg.forceCheck));
          if (hit) return sendResponse({ ok: true, warning: hit });
          return sendResponse({
            ok: true,
            warning: { url: fallbackUrl, host: getHostname(fallbackUrl) || fallbackUrl, matches: [] },
          });
        }
        return sendResponse({ ok: false });
      }

      case 'COBALT_BYPASS_WARNING': {
        const targetUrl = validateSafeNavUrl(msg.url);
        const permanent = Boolean(msg.permanent);
        const host = targetUrl ? getHostname(targetUrl) : null;
        if (!host || !targetUrl) return sendResponse({ ok: false, error: 'Invalid URL' });
        await loadSessionBypass();
        await addSessionBypass(host);
        await addSessionBypass(normalizeUrlKey(targetUrl));
        if (permanent) {
          const settings = await loadSettings();
          if (!settings.allowlist.includes(host)) {
            const next = await saveSettings({ allowlist: [...settings.allowlist, host] });
            await syncAll(next);
          }
        }
        return sendResponse({ ok: true, targetUrl });
      }

      case 'COBALT_TEST_WARNING_PREVIEW': {
        const sampleId = `preview-${Date.now()}`;
        const sampleUrl = 'https://phishing-login-example.invalid/verify-account';
        const bag = (await chrome.storage.session.get(SESSION_WARNINGS_KEY))?.[SESSION_WARNINGS_KEY] || {};
        bag[sampleId] = {
          id: sampleId,
          url: sampleUrl,
          host: 'phishing-login-example.invalid',
          isPreview: true,
          matches: [
            { listId: 'ext_phishing_army', listName: 'Phishing Army Extended', category: 'Phishing', pattern: 'phishing-login-example.invalid' },
            { listId: 'sec_malware', listName: 'Malware & Phishing Protection', category: 'Malware / Phishing', pattern: '||phishing-login-example.invalid^' },
          ],
          timestamp: Date.now(),
        };
        await chrome.storage.session.set({ [SESSION_WARNINGS_KEY]: bag });
        chrome.tabs.create({
          url: chrome.runtime.getURL(`blocked/warning.html?id=${encodeURIComponent(sampleId)}&url=${encodeURIComponent(sampleUrl)}`),
        });
        return sendResponse({ ok: true });
      }

      case 'COBALT_ADD_USER_RULE': {
        const rule = String(msg.rule || '').trim();
        if (!rule || rule.length > 300 || /[\r\n]/.test(rule)) {
          return sendResponse({ ok: false, error: 'Invalid rule' });
        }
        const settings = await loadSettings();
        const lines = settings.userRules ? settings.userRules.split(/\r?\n/) : [];
        if (lines.length >= 5000) return sendResponse({ ok: false, error: 'Rule limit reached' });
        if (!lines.includes(rule)) lines.push(rule);
        const next = await saveSettings({ userRules: lines.join('\n') });
        await syncDynamicRules(next);
        cachedSettings = next;
        return sendResponse({ ok: true, userRules: next.userRules });
      }

      case 'COBALT_SETTINGS_UPDATED': {
        const next = await loadSettings();
        await syncAll(next);
        return sendResponse({ ok: true });
      }

      case 'COBALT_INSTALL_UBO_PACK': {
        const res = await installUboPriorityPack(Boolean(msg.forceRefresh));
        return sendResponse({ ok: true, ...res });
      }

      case 'COBALT_CHECK_UPDATES': {
        const result = await checkForUpdates();
        return sendResponse({ ok: true, ...result });
      }

      case 'COBALT_ADD_CUSTOM_URL': {
        const rawUrl = String(msg.url || '').trim();
        const preset = msg.presetId ? POPULAR_EXTERNAL_LISTS.find((p) => p.id === msg.presetId) : null;
        const settings = await loadSettings();
        const candidateUrl = preset?.isIpsum
          ? getIpsumUrl(msg.ipsumLevel || settings.ipsumLevel || 3)
          : (preset?.url || rawUrl);
        const url = validateRemoteFilterUrl(candidateUrl);
        if (!url) return sendResponse({ ok: false, error: 'Only valid public http(s) URLs are allowed' });
        const name = String(msg.name || preset?.name || '').trim().slice(0, 120) || new URL(url).hostname;
        const id = preset ? preset.id : `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const targetKey = preset ? 'managedFeeds' : 'customLists';
        const targetArr = [...(settings[targetKey] || [])];
        const existingEntry = targetArr.find((l) => l.id === id);
        if (existingEntry) {
          return sendResponse({ ok: true, entry: existingEntry, [targetKey]: targetArr, alreadyExists: true });
        }
        const entry = await fetchAndStoreCustomList({
          id,
          group: preset?.group || 'custom',
          name,
          url,
          source: 'url',
          mode: preset?.mode || msg.mode || 'block',
          category: preset?.category || 'Custom',
          format: preset?.format || 'Auto-detected',
          isSecurityFeed: Boolean(preset?.isSecurityFeed || msg.isSecurityFeed),
          isPriority: Boolean(preset?.isPriority),
          rulePriority: preset?.rulePriority || (preset?.isPriority ? 30 : 15),
          isIpsum: Boolean(preset?.isIpsum),
          warningCategory: preset?.warningCategory || (msg.isSecurityFeed ? normalizeWarningCategory(msg.warningCategory, false) : null),
          enabled: true,
          ruleCount: 0,
          cosmeticCount: 0,
          threatCount: 0,
          allowCount: 0,
          lastUpdated: null,
          error: null,
        });
        if (entry.error) return sendResponse({ ok: false, error: entry.error });
        const partial = preset
          ? { managedFeeds: [...targetArr, entry] }
          : { customLists: [...targetArr, entry], customListsGroupEnabled: true };
        const next = await saveSettings(partial);
        await syncDynamicRules(next);
        cachedSettings = next;
        return sendResponse({ ok: true, entry, customLists: next.customLists, managedFeeds: next.managedFeeds });
      }

      case 'COBALT_SET_IPSUM_LEVEL': {
        const level = Math.min(8, Math.max(1, Number(msg.level) || 3));
        const settings = await loadSettings();
        const managedFeeds = [...(settings.managedFeeds || [])];
        const idx = managedFeeds.findIndex((l) => l.id === 'ext_ipsum' || l.isIpsum);
        let entry = null;
        if (idx >= 0) {
          entry = await fetchAndStoreCustomList({
            ...managedFeeds[idx],
            name: `IPsum (Level ${level}+)`,
            url: getIpsumUrl(level),
          });
          managedFeeds[idx] = entry;
        }
        const next = await saveSettings({ ipsumLevel: level, managedFeeds });
        await syncDynamicRules(next);
        cachedSettings = next;
        return sendResponse({ ok: true, ipsumLevel: level, managedFeeds, entry });
      }

      case 'COBALT_ADD_CUSTOM_FILE': {
        const name = String(msg.name || 'Imported list').trim().slice(0, 120);
        const text = String(msg.text || '').slice(0, 1_500_000);
        const mode = msg.mode === 'whitelist' ? 'whitelist' : 'block';
        const isSecurityFeed = Boolean(msg.isSecurityFeed);
        const warningCategory = isSecurityFeed ? normalizeWarningCategory(msg.warningCategory, false) : null;
        const id = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const compiled = compileFilterText(text, 1, 3000, 15, {
          mode,
          maxThreatDomains: isSecurityFeed ? 350000 : 25000,
          maxThreatUrls: isSecurityFeed ? 50000 : 15000,
          maxThreatIps: isSecurityFeed ? 50000 : 15000,
        });
        const bag = (await chrome.storage.local.get(CUSTOM_CONTENT_KEY))?.[CUSTOM_CONTENT_KEY] || {};
        bag[id] = text.slice(0, 1_500_000);
        await chrome.storage.local.set({ [CUSTOM_CONTENT_KEY]: bag });
        const entry = {
          id,
          name,
          url: '',
          source: 'file',
          mode,
          isSecurityFeed,
          warningCategory,
          enabled: true,
          ruleCount: compiled.stats.dnrCount,
          cosmeticCount: compiled.stats.cosmeticCount,
          threatCount: compiled.stats.threatCount,
          allowCount: compiled.stats.allowCount,
          lastUpdated: Date.now(),
          error: null,
        };
        const settings = await loadSettings();
        const next = await saveSettings({ customLists: [...settings.customLists, entry], customListsGroupEnabled: true });
        await syncDynamicRules(next);
        cachedSettings = next;
        return sendResponse({ ok: true, entry, customLists: next.customLists });
      }

      case 'COBALT_DELETE_CUSTOM_LIST': {
        const id = msg.id;
        const settings = await loadSettings();
        const customLists = settings.customLists.filter((l) => l.id !== id);
        const bag = (await chrome.storage.local.get(CUSTOM_CONTENT_KEY))?.[CUSTOM_CONTENT_KEY] || {};
        delete bag[id];
        await chrome.storage.local.set({ [CUSTOM_CONTENT_KEY]: bag });
        const next = await saveSettings({ customLists });
        await syncDynamicRules(next);
        cachedSettings = next;
        return sendResponse({ ok: true, customLists: next.customLists });
      }

      case 'COBALT_GET_TAB_STATE': {
        const tabId = msg.tabId;
        const tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null;
        const host = getHostname(tab?.url || msg.url);
        const counts = (tabId && tabCounts.get(tabId)) || { network: 0, cosmetic: 0, annoyances: 0 };
        const stats = await loadStats();
        return sendResponse({
          host,
          pausedGlobal: !cachedSettings.enabled || cachedSettings.filteringMode === 'none',
          pausedSite: isSiteBypassed(host, cachedSettings),
          filteringMode: cachedSettings.filteringMode,
          counts,
          totalBlocked: stats.totalBlocked + stats.totalCosmetic + stats.totalAnnoyances,
          stats,
        });
      }

      case 'COBALT_TOGGLE_SITE': {
        const res = await toggleSiteAllowlist(msg.host, msg.tabId);
        return sendResponse({ ok: true, ...res });
      }

      case 'COBALT_LAUNCH_PICKER': {
        await launchPicker(msg.tabId);
        return sendResponse({ ok: true });
      }

      case 'COBALT_CLEAR_ANNOYANCES': {
        await triggerClearAnnoyances(msg.tabId);
        return sendResponse({ ok: true });
      }

      case 'COBALT_GET_LOGS': {
        return sendResponse({
          logs: [...requestLog].reverse(),
          debugApiAvailable: Boolean(chrome.declarativeNetRequest.onRuleMatchedDebug),
        });
      }

      case 'COBALT_CLEAR_LOGS': {
        requestLog.length = 0;
        return sendResponse({ ok: true });
      }

      case 'COBALT_CLEAR_STATS': {
        tabCounts.clear();
        pendingStatDeltas = { totalBlocked: 0, totalCosmetic: 0, totalAnnoyances: 0, totalWarnings: 0, byDomain: {} };
        await chrome.storage.local.set({ [STATS_KEY]: { totalBlocked: 0, totalCosmetic: 0, totalAnnoyances: 0, totalWarnings: 0, byDomain: {} } });
        const tabs = await chrome.tabs.query({}).catch(() => []);
        for (const tab of tabs) if (tab.id) updateBadgeForTab(tab.id, tab.url);
        return sendResponse({ ok: true });
      }

      case 'COBALT_GET_DIAGNOSTICS': {
        const [enabledStatic, dynamicRules, stats] = await Promise.all([
          chrome.declarativeNetRequest.getEnabledRulesets().catch(() => []),
          chrome.declarativeNetRequest.getDynamicRules().catch(() => []),
          loadStats(),
        ]);
        let enabledStaticRuleCount = 0;
        let enabledStaticRegexCount = 0;
        for (const id of enabledStatic) {
          try {
            const res = await fetch(chrome.runtime.getURL(`rulesets/${id}.json`));
            if (res.ok) {
              const rules = await res.json();
              enabledStaticRuleCount += rules.length;
              enabledStaticRegexCount += rules.filter((r) => Boolean(r.condition?.regexFilter)).length;
            }
          } catch {

          }
        }
        const unsafeDynamicCount = dynamicRules.filter((r) => r.action?.type === 'redirect' || r.action?.type === 'modifyHeaders').length;
        const regexDynamicCount = dynamicRules.filter((r) => Boolean(r.condition?.regexFilter)).length;
        return sendResponse({
          enabledStaticRulesets: enabledStatic.length,
          maxEnabledRulesets: chrome.declarativeNetRequest.MAX_NUMBER_OF_ENABLED_STATIC_RULESETS || 50,
          enabledStaticRuleCount,
          maxStaticRules: 330000,
          enabledStaticRegexCount,
          maxStaticRegexRules: 1000,
          dynamicRulesCount: dynamicRules.length,
          maxDynamicRules: chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES || 30000,
          unsafeDynamicCount,
          maxUnsafeDynamicRules: 5000,
          regexDynamicCount,
          maxRegexDynamicRules: 1000,
          threatDomainCount: threatDomains.size,
          threatUrlCount: threatUrls.size,
          threatIpCount: threatIps.size,
          whitelistDomainCount: threatAllowDomains.size,
          debugApiAvailable: Boolean(chrome.declarativeNetRequest.onRuleMatchedDebug),
          stats,
          totalStaticCatalog: ALL_STATIC_IDS.length,
        });
      }

      case 'COBALT_RESET_DEFAULTS': {
        await chrome.storage.local.remove([STORAGE_KEY, CUSTOM_CONTENT_KEY, STATS_KEY]);
        tabCounts.clear();
        requestLog.length = 0;
        sessionBypass.clear();
        const fresh = await loadSettings();
        await chrome.storage.local.set({ [STORAGE_KEY]: fresh });
        await syncAll(fresh);
        return sendResponse({ ok: true, settings: fresh });
      }

      default:
        return sendResponse({ ok: false, error: 'Unknown message' });
    }
  })().catch((err) => {
    console.warn('[Cobalt] message error:', err);
    sendResponse({ ok: false, error: err?.message });
  });
  return true;
});
