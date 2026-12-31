import { icon } from '../shared/icons.js';
import { applyTheme, watchSystemTheme } from '../shared/theme.js';
import { initI18n } from '../shared/i18n.js';
import { loadSettings } from '../shared/storage.js';
import { playWarningSound } from '../shared/sound.js';

const DEMO_WARNINGS = {
  phishing: {
    url: 'https://login-security-verify.example/account/update',
    host: 'login-security-verify.example',
    isPreview: true,
    matches: [
      { listId: 'ext_phishing_army', listName: 'Phishing Army Extended', category: 'Phishing', pattern: 'login-security-verify.example' },
      { listId: 'ext_openphish', listName: 'OpenPhish Community Feed', category: 'Phishing', pattern: 'https://login-security-verify.example/account/update' },
      { listId: 'ext_phishing_filter', listName: 'Phishing Domains Blocklist (malware-filter)', category: 'Phishing', pattern: 'login-security-verify.example' },
    ],
  },
  scam: {
    url: 'https://mega-discount-outlet-deal.example/checkout',
    host: 'mega-discount-outlet-deal.example',
    isPreview: true,
    matches: [
      { listId: 'ext_hagezi_fake', listName: 'HaGeZi Fake / Scam Sites', category: 'Scam / Fake Site', pattern: '||mega-discount-outlet-deal.example^' },
      { listId: 'ext_spam404', listName: 'Spam404 Main Blacklist', category: 'Scam / Malware', pattern: 'mega-discount-outlet-deal.example' },
    ],
  },
  malware: {
    url: 'https://dl-free-setup.example/installer.exe',
    host: 'dl-free-setup.example',
    isPreview: true,
    matches: [
      { listId: 'ext_urlhaus', listName: 'URLHaus (abuse.ch)', category: 'Malware', pattern: 'dl-free-setup.example' },
      { listId: 'ext_ubo_badware', listName: 'uBlock Origin Badware Risks', category: 'Badware', pattern: '||dl-free-setup.example^' },
      { listId: 'ext_hagezi_tif_abp', listName: 'HaGeZi Threat Intelligence Feeds (Adblock)', category: 'Malware / Threat Intel', pattern: '||dl-free-setup.example^' },
    ],
  },
  cryptojacking: {
    url: 'https://stream-player-cdn.example/embed/miner',
    host: 'stream-player-cdn.example',
    isPreview: true,
    matches: [
      { listId: 'sec_miners', listName: 'Cryptomining Blocker', category: 'Cryptojacking', pattern: '||stream-player-cdn.example^' },
      { listId: 'ext_ubo_resource_abuse', listName: 'uBlock Origin Resource Abuse', category: 'Cryptojacking / Abuse', pattern: '||stream-player-cdn.example^' },
    ],
  },
  ip: {
    url: 'http://198.51.100.42/gate.php',
    host: '198.51.100.42',
    isPreview: true,
    matches: [
      { listId: 'ext_ipsum', listName: 'IPsum (Level 3+)', category: 'Malicious IP', pattern: '198.51.100.42' },
      { listId: 'ext_cinsscore_ips', listName: 'CINS Army Malicious IPs', category: 'Malware IP', pattern: '198.51.100.42' },
      { listId: 'ext_emergingthreats_ips', listName: 'Emerging Threats Compromised IPs', category: 'Botnet C2 IP', pattern: '198.51.100.42' },
    ],
  },
  adult: {
    url: 'https://adult-site.example/',
    host: 'adult-site.example',
    isPreview: true,
    matches: [
      { listId: 'ext_oisd_nsfw', listName: 'OISD NSFW (Small)', category: 'Adult content', pattern: 'adult-site.example' },
    ],
  },
  custom: {
    url: 'https://distraction-feed.example/',
    host: 'distraction-feed.example',
    isPreview: true,
    matches: [
      { listId: 'custom_demo', listName: 'My Focus List', category: 'Distraction / Focus', pattern: 'distraction-feed.example' },
    ],
  },
  multi: {
    url: 'https://verify-wallet-airdrop.example/claim?ref=urgent',
    host: 'verify-wallet-airdrop.example',
    isPreview: true,
    matches: [
      { listId: 'ext_hagezi_tif_abp', listName: 'HaGeZi Threat Intelligence Feeds (Adblock)', category: 'Malware / Threat Intel', pattern: '||verify-wallet-airdrop.example^' },
      { listId: 'ext_phishing_army', listName: 'Phishing Army Extended', category: 'Phishing', pattern: 'verify-wallet-airdrop.example' },
      { listId: 'ext_hagezi_fake', listName: 'HaGeZi Fake / Scam Sites', category: 'Scam / Fake Site', pattern: '||verify-wallet-airdrop.example^' },
      { listId: 'ext_spam404', listName: 'Spam404 Main Blacklist', category: 'Scam / Malware', pattern: 'verify-wallet-airdrop.example' },
      { listId: 'sec_malware', listName: 'Malware & Phishing Protection', category: 'Malware / Phishing', pattern: '||verify-wallet-airdrop.example^' },
    ],
  },
};

const HERO_ART_SVG = `<svg viewBox="0 0 140 140" fill="none">
  <circle cx="70" cy="70" r="62" fill="var(--w-art-soft)"/>
  <circle cx="70" cy="70" r="46" fill="var(--w-art-soft)"/>
  <path d="M70 20L110 34.5V66C110 92.5 92.4 111.5 70 119.5C47.6 111.5 30 92.5 30 66V34.5L70 20Z" fill="var(--w-art-mid)"/>
  <path d="M70 20L110 34.5V66C110 92.5 92.4 111.5 70 119.5V20Z" fill="var(--w-art-main)" fill-opacity="0.45"/>
  <path d="M70 27L103 39V65.5C103 87.6 88.2 103.5 70 110.5C51.8 103.5 37 87.6 37 65.5V39L70 27Z" fill="var(--w-art-main)"/>
  <rect x="65" y="47" width="10" height="30" rx="5" fill="#FFFFFF"/>
  <circle cx="70" cy="90" r="5.5" fill="#FFFFFF"/>
</svg>`;

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function classifyThreat(matches) {
  const cats = matches.map((m) => String(m.category || '').toLowerCase()).join(' ');
  if (matches.length >= 4) {
    return {
      severity: 'danger',
      soundKind: 'multi',
      label: 'Multiple threats detected',
      heading: 'Multiple security threats detected',
      lead: 'This site matched several of your enabled security and phishing lists. Visiting it is not recommended.',
    };
  }
  if (/botnet|c2|malicious ip|malware ip/.test(cats)) {
    return {
      severity: 'danger',
      soundKind: 'ip',
      label: 'Malicious IP reputation',
      heading: 'Malicious IP address blocked',
      lead: 'This IP address appears on active malware-host or botnet command-and-control lists enabled in Cobalt.',
    };
  }
  if (/phish/.test(cats)) {
    return {
      severity: 'danger',
      soundKind: 'phishing',
      label: 'Phishing',
      heading: 'Deceptive site ahead',
      lead: 'Attackers on this page may try to trick you into sharing passwords, payment details, or personal information.',
    };
  }
  if (/malware|badware|threat intel/.test(cats)) {
    return {
      severity: 'danger',
      soundKind: 'malware',
      label: 'Malware / badware',
      heading: 'Malicious site blocked',
      lead: 'This destination is flagged for distributing malware, harmful redirects, or unwanted software.',
    };
  }
  if (/crypto|abuse/.test(cats)) {
    return {
      severity: 'amber',
      soundKind: 'cryptojacking',
      label: 'Resource abuse',
      heading: 'Cryptojacking site blocked',
      lead: 'This site is flagged for running unauthorized cryptominers or abusive background scripts.',
    };
  }
  if (/adult|nsfw|explicit|porn/.test(cats)) {
    return {
      severity: 'info',
      soundKind: null,
      label: 'Adult content',
      heading: 'Adult content blocked',
      lead: 'This site matched an adult content filter enabled in Cobalt.',
      docTitle: 'Adult content blocked — Cobalt',
      proceedLabel: 'Proceed anyway',
      ackLabel: 'I want to continue to this site anyway',
    };
  }
  if (/content warning|distraction|focus|custom warning|personal/.test(cats)) {
    return {
      severity: 'info',
      soundKind: null,
      label: 'Custom filter warning',
      heading: 'Site flagged by your custom filter',
      lead: 'This page matched a custom filter list you set to display a warning screen before opening.',
      docTitle: 'Filter warning — Cobalt',
      proceedLabel: 'Proceed anyway',
      ackLabel: 'I want to continue to this site anyway',
    };
  }
  if (/scam|fake/.test(cats)) {
    return {
      severity: 'amber',
      soundKind: 'scam',
      label: 'Scam or fake site',
      heading: 'Suspicious site blocked',
      lead: 'This destination is flagged as a likely fake storefront, subscription trap, or online scam.',
    };
  }
  return {
    severity: 'danger',
    soundKind: 'phishing',
    label: 'Security warning',
    heading: 'Site blocked by Cobalt',
    lead: 'This page matches one or more of your enabled security filter lists.',
  };
}

function renderHighlightedUrl(fullUrl) {
  try {
    const u = new URL(fullUrl);
    const tail = `${u.pathname}${u.search}${u.hash}`;
    return `${escapeHtml(u.protocol)}//<span class="host-hl">${escapeHtml(u.host)}</span>${escapeHtml(tail)}`;
  } catch {
    return `<span class="host-hl">${escapeHtml(fullUrl || 'Unknown URL')}</span>`;
  }
}

async function init() {
  const settings = await loadSettings();
  await initI18n(settings.language);
  applyTheme(settings);
  watchSystemTheme(() => settings);

  document.getElementById('miniLogo').innerHTML = icon('cobaltLogo');
  document.getElementById('heroArt').innerHTML = HERO_ART_SVG;

  const params = new URLSearchParams(location.search);
  const demoKey = (params.get('demo') || '').toLowerCase();
  const id = params.get('id');
  const rawUrl = params.get('url') || '';

  let warning;
  if (demoKey && DEMO_WARNINGS[demoKey]) {
    warning = DEMO_WARNINGS[demoKey];
  } else {
    const res = await chrome.runtime.sendMessage({
      type: 'COBALT_GET_WARNING',
      id,
      url: rawUrl,
    });
    warning = res?.warning || { url: rawUrl, host: rawUrl, matches: [] };
  }

  const matches = Array.isArray(warning.matches) ? warning.matches : [];
  const meta = classifyThreat(matches);
  document.body.dataset.severity = meta.severity;
  if (meta.docTitle) document.title = meta.docTitle;
  document.getElementById('severityLabel').textContent = meta.label;
  document.getElementById('warnHeading').textContent = meta.heading;
  document.getElementById('warnLead').textContent = meta.lead;
  document.getElementById('targetUrl').innerHTML = renderHighlightedUrl(warning.url || warning.host || '');
  const proceedText = meta.proceedLabel || 'Proceed (unsafe)';
  document.getElementById('btnContinue').textContent = proceedText;
  if (meta.ackLabel) {
    const ackSpan = document.querySelector('label[for="ackRisk"] span');
    if (ackSpan) ackSpan.textContent = meta.ackLabel;
  }

  if (warning.isPreview) {
    document.getElementById('previewSep').hidden = false;
    document.getElementById('previewNotice').hidden = false;
  }

  document.getElementById('matchCount').textContent = `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`;

  const listEl = document.getElementById('matchesList');
  if (matches.length === 0) {
    listEl.innerHTML = `
      <div class="match-row">
        <div>
          <div class="match-name">Security filter rule matched</div>
          <div class="match-pattern">${escapeHtml(warning.host)}</div>
        </div>
        <span class="match-cat">Flagged</span>
      </div>`;
  } else {
    listEl.innerHTML = matches.map((m) => `
      <div class="match-row">
        <div style="min-width:0;">
          <div class="match-name">${escapeHtml(m.listName || m.listId)}</div>
          <div class="match-pattern">${escapeHtml(m.pattern || warning.host)}</div>
        </div>
        <span class="match-cat">${escapeHtml(m.category || 'Threat')}</span>
      </div>
    `).join('');
  }

  if (settings.warningSoundEnabled === true && meta.soundKind) {
    const played = await playWarningSound(meta.soundKind);
    if (!played) {
      const playOnGesture = () => { playWarningSound(meta.soundKind); };
      document.addEventListener('pointerdown', playOnGesture, { once: true });
      document.addEventListener('keydown', playOnGesture, { once: true });
    }
  }

  const detailsBtn = document.getElementById('btnToggleDetails');
  const detailsPanel = document.getElementById('detailsPanel');
  detailsBtn.addEventListener('click', () => {
    const isHidden = detailsPanel.hidden;
    detailsPanel.hidden = !isHidden;
    detailsBtn.textContent = isHidden ? 'Hide details' : 'Show details';
    detailsBtn.setAttribute('aria-expanded', String(isHidden));
  });

  const ackRisk = document.getElementById('ackRisk');
  const permAllow = document.getElementById('permAllow');
  const btnContinue = document.getElementById('btnContinue');
  const btnGoBack = document.getElementById('btnGoBack');

  ackRisk.addEventListener('change', () => {
    btnContinue.disabled = !ackRisk.checked;
    permAllow.disabled = !ackRisk.checked;
    if (!ackRisk.checked) permAllow.checked = false;
  });

  btnGoBack.addEventListener('click', () => {
    if (warning.isPreview) {
      window.close();
      return;
    }
    if (history.length > 1) {
      history.back();
    } else {
      location.href = 'chrome://newtab';
    }
  });

  btnContinue.addEventListener('click', async () => {
    if (!ackRisk.checked) return;
    if (warning.isPreview) {
      btnContinue.textContent = 'Preview confirmed';
      setTimeout(() => { btnContinue.textContent = proceedText; }, 1600);
      return;
    }
    btnContinue.disabled = true;
    btnContinue.textContent = 'Continuing...';
    const r = await chrome.runtime.sendMessage({
      type: 'COBALT_BYPASS_WARNING',
      url: warning.url,
      permanent: permAllow.checked,
    });
    let safeTarget = null;
    try {
      const parsed = new URL(r?.targetUrl || '');
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') safeTarget = parsed.toString();
    } catch {
      safeTarget = null;
    }
    if (r?.ok && safeTarget) {
      location.replace(safeTarget);
    } else {
      btnContinue.disabled = false;
      btnContinue.textContent = proceedText;
    }
  });
}

init();
