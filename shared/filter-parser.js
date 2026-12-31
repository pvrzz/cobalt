const RESOURCE_TYPE_MAP = {
  script: 'script',
  image: 'image',
  img: 'image',
  stylesheet: 'stylesheet',
  css: 'stylesheet',
  object: 'object',
  xmlhttprequest: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  subdocument: 'sub_frame',
  frame: 'sub_frame',
  media: 'media',
  font: 'font',
  ping: 'ping',
  document: 'main_frame',
  doc: 'main_frame',
  websocket: 'websocket',
  other: 'other',
};

const DEFAULT_SUB_TYPES = [
  'script',
  'image',
  'stylesheet',
  'object',
  'xmlhttprequest',
  'sub_frame',
  'media',
  'font',
  'ping',
  'websocket',
  'other',
];

const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

export function isValidIpv4(token) {
  return IPV4_RE.test(String(token || '').trim());
}

export function isRoutablePublicIpv4(token) {
  const s = String(token || '').trim();
  if (!IPV4_RE.test(s)) return false;
  const [a, b, , d] = s.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (d === 0 || d === 255) return false;
  return true;
}

function cleanDomain(raw) {
  if (!raw) return null;
  let d = String(raw).trim().toLowerCase();
  d = d.replace(/^\*\./, '');
  d = d.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#:]/)[0];
  d = d.replace(/^\.+|\.+$/g, '');
  if (!d || d.length > 253) return null;
  if (!/^[a-z0-9.-]+$/.test(d)) return null;
  if (!d.includes('.')) return null;
  return d;
}

export function normalizeAllowlistDomain(raw) {
  if (!raw) return null;
  let d = String(raw).trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').split(/[/?#:]/)[0];
  d = d.replace(/^www\./, '').replace(/^\.+|\.+$/g, '');
  if (!d || !/^[a-z0-9.-]+$/.test(d)) return null;
  return d;
}

export function detectLineFormat(rawLine, listMode = 'block') {
  const line = String(rawLine || '').trim();
  if (!line || line.startsWith('!') || line.startsWith('[') || line.startsWith('#')) return null;

  const hostsMatch = line.match(/^(?:0\.0\.0\.0|127\.0\.0\.1|::1)\s+([^\s#]+)/);
  if (hostsMatch) {
    const d = cleanDomain(hostsMatch[1]);
    if (d && d !== 'localhost' && d !== 'localhost.localdomain') {
      return { type: listMode === 'whitelist' ? 'allowDomain' : 'domain', value: d };
    }
    return null;
  }
  const firstToken = line.split(/\s+/)[0];
  if (isValidIpv4(firstToken)) return isRoutablePublicIpv4(firstToken) ? { type: 'ip', value: firstToken } : null;
  if (/^https?:\/\//i.test(line) && !line.includes(' ')) return { type: 'url', value: line };
  if (/^(\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/i.test(line)) {
    const d = cleanDomain(line);
    if (d) return { type: listMode === 'whitelist' ? 'allowDomain' : 'domain', value: d };
  }
  return null;
}

const PROCEDURAL_COSMETIC_RE = /(?::has-text\(|:-abp-|:style\(|:remove\(|:upward\(|:matches-css|:matches-path|:matches-attr|:matches-prop|:min-text-length|:xpath\(|:watch-attr|:others\(|:remove-attr\(|:remove-class\()/i;
const BROAD_GLOBAL_SELECTOR_RE = /^(?:html|body|main|header|footer|nav|div|span|p|img|a|a:link|a:visited|a\[href[^\]]*\]|a\[target[^\]]*\]|a\[rel[^\]]*\])$/i;

function isValidCosmeticSelector(selector) {
  if (!selector || selector.length > 240) return false;
  if (selector.startsWith('+js(') || selector.startsWith('^')) return false;
  if (PROCEDURAL_COSMETIC_RE.test(selector)) return false;
  if (/[{};<>]/.test(selector) || /\/\*|\*\//.test(selector)) return false;
  return true;
}

function isOverlyBroadGlobalSelector(selector) {
  const s = selector.trim();
  if (BROAD_GLOBAL_SELECTOR_RE.test(s)) return true;

  if (/^a\[\s*(?:href|target|rel)\s*(?:\^=|\*=|=)?\s*["']?(?:https?:\/\/|https?:|_blank|noopener|noreferrer|nofollow)?["']?\s*\]$/i.test(s)) {
    return true;
  }
  return false;
}

function parseCosmeticDomains(domPart) {
  if (!domPart) return { domains: [], excludeDomains: [] };
  if (/^(?:\|\||@@|https?:\/\/)/i.test(domPart) || /[\s/\\]/.test(domPart)) return null;
  const domains = [];
  const excludeDomains = [];
  for (const raw of domPart.split(',')) {
    const token = raw.trim();
    if (!token) continue;
    if (token.startsWith('~')) {
      const d = cleanDomain(token.slice(1));
      if (!d) return null;
      excludeDomains.push(d);
    } else {
      const d = cleanDomain(token);
      if (!d) return null;
      domains.push(d);
    }
  }

  if (domains.length === 0) return null;
  return { domains, excludeDomains };
}

export function parseFilterLine(rawLine, nextId, priorityBase = 10, listMode = 'block') {
  if (!rawLine) return null;
  const line = rawLine.trim();
  if (!line || line.startsWith('!') || line.startsWith('[') || line.startsWith('# ')) return null;
  if (line.startsWith('#') && !line.startsWith('##') && !line.startsWith('#@#')) return null;

  const excIdx = line.indexOf('#@#');
  if (excIdx !== -1) {
    const domPart = line.slice(0, excIdx).trim();
    const selector = line.slice(excIdx + 3).trim();
    if (!isValidCosmeticSelector(selector)) return null;
    const parsedDom = parseCosmeticDomains(domPart);
    if (!parsedDom) return null;
    return { kind: 'cosmetic', domains: parsedDom.domains, excludeDomains: parsedDom.excludeDomains, selector, isException: true };
  }

  const hidIdx = line.indexOf('##');
  if (hidIdx !== -1) {
    const domPart = line.slice(0, hidIdx).trim();
    const selector = line.slice(hidIdx + 2).trim();
    if (!isValidCosmeticSelector(selector)) return null;
    const parsedDom = parseCosmeticDomains(domPart);
    if (!parsedDom) return null;
    if (parsedDom.domains.length === 0 && isOverlyBroadGlobalSelector(selector)) return null;
    return { kind: 'cosmetic', domains: parsedDom.domains, excludeDomains: parsedDom.excludeDomains, selector, isException: false };
  }

  if (line.includes('#%#') || line.includes('#?#') || line.includes('#$#') || line.includes('$@#')) {
    return null;
  }

  const lineTokens = line.split(/\s+/);
  if (isValidIpv4(lineTokens[0]) && !isRoutablePublicIpv4(lineTokens[0]) && (lineTokens.length === 1 || /^\d+$/.test(lineTokens[1]))) {
    return null;
  }
  const simple = detectLineFormat(line, listMode);
  if (simple) {
    if (simple.type === 'ip') {
      return {
        kind: 'dnr',
        threat: { type: 'ip', value: simple.value },
        rule: {
          id: nextId,
          priority: priorityBase,
          action: { type: 'block' },
          condition: {
            urlFilter: `//${simple.value}`,
            resourceTypes: DEFAULT_SUB_TYPES,
          },
        },
      };
    }
    if (simple.type === 'url') {
      const cleaned = simple.value.slice(0, 512);
      if (/[^\x20-\x7E]/.test(cleaned)) return null;
      return {
        kind: 'dnr',
        threat: { type: 'url', value: cleaned },
        rule: {
          id: nextId,
          priority: priorityBase,
          action: { type: 'block' },
          condition: {
            urlFilter: cleaned,
            resourceTypes: DEFAULT_SUB_TYPES,
          },
        },
      };
    }
    if (simple.type === 'allowDomain') {
      return {
        kind: 'dnr',
        threat: { type: 'allowDomain', value: simple.value },
        rule: {
          id: nextId,
          priority: 500,
          action: { type: 'allow' },
          condition: {
            requestDomains: [simple.value],
            resourceTypes: ['main_frame', ...DEFAULT_SUB_TYPES],
          },
        },
      };
    }
    if (simple.type === 'domain') {
      return {
        kind: 'dnr',
        threat: { type: 'domain', value: simple.value },
        rule: {
          id: nextId,
          priority: priorityBase,
          action: { type: 'block' },
          condition: {
            requestDomains: [simple.value],
            resourceTypes: DEFAULT_SUB_TYPES,
          },
        },
      };
    }
  }

  let isAllow = listMode === 'whitelist';
  let pattern = line;
  if (pattern.startsWith('@@')) {
    isAllow = true;
    pattern = pattern.slice(2);
  }

  let optionsRaw = '';
  const isRegex = pattern.startsWith('/') && /\/(\$[a-zA-Z0-9,=~\-_.|*:/()]+)?$/.test(pattern);
  if (!isRegex) {
    const dollarIdx = pattern.lastIndexOf('$');
    if (dollarIdx > 0) {
      const candidate = pattern.slice(dollarIdx + 1);
      if (/^[a-zA-Z0-9,=~\-_.|*]+$/.test(candidate)) {
        optionsRaw = candidate;
        pattern = pattern.slice(0, dollarIdx);
      } else if (/^(?:[a-z0-9~-]+=[a-z0-9._\-|/*:()]+|(?:elemhide|ehide|generichide|ghide|genericblock|specifichide|shide|document|doc|popup|popunder|cname|strict1p|strict3p|badfilter|redirect|removeparam|csp|stealth|header|method|permissions|uritransform|replace|urlblock|jsinject|extension|content|all)(?:,|$))/i.test(candidate)) {
        return null;
      }
    }
  } else {
    return null;
  }

  pattern = pattern.trim();
  if (!pattern || pattern.length < 3) return null;
  if (/[^\x20-\x7E]/.test(pattern)) return null;

  const condition = {};
  const resourceTypes = new Set();
  const excludedResourceTypes = new Set();
  const initiatorDomains = [];
  const excludedInitiatorDomains = [];
  let allowAllRequests = false;
  let important = false;
  let hasPositiveDomainScope = false;

  if (optionsRaw) {
    for (const rawOpt of optionsRaw.split(',')) {
      const opt = rawOpt.trim().toLowerCase();
      if (!opt) continue;
      if (opt === 'third-party' || opt === '3p') condition.domainType = 'thirdParty';
      else if (opt === '~third-party' || opt === 'first-party' || opt === '1p') condition.domainType = 'firstParty';
      else if (opt === 'important') important = true;
      else if (opt === 'match-case') condition.isUrlFilterCaseSensitive = true;
      else if (opt === 'document' && isAllow) allowAllRequests = true;
      else if (opt.startsWith('domain=') || opt.startsWith('from=')) {
        const eqIdx = rawOpt.indexOf('=');
        for (const item of rawOpt.slice(eqIdx + 1).split('|')) {
          const tok = item.trim();
          if (!tok) continue;
          if (tok.startsWith('~')) {
            const d = cleanDomain(tok.slice(1));
            if (d) excludedInitiatorDomains.push(d);
            else if (isAllow) return null;
          } else {
            hasPositiveDomainScope = true;
            const d = cleanDomain(tok);
            if (d) initiatorDomains.push(d);
            else return null;
          }
        }
      } else if (opt.startsWith('~')) {
        const mapped = RESOURCE_TYPE_MAP[opt.slice(1)];
        if (mapped) excludedResourceTypes.add(mapped);
        else return null;
      } else if (RESOURCE_TYPE_MAP[opt]) {
        resourceTypes.add(RESOURCE_TYPE_MAP[opt]);
      } else {

        return null;
      }
    }
  }

  if (hasPositiveDomainScope && initiatorDomains.length === 0) return null;

  let threat = null;
  const isUnscopedRule = !initiatorDomains.length && !excludedInitiatorDomains.length;
  const isUnrestrictedAllow =
    isAllow &&
    !allowAllRequests &&
    isUnscopedRule &&
    !condition.domainType &&
    resourceTypes.size === 0 &&
    excludedResourceTypes.size === 0;
  const pureDomainMatch = pattern.match(/^\|\|([a-zA-Z0-9.-]+)\^?$/);
  if (pureDomainMatch) {
    const d = cleanDomain(pureDomainMatch[1]);
    if (!d) return null;
    condition.requestDomains = [d];
    if (isAllow) {
      if (isUnrestrictedAllow) threat = { type: 'allowDomain', value: d };
    } else if (isUnscopedRule) {
      threat = { type: 'domain', value: d };
    }
  } else {
    condition.urlFilter = pattern;
  }

  if (allowAllRequests) {
    condition.resourceTypes = ['main_frame'];
  } else if (resourceTypes.size > 0) {
    condition.resourceTypes = [...resourceTypes];
  } else {
    condition.resourceTypes = DEFAULT_SUB_TYPES.filter((t) => !excludedResourceTypes.has(t));
  }
  if (initiatorDomains.length > 0) condition.initiatorDomains = initiatorDomains;
  if (excludedInitiatorDomains.length > 0) condition.excludedInitiatorDomains = excludedInitiatorDomains;

  const action = allowAllRequests
    ? { type: 'allowAllRequests' }
    : isAllow
      ? { type: 'allow' }
      : { type: 'block' };

  const priority = isAllow
    ? important ? 600 : 500
    : important ? 300 : priorityBase;

  return {
    kind: 'dnr',
    threat,
    rule: { id: nextId, priority, action, condition },
  };
}

export function compileFilterText(text, startId = 1000, maxDnrRules = 2500, priorityBase = 10, options = {}) {
  const listMode = options.mode === 'whitelist' ? 'whitelist' : 'block';
  const maxThreatDomains = Number(options.maxThreatDomains) || 25000;
  const maxThreatUrls = Number(options.maxThreatUrls) || 15000;
  const maxThreatIps = Number(options.maxThreatIps) || 15000;
  const lines = String(text || '').split(/\r?\n/);
  const dnrRules = [];
  const cosmeticRules = [];
  const threatDomains = [];
  const threatUrls = [];
  const threatIps = [];
  const allowDomains = [];
  let id = startId;
  let skipped = 0;

  for (const line of lines) {
    const parsed = parseFilterLine(line, id, priorityBase, listMode);
    if (!parsed) continue;
    if (parsed.kind === 'dnr') {
      if (parsed.threat) {
        if (parsed.threat.type === 'domain' && threatDomains.length < maxThreatDomains) threatDomains.push(parsed.threat.value);
        else if (parsed.threat.type === 'url' && threatUrls.length < maxThreatUrls) threatUrls.push(parsed.threat.value);
        else if (parsed.threat.type === 'ip' && threatIps.length < maxThreatIps) threatIps.push(parsed.threat.value);
        else if (parsed.threat.type === 'allowDomain' && allowDomains.length < 10000) allowDomains.push(parsed.threat.value);
      }
      if (dnrRules.length < maxDnrRules) {
        dnrRules.push(parsed.rule);
        id++;
      } else {
        skipped++;
      }
    } else if (parsed.kind === 'cosmetic') {
      if (cosmeticRules.length < 1500) {
        cosmeticRules.push({
          domains: parsed.domains,
          excludeDomains: parsed.excludeDomains || [],
          selector: parsed.selector,
          isException: parsed.isException,
        });
      }
    }
  }

  return {
    dnrRules,
    cosmeticRules,
    threatIndex: { threatDomains, threatUrls, threatIps, allowDomains },
    nextId: id,
    stats: {
      totalLines: lines.length,
      dnrCount: dnrRules.length,
      cosmeticCount: cosmeticRules.length,
      threatCount: threatDomains.length + threatUrls.length + threatIps.length,
      allowCount: allowDomains.length,
      skipped,
    },
  };
}
