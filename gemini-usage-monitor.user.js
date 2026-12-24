// ==UserScript==
// @name           Gemini Usage Monitor
// @name:es        Gemini Usage Monitor
// @namespace      https://zaazu.dev/
// @version        1.0.0
// @description    Fork of Gemini-HUD-Limit-Monitor by ZeroCool22. Integrates Gemini's usage limits (Session %, Weekly %, countdowns) into a slim bar under the chat input box using Gemini's native layout and design tokens.
// @description:es Fork de Gemini-HUD-Limit-Monitor por ZeroCool22. Integra los límites de uso de Gemini (Sesión %, Semanal %, cuentas regresivas) en una barra compacta debajo del cuadro de entrada usando el diseño nativo de Gemini.
// @author         Zaazu (fork of ZeroCool22)
// @homepageURL    https://github.com/Zaazu/Gemini-Usage-Monitor
// @supportURL     https://github.com/Zaazu/Gemini-Usage-Monitor/issues
// @icon           https://www.google.com/s2/favicons?sz=64&domain=gemini.google.com
// @match          https://gemini.google.com/*
// @run-at         document-end
// @noframes
// @grant          GM_openInTab
// @grant          GM_setValue
// @grant          GM_getValue
// @grant          GM_addValueChangeListener
// @grant          window.close
// @license        MIT
// ==/UserScript==

/*
 * Based on Gemini-HUD-Limit-Monitor by ZeroCool22 (MIT License)
 * Original GitHub:     https://github.com/ZeroCool22/Gemini-HUD-Limit-Monitor
 * Original GreasyFork: https://greasyfork.org/es/scripts/608166-gemini-hud-limit-monitor
 */

(function () {
  'use strict';

  const TAG = '[GMH]';
  const VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '1.0.0';
  const LS_KEY = 'gmh-state-v2';
  const GM_KEY = 'gmh-latest-v1';
  const BG_PARAM = 'gmh_bg';
  const REFRESH_MIN = 5;
  const BG_TTL_MS = 20000;
  const SCRAPE_MS = 3000;
  const FIRST_FETCH_MS = 2500;
  const POST_SEND_SETTLE_MS = 2000;
  const COUNTDOWN_TICK_MS = 30000;
  const RESET_REFRESH_COOLDOWN_MS = 60000;
  const isBgTab = new URLSearchParams(location.search).has(BG_PARAM);

  // --------------------------- i18n -----------------------------------------
  function detectLang(doc) {
    doc = doc || document;
    let l = '';
    try { l = (doc.documentElement && (doc.documentElement.getAttribute('lang') || doc.documentElement.lang)) || ''; } catch (_) { }
    if (!l) {
      try { l = new URLSearchParams(location.search).get('hl') || ''; } catch (_) { }
    }
    if (!l) { try { l = navigator.language || ''; } catch (_) { } }
    return String(l).toLowerCase().startsWith('en') ? 'en' : 'es';
  }

  const I18N = {
    es: {
      session: 'Sesión',
      weekly: 'Semanal',
      usedSuffix: 'usado',
      seen: 'visto',
      refreshTitle: 'Actualizar ahora',
      loading: 'Cargando límites de uso…',
    },
    en: {
      session: 'Session',
      weekly: 'Weekly',
      usedSuffix: 'used',
      seen: 'seen',
      refreshTitle: 'Refresh now',
      loading: 'Loading usage limits…',
    },
  };

  function tr(key) {
    const lang = (state && state.lang) || detectLang();
    return (I18N[lang] && I18N[lang][key]) || I18N.es[key] || key;
  }

  let isTop = true;
  try { isTop = (window.top === window); } catch (_) { isTop = false; }

  function log(...args) {
    try { console.log(TAG, ...args); } catch (_) { }
  }

  log('started (v' + VERSION + ') on ' + location.pathname + (isTop ? ' [top]' : ' [iframe]'));

  // ---------------------------- STATE ---------------------------------------
  const state = {
    cur: null,
    curReset: null,
    curResetAt: null,
    week: null,
    weekReset: null,
    weekResetAt: null,
    updated: null,
    at: null,
    source: null,
    lang: null,
  };

  // -------------------------- TIME / FORMATTING -----------------------------
  const MONTH_MAP = {
    jan: 0, ene: 0, feb: 1, mar: 2, apr: 3, abr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, ago: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11, dic: 11,
  };

  function parseResetTextToMs(text) {
    if (!text) return null;
    const t = String(text).trim();
    const timeM = /(\d{1,2}):(\d{2})(?:\s*(am|pm))?/i.exec(t);
    if (!timeM) return null;

    let hour = parseInt(timeM[1], 10);
    const min = parseInt(timeM[2], 10);
    const mer = timeM[3] ? timeM[3].toLowerCase() : null;
    if (mer === 'pm' && hour < 12) hour += 12;
    if (mer === 'am' && hour === 12) hour = 0;

    const now = new Date();
    const dateM1 = /\b(\d{1,2})\s+(jan|ene|feb|mar|apr|abr|may|jun|jul|aug|ago|sep|sept|oct|nov|dec|dic)[a-z]*\b/i.exec(t);
    const dateM2 = /\b(jan|ene|feb|mar|apr|abr|may|jun|jul|aug|ago|sep|sept|oct|nov|dec|dic)[a-z]*\s+(\d{1,2})\b/i.exec(t);

    if (dateM1 || dateM2) {
      const day = parseInt(dateM1 ? dateM1[1] : dateM2[2], 10);
      const monKey = (dateM1 ? dateM1[2] : dateM2[1]).toLowerCase();
      const mon = MONTH_MAP[monKey];
      if (mon == null) return null;
      const d = new Date(now.getFullYear(), mon, day, hour, min, 0, 0);
      if (d.getTime() < now.getTime() - 12 * 3600 * 1000) {
        d.setFullYear(d.getFullYear() + 1);
      }
      return d.getTime();
    }

    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, min, 0, 0);
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }

  function fmtCountdown(resetAtMs, fallbackText) {
    const targetMs = Number.isFinite(resetAtMs) ? resetAtMs : parseResetTextToMs(fallbackText);
    if (!Number.isFinite(targetMs)) return '';

    const diffMs = targetMs - Date.now();
    if (diffMs <= 0) return '↻ 0m';

    const totalMins = Math.ceil(diffMs / 60000);
    if (totalMins > 24 * 60) {
      const totalHours = Math.floor(totalMins / 60);
      return '↻ ' + Math.floor(totalHours / 24) + 'd ' + (totalHours % 24) + 'h';
    }

    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return hours === 0 ? ('↻ ' + mins + 'm') : ('↻ ' + hours + 'h ' + mins + 'm');
  }

  function pctNum(str) {
    if (str == null) return null;
    const v = parseFloat(String(str).replace(',', '.'));
    return isNaN(v) ? null : Math.max(0, Math.min(100, v));
  }

  function fmtUsedPct(raw) {
    const n = pctNum(raw);
    if (n == null) return '—';
    return state.lang === 'en' ? (n + '% ' + tr('usedSuffix')) : (n + ' % ' + tr('usedSuffix'));
  }

  function fmtShortPct(raw) {
    const n = pctNum(raw);
    return n == null ? '—' : (n + '%');
  }

  function resolveLocale() {
    if (state.lang !== 'en') return { locale: 'es-AR', use12h: false };
    const nav = (navigator.language || '').trim();
    const locale = nav.toLowerCase().startsWith('en') ? nav : 'en-GB';
    return { locale, use12h: locale.toLowerCase() === 'en-us' };
  }

  function fmtTime(ts) {
    try {
      const { locale, use12h } = resolveLocale();
      return new Date(ts).toLocaleTimeString(locale, {
        hour: 'numeric',
        minute: '2-digit',
        hour12: use12h,
      }).replace(/\b(AM|PM)\b/g, (m) => m.toLowerCase());
    } catch (_) { return ''; }
  }

  function fmtResetIso(iso, isWeekly) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    const { locale, use12h } = resolveLocale();
    const hm = d.toLocaleTimeString(locale, {
      hour: 'numeric',
      minute: '2-digit',
      hour12: use12h,
    }).replace(/\b(AM|PM)\b/g, (m) => m.toLowerCase());
    if (!isWeekly) {
      return state.lang === 'en' ? ('Resets at ' + hm) : ('Se restablece a las ' + hm);
    }
    const day = d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
    return state.lang === 'en' ? ('Resets on ' + day + ' at ' + hm) : ('Se restablece el ' + day + ' a las ' + hm);
  }

  try {
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (saved && saved.at) {
      const { collapsed: _c1, collapsedV2: _c2, plan: _p, zoom: _z, opacity: _o, pos: _pos, ...rest } = saved;
      Object.assign(state, rest, { source: 'localStorage' });
      if (!Number.isFinite(state.curResetAt) && state.curReset) {
        state.curResetAt = parseResetTextToMs(state.curReset);
      }
      if (!Number.isFinite(state.weekResetAt) && state.weekReset) {
        state.weekResetAt = parseResetTextToMs(state.weekReset);
      }
      log('restored state from localStorage:', state.cur, '/', state.week);
    }
  } catch (_) { }

  state.lang = detectLang();

  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (_) { }
  }

  // -------------------------- SCRAPING --------------------------------------
  function pctIn(container) {
    if (!container) return null;
    for (const s of container.querySelectorAll('strong, span')) {
      const m = /^\s*([\d.,]+)\s*%\s*(?:usado|used)\s*$/i.exec(s.textContent || '');
      if (m) return m[1] + '%';
    }
    const m = /(?:^|\s)([\d.,]{1,6})\s*%\s*(?:usado|used)/i.exec(container.textContent || '');
    return m ? m[1].replace(/\s+/g, '') + '%' : null;
  }

  function resetIn(container) {
    if (!container) return null;
    for (const s of container.querySelectorAll('span, strong, p')) {
      const t = (s.textContent || '').trim();
      if (/^(?:Se restablece|Resets?\b)/i.test(t) && t.length < 80) return t;
    }
    const m = /((?:Se restablece|Resets?)[^%]*?)(?=\s*[\d.,]+\s*%\s*(?:usado|used)|$)/i.exec(container.textContent || '');
    return m ? m[1].trim() : null;
  }

  // Returns true if newPct is lower than oldPct within the exact same active reset window
  function isWindowRegression(oldPctStr, newPctStr, oldResetAt, newResetAt) {
    const oldP = pctNum(oldPctStr);
    const newP = pctNum(newPctStr);
    if (oldP == null || newP == null || newP >= oldP) return false;
    if (!Number.isFinite(oldResetAt) || !Number.isFinite(newResetAt)) return false;
    if (oldResetAt <= Date.now()) return false; // old window already expired
    return Math.abs(newResetAt - oldResetAt) < 10 * 60 * 1000; // same reset window
  }

  let lastScrapedSig = null;

  function scrape(doc) {
    doc = doc || document;
    const foreign = doc !== document;
    const cur = doc.querySelector('[data-testid="current-usage"]');
    if (!cur) return false;
    const week = doc.querySelector('[data-testid="weekly-usage"]');
    const upd = doc.querySelector('[data-testid="usage-updated"]');

    const nextCur = pctIn(cur) || state.cur;
    const curResetStr = resetIn(cur) || state.curReset;
    const nextCurResetAt = parseResetTextToMs(curResetStr) || state.curResetAt;
    const nextWeek = week ? (pctIn(week) || state.week) : state.week;
    const weekResetStr = week ? (resetIn(week) || state.weekReset) : state.weekReset;
    const nextWeekResetAt = parseResetTextToMs(weekResetStr) || state.weekResetAt;

    // Don't re-broadcast unchanged DOM from an idle /usage tab every 3s
    const sig = [nextCur, curResetStr, nextWeek, weekResetStr].join('|');
    if (sig === lastScrapedSig && !isBgTab) return true;
    lastScrapedSig = sig;

    const keepCur = isWindowRegression(state.cur, nextCur, state.curResetAt, nextCurResetAt);
    const keepWeek = isWindowRegression(state.week, nextWeek, state.weekResetAt, nextWeekResetAt);
    if (keepCur && keepWeek) {
      log('scrape ignored stale regression:', nextCur, '/', nextWeek);
      return true;
    }

    Object.assign(state, {
      cur: keepCur ? state.cur : nextCur,
      curReset: keepCur ? state.curReset : curResetStr,
      curResetAt: keepCur ? state.curResetAt : nextCurResetAt,
      week: keepWeek ? state.week : nextWeek,
      weekReset: keepWeek ? state.weekReset : weekResetStr,
      weekResetAt: keepWeek ? state.weekResetAt : nextWeekResetAt,
      updated: upd ? upd.textContent.trim() : state.updated,
      at: Date.now(),
      source: isBgTab ? 'bg-tab' : (foreign || !isTop ? 'iframe' : 'dom'),
      lang: detectLang(doc),
    });

    save();
    if (typeof GM_setValue === 'function') {
      try { GM_setValue(GM_KEY, JSON.stringify(state)); } catch (_) { }
    }
    if (!isBgTab) render();
    return true;
  }

  // -------------------------- PAGE STYLES & WIDGET --------------------------
  function injectPageStyles() {
    if (document.getElementById('gmh-page-style')) return;
    const style = document.createElement('style');
    style.id = 'gmh-page-style';
    style.textContent = 'hallucination-disclaimer { display: none !important; }';
    (document.head || document.documentElement).appendChild(style);
  }

  const WIDGET_CSS = `
    :host {
      display: block;
      box-sizing: border-box;
      align-self: center;
      position: relative;
      z-index: 1;
      pointer-events: auto !important;
      margin: 8px auto 12px;
      max-width: 100%;
      font-family: var(--gem-sys-typography-type-scale--body-s-font-name, "Google Sans Flex"), "Google Sans", Roboto, system-ui, -apple-system, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .gmh-shell {
      --bg: var(--gem-sys-color--surface-container, #1e1f20);
      --divider: color-mix(in srgb, var(--gem-sys-color--outline-variant, #444746) 55%, transparent);
      --text: var(--gem-sys-color--on-surface, #e3e3e3);
      --muted: var(--gem-sys-color--on-surface-low, #9a9b9c);
      --track: color-mix(in srgb, var(--gem-sys-color--on-surface, #e3e3e3) 12%, transparent);
      --fill: var(--gem-sys-color--on-surface, #e3e3e3);
      --btn-hover: color-mix(in srgb, var(--gem-sys-color--on-surface, #e3e3e3) 8%, transparent);

      display: flex;
      align-items: center;
      background: var(--bg);
      border: none;
      box-shadow: 0 2px 8px -2px rgba(0, 0, 0, 0.16);
      border-radius: var(--gem-sys-shape--corner-full, 9999px);
      padding: 6px 10px 6px 14px;
      color: var(--text);
      gap: 10px;
      user-select: none;
    }
    .gmh-compact {
      display: flex;
      flex: 1 1 auto;
      align-items: center;
      gap: 12px;
      min-width: 0;
      font-size: 12px;
    }
    .gmh-compact-item {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex: 1 1 0;
    }
    .gmh-label {
      font-size: 12px;
      font-weight: 500;
      color: var(--text);
      white-space: nowrap;
      flex: 0 0 auto;
    }
    .gmh-compact-bar {
      flex: 1 1 24px;
      min-width: 24px;
      height: 5px;
      border-radius: var(--gem-sys-shape--corner-full, 9999px);
      background: var(--track);
      overflow: hidden;
    }
    .gmh-fill {
      height: 100%;
      border-radius: var(--gem-sys-shape--corner-full, 9999px);
      background: var(--fill);
      transition: width var(--gem-sys-motion--duration-medium4, 400ms) var(--gem-sys-motion--easing-standard, cubic-bezier(0.2, 0, 0, 1)), background 250ms ease;
    }
    .gmh-fill.warn {
      background: #ffe07c;
    }
    .gmh-fill.max {
      background: #ff4c45;
    }
    .gmh-pct {
      font-size: 12px;
      font-weight: 500;
      color: var(--text);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex: 0 0 auto;
    }
    .gmh-compact-reset {
      font-size: 11.5px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex: 0 0 auto;
    }
    .gmh-compact-sep {
      width: 1px;
      height: 14px;
      background: var(--divider);
      flex: 0 0 1px;
    }
    .gmh-loading {
      flex: 1 1 auto;
      font-size: 12px;
      color: var(--muted);
      display: flex;
      align-items: center;
    }
    .gmh-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      padding: 0;
      border: none;
      border-radius: var(--gem-sys-shape--corner-full, 9999px);
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      flex: 0 0 auto;
      transition: background 150ms ease, color 150ms ease;
    }
    .gmh-icon-btn:hover {
      background: var(--btn-hover);
      color: var(--text);
    }
    .gmh-refresh-glyph {
      display: inline-block;
      font-size: 15px;
      line-height: 1;
    }
    .gmh-icon-btn.spinning .gmh-refresh-glyph {
      animation: gmh-spin 0.85s linear infinite;
    }
    @keyframes gmh-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    @media (max-width: 580px) {
      .gmh-shell {
        border-radius: var(--gem-sys-shape--corner-large, 16px);
      }
      .gmh-compact {
        flex-wrap: wrap;
        row-gap: 4px;
      }
      .gmh-compact-sep {
        display: none;
      }
      .gmh-compact-item {
        flex: 1 1 200px;
      }
    }
  `;

  let hostEl = null;
  let contentEl = null;
  let btnRefresh = null;
  let currentInputContainer = null;
  let currentSizeRef = null;
  let resizeObs = null;
  let inputObs = null;
  let routeObs = null;
  let bootObs = null;
  let usageScrapeTimer = null;
  let wasGenerating = false;
  let lastAutoResetFetchAt = 0;

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function ensureWidgetBuilt() {
    if (hostEl) return;
    hostEl = document.createElement('div');
    hostEl.id = 'gmh-chat-usage';

    const root = hostEl.attachShadow ? hostEl.attachShadow({ mode: 'open' }) : hostEl;
    const styleNode = document.createElement('style');
    styleNode.textContent = WIDGET_CSS;
    root.appendChild(styleNode);

    const shell = el('div', 'gmh-shell');
    contentEl = el('div', 'gmh-compact');

    btnRefresh = el('button', 'gmh-icon-btn');
    btnRefresh.type = 'button';
    btnRefresh.title = tr('refreshTitle');
    btnRefresh.appendChild(el('span', 'gmh-refresh-glyph', '⟳'));
    btnRefresh.addEventListener('click', (e) => {
      e.stopPropagation();
      log('manual refresh');
      refreshUsage(true);
    });

    shell.append(contentEl, btnRefresh);
    root.appendChild(shell);
  }

  function findSizeRef(inputContainer) {
    return (
      inputContainer.querySelector('input-area-v2 fieldset, input-area-v2 .text-input-field, input-area-v2 .input-area-container') ||
      inputContainer.querySelector('input-area-v2, .input-area-container, fieldset, .text-input-field') ||
      inputContainer
    );
  }

  function syncWidth() {
    if (!hostEl || !currentSizeRef || !currentSizeRef.isConnected) return;
    const w = Math.round(currentSizeRef.getBoundingClientRect().width);
    hostEl.style.width = w >= 240 ? (w + 'px') : '100%';
  }

  function setRefreshing(on) {
    if (!btnRefresh) return;
    btnRefresh.classList.toggle('spinning', !!on);
    btnRefresh.style.opacity = on ? '0.6' : '';
  }

  function buildMetaTooltip() {
    const parts = [];
    if (state.updated) parts.push(state.updated);
    if (state.at) parts.push(tr('seen') + ' ' + fmtTime(state.at) + (state.source ? ' (' + state.source + ')' : ''));
    return parts.join(' · ');
  }

  function render() {
    if (!contentEl) return;
    const liveLang = detectLang();
    if (liveLang !== state.lang) state.lang = liveLang;

    if (btnRefresh) {
      btnRefresh.title = tr('refreshTitle') + (state.at ? ' (' + tr('seen') + ' ' + fmtTime(state.at) + ')' : '');
    }

    contentEl.textContent = '';

    if (state.cur == null) {
      contentEl.className = 'gmh-loading';
      contentEl.appendChild(el('span', null, tr('loading')));
      return;
    }

    const curPct = pctNum(state.cur) ?? 0;
    const weekPct = pctNum(state.week) ?? 0;
    const metaTitle = buildMetaTooltip();

    contentEl.className = 'gmh-compact';

    const mkItem = (label, rawPct, numPct, resetAtMs, resetStr) => {
      const item = el('div', 'gmh-compact-item');
      item.title = [label + ': ' + fmtUsedPct(rawPct), resetStr, metaTitle].filter(Boolean).join('\n');

      item.appendChild(el('span', 'gmh-label', label));

      const bar = el('div', 'gmh-compact-bar');
      const fill = el('div', 'gmh-fill' + (numPct >= 100 ? ' max' : numPct >= 80 ? ' warn' : ''));
      fill.style.width = numPct + '%';
      bar.appendChild(fill);
      item.appendChild(bar);

      item.appendChild(el('span', 'gmh-pct', fmtShortPct(rawPct)));

      const countdown = fmtCountdown(resetAtMs, resetStr);
      if (countdown) item.appendChild(el('span', 'gmh-compact-reset', countdown));
      return item;
    };

    contentEl.appendChild(mkItem(tr('session'), state.cur, curPct, state.curResetAt, state.curReset));
    if (state.week != null) {
      contentEl.appendChild(el('div', 'gmh-compact-sep'));
      contentEl.appendChild(mkItem(tr('weekly'), state.week, weekPct, state.weekResetAt, state.weekReset));
    }
  }

  // ----------- Silent fetch (/usage SSR) + background tab fallback ----------
  let activeBgTab = null;
  let bgTabTimer = null;
  let replayInFlight = false;
  let postSendTimer = null;
  let postSendFallbackTimer = null;

  function closeBgTab(why) {
    if (bgTabTimer) { clearTimeout(bgTabTimer); bgTabTimer = null; }
    if (activeBgTab) {
      try { if (typeof activeBgTab.close === 'function') activeBgTab.close(); } catch (_) { }
      activeBgTab = null;
      log('bg tab closed (' + (why || 'ok') + ')');
    }
    setRefreshing(false);
  }

  function applyRemoteState(incoming, srcLabel) {
    if (!incoming || !incoming.at || incoming.at <= (state.at || 0)) return false;
    const { collapsed: _c1, collapsedV2: _c2, plan: _p, lang: _l, zoom: _z, opacity: _o, pos: _pos, ...rest } = incoming;

    const inCurResetAt = Number.isFinite(rest.curResetAt) ? rest.curResetAt : parseResetTextToMs(rest.curReset);
    const inWeekResetAt = Number.isFinite(rest.weekResetAt) ? rest.weekResetAt : parseResetTextToMs(rest.weekReset);

    const keepCur = isWindowRegression(state.cur, rest.cur, state.curResetAt, inCurResetAt);
    const keepWeek = isWindowRegression(state.week, rest.week, state.weekResetAt, inWeekResetAt);
    if (keepCur && keepWeek) {
      log('remote sync ignored stale regression:', rest.cur, '/', rest.week);
      return false;
    }

    Object.assign(state, {
      ...rest,
      cur: keepCur ? state.cur : rest.cur,
      curReset: keepCur ? state.curReset : rest.curReset,
      curResetAt: keepCur ? state.curResetAt : inCurResetAt,
      week: keepWeek ? state.week : rest.week,
      weekReset: keepWeek ? state.weekReset : rest.weekReset,
      weekResetAt: keepWeek ? state.weekResetAt : inWeekResetAt,
      source: srcLabel || incoming.source || 'bg-tab',
      lang: detectLang(),
    });
    save();
    log('data updated (' + state.source + '):', state.cur, '/', state.week);
    render();
    return true;
  }

  function parsePoolsFromText(text) {
    if (!text) return false;
    const norm = text.indexOf('\\"') !== -1 ? text.replace(/\\"/g, '"') : text;
    if (norm.indexOf('GXU_FIVE_HOURLY') === -1 && norm.indexOf('GXU_WEEKLY') === -1) return false;

    const grabPool = (poolName) => {
      const marker = '"poolType":"' + poolName + '"';
      let idx = norm.indexOf(marker);
      if (idx === -1) idx = norm.indexOf(poolName);
      if (idx === -1) return null;
      let slice = norm.slice(idx, idx + 350);
      const nextPool = slice.indexOf('"poolType"', marker.length);
      if (nextPool !== -1) slice = slice.slice(0, nextPool);
      const pctM = /"percentageUsed"\s*:\s*([0-9.eE+-]+)/.exec(slice);
      const isoM = /"windowRefreshesAt"\s*:\s*"([^"]+)"/.exec(slice);
      if (!pctM) return null;
      const pctVal = Math.round(Math.max(0, Math.min(1, parseFloat(pctM[1]))) * 100);
      const iso = isoM ? isoM[1] : null;
      const ms = iso ? Date.parse(iso) : NaN;
      return { pct: pctVal + '%', iso, ms: Number.isFinite(ms) ? ms : null };
    };

    state.lang = detectLang();
    const curPool = grabPool('GXU_FIVE_HOURLY');
    const weekPool = grabPool('GXU_WEEKLY');
    if (!curPool && !weekPool) return false;

    const nextCur = curPool ? curPool.pct : state.cur;
    const nextCurReset = (curPool && curPool.iso && fmtResetIso(curPool.iso, false)) || state.curReset;
    const nextCurResetAt = (curPool && curPool.ms) || state.curResetAt;

    const nextWeek = weekPool ? weekPool.pct : state.week;
    const nextWeekReset = (weekPool && weekPool.iso && fmtResetIso(weekPool.iso, true)) || state.weekReset;
    const nextWeekResetAt = (weekPool && weekPool.ms) || state.weekResetAt;

    const keepCur = isWindowRegression(state.cur, nextCur, state.curResetAt, nextCurResetAt);
    const keepWeek = isWindowRegression(state.week, nextWeek, state.weekResetAt, nextWeekResetAt);

    Object.assign(state, {
      cur: keepCur ? state.cur : nextCur,
      curReset: keepCur ? state.curReset : nextCurReset,
      curResetAt: keepCur ? state.curResetAt : nextCurResetAt,
      week: keepWeek ? state.week : nextWeek,
      weekReset: keepWeek ? state.weekReset : nextWeekReset,
      weekResetAt: keepWeek ? state.weekResetAt : nextWeekResetAt,
      updated: state.lang === 'en' ? 'Updated just now' : 'Actualizado justo ahora',
      at: Date.now(),
      source: 'fetch',
    });
    save();
    if (typeof GM_setValue === 'function') {
      try { GM_setValue(GM_KEY, JSON.stringify(state)); } catch (_) { }
    }
    if (!isBgTab) render();
    log('data updated (fetch /usage):', state.cur, '/', state.week);
    return true;
  }

  async function fetchUsageHtml() {
    if (replayInFlight) return true;
    replayInFlight = true;
    try {
      const res = await fetch('/usage?_gmh=' + Date.now(), {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) {
        log('fetch /usage HTTP', res.status);
        return false;
      }
      const html = await res.text();
      if (parsePoolsFromText(html)) return true;
      log('fetch /usage ok but no GXU pools found in HTML');
      return false;
    } catch (e) {
      log('fetch /usage error:', e && e.message);
      return false;
    } finally {
      replayInFlight = false;
    }
  }

  function openBgTabFallback() {
    if (activeBgTab) return;
    if (typeof GM_openInTab !== 'function') {
      log('ERROR: missing @grant GM_openInTab');
      setRefreshing(false);
      return;
    }
    log('opening /usage in background tab (fallback)...');
    setRefreshing(true);
    try {
      activeBgTab = GM_openInTab('https://gemini.google.com/usage?' + BG_PARAM + '=1', {
        active: false,
        insert: false,
        setParent: true,
      });
    } catch (e) {
      log('bg tab error:', e && e.message);
      setRefreshing(false);
      return;
    }
    bgTabTimer = setTimeout(() => closeBgTab('timeout ' + BG_TTL_MS + 'ms'), BG_TTL_MS);
  }

  async function refreshUsage(manual, reason) {
    if (!isTop || isBgTab) return;
    if (location.pathname.startsWith('/usage')) { scrape(); return; }
    if (!manual && reason !== 'post-send' && reason !== 'reset') {
      const fresh = state.at && (Date.now() - state.at) < (REFRESH_MIN * 60 * 1000 - 10000);
      if (fresh) return;
    }

    setRefreshing(true);
    const ok = await fetchUsageHtml();
    if (ok) {
      setRefreshing(false);
      return;
    }
    if (reason === 'post-send' || reason === 'reset') {
      setRefreshing(false);
      return;
    }
    openBgTabFallback();
  }

  // -------------------------- SCOPED OBSERVERS ------------------------------
  const STOP_BTN_SEL = 'button[aria-label*="Stop" i], button[aria-label*="Detener" i], button[data-test-id="stop-button"], button.stop';
  const SEND_BTN_SEL = 'button[aria-label*="Send" i], button[aria-label*="Enviar" i], button.send-button, button[data-test-id="send-button"]';

  function isGenerating(scope) {
    const root = scope && scope.isConnected ? scope : document;
    return !!root.querySelector(STOP_BTN_SEL);
  }

  function clearPostSendTimers() {
    if (postSendTimer) { clearTimeout(postSendTimer); postSendTimer = null; }
    if (postSendFallbackTimer) { clearTimeout(postSendFallbackTimer); postSendFallbackTimer = null; }
  }

  function triggerPostSendFetch(reason) {
    clearPostSendTimers();
    postSendTimer = setTimeout(() => {
      postSendTimer = null;
      log('post-send (' + reason + '): refreshing quota silently');
      refreshUsage(false, 'post-send');
    }, POST_SEND_SETTLE_MS);
  }

  function schedulePostSendFallback() {
    if (!isTop || isBgTab || location.pathname.startsWith('/usage')) return;
    if (postSendFallbackTimer) clearTimeout(postSendFallbackTimer);
    postSendFallbackTimer = setTimeout(() => {
      postSendFallbackTimer = null;
      if (!wasGenerating && !isGenerating(currentInputContainer)) {
        triggerPostSendFetch('fallback 15s');
      }
    }, 15000);
  }

  function detachInputWatchers() {
    if (inputObs) { inputObs.disconnect(); inputObs = null; }
    if (resizeObs) { resizeObs.disconnect(); resizeObs = null; }
    currentInputContainer = null;
    currentSizeRef = null;
    wasGenerating = false;
  }

  function attachInputObserver(container) {
    if (inputObs) inputObs.disconnect();
    wasGenerating = isGenerating(container);
    let throttle = null;

    inputObs = new MutationObserver(() => {
      if (throttle) return;
      throttle = setTimeout(() => {
        throttle = null;
        if (!container.isConnected) {
          scheduleReconcile();
          return;
        }
        const gen = isGenerating(container);
        if (gen) {
          wasGenerating = true;
          if (postSendFallbackTimer) { clearTimeout(postSendFallbackTimer); postSendFallbackTimer = null; }
        } else if (wasGenerating) {
          wasGenerating = false;
          triggerPostSendFetch('response finished');
        }
      }, 150);
    });

    inputObs.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-label', 'class', 'disabled'],
    });
  }

  function attachRouteObservers() {
    if (routeObs) routeObs.disconnect();
    const targets = [
      document.querySelector('div.content-container'),
      document.querySelector('chat-window'),
      document.querySelector('div.chat-container'),
    ].filter(Boolean);

    if (!targets.length) return false;

    routeObs = new MutationObserver(() => scheduleReconcile());
    for (const t of targets) {
      routeObs.observe(t, { childList: true }); // direct children only: zero token-stream overhead
    }
    return true;
  }

  function syncUsageScrapeTimer() {
    const onUsage = location.pathname.startsWith('/usage');
    if (onUsage && !usageScrapeTimer) {
      scrape();
      usageScrapeTimer = setInterval(() => {
        if (location.pathname.startsWith('/usage')) scrape();
        else syncUsageScrapeTimer();
      }, SCRAPE_MS);
    } else if (!onUsage && usageScrapeTimer) {
      clearInterval(usageScrapeTimer);
      usageScrapeTimer = null;
    }
  }

  let reconcileQueued = false;
  function scheduleReconcile() {
    if (reconcileQueued) return;
    reconcileQueued = true;
    requestAnimationFrame(() => {
      reconcileQueued = false;
      reconcileMount();
    });
  }

  function reconcileMount() {
    if (!isTop || isBgTab) return;
    injectPageStyles();
    syncUsageScrapeTimer();

    if (location.pathname.startsWith('/usage')) {
      if (hostEl && hostEl.isConnected) hostEl.remove();
      detachInputWatchers();
      attachRouteObservers();
      return;
    }

    const inputContainer = document.querySelector('input-container');
    if (!inputContainer) {
      if (hostEl && hostEl.isConnected) hostEl.remove();
      detachInputWatchers();
      if (!attachRouteObservers() && !bootObs) {
        // Temporary bootstrap observer while Angular initializes the shell
        bootObs = new MutationObserver(() => {
          if (document.querySelector('input-container')) {
            bootObs.disconnect();
            bootObs = null;
            reconcileMount();
          }
        });
        bootObs.observe(document.body, { childList: true, subtree: true });
      }
      return;
    }

    if (bootObs) { bootObs.disconnect(); bootObs = null; }
    attachRouteObservers();
    ensureWidgetBuilt();

    const disclaimer = inputContainer.querySelector(':scope > hallucination-disclaimer');
    const needsInsert = !hostEl.isConnected ||
      hostEl.parentElement !== inputContainer ||
      (disclaimer && hostEl.nextElementSibling !== disclaimer);

    if (needsInsert) {
      if (disclaimer) inputContainer.insertBefore(hostEl, disclaimer);
      else inputContainer.appendChild(hostEl);
      log('mounted usage bar inside input-container');
    }

    if (currentInputContainer !== inputContainer) {
      currentInputContainer = inputContainer;
      attachInputObserver(inputContainer);
    }

    const sizeRef = findSizeRef(inputContainer);
    if (currentSizeRef !== sizeRef) {
      if (resizeObs) resizeObs.disconnect();
      currentSizeRef = sizeRef;
      if (typeof ResizeObserver === 'function') {
        resizeObs = new ResizeObserver(syncWidth);
        resizeObs.observe(currentSizeRef);
      }
    }

    syncWidth();
    render();
  }

  function installNavigationHooks() {
    const onNav = () => {
      scheduleReconcile();
      setTimeout(reconcileMount, 350);
    };

    window.addEventListener('popstate', onNav);
    for (const fn of ['pushState', 'replaceState']) {
      try {
        const orig = history[fn];
        if (typeof orig === 'function') {
          history[fn] = function (...args) {
            const ret = orig.apply(this, args);
            onNav();
            return ret;
          };
        }
      } catch (_) { }
    }

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      const t = e.target;
      if (!t) return;
      if (t.isContentEditable || t.tagName === 'TEXTAREA' || (t.closest && t.closest('rich-textarea'))) {
        schedulePostSendFallback();
      }
    }, true);

    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest && e.target.closest(SEND_BTN_SEL);
      if (btn && !btn.disabled) schedulePostSendFallback();
    }, true);
  }

  if (isTop && !isBgTab) {
    if (typeof GM_addValueChangeListener === 'function') {
      try {
        GM_addValueChangeListener(GM_KEY, (_name, _oldVal, newVal, remote) => {
          if (!remote || !newVal) return;
          try {
            const parsed = typeof newVal === 'string' ? JSON.parse(newVal) : newVal;
            if (applyRemoteState(parsed, 'bg-tab')) closeBgTab('data received');
          } catch (_) { }
        });
      } catch (_) { }
    }

    window.addEventListener('storage', (e) => {
      if (e.key !== LS_KEY || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue);
        if (applyRemoteState(parsed, parsed.source || 'tab')) closeBgTab('storage sync');
      } catch (_) { }
    });
  }

  // ------------------------------ BOOTSTRAP ---------------------------------
  if (isBgTab) {
    const runBgScrape = () => {
      let tries = 0;
      const t = setInterval(() => {
        tries++;
        if (scrape()) {
          clearInterval(t);
          setTimeout(() => { try { window.close(); } catch (_) { } }, 250);
        } else if (tries > 45) {
          clearInterval(t);
          try { window.close(); } catch (_) { }
        }
      }, 400);
    };
    if (document.body) runBgScrape();
    else window.addEventListener('DOMContentLoaded', runBgScrape, { once: true });
  } else if (isTop) {
    const startTop = () => {
      injectPageStyles();

      if (typeof GM_getValue === 'function') {
        try {
          const raw = GM_getValue(GM_KEY, null);
          if (raw) applyRemoteState(typeof raw === 'string' ? JSON.parse(raw) : raw);
        } catch (_) { }
      }

      reconcileMount();
      installNavigationHooks();

      setTimeout(() => {
        const missingTs = !Number.isFinite(state.curResetAt);
        const stale = !state.at || (Date.now() - state.at) > REFRESH_MIN * 60 * 1000;
        if (document.visibilityState === 'visible' && (stale || missingTs)) {
          refreshUsage(missingTs, 'startup');
        }
      }, FIRST_FETCH_MS);

      setInterval(() => {
        if (document.visibilityState !== 'visible' || state.cur == null) return;
        render();
        const now = Date.now();
        const resetPassed =
          (Number.isFinite(state.curResetAt) && state.curResetAt <= now) ||
          (Number.isFinite(state.weekResetAt) && state.weekResetAt <= now);
        if (resetPassed && (now - lastAutoResetFetchAt) > RESET_REFRESH_COOLDOWN_MS) {
          lastAutoResetFetchAt = now;
          refreshUsage(false, 'reset');
        }
      }, COUNTDOWN_TICK_MS);

      setInterval(() => {
        if (document.visibilityState === 'visible') refreshUsage(false, 'interval');
      }, REFRESH_MIN * 60 * 1000);

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          render();
          refreshUsage(false, 'visibility');
        }
      });
    };

    if (document.body) startTop();
    else window.addEventListener('DOMContentLoaded', startTop, { once: true });
  }

  try { window.__GMH_DEBUG = { get state() { return state; }, scrape, refreshUsage, reconcileMount }; } catch (_) { }
})();