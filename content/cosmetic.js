(() => {
  if (window.__cobaltCosmeticLoaded) return;
  window.__cobaltCosmeticLoaded = true;

  const STYLE_ID = 'cobalt-cosmetic-style';
  let activeConfig = null;
  let lastReportedHidden = 0;
  let rejectAttempted = false;
  let observer = null;
  let scanTimer = null;

  const SAFE_REJECT_SELECTORS = [
    '#onetrust-reject-all-handler',
    '.ot-pc-refuse-all-handler',
    '#CybotCookiebotDialogBodyButtonDecline',
    '.qc-cmp2-summary-buttons button[mode="secondary"]',
    '#didomi-notice-disagree-button',
    '.didomi-continue-without-agreeing',
    'button[data-testid="uc-deny-all-button"]',
    '.cky-btn-reject',
    '.cmplz-deny',
    '.cc-deny',
    'button[aria-label*="reject all" i]',
    'button[aria-label*="decline all" i]',
    'button[data-action="reject"]',
    '.fc-cta-do-not-consent',
  ];

  function injectStyles(selectors) {
    let el = document.getElementById(STYLE_ID);
    if (!selectors || selectors.length === 0) {
      if (el) el.remove();
      return;
    }

    const isSafeSelector = (s) => {
      if (typeof s !== 'string') return false;
      const t = s.trim();
      if (!t || t.length >= 240) return false;
      if (/[{};<>]/.test(t) || /\/\*|\*\//.test(t)) return false;
      if (/^(?:html|body|main|header|footer|nav|div|span|p|img|a|a:link|a:visited)$/i.test(t)) return false;
      if (/^a\[\s*(?:href|target|rel)\s*(?:\^=|\*=|=)?\s*["']?(?:https?:\/\/|https?:|_blank|noopener|noreferrer|nofollow)?["']?\s*\]$/i.test(t)) return false;
      return true;
    };
    const cssChunks = [];
    for (let i = 0; i < selectors.length; i += 25) {
      const slice = selectors.slice(i, i + 25).filter(isSafeSelector);
      if (slice.length) {
        cssChunks.push(`${slice.join(',\n')} { display: none !important; visibility: hidden !important; opacity: 0 !important; pointer-events: none !important; }`);
      }
    }
    if (!el) {
      el = document.createElement('style');
      el.id = STYLE_ID;
      el.setAttribute('data-cobalt', 'cosmetic');
      (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = cssChunks.join('\n');
  }

  function unlockScrollIfStuck() {
    if (!document.body || !document.documentElement) return 0;
    let cleared = 0;
    const htmlStyle = window.getComputedStyle(document.documentElement);
    const bodyStyle = window.getComputedStyle(document.body);
    const hasBlockedOverlay = document.querySelector(
      '#onetrust-consent-sdk, #CybotCookiebotDialog, .qc-cmp2-container, #didomi-host, .fc-consent-root, .tp-modal, .adblock-modal, .newsletter-modal, .cky-overlay'
    );
    if (hasBlockedOverlay) {
      if (htmlStyle.overflow === 'hidden' || htmlStyle.overflowY === 'hidden') {
        document.documentElement.style.setProperty('overflow', 'auto', 'important');
        document.documentElement.style.setProperty('overflow-y', 'auto', 'important');
        cleared++;
      }
      if (bodyStyle.overflow === 'hidden' || bodyStyle.overflowY === 'hidden' || bodyStyle.position === 'fixed') {
        document.body.style.setProperty('overflow', 'auto', 'important');
        document.body.style.setProperty('overflow-y', 'auto', 'important');
        if (bodyStyle.position === 'fixed') {
          document.body.style.setProperty('position', 'static', 'important');
        }
        cleared++;
      }
      document.body.classList.remove('modal-open', 'no-scroll', 'overflow-hidden', 'sp-message-open', 'fc-ab-open', 'tp-modal-open');
      document.documentElement.classList.remove('no-scroll', 'overflow-hidden', 'sp-message-open');
    }
    return cleared;
  }

  function trySafeCookieReject() {
    if (rejectAttempted) return 0;
    for (const sel of SAFE_REJECT_SELECTORS) {
      try {
        const btn = document.querySelector(sel);
        if (btn && typeof btn.click === 'function') {
          btn.click();
          rejectAttempted = true;
          return 1;
        }
      } catch {

      }
    }
    return 0;
  }

  function sweepFixedOverlaysManual() {
    let removed = 0;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const candidates = document.querySelectorAll('div, section, aside, dialog');
    for (const el of candidates) {
      if (el.id === STYLE_ID || el.id?.startsWith('cobalt-')) continue;
      const st = window.getComputedStyle(el);
      if (st.position !== 'fixed' && st.position !== 'sticky') continue;
      const z = parseInt(st.zIndex, 10) || 0;
      if (z < 900) continue;
      const rect = el.getBoundingClientRect();
      const text = (el.textContent || '').toLowerCase();
      const isAnnoyanceKeyword =
        /cookie|consent|gdpr|privacy preference|subscribe|newsletter|sign up|disable.*ad ?block|turn off.*ad ?block|open in app|notifications/.test(
          text
        );
      const isFullBackdrop = rect.width >= vw * 0.85 && rect.height >= vh * 0.85;
      if (isAnnoyanceKeyword || (isFullBackdrop && !el.querySelector('video, input[type="password"]'))) {
        el.style.setProperty('display', 'none', 'important');
        removed++;
      }
    }
    removed += unlockScrollIfStuck();
    if (removed > 0) {
      report(0, removed, 'Manual annoyance sweep');
    }
    return removed;
  }

  function countHiddenCosmetic() {
    if (!activeConfig?.selectors?.length || !document.body) return;
    let total = 0;
    for (const sel of activeConfig.selectors) {
      try {
        total += document.querySelectorAll(sel).length;
      } catch {

      }
    }
    if (total > lastReportedHidden) {
      const delta = total - lastReportedHidden;
      lastReportedHidden = total;
      report(delta, 0);
    }
  }

  function report(hiddenCount, annoyanceCount, detail = '') {
    try {
      chrome.runtime.sendMessage({
        type: 'COBALT_REPORT_COSMETIC',
        hiddenCount,
        annoyanceCount,
        detail,
      });
    } catch {

    }
  }

  const checkedLinks = new WeakSet();
  const flaggedLinkInfo = new WeakMap();
  let linkScanTimer = null;
  let tooltipHost = null;
  let tooltipShadow = null;
  let tooltipCard = null;
  let activeLinkEl = null;
  let tooltipBound = false;

  function ensureLinkStyle() {
    if (!document.getElementById('cobalt-link-style')) {
      const st = document.createElement('style');
      st.id = 'cobalt-link-style';
      st.textContent = `
        a[data-cobalt-flagged="1"],
        a[data-cobalt-flagged="1"] * {
          color: #d93025 !important;
        }
        a[data-cobalt-flagged="1"] {
          text-decoration: underline wavy rgba(217, 48, 37, 0.72) !important;
          text-underline-offset: 2px !important;
        }
        @media (prefers-color-scheme: dark) {
          a[data-cobalt-flagged="1"],
          a[data-cobalt-flagged="1"] * {
            color: #f28b82 !important;
          }
          a[data-cobalt-flagged="1"] {
            text-decoration-color: rgba(242, 139, 130, 0.72) !important;
          }
        }
      `;
      (document.head || document.documentElement).appendChild(st);
    }
    bindTooltipListeners();
  }

  function ensureTooltip() {
    if (tooltipHost) return;
    tooltipHost = document.createElement('div');
    tooltipHost.id = 'cobalt-link-tooltip-root';
    tooltipHost.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
    tooltipShadow = tooltipHost.attachShadow({ mode: 'closed' });
    const isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const st = document.createElement('style');
    st.textContent = `
      .card {
        position: fixed;
        max-width: 320px;
        min-width: 220px;
        background: ${isDark ? '#2a303b' : '#ffffff'};
        color: ${isDark ? '#edf2fb' : '#1f1f1f'};
        border: 1px solid ${isDark ? 'rgba(242,139,130,0.42)' : 'rgba(179,38,30,0.34)'};
        border-radius: 12px;
        box-shadow: 0 10px 28px rgba(0,0,0,${isDark ? '0.48' : '0.18'});
        padding: 11px 13px;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        font-size: 12px;
        line-height: 1.42;
        display: none;
        pointer-events: none;
      }
      .head {
        display: flex;
        align-items: center;
        gap: 7px;
        font-weight: 600;
        font-size: 12.5px;
        color: ${isDark ? '#f28b82' : '#b3261e'};
        margin-bottom: 4px;
      }
      .host {
        font-family: ui-monospace, Consolas, monospace;
        font-size: 11.5px;
        color: ${isDark ? '#edf2fb' : '#1f1f1f'};
        word-break: break-all;
        margin-bottom: 7px;
      }
      .list {
        border-top: 1px solid ${isDark ? 'rgba(190,206,232,0.12)' : '#e8eaed'};
        padding-top: 6px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .item {
        display: flex;
        justify-content: space-between;
        gap: 8px;
        font-size: 11.5px;
      }
      .name { color: ${isDark ? '#edf2fb' : '#1f1f1f'}; font-weight: 500; }
      .cat { color: ${isDark ? '#f28b82' : '#b3261e'}; white-space: nowrap; font-weight: 500; }
      .foot {
        margin-top: 7px;
        font-size: 11px;
        color: ${isDark ? '#a8b3c6' : '#5f6368'};
      }
    `;
    tooltipCard = document.createElement('div');
    tooltipCard.className = 'card';
    tooltipShadow.append(st, tooltipCard);
    (document.documentElement || document.body).appendChild(tooltipHost);
  }

  function showTooltip(linkEl, info) {
    ensureTooltip();
    tooltipCard.textContent = '';

    const head = document.createElement('div');
    head.className = 'head';
    head.textContent = 'Flagged by Cobalt';
    tooltipCard.appendChild(head);

    const hostEl = document.createElement('div');
    hostEl.className = 'host';
    hostEl.textContent = info.host || linkEl.href;
    tooltipCard.appendChild(hostEl);

    const listEl = document.createElement('div');
    listEl.className = 'list';
    for (const m of info.matches || []) {
      const row = document.createElement('div');
      row.className = 'item';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = m.listName;
      const cat = document.createElement('span');
      cat.className = 'cat';
      cat.textContent = m.category;
      row.append(name, cat);
      listEl.appendChild(row);
    }
    tooltipCard.appendChild(listEl);

    const foot = document.createElement('div');
    foot.className = 'foot';
    foot.textContent = 'Opening this link shows a warning first.';
    tooltipCard.appendChild(foot);

    tooltipCard.style.display = 'block';
    const rect = linkEl.getBoundingClientRect();
    const cardW = 320;
    const left = Math.max(10, Math.min(window.innerWidth - cardW - 10, rect.left));
    const topAbove = rect.top - tooltipCard.offsetHeight - 8;
    const top = topAbove >= 10 ? topAbove : Math.min(window.innerHeight - tooltipCard.offsetHeight - 10, rect.bottom + 8);
    tooltipCard.style.left = `${left}px`;
    tooltipCard.style.top = `${Math.max(10, top)}px`;
  }

  function hideTooltip() {
    if (tooltipCard) tooltipCard.style.display = 'none';
    activeLinkEl = null;
  }

  function bindTooltipListeners() {
    if (tooltipBound) return;
    tooltipBound = true;
    document.addEventListener('mouseover', (e) => {
      const a = e.target?.closest?.('a[data-cobalt-flagged="1"]');
      if (!a) return;
      const info = flaggedLinkInfo.get(a);
      if (!info) return;
      activeLinkEl = a;
      showTooltip(a, info);
    }, true);
    document.addEventListener('mouseout', (e) => {
      if (!activeLinkEl) return;
      const related = e.relatedTarget;
      if (!related || !activeLinkEl.contains(related)) hideTooltip();
    }, true);
    document.addEventListener('scroll', () => {
      if (activeLinkEl) hideTooltip();
    }, { capture: true, passive: true });
  }

  function scanPageLinks() {
    if (!activeConfig?.active || !activeConfig.linkScannerEnabled || !document.body) return;
    const currentHost = location.hostname.replace(/^www\./, '').toLowerCase();
    const anchors = document.querySelectorAll('a[href]');
    const urlToEls = new Map();
    const urls = [];
    let hasMore = false;

    for (const a of anchors) {
      if (checkedLinks.has(a)) continue;
      const raw = a.getAttribute('href') || '';
      const rawNormalized = raw.trim().toLowerCase();
      if (
        !raw ||
        raw.startsWith('#') ||
        rawNormalized.startsWith('javascript:') ||
        rawNormalized.startsWith('data:') ||
        rawNormalized.startsWith('vbscript:') ||
        rawNormalized.startsWith('mailto:')
      ) {
        checkedLinks.add(a);
        continue;
      }
      let abs;
      try {
        const u = new URL(raw, location.href);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          checkedLinks.add(a);
          continue;
        }
        const h = u.hostname.replace(/^www\./, '').toLowerCase();
        if (!h || h === currentHost) {
          checkedLinks.add(a);
          continue;
        }
        abs = u.toString();
      } catch {
        checkedLinks.add(a);
        continue;
      }
      if (!urlToEls.has(abs)) {
        if (urls.length >= 60) {
          hasMore = true;
          continue;
        }
        urlToEls.set(abs, []);
        urls.push(abs);
      }
      checkedLinks.add(a);
      urlToEls.get(abs).push(a);
    }

    if (hasMore) scheduleLinkScan();
    if (urls.length === 0) return;
    try {
      chrome.runtime.sendMessage({ type: 'COBALT_CHECK_LINKS', urls }, (res) => {
        if (chrome.runtime.lastError || !res?.ok || !res.flagged) return;
        const keys = Object.keys(res.flagged);
        if (keys.length === 0) return;
        ensureLinkStyle();
        for (const u of keys) {
          const info = res.flagged[u];
          const els = urlToEls.get(u) || [];
          for (const el of els) {
            el.setAttribute('data-cobalt-flagged', '1');
            flaggedLinkInfo.set(el, info);
          }
        }
      });
    } catch {

    }
  }

  function scheduleLinkScan() {
    if (linkScanTimer) return;
    linkScanTimer = setTimeout(() => {
      linkScanTimer = null;
      scanPageLinks();
    }, 450);
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      if (!activeConfig?.active) return;
      countHiddenCosmetic();
      if (activeConfig.smartCookieReject && !rejectAttempted) {
        const r = trySafeCookieReject();
        if (r > 0) report(0, r, 'Safe cookie reject');
      }
      if (activeConfig.clearScrollLock) {
        const c = unlockScrollIfStuck();
        if (c > 0) report(0, c, 'Cleared scroll lock');
      }
      if (activeConfig.linkScannerEnabled) {
        scheduleLinkScan();
      }
    }, 350);
  }

  function initObserver() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver(() => scheduleScan());
    observer.observe(document.documentElement, { childList: true, subtree: true });
    if (activeConfig?.linkScannerEnabled) bindTooltipListeners();
  }

  function isCloudflarePhishingPage() {
    if (window.top !== window) return false;
    if (!document.querySelector('form[action*="/cdn-cgi/phish-bypass"]')) return false;
    if (!document.querySelector('#cf-error-details')) return false;
    return true;
  }

  function applyCloudflarePhishingReskin() {
    if (!isCloudflarePhishingPage()) return;
    if (document.getElementById('cobalt-cf-reskin')) return;

    const style = document.createElement('style');
    style.id = 'cobalt-cf-reskin';
    style.textContent = `
      html, body {
        min-height: 100vh !important;
        margin: 0 !important;
        padding: 0 !important;
        background: linear-gradient(180deg, #5e1f1c 0%, #3d1817 100%) !important;
        background-attachment: fixed !important;
        color: #ffffff !important;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif !important;
        -webkit-font-smoothing: antialiased !important;
      }
      #cf-wrapper {
        min-height: 100vh !important;
        width: 100% !important;
        max-width: none !important;
        margin: 0 !important;
        padding: 28px 28px 32px !important;
        display: flex !important;
        flex-direction: column !important;
        background: transparent !important;
        border: none !important;
        box-shadow: none !important;
        box-sizing: border-box !important;
      }
      #cf-error-details,
      #cf-error-details .cf-section,
      #cf-error-details .cf-wrapper,
      #cf-error-details .cf-columns,
      #cf-error-details .cf-column {
        width: 100% !important;
        max-width: none !important;
        min-height: 0 !important;
        float: none !important;
        margin: 0 !important;
        padding: 0 !important;
        background: transparent !important;
        border: none !important;
        box-shadow: none !important;
        box-sizing: border-box !important;
      }
      #cf-error-details {
        max-width: 720px !important;
        margin: 0 auto !important;
        flex: 1 !important;
        display: flex !important;
        flex-direction: column !important;
      }
      #cf-error-details .cf-column {
        position: relative !important;
        padding-right: 152px !important;
      }
      .cobalt-cf-hero-art {
        position: absolute !important;
        top: 2px !important;
        right: 0 !important;
        width: 124px !important;
        height: 124px !important;
        pointer-events: none !important;
      }
      .cobalt-cf-hero-art svg {
        display: block !important;
        width: 124px !important;
        height: 124px !important;
      }
      .cobalt-cf-bar {
        display: flex !important;
        align-items: center !important;
        gap: 8px !important;
        margin: 0 0 34px !important;
        padding: 0 !important;
        font-size: 13.5px !important;
        line-height: 1 !important;
        font-weight: 500 !important;
        color: rgba(255, 240, 238, 0.86) !important;
      }
      .cobalt-cf-bar svg {
        display: block !important;
        flex-shrink: 0 !important;
      }
      .cobalt-cf-bar span {
        margin: 0 !important;
        padding: 0 !important;
        display: inline-block !important;
      }
      .cobalt-cf-sep {
        opacity: 0.5 !important;
      }
      .cobalt-cf-tag {
        font-size: 12.5px !important;
        font-weight: 400 !important;
        color: rgba(255, 240, 238, 0.62) !important;
      }
      #cf-error-details h4.cf-text-error {
        display: inline-flex !important;
        align-items: center !important;
        gap: 7px !important;
        margin: 0 0 10px !important;
        padding: 0 !important;
        font-size: 12px !important;
        line-height: 1.2 !important;
        font-weight: 600 !important;
        letter-spacing: 0.06em !important;
        text-transform: uppercase !important;
        color: #f6b5ae !important;
        background: transparent !important;
        border: none !important;
      }
      #cf-error-details .cf-icon-exclamation-sign {
        display: inline-block !important;
        width: 15px !important;
        height: 15px !important;
        background-size: 15px 15px !important;
        margin: 0 !important;
        filter: brightness(0) saturate(100%) invert(81%) sepia(22%) saturate(1090%) hue-rotate(314deg) brightness(101%) contrast(93%) !important;
      }
      #cf-error-details h2 {
        margin: 0 0 10px !important;
        padding: 0 !important;
        font-size: 32px !important;
        font-weight: 600 !important;
        letter-spacing: -0.025em !important;
        line-height: 1.15 !important;
        color: #ffffff !important;
      }
      #cf-error-details .cf-column > strong {
        display: block !important;
        font-size: 15px !important;
        line-height: 1.48 !important;
        font-weight: 500 !important;
        color: rgba(255, 240, 238, 0.90) !important;
        margin: 0 0 6px !important;
      }
      #cf-error-details .cf-column > p {
        margin: 0 0 24px !important;
        padding: 0 !important;
        font-size: 14px !important;
        line-height: 1.54 !important;
        color: rgba(255, 240, 238, 0.72) !important;
        max-width: 52ch !important;
      }
      .cobalt-cf-url {
        display: flex !important;
        align-items: center !important;
        gap: 12px !important;
        margin: 0 0 18px !important;
        padding: 12px 16px !important;
        border-radius: 10px !important;
        background: rgba(28, 12, 12, 0.36) !important;
        border: 1px solid rgba(255, 224, 220, 0.16) !important;
        box-sizing: border-box !important;
        line-height: 1.4 !important;
      }
      .cobalt-cf-url-label {
        font-size: 12px !important;
        font-weight: 500 !important;
        color: rgba(255, 240, 238, 0.58) !important;
        white-space: nowrap !important;
        flex-shrink: 0 !important;
      }
      .cobalt-cf-url-host {
        font-family: ui-monospace, Consolas, monospace !important;
        font-size: 13px !important;
        font-weight: 600 !important;
        color: #ffffff !important;
        word-break: break-all !important;
      }
      .cobalt-cf-back {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        height: 40px !important;
        padding: 0 24px !important;
        margin: 0 0 22px !important;
        border-radius: 999px !important;
        background: #ffffff !important;
        color: #6b1d19 !important;
        font-family: inherit !important;
        font-weight: 600 !important;
        font-size: 13.5px !important;
        line-height: 1 !important;
        border: none !important;
        cursor: pointer !important;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22) !important;
      }
      .cobalt-cf-back:hover {
        background: rgba(255, 255, 255, 0.92) !important;
      }
      form[action*="/cdn-cgi/phish-bypass"] {
        display: flex !important;
        flex-wrap: wrap !important;
        align-items: center !important;
        gap: 10px 12px !important;
        margin: 0 !important;
        padding: 18px 20px 20px !important;
        border-radius: 14px !important;
        background: rgba(28, 12, 12, 0.36) !important;
        border: 1px solid rgba(255, 224, 220, 0.16) !important;
        backdrop-filter: blur(8px) !important;
        box-sizing: border-box !important;
      }
      form[action*="/cdn-cgi/phish-bypass"]::before {
        content: "Verify before proceeding (unsafe)" !important;
        flex-basis: 100% !important;
        display: block !important;
        font-size: 12.5px !important;
        font-weight: 500 !important;
        color: rgba(255, 240, 238, 0.78) !important;
        padding: 0 0 12px !important;
        margin: 0 0 4px !important;
        border-bottom: 1px solid rgba(255, 224, 220, 0.11) !important;
      }
      form[action*="/cdn-cgi/phish-bypass"] br {
        display: none !important;
      }
      form[action*="/cdn-cgi/phish-bypass"] a.cf-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        height: 36px !important;
        padding: 0 18px !important;
        margin: 0 !important;
        border-radius: 999px !important;
        background: transparent !important;
        color: rgba(255, 240, 238, 0.90) !important;
        border: 1px solid rgba(255, 224, 220, 0.24) !important;
        font-size: 13px !important;
        line-height: 1 !important;
        font-weight: 500 !important;
        text-decoration: none !important;
        box-sizing: border-box !important;
      }
      form[action*="/cdn-cgi/phish-bypass"] a.cf-btn:hover {
        background: rgba(255, 255, 255, 0.08) !important;
        color: #ffffff !important;
      }
      #bypass-button {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        height: 36px !important;
        padding: 0 18px !important;
        margin: 0 !important;
        border-radius: 999px !important;
        background: rgba(255, 255, 255, 0.14) !important;
        color: #ffffff !important;
        border: 1px solid rgba(255, 180, 171, 0.58) !important;
        font-size: 13px !important;
        line-height: 1 !important;
        font-weight: 500 !important;
        font-family: inherit !important;
        cursor: pointer !important;
        box-sizing: border-box !important;
      }
      #bypass-button:not(:disabled):hover {
        background: rgba(255, 255, 255, 0.24) !important;
      }
      #bypass-button:disabled {
        opacity: 0.44 !important;
        border-color: rgba(255, 224, 220, 0.22) !important;
        color: rgba(255, 240, 238, 0.72) !important;
        background: transparent !important;
        cursor: not-allowed !important;
      }
      .cf-turnstile {
        flex-basis: 100% !important;
        margin: 8px 0 0 !important;
        padding: 0 !important;
        min-height: 65px !important;
        background: transparent !important;
        border: none !important;
      }
      #cf-error-details .cf-error-footer {
        width: 100% !important;
        max-width: none !important;
        margin: 28px 0 0 !important;
        padding: 16px 2px 0 !important;
        border: none !important;
        border-top: 1px solid rgba(255, 224, 220, 0.14) !important;
        background: transparent !important;
        text-align: left !important;
      }
      #cf-error-details .cf-error-footer p,
      #cf-error-details .cf-error-footer span,
      #cf-error-details .cf-error-footer .cf-footer-item,
      #cf-error-details .cf-error-footer .cf-footer-separator {
        color: rgba(255, 240, 238, 0.66) !important;
        font-size: 12px !important;
        line-height: 1.5 !important;
      }
      #cf-error-details .cf-error-footer p {
        margin: 0 !important;
        display: flex !important;
        flex-wrap: wrap !important;
        align-items: center !important;
        gap: 6px 10px !important;
      }
      #cf-error-details .cf-error-footer strong {
        display: inline !important;
        font-size: 12px !important;
        font-weight: 600 !important;
        color: #ffffff !important;
        margin: 0 !important;
      }
      #cf-error-details .cf-error-footer a,
      #cf-footer-ip-reveal {
        color: #f6b5ae !important;
        text-decoration: underline !important;
        text-underline-offset: 2px !important;
        background: transparent !important;
        border: none !important;
        font: inherit !important;
        cursor: pointer !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      #cf-error-details .cf-error-footer .hidden {
        display: none !important;
      }
      #cookie-alert {
        max-width: 720px !important;
        margin: 0 auto 14px !important;
        padding: 10px 14px !important;
        border-radius: 10px !important;
        background: rgba(28, 12, 12, 0.45) !important;
        border: 1px solid rgba(255, 180, 171, 0.35) !important;
        color: #ffb4ab !important;
      }
      @media (max-width: 640px) {
        #cf-wrapper { padding: 20px 16px 24px !important; }
        #cf-error-details .cf-column { padding-right: 0 !important; }
        .cobalt-cf-hero-art { display: none !important; }
        #cf-error-details h2 { font-size: 25px !important; }
      }
    `;
    (document.head || document.documentElement).appendChild(style);

    const errDetails = document.getElementById('cf-error-details');
    if (errDetails && !errDetails.querySelector('.cobalt-cf-bar')) {
      const bar = document.createElement('header');
      bar.className = 'cobalt-cf-bar';

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '20');
      svg.setAttribute('height', '20');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M12 2.5L4.5 5.8v5.4c0 4.9 3.2 9.4 7.5 10.8 4.3-1.4 7.5-5.9 7.5-10.8V5.8L12 2.5z');
      path.setAttribute('fill', '#5B94F2');
      const inner = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      inner.setAttribute('d', 'M12 6.8l-3.6 1.6v2.8c0 2.4 1.5 4.5 3.6 5.3 2.1-.8 3.6-2.9 3.6-5.3V8.4L12 6.8z');
      inner.setAttribute('fill', '#A8C7FA');
      svg.append(path, inner);

      const brand = document.createElement('span');
      brand.textContent = 'Cobalt';
      const sep = document.createElement('span');
      sep.className = 'cobalt-cf-sep';
      sep.textContent = '·';
      const tag = document.createElement('span');
      tag.className = 'cobalt-cf-tag';
      tag.textContent = 'Cloudflare Warning';
      bar.append(svg, brand, sep, tag);
      errDetails.insertBefore(bar, errDetails.firstChild);
    }

    const col = document.querySelector('#cf-error-details .cf-column');
    if (col && !col.querySelector('.cobalt-cf-hero-art')) {
      const art = document.createElement('div');
      art.className = 'cobalt-cf-hero-art';
      art.setAttribute('aria-hidden', 'true');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 140 140');
      svg.setAttribute('fill', 'none');

      const c1 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c1.setAttribute('cx', '70'); c1.setAttribute('cy', '70'); c1.setAttribute('r', '62');
      c1.setAttribute('fill', 'rgba(255,255,255,0.10)');
      const c2 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c2.setAttribute('cx', '70'); c2.setAttribute('cy', '70'); c2.setAttribute('r', '46');
      c2.setAttribute('fill', 'rgba(255,255,255,0.12)');
      const s1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      s1.setAttribute('d', 'M70 20L110 34.5V66C110 92.5 92.4 111.5 70 119.5C47.6 111.5 30 92.5 30 66V34.5L70 20Z');
      s1.setAttribute('fill', '#c5483e');
      const s2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      s2.setAttribute('d', 'M70 20L110 34.5V66C110 92.5 92.4 111.5 70 119.5V20Z');
      s2.setAttribute('fill', '#f28b82'); s2.setAttribute('fill-opacity', '0.45');
      const s3 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      s3.setAttribute('d', 'M70 27L103 39V65.5C103 87.6 88.2 103.5 70 110.5C51.8 103.5 37 87.6 37 65.5V39L70 27Z');
      s3.setAttribute('fill', '#f28b82');
      const barRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      barRect.setAttribute('x', '65'); barRect.setAttribute('y', '47');
      barRect.setAttribute('width', '10'); barRect.setAttribute('height', '30'); barRect.setAttribute('rx', '5');
      barRect.setAttribute('fill', '#ffffff');
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', '70'); dot.setAttribute('cy', '90'); dot.setAttribute('r', '5.5');
      dot.setAttribute('fill', '#ffffff');
      svg.append(c1, c2, s1, s2, s3, barRect, dot);
      art.appendChild(svg);
      col.insertBefore(art, col.firstChild);
    }

    const form = document.querySelector('form[action*="/cdn-cgi/phish-bypass"]');
    if (form && form.parentNode && !document.querySelector('.cobalt-cf-url')) {
      const urlBox = document.createElement('div');
      urlBox.className = 'cobalt-cf-url';
      const label = document.createElement('span');
      label.className = 'cobalt-cf-url-label';
      label.textContent = 'Flagged site';
      const host = document.createElement('span');
      host.className = 'cobalt-cf-url-host';
      host.textContent = location.hostname + location.pathname;
      urlBox.append(label, host);

      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'cobalt-cf-back';
      backBtn.textContent = 'Back to safety';
      backBtn.addEventListener('click', () => {
        if (history.length > 1) history.back();
        else location.replace('about:blank');
      });

      form.parentNode.insertBefore(urlBox, form);
      form.parentNode.insertBefore(backBtn, form);
    }

    try {
      chrome.runtime.sendMessage({ type: 'COBALT_REPORT_CF_PHISHING', url: location.href });
    } catch {

    }

    if (activeConfig?.warningSoundEnabled) {
      try {
        chrome.runtime.sendMessage({ type: 'COBALT_PLAY_WARNING_SOUND', kind: 'phishing' });
      } catch {

      }
    }
  }

  function boot() {
    try {
      chrome.runtime.sendMessage({ type: 'COBALT_GET_COSMETIC', url: location.href }, (cfg) => {
        if (chrome.runtime.lastError || !cfg) return;
        activeConfig = cfg;
        if (!cfg.active) {
          injectStyles([]);
          return;
        }
        injectStyles(cfg.selectors || []);
        const runReady = () => {
          if (cfg.warningPageEnabled) applyCloudflarePhishingReskin();
          initObserver();
          scheduleScan();
        };
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', runReady, { once: true });
        } else {
          runReady();
        }
      });
    } catch {

    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'COBALT_CLEAR_ANNOYANCES') {
      const removed = sweepFixedOverlaysManual();
      sendResponse({ ok: true, removed });
    }
    return false;
  });

  boot();
})();
