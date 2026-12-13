/*
 * Job hunt dashboard — a private, single-page job application tracker.
 * All data lives in this browser's localStorage. Nothing is sent anywhere.
 */
(() => {
  'use strict';

  // ---------- Constants ----------
  const KEY = 'jobhunt.v1';
  const THEME_KEY = 'jobhunt.theme'; // 'light' | 'dark'; absent = follow the system
  const TREND_KEY = 'jobhunt.trend'; // '0' = the ⚠ rate warnings in the grid are switched off; absent = on
  const LANG_KEY = 'jobhunt.lang'; // 'en' | 'zh'; absent = pick from the browser's language
  const THEMES = ['auto', 'light', 'dark'];
  const P_CODES = ['P1', 'P2', 'P3', 'P4', 'P5'];
  const TREND_MIN = 3; // applications a block needs before its interview rate is compared with another block's
  const F_CODES = ['F0', 'F0.5', 'F1', 'F2', 'F3', 'F4'];
  const STATUSES = ['Waiting', 'Interviewing', 'Offer', 'Rejected', 'Withdrawn'];
  const CLOSED = new Set(['Offer', 'Rejected', 'Withdrawn']);
  const CSV_FIELDS = ['company', 'role', 'purpose', 'fit', 'block', 'applied', 'interview', 'status', 'outcome_date', 'days_to_outcome', 'notes', 'fitcheck'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const SVGNS = 'http://www.w3.org/2000/svg';

  // ---------- State ----------
  let apps = [];
  // Filter shared by the summary, chart and table: purpose, fit, outcome ('' = any) and a text search.
  let fltP = '', fltF = '', fltS = '', fltQ = '';
  let sortKey = 'applied';
  let sortDir = 1; // oldest first, so the newest application is at the bottom
  let pendingImport = null;
  let importInfo = null;
  // Notes sit inside the table when the table is wide enough for them; on narrower screens each
  // cell shows a short summary and the notes open in a popup dialog instead.
  const NOTES_INLINE_MIN = 1500; // px of table-card width
  let compactNotes = false;
  let notesDlg = null;
  let lang = detectLang();

  // ---------- Helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const k of kids) if (k !== null && k !== undefined) e.append(k);
    return e;
  }
  function s(tag, attrs) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
    return e;
  }
  // ---------- Language ----------
  // Strings live in i18n.js. t() fills {placeholders}; rich() does the same but bolds the chosen ones.
  const I18N = window.JOBHUNT_I18N || { en: {}, zh: {} };
  function detectLang() {
    try { const v = localStorage.getItem(LANG_KEY); if (v === 'en' || v === 'zh') return v; } catch (e) { /* ignore */ }
    return /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
  }
  function rawText(key, vars) {
    let v = (I18N[lang] || {})[key];
    if (v === undefined) v = (I18N.en || {})[key];
    if (v === undefined) return key;
    return typeof v === 'function' ? v(vars || {}) : v;
  }
  const t = (key, vars) => rawText(key, vars).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? vars[k] : m));
  function rich(key, vars, bold) {
    return rawText(key, vars).split(/(\{\w+\})/).map((part) => {
      const m = /^\{(\w+)\}$/.exec(part);
      if (!m || !vars || vars[m[1]] === undefined) return part;
      return bold.includes(m[1]) ? h('b', { text: String(vars[m[1]]) }) : String(vars[m[1]]);
    }).filter((p) => p !== '');
  }
  const purposeList = () => P_CODES.map((c) => [c, t('p.' + c), t('pd.' + c)]);
  const fitList = () => F_CODES.map((c) => [c, t('f.' + c)]);
  const statusList = () => STATUSES.map((x) => [x, t('st.' + x)]);

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const todayStr = () => ymd(new Date());
  const toDate = (str) => (str ? new Date(str + 'T00:00:00') : null);
  const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
  const fmtLong = (str) => {
    const d = toDate(str);
    if (!d) return '';
    return lang === 'zh' ? d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日' : d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear();
  };
  const tickLabel = (d, withDay, withYear) => (lang === 'zh'
    ? (withYear ? String(d.getFullYear()).slice(2) + '年' : '') + (d.getMonth() + 1) + '月' + (withDay ? d.getDate() + '日' : '')
    : (withDay ? d.getDate() + ' ' : '') + MON[d.getMonth()] + (withYear ? ' ' + String(d.getFullYear()).slice(2) : ''));
  const blockOf = (a) => a.purpose + '-' + a.fit;
  const purposeName = (p) => t('p.' + p);
  const fitName = (f) => t('f.' + f);
  const daysTo = (a) => (a.applied && a.outcome_date ? daysBetween(a.applied, a.outcome_date) : null);
  const interviewed = (a) => !!a.interview || a.status === 'Interviewing' || a.status === 'Offer';

  function strategy(p, f) {
    if (f === 'F0' && (p === 'P1' || p === 'P2' || p === 'P3')) return 'explain';
    if (p === 'P1' || p === 'P2') return 'allin';
    if (p === 'P3' && (f === 'F0.5' || f === 'F1' || f === 'F2')) return 'best';
    if (p === 'P5' && (f === 'F0' || f === 'F0.5' || f === 'F1')) return 'safety';
    return 'light';
  }

  function normDate(v) {
    if (v === null || v === undefined) return '';
    const t = String(v).trim();
    if (!t) return '';
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return valid(+m[1], +m[2], +m[3]);
    m = t.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (m) return valid(+m[1], +m[2], +m[3]);
    m = t.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/); // DD/MM/YYYY (day first)
    if (m) { let y = +m[3]; if (y < 100) y += 2000; return valid(y, +m[2], +m[1]); }
    const d = new Date(t);
    return isNaN(d) ? '' : ymd(d);
    function valid(y, mo, d) {
      const dt = new Date(y, mo - 1, d);
      return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? ymd(dt) : '';
    }
  }

  function normCode(v, list) {
    const t = String(v || '').trim().toUpperCase();
    if (!t) return '';
    const hit = list.find((c) => t === c.toUpperCase() || t.startsWith(c.toUpperCase() + ' ') || t.startsWith(c.toUpperCase() + '-') || t.startsWith(c.toUpperCase() + ':'));
    return hit || '';
  }

  function normStatus(v) {
    const t = String(v || '').trim().toLowerCase();
    if (!t) return '';
    const map = { waiting: 'Waiting', applied: 'Waiting', pending: 'Waiting', 'no response': 'Waiting', ghosted: 'Waiting',
      interviewing: 'Interviewing', interview: 'Interviewing', 'in progress': 'Interviewing',
      offer: 'Offer', offered: 'Offer', accepted: 'Offer',
      rejected: 'Rejected', reject: 'Rejected', declined: 'Rejected', unsuccessful: 'Rejected',
      withdrawn: 'Withdrawn', withdrew: 'Withdrawn' };
    return map[t] || STATUSES.find((x) => x.toLowerCase() === t) || '';
  }

  // Notes are a list of { date, text }. Older data (and plain CSV files) hold one string:
  // each line of it becomes a note, dated with the application date. A string that looks like
  // JSON (the CSV export format) is parsed first.
  function normNotes(v, fallback) {
    if (typeof v === 'string') {
      const s = v.trim();
      if (s[0] === '[') { try { v = JSON.parse(s); } catch (e) { /* plain text that starts with [ */ } }
    }
    if (typeof v === 'string') v = v.split(/\r?\n/);
    if (!Array.isArray(v)) return [];
    return v.map((n) => {
      if (typeof n === 'string') return { date: fallback, text: n };
      if (n && typeof n === 'object') return { date: normDate(n.date) || fallback, text: String(n.text === undefined || n.text === null ? '' : n.text) };
      return null;
    }).filter((n) => n && n.text.trim()).map((n) => ({ date: n.date, text: n.text.trim() }));
  }

  // The Fit check: a list of requirements from the job advert, each scored, plus a flag for "role is below my level".
  // Stored on the application as { items: [{ text, kind: 'must'|'nice', score: null|0|0.5|1, evidence }], over: bool }.
  function normFitcheck(v) {
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return null; } }
    if (!v || typeof v !== 'object' || !Array.isArray(v.items)) return null;
    const items = v.items.slice(0, 40).map((i) => {
      if (!i || typeof i !== 'object') return null;
      const text = String(i.text || '').trim().slice(0, 300);
      if (!text) return null;
      const sc = i.score === null || i.score === undefined || i.score === '' ? null : Number(i.score);
      return { text, kind: i.kind === 'nice' ? 'nice' : 'must', score: sc === 0 || sc === 0.5 || sc === 1 ? sc : null, evidence: String(i.evidence || '').trim().slice(0, 400) };
    }).filter(Boolean);
    const over = v.over === true;
    return items.length || over ? { items, over } : null;
  }

  // Quality order of the fit levels (F0 "overqualified" counts like F0.5 when comparing).
  const FIT_RANK = { F0: 0, 'F0.5': 0, F1: 1, F2: 2, F3: 3, F4: 4 };
  // Turn a Fit check into a suggested fit. Full marks need written evidence; a missing must-have caps the result.
  function computeFit(fc) {
    if (!fc || !fc.items.length) return null;
    let got = 0, total = 0, mustN = 0, missing = 0, unscored = 0;
    fc.items.forEach((i) => {
      const w = i.kind === 'must' ? 3 : 1;
      if (i.score === null) unscored++;
      const credit = i.score === 1 && !i.evidence ? 0.5 : (i.score || 0);
      got += w * credit; total += w;
      if (i.kind === 'must') { mustN++; if (credit === 0) missing++; }
    });
    const cov = total ? got / total : 0;
    let fit, why;
    if (missing >= 2) { fit = 'F4'; why = 'miss2'; }
    else if (cov < 0.5) { fit = 'F4'; why = 'low'; }
    else if (missing === 1) { fit = 'F3'; why = 'miss1'; }
    else if (cov >= 0.9) { fit = fc.over ? 'F0' : 'F0.5'; why = fc.over ? 'over' : 'c90'; }
    else if (cov >= 0.8) { fit = 'F1'; why = 'c80'; }
    else if (cov >= 0.65) { fit = 'F2'; why = 'c65'; }
    else { fit = 'F3'; why = 'c50'; }
    return { fit, why, cov, missing, mustN, unscored };
  }
  const fitGap = (a, res) => (!res ? 0 : Math.sign(FIT_RANK[res.fit] - FIT_RANK[a.fit])); // > 0: rated higher than the checklist supports

  function normalize(r) {
    if (!r || typeof r !== 'object') return null;
    let purpose = normCode(r.purpose, P_CODES);
    let fit = normCode(r.fit, F_CODES);
    if ((!purpose || !fit) && r.block) {
      const m = String(r.block).trim().toUpperCase().match(/^(P\d)\s*-\s*(F[\d.]+)/);
      if (m) { purpose = purpose || normCode(m[1], P_CODES); fit = fit || normCode(m[2], F_CODES); }
    }
    const a = {
      id: typeof r.id === 'string' && r.id ? r.id : uid(),
      company: String(r.company || '').trim(),
      role: String(r.role || '').trim(),
      purpose: purpose || 'P3',
      fit: fit || 'F1',
      applied: normDate(r.applied),
      interview: normDate(r.interview),
      status: normStatus(r.status),
      outcome_date: normDate(r.outcome_date),
      notes: [],
      fitcheck: normFitcheck(r.fitcheck),
    };
    a.notes = normNotes(r.notes, a.applied || todayStr());
    if (!a.status) a.status = a.outcome_date ? 'Rejected' : a.interview ? 'Interviewing' : 'Waiting';
    return a;
  }

  // ---------- Theme ----------
  function readTheme() {
    try { const t = localStorage.getItem(THEME_KEY); return t === 'light' || t === 'dark' ? t : 'auto'; } catch (e) { return 'auto'; }
  }
  function applyTheme(mode) {
    if (mode === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', mode);
    const b = $('#btn-theme');
    const label = t('theme.' + mode);
    b.textContent = label;
    b.title = t('theme.title', { mode: label.split(/[:：]\s*/).pop() });
  }

  // ---------- Storage ----------
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (Array.isArray(d.apps)) { apps = d.apps.map(normalize).filter(Boolean); return; }
      }
    } catch (e) { console.warn('Could not read saved data', e); }
    apps = [];
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ version: 1, saved: new Date().toISOString(), apps }));
    } catch (e) {
      toast(t('save.error'));
    }
  }

  let toastTimer = 0;
  function toast(msg, undo) {
    const box = $('#toast');
    box.replaceChildren(msg);
    if (undo) {
      box.append(h('button', { type: 'button', class: 'toast-undo', text: t('act.undo'), onclick: () => { box.hidden = true; undo(); } }));
    }
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, undo ? 7000 : 3200);
  }

  // ---------- Derived numbers ----------
  function stats(list) {
    const n = list.length;
    const iv = list.filter(interviewed).length;
    const offers = list.filter((a) => a.status === 'Offer').length;
    const rejected = list.filter((a) => a.status === 'Rejected').length;
    const open = list.filter((a) => !CLOSED.has(a.status)).length;
    const days = list.map(daysTo).filter((d) => d !== null && d >= 0).sort((x, y) => x - y);
    const median = days.length ? (days.length % 2 ? days[(days.length - 1) / 2] : Math.round((days[days.length / 2 - 1] + days[days.length / 2]) / 2)) : null;
    return { n, iv, rate: n ? Math.round((iv / n) * 100) : 0, offers, rejected, open, median };
  }
  const isFiltered = () => !!(fltP || fltF || fltS || fltQ);
  const clearFilter = () => { fltP = ''; fltF = ''; fltS = ''; fltQ = ''; };
  const matches = (a) => (!fltP || a.purpose === fltP) && (!fltF || a.fit === fltF) && (!fltS || a.status === fltS)
    && (!fltQ || (a.company + ' ' + a.role + ' ' + a.notes.map((n) => n.text).join(' ')).toLowerCase().includes(fltQ));
  const visible = () => (isFiltered() ? apps.filter(matches) : apps);
  // Pick one block (purpose and fit together); picking the block that is already chosen clears the filter.
  function toggleBlock(p, f) { if (fltP === p && fltF === f) { fltP = ''; fltF = ''; } else { fltP = p; fltF = f; } renderAll(); }

  // ---------- Render: headline ----------
  function renderTop() {
    const st = stats(apps);
    const fillTiles = (root, s2) => {
      const set = (k, v) => { const e = root.querySelector('[data-k="' + k + '"]'); if (e) e.textContent = v; };
      set('apps', s2.n);
      set('rate', s2.n ? s2.rate + '%' : '—');
      set('offers', s2.offers);
      set('rejected', s2.rejected);
      set('open', s2.open);
      set('median', s2.median === null ? '—' : s2.median);
    };
    // The summary tiles follow the purpose / fit filter; with no filter they cover every application.
    fillTiles($('#kpis'), stats(visible()));
    $('#filtered-head').textContent = isFiltered() ? t('summary.for', { what: filterWhat() }) : t('summary.all');

    const tk = $('#takeaway');
    tk.replaceChildren();
    if (!st.n) {
      tk.append(t('take.none'));
      return;
    }
    tk.append(...rich('take.main', { n: st.n, iv: st.iv, rate: st.rate + '%', off: st.offers, open: st.open }, ['n', 'iv', 'rate', 'off', 'open']));
    const counts = {};
    apps.forEach((a) => { counts[blockOf(a)] = (counts[blockOf(a)] || 0) + 1; });
    const top = Object.entries(counts).sort((x, y) => y[1] - x[1])[0];
    if (top) tk.append(...rich('take.busiest', { blk: top[0], cnt: top[1] }, ['blk']));
  }

  // ---------- Render: matrix ----------
  const trendOn = () => { try { return localStorage.getItem(TREND_KEY) !== '0'; } catch (e) { return true; } };
  function renderMatrix() {
    const box = $('#matrix');
    const showWarn = trendOn();
    $('#btn-trend').setAttribute('aria-checked', showWarn ? 'true' : 'false');
    $('#matrix-card .trend-note').hidden = !showWarn;
    // Per-block counts, plus the same four numbers summed for each row, each column and the whole grid.
    const blank = () => ({ n: 0, iv: 0, off: 0, rej: 0, open: 0 });
    const agg = {}, rowSum = {}, colSum = {}, all = blank();
    const bump = (r, a) => { r.n++; if (interviewed(a)) r.iv++; if (a.status === 'Offer') r.off++; if (a.status === 'Rejected') r.rej++; if (!CLOSED.has(a.status)) r.open++; };
    apps.forEach((a) => {
      const k = blockOf(a);
      bump(agg[k] || (agg[k] = blank()), a);
      bump(rowSum[a.purpose] || (rowSum[a.purpose] = blank()), a);
      bump(colSum[a.fit] || (colSum[a.fit] = blank()), a);
      bump(all, a);
    });
    // Interview and offer rates (shown only when above 0), and a warning where the interview rate breaks the
    // expected pattern: it should fall from F0 to F4 and from P5 to P1. A block is flagged when its rate is
    // higher than the nearest block before it in that direction; both need TREND_MIN applications, so one
    // lucky reply from two applications does not raise a flag.
    const pct = (x, n) => (x && n ? (Math.round((x / n) * 100) || '<1') : 0);
    const rateSpans = (r) => {
      const out = [];
      const ri = pct(r.iv, r.n), ro = pct(r.off, r.n);
      if (ri) out.push(h('span', { text: t('matrix.rateInt', { p: ri }) }));
      if (ro) out.push(h('span', { text: t('matrix.rateOff', { p: ro }) }));
      return out;
    };
    const ratio = (r) => r.iv / r.n;
    const warns = {}; // key -> [messages]
    const flagSeq = (items, msgKey) => { // items: [{key, label, r}] in the order the rate should fall
      if (!showWarn) return;
      let prev = null;
      items.forEach((it) => {
        if (it.r.n < TREND_MIN) return;
        if (prev && ratio(it.r) > ratio(prev.r)) {
          (warns[it.key] || (warns[it.key] = [])).push(t(msgKey, { here: it.label, rate: pct(it.r.iv, it.r.n), vs: prev.label, vsRate: pct(prev.r.iv, prev.r.n) }));
        }
        prev = it;
      });
    };
    const rev = (arr) => arr.slice().reverse();
    P_CODES.forEach((p) => flagSeq(F_CODES.map((f) => ({ key: p + '-' + f, label: p + '-' + f, r: agg[p + '-' + f] || blank() })), 'matrix.warnFit'));
    F_CODES.forEach((f) => flagSeq(rev(P_CODES).map((p) => ({ key: p + '-' + f, label: p + '-' + f, r: agg[p + '-' + f] || blank() })), 'matrix.warnPurpose'));
    flagSeq(F_CODES.map((f) => ({ key: 'col:' + f, label: f, r: colSum[f] || blank() })), 'matrix.warnFit');
    flagSeq(rev(P_CODES).map((p) => ({ key: 'row:' + p, label: p, r: rowSum[p] || blank() })), 'matrix.warnPurpose');
    const warnMark = (c, key) => {
      const w = warns[key];
      if (!w) return;
      c.classList.add('trend');
      c.title = w.join('\n');
      c.setAttribute('aria-label', c.getAttribute('aria-label') + '. ' + w.join(' '));
      const rs = c.querySelector('.rates');
      if (rs) rs.prepend(h('span', { class: 'wm', text: '⚠' }));
    };
    const totalCell = (label, r, key) => {
      // green while something is still open (or an offer is in hand); red when everything is closed with no offer
      const mood = !r.n ? '' : r.open > 0 || r.off > 0 ? ' alive' : ' dead';
      const c = h('div', { class: 'cell tot' + (r.n ? '' : ' zero') + mood, role: 'gridcell',
        'aria-label': t('matrix.totAria', { k: label, n: r.n, iv: r.iv, off: r.off, rej: r.rej, open: r.open }) },
        h('span', { class: 'n', text: String(r.n) }));
      if (r.n) c.append(h('span', { class: 's tots' }, ...t('matrix.totSub', { iv: r.iv, off: r.off, rej: r.rej, open: r.open }).split(' · ').map((x, i, arr) => h('span', { class: i === arr.length - 1 ? 'open' : null, text: x }))));
      const rs = rateSpans(r);
      if (rs.length || (key && warns[key])) c.append(h('span', { class: 's tots rates' }, ...rs));
      if (key) warnMark(c, key);
      return c;
    };
    const g = h('div', { class: 'grid', role: 'grid', 'aria-label': t('matrix.aria') });
    g.append(h('div', { class: 'hd', text: t('matrix.corner') }));
    fitList().forEach(([f, name]) => g.append(h('div', { class: 'hd' }, h('b', { text: f }), name)));
    g.append(h('div', { class: 'hd' }, h('b', { text: t('matrix.total') })));
    purposeList().forEach(([p, name, desc]) => {
      g.append(h('div', { class: 'rl', title: desc }, h('b', { text: name }), p));
      F_CODES.forEach((f) => {
        const k = p + '-' + f;
        const r = agg[k] || { n: 0, iv: 0, off: 0 };
        const on = fltP === p && fltF === f;
        const toggle = () => toggleBlock(p, f);
        const c = h('div', {
          class: 'cell s-' + strategy(p, f) + (r.n ? '' : ' zero') + (on ? ' sel' : ''),
          role: 'button', tabindex: '0', 'aria-pressed': on ? 'true' : 'false',
          'aria-label': t('matrix.cellAria', { k, n: r.n, iv: r.iv, off: r.off }),
          onclick: toggle,
          onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } },
        }, h('span', { class: 'n', text: String(r.n) }));
        if (r.n) c.append(h('span', { class: 's', text: t('matrix.cellSub', { iv: r.iv, off: r.off }) }));
        const rs = rateSpans(r);
        if (rs.length || warns[k]) c.append(h('span', { class: 's rates' }, ...rs));
        warnMark(c, k);
        g.append(c);
      });
      g.append(totalCell(t('matrix.totalOf', { k: p }), rowSum[p] || blank(), 'row:' + p));
    });
    g.append(h('div', { class: 'rl' }, h('b', { text: t('matrix.total') })));
    F_CODES.forEach((f) => g.append(totalCell(t('matrix.totalOf', { k: f }), colSum[f] || blank(), 'col:' + f)));
    g.append(totalCell(t('matrix.total'), all));
    box.replaceChildren(g);
  }

  // ---------- Render: timeline ----------
  const timelineRows = () => visible().filter((a) => a.applied).slice()
    .sort((x, y) => (x.applied < y.applied ? -1 : x.applied > y.applied ? 1 : x.company.localeCompare(y.company)));

  // renderTimeline() draws the on-screen chart. The PDF report calls it with options: box (where to draw),
  // width (px to fit into), fit (squeeze the date range into that width), static (no tooltips or clicks),
  // rows (only these rows, for one page of a long chart) and rowH (row height).
  function renderTimeline(opt) {
    const o = opt && typeof opt === 'object' ? opt : {};
    const box = o.box || $('#timeline');
    const oldScroll = box.querySelector('.tl-scroll');
    const keepScroll = oldScroll ? oldScroll.scrollLeft : 0;
    // Measure first and swap the new content in with a single replaceChildren() at the end.
    // Emptying the box and then measuring it forces a layout while the page is shorter, which
    // clamps the scroll position and makes the page jump when a table cell is edited.
    const allRows = timelineRows();
    const rows = o.rows || allRows;
    if (!allRows.length) {
      box.replaceChildren(h('div', { class: 'empty', text: isFiltered() ? t('tl.emptyFiltered') : t('tl.empty') }));
      return;
    }
    const W = o.width || Math.max(300, box.clientWidth || 700);
    const rowH = o.rowH || 15, top = 26, bottom = 8;
    const H = top + rows.length * rowH + bottom;
    const charW = 6.4;
    const maxChars = Math.max(...allRows.map((r) => (r.company || t('tl.noName')).length));
    const mkW = 50; // width of the block marker (P1-F1) shown right of each name
    const left = Math.round(Math.min(maxChars * charW + 14 + mkW + 6, W * 0.4));
    const labelMax = Math.max(4, Math.floor((left - mkW - 18) / charW));
    const PX_PER_DAY = 8; // below this the chart scrolls sideways instead of squeezing

    const today = todayStr();
    const dates = [];
    allRows.forEach((r) => { dates.push(r.applied); if (r.interview) dates.push(r.interview); if (r.outcome_date) dates.push(r.outcome_date); });
    dates.push(today);
    dates.sort();
    const t0 = toDate(dates[0]).getTime();
    let t1 = toDate(dates[dates.length - 1]).getTime();
    if (t1 <= t0) t1 = t0 + 864e5;
    const spanDays = (t1 - t0) / 864e5;
    // The company labels sit in their own sticky column; the chart fills the rest of the width
    // and grows past it (scrolling sideways) when the date range is long.
    const CW = o.fit ? W - left : Math.max(W - left, Math.ceil(spanDays * PX_PER_DAY) + 48);
    const x0 = 24, x1 = CW - 14;
    const x = (str) => x0 + ((toDate(str).getTime() - t0) / (t1 - t0)) * (x1 - x0);

    const svg = s('svg', { class: 'tl-chart', width: CW, height: H, viewBox: '0 0 ' + CW + ' ' + H, role: 'img', 'aria-label': t('tl.aria', { n: rows.length }) });
    const labels = s('svg', { class: 'tl-labels', width: left, height: H, viewBox: '0 0 ' + left + ' ' + H, 'aria-hidden': 'true' });

    // ticks
    const want = Math.max(2, Math.floor((x1 - x0) / 90));
    const ticks = [];
    const steps = [1, 2, 7, 14];
    const step = steps.find((st) => spanDays / st <= want);
    if (step) {
      for (let t = t0; t <= t1; t += step * 864e5) ticks.push(ymd(new Date(t)));
    } else {
      const monthsSpan = spanDays / 30.4;
      const mStep = [1, 2, 3, 6, 12].find((m) => monthsSpan / m <= want) || 12;
      const d0 = new Date(t0);
      let d = new Date(d0.getFullYear(), d0.getMonth() + 1, 1);
      while (d.getTime() <= t1) { if (d.getMonth() % mStep === 0 || mStep === 1) ticks.push(ymd(d)); d = new Date(d.getFullYear(), d.getMonth() + 1, 1); }
    }
    const withYear = spanDays > 300;
    ticks.forEach((tk) => {
      const tx = x(tk);
      svg.append(s('line', { class: 'gridline', x1: tx, x2: tx, y1: top - 6, y2: H - bottom }));
      const d = toDate(tk);
      const label = s('text', { x: tx, y: top - 12, 'text-anchor': 'middle', class: 'tick' });
      label.textContent = tickLabel(d, !!step, withYear);
      svg.append(label);
    });
    // today marker
    const tt = x(today);
    svg.append(s('line', { x1: tt, x2: tt, y1: top - 6, y2: H - bottom, stroke: 'currentColor', 'stroke-opacity': '0.25', 'stroke-dasharray': '2 3' }));

    const tip = h('div', { class: 'tip', hidden: true });
    rows.forEach((r, i) => {
      const y = top + i * rowH + rowH / 2;
      const g = s('g', {});
      const gl = s('g', {});
      const name = r.company || t('tl.noName');
      const lab = s('text', { x: left - mkW - 12, y, dy: '0.35em', 'text-anchor': 'end' });
      lab.textContent = name.length > labelMax ? name.slice(0, labelMax - 1) + '…' : name;
      gl.append(lab);
      const closed = CLOSED.has(r.status) && r.outcome_date;
      const endStr = closed ? r.outcome_date : today;
      const xa = x(r.applied), xe = Math.max(xa, x(endStr));
      g.append(s('line', { class: 'bar ' + (closed ? 'c-' + r.status : 'open'), x1: xa, x2: xe, y1: y, y2: y }));
      g.append(s('circle', { class: 'start', cx: xa, cy: y, r: 3 }));
      if (r.interview) g.append(s('circle', { class: 'ivdot', cx: x(r.interview), cy: y, r: 3.5 }));
      if (closed || r.status === 'Interviewing') g.append(s('rect', { class: 'end c-' + r.status, x: xe - 4, y: y - 4, width: 8, height: 8, rx: 2 }));
      const show = (ev) => {
        tip.replaceChildren(...[
          h('div', { text: name + (r.role ? ' — ' + r.role : '') + ' · ' + blockOf(r) }),
          h('div', { class: 'm', text: t('tl.applied', { d: fmtLong(r.applied) }) }),
          r.interview ? h('div', { class: 'm', text: t('tl.interview', { d: fmtLong(r.interview) }) }) : null,
          h('div', { class: 'm', text: closed ? t('tl.closed', { status: t('st.' + r.status), d: fmtLong(r.outcome_date), days: daysTo(r) }) : t('tl.open', { status: t('st.' + r.status) }) }),
          ev.currentTarget.classList.contains('lab-hit') ? h('div', { class: 'm hint', text: t(hasFinalOutcome(r) ? 'tl.hintNameDone' : 'tl.hintName') }) : null,
          ev.currentTarget.classList.contains('mk') ? h('div', { class: 'm hint', text: t('tl.hintMarker', { b: blockOf(r) }) }) : null,
        ].filter(Boolean)); // replaceChildren(null) would insert the text "null"
        tip.hidden = false;
        const rect = box.getBoundingClientRect();
        const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
        const tw = tip.offsetWidth, th = tip.offsetHeight;
        tip.style.left = Math.max(0, Math.min(mx + 12, box.clientWidth - tw)) + 'px';
        tip.style.top = Math.max(0, my - th - 10) + 'px';
      };
      if (!o.static) [[g, CW, false], [gl, left, true]].forEach(([grp, w, isLabel]) => {
        const hit = s('rect', { class: isLabel ? 'hit lab-hit' : 'hit', x: 0, y: y - rowH / 2, width: w, height: rowH });
        hit.addEventListener('pointerenter', show);
        hit.addEventListener('pointermove', show);
        hit.addEventListener('pointerleave', () => { tip.hidden = true; });
        // Clicking a company name marks it today: plain = offer, Ctrl = rejected, Alt = interview received.
        if (isLabel) hit.addEventListener('click', (ev) => markToday(r, ev));
        grp.append(hit);
      });
      // Block marker: click it to filter the chart and table to that block.
      const mk = s('g', { class: 'mk s-' + strategy(r.purpose, r.fit) });
      mk.append(s('rect', { x: left - mkW - 4, y: y - 6, width: mkW - 2, height: 12, rx: 6 }));
      const mkText = s('text', { x: left - mkW / 2 - 5, y, dy: '0.35em', 'text-anchor': 'middle' });
      mkText.textContent = blockOf(r);
      mk.append(mkText);
      if (!o.static) {
        mk.addEventListener('pointerenter', show);
        mk.addEventListener('pointermove', show);
        mk.addEventListener('pointerleave', () => { tip.hidden = true; });
        // The badge sits right next to the name, so a Ctrl/Cmd/Alt-click that lands on it still marks the
        // application (same as clicking the name); only a plain click filters by block.
        mk.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (ev.ctrlKey || ev.metaKey || ev.altKey) markToday(r, ev); else toggleBlock(r.purpose, r.fit);
        });
      }
      gl.append(mk);
      svg.append(g);
      labels.append(gl);
    });
    const inner = h('div', { class: 'tl-in' }, labels, svg);
    if (o.static) { box.replaceChildren(inner); return; }
    const scroller = h('div', { class: 'tl-scroll' }, inner);
    box.replaceChildren(scroller, tip);
    scroller.scrollLeft = keepScroll;
  }

  // ---------- Render: table ----------
  const COLS = [
    ['company', 'col.company'], ['role', 'col.role'], ['purpose', 'col.purpose'], ['fit', 'col.fit'], ['block', 'col.block'],
    ['applied', 'col.applied'], ['interview', 'col.interview'], ['status', 'col.outcome'], ['outcome_date', 'col.outcomeDate'],
    ['days', 'col.days'], ['notes', 'col.notes'], ['_del', ''],
  ];

  function renderHead() {
    const tr = $('#thead-row');
    tr.replaceChildren();
    COLS.forEach(([k, labelKey]) => {
      if (k === '_del') { tr.append(h('th', { class: 'static', 'aria-label': t('row.delete') })); return; }
      const btn = h('button', {
        type: 'button', text: t(labelKey),
        'aria-sort': sortKey === k ? (sortDir > 0 ? 'ascending' : 'descending') : null,
        onclick: () => {
          if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'applied' || k === 'outcome_date' || k === 'interview' ? -1 : 1; }
          renderHead(); renderTable();
        },
      });
      tr.append(h('th', null, btn));
    });
  }

  function sortValue(a, k) {
    if (k === 'block') return P_CODES.indexOf(a.purpose) * 10 + F_CODES.indexOf(a.fit);
    if (k === 'purpose') return P_CODES.indexOf(a.purpose);
    if (k === 'fit') return F_CODES.indexOf(a.fit);
    if (k === 'days') { const d = daysTo(a); return d === null ? Infinity : d; }
    if (k === 'status') return STATUSES.indexOf(a.status);
    if (k === 'notes') return a.notes.reduce((m, n) => (n.date > m ? n.date : m), ''); // newest note first
    return (a[k] || '').toString().toLowerCase();
  }

  function filterWhat() {
    const parts = [];
    if (fltP && fltF) parts.push(t('fw.block', { p: fltP, f: fltF, pn: purposeName(fltP), fn: fitName(fltF) }));
    else if (fltP) parts.push(t('fw.purpose', { p: fltP, pn: purposeName(fltP) }));
    else if (fltF) parts.push(t('fw.fit', { f: fltF, fn: fitName(fltF) }));
    if (fltS) parts.push(t('fw.outcome', { s: t('st.' + fltS) }));
    if (fltQ) parts.push(t('fw.search', { q: fltQ }));
    return parts.join(t('fw.join'));
  }

  // The filter bar appears twice (above the chart and above the table); both copies share one state.
  function buildFilterBar() {
    const opts = (sel, list) => list.forEach(([v, tx]) => sel.append(h('option', { value: v, text: tx })));
    const q = h('input', { type: 'search', class: 'f-q', placeholder: t('fb.placeholder'), 'aria-label': t('fb.searchAria') });
    const p = h('select', { class: 'f-p' }); opts(p, [['', t('fb.allPurposes')]].concat(purposeList().map(([c, n]) => [c, c + ' ' + n])));
    const f = h('select', { class: 'f-f' }); opts(f, [['', t('fb.allFits')]].concat(fitList().map(([c, n]) => [c, c + ' ' + n])));
    const s = h('select', { class: 'f-s' }); opts(s, [['', t('fb.allOutcomes')]].concat(statusList()));
    q.addEventListener('input', () => { fltQ = q.value.trim().toLowerCase(); renderAll(); });
    p.addEventListener('change', () => { fltP = p.value; renderAll(); });
    f.addEventListener('change', () => { fltF = f.value; renderAll(); });
    s.addEventListener('change', () => { fltS = s.value; renderAll(); });
    return [
      h('label', null, t('fb.search') + ' ', q), h('label', null, t('fb.purpose') + ' ', p), h('label', null, t('fb.fit') + ' ', f), h('label', null, t('fb.outcome') + ' ', s),
      h('button', { type: 'button', class: 'btn ghost f-clear', text: t('fb.showAll'), hidden: true, onclick: () => { clearFilter(); renderAll(); } }),
      h('span', { class: 'f-note' }),
    ];
  }

  const wantCompactNotes = () => $('#table-card').clientWidth < NOTES_INLINE_MIN;
  // The applications that match the filter, in the table's current sort order (the PDF uses it too).
  function tableRows() {
    return visible().slice().sort((a, b) => {
      const va = sortValue(a, sortKey), vb = sortValue(b, sortKey);
      if (va === vb) return 0;
      if (va === '' ) return 1;
      if (vb === '') return -1;
      return va < vb ? -sortDir : sortDir;
    });
  }

  function renderTable() {
    const tb = $('#tbody');
    compactNotes = wantCompactNotes();
    $('#apps-table').classList.toggle('compact-notes', compactNotes);
    tb.replaceChildren();
    const rows = tableRows();
    if (!rows.length) {
      tb.append(h('tr', null, h('td', { class: 'empty-row', colspan: COLS.length, text: apps.length ? t('tbl.noMatch') : t('tbl.empty') })));
      return;
    }
    rows.forEach((a) => tb.append(rowFor(a)));
  }

  function rowFor(a) {
    const tr = h('tr', { 'data-id': a.id });
    const blockCell = h('td', { class: 'c-block' });
    const daysCell = h('td', { class: 'c-days' });
    const statusSw = h('i', { class: 'sw st-' + a.status, 'aria-hidden': 'true' });
    const outInput = h('input', { type: 'date', value: a.outcome_date, 'aria-label': t('row.outcomeDate') });
    const statusSel = select(statusList(), a.status, t('col.outcome'));

    const refreshDerived = () => {
      blockCell.replaceChildren(h('span', { class: 'chip s-' + strategy(a.purpose, a.fit), text: blockOf(a) }));
      const d = daysTo(a);
      daysCell.textContent = d === null ? '' : String(d);
      statusSw.className = 'sw st-' + a.status;
      fitBtnUpdate(fcBtn, a);
    };

    const commit = (field, value) => {
      a[field] = value;
      if (field === 'status' && CLOSED.has(value) && !a.outcome_date) { a.outcome_date = todayStr(); outInput.value = a.outcome_date; }
      if (field === 'interview' && value && a.status === 'Waiting') { a.status = 'Interviewing'; statusSel.value = 'Interviewing'; }
      save();
      refreshDerived();
      renderTop(); renderMatrix(); renderTimeline(); renderCalib();
    };

    const text = (field, label) => h('input', { type: 'text', value: a[field], 'aria-label': label, placeholder: field === 'company' ? t('col.company') : '',
      onchange: (e) => commit(field, e.target.value.trim()) });
    const date = (field, label) => h('input', { type: 'date', value: a[field], 'aria-label': label,
      onchange: (e) => commit(field, normDate(e.target.value)) });

    const pSel = select(purposeList().map(([c, n]) => [c, c + ' ' + n]), a.purpose, t('col.purpose'));
    pSel.addEventListener('change', (e) => commit('purpose', e.target.value));
    const fSel = select(fitList().map(([c, n]) => [c, c + ' ' + n]), a.fit, t('col.fit'));
    fSel.addEventListener('change', (e) => commit('fit', e.target.value));
    const fcBtn = h('button', { type: 'button', class: 'fc-btn', onclick: () => openFitDialog(a) });
    fitBtnUpdate(fcBtn, a);
    statusSel.addEventListener('change', (e) => commit('status', e.target.value));
    outInput.addEventListener('change', (e) => commit('outcome_date', normDate(e.target.value)));

    const notesCell = h('td', { class: 'c-notes' });
    const drawNotes = (focusNew) => {
      if (compactNotes) { notesCell.replaceChildren(notesSummary(a)); return; }
      const { box, add } = notesEditor(a);
      notesCell.replaceChildren(box);
      requestAnimationFrame(() => box.querySelectorAll('textarea').forEach(autosize));
      if (focusNew) add.focus();
    };
    notesCell._draw = drawNotes;

    tr.append(
      h('td', { class: 'c-company' }, text('company', t('col.company'))),
      h('td', { class: 'c-role' }, text('role', t('col.role'))),
      h('td', { class: 'c-purpose' }, pSel),
      h('td', { class: 'c-fit' }, h('span', { class: 'fit-wrap' }, fSel, fcBtn)),
      blockCell,
      h('td', { class: 'c-date' }, date('applied', t('row.appliedDate'))),
      h('td', { class: 'c-date' }, date('interview', t('row.interviewDate'))),
      h('td', { class: 'c-status' }, h('span', { class: 'status-wrap' }, statusSw, statusSel)),
      h('td', { class: 'c-date' }, outInput),
      daysCell,
      notesCell,
      h('td', null, h('button', { type: 'button', class: 'del', 'aria-label': t('row.deleteNamed', { name: a.company || t('row.application') }), title: t('row.delete'),
        text: '×', onclick: () => removeApp(a) })),
    );
    refreshDerived();
    drawNotes();
    return tr;
  }

  // A note: a textarea that grows with its text. Enter saves it, Shift+Enter starts a new line inside it.
  function autosize(ta) {
    ta.style.height = 'auto';
    if (ta.value) ta.style.height = (ta.scrollHeight + 2) + 'px';
  }
  function noteArea(value, label, placeholder) {
    const ta = h('textarea', { class: 'note-text', rows: '1', 'aria-label': label, placeholder: placeholder || '' });
    ta.value = value;
    ta.addEventListener('input', () => autosize(ta));
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && value !== '') { e.preventDefault(); ta.blur(); } });
    return ta;
  }
  const noteDate = (str) => { const d = toDate(str); return d ? tickLabel(d, true, d.getFullYear() !== new Date().getFullYear()) : ''; };

  // Redraw one application's notes wherever they are showing (its table cell and/or the dialog).
  function refreshNotes(a, focusNew) {
    const cell = document.querySelector('tr[data-id="' + CSS.escape(a.id) + '"] td.c-notes');
    const dlgOpen = notesDlg && notesDlg.id === a.id;
    if (cell && cell._draw) cell._draw(focusNew && !dlgOpen);
    if (dlgOpen) fillNotesDialog(a, focusNew);
  }

  function removeNote(a, i) {
    const [gone] = a.notes.splice(i, 1);
    save();
    refreshNotes(a);
    toast(t('note.deleted'), () => { a.notes.splice(i, 0, gone); save(); refreshNotes(a); toast(t('act.undone')); });
  }

  // The list of dated notes plus the box that adds a new one.
  function notesEditor(a) {
    const box = h('div', { class: 'notes' });
    a.notes.forEach((n, i) => {
      const ta = noteArea(n.text, t('note.aria', { d: fmtLong(n.date) }), '');
      ta.addEventListener('change', () => {
        const v = ta.value.trim();
        if (!v) { removeNote(a, i); return; }
        n.text = v; ta.value = v; autosize(ta); save();
      });
      box.append(h('div', { class: 'note' },
        h('span', { class: 'nd', title: fmtLong(n.date), text: noteDate(n.date) }), ta,
        h('button', { type: 'button', class: 'note-del', 'aria-label': t('note.delete'), title: t('note.delete'), text: '×', onclick: () => removeNote(a, i) })));
    });
    const add = noteArea('', t('note.addAria', { name: a.company || t('row.application') }), t('note.add'));
    let adding = false;
    const addNow = () => {
      const v = add.value.trim();
      if (!v || adding) return;
      adding = true;
      a.notes.push({ date: todayStr(), text: v });
      save();
      refreshNotes(a, true);
    };
    add.addEventListener('change', addNow);
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addNow(); } });
    box.append(h('div', { class: 'note' }, h('span', { class: 'nd', text: '' }), add));
    return { box, add };
  }

  // Narrow screens: the cell is one button showing how many notes there are and the newest one.
  function notesSummary(a) {
    const last = a.notes[a.notes.length - 1];
    const name = a.company || t('row.application');
    return h('button', { type: 'button', class: 'notes-open', title: t('note.open', { name }), 'aria-label': t('note.open', { name }), onclick: () => openNotesDialog(a) },
      a.notes.length ? h('span', { class: 'cnt', text: String(a.notes.length) }) : null,
      h('span', { class: 'preview' + (last ? '' : ' none'), text: last ? noteDate(last.date) + ' · ' + last.text.split('\n')[0] : t('note.add') }));
  }

  function fillNotesDialog(a, focusNew) {
    if (!notesDlg) return;
    const name = a.company || t('row.application');
    const { box, add } = notesEditor(a);
    notesDlg.panel.replaceChildren(
      h('div', { class: 'dlg-head' },
        h('h3', { text: t('note.title', { name }) }),
        h('button', { type: 'button', class: 'btn ghost', text: t('note.close'), onclick: closeNotesDialog })),
      box);
    requestAnimationFrame(() => box.querySelectorAll('textarea').forEach(autosize));
    if (focusNew) add.focus();
  }

  function openNotesDialog(a) {
    closeNotesDialog();
    const name = a.company || t('row.application');
    const back = h('div', { class: 'dlg-back' });
    const panel = h('div', { class: 'notes-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('note.title', { name }) });
    back.append(panel);
    back.addEventListener('pointerdown', (e) => { if (e.target === back) closeNotesDialog(); });
    const onKey = (e) => { if (e.key === 'Escape') closeNotesDialog(); };
    document.addEventListener('keydown', onKey);
    document.body.append(back);
    notesDlg = { id: a.id, back, panel, onKey };
    fillNotesDialog(a, true);
  }

  function closeNotesDialog() {
    if (!notesDlg) return;
    const { id, back, onKey } = notesDlg;
    document.removeEventListener('keydown', onKey);
    back.remove();
    notesDlg = null;
    const btn = document.querySelector('tr[data-id="' + CSS.escape(id) + '"] .notes-open');
    if (btn) btn.focus();
  }

  // ---------- Fit check ----------
  function fitBtnUpdate(btn, a) {
    const res = computeFit(a.fitcheck);
    const name = a.company || t('row.application');
    const gap = fitGap(a, res);
    btn.className = 'fc-btn' + (res ? (gap > 0 ? ' warn' : ' ok') : '');
    btn.textContent = res ? res.fit : t('fc.btn');
    const label = res ? t(gap > 0 ? 'fc.btnWarn' : 'fc.btnOk', { name, f: res.fit }) : t('fc.btnNone', { name });
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
  // After the fit changes or the checklist is edited: save and refresh everything that shows it.
  function fitChanged(a, fitMoved) {
    save();
    const tr = document.querySelector('tr[data-id="' + CSS.escape(a.id) + '"]');
    if (tr) {
      const sel = tr.querySelector('td.c-fit select');
      if (sel) sel.value = a.fit;
      const btn = tr.querySelector('.fc-btn');
      if (btn) fitBtnUpdate(btn, a);
      const chip = tr.querySelector('td.c-block .chip');
      if (chip) { chip.className = 'chip s-' + strategy(a.purpose, a.fit); chip.textContent = blockOf(a); }
    }
    if (fitMoved) { renderTop(); renderMatrix(); renderTimeline(); }
    renderCalib();
  }

  let fitDlg = null;
  function openFitDialog(a) {
    closeFitDialog();
    const opener = document.activeElement;
    const name = a.company || t('row.application');
    if (!a.fitcheck) a.fitcheck = { items: [], over: false };
    const fc = a.fitcheck;
    const back = h('div', { class: 'dlg-back' });
    const closeBtn = h('button', { type: 'button', class: 'btn ghost', text: t('note.close'), onclick: closeFitDialog });
    const rowsBox = h('div', { class: 'fc-rows' });
    const res = h('div', { class: 'fc-res', role: 'status', 'aria-live': 'polite' });

    const persist = (fitMoved) => {
      if (!fc.items.length && !fc.over) a.fitcheck = null; else a.fitcheck = fc;
      fitChanged(a, fitMoved);
    };
    const drawResult = () => {
      const r2 = computeFit(fc);
      const kids = [h('div', { class: 'line', text: t('fc.rc.title') })];
      if (!r2) {
        kids.push(h('div', { class: 'line hint', text: t('fc.rc.noitems') }));
      } else {
        kids.push(
          h('div', { class: 'line', text: t('fc.rc.cov', { pct: Math.round(r2.cov * 100) }) }),
          h('div', { class: 'line', text: t('fc.rc.must', { m: r2.missing, n: r2.mustN }) }));
        if (r2.unscored) kids.push(h('div', { class: 'line hint', text: t('fc.rc.unscored', { n: r2.unscored }) }));
        kids.push(
          h('div', { class: 'line' }, t('fc.rc.suggest') + ': ', h('span', { class: 'big', text: r2.fit + ' ' + fitName(r2.fit) })),
          h('div', { class: 'line hint', text: t('fc.why.' + r2.why) }),
          h('div', { class: 'line' }, t('fc.rc.yours') + ': ', h('b', { text: a.fit + ' ' + fitName(a.fit) })));
        const gap = fitGap(a, r2);
        kids.push(h('div', { class: 'line ' + (gap > 0 ? 'gap-warn' : 'gap-ok'), text: t(gap > 0 ? 'fc.gap.worse' : gap < 0 ? 'fc.gap.better' : 'fc.gap.same') }));
        if (r2.fit !== a.fit) kids.push(h('button', { type: 'button', class: 'btn', text: t('fc.use', { f: r2.fit }),
          onclick: () => { a.fit = r2.fit; persist(true); drawResult(); toast(t('fc.used', { f: r2.fit })); } }));
      }
      res.replaceChildren(...kids);
    };
    const drawRows = () => {
      if (!fc.items.length) { rowsBox.replaceChildren(h('p', { class: 'hint', text: t('fc.empty') })); return; }
      rowsBox.replaceChildren(...fc.items.map((it, idx) => {
        const text = h('input', { type: 'text', class: 'fc-text', value: it.text, placeholder: t('fc.textPh'), 'aria-label': t('fc.textPh') });
        text.addEventListener('change', () => { const v = text.value.trim(); if (v) { it.text = v; persist(false); drawResult(); } else text.value = it.text; });
        const kind = select([['must', t('fc.kind.must')], ['nice', t('fc.kind.nice')]], it.kind, t('fc.kind.must'));
        const score = select([['', t('fc.score.none')], ['0', t('fc.score.0')], ['0.5', t('fc.score.0.5')], ['1', t('fc.score.1')]], it.score === null ? '' : String(it.score), t('fc.score.none'));
        const ev = h('input', { type: 'text', class: 'fc-ev', value: it.evidence, placeholder: t('fc.evPh'), 'aria-label': t('fc.evPh') });
        const row = h('div', { class: 'fc-row' });
        const flagEv = () => { const miss = it.score === 1 && !it.evidence; row.classList.toggle('noev', miss); ev.title = miss ? t('fc.noEv') : ''; };
        kind.addEventListener('change', () => { it.kind = kind.value; persist(false); drawResult(); });
        score.addEventListener('change', () => { it.score = score.value === '' ? null : Number(score.value); flagEv(); persist(false); drawResult(); });
        ev.addEventListener('input', () => { it.evidence = ev.value.trim(); flagEv(); persist(false); drawResult(); });
        const del = h('button', { type: 'button', class: 'fc-del', text: '×', title: t('fc.del'), 'aria-label': t('fc.del'),
          onclick: () => { fc.items.splice(idx, 1); persist(false); drawRows(); drawResult(); toast(t('fc.delUndo'), () => { fc.items.splice(idx, 0, it); persist(false); drawRows(); drawResult(); toast(t('act.undone')); }); } });
        row.append(text, kind, score, ev, del);
        flagEv();
        return row;
      }));
    };

    const add = h('textarea', { rows: '1', placeholder: t('fc.addPh'), 'aria-label': t('fc.addPh') });
    const addNow = () => {
      const lines = add.value.split(/\r?\n/).map((x) => x.replace(/^[\s\-*•\d.)]+/, '').trim()).filter(Boolean);
      if (!lines.length) return;
      lines.forEach((text) => { if (fc.items.length < 40) fc.items.push({ text: text.slice(0, 300), kind: 'must', score: null, evidence: '' }); });
      add.value = '';
      persist(false); drawRows(); drawResult();
      add.focus();
    };
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addNow(); } });
    const over = h('input', { type: 'checkbox', id: 'fc-over' });
    over.checked = !!fc.over;
    over.addEventListener('change', () => { fc.over = over.checked; persist(false); drawResult(); });

    const panel = h('div', { class: 'notes-dlg help-dlg fc-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('fc.title', { name }) },
      h('div', { class: 'dlg-head' }, h('h3', { text: t('fc.title', { name }) }), closeBtn),
      h('p', { text: t('fc.intro') }),
      h('p', { class: 'hint', text: t('fc.rule') }),
      rowsBox,
      h('div', { class: 'fc-add' }, add, h('button', { type: 'button', class: 'btn', text: t('fc.add'), onclick: addNow })),
      h('label', { class: 'fc-over', for: 'fc-over' }, over, t('fc.over')),
      res);
    back.append(panel);
    back.addEventListener('pointerdown', (e) => { if (e.target === back) closeFitDialog(); });
    const onKey = (e) => { if (e.key === 'Escape') closeFitDialog(); };
    document.addEventListener('keydown', onKey);
    document.body.append(back);
    fitDlg = { back, onKey, opener, a };
    drawRows(); drawResult();
    add.focus();
  }
  function closeFitDialog() {
    if (!fitDlg) return;
    const { back, onKey, opener, a } = fitDlg;
    document.removeEventListener('keydown', onKey);
    back.remove();
    fitDlg = null;
    if (a.fitcheck && !a.fitcheck.items.length && !a.fitcheck.over) { a.fitcheck = null; fitChanged(a, false); }
    if (opener && opener.isConnected && opener.focus) opener.focus();
  }

  // ---------- Calibration: do better fits really get more interviews? ----------
  const CAL_MIN = 5; // fewer answers than this is too small to judge
  function renderCalib() {
    const box = $('#calib');
    if (!box) return;
    const answered = (a) => interviewed(a) || a.status === 'Rejected';
    const rows = F_CODES.map((f) => {
      const all = apps.filter((a) => a.fit === f);
      const ans = all.filter(answered);
      const iv = ans.filter(interviewed).length;
      return { f, n: ans.length, iv, offers: all.filter((a) => a.status === 'Offer').length, rate: ans.length ? iv / ans.length : null };
    });
    const pool = (codes) => { const rs = rows.filter((x) => codes.includes(x.f)); const n = rs.reduce((m, x) => m + x.n, 0); const iv = rs.reduce((m, x) => m + x.iv, 0); return { n, rate: n ? iv / n : null }; };
    const strong = pool(['F0.5', 'F1']), weak = pool(['F3', 'F4']);
    let verdict, state = 'none';
    if (strong.n < CAL_MIN || weak.n < CAL_MIN) verdict = h('div', { class: 'calib-verdict', text: t('cal.v.none', { min: CAL_MIN }) });
    else {
      const a2 = Math.round(strong.rate * 100), b2 = Math.round(weak.rate * 100);
      const good = strong.rate > weak.rate + 0.05;
      state = good ? 'good' : 'bad';
      verdict = h('div', { class: 'calib-verdict ' + (good ? 'good' : 'bad'), role: 'status', text: t(good ? 'cal.v.good' : 'cal.v.bad', { a: a2, b: b2 }) });
    }
    // A level is flagged when a worse level (further down) with enough answers gets interviews more often.
    const order = ['F0.5', 'F1', 'F2', 'F3', 'F4'];
    const flagFor = (r2) => {
      if (r2.n < CAL_MIN || !order.includes(r2.f)) return null;
      const better = rows.filter((x) => order.indexOf(x.f) < order.indexOf(r2.f) && x.n >= CAL_MIN && x.rate !== null && x.rate < r2.rate);
      return better.length ? better.map((x) => x.f).join(', ') : null;
    };
    const tbl = h('table', { class: 'calib-tbl' },
      h('thead', null, h('tr', null,
        h('th', { text: t('cal.col.fit') }), h('th', { class: 'num', text: t('cal.col.answered') }), h('th', { class: 'num', text: t('cal.col.int') }),
        h('th', { text: t('cal.col.rate') }), h('th', { class: 'num', text: t('cal.col.off') }), h('th'))),
      h('tbody', null, ...rows.map((r2) => {
        const bar = h('span', { class: 'bar' });
        bar.style.width = Math.round((r2.rate || 0) * 120) + 'px';
        const flag = flagFor(r2);
        return h('tr', { class: r2.n < CAL_MIN ? 'few' : '' },
          h('td', null, h('b', { text: r2.f }), ' ' + fitName(r2.f)),
          h('td', { class: 'num', text: String(r2.n) }),
          h('td', { class: 'num', text: String(r2.iv) }),
          h('td', { class: 'rate-cell' }, r2.rate === null ? '—' : bar, r2.rate === null ? null : Math.round(r2.rate * 100) + '%'),
          h('td', { class: 'num', text: String(r2.offers) }),
          h('td', { class: 'flag' }, flag ? t('cal.flag', { f: flag }) : (r2.n && r2.n < CAL_MIN ? h('span', { class: 'hint', text: t('cal.few') }) : '')));
      })));
    const badge = $('#calib-badge'); // shown on the folded card so the result is visible without opening it
    badge.className = 'cal-badge ' + state;
    badge.textContent = apps.length ? t('cal.badge.' + state) : '';
    const checked = apps.filter((a) => computeFit(a.fitcheck));
    const optimistic = checked.filter((a) => fitGap(a, computeFit(a.fitcheck)) > 0).length;
    const line = h('p', { class: 'calib-check', text: checked.length ? t('cal.check.some', { n: checked.length, bad: optimistic }) : t('cal.check.none') });
    box.replaceChildren(verdict, h('div', { class: 'tw' }, tbl), line, h('p', { class: 'calib-note', text: t('cal.note', { min: CAL_MIN }) }));
  }

  // ---------- Strategy dialog: why a ladder of stepping stones beats aiming everything at the top ----------
  // The statistics are fixed published figures (cited in the text); only the "your own numbers" part is computed.
  const STR_MIN_OFFERS = 5; // fewer offers than this is too few to read a pattern from
  function strategyDiagram() {
    const W = 720, H = 330, base = 262, sw = 150, gap = 14, x0 = 30;
    const steps = [
      { cls: 's-safety', code: 'P4 · P5', key: 'p45', top: 214 },
      { cls: 's-best', code: 'P3', key: 'p3', top: 166 },
      { cls: 's-allin', code: 'P2', key: 'p2', top: 118 },
      { cls: 's-allin', code: 'P1', key: 'p1', top: 70 },
    ];
    const svg = s('svg', { class: 'sg-svg', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': t('str.diagram') });
    const txt = (x, y, str, cls, anchor) => { const e = s('text', { x, y, class: cls || '', 'text-anchor': anchor || 'middle' }); e.textContent = str; return e; };
    steps.forEach((st, i) => {
      const x = x0 + i * (sw + gap);
      svg.append(s('rect', { class: 'sg-step ' + st.cls, x, y: st.top, width: sw, height: base - st.top, rx: 6 }));
      svg.append(txt(x + sw / 2, st.top + 19, st.code, 'code'), txt(x + sw / 2, st.top + 36, t('str.g.' + st.key)));
      t('str.c.' + st.key).split('|').forEach((line, j) => svg.append(txt(x + sw / 2, base + 18 + j * 14, line, 'cap')));
      if (i < steps.length - 1) { // green arrow up to the next step
        const ax = x + sw - 14, ay = st.top - 10, bx = x + sw + gap + 28, by = steps[i + 1].top - 10;
        svg.append(s('path', { class: 'up', d: 'M ' + ax + ' ' + ay + ' L ' + bx + ' ' + by }),
          s('polygon', { class: 'up-head', points: bx + ',' + by + ' ' + (bx - 9) + ',' + (by + 2) + ' ' + (bx - 4) + ',' + (by + 8) }));
      }
    });
    // dashed red leap from the bottom straight to the top, with the odds
    svg.append(s('path', { class: 'arc', d: 'M 70 204 C 120 20, 440 -10, 590 56' }),
      s('polygon', { class: 'arc-head', points: '592,60 578,54 584,46' }));
    return svg;
  }

  function openStrategyDialog() {
    closeStrategyDialog();
    const opener = document.activeElement;
    const back = h('div', { class: 'dlg-back' });
    const closeBtn = h('button', { type: 'button', class: 'btn ghost', text: t('note.close'), onclick: closeStrategyDialog });

    const link = (text, url) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text });
    const stats = [
      ['s1', 'https://press.uchicago.edu/ucp/books/book/chicago/G/bo3636056.html'],
      ['s2', 'https://www.shrm.org/resourcesandtools/hr-topics/talent-acquisition/pages/lever-study-candidates-hired.aspx'],
      ['s3', 'https://www.foxbusiness.com/features/these-statistics-will-change-the-way-you-apply-to-jobs'],
      ['s4', 'https://fortune.com/article/for-ceos-the-path-to-the-top-is-still-internal/'],
      ['s5', 'https://www.bls.gov/opub/ted/2024/baby-boomers-born-from-1957-to-1964-held-an-average-of-12-7-jobs-from-ages-18-to-56.htm'],
    ].map(([k, url]) => h('li', null,
      h('span', { class: 'num', text: t('str.' + k + 'n') }),
      h('span', null, t('str.' + k), h('span', { class: 'src' }, url ? link(t('str.' + k + 'src'), url) : t('str.' + k + 'src')))));

    // Your own numbers, by purpose.
    const answered = (a) => interviewed(a) || a.status === 'Rejected';
    const mineRows = purposeList().map(([c, name]) => {
      const l = apps.filter((a) => a.purpose === c), ans = l.filter(answered), iv = ans.filter(interviewed).length;
      return h('tr', null, h('td', null, h('b', { text: c }), ' ' + name), h('td', { class: 'num', text: String(l.length) }), h('td', { class: 'num', text: String(ans.length) }),
        h('td', { class: 'num', text: ans.length ? Math.round((iv / ans.length) * 100) + '%' : '—' }), h('td', { class: 'num', text: String(l.filter((a) => a.status === 'Offer').length) }));
    });
    const offers = apps.filter((a) => a.status === 'Offer');
    let verdict, smallNote = null;
    if (!apps.length) verdict = h('p', { class: 'hint', text: t('str.mine.empty') });
    else if (!offers.length) verdict = h('p', { class: 'hint', text: t('str.mine.noOffers') });
    else {
      const high = (a) => a.purpose === 'P1' || a.purpose === 'P2';
      const hiOffers = Math.round((offers.filter(high).length / offers.length) * 100);
      const hiApps = Math.round((apps.filter(high).length / apps.length) * 100);
      if (offers.length < STR_MIN_OFFERS) smallNote = h('p', { class: 'hint', text: t('str.mine.few', { o: offers.length, min: STR_MIN_OFFERS }) });
      const supports = offers.filter(high).length / offers.length < apps.filter(high).length / apps.length;
      verdict = h('div', { class: 'calib-verdict' + (supports ? ' good' : ''), role: 'status',
        text: supports ? t('str.mine.good', { o: offers.length, x: 100 - hiOffers, y: hiApps }) : t('str.mine.bad', { o: offers.length, h: hiOffers, y: hiApps }) });
    }
    const mine = h('table', { class: 'str-mine' },
      h('thead', null, h('tr', null, h('th', { text: t('str.mine.col.p') }), h('th', { class: 'num', text: t('str.mine.col.n') }), h('th', { class: 'num', text: t('str.mine.col.ans') }),
        h('th', { class: 'num', text: t('str.mine.col.rate') }), h('th', { class: 'num', text: t('str.mine.col.off') }))),
      h('tbody', null, ...mineRows));

    const panel = h('div', { class: 'notes-dlg help-dlg str-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('str.title') },
      h('div', { class: 'dlg-head' }, h('h3', { text: t('str.title') }), closeBtn),
      h('p', { text: t('str.intro') }),
      h('div', { class: 'sg-wrap' }, strategyDiagram()),
      h('p', { class: 'sg-legend' }, h('span', { class: 'bad' }, h('i', { class: 'dash' }), t('str.arc')), h('span', { class: 'ok' }, h('i', { class: 'solid' }), t('str.up'))),
      h('h4', { text: t('str.dataH') }),
      h('ul', { class: 'str-stats' }, ...stats),
      h('p', { class: 'hint', text: t('str.caveat') }),
      h('h4', { text: t('str.mineH') }),
      mine, verdict, smallNote,
      h('h4', { text: t('str.doH') }),
      h('ul', { class: 'tips' }, ...['str.do1', 'str.do2', 'str.do3', 'str.do4'].map((k) => h('li', { text: t(k) }))));
    back.append(panel);
    back.addEventListener('pointerdown', (e) => { if (e.target === back) closeStrategyDialog(); });
    const onKey = (e) => { if (e.key === 'Escape') closeStrategyDialog(); };
    document.addEventListener('keydown', onKey);
    document.body.append(back);
    stratDlg = { back, onKey, opener };
    closeBtn.focus();
  }
  let stratDlg = null;
  function closeStrategyDialog() {
    if (!stratDlg) return;
    const { back, onKey, opener } = stratDlg;
    document.removeEventListener('keydown', onKey);
    back.remove();
    stratDlg = null;
    if (opener && opener.isConnected && opener.focus) opener.focus();
  }

  // ---------- Help dialog: how to classify purpose (P) and fit (F) ----------
  let helpDlg = null;
  function openHelpDialog() {
    closeHelpDialog();
    const opener = document.activeElement;
    const back = h('div', { class: 'dlg-back' });
    const closeBtn = h('button', { type: 'button', class: 'btn ghost', text: t('note.close'), onclick: closeHelpDialog });
    const rows = (list) => h('table', { class: 'help-tbl' }, h('tbody', null, ...list));
    const purposeRows = purposeList().map(([c, name, tag]) => h('tr', null,
      h('td', { class: 'hc', text: c }),
      h('td', { class: 'hn' }, name, h('small', { text: tag })),
      h('td', { text: t('help.p.' + c) })));
    const fitRows = fitList().map(([c, name]) => h('tr', null,
      h('td', { class: 'hc', text: c }),
      h('td', { class: 'hn', text: name }),
      h('td', { text: t('help.f.' + c) })));
    const stratRows = ['allin', 'best', 'explain', 'safety', 'light'].map((k) => h('li', null,
      h('i', { class: 'sw s-' + k }), h('b', { text: t('strat.' + k) + ': ' }), t('help.s.' + k)));
    const panel = h('div', { class: 'notes-dlg help-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('help.title') },
      h('div', { class: 'dlg-head' }, h('h3', { text: t('help.title') }), closeBtn),
      h('p', { text: t('help.intro') }),
      h('h4', { text: t('help.pHead') }),
      h('p', { class: 'hint', text: t('help.pIntro') }),
      rows(purposeRows),
      h('h4', { text: t('help.fHead') }),
      h('p', { class: 'hint', text: t('help.fIntro') }),
      rows(fitRows),
      h('h4', { text: t('help.sHead') }),
      h('p', { class: 'hint', text: t('help.sIntro') }),
      h('ul', { class: 'help-strat' }, ...stratRows),
      h('h4', { text: t('help.tipHead') }),
      h('ul', { class: 'help-tips' }, h('li', { text: t('help.tip1') }), h('li', { text: t('help.tip2') }), h('li', { text: t('help.tip3') }), h('li', { text: t('help.tip4') })),
      h('p', { class: 'hint', text: t('help.fitcheck') }));
    back.append(panel);
    back.addEventListener('pointerdown', (e) => { if (e.target === back) closeHelpDialog(); });
    const onKey = (e) => { if (e.key === 'Escape') closeHelpDialog(); };
    document.addEventListener('keydown', onKey);
    document.body.append(back);
    helpDlg = { back, onKey, opener };
    closeBtn.focus();
  }

  function closeHelpDialog() {
    if (!helpDlg) return;
    const { back, onKey, opener } = helpDlg;
    document.removeEventListener('keydown', onKey);
    back.remove();
    helpDlg = null;
    if (opener && opener.isConnected && opener.focus) opener.focus();
  }

  function select(options, value, label) {
    const sel = h('select', { 'aria-label': label });
    options.forEach(([v, t]) => sel.append(h('option', { value: v, text: t })));
    sel.value = value;
    return sel;
  }

  function syncFilterControls() {
    const setVal = (cls, v) => document.querySelectorAll(cls).forEach((e) => { if (e.value !== v) e.value = v; });
    setVal('.f-p', fltP); setVal('.f-f', fltF); setVal('.f-s', fltS);
    document.querySelectorAll('.f-q').forEach((e) => { if (e.value.trim().toLowerCase() !== fltQ) e.value = fltQ; });
    document.querySelectorAll('.f-clear').forEach((e) => { e.hidden = !isFiltered(); });
    const note = isFiltered() ? t('fb.note', { n: visible().length, total: apps.length }) : '';
    document.querySelectorAll('.f-note').forEach((e) => { e.textContent = note; });
  }

  function renderAll() {
    syncFilterControls();
    renderTop();
    renderMatrix();
    renderCalib();
    renderTimeline();
    renderTable();
  }

  // ---------- Actions ----------
  function addApp() {
    // A new blank row would not match a search or outcome filter and would vanish, so drop those two.
    fltQ = ''; fltS = '';
    const purpose = fltP || 'P3', fit = fltF || 'F1';
    const a = normalize({ company: '', purpose, fit, applied: todayStr(), status: 'Waiting' });
    apps.push(a); // push, so a tie on the applied date keeps the newest row last
    save();
    sortKey = 'applied'; sortDir = 1; // oldest first, so the new row lands at the bottom
    renderHead();
    renderAll();
    const tr = document.querySelector('tr[data-id="' + CSS.escape(a.id) + '"]');
    if (tr) { tr.classList.add('flash'); const inp = tr.querySelector('input'); if (inp) { inp.focus(); tr.scrollIntoView({ block: 'nearest' }); } }
  }

  // Change an application from the timeline, with an Undo in the toast.
  function applyChange(a, changes, message) {
    const before = { status: a.status, outcome_date: a.outcome_date, interview: a.interview };
    Object.assign(a, changes);
    save();
    renderAll();
    toast(message, () => { Object.assign(a, before); save(); renderAll(); toast(t('act.undone')); });
  }

  const hasFinalOutcome = (a) => a.status === 'Offer' || a.status === 'Rejected';

  function markToday(a, ev) {
    if (ev.shiftKey) return;
    const name = a.company || t('act.application');
    const today = todayStr();
    if (ev.altKey) {
      ev.preventDefault();
      if (!hasFinalOutcome(a)) openInterviewPop(a, ev); // no interview to add once it is an offer or rejected
      return;
    }
    const status = ev.ctrlKey || ev.metaKey ? 'Rejected' : 'Offer';
    applyChange(a, { status, outcome_date: today }, t('act.today', { name, status: t('st.' + status), d: fmtLong(today) }));
  }

  let popEl = null, popOutside = null;
  function closePop() {
    if (popOutside) document.removeEventListener('pointerdown', popOutside, true);
    if (popEl) popEl.remove();
    popEl = null; popOutside = null;
  }

  function openInterviewPop(a, ev) {
    closePop();
    const hoverTip = $('#timeline .tip');
    if (hoverTip) hoverTip.hidden = true;
    const name = a.company || t('act.application');
    const input = h('input', { type: 'date', value: a.interview || todayStr(), 'aria-label': t('row.interviewDate') });
    const submit = () => {
      const d = normDate(input.value);
      if (!d) { toast(t('pop.invalid')); return; }
      if (a.applied && d < a.applied) { toast(t('pop.tooEarly', { d: fmtLong(a.applied) })); return; }
      closePop();
      applyChange(a, { interview: d, status: a.status === 'Waiting' ? 'Interviewing' : a.status }, t('act.interviewOn', { name, d: fmtLong(d) }));
    };
    popEl = h('div', { class: 'pop', role: 'dialog', 'aria-label': t('pop.aria', { name }) },
      h('label', null, ...rich('pop.label', { name }, ['name'])),
      input,
      h('div', { class: 'pop-actions' },
        h('button', { type: 'button', class: 'btn primary', text: t('pop.save'), onclick: submit }),
        h('button', { type: 'button', class: 'btn ghost', text: t('pop.cancel'), onclick: closePop })));
    popEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closePop();
      else if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
    document.body.append(popEl);
    const pw = popEl.offsetWidth, ph = popEl.offsetHeight;
    popEl.style.left = Math.max(8, Math.min(ev.clientX + 8, window.innerWidth - pw - 8)) + 'px';
    popEl.style.top = Math.max(8, Math.min(ev.clientY + 12, window.innerHeight - ph - 8)) + 'px';
    const pop = popEl;
    popOutside = (e) => { if (!pop.contains(e.target)) closePop(); };
    document.addEventListener('pointerdown', popOutside, true);
    input.focus();
    try { input.showPicker(); } catch (e) { /* the picker needs a user gesture; typing still works */ }
  }

  function removeApp(a) {
    if (a.company && !window.confirm(t('del.confirm', { name: a.company }))) return;
    apps = apps.filter((x) => x.id !== a.id);
    save();
    renderAll();
    toast(t('del.done'));
  }

  function loadSample() {
    const sample = Array.isArray(window.JOBHUNT_SAMPLE) ? window.JOBHUNT_SAMPLE : [];
    if (!sample.length) { toast(t('sample.missing')); return; }
    if (apps.length && !window.confirm(t('sample.confirm', { n: apps.length }))) return;
    apps = sample.map(normalize).filter(Boolean);
    clearFilter();
    save();
    renderAll();
    toast(t('sample.done', { n: apps.length }));
  }

  function clearAll() {
    if (!apps.length) { toast(t('clear.nothing')); return; }
    if (!window.confirm(t('clear.confirm', { n: apps.length }))) return;
    apps = [];
    clearFilter();
    save();
    renderAll();
    toast(t('clear.done'));
  }

  // ---------- CSV ----------
  function csvCell(v) {
    let t = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; // stop spreadsheet apps treating text as a formula
    return /[",\r\n]/.test(t) || /^\s|\s$/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }

  function exportCSV() {
    if (!apps.length) { toast(t('export.nothing')); return; }
    const lines = [CSV_FIELDS.join(',')];
    apps.slice().sort((a, b) => (a.applied < b.applied ? -1 : 1)).forEach((a) => {
      const row = { ...a, block: blockOf(a), days_to_outcome: daysTo(a) ?? '', notes: a.notes.length ? JSON.stringify(a.notes) : '', fitcheck: a.fitcheck ? JSON.stringify(a.fitcheck) : '' };
      lines.push(CSV_FIELDS.map((f) => csvCell(row[f])).join(','));
    });
    const blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = h('a', { href: url, download: 'job-applications-' + todayStr() + '.csv' });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(t('export.done', { n: apps.length }));
  }

  function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    const firstLine = text.split(/\r?\n/, 1)[0] || '';
    const count = (c) => firstLine.split(c).length - 1;
    const delim = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"' && cell === '') q = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim() !== ''));
  }

  const HEADER_ALIASES = {
    company: 'company', employer: 'company', organisation: 'company', organization: 'company', firm: 'company',
    role: 'role', position: 'role', title: 'role', job: 'role', job_title: 'role',
    purpose: 'purpose', fit: 'fit', block: 'block', category: 'block',
    applied: 'applied', application_date: 'applied', date_applied: 'applied', applied_date: 'applied', apply_date: 'applied',
    interview: 'interview', interview_date: 'interview',
    status: 'status', outcome: 'status', result: 'status',
    outcome_date: 'outcome_date', result_date: 'outcome_date', reject_date: 'outcome_date', rejected_date: 'outcome_date',
    rejection_date: 'outcome_date', offer_date: 'outcome_date', decision_date: 'outcome_date',
    notes: 'notes', note: 'notes', comments: 'notes', comment: 'notes',
    fitcheck: 'fitcheck', fit_check: 'fitcheck', fit_checklist: 'fitcheck',
  };

  function rowsFromCSV(text) {
    const grid = parseCSV(text);
    if (grid.length < 2) return { rows: [], error: 'imp.err.norows' };
    const keys = grid[0].map((hd) => HEADER_ALIASES[hd.trim().toLowerCase().replace(/[\s\-]+/g, '_')] || null);
    if (!keys.includes('company')) return { rows: [], error: 'imp.err.nocompany' };
    const out = [];
    for (const line of grid.slice(1)) {
      const r = {};
      keys.forEach((k, i) => {
        if (!k) return;
        let v = (line[i] || '').trim();
        if (/^'[=+\-@]/.test(v)) v = v.slice(1);
        if (k === 'outcome_date' && r.outcome_date) return; // keep the first outcome-like date
        r[k] = v;
      });
      if (!r.company && !r.applied) continue;
      const a = normalize(r);
      if (a) out.push(a);
    }
    return { rows: out, error: out.length ? '' : 'imp.err.nousable' };
  }

  async function onImportFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let text;
    try { text = await file.text(); } catch (err) { toast(t('imp.err.read')); return; }
    const { rows, error } = rowsFromCSV(text);
    if (error) { toast(t(error)); return; }
    pendingImport = rows;
    importInfo = { n: rows.length, file: file.name };
    renderImportMsg();
    $('#btn-import-add').hidden = !apps.length;
    $('#import-bar').hidden = false;
  }

  function renderImportMsg() {
    if (!pendingImport || !importInfo) return;
    $('#import-msg').textContent = t('imp.found', { n: importInfo.n, file: importInfo.file, have: apps.length });
  }

  function finishImport(mode) {
    if (!pendingImport) return;
    let added = pendingImport.length, skipped = 0;
    if (mode === 'replace') {
      apps = pendingImport;
    } else {
      const seen = new Set(apps.map((a) => a.company.toLowerCase() + '|' + a.applied));
      const fresh = pendingImport.filter((a) => {
        const k = a.company.toLowerCase() + '|' + a.applied;
        if (seen.has(k)) { skipped++; return false; }
        seen.add(k); return true;
      });
      added = fresh.length;
      apps = apps.concat(fresh);
    }
    pendingImport = null;
    $('#import-bar').hidden = true;
    clearFilter();
    save();
    renderAll();
    toast(t('imp.done', { n: added, skipped }));
  }

  // ---------- Language switching ----------
  // Static text in index.html carries data-i18n (text) and data-i18n-aria (aria-label) attributes.
  function setText(el, text) {
    const kids = [...el.childNodes];
    if (!kids.some((n) => n.nodeType === 1)) { el.textContent = text; return; }
    const tn = kids.filter((n) => n.nodeType === 3).pop(); // keep icons such as the colour swatches
    if (tn) tn.nodeValue = /^\s*/.exec(tn.nodeValue)[0] + text; else el.append(text);
  }
  function applyStatic() {
    document.querySelectorAll('[data-i18n]').forEach((el) => setText(el, t(el.dataset.i18n)));
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nAria)));
    document.querySelectorAll('[data-i18n-title]').forEach((el) => el.setAttribute('title', t(el.dataset.i18nTitle)));
  }
  function setLang(next) {
    if (next !== 'en' && next !== 'zh') return;
    lang = next;
    try { localStorage.setItem(LANG_KEY, next); } catch (e) { toast(t('lang.error')); }
    applyLang();
  }
  function applyLang() {
    document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : 'en';
    document.title = t('doc.title');
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', t('doc.description'));
    applyStatic();
    $('#upd-msg').textContent = '';
    document.querySelectorAll('.lang-switch [data-lang]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lang === lang ? 'true' : 'false'));
    closePop();
    closeNotesDialog();
    closeHelpDialog();
    closeFitDialog();
    closeStrategyDialog();
    document.querySelectorAll('[data-filterbar]').forEach((bar) => {
      bar.setAttribute('aria-label', t('fb.aria'));
      bar.replaceChildren(...buildFilterBar());
    });
    applyTheme(readTheme());
    renderImportMsg();
    renderHead();
    renderAll();
  }

  // ---------- PDF report ----------
  // "Save as PDF" uses the browser's print dialog (choose "Save as PDF" as the printer), so no library is needed.
  // Just before printing we build a separate landscape report from the current data and filter; the normal
  // page is hidden by the print styles. The same happens for Ctrl+P.
  const REPORT_W = 980; // px; fits a landscape A4 or Letter page with 8mm margins
  const ROWS_PER_PAGE = 40; // chart rows that fit under a heading on one landscape page
  let reportEl = null;
  let themeSaved = null;

  const cloneOf = (sel) => { const c = $(sel).cloneNode(true); c.removeAttribute('id'); return c; };

  function buildReport() {
    const rep = h('div', { class: 'print-report', id: 'print-report' });
    const rows = tableRows();
    const meta = t('pdf.generated', { d: fmtLong(todayStr()) })
      + (isFiltered() ? ' · ' + t('pdf.filtered', { what: filterWhat(), n: rows.length, total: apps.length }) : '');
    rep.append(h('header', { class: 'rp-head' }, h('h1', { text: t('doc.title') }), h('p', { class: 'rp-meta', text: meta })));

    // page 1: headline, grid, summary
    const first = h('section', { class: 'rp-sec' });
    first.append(cloneOf('#takeaway'), h('h2', { text: t('matrix.h') }), cloneOf('#matrix'), cloneOf('#matrix-card .legend'), cloneOf('#matrix-card .trend-note'),
      h('h2', { class: 'rp-gap', text: $('#filtered-head').textContent }), cloneOf('#kpis'));
    rep.append(first);

    // the chart, split over as many pages as it needs
    const tl = timelineRows();
    if (tl.length) {
      const chunks = Math.ceil(tl.length / ROWS_PER_PAGE), per = Math.ceil(tl.length / chunks);
      for (let i = 0; i < chunks; i++) {
        const box = h('div', { class: 'tl' });
        rep.append(h('section', { class: 'rp-sec rp-break' },
          h('h2', { text: t('tl.h') + (i ? ' ' + t('pdf.cont', { n: i + 1 }) : '') }),
          cloneOf('#timeline-card .legend'), box));
        renderTimeline({ box, width: REPORT_W, fit: true, static: true, rows: tl.slice(i * per, (i + 1) * per), rowH: 15 });
      }
    }

    // the table, with every dated note
    const key = h('p', { class: 'rp-key' },
      h('b', { text: t('col.purpose') + ': ' }), purposeList().map(([c, n]) => c + ' ' + n).join(' · '), ' — ',
      h('b', { text: t('col.fit') + ': ' }), fitList().map(([c, n]) => c + ' ' + n).join(' · '));
    const heads = ['col.company', 'col.role', 'col.block', 'col.applied', 'col.interview', 'col.outcome', 'col.outcomeDate', 'col.days', 'col.notes'];
    const table = h('table', { class: 'rp-table' }, h('thead', null, h('tr', null, ...heads.map((k) => h('th', { text: t(k) })))));
    const tb = h('tbody');
    rows.forEach((a) => {
      const d = daysTo(a);
      tb.append(h('tr', null,
        h('td', { class: 'c-co', text: a.company || t('tl.noName') }),
        h('td', { text: a.role }),
        h('td', null, h('span', { class: 'chip s-' + strategy(a.purpose, a.fit), text: blockOf(a) })),
        h('td', { class: 'nw', text: fmtLong(a.applied) }),
        h('td', { class: 'nw', text: fmtLong(a.interview) }),
        h('td', { class: 'nw' }, h('i', { class: 'sw st-' + a.status }), ' ' + t('st.' + a.status)),
        h('td', { class: 'nw', text: fmtLong(a.outcome_date) }),
        h('td', { class: 'num', text: d === null ? '' : String(d) }),
        h('td', { class: 'rp-notes' }, ...a.notes.map((n) => h('div', null, h('span', { class: 'nd', text: fmtLong(n.date) }), ' ' + n.text)))));
    });
    if (!rows.length) tb.append(h('tr', null, h('td', { colspan: heads.length, text: apps.length ? t('tbl.noMatch') : t('tbl.empty') })));
    table.append(tb);
    rep.append(h('section', { class: 'rp-sec rp-break rp-tablesec' }, h('h2', { text: t('tbl.h') }), key, table));
    return rep;
  }

  function preparePrint() {
    cleanupPrint();
    try {
      reportEl = buildReport();
      document.body.append(reportEl);
    } catch (e) { console.warn('Could not build the report', e); }
    themeSaved = { value: document.documentElement.getAttribute('data-theme') };
    document.documentElement.setAttribute('data-theme', 'light'); // always print on white
  }
  function cleanupPrint() {
    if (reportEl) { reportEl.remove(); reportEl = null; }
    if (themeSaved) {
      if (themeSaved.value === null) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', themeSaved.value);
      themeSaved = null;
    }
  }
  function savePdf() {
    toast(t('pdf.hint'));
    setTimeout(() => window.print(), 300);
  }

  // ---------- Update check ----------
  // The one network request this page makes: it re-downloads this site's own files (same origin, nothing is
  // sent). Each file is read from the browser's saved copy first, then fetched again bypassing that copy, so
  // an old saved copy is replaced and detected. If anything differs, the page reloads with the new files.
  // It also runs once, quietly, each time the page loads (auto = true): silent unless a new version is found,
  // and it never reloads under someone who is already typing.
  const SITE_FILES = [location.href.split('#')[0], 'styles.css', 'theme.js', 'i18n.js', 'sample-data.js', 'app.js'];
  async function checkForUpdates(auto) {
    auto = auto === true; // the click handler passes an event
    const btn = $('#btn-update'), msg = $('#upd-msg');
    btn.disabled = true;
    msg.textContent = auto ? '' : t('upd.checking');
    try {
      const saved = await Promise.all(SITE_FILES.map((u) => fetch(u, { cache: 'force-cache' }).then((r) => r.text()).catch(() => null)));
      const fresh = await Promise.all(SITE_FILES.map((u) => fetch(u, { cache: 'reload' }).then((r) => { if (!r.ok) throw new Error(r.status); return r; })));
      const bodies = await Promise.all(fresh.map((r) => r.text()));
      const changed = bodies.some((b, i) => saved[i] !== null && saved[i] !== b);
      // Also catches a page that is older than the copy now saved (for example, updated by another tab).
      const lm = Date.parse(fresh[0].headers.get('last-modified') || '');
      const loaded = Date.parse(document.lastModified);
      const newer = !Number.isNaN(lm) && !Number.isNaN(loaded) && lm - loaded > 1500;
      if (changed || newer) {
        const el = document.activeElement;
        if (auto && (document.querySelector('.dlg-back') || (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)))) {
          msg.textContent = t('upd.foundLater'); // the user is busy: let them reload when ready
          btn.disabled = false;
          return;
        }
        msg.textContent = t('upd.found');
        setTimeout(() => location.reload(), auto ? 300 : 600);
        return;
      }
      msg.textContent = auto ? '' : t('upd.latest');
    } catch (e) {
      msg.textContent = auto ? '' : t('upd.fail');
    }
    btn.disabled = false;
  }

  // ---------- Wire up ----------
  function init() {
    load();
    document.querySelectorAll('[data-filterbar]').forEach((bar) => bar.setAttribute('role', 'group'));
    $('#btn-add').addEventListener('click', addApp);
    $('#btn-add2').addEventListener('click', addApp);
    $('#btn-trend').addEventListener('click', () => {
      const next = !trendOn();
      try { if (next) localStorage.removeItem(TREND_KEY); else localStorage.setItem(TREND_KEY, '0'); } catch (e) { toast(t('save.error')); return; }
      renderMatrix();
    });
    $('#btn-help').addEventListener('click', openHelpDialog);
    $('#btn-strategy').addEventListener('click', openStrategyDialog);
    $('#btn-export').addEventListener('click', exportCSV);
    $('#btn-sample').addEventListener('click', loadSample);
    $('#btn-clear').addEventListener('click', clearAll);
    $('#btn-theme').addEventListener('click', () => {
      const next = THEMES[(THEMES.indexOf(readTheme()) + 1) % THEMES.length];
      try { if (next === 'auto') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next); } catch (e) { toast(t('theme.error')); }
      applyTheme(next);
    });
    document.querySelectorAll('.lang-switch [data-lang]').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
    $('#btn-update').addEventListener('click', () => checkForUpdates());
    $('#btn-pdf').addEventListener('click', savePdf);
    window.addEventListener('beforeprint', preparePrint);
    window.addEventListener('afterprint', cleanupPrint);
    $('#file-import').addEventListener('change', onImportFile);
    $('#btn-import-replace').addEventListener('click', () => {
      if (apps.length && !window.confirm(t('imp.confirmReplace', { n: apps.length }))) return;
      finishImport('replace');
    });
    $('#btn-import-add').addEventListener('click', () => finishImport('add'));
    $('#btn-import-cancel').addEventListener('click', () => { pendingImport = null; $('#import-bar').hidden = true; });

    // Keep several open tabs of this site in step.
    window.addEventListener('storage', (e) => {
      if (e.key === KEY) { load(); renderAll(); }
      else if (e.key === THEME_KEY || e.key === null) applyTheme(readTheme());
      if (e.key === TREND_KEY || e.key === null) renderMatrix();
      if (e.key === LANG_KEY || e.key === null) { lang = detectLang(); applyLang(); }
    });

    // Redraw the timeline when its width changes.
    let lastW = 0, raf = 0;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width);
      if (w === lastW) return;
      lastW = w;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(renderTimeline);
    });
    ro.observe($('#timeline'));
    let lastTw = 0, rafTw = 0;
    new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width);
      if (w === lastTw) return;
      lastTw = w;
      cancelAnimationFrame(rafTw);
      rafTw = requestAnimationFrame(() => {
        if (wantCompactNotes() !== compactNotes) renderTable(); // crossed the inline / popup threshold
        else document.querySelectorAll('#tbody .note-text').forEach(autosize);
      });
    }).observe($('#table-card'));

    applyLang(); // fills in every piece of text and draws the page
    checkForUpdates(true); // quiet check on every page load
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
