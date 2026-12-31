(() => {
  const HOST_ID = 'cobalt-picker-root';
  const existing = document.getElementById(HOST_ID);
  if (existing) {
    existing.remove();
    return;
  }

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;';
  const shadow = host.attachShadow({ mode: 'closed' });

  const isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = isDark
    ? { bg: '#2a303b', border: 'rgba(190,206,232,0.16)', text: '#edf2fb', muted: '#a8b3c6', primary: '#a8c7fa', onPrimary: '#062e6f', input: '#181c23', hover: 'rgba(214,226,245,0.08)' }
    : { bg: '#ffffff', border: '#dadce0', text: '#1f1f1f', muted: '#5f6368', primary: '#0b57d0', onPrimary: '#ffffff', input: '#f8f9fa', hover: 'rgba(32,33,36,0.06)' };

  const style = document.createElement('style');
  style.textContent = `
    .box {
      position: fixed;
      border: 2px solid ${theme.primary};
      background: rgba(59, 130, 246, 0.18);
      border-radius: 4px;
      pointer-events: none;
      transition: all 60ms ease-out;
      box-sizing: border-box;
      display: none;
    }
    .tag {
      position: fixed;
      background: ${theme.primary};
      color: ${theme.onPrimary};
      font-size: 11px;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 999px;
      pointer-events: none;
      display: none;
      white-space: nowrap;
      max-width: 320px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .hud {
      position: fixed;
      bottom: 20px;
      right: 20px;
      width: 360px;
      max-width: calc(100vw - 40px);
      background: ${theme.bg};
      color: ${theme.text};
      border: 1px solid ${theme.border};
      border-radius: 16px;
      box-shadow: 0 8px 28px rgba(0,0,0,0.34);
      padding: 16px;
      pointer-events: auto;
      font-size: 13px;
    }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .title { font-weight: 600; font-size: 14px; display: flex; align-items: center; gap: 8px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: ${theme.primary}; }
    .hint { color: ${theme.muted}; font-size: 12px; margin: 6px 0 10px; }
    textarea {
      width: 100%;
      box-sizing: border-box;
      min-height: 54px;
      background: ${theme.input};
      color: ${theme.text};
      border: 1px solid ${theme.border};
      border-radius: 8px;
      padding: 8px 10px;
      font-family: ui-monospace, Consolas, monospace;
      font-size: 12px;
      resize: vertical;
      outline: none;
    }
    textarea:focus { border-color: ${theme.primary}; }
    .slider-row { margin: 10px 0 12px; display: flex; align-items: center; gap: 10px; color: ${theme.muted}; font-size: 12px; }
    .slider-row input { flex: 1; accent-color: ${theme.primary}; }
    .actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
    button {
      height: 32px;
      padding: 0 13px;
      border-radius: 999px;
      border: 1px solid ${theme.border};
      background: transparent;
      color: ${theme.text};
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
    }
    button:hover { background: ${theme.hover}; }
    button.primary { background: ${theme.primary}; color: ${theme.onPrimary}; border-color: transparent; }
    button.primary:hover { filter: brightness(1.07); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
  `;

  const box = document.createElement('div');
  box.className = 'box';
  const tag = document.createElement('div');
  tag.className = 'tag';

  const hud = document.createElement('div');
  hud.className = 'hud';
  hud.innerHTML = `
    <div class="row">
      <div class="title"><span class="dot"></span>Cobalt Element Picker</div>
      <button id="cb-close" title="Cancel (Esc)">Esc</button>
    </div>
    <div class="hint" id="cb-hint">Hover and click an ad, popup, or annoying element to hide it.</div>
    <textarea id="cb-rule" placeholder="Rule preview will appear here..."></textarea>
    <div class="slider-row">
      <span>Specificity</span>
      <input type="range" id="cb-depth" min="0" max="4" value="0" disabled />
      <span id="cb-depth-lbl">Exact</span>
    </div>
    <div class="actions">
      <button id="cb-preview" disabled>Preview</button>
      <button id="cb-zap" disabled>Zap once</button>
      <button id="cb-save" class="primary" disabled>Block</button>
    </div>
  `;

  shadow.append(style, box, tag, hud);
  document.documentElement.appendChild(host);

  const hintEl = shadow.getElementById('cb-hint');
  const ruleEl = shadow.getElementById('cb-rule');
  const depthEl = shadow.getElementById('cb-depth');
  const depthLbl = shadow.getElementById('cb-depth-lbl');
  const previewBtn = shadow.getElementById('cb-preview');
  const zapBtn = shadow.getElementById('cb-zap');
  const saveBtn = shadow.getElementById('cb-save');
  const closeBtn = shadow.getElementById('cb-close');

  const hostname = location.hostname.replace(/^www\./, '');
  let locked = false;
  let selectedEl = null;
  let previewing = false;
  let previewOrigDisplay = '';
  let chain = [];

  function escapeIdent(str) {
    return CSS.escape ? CSS.escape(str) : str.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  function buildSelector(el) {
    if (!el || el === document.body || el === document.documentElement) return '';
    if (el.id && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(el.id)) {
      return `#${escapeIdent(el.id)}`;
    }
    const tag = el.tagName.toLowerCase();
    const classes = [...el.classList]
      .filter((c) => c && c.length > 1 && c.length < 40 && !/^(hover|active|focus|open|visible)$/.test(c))
      .slice(0, 3);
    if (classes.length) {
      return `${tag}.${classes.map(escapeIdent).join('.')}`;
    }
    const parent = el.parentElement;
    if (parent) {
      const idx = [...parent.children].indexOf(el) + 1;
      return `${tag}:nth-child(${idx})`;
    }
    return tag;
  }

  function highlight(el) {
    if (!el || el === host || el === document.documentElement || el === document.body) {
      box.style.display = 'none';
      tag.style.display = 'none';
      return;
    }
    const r = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
    tag.style.display = 'block';
    tag.textContent = buildSelector(el) || el.tagName.toLowerCase();
    tag.style.left = `${Math.max(6, Math.min(window.innerWidth - 200, r.left))}px`;
    tag.style.top = `${Math.max(6, r.top - 22)}px`;
  }

  function updateRuleFromChain(idx) {
    const el = chain[idx];
    if (!el) return;
    if (previewing && selectedEl) {
      selectedEl.style.display = previewOrigDisplay;
      previewing = false;
      previewBtn.textContent = 'Preview';
    }
    selectedEl = el;
    highlight(el);
    const sel = buildSelector(el);
    ruleEl.value = sel ? `${hostname}##${sel}` : '';
    depthLbl.textContent = idx === 0 ? 'Exact' : `Parent +${idx}`;
  }

  function cleanup() {
    if (previewing && selectedEl) {
      selectedEl.style.display = previewOrigDisplay;
    }
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    host.remove();
  }

  function onMove(e) {
    if (locked) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === host) return;
    highlight(el);
  }

  function onClick(e) {
    if (e.composedPath().includes(host)) return;
    e.preventDefault();
    e.stopPropagation();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === host || el === document.body || el === document.documentElement) return;
    locked = true;
    chain = [];
    let cur = el;
    for (let i = 0; i < 5 && cur && cur !== document.body && cur !== document.documentElement; i++) {
      chain.push(cur);
      cur = cur.parentElement;
    }
    depthEl.max = String(Math.max(0, chain.length - 1));
    depthEl.value = '0';
    depthEl.disabled = chain.length <= 1;
    previewBtn.disabled = false;
    zapBtn.disabled = false;
    saveBtn.disabled = false;
    hintEl.textContent = 'Adjust parent level if needed, preview, zap once, or save permanently.';
    updateRuleFromChain(0);
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      cleanup();
    }
  }

  depthEl.addEventListener('input', () => updateRuleFromChain(Number(depthEl.value)));

  previewBtn.addEventListener('click', () => {
    if (!selectedEl) return;
    if (!previewing) {
      previewOrigDisplay = selectedEl.style.display;
      selectedEl.style.setProperty('display', 'none', 'important');
      previewing = true;
      previewBtn.textContent = 'Show';
    } else {
      selectedEl.style.display = previewOrigDisplay;
      previewing = false;
      previewBtn.textContent = 'Preview';
    }
  });

  zapBtn.addEventListener('click', () => {
    if (selectedEl) {
      selectedEl.remove();
      chrome.runtime.sendMessage({ type: 'COBALT_REPORT_COSMETIC', hiddenCount: 0, annoyanceCount: 1, detail: 'Element zapped' });
    }
    cleanup();
  });

  saveBtn.addEventListener('click', () => {
    const rule = ruleEl.value.trim();
    if (!rule) return;
    if (selectedEl) selectedEl.style.setProperty('display', 'none', 'important');
    previewing = false;
    chrome.runtime.sendMessage({ type: 'COBALT_ADD_USER_RULE', rule }, () => cleanup());
  });

  closeBtn.addEventListener('click', cleanup);

  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
})();
