// ==UserScript==
// @name         HR Price Calculator Public
// @namespace    hr-price-calculator-public
// @version      1.20.2
// @description  Calculates Horse Reality sale prices (Starting Bid, Buy Out, stud fee) from the horse page and the data HRToolkit shows there.
// @match        https://*.horsereality.com/*
// @match        https://horsereality.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      raw.githubusercontent.com
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @updateURL    https://raw.githubusercontent.com/iskierka-codes/HR-Price-Calculator/refs/heads/main/hr-price-calculator.user.js
// @downloadURL  https://raw.githubusercontent.com/iskierka-codes/HR-Price-Calculator/refs/heads/main/hr-price-calculator.user.js
// ==/UserScript==

(function () {
  'use strict';
  /* ---- storage + settings shim: replaces chrome.storage / chrome.runtime of the browser extension ---- */
  const PFX = 'hrpcpub:', listeners = [];
  const gget = function (k) {
    try { if (typeof GM_getValue === 'function') return GM_getValue(PFX + k, null); } catch (e) { /* fall through */ }
    try { return localStorage.getItem(PFX + k); } catch (e) { return null; }
  };
  const gset = function (k, v) {
    try { if (typeof GM_setValue === 'function') { GM_setValue(PFX + k, v); return; } } catch (e) { /* fall through */ }
    try { localStorage.setItem(PFX + k, v); } catch (e) { /* ignore */ }
  };
  const chrome = {
    storage: {
      local: {
        get: function (keys, cb) {
          const list = keys == null ? [] : (Array.isArray(keys) ? keys : [keys]), out = {};
          list.forEach(function (k) { const raw = gget(k); if (raw) { try { out[k] = JSON.parse(raw); } catch (e) { /* ignore */ } } });
          if (cb) cb(out);
        },
        set: function (obj, cb) {
          const ch = {};
          Object.keys(obj).forEach(function (k) { gset(k, JSON.stringify(obj[k])); ch[k] = { newValue: obj[k] }; });
          listeners.forEach(function (f) { try { f(ch, 'local'); } catch (e) { /* ignore */ } });
          if (cb) cb();
        }
      },
      onChanged: { addListener: function (f) { listeners.push(f); } }
    },
    runtime: { getManifest: function () { return { version: '1.20.2 test' }; } }
  };

  /* ---- optional: shared record values (off by default; loads one small JSON file from the address the user enters) ---- */
  const SKEY = 'hrpc_shared';
  const SHARED_URL = 'https://raw.githubusercontent.com/iskierka-codes/HR-Price-Calculator/refs/heads/main/records.json';
  const sharedState = function () { const raw = gget(SKEY); let v = null; try { v = raw ? JSON.parse(raw) : null; } catch (e) { v = null; } return v || { url: '', on: true, data: null, fetched: 0, status: '' }; };   // on by default until the user switches it off
  const sharedSave = function (st) { gset(SKEY, JSON.stringify(st)); };
  const notifySettings = function () {
    const raw = gget('hrpc_settings'); let v = null; try { v = raw ? JSON.parse(raw) : null; } catch (e) { v = null; }
    listeners.forEach(function (f) { try { f({ hrpc_settings: { newValue: v } }, 'local'); } catch (e) { /* ignore */ } });
  };
  const okNum = function (v, lo, hi) { return typeof v === 'number' && isFinite(v) && v >= lo && v <= hi; };
  function cleanShared(j) {      // whitelist: only record values, sane ranges, nothing else is taken over
    if (!j || typeof j !== 'object' || !j.breeds || typeof j.breeds !== 'object') return null;
    const out = { updated: String(j.updated || '').slice(0, 40), breeds: {} };
    Object.keys(j.breeds).slice(0, 40).forEach(function (name) {
      const s = j.breeds[name], o = {}; if (!s || typeof s !== 'object') return;
      if (okNum(s.topConf, 0, 100)) o.topConf = s.topConf;
      if (okNum(s.topGP, 0, 1000)) o.topGP = s.topGP;
      if (okNum(s.topBT, 0, 100)) o.topBT = s.topBT;
      if (Array.isArray(s.disciplines)) o.disciplines = s.disciplines.slice(0, 20).filter(function (d) { return d && typeof d.name === 'string' && okNum(d.top, 0, 100); }).map(function (d) { return { name: d.name.slice(0, 40), top: d.top }; });
      out.breeds[String(name).slice(0, 60)] = o;
    });
    if (okNum(j.bookEpoch, 1, 4e9)) out.bookEpoch = j.bookEpoch;
    if (Array.isArray(j.retired)) out.retired = j.retired.slice(-1000).map(String).filter(function (x) { return /^[0-9]{4,10}$/.test(x); });      // horses reported as retired: they leave every record book
    const fx = cleanFix({ fixes: j.fixes }); if (fx && fx.length) out.fixes = fx;      // record values that were taken away (a retired horse held them): replaced by the next best value
    if (j.book && typeof j.book === 'object') {     // record book: the best three mares / stallions per breed and value
      out.book = {};
      Object.keys(j.book).slice(0, 40).forEach(function (name) {
        const bb = j.book[name], ob = {}; if (!bb || typeof bb !== 'object') return;
        ['Mare', 'Stallion'].forEach(function (sx) {
          const s = bb[sx]; if (!s || typeof s !== 'object') return; const os = {};
          Object.keys(s).slice(0, 12).forEach(function (key) {
            if (!(key === 'topConf' || key === 'topGP' || key === 'topBT' || (key.indexOf('disc:') === 0 && key.length <= 45)) || !Array.isArray(s[key])) return;
            const lo = 0, hi = key === 'topGP' ? 1000 : 100;
            const l = s[key].slice(0, 3).filter(function (e) { return e && okNum(e.v, lo, hi) && /^[0-9]{4,10}$/.test(String(e.id)); }).map(function (e) { return { v: e.v, id: String(e.id), name: String(e.name || '').replace(/[<>]/g, '').slice(0, 60), t: Array.isArray(e.t) ? e.t.slice(0, 2).map(function (x) { return okNum(x, 0, 2000) ? x : 0; }) : [] }; });
            if (l.length) os[key] = l;
          });
          if (Object.keys(os).length) ob[sx] = os;
        });
        if (Object.keys(ob).length) out.book[String(name).slice(0, 60)] = ob;
      });
    }
    return out;
  }
  function sharedCheck(cb) {
    fixCheck(true);
    ratesCheck(true);
    ratingsCheck(true);      // the rating table has its own file and loads together with the records
    const st = sharedState(); const done = function (msg, data) { const s = sharedState(); s.status = msg; if (data) { s.data = data; s.fetched = Date.now(); } sharedSave(s); if (data) notifySettings(); if (cb) cb(); };
    if (!st.on) { done('Off.'); return; }
    const handle = function (status, text) {
      if (status < 200 || status >= 300) { done('Could not load the file (error ' + status + '). Your own values are used.'); return; }
      if (String(text).length > 3000000) { done('The file is too large. Your own values are used.'); return; }
      let j = null; try { j = JSON.parse(text); } catch (e) { j = null; }
      const c = cleanShared(j);
      if (!c || !Object.keys(c.breeds).length) { done('The file does not look right. Your own values are used.'); return; }
      done('Loaded ' + new Date().toLocaleString() + (c.updated ? ' (file dated ' + c.updated + ')' : '') + ': ' + Object.keys(c.breeds).join(', '), c);
    };
    try {
      if (typeof GM_xmlhttpRequest === 'function') GM_xmlhttpRequest({ method: 'GET', url: SHARED_URL + '?t=' + Date.now(), timeout: 15000, onload: function (r) { handle(r.status, r.responseText); }, onerror: function () { done('Could not reach the address. Your own values are used.'); }, ontimeout: function () { done('The address did not answer in time. Your own values are used.'); } });
      else fetch(SHARED_URL + '?t=' + Date.now()).then(function (r) { return r.text().then(function (t) { handle(r.status, t); }); }).catch(function () { done('Could not reach the address. Your own values are used.'); });
    } catch (e) { done('Could not load the file. Your own values are used.'); }
  }
  chrome.hrpcShared = {
    get: sharedState,
    set: function (url, on) { const s = sharedState(); s.url = SHARED_URL; s.on = !!on; if (!on) { s.data = null; s.status = 'Off.'; } sharedSave(s); if (!on) notifySettings(); },
    check: sharedCheck
  };
  /* ---- corrections: corrections.json (kept by hand, never rewritten by the collector) replaces a wrong record value, but only where the saved value is exactly the wrong one ---- */
  const FIXKEY = 'hrpc_fix', FIX_URL = 'https://raw.githubusercontent.com/iskierka-codes/HR-Price-Calculator/refs/heads/main/corrections.json';
  let fixBusy = false;
  const fixState = function () { const raw = gget(FIXKEY); let v = null; try { v = raw ? JSON.parse(raw) : null; } catch (e) { v = null; } return v && Array.isArray(v.list) ? v : { t: 0, list: [] }; };
  function cleanFix(j) {
    if (!j || !Array.isArray(j.fixes)) return null;
    const ok = /^(topConf|topGP|topBT|disc:[A-Za-z ]{2,40})$/;
    return j.fixes.slice(0, 200).filter(function (f) { return f && typeof f.breed === 'string' && f.breed.length <= 60 && typeof f.key === 'string' && ok.test(f.key) && okNum(f.from, 0, 1000) && okNum(f.to, 0, 1000) && f.to < f.from; }).map(function (f) { return { breed: f.breed, key: f.key, from: f.from, to: f.to }; });
  }
  function fixCheck(force) {      // at most every six hours; a failed try waits five minutes
    const st = fixState(); if (fixBusy || (!force && st.t && Date.now() - st.t < 6 * 3600 * 1000)) return;
    fixBusy = true;
    const done = function (list) { fixBusy = false; const n = fixState(); gset(FIXKEY, JSON.stringify(list ? { t: Date.now(), list: list } : { t: Date.now() - 6 * 3600 * 1000 + 5 * 60000, list: n.list })); };
    const handle = function (status, text) { if (status === 404) { done([]); return; } if (status < 200 || status >= 300 || String(text).length > 200000) { done(null); return; } let j = null; try { j = JSON.parse(text); } catch (e) { j = null; } done(cleanFix(j)); };
    const url = FIX_URL + '?t=' + Date.now();
    try {
      if (typeof GM_xmlhttpRequest === 'function') GM_xmlhttpRequest({ method: 'GET', url: url, timeout: 15000, onload: function (r) { handle(r.status, r.responseText); }, onerror: function () { done(null); }, ontimeout: function () { done(null); } });
      else fetch(url).then(function (r) { return r.text().then(function (t) { handle(r.status, t); }); }).catch(function () { done(null); });
    } catch (e) { done(null); }
  }
  function applyFix(S, breed) {
    const sd = sharedState(), sfx = (sd.on && sd.data && Array.isArray(sd.data.fixes)) ? sd.data.fixes : [];
    fixState().list.concat(sfx).forEach(function (f) {
      if (f.breed !== breed) return;
      if (f.key.indexOf('disc:') === 0) { (S.disciplines || []).forEach(function (d) { if (d.name === f.key.slice(5) && Math.abs(Number(d.top) - f.from) < 1e-9) d.top = f.to; }); }
      else if (Math.abs(Number(S[f.key]) - f.from) < 1e-9) S[f.key] = f.to;
    });
  }
  window.__hrpcShared = function (S, breed) { try { sharedHigher(S, breed); } catch (e) { /* ignore */ } try { applyFix(S, breed); } catch (e) { /* ignore */ } };     // called whenever the settings of a breed are loaded: higher record wins, then the corrections
  function sharedHigher(S, breed) {
    const st = sharedState(); if (!st.on || !st.data || !st.data.breeds) return;
    const b = st.data.breeds[breed]; if (!b) return;
    ['topConf', 'topGP', 'topBT'].forEach(function (k) { if (typeof b[k] === 'number' && b[k] > (Number(S[k]) || 0)) S[k] = b[k]; });
    if (Array.isArray(b.disciplines) && Array.isArray(S.disciplines)) S.disciplines = S.disciplines.map(function (d) { const x = b.disciplines.find(function (y) { return y.name === d.name; }); return x && x.top > d.top ? { name: d.name, top: x.top } : d; });
  }
  window.__hrpcSharedBreeds = function () { const st = sharedState(); if (!(st.on && st.data)) return []; const s = {}; Object.keys(st.data.breeds || {}).forEach(function (n) { s[n] = 1; }); Object.keys(st.data.book || {}).forEach(function (n) { s[n] = 1; }); return Object.keys(s); };
  window.__hrpcSharedBook = function () { const st = sharedState(); return (st.on && st.data && st.data.book) ? { stamp: st.fetched || 0, book: st.data.book, epoch: st.data.bookEpoch || 0, retired: st.data.retired || [] } : null; };
  window.__hrpcSharedInfo = function () {
    const st = sharedState(); if (!st.on) return 'Shared record file: switched off (Settings, Records).';
    if (!st.data) return 'Shared record file: not loaded yet. Open Settings, Records, "Save and check now".';
    let n = 0; const b = st.data.book || {}; Object.keys(b).forEach(function (br) { ['Mare', 'Stallion'].forEach(function (sx) { Object.keys((b[br] || {})[sx] || {}).forEach(function (k) { n += b[br][sx][k].length; }); }); });
    return 'Shared record file loaded ' + new Date(st.fetched || 0).toLocaleString() + (st.data.updated ? ' (file dated ' + st.data.updated + ')' : '') + ': ' + n + ' record book entries.';
  };
  setTimeout(function () { try { fixCheck(false); } catch (e) { /* ignore */ } try { ratingsCheck(false); } catch (e) { /* ignore */ } const st = sharedState(); if (st.on && (!st.data || Date.now() - (st.fetched || 0) > 6 * 3600 * 1000)) sharedCheck(); }, 2500);
  /* ---- optional: report new records to the creator (Google Form). Only values read from the horse page that are above the shared record file; never manual entries. ---- */
  const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxTo-KnpfQgmSCJdedzpH7NaYp7tW8q1zOM-LLq7ACjp4x1DSJIvetpN1ayWx6rmBORCA/exec';      // Google Apps Script web app that collects the reports (empty = reporting is off)
  const RKEY = 'hrpc_report';
  const reportState = function () { const raw = gget(RKEY); let v = null; try { v = raw ? JSON.parse(raw) : null; } catch (e) { v = null; } v = v || {}; if (v.mode !== 'auto' && v.mode !== 'off') v.mode = 'ask'; v.sent = v.sent || {}; return v; };
  const reportSave = function (s) { gset(RKEY, JSON.stringify(s)); };
  const pending = {}, pendingName = {};       // asked / sent in this page session: key -> highest value / name
  function sendReport(breed, its, done) {      // one request for all values of one horse (fast: the script starts once and writes once)
    const f = its[0];
    const fd = [['breed', breed], ['sex', f.sex], ['id', f.id], ['name', f.name || ''], ['version', 'Public 1.20.2 test'], ['items', its.map(function (x) { return x.key + '=' + x.value + (Array.isArray(x.t) && x.t.some(function (y) { return typeof y === 'number' && isFinite(y); }) ? '|' + x.t.slice(0, 2).map(function (y) { return typeof y === 'number' && isFinite(y) ? y : 0; }).join('|') : ''); }).join(';')]].map(function (x) { return x[0] + '=' + encodeURIComponent(x[1]); });
    const body = fd.join('&');
    const ok = function () { const s = reportState(); s.sentName = s.sentName || {}; its.forEach(function (it) { const k = breed + '|' + it.sex + '|' + it.key + '|' + it.id; s.sent[k] = Math.max(s.sent[k] || 0, it.value); s.sentName[k] = String(it.name || '').replace(/[<>=+@]/g, '').replace(/^[-\s]+/, '').slice(0, 60); }); const sn = Object.keys(s.sentName); if (sn.length > 3000) sn.slice(0, sn.length - 3000).forEach(function (q) { delete s.sentName[q]; }); reportSave(s); if (done) done(true); };
    const fail = function () { if (done) done(false); };
    try {
      if (typeof GM_xmlhttpRequest === 'function') GM_xmlhttpRequest({ method: 'POST', url: SCRIPT_URL, data: body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30000, onload: function (r) { if (r.status >= 200 && r.status < 400) ok(); else fail(); }, onerror: fail, ontimeout: fail });
      else fetch(SCRIPT_URL, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body }).then(ok).catch(fail);
    } catch (e) { fail(); }
  }
  function reportBanner(breed, items) {
    const old = document.getElementById('hrpc-report'); if (old) old.remove();
    const F = 'Roboto,Arial,sans-serif';
    const wrap = document.createElement('div'); wrap.id = 'hrpc-report';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgba(16,32,34,.55);display:flex;align-items:center;justify-content:center;padding:14px;font-family:' + F;
    const box = document.createElement('div');
    box.style.cssText = 'background:#fff;color:#111;border:1px solid #9fb3b2;border-radius:10px;box-shadow:0 4px 18px rgba(0,0,0,.4);max-width:400px;width:100%;box-sizing:border-box;overflow:hidden;max-height:92vh;overflow-y:auto';
    const hd = document.createElement('div'); hd.style.cssText = 'background:#1e3c3e;color:#fff;padding:11px 14px;font-size:17px;font-weight:700'; hd.textContent = 'New top-3 result';
    const body = document.createElement('div'); body.style.cssText = 'padding:12px 14px 14px';
    const sub = document.createElement('div'); sub.style.cssText = 'font-size:13px;color:#5b6b6a;margin-bottom:4px'; sub.textContent = breed + ' - ' + (items[0].sex === 'Stallion' ? 'stallion' : 'mare') + (items[0].name ? ' - ' + items[0].name : '');
    const rows = document.createElement('div');
    items.forEach(function (it, i) {
      const r = document.createElement('div'); r.style.cssText = 'display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:7px 0;font-size:15px;' + (i ? 'border-top:1px solid #e3ecec' : '');
      const a = document.createElement('span'); a.textContent = it.label;
      const v = document.createElement('span'); v.style.cssText = 'font-weight:700;color:#1e3c3e;text-align:right';
      if (it.ref) { const o = document.createElement('span'); o.style.cssText = 'font-weight:400;color:#7b8a89;margin-right:6px'; o.textContent = it.ref + ' →'; v.appendChild(o); }
      v.appendChild(document.createTextNode(String(it.value)));
      r.appendChild(a); r.appendChild(v); rows.appendChild(r);
    });
    const d = document.createElement('div'); d.style.cssText = 'font-size:12.5px;line-height:1.45;color:#5b6b6a;margin:10px 0 12px'; d.textContent = 'This horse holds a top-3 place of its breed in your record book. Please send it to the creator, so the shared record book stays up to date for everyone. Only the breed, sex, value, horse name and the horse ID (link) are sent.';
    const row = document.createElement('div');
    const mk = function (txt, main, fn) { const bt = document.createElement('button'); bt.textContent = txt; bt.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:0 0 7px;border:1px solid #1e3c3e;border-radius:5px;padding:' + (main ? '12px' : '9px') + ' 10px;font:' + (main ? '700 15px' : '500 13px') + ' ' + F + ';cursor:pointer;' + (main ? 'background:#1e3c3e;color:#fff' : 'background:#fff;color:#1e3c3e'); bt.onclick = fn; row.appendChild(bt); return bt; };
    const close = function () { wrap.remove(); };
    const run = function () {      // the banner closes at once; the sending goes on in the background (a value that could not be sent is simply offered again next time)
      hd.textContent = 'Thank you'; row.textContent = ''; d.textContent = 'Sent in the background.';
      sendReport(breed, items);
      setTimeout(close, 900);
    };
    mk('Send this record', true, run);
    mk('Not now', false, function () { const s = reportState(); s.declined = s.declined || {}; items.forEach(function (it) { const dk = breed + '|' + it.sex + '|' + it.key + '|' + it.id; s.declined[dk] = Math.max(s.declined[dk] || 0, it.value); }); reportSave(s); close(); });
    mk('Always send automatically', false, function () { const s = reportState(); s.mode = 'auto'; reportSave(s); run(); });
    body.appendChild(sub); body.appendChild(rows); body.appendChild(d); body.appendChild(row);
    box.appendChild(hd); box.appendChild(body); wrap.appendChild(box); document.body.appendChild(wrap);
  }
  const pendingRet = {};
  if (true) window.__hrpcDbg = function (t, ms) { try { const q = document.getElementById('hrpc-dbg'); if (q) q.remove(); const d = document.createElement('div'); d.id = 'hrpc-dbg'; d.textContent = t; d.style.cssText = 'position:fixed;left:6px;right:6px;bottom:70px;z-index:2147483647;background:#1e3c3e;color:#fff;font:600 11px Roboto,Arial,sans-serif;padding:8px;border-radius:8px;text-align:left;white-space:pre-wrap;word-break:break-all;max-height:60vh;overflow:auto'; document.body.appendChild(d); d.addEventListener('click', function () { d.remove(); }); setTimeout(function () { d.remove(); }, ms || 4000); } catch (e) { /* ignore */ } };      // test version only
  function postForm(body, ok, fail) {      // the same transport as the record reports
    try {
      if (typeof GM_xmlhttpRequest === 'function') GM_xmlhttpRequest({ method: 'POST', url: SCRIPT_URL, data: body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30000, onload: function (r) { if (r.status >= 200 && r.status < 400) ok(); else fail(); }, onerror: fail, ontimeout: fail });
      else fetch(SCRIPT_URL, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body }).then(ok).catch(fail);
    } catch (e) { fail(); }
  }
  window.__hrpcReportRetired = function (id) {      // a retired horse that is (or was) in a record book: tell the collector once, so it leaves the shared book too
    if (!SCRIPT_URL || !/^\d{4,10}$/.test(String(id))) return;
    const rs = reportState(); if (rs.mode === 'off') return;
    if ((rs.retired || {})[id] || pendingRet[id]) return;
    pendingRet[id] = 1;
    postForm('kind=retired&id=' + encodeURIComponent(id) + '&version=' + encodeURIComponent('Public 1.20.2 test'), function () { const s = reportState(); s.retired = s.retired || {}; s.retired[id] = 1; const ks = Object.keys(s.retired); if (ks.length > 3000) ks.slice(0, ks.length - 3000).forEach(function (q) { delete s.retired[q]; }); reportSave(s); }, function () { delete pendingRet[id]; });
  };
  window.__hrpcReportBook = function (breed, sex, added, id, name) {     // a horse page entered the local record book: offer to report it if it is also among the best three of the shared book
    if (!SCRIPT_URL) return;
    const rs = reportState(); if (rs.mode === 'off') return;
    const st = sharedState(), sb = st.on && st.data ? st.data : null, fresh = [];
    const nn = function (t) { return String(t || '').replace(/[<>=+@]/g, '').replace(/^[-\s]+/, '').slice(0, 60); };      // the collector cleans names like this: compare the cleaned names
    added.forEach(function (it) {      // every value that holds a place in the local top 3 is reported; the collector decides what really counts
      const list = (((sb && sb.book || {})[breed] || {})[sex] || {})[it.key] || [];
      const have = list.filter(function (x) { return x.id === id && x.v >= it.value - 1e-6; })[0];
      const k = breed + '|' + sex + '|' + it.key;
      if (have) {      // the shared book already has exactly this value: only a changed name (e.g. a foal that got its name) is worth another report, once per name
        const cn = nn(name), nk = k + '|' + id;
        if (!cn || nn(have.name) === cn || (rs.sentName || {})[nk] === cn || pendingName[nk] === cn) return;
        pendingName[nk] = cn; fresh.push({ key: it.key, label: it.label, value: it.value, sex: sex, id: id, name: name, t: it.t });
        return;
      }
      if (it.value > (rs.sent[k + '|' + id] || 0) && it.value > ((rs.declined || {})[k + '|' + id] || 0) && it.value > (pending[k + '|' + id] || 0)) fresh.push({ key: it.key, label: it.label, value: it.value, sex: sex, id: id, name: name, t: it.t });
    });
    if (!fresh.length) return;
    fresh.forEach(function (it) { pending[breed + '|' + sex + '|' + it.key + '|' + id] = it.value; });
    if (rs.mode === 'auto') { sendReport(breed, fresh); return; }
    reportBanner(breed, fresh);
  };
  function sendBook(progress) {      // sends the whole local record book, one request per horse (sequential, so the collector is not flooded)
    let bk = null; try { bk = JSON.parse(gget('hrpc_book') || 'null'); } catch (e) { bk = null; }
    const byHorse = {};
    Object.keys((bk && bk.breeds) || {}).forEach(function (breed) { ['Mare', 'Stallion'].forEach(function (sx) {
      const s = bk.breeds[breed][sx] || {};
      Object.keys(s).forEach(function (key) { (s[key] || []).forEach(function (e) { const k = breed + '|' + sx + '|' + e.id; (byHorse[k] = byHorse[k] || { breed: breed, its: [] }).its.push({ key: key, value: e.v, id: String(e.id), name: e.name, sex: sx, t: e.t }); }); });
    }); });
    const jobs = Object.keys(byHorse).map(function (k) { return byHorse[k]; });
    let i = 0, failed = 0;
    if (!SCRIPT_URL || !jobs.length) { progress(0, 0, 0); return; }
    progress(0, jobs.length, 0);
    (function next() {
      if (i >= jobs.length) return;
      const j = jobs[i];
      sendReport(j.breed, j.its.slice(0, 12), function (ok) { if (!ok) failed++; i++; progress(i, jobs.length, failed); setTimeout(next, 250); });
    })();
  }
  chrome.hrpcReport = { get: reportState, set: function (mode) { const s = reportState(); s.mode = mode === 'auto' || mode === 'off' ? mode : 'ask'; reportSave(s); } };
  if (SCRIPT_URL) chrome.hrpcReport.sendBook = sendBook;
  chrome.hrpcReport.rebuildBook = function (cb) { const t0 = (sharedState().fetched || 0); chrome.hrpcShared.check(function () { const ok = (sharedState().fetched || 0) > t0; cb(ok && window.__hrpcRebuildBook ? window.__hrpcRebuildBook() : -1); }); };
  /* ---- rating statistics: send (ratings, all-time confo, horse ID) and fetch the table of all rating combinations (the breed does not matter) ---- */
  const STKEY = 'hrpc_stat', STSKEY = 'hrpc_stats';
  const statState = function () { const raw = gget(STKEY); let v = null; try { v = raw ? JSON.parse(raw) : null; } catch (e) { v = null; } v = v || {}; v.sent = v.sent || {}; if (v.q) Object.keys(v.q).forEach(function (k) { if (v.q[k].length === 3) v.q[k] = [v.q[k][1], v.q[k][2]]; }); return v; };      // an older queue entry [breed, code, confo] becomes [code, confo]
  const statSave = function (s) { gset(STKEY, JSON.stringify(s)); };
  const statShare = function () { const s = statState(); if (typeof s.share === 'boolean') return s.share; return reportState().mode !== 'off'; };      // on by default; "Never send" of the record book is respected
  const SENT_MAX = 5000, BATCH = 40, GAP = 4000;      // remembered horses, horses per request, pause between two requests
  let sTimer = null, okAt = 0;
  const statEv = function () { if (window.__hrpcStatEvent) { try { window.__hrpcStatEvent(); } catch (e) { /* ignore */ } } };
  window.__hrpcStatInfo = function (id, confo) { const s = statState(), o = s.sent[id]; if (o && confo <= o[0] + 1e-9) return 'sent'; if (s.q && s.q[id]) return 'queued'; return statShare() ? 'none' : 'off'; };
  window.__hrpcStatSendNow = function () { const s = statState(); delete s.fail; s.last = 0; statSave(s); clearTimeout(sTimer); sTimer = null; statFlush(); };
  window.__hrpcStatPending = function () { const s = statState(); return { n: Object.keys(s.q || {}).length, fail: !!s.fail, okAt: okAt }; };
  const statPlan = function (ms) { if (!sTimer) sTimer = setTimeout(statFlush, ms); };
  function statFlush() {
    sTimer = null;
    const s = statState(); s.q = s.q || {};
    if (!SCRIPT_URL || !statShare()) { if (Object.keys(s.q).length) { s.q = {}; statSave(s); } return; }
    const ids = Object.keys(s.q); if (!ids.length) return;
    const wait = Math.max(GAP - (Date.now() - (s.last || 0)), s.fail ? 5 * 60000 - (Date.now() - s.fail) : 0);
    if (wait > 0) { statPlan(wait + 100); return; }
    const its = ids.slice(0, BATCH).map(function (id) { return { id: id, code: s.q[id][0], c: s.q[id][1] }; });
    s.last = Date.now(); statSave(s);
    const enc = encodeURIComponent;
    const body = ['kind=stat', 'version=' + enc('Public 1.20.2 test'), 'items=' + enc(its.map(function (x) { return x.id + '|' + x.code + '|' + x.c; }).join(';'))].join('&');
    const ok = function () {
      const t = statState(); t.q = t.q || {}; const day = Math.floor(Date.now() / 864e5); delete t.fail;
      its.forEach(function (x) { const o = t.sent[x.id]; t.sent[x.id] = [Math.max(o ? o[0] : 0, x.c), day]; if (t.q[x.id] && t.q[x.id][1] <= x.c) delete t.q[x.id]; });
      const ks = Object.keys(t.sent); if (ks.length > SENT_MAX) ks.sort(function (a, b) { return t.sent[a][1] - t.sent[b][1]; }).slice(0, ks.length - SENT_MAX).forEach(function (k) { delete t.sent[k]; });
      statSave(t); okAt = Date.now(); statEv(); if (Object.keys(t.q).length) statPlan(GAP + 500);
    };
    const fail = function () { const t = statState(); t.fail = Date.now(); statSave(t); statEv(); statPlan(5 * 60000 + 100); };
    try {
      if (typeof GM_xmlhttpRequest === 'function') GM_xmlhttpRequest({ method: 'POST', url: SCRIPT_URL, data: body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30000, onload: function (r) { if (r.status >= 200 && r.status < 400) ok(); else fail(); }, onerror: fail, ontimeout: fail });
      else fetch(SCRIPT_URL, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body }).then(ok).catch(fail);
    } catch (e) { fail(); }
  }
  window.__hrpcStat = function (id, code, confo) {      // a horse page was read: queue it if it is new, or its all-time confo rose since the last report. The queue is kept in the storage, so it survives page changes.
    if (!SCRIPT_URL || !statShare() || !/^[0-9]{4,10}$/.test(String(id)) || !/^[0-9a-c]{7}$/.test(String(code)) || !(confo > 0) || confo > 100) return;
    confo = Math.round(confo * 1000) / 1000;
    const s = statState(); s.q = s.q || {};
    const old = s.sent[id]; if (old && confo <= old[0] + 1e-9) return;
    if (s.q[id] && s.q[id][1] >= confo) return;
    if (Object.keys(s.q).length >= 2000) return;      // never grow without a limit
    s.q[id] = [String(code), confo]; statSave(s);
    statPlan(1000); statEv();
  };
  if (SCRIPT_URL) { try { if (Object.keys(statState().q || {}).length) statPlan(1000); } catch (e) { /* ignore */ } }
  let stMem = null; const fetching = {};
  const statsAll = function () { if (stMem) return stMem; const raw = gget(STSKEY); let v = null; try { v = raw ? JSON.parse(raw) : null; } catch (e) { v = null; } return (stMem = v || {}); };
  function cleanStats(j) {      // whitelist: only codes of seven characters and plausible numbers
    if (!j || j.ok !== true || !j.combos || typeof j.combos !== 'object') return null;
    const out = {};
    Object.keys(j.combos).slice(0, 20000).forEach(function (k) {
      const a = j.combos[k]; if (!/^[0-9a-c]{7}$/.test(k) || !Array.isArray(a) || (a.length !== 4 && a.length !== 8)) return;
      if (!a.every(function (x) { return typeof x === 'number' && isFinite(x); }) || !(a[0] > 0) || a[1] < 0 || a[3] > 100 || a[1] > a[3]) return;
      out[k] = a;
    });
    return out;
  }
  const ALL = 'all';
  const REC = 'rec';
  const RATINGS_URL = 'https://raw.githubusercontent.com/iskierka-codes/HR-Price-Calculator/refs/heads/main/ratings.json';
  let ratBusy = false, ratFail = 0;
  function ratingsCheck(force) {      // the table of all rating combinations (own file on GitHub, updated every night): at most every six hours, "Load record file" forces it
    const rec = statsAll()[REC]; if (ratBusy || (ratFail && Date.now() - ratFail < 5 * 60000)) return;
    if (!force && rec && rec.t && Date.now() - rec.t < 6 * 3600 * 1000) return;
    ratBusy = true;
    const done = function (map) { ratBusy = false; if (map) { ratFail = 0; try { statSetRec(map); } catch (e) { /* ignore */ } } else ratFail = Date.now(); };
    const handle = function (status, text) { if (status < 200 || status >= 300 || String(text).length > 2000000) { done(null); return; } let j = null; try { j = JSON.parse(text); } catch (e) { j = null; } const m = j && j.combos ? cleanStats({ ok: true, combos: j.combos }) : null; done(m && Object.keys(m).length ? m : null); };
    const url = RATINGS_URL + '?t=' + Date.now();
    try {
      if (typeof GM_xmlhttpRequest === 'function') GM_xmlhttpRequest({ method: 'GET', url: url, timeout: 20000, onload: function (r) { handle(r.status, r.responseText); }, onerror: function () { done(null); }, ontimeout: function () { done(null); } });
      else fetch(url).then(function (r) { return r.text().then(function (t) { handle(r.status, t); }); }).catch(function () { done(null); });
    } catch (e) { done(null); }
  }
  function statSetRec(map) { const c = statsAll(); c[REC] = { t: Date.now(), data: map }; gset(STSKEY, JSON.stringify(c)); if (window.__hrpcStatChanged) { try { window.__hrpcStatChanged(); } catch (e) { /* ignore */ } } }      // rating table from ratings.json
  function statsFetch() {
    const breed = ALL, c0 = statsAll()[ALL]; if (!SCRIPT_URL || fetching[breed] || (c0 && c0.f && Date.now() - c0.f < 5 * 60000)) return; fetching[breed] = true;      // after a failed try, wait five minutes
    const done = function (data) {
      delete fetching[breed]; const c = statsAll(), old = c[breed];
      c[breed] = data ? { t: Date.now(), data: data } : { t: old ? old.t : 0, data: old ? old.data : null, f: Date.now() };
      const ks = Object.keys(c); if (ks.length > 12) ks.sort(function (a, b) { return (c[a].t || 0) - (c[b].t || 0); }).slice(0, ks.length - 12).forEach(function (k) { delete c[k]; });
      gset(STSKEY, JSON.stringify(c));
      if (window.__hrpcStatChanged) { try { window.__hrpcStatChanged(); } catch (e) { /* ignore */ } }
    };
    const handle = function (status, text) { if (status < 200 || status >= 300 || String(text).length > 2000000) { done(null); return; } let j = null; try { j = JSON.parse(text); } catch (e) { j = null; } done(cleanStats(j)); };
    const url = SCRIPT_URL + '?stats=all';
    try {
      if (typeof GM_xmlhttpRequest === 'function') GM_xmlhttpRequest({ method: 'GET', url: url, timeout: 20000, onload: function (r) { handle(r.status, r.responseText); }, onerror: function () { done(null); }, ontimeout: function () { done(null); } });
      else fetch(url).then(function (r) { return r.text().then(function (t) { handle(r.status, t); }); }).catch(function () { done(null); });
    } catch (e) { done(null); }
  }
  window.__hrpcStatLookup = function (code) {
    const rec = statsAll()[REC]; ratingsCheck(false);
    if (rec && rec.data) { const r = rec.data[code]; return r ? { n: r[0], min: r[1], avg: r[2], max: r[3], q: r.length === 8 ? r.slice(4, 8) : null } : null; }      // table from ratings.json: no request to the collector
    const c = statsAll()[ALL], e = c && c.data && c.data[code], age = c && c.t ? Date.now() - c.t : Infinity;
    if (age > (e && e[0] >= 10 ? 3600 * 1000 : 10 * 60 * 1000)) statsFetch();      // table of the collector: refreshed after an hour, after ten minutes while this combination has fewer than ten horses or is missing
    if (!e) return null;
    return { n: e[0], min: e[1], avg: e[2], max: e[3], q: e.length === 8 ? e.slice(4, 8) : null };
  };
  window.__hrpcStatState = function () { const rec = statsAll()[REC]; if (rec && rec.data) return 'ready'; const c = statsAll()[ALL]; return c ? 'ready' : 'loading'; };
  window.__hrpcStatNotice = function () { return !!SCRIPT_URL && !statState().notice && statShare(); };
  window.__hrpcStatNoticeDone = function () { const s = statState(); s.notice = true; statSave(s); };
  /* ---- exchange rates for everyone: a visit to the Currency Exchange reports the price (only currency and price), the collector publishes the middle value of the day in rates.json ---- */
  const RATEKEY = 'hrpc_rates', RATES_URL = 'https://raw.githubusercontent.com/iskierka-codes/HR-Price-Calculator/refs/heads/main/rates.json';
  const rateState = function () { const raw = gget(RATEKEY); let v = null; try { v = raw ? JSON.parse(raw) : null; } catch (e) { v = null; } v = v || {}; v.seen = v.seen || {}; v.sent = v.sent || {}; v.data = v.data || {}; return v; };      // auto: switch, seen: time of the rate in use, sent: last report, data: shared rates
  const rateSave = function (s) { gset(RATEKEY, JSON.stringify(s)); };
  const rateBusy = {}; let rateLoad = false;
  window.__hrpcRateAuto = function () { return rateState().auto !== false; };
  window.__hrpcRateSeen = function (cur, t) { const s = rateState(); if (!(s.seen[cur] >= t)) { s.seen[cur] = t; rateSave(s); } };
  window.__hrpcRateShared = function () {      // shared rates that are newer than the rate in use
    const s = rateState(), o = {}; if (s.auto === false) return o;
    Object.keys(s.data).forEach(function (c) { if (s.data[c].t > (s.seen[c] || 0)) o[c] = s.data[c]; }); return o;
  };
  window.__hrpcRateReport = function (cur, v) {      // the same price at most every six hours, a new price at most every 30 minutes
    if (!SCRIPT_URL || !statShare() || rateBusy[cur] || !/^(DP|FT|WT)$/.test(cur) || !okNum(v, 1, 1000000)) return;
    const o = rateState().sent[cur], age = o ? Date.now() - o.t : Infinity; if (o && age >= 0 && age < (o.v === v ? 6 * 3600 * 1000 : 30 * 60000)) return;
    rateBusy[cur] = 1; const body = 'kind=rate&version=' + encodeURIComponent('Public 1.20.2 test') + '&items=' + encodeURIComponent(cur + '=' + v);
    const ok = function () { delete rateBusy[cur]; const s = rateState(); s.sent[cur] = { v: v, t: Date.now() }; rateSave(s); }, fail = function () { setTimeout(function () { delete rateBusy[cur]; }, 60000); };
    try {
      if (typeof GM_xmlhttpRequest === 'function') GM_xmlhttpRequest({ method: 'POST', url: SCRIPT_URL, data: body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30000, onload: function (r) { if (r.status >= 200 && r.status < 400 && /"ok":\s*true/.test(String(r.responseText))) ok(); else fail(); }, onerror: fail, ontimeout: fail });
      else fetch(SCRIPT_URL, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body }).then(ok).catch(fail);
    } catch (e) { fail(); }
  };
  function ratesCheck(force) {      // at most every six hours; a failed try waits 30 minutes
    const s0 = rateState(); if (rateLoad || s0.auto === false || (!force && s0.t && Date.now() - s0.t < 6 * 3600 * 1000)) return;
    rateLoad = true;
    const done = function (d) { rateLoad = false; const s = rateState(); if (d) { s.data = d; s.t = Date.now(); } else s.t = Date.now() - 6 * 3600 * 1000 + 30 * 60000; rateSave(s); };
    const handle = function (status, text) {
      if (status < 200 || status >= 300 || String(text).length > 20000) { done(null); return; } let j = null; try { j = JSON.parse(text); } catch (e) { j = null; }
      if (!j || !j.rates || typeof j.rates !== 'object') { done(null); return; } const o = {};
      ['DP', 'FT', 'WT'].forEach(function (c) { const x = j.rates[c]; if (x && okNum(x.v, 1, 1000000) && okNum(x.t, 1.6e12, Date.now() + 864e5)) o[c] = { v: x.v, t: x.t }; }); done(o);
    };
    const url = RATES_URL + '?t=' + Date.now();
    try {
      if (typeof GM_xmlhttpRequest === 'function') GM_xmlhttpRequest({ method: 'GET', url: url, timeout: 15000, onload: function (r) { handle(r.status, r.responseText); }, onerror: function () { done(null); }, ontimeout: function () { done(null); } });
      else fetch(url).then(function (r) { return r.text().then(function (t) { handle(r.status, t); }); }).catch(function () { done(null); });
    } catch (e) { done(null); }
  }
  setTimeout(function () { try { ratesCheck(false); } catch (e) { /* ignore */ } }, 2500);
  chrome.hrpcRates = { auto: function () { return window.__hrpcRateAuto(); }, set: function (on) { const s = rateState(); s.auto = !!on; rateSave(s); if (on) ratesCheck(true); } };
  chrome.hrpcStat = { get: function () { return { share: statShare() }; }, set: function (on) { const s = statState(); s.share = !!on; s.notice = true; statSave(s); } };
  const OPTIONS_HTML = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>HR Price Calculator - Settings</title>\n<style>\n .tabs{display:flex;overflow-x:auto;gap:4px;margin:0 0 10px;padding-bottom:4px;border-bottom:2px solid #cdd6d5;position:sticky;top:0;background:#f1f4f4;z-index:5}\n .tab{flex:0 0 auto;margin:0;padding:8px 12px;font-size:14px;border:1px solid #b9c6c5;border-bottom:none;background:#e3ecec;color:#1e3c3e;border-radius:8px 8px 0 0}\n .tab.on{background:#1e3c3e;color:#fff}\n .pane{display:none}\n #bar{position:sticky;bottom:0;background:#f1f4f4;padding:6px 0;border-top:1px solid #cdd6d5;max-width:720px}\n body{font-family:Roboto,Arial,sans-serif;margin:0;padding:12px;background:#f1f4f4;color:#111;font-size:14px}\n h1{font-size:18px;margin:4px 0 10px} h2{font-size:15px;margin:18px 0 6px;color:#1e3c3e}\n .card{background:#fff;border:1px solid #cdd6d5;border-radius:8px;padding:8px 10px;max-width:720px}\n .row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:5px 0;border-bottom:1px solid #eef2f2}\n .row label{flex:1} .row input,.row select{width:130px;padding:6px;font-size:14px;border:1px solid #b9c6c5;border-radius:5px}\n .row .note{font-size:11px;color:#667573;display:block}\n table{border-collapse:collapse;width:100%} th,td{padding:4px;font-size:13px;text-align:left} td input{width:84px;padding:5px;font-size:13px;border:1px solid #b9c6c5;border-radius:5px}\n textarea{width:100%;min-height:90px;font-size:14px;padding:6px;border:1px solid #b9c6c5;border-radius:5px;box-sizing:border-box}\n button{padding:9px 14px;font-size:14px;border:1px solid #1e3c3e;background:#1e3c3e;color:#fff;border-radius:6px;margin:8px 6px 0 0;cursor:pointer}\n button.sec{background:#fff;color:#1e3c3e}\n #msg{margin-left:6px;color:#3e8683;font-weight:700}\n .fam-note{font-size:12px;color:#5b6866;margin:2px 0 8px}\n .fam-top{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0}\n .fam-top .count{font-size:12px;color:#5b6866;flex:1}\n .fam-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px;border:1px solid #d6dcdb;border-radius:6px;margin:4px 0;background:#fff}\n .fam-row.root{background:#e3ecec;border-color:#9fb3b2}\n .fam-row input{padding:6px;font-size:14px;border:1px solid #b9c6c5;border-radius:5px;box-sizing:border-box}\n .fam-row input.n{flex:1 1 130px;min-width:110px} .fam-row input.i{flex:0 0 108px;width:108px}\n .fam-row select.par{font-size:12px;padding:4px;max-width:150px}\n .chip{background:#dfe8e7;border-radius:12px;padding:3px 9px;font-size:12px;cursor:pointer;white-space:nowrap}\n .tag{font-size:11px;color:#5b6866}\n button.mini{padding:4px 8px;font-size:12px;margin:0}\n</style></head>\n<body>\n<h1>HR Price Calculator - Settings</h1>\n<div id=\"app\"></div>\n<div id=\"bar\">\n <button id=\"save\">Save</button><button id=\"reset\" class=\"sec\">Reset to defaults</button><span id=\"msg\"></span>\n</div>\n<div id=\"resetBox\" style=\"display:none;max-width:720px;margin-top:10px;padding:10px 12px;background:#fff;border:1px solid #cbd5d6;border-radius:8px\"></div>\n<details id=\"iobox\" style=\"max-width:720px;margin-top:10px\"><summary>Back up / restore settings</summary>\n <button id=\"export\" class=\"sec\">Export</button><button id=\"exportrec\" class=\"sec\">Export records only</button><button id=\"import\" class=\"sec\">Import</button><button id=\"undo\" class=\"sec\">Undo last save</button>\n <textarea id=\"io\" placeholder=\"Press Export (all settings) or Export records only (just the record values, in the format of records.json) and the text appears here; copy it to keep a backup. To restore it (or use it on another device), paste the text here and press Import.\"></textarea>\n</details>\n</body></html>\n";
  const OPTIONS_JS = "(function () {\n  'use strict';\n  const P = window.HRPricing, KEY = 'hrpc_settings', KEY_PREV = 'hrpc_settings_prev';\n  const $ = function (id) { return document.getElementById(id); };\n  let S = P.mergeSettings(null);\n  let store = P.normalizeStore(null), curBreed = P.DEFAULT_BREED;   // all breeds in memory; the breed being edited\n  let ctl = {};                         // key -> {el, type}\n  let discRows = [], geneRows = [];     // state of the small table editors\n  let mt = null;\n\n  function msg(t) { const m = $('msg'); m.textContent = t; setTimeout(function () { m.textContent = ''; }, 2500); }\n  function hhh(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }\n\n    function usNum(v) { return Number(String(v).replace(/,/g, '.')); }   // US number format: decimal point (a comma typed on a German keypad counts as a point)\n  function usInput(e) { e.inputMode = 'decimal'; e.addEventListener('input', function () { if (e.value.indexOf(',') >= 0) e.value = e.value.replace(/,/g, '.'); }); }\nfunction hh(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }\n  /* ---------- stud fee table (percent of game maximum -> HRC) ---------- */\n  let tfRows = [];\n  function renderTable(box) {\n    box.textContent = '';\n    const g = hh('div', ''); g.style.cssText = 'display:grid;grid-template-columns:1fr 1fr auto;gap:5px;align-items:center;max-width:360px';\n    g.appendChild(hh('b', '', '% of the record')); g.appendChild(hh('b', '', 'Stud fee (HRC)')); g.appendChild(hh('span', ''));\n    tfRows.forEach(function (r, i) {\n      const a = hh('input', ''); a.type = 'text'; usInput(a); a.value = r[0]; a.style.cssText = 'padding:5px;font-size:14px;width:100%;box-sizing:border-box';\n      const b = hh('input', ''); b.type = 'text'; usInput(b); b.value = r[1]; b.style.cssText = a.style.cssText;\n      a.oninput = function () { r[0] = a.value === '' ? NaN : usNum(a.value); };\n      b.oninput = function () { r[1] = b.value === '' ? NaN : usNum(b.value); };\n      const d = hh('button', 'mini sec', '\u2715'); d.onclick = function () { tfRows.splice(i, 1); renderTable(box); };\n      g.appendChild(a); g.appendChild(b); g.appendChild(d);\n    });\n    box.appendChild(g);\n    const add = hh('button', 'mini', '+ Row'); add.style.marginTop = '6px'; add.onclick = function () { tfRows.push([NaN, NaN]); renderTable(box); };\n    box.appendChild(add);\n    const n = hh('div', 'fam-note', 'Left: how close a score is to the game record, in %. Right: the stud fee for that. Between two rows the tool draws a straight line. Below the first row or above the last row, the first or last amount applies. The same table is used for conformation, GP and BT, and the highest result counts.');\n    box.appendChild(n);\n  }\n  function tfSerialize() {\n    return tfRows.filter(function (r) { return isFinite(r[0]) && isFinite(r[1]); }).map(function (r) { return [r[0], r[1]]; }).sort(function (a, b) { return a[0] - b[0]; });\n  }\n\n\n  /* ---------- gene table ---------- */\n  function renderGenes(box) {\n    box.textContent = '';\n    const g = hh('div', ''); g.style.cssText = 'display:grid;grid-template-columns:1fr 70px 1fr auto;gap:5px;align-items:center;max-width:420px';\n    g.appendChild(hh('b', '', 'Gene')); g.appendChild(hh('b', '', 'Price bonus % per copy')); g.appendChild(hh('b', '', 'Extra stud fee (HRC) per copy')); g.appendChild(hh('span', ''));\n    geneRows.forEach(function (r, i) {\n      const sy = hh('input', ''); sy.type = 'text'; sy.value = r.symbol; sy.style.cssText = 'padding:5px;font-size:14px;width:100%;box-sizing:border-box';\n      sy.oninput = function () { r.symbol = sy.value.trim(); };\n      const pr = hh('input', ''); pr.type = 'text'; usInput(pr); pr.placeholder = '0'; pr.value = r.pct ? Math.round(r.pct * 1e6) / 1e4 : '';\n      pr.style.cssText = 'padding:5px;font-size:14px;width:100%;box-sizing:border-box'; pr.oninput = function () { r.pct = pr.value === '' ? 0 : usNum(pr.value) / 100; };\n      const st = hh('input', ''); st.type = 'text'; usInput(st); st.value = r.stud; st.style.cssText = 'padding:5px;font-size:14px;width:100%;box-sizing:border-box';\n      st.oninput = function () { r.stud = st.value === '' ? 0 : usNum(st.value); };\n      const d = hh('button', 'mini sec', '\u2715'); d.onclick = function () { geneRows.splice(i, 1); renderGenes(box); };\n      g.appendChild(sy); g.appendChild(pr); g.appendChild(st); g.appendChild(d);\n    });\n    box.appendChild(g);\n    const add = hh('button', 'mini', '+ Gene'); add.style.marginTop = '6px'; add.onclick = function () { geneRows.push({ symbol: '', pct: 0, stud: 0 }); renderGenes(box); };\n    box.appendChild(add);\n    box.appendChild(hh('div', 'fam-note', 'Type the gene exactly as the game or HRToolkit writes it (capital and small letters matter). The price bonus is a share of the base price for each copy of the gene; leave it at 0 if a gene should not change the price. A gene carried twice (\\u00b2) counts like three copies. The extra stud fee is added to the stud fee for each copy.'));\n  }\n\n  /* ---------- form helpers ---------- */\n  function addField(pane, key, label, type, note, opts) {\n    const d = hh('div', 'row'); const l = hh('label', '', label);\n    if (note) l.appendChild(hh('span', 'note', note));\n    let el, cur = key.indexOf('coi.') === 0 ? S.coi[key.slice(4)] : S[key];\n    if (type === 's') {\n      el = hh('select', ''); opts.forEach(function (o) { const op = hh('option', '', o[1]); op.value = o[0]; if (String(o[0]) === String(cur)) op.selected = true; el.appendChild(op); });\n    } else {\n      el = hh('input', ''); el.type = 'text'; usInput(el);\n      el.value = type === 'p' ? Math.round(cur * 1e6) / 1e4 : cur;\n    }\n    d.appendChild(l); d.appendChild(el); pane.appendChild(d);\n    ctl[key] = { el: el, type: type };\n  }\n  function card(pane, title) { if (title) pane.appendChild(hh('h2', '', title)); const c = hh('div', 'card'); pane.appendChild(c); return c; }\n  function note(pane, text) { pane.appendChild(hh('div', 'fam-note', text)); }\n  const YESNO = [['Yes', 'Yes'], ['No', 'No']];\n\n  /* ---------- tabs ---------- */\n  const TABS = [\n    ['game', 'Records'], ['scale', 'Prices'], ['bonus', 'Bonuses'], ['comp', 'Competition'], ['stud', 'Stud fee'],\n    ['foal', 'Foals'], ['reading', 'Reading'], ['matrix', 'Price table']\n  ];\n  let activeTab = 'game';\n  function showTab(id) {\n    activeTab = id;\n    TABS.forEach(function (t) { $('pane_' + t[0]).style.display = t[0] === id ? 'block' : 'none'; $('tab_' + t[0]).className = 'tab' + (t[0] === id ? ' on' : ''); });\n    const bb = $('breedBarWrap'); if (bb) bb.style.display = 'flex';\n    if (id === 'matrix') refreshMatrix();\n  }\n\n  function render() {\n    const app = $('app'); app.textContent = ''; ctl = {};\n    const bar = hh('div', 'tabs'); const panes = {};\n    TABS.forEach(function (t) {\n      const b = hh('button', 'tab', t[1]); b.id = 'tab_' + t[0]; b.onclick = function () { showTab(t[0]); }; bar.appendChild(b);\n      const p = hh('div', 'pane'); p.id = 'pane_' + t[0]; panes[t[0]] = p;\n    });\n    app.appendChild(breedBar());\n    app.appendChild(bar); TABS.forEach(function (t) { app.appendChild(panes[t[0]]); });\n\n\n    // --- Game values\n    let c = card(panes.game, 'Today\\u2019s record values');\n    note(panes.game, 'These are the best values currently present in the game. Every horse is compared with them: a horse at the record gets the top level (10), and stud fees are measured as a share of the record. When the game gets a new record, enter it here. (The tool also raises these values by itself when it sees a better horse.)');\n    addField(c, 'topConf', 'Best conformation in the game', 'n'); addField(c, 'topGP', 'Best genetic potential (GP) in the game', 'n');\n    addField(c, 'topBT', 'Best BT in the game', 'n', 'BT is the average of conformation and GP/10');\n    c = card(panes.game, 'Best discipline percentages in the game');\n    discRows = S.disciplines.map(function (d) { return { name: d.name, top: d.top }; });\n    discRows.forEach(function (r) {\n      const d = hh('div', 'row'); d.appendChild(hh('label', '', r.name));\n      const i = hh('input', ''); i.type = 'text'; usInput(i); i.value = r.top; i.oninput = function () { r.top = i.value === '' ? 0 : usNum(i.value); };\n      d.appendChild(i); c.appendChild(d);\n    });\n    note(panes.game, 'Same idea for the competition disciplines. A discipline set to 0 is simply ignored.');\n\n    // --- Price scale\n    (function () {      // display switch: calculated prices can be hidden (the bar and the panel then show the comparison with similar horses instead); the price calculation itself keeps running for the colours\n      const cp = card(panes.scale, 'Show prices');\n      cp.appendChild(hh('div', 'fam-note', 'If you set your own prices, you can hide the calculated ones and still use the comparison, the records and the levels. The bar then shows how good the conformation is for the ratings of the horse, and the stud fee disappears too.'));\n      const rw = hh('div', 'row'), lb = hh('label', '', 'Show calculated prices'), cbp = hh('input', ''); cbp.type = 'checkbox'; cbp.style.cssText = 'width:auto;transform:scale(1.4)';\n      rw.appendChild(lb); rw.appendChild(cbp); cp.appendChild(rw);\n      try { chrome.storage.local.get(['hrpc_ui'], function (x) { cbp.checked = !(x && x.hrpc_ui && x.hrpc_ui.hidePrices); }); } catch (e) { cbp.checked = true; }\n      cbp.onchange = function () { try { chrome.storage.local.get(['hrpc_ui'], function (x) { const u = (x && x.hrpc_ui) || {}; u.hidePrices = !cbp.checked; chrome.storage.local.set({ hrpc_ui: u }); msg('Saved'); }); } catch (e) { /* ignore */ } };\n      const rw2 = hh('div', 'row'), lb2 = hh('label', '', 'Swipe over the horse picture = next / previous horse'), cbs = hh('input', ''); cbs.type = 'checkbox'; cbs.style.cssText = 'width:auto;transform:scale(1.4)';\n      rw2.appendChild(lb2); rw2.appendChild(cbs); cp.appendChild(rw2);\n      try { chrome.storage.local.get(['hrpc_ui'], function (x) { cbs.checked = !!(x && x.hrpc_ui && x.hrpc_ui.swipe); }); } catch (e) { cbs.checked = false; }\n      cbs.onchange = function () { try { chrome.storage.local.get(['hrpc_ui'], function (x) { const u = (x && x.hrpc_ui) || {}; u.swipe = cbs.checked; chrome.storage.local.set({ hrpc_ui: u }); msg('Saved'); }); } catch (e) { /* ignore */ } };\n    })();\n    c = card(panes.scale, 'How good is the horse? (levels)');\n    note(panes.scale, 'Conformation and GP are turned into ten levels, from 1 (modest) to 10 (record). With every level the price is multiplied by the factor below, so top horses become a lot more expensive. \\u201cPoints per level\\u201d says how wide one level is. A horse above the record counts as level 10 until you update the record; one below level 1 counts as level 1.');\n    addField(c, 'stepConf', 'Conformation points per level', 'n', 'how many conformation points make one level'); addField(c, 'stepGP', 'GP points per level', 'n', 'how many GP points make one level');\n    addField(c, 'levelFactor', 'Price growth per level', 'n', '2 = every level doubles the price (must be above 1)');\n    const hint = hh('div', 'fam-note'); hint.id = 'scaleHint'; c.appendChild(hint);\n    c = card(panes.scale, 'Prices');\n    addField(c, 'basePrice', 'Starting price', 'n', 'price of a horse with level 1 conformation and level 1 GP'); addField(c, 'cap', 'Highest price ever', 'n', 'nothing is priced above this; the game itself stops at 100m');\n    addField(c, 'minPrice', 'Lowest price ever', 'n'); addField(c, 'boMult', 'Buy Out is the Starting Bid times', 'n');\n    addField(c, 'stallionDed', 'Stallion deduction', 'p', 'stallions are priced lower than mares; with 50% and a growth of 2, a stallion costs as much as a mare one level lower');\n    addField(c, 'roundStep', 'Round prices to the nearest', 'n', 'e.g. 5000: prices are shown in 5k steps');\n\n    // --- Bonuses\n    c = card(panes.bonus, 'Ratings (Very Good, Good \\u2026)');\n    note(panes.bonus, 'Every rating the horse has earns points. The total points times the bonus below is added to the price.');\n    addField(c, 'ratingPct', 'Price bonus per point', 'p', 'as a share of the base price');\n    addField(c, 'ptsVG', 'Points for each Very Good', 'n'); addField(c, 'ptsGPlus', 'Points for each Good+', 'n'); addField(c, 'ptsG', 'Points for each Good', 'n'); addField(c, 'ptsBA', 'Points for each Below Average', 'n', 'use a minus for a deduction');\n    c = card(panes.bonus, 'Clean lines');\n    addField(c, 'cleanLinesFactor', 'Price multiplier for clean lines', 'n', 'you tick \\u201cClean lines\\u201d for a horse in the panel, and its price is multiplied by this');\n    c = card(panes.bonus, 'Colour genes');\n    geneRows = S.genes.map(function (g) { return { symbol: g.symbol, pct: g.pct || 0, stud: g.stud }; });\n    const gb = hh('div', ''); gb.style.marginTop = '8px'; renderGenes(gb); c.appendChild(gb);\n    c = card(panes.bonus, 'Inbreeding (COI)');\n    note(panes.bonus, 'Inbred horses are worth less. Any COI above 0% costs the basic deduction. From the COI below, the COI itself is deducted on top, times the multiplier.');\n    addField(c, 'coi.base', 'Basic deduction for any inbreeding', 'p'); addField(c, 'coi.threshold', 'Extra deduction starts at a COI of (%)', 'n');\n    addField(c, 'coi.mult', 'Extra deduction: COI % times', 'n', 'e.g. 2: a COI of 10% takes off another 20%. The total never goes above 100%');\n\n    // --- Competition\n    note(panes.comp, 'A horse that is brilliant in a discipline can be worth more than its conformation and GP suggest. Every discipline percentage is turned into a level (the record = level 10, and one level less for each percentage point below). What lies above the horse\\u2019s own level from conformation and GP is paid as extra price levels; up to that level nothing counts. A better base never makes the price lower.');\n    c = card(panes.comp, 'Competition bonus');\n    addField(c, 'discStep', 'Percentage points per discipline level', 'n', 'usually 1');\n    addField(c, 'compShare', 'Extra price levels per discipline level', 'n', 'for every discipline level above the horse\\u2019s own level; 1 = fully counted, 0.5 = half');\n    addField(c, 'compCap', 'Most extra levels a horse can get', 'n');\n    addField(c, 'compMode', 'Which disciplines count', 's', null, [['sum', 'All added together'], ['best', 'Only the best one']]);\n\n    // --- Stud fee\n    c = card(panes.stud, 'Stud fee from the Buy Out');\n    note(panes.stud, 'First way to work it out: the stud fee is a share of the stallion\\u2019s Buy Out. Cheaper stallions pay a bigger share, top stallions a smaller one.');\n    addField(c, 'studPctLow', 'Share for cheaper stallions', 'p'); addField(c, 'studPctTop', 'Share for the very best stallions', 'p');\n    addField(c, 'studDeclineStart', 'The share starts to shrink at a Buy Out of', 'n'); addField(c, 'studLowestAt', 'The lowest share is reached at a Buy Out of', 'n');\n    addField(c, 'studMax', 'No stud fee above', 'n');\n    c = card(panes.stud, 'Stud fee from the score table');\n    note(panes.stud, 'Second way: the table below turns a score into a fee. The tool shows both results as a range.');\n    tfRows = (S.tfTable || []).map(function (r) { return [r[0], r[1]]; });\n    const tb = hh('div', ''); renderTable(tb); c.appendChild(tb);\n    note(panes.stud, 'Colour genes add their extra stud fee on top. You set that under Bonuses, in the colour genes table.');\n    c = card(panes.stud, 'Currencies (the same for every breed)');\n    note(panes.stud, 'Used to show a stud fee in DP, FT and WT as well as in HRC. Opening a market of the Currency Exchange in the game updates its rate by itself (price in the block Sell). The prices seen by all players are also collected, and the middle value of the day is shared with everyone; the newer value counts.');\n    addField(c, 'hrcDP', 'How many HRC is 1 DP worth', 'n'); addField(c, 'hrcFT', 'How many HRC is 1 FT worth', 'n'); addField(c, 'hrcWT', 'How many HRC is 1 WT worth', 'n');\n    if (chrome.hrpcRates) { const rr = hh('div', 'row'), rl = hh('label', '', 'Update exchange rates automatically'), rc = hh('input', ''); rc.type = 'checkbox'; rc.checked = chrome.hrpcRates.auto(); rc.style.cssText = 'width:auto;transform:scale(1.4)'; rc.onchange = function () { chrome.hrpcRates.set(rc.checked); msg('Saved'); }; rr.appendChild(rl); rr.appendChild(rc); c.appendChild(rr); }\n\n    // --- Foal & pregnancy\n    c = card(panes.foal, 'Foal at foot and pregnancy');\n    note(panes.foal, 'A mare with a foal at her side, or one that is expecting, is worth more. How much more is set here.');\n    addField(c, 'foalShare', 'Foal at foot: how much of the foal\\u2019s value is added', 'p', '100% = the foal\\u2019s full value is added to the mare\\u2019s price'); addField(c, 'pregShare', 'Pregnant mare: how much of the unborn foal\\u2019s expected value is added', 'p', 'the expected value is the average of mare and stallion; less than 100% because a pregnancy has risks');\n\n    // --- Shared records (only in the userscript, which offers chrome.hrpcShared)\n    if (chrome.hrpcShared) (function () {\n      const sh = chrome.hrpcShared, st = sh.get();\n      const cd = card(panes.game, 'Record values from the creator');\n      note(panes.game, 'The record values of the game change from time to time. The creator of this extension keeps them up to date in a small online file, to the best of her knowledge. If you like, the tool can check that file regularly (about every 6 hours) and raise your record values when there is a new record. Your own values are never lowered: for every record the higher value wins. Checking only reads that file; this step sends nothing. This is switched on by default; untick the box below and save to turn it off.');\n      const r1 = hh('div', 'row'); const l1 = hh('label', '', 'Check record values regularly'); const cb = hh('input', ''); cb.type = 'checkbox'; cb.checked = !!st.on; cb.style.cssText = 'width:auto;transform:scale(1.4)';\n      r1.appendChild(l1); r1.appendChild(cb); cd.appendChild(r1);\n      const r3 = hh('div', ''); r3.style.cssText = 'padding:8px 0'; const chk = hh('button', 'mini', 'Save and check now'); const stat = hh('div', 'fam-note'); r3.appendChild(chk); r3.appendChild(stat); cd.appendChild(r3);\n      const show = function () { const s = sh.get(); stat.textContent = s.status || (s.on ? 'Not checked yet.' : 'Off.'); };\n      chk.onclick = function () { sh.set('', cb.checked); stat.textContent = cb.checked ? 'Checking \\u2026' : 'Off.'; if (cb.checked) sh.check(function () { show(); }); else show(); };\n      show();\n      if (chrome.hrpcReport) {      // userscript only: report new records to the creator\n        const rp = chrome.hrpcReport, cd2 = card(panes.game, 'Report new records');\n        cd2.appendChild(hh('div', 'fam-note', 'When a horse you open belongs among the best three of its breed (mare or stallion) for a value the shared record book knows, the tool can tell the creator, so that the shared record book stays up to date. Only the breed, sex, value, horse name and horse ID (link) are sent - no account data. Values you type in yourself are never sent. You can choose how it works:'));\n        const r2 = hh('div', 'row'); const l2 = hh('label', '', 'Top-3 result found'); const sl = hh('select', '');\n        [['ask', 'Ask me each time'], ['auto', 'Send automatically'], ['off', 'Never send']].forEach(function (x) { const op = hh('option', '', x[1]); op.value = x[0]; if (rp.get().mode === x[0]) op.selected = true; sl.appendChild(op); });\n        sl.style.cssText = 'padding:6px;font-size:14px'; sl.onchange = function () { rp.set(sl.value); msg('Saved'); };\n        r2.appendChild(l2); r2.appendChild(sl); cd2.appendChild(r2);\n        if (rp.rebuildBook) {      // the local record book can be reset to the shared one (e.g. after a wrong entry was removed from the shared file)\n          cd2.appendChild(hh('div', 'fam-note', 'This loads the shared file anew and then replaces the local record book with its entries (for example after the creator removed a wrong value or this device shows fewer values than another). Horses you open afterwards are added again.'));\n          const rb = hh('button', 'mini sec', 'Rebuild record book from shared file'), rs = hh('div', 'fam-note', '');\n          rb.onclick = function () { rb.disabled = true; rs.textContent = 'Loading the shared file ...'; rp.rebuildBook(function (n) { rs.textContent = n < 0 ? 'The shared file could not be loaded or has no record book yet. Nothing was changed.' : 'Done: ' + n + ' entries from the freshly loaded shared file.'; rb.disabled = false; }); };\n          cd2.appendChild(rb); cd2.appendChild(rs);\n        }\n        if (rp.sendBook) {      // one-time upload of the whole record book of this device\n          cd2.appendChild(hh('div', 'fam-note', 'The record book of every device only knows the horses opened on that device. To share what this device has seen, you can send its whole record book once (breed, sex, value, horse name and horse ID of each entry). Nothing else is sent.'));\n          const bt = hh('button', 'mini', 'Send my record book'), st2 = hh('div', 'fam-note', '');\n          bt.onclick = function () { bt.disabled = true; st2.textContent = 'Sending ...'; rp.sendBook(function (done, total, failed) { st2.textContent = done < total ? 'Sending ' + done + ' of ' + total + ' ...' : (failed ? 'Done, ' + failed + ' of ' + total + ' could not be sent (try again later).' : 'Done - ' + total + ' horse(s) sent. Thank you.'); if (done >= total) bt.disabled = false; }); };\n          cd2.appendChild(bt); cd2.appendChild(st2);\n        }\n      }\n    })();\n\n    // --- Rating statistics (userscript only)\n    if (chrome.hrpcStat) (function () {\n      const cs = card(panes.game, 'Rating comparison');\n      cs.appendChild(hh('div', 'fam-note', 'Every horse has twelve ratings. The tool compares the conformation of a horse with other horses that have exactly the same ratings (for example 4G 6A 2BA), whatever the breed, so you can see whether it is low or high for these ratings. For this, the tool sends the twelve ratings, the all-time conformation and the horse ID of horses you open to the creator\\u2019s collector (no name, no account data, each horse once, again only if its all-time conformation rises). You always see the comparison, whether you send or not.'));\n      const r1 = hh('div', 'row'), l1 = hh('label', '', 'Send rating statistics'), c1 = hh('input', ''); c1.type = 'checkbox'; c1.checked = !!chrome.hrpcStat.get().share; c1.style.cssText = 'width:auto;transform:scale(1.4)';\n      c1.onchange = function () { chrome.hrpcStat.set(c1.checked); msg('Saved'); };\n      r1.appendChild(l1); r1.appendChild(c1); cs.appendChild(r1);\n    })();\n\n    // --- Page reading\n    c = card(panes.reading, 'Which conformation value counts?');\n    addField(c, 'confSource', 'Conformation value to use', 's', 'the horse page shows both; the all-time high is the best score the horse ever had', [['allTime', 'All-time high (recommended)'], ['maxRange', 'Max range']]);\n\n    // --- Matrix\n    c = card(panes.matrix, 'Price table');\n    note(panes.matrix, 'A quick look at what your current settings give: the Starting Bid for every combination of conformation and GP level.');\n    const sel = hh('select', ''); sel.id = 'matrixSex'; [['Mare', 'Mares'], ['Stallion', 'Stallions (with deduction)']].forEach(function (o) { const op = hh('option', '', o[1]); op.value = o[0]; sel.appendChild(op); });\n    sel.style.cssText = 'padding:6px;font-size:14px;margin-bottom:6px'; sel.onchange = refreshMatrix;\n    const mb = hh('div', ''); mb.id = 'matrixBox'; c.appendChild(sel); c.appendChild(mb);\n    showTab(activeTab);\n    refreshHints();\n  }\n\n  function collect() {\n    const o = { coi: {}, schema: 3 };\n    Object.keys(ctl).forEach(function (k) {\n      const c = ctl[k]; let v;\n      if (c.type === 'p') v = usNum(c.el.value) / 100; else if (c.type === 'n') v = usNum(c.el.value); else v = c.el.value;\n      if (k.indexOf('coi.') === 0) o.coi[k.slice(4)] = v; else o[k] = v;\n    });\n    o.disciplines = discRows.map(function (r) { return { name: r.name, top: r.top }; });\n    o.genes = geneRows.filter(function (r) { return r.symbol; }).map(function (r) { return { symbol: r.symbol, pct: Number(r.pct) || 0, stud: Number(r.stud) || 0 }; });\n    o.tfTable = tfSerialize();\n    return o;\n  }\n\n  function refreshHints() {\n    const h = $('scaleHint'); if (!h) return;\n    let cur; try { cur = P.mergeSettings(collect()); } catch (e) { cur = S; }\n    const f = function (v) { return String(Math.round(v * 100) / 100); };\n    h.textContent = 'With your current numbers, level 1 starts at conformation ' + f(cur.topConf - 9 * cur.stepConf) + ' and GP ' + f(cur.topGP - 9 * cur.stepGP) +\n      '. Level 10 (the record) is conformation ' + f(cur.topConf) + ' and GP ' + f(cur.topGP) + '.';\n  }\n  function refreshMatrix() {\n    const box = $('matrixBox'); if (!box || !window.HRMatrixUI) return;\n    let cur; try { cur = P.mergeSettings(collect()); } catch (e) { cur = S; }\n    box.textContent = ''; box.appendChild(window.HRMatrixUI.render(document, cur, $('matrixSex').value === 'Stallion', null));\n  }\n  function onEdit() { clearTimeout(mt); mt = setTimeout(function () { refreshHints(); if (activeTab === 'matrix') refreshMatrix(); }, 250); }\n\n  /* ---------- breeds: every breed has its own settings, only the currencies are global ---------- */\n  function settingsOf(b) { return P.settingsFor(store, b).S; }\n  function commitCurrent() {                       // form -> store\n    const o = collect();\n    P.GLOBAL_KEYS.forEach(function (k) { if (isFinite(o[k])) store.global[k] = o[k]; delete o[k]; });\n    store.breeds[curBreed] = o;\n  }\n  function seedRecords(name, s) {      // userscript: the records of the shared file (if it is on and knows the breed) are the starting values; the higher value always wins\n    try {\n      const st = chrome.hrpcShared && chrome.hrpcShared.get(), b = st && st.on && st.data && st.data.breeds && st.data.breeds[name];\n      if (!b || !s) return false;\n      let ch = false;\n      ['topConf', 'topGP', 'topBT'].forEach(function (k) { if (typeof b[k] === 'number' && b[k] > (Number(s[k]) || 0)) { s[k] = b[k]; ch = true; } });\n      (b.disciplines || []).forEach(function (x) { (s.disciplines || []).forEach(function (d) { if (d.name === x.name && x.top > (Number(d.top) || 0)) { d.top = x.top; ch = true; } }); });\n      return ch;\n    } catch (e) { return false; }\n  }\n  function useBreed(b) { curBreed = b; if (typeof closeResetBox === 'function' && $('resetBox')) closeResetBox(); S = settingsOf(b); if (!store.breeds[b]) {\n      store.breeds[b] = JSON.parse(JSON.stringify(S));\n      if (b !== P.DEFAULT_BREED) { S = store.breeds[b] = P.newBreedSettings(b, S); seedRecords(b, S); }   // records of a new breed: from the shared file if it knows the breed, otherwise 0\n    }\n    render(); }\n  /* ---------- assistant for a new breed: name, top values, rating points, colour genes ---------- */\n  const ADV_CONF = 90, ADV_GP = 900;                       // a breed counts as far advanced from this conformation and/or GP\n  const ADV_PTS = { ptsVG: 2, ptsGPlus: 1, ptsG: 0.5, ptsBA: -1 }, EARLY_PTS = { ptsVG: 4, ptsGPlus: 2, ptsG: 1, ptsBA: -1 };\n  const GENE_GROUPS = [\n    ['Base colour', [['A+', 'Wild Bay'], ['At', 'Seal']]],\n    ['Modifiers', [['G', 'Grey'], ['f', 'Flaxen', 1], ['STY', 'Sooty', 1], ['PA', 'Pangar\\u00e9', 1]]],\n    ['Dilutions', [['CR', 'Cream'], ['prl', 'Pearl'], ['D', 'Dun'], ['CH', 'Champagne'], ['Z', 'Silver'], ['mu', 'Mushroom']]],\n    ['White patterns', [['OLW', 'Frame Overo'], ['LP', 'Leopard Complex'], ['PATN1', 'Pattern 1'], ['PATN2', 'Pattern 2', 1], ['SW1', 'Splashed White'], ['TO', 'Tobiano'],\n      ['SB1', 'Sabino 1'], ['sb', 'Hidden Sabino'], ['RN', 'Roan'], ['W3', 'White Spotting'], ['W19', 'White Spotting'], ['W10', 'White Spotting'], ['W21', 'White Spotting'], ['W20', 'White Spotting'], ['rb', 'Rabicano', 1]]]\n  ];\n  const GENE_KNOWN = { CR: [0.1, 5000], D: [0.1, 5000], SW1: [0.1, 5000], W20: [0.1, 5000], STY: [0.15, 7500], f: [0.15, 7500], At: [0.05, 2500], 'A+': [0.05, 2500], G: [0.15, 7500],\n    Z: [0.1, 5000], CH: [0.1, 5000], prl: [0.15, 7500], OLW: [0.1, 5000], rb: [0.15, 7500], RN: [0.05, 2500] };      // the values the tool already uses for these genes; any other gene gets the standard 10 % / 5,000 HRC\n  function sharedFor(name) {\n    try { const st = chrome.hrpcShared && chrome.hrpcShared.get(), b = st && st.on && st.data && st.data.breeds && st.data.breeds[name]; return (b && (b.topConf || b.topGP || b.topBT)) ? b : null; } catch (e) { return null; }\n  }\n  function wizard(startName, hint) {\n    const app = $('app'), bar = $('bar'), box = hh('div', ''); box.id = 'wiz';\n    app.parentNode.insertBefore(box, app); app.style.display = 'none'; bar.style.display = 'none';\n    const W = { name: startName || '', hint: hint || null, mode: null, v: { conf: 0, gp: 0, bt: 0, disc: [] }, form: { conf: '', gp: '', bt: '', disc: [] }, adv: null, pts: null, genes: {}, step: 1 };\n    const num = function (x) { const n = usNum(x); return isFinite(n) && n > 0 ? n : 0; };\n    const r3 = function (x) { return Math.round(x * 1000) / 1000; };\n    function close() { box.remove(); app.style.display = ''; bar.style.display = ''; }\n    function wm(t) { let e = box.querySelector('.wm'); if (!e) { e = hh('div', 'wm'); e.style.cssText = 'color:#a4513d;font-weight:700;margin:6px 0'; box.insertBefore(e, box.firstChild); } e.textContent = t; }\n    function field(label, val, onin, note) {\n      const row = hh('div', 'row'), l = hh('label', '', label); if (note) l.appendChild(hh('span', 'note', note));\n      const i = hh('input', ''); i.type = 'text'; usInput(i); i.value = val; i.oninput = function () { onin(i.value); }; row.appendChild(l); row.appendChild(i); return row;\n    }\n    function head(c, n, t) { c.appendChild(hh('div', 'tag', 'Step ' + n + ' of 5')); const h = hh('h2', '', t); h.style.marginTop = '4px'; c.appendChild(h); }\n    function btns(c, items) { const d = hh('div', ''); items.forEach(function (x) { const b = hh('button', x[2] ? 'sec' : '', x[0]); b.onclick = x[1]; d.appendChild(b); }); c.appendChild(d); return d; }\n    function go(n) { W.step = n; draw(); window.scrollTo(0, 0); }\n    function values() {      // the top values the new breed starts with\n      if (W.mode === 'shared') { const b = sharedFor(W.name) || {}; const d = []; (b.disciplines || []).forEach(function (x) { d.push([x.name, Number(x.top) || 0]); }); return { conf: Number(b.topConf) || 0, gp: Number(b.topGP) || 0, bt: Number(b.topBT) || 0, disc: d }; }\n      if (W.mode === 'know') return { conf: num(W.form.conf), gp: num(W.form.gp), bt: num(W.form.bt), disc: W.form.disc.map(function (x, i) { return [S.disciplines[i].name, num(x)]; }) };\n      const h = W.hint || {}, c = num(h.c), g = num(h.g);      // 'horse': only what the horse on the page proves\n      return { conf: c, gp: g, bt: c && g ? r3((g / 10 + c) / 2) : 0, disc: (h.d || []).map(function (x, i) { return [S.disciplines[i] ? S.disciplines[i].name : '', num(x)]; }) };\n    }\n    function stageAuto(v) {      // null = the values do not decide it, the player is asked\n      if (v.conf >= ADV_CONF || v.gp >= ADV_GP) return 'adv';\n      if ((W.mode === 'know' || W.mode === 'shared') && v.conf > 0 && v.gp > 0) return 'early';\n      return null;\n    }\n    function draw() {\n      box.textContent = '';\n      const c = hh('div', 'card'); box.appendChild(c);\n      if (W.step === 1) {\n        head(c, 1, 'Set up a new breed');\n        c.appendChild(hh('div', 'fam-note', 'Name of the breed, exactly as it is written on the horse page.'));\n        const i = hh('input', ''); i.type = 'text'; i.value = W.name; i.style.cssText = 'width:100%;box-sizing:border-box;padding:9px;font-size:15px;border:1px solid #b9c6c5;border-radius:6px'; i.oninput = function () { W.name = i.value; };\n        c.appendChild(i);\n        btns(c, [['Next', function () {\n          W.name = W.name.trim(); if (!W.name) { wm('Please type the name of the breed'); return; }\n          if (store.breeds[W.name]) { wm('This breed is already in the list'); return; }\n          W.mode = null; go(2);\n        }], ['Cancel', function () { close(); }, 1]]);\n      } else if (W.step === 2) {\n        head(c, 2, 'Top values of ' + W.name);\n        const sh = sharedFor(W.name);\n        if (W.mode === 'know') {\n          c.appendChild(hh('div', 'fam-note', 'The best values that exist in this breed. Leave a field empty if you do not know it, the first horse seen fills it in.'));\n          c.appendChild(field('Best conformation', W.form.conf, function (x) { W.form.conf = x; }));\n          c.appendChild(field('Best GP', W.form.gp, function (x) { W.form.gp = x; }));\n          c.appendChild(field('Best BT', W.form.bt, function (x) { W.form.bt = x; }));\n          const dt = hh('details', ''); dt.style.marginTop = '8px'; dt.appendChild(hh('summary', '', 'The seven disciplines (optional)'));\n          S.disciplines.forEach(function (d, i) { dt.appendChild(field(d.name, W.form.disc[i] || '', function (x) { W.form.disc[i] = x; })); }); c.appendChild(dt);\n          btns(c, [['Next', function () { go(3); }], ['Back', function () { W.mode = null; draw(); }, 1]]);\n        } else {\n          if (sh) {\n            c.appendChild(hh('div', '', 'Players have already reported values for this breed: conformation ' + (sh.topConf || '-') + ', GP ' + (sh.topGP || '-') + ', BT ' + (sh.topBT || '-') + '.'));\n            btns(c, [['Use these values', function () { W.mode = 'shared'; go(3); }]]);\n            c.appendChild(hh('div', 'fam-note', 'Or:'));\n          }\n          c.appendChild(hh('div', '', 'Do you know the exact top values of this breed?'));\n          const hh_ = W.hint || {}, hv = num(hh_.c) || num(hh_.g);\n          btns(c, [['Yes, I know them', function () { W.mode = 'know'; draw(); }], ['No', function () { W.mode = 'horse'; go(3); }, 1], ['Back', function () { go(1); }, 1]]);\n          c.appendChild(hh('div', 'fam-note', hv\n            ? 'With \u201cNo\u201d the breed starts with the values of the horse you are looking at (conformation ' + (num(hh_.c) || '-') + ', GP ' + (num(hh_.g) || '-') + '). They certainly exist, and they rise by themselves when players report better horses.'\n            : 'With \u201cNo\u201d the values start empty. The first horse seen fills them in, and they rise by themselves when players report better horses.'));\n        }\n      } else if (W.step === 3) {\n        head(c, 3, 'How far is the breed?');\n        const v = values(), auto = stageAuto(v);\n        const st = auto || W.adv;\n        if (!auto && !W.adv) {\n          c.appendChild(hh('div', '', 'Is ' + W.name + ' far advanced? That means a conformation of about ' + ADV_CONF + ' or more, or a GP of about ' + ADV_GP + ' or more (12 VG is almost standard).'));\n          btns(c, [['Yes, far advanced', function () { W.adv = 'adv'; W.pts = null; draw(); }], ['No, still developing', function () { W.adv = 'early'; W.pts = null; draw(); }, 1], ['Back', function () { go(2); }, 1]]);\n          return;\n        }\n        W.adv = st;\n        c.appendChild(hh('div', 'fam-note', st === 'adv' ? 'Far advanced: top horses have many ratings, so each rating earns fewer points.' : 'Still developing: ratings are rare, so each rating earns more points.'));\n        if (!W.pts || W.pts._for !== st) { W.pts = Object.assign({}, st === 'adv' ? ADV_PTS : EARLY_PTS); Object.defineProperty(W.pts, '_for', { value: st, enumerable: false, writable: true }); }\n        [['ptsVG', 'Points per Very Good'], ['ptsGPlus', 'Points per Good+'], ['ptsG', 'Points per Good'], ['ptsBA', 'Points per Below Average']].forEach(function (x) { c.appendChild(field(x[1], W.pts[x[0]], function (t) { W.pts[x[0]] = usNum(t); })); });\n        const ch = hh('a', '', 'Change the answer'); ch.style.cssText = 'display:inline-block;margin:8px 0 0;font-size:12px;color:#3e8683;cursor:pointer;text-decoration:underline';\n        ch.onclick = function () { W.adv = null; W.pts = null; draw(); };\n        if (!auto) c.appendChild(ch);\n        btns(c, [['Next', function () { go(4); }], ['Back', function () { go(2); }, 1]]);\n      } else if (W.step === 4) {\n        head(c, 4, 'Which colour genes earn a bonus?');\n        c.appendChild(hh('div', 'fam-note', 'Tick the genes that should raise the price in ' + W.name + '. A gene that is not ticked gives no bonus. You can fine-tune the amounts later under Bonuses.'));\n        GENE_GROUPS.forEach(function (g) {\n          const t = hh('b', '', g[0]); t.style.cssText = 'display:block;margin:10px 0 2px;color:#1e3c3e'; c.appendChild(t);\n          g[1].forEach(function (x) {\n            const row = hh('label', ''); row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #eef2f2';\n            const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!W.genes[x[0]]; cb.style.cssText = 'width:20px;height:20px;flex:0 0 auto'; cb.onchange = function () { W.genes[x[0]] = cb.checked; };\n            row.appendChild(cb); row.appendChild(document.createTextNode(x[1] + ' (' + x[0] + ')' + (x[2] ? ' \\u00b7 hidden gene' : ''))); c.appendChild(row);\n          });\n        });\n        btns(c, [['Next', function () { go(5); }], ['Back', function () { go(3); }, 1]]);\n      } else {\n        head(c, 5, 'Ready');\n        const v = values(), sel = [].concat.apply([], GENE_GROUPS.map(function (g) { return g[1]; })).filter(function (x) { return W.genes[x[0]]; });\n        const src = W.mode === 'shared' ? 'reported by players' : W.mode === 'know' ? 'entered by you' : 'from the horse you are looking at';\n        const lines = [\n          W.name + ' \u2013 ' + (W.adv === 'adv' ? 'far advanced' : 'still developing'),\n          'Top values (' + src + '): conformation ' + (v.conf || 'empty') + ', GP ' + (v.gp || 'empty') + ', BT ' + (v.bt || 'empty'),\n          'Rating points: VG ' + W.pts.ptsVG + ', G+ ' + W.pts.ptsGPlus + ', G ' + W.pts.ptsG + ', BA ' + W.pts.ptsBA,\n          'Colour genes with a bonus: ' + (sel.length ? sel.map(function (x) { return x[0]; }).join(', ') : 'none')\n        ];\n        lines.forEach(function (t, i) { const d = hh('div', i ? 'row' : '', t); if (!i) d.style.fontWeight = '700'; c.appendChild(d); });\n        c.appendChild(hh('div', 'fam-note', 'All other settings start with the standard values and can be changed later in the tabs of this page.'));\n        btns(c, [['Create breed', function () {\n          const nb = P.newBreedSettings(W.name, P.mergeSettings(null)); nb.topConf = v.conf; nb.topGP = v.gp; nb.topBT = v.bt;\n          (nb.disciplines || []).forEach(function (d, i) { const m = v.disc.filter(function (x) { return x[0] === d.name; })[0]; d.top = m ? m[1] : 0; });\n          ['ptsVG', 'ptsGPlus', 'ptsG', 'ptsBA'].forEach(function (k) { nb[k] = Number(W.pts[k]) || 0; });\n          nb.genes = sel.map(function (x) { const k = GENE_KNOWN[x[0]] || [0.1, 5000]; return { symbol: x[0], pct: k[0], stud: k[1] }; });\n          seedRecords(W.name, nb);\n          store.breeds[W.name] = nb; close(); useBreed(W.name); persist('Breed \u201c' + W.name + '\u201d is set up');\n        }], ['Back', function () { go(4); }, 1]]);\n      }\n    }\n    draw();\n  }\n  function breedBar() {\n    const bar = hh('div', 'card'); bar.id = 'breedBarWrap'; bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center';\n    bar.appendChild(hh('b', '', 'Breed:'));\n    const sel = hh('select', ''); sel.id = 'breedSel'; sel.style.cssText = 'padding:6px;font-size:14px;flex:1 1 160px';\n    Object.keys(store.breeds).sort().forEach(function (b) { const op = hh('option', '', b); op.value = b; if (b === curBreed) op.selected = true; sel.appendChild(op); });\n    sel.onchange = function () { commitCurrent(); useBreed(sel.value); };\n    const add = hh('button', 'mini sec', '+ New breed');\n    add.onclick = function () { commitCurrent(); wizard('', null); };\n    const del = hh('button', 'mini sec', 'Delete breed');\n    let delArm = null;\n    del.onclick = function () {\n      if (Object.keys(store.breeds).length < 2) { msg('The last breed cannot be removed'); return; }\n      if (!delArm) {   // first tap arms the button (no pop-up that a browser could block), second tap deletes and saves right away\n        const name = curBreed; del.textContent = 'Tap again to delete ' + name; msg('Tap the button again within 5 seconds to delete \"' + name + '\".');\n        delArm = setTimeout(function () { delArm = null; del.textContent = 'Delete breed'; }, 5000);\n        return;\n      }\n      clearTimeout(delArm); delArm = null; del.textContent = 'Delete breed';\n      const gone = curBreed;\n      delete store.breeds[gone];\n      useBreed(store.breeds[P.DEFAULT_BREED] ? P.DEFAULT_BREED : Object.keys(store.breeds)[0]);\n      persist('Deleted \"' + gone + '\" - horses of this breed will ask to set it up again');\n    };\n    bar.appendChild(sel); bar.appendChild(add); bar.appendChild(del);\n    bar.appendChild(hh('div', 'fam-note', 'The settings below belong to the breed shown here. The tool picks the right set by itself from the breed on the horse page. The currencies are shared by all breeds.'));\n    return bar;\n  }\n  /* safety net: the settings as they were before every save are kept once (\"Undo last save\"); a record value that jumps by more than 12 % asks for a confirmation */\n  let lastSaved = null;\n  function snap() { try { return JSON.parse(JSON.stringify(store)); } catch (e) { return null; } }\n  function persist(text, noPrev) {\n    chrome.storage.local.get(KEY, function (r) {\n      const o = { [KEY]: store }, prev = (r || {})[KEY];\n      if (prev && !noPrev) o[KEY_PREV] = prev;\n      chrome.storage.local.set(o, function () { lastSaved = snap(); msg(text); });\n    });\n  }\n  function bigJumps() {\n    const out = [];\n    if (!lastSaved || !lastSaved.breeds) return out;\n    Object.keys(store.breeds).forEach(function (b) {\n      const o = lastSaved.breeds[b], n = store.breeds[b]; if (!o || !n) return;\n      [['topConf', 'conformation'], ['topGP', 'GP'], ['topBT', 'BT']].forEach(function (k) {\n        const a = Number(o[k[0]]), c = Number(n[k[0]]);\n        if (a > 0 && c > 0 && Math.abs(c - a) / a > 0.12) out.push(b + ': best ' + k[1] + ' ' + a + ' \\u2192 ' + c);\n      });\n    });\n    return out;\n  }\n\n  $('save').onclick = function () {\n    commitCurrent();\n    const j = bigJumps();\n    if (j.length && !confirm('These record values change a lot:\\n\\n' + j.join('\\n') + '\\n\\nSave anyway? (Cancel keeps the old saved values.)')) { msg('Not saved'); return; }\n    persist('Saved (' + curBreed + ')');\n  };\n  $('undo').onclick = function () {\n    chrome.storage.local.get([KEY, KEY_PREV], function (r) {\n      const prev = (r || {})[KEY_PREV];\n      if (!prev) { msg('Nothing to undo yet'); return; }\n      const cur = (r || {})[KEY];\n      const o = { [KEY]: prev }; if (cur) o[KEY_PREV] = cur;     // undo can be undone\n      chrome.storage.local.set(o, function () {\n        store = P.normalizeStore(prev); lastSaved = snap();\n        useBreed(store.breeds[curBreed] ? curBreed : (store.breeds[P.DEFAULT_BREED] ? P.DEFAULT_BREED : Object.keys(store.breeds)[0])); msg('Previous settings restored');\n      });\n    });\n  };\n  /* Reset to defaults in two steps: first the button, then the choice between this breed and all breeds */\n  function closeResetBox() { $('resetBox').style.display = 'none'; $('resetBox').textContent = ''; }\n  function doReset(all) {\n    const names = all ? Object.keys(store.breeds) : [curBreed];\n    names.forEach(function (n) { store.breeds[n] = P.resetSettings(n); P.GLOBAL_KEYS.forEach(function (k) { delete store.breeds[n][k]; }); });\n    S = settingsOf(curBreed); closeResetBox();\n    persist(all ? 'All ' + names.length + ' breed(s) reset to their defaults (Undo last save brings them back)' : '\"' + curBreed + '\" reset to its defaults (Undo last save brings it back)');\n    render();\n  }\n  $('reset').onclick = function () {\n    const box = $('resetBox');\n    if (box.style.display !== 'none') { closeResetBox(); return; }\n    box.textContent = '';\n    const t = hhh('div', '', 'What should be reset to its default values? Your own values in the chosen breed(s) are replaced; the currencies stay as they are.');\n    t.style.cssText = 'margin-bottom:8px;font-size:14px';\n    const b1 = hhh('button', 'sec', 'Only ' + curBreed), b2 = hhh('button', 'sec', 'All ' + Object.keys(store.breeds).length + ' breeds'), b3 = hhh('button', 'sec', 'Cancel');\n    [b1, b2, b3].forEach(function (b) { b.style.marginRight = '6px'; });\n    b1.onclick = function () { doReset(false); }; b2.onclick = function () { doReset(true); }; b3.onclick = closeResetBox;\n    box.appendChild(t); box.appendChild(b1); box.appendChild(b2); box.appendChild(b3);\n    box.style.display = 'block';\n  };\n  $('export').onclick = function () { commitCurrent(); $('io').value = JSON.stringify(store, null, 1); $('iobox').open = true; };\n  $('exportrec').onclick = function () {      // only the record values (and the record book) of every breed, in the format of the shared records.json\n    commitCurrent();\n    const out = { v: 1, updated: new Date().toISOString().slice(0, 10), breeds: {} };\n    Object.keys(store.breeds).sort().forEach(function (name) {\n      const b = store.breeds[name], r = {};\n      ['topConf', 'topGP', 'topBT'].forEach(function (k) { if (Number(b[k]) > 0) r[k] = Number(b[k]); });\n      const d = (b.disciplines || []).filter(function (x) { return Number(x.top) > 0; }).map(function (x) { return { name: x.name, top: Number(x.top) }; });\n      if (d.length) r.disciplines = d;\n      if (Object.keys(r).length) out.breeds[name] = r;\n    });\n    const finish = function (bk) {\n      if (bk && bk.breeds && Object.keys(bk.breeds).length) out.book = bk.breeds;\n      $('io').value = JSON.stringify(out, null, 2); $('iobox').open = true;\n      msg('Records of ' + Object.keys(out.breeds).length + ' breed(s)' + (out.book ? ' and the record book' : '') + ' are in the text box - copy them. (Import only works with the full Export.)');\n    };\n    try { chrome.storage.local.get(['hrpc_book'], function (r) { finish(r && r.hrpc_book); }); } catch (e) { finish(null); }\n  };\n  $('import').onclick = function () {\n    try {\n      const st = P.normalizeStore(JSON.parse($('io').value));\n      if (!Object.keys(st.breeds).length) { msg('Nothing to import'); return; }\n      store = st; useBreed(store.breeds[P.DEFAULT_BREED] ? P.DEFAULT_BREED : Object.keys(store.breeds)[0]); persist('Imported');\n    } catch (e) { msg('Invalid JSON'); }\n  };\n  $('app').addEventListener('input', onEdit); $('app').addEventListener('change', onEdit);\n  chrome.storage.local.get(KEY, function (r) {\n    store = P.normalizeStore((r || {})[KEY]);\n    let b = '', tabWanted = '', wizHint = null; try { const hs = (location.hash || '').slice(1).split('&tab='); b = decodeURIComponent(hs[0]); const tw = (hs[1] || '').split('&wiz='); tabWanted = tw[0]; if (tw[1]) wizHint = JSON.parse(decodeURIComponent(tw[1])); } catch (e) { b = ''; }     // opened from the panel: #<breed>[&tab=<tab>][&wiz=<values of the horse>]\n    if (!b) b = store.breeds[P.DEFAULT_BREED] ? P.DEFAULT_BREED : (Object.keys(store.breeds)[0] || P.DEFAULT_BREED);\n    const isNew = !store.breeds[b] && b !== P.DEFAULT_BREED;\n    Object.keys(store.breeds).forEach(function (n) { seedRecords(n, store.breeds[n]); });      // breeds that are still at 0 get the shared records (shown here; saved with the next Save)\n    lastSaved = snap();\n    if (isNew) { useBreed(P.DEFAULT_BREED in store.breeds ? P.DEFAULT_BREED : Object.keys(store.breeds)[0]); wizard(b, wizHint); return; }      // a breed the tool does not know yet: the assistant sets it up\n    useBreed(b);\n    if (tabWanted && $('pane_' + tabWanted)) showTab(tabWanted);\n  });\n})();\n";
  window.__hrpcOpenSettings = function (breed, tab) {
    if (document.getElementById('hrpc-settings-overlay')) return;
    const ov = document.createElement('div'); ov.id = 'hrpc-settings-overlay';
    ov.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#f1f4f4;display:flex;flex-direction:column';
    const bar = document.createElement('div');
    bar.style.cssText = 'flex:0 0 auto;background:#1e3c3e;color:#fff;padding:8px 12px;display:flex;justify-content:space-between;align-items:center;font:700 14px Roboto,Arial,sans-serif';
    bar.textContent = 'HR Price Calculator - Settings';
    const x = document.createElement('button'); x.textContent = 'Close \u2715';
    x.style.cssText = 'background:#fff;color:#1e3c3e;border:0;border-radius:6px;padding:7px 12px;font:700 14px Roboto,Arial,sans-serif';
    x.onclick = function () { ov.remove(); };
    bar.appendChild(x);
    const fr = document.createElement('iframe'); fr.style.cssText = 'flex:1 1 auto;border:0;width:100%;background:#f1f4f4';
    fr.srcdoc = OPTIONS_HTML;
    fr.onload = function () {
      const w = fr.contentWindow;
      try { w.chrome = chrome; w.HRPricing = window.HRPricing; w.HRParser = window.HRParser; w.HRMatrixUI = window.HRMatrixUI; w.location.hash = '#' + encodeURIComponent(breed || '') + (tab ? '&tab=' + tab : ''); } catch (e) { /* ignore */ }
      const s = w.document.createElement('script'); s.textContent = OPTIONS_JS; w.document.body.appendChild(s);
    };
    const ot = window.__hrpcOptTheme ? window.__hrpcOptTheme() : null;
    if (ot) {
      ov.style.background = ot.tok.bg; fr.style.background = ot.tok.bg; bar.style.background = ot.tok.bar; bar.style.color = ot.tok.barInk;
      x.style.background = ot.tok.xbg; x.style.color = ot.tok.xink;
      const prevLoad = fr.onload;
      fr.onload = function () { prevLoad(); try { const w = fr.contentWindow; w.document.documentElement.classList.add('th-' + ot.id); const st = w.document.createElement('style'); st.textContent = ot.css; w.document.head.appendChild(st); } catch (e) { /* ignore */ } };
    }
    ov.appendChild(bar); ov.appendChild(fr); document.body.appendChild(ov);
  };

  const showError = function (msg) {
    try {
      const d = document.createElement('div'); d.id = 'hrpc-us-error';
      d.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:2147483647;background:#ab4a3e;color:#fff;font:12px/1.3 Roboto,Arial,sans-serif;padding:6px 10px;border-radius:10px;max-width:70vw';
      d.textContent = 'HR Price Calculator (userscript) error: ' + msg; document.body.appendChild(d);
    } catch (e) { /* ignore */ }
  };
  try { console.log('[HRPC] userscript v1.20.2 test started'); } catch (e) { /* ignore */ }

  /* ---- pricing.js ---- */
  const HRPricing = (function () {
  const module = { exports: {} };
  const require = function () { return HRPricing; };
/* HR Price Calculator - pricing engine.
 *
 * Structure of the settings (one place per value):
 *   Game values   topConf, topGP, topBT, disciplines[i].top      the current best values in the game
 *   Price scale   stepConf, stepGP (points per level), basePrice, cap, minPrice, boMult, stallionDed, roundStep
 *   Bonuses       rating points, genes table (bonus % and stud HRC per gene), cleanLinesFactor, coi
 *   Competition   discStep, compShare, compCap
 *   Stud fee      curve (studPct*, studDecline*, studMax), table (tfTable), currencies (hrc*)
 *   Foal/preg.    foalShare, pregShare
 *   Reading       confSource
 * Levels: ten levels 0..9. The current top value in the game is always the highest level (9); below it every step is one level less.
 * Settings saved before schema 2 had the top at level 8: the start price is divided by 4 on load so that all prices stay the same.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HRPricing = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DISCIPLINES = ['Dressage', 'Endurance', 'Flat Racing', 'Western Reining', 'Driving', 'Eventing', 'Show Jumping'];
  const LV_TOP = 9, LV_MAX = 9;           // the top value of the game = the highest level (9) of levels 0..9

  const DEFAULTS = {
    schema: 3,
    // ---- game values (current best values in the game)
    topConf: 78.664, topGP: 707, topBT: 69.212,
    // ---- price scale
    stepConf: 1, stepGP: 15,              // points per level
    levelFactor: 2,                         // price factor per level (2 = the price doubles per level)
    // price at level 0 / 0 (a horse at both top values costs basePrice x levelFactor^18)
    basePrice: 2500, cap: 100000000, minPrice: 1000, boMult: 5, stallionDed: 0.5, roundStep: 5000,
    // ---- bonuses and deductions
    ratingPct: 0.05, ptsVG: 4, ptsGPlus: 2, ptsG: 1, ptsBA: -1,
    cleanLinesFactor: 2,                     // price factor for horses with clean lines (ticked per horse)
    genes: [                                // pct: price bonus per allele (0 = no bonus; homozygous counts as 3 alleles), stud: HRC per allele on the table stud fee
      { symbol: 'CR', pct: 0.10, stud: 5000 }, { symbol: 'D', pct: 0.10, stud: 5000 }, { symbol: 'SW1', pct: 0.10, stud: 5000 },
      { symbol: 'W20', pct: 0.10, stud: 5000 }, { symbol: 'STY', pct: 0.15, stud: 7500 }, { symbol: 'f', pct: 0.15, stud: 7500 },
      { symbol: 'At', pct: 0.05, stud: 2500 }, { symbol: 'A+', pct: 0.05, stud: 2500 }
    ],
    coi: { base: 0.05, threshold: 5, mult: 2 },
    // ---- competition bonus: discipline % -> discipline level (top = level 9, discStep points per level); levels above the
    // base-price level of the horse are paid as extra price levels
    disciplines: [
      { name: 'Dressage', top: 69.63 },
      { name: 'Endurance', top: 71 },
      { name: 'Flat Racing', top: 75.26 },
      { name: 'Western Reining', top: 72.5 },
      { name: 'Driving', top: 69.56 },
      { name: 'Eventing', top: 69.53 },
      { name: 'Show Jumping', top: 69.7 }
    ],
    discStep: 1, compShare: 1, compCap: 9,
    compMode: 'best',                        // 'sum' = all disciplines added, 'best' = only the best discipline counts
    // ---- stud fee
    // stud fee (% of BO): percentage of the Buy Out shown on the panel (rounded to the short-price step)
    studPctLow: 0.125, studPctTop: 0.05, studDeclineStart: 100000, studLowestAt: 40000000, studMax: 5000000,
    tfTable: [[60, -10000], [70, -7500], [75, -5000], [80, -2500], [85, 0], [86, 5000], [87, 7500], [88, 10000], [89, 12500],
              [90, 15000], [91, 17500], [92, 20000], [93, 22500], [94, 25000], [95, 50000], [96, 100000], [97, 350000],
              [98, 500000], [99, 750000], [100, 1000000]],
    hrcDP: 895, hrcFT: 9995, hrcWT: 1000,   // HRC per 1 DP / FT / WT (global, the same for every breed)
    // ---- foal and pregnancy
    foalShare: 1, pregShare: 0.5,
    // ---- reading the page
    confSource: 'allTime',                  // 'allTime' = all-time high conformation, 'maxRange' = max range
  };

  /* Settings saved by older versions are converted so that prices stay the same:
   * zero point + game maximum / step  ->  top value + step;  ignore list + STY/f/At amounts  ->  gene table. */
  function migrate(o) {
    if (!o) return {};
    const n = JSON.parse(JSON.stringify(o));
    if (!(n.schema >= 2)) {                  // the top value was level 8 before: every horse is one level higher on both scales now (x2 x2)
      if (n.basePrice != null) n.basePrice = n.basePrice / 4;
      n.schema = 2;
    }
    if (n.schema < 3) {                      // schema 3: the stud fee curve works on the Buy Out shown (= mare-equivalent value x multiplier), not on Starting Bid x multiplier
      const f = 1 - (n.stallionDed != null ? n.stallionDed : DEFAULTS.stallionDed), bm = n.boMult != null ? n.boMult : DEFAULTS.boMult;
      const r = n.studBasis === 'Starting Bid' ? bm / f : 1 / f;   // new basis / old basis
      if (n.studPctLow != null) n.studPctLow = n.studPctLow / r;
      if (n.studPctTop != null) n.studPctTop = n.studPctTop / r;
      if (n.studDeclineStart != null) n.studDeclineStart = Math.round(n.studDeclineStart * r);
      if (n.studLowestAt != null) n.studLowestAt = Math.round(n.studLowestAt * r);
      n.schema = 3;
    }
    delete n.studBasis;
    const legacyKeys = ['tfMaxConf', 'tfMaxGP', 'tfMaxBT', 'confZero', 'confStep', 'confMax', 'gpZero', 'gpStep', 'gpMax', 'scaleFromMax', 'compShift', 'ignoreGenes', 'tfSty', 'tfF', 'tfAt'];
    const isLegacy = legacyKeys.some(function (k) { return k in n; });
    if (n.topConf == null && n.tfMaxConf != null) n.topConf = n.tfMaxConf;
    if (n.topGP == null && n.tfMaxGP != null) n.topGP = n.tfMaxGP;
    if (n.topBT == null && n.tfMaxBT != null) n.topBT = n.tfMaxBT;
    if (isLegacy) {                          // older versions used these as defaults
      if (n.topConf == null) n.topConf = 77.888;
      if (n.topGP == null) n.topGP = 740;
      if (n.topBT == null) n.topBT = 67;
    }
    const topC = n.topConf != null ? n.topConf : DEFAULTS.topConf, topG = n.topGP != null ? n.topGP : DEFAULTS.topGP;
    const fromMax = n.scaleFromMax !== false;
    if (n.stepConf == null && (n.confZero != null || n.confStep != null || n.scaleFromMax != null)) {
      const lv = (n.confMax != null ? n.confMax : 9) - 1, zero = n.confZero != null ? n.confZero : 68;
      n.stepConf = Math.round(((fromMax && topC > zero && lv > 0) ? (topC - zero) / lv : (n.confStep > 0 ? n.confStep : 1)) * 1e4) / 1e4;
    }
    if (n.stepGP == null && (n.gpZero != null || n.gpStep != null || n.scaleFromMax != null)) {
      const lv = (n.gpMax != null ? n.gpMax : 9) - 1, zero = n.gpZero != null ? n.gpZero : 560;
      n.stepGP = Math.round(((fromMax && topG > zero && lv > 0) ? (topG - zero) / lv : (n.gpStep > 0 ? n.gpStep : 10)) * 1e4) / 1e4;
    }
    if (n.genes == null && (n.ignoreGenes != null || n.tfSty != null || n.tfF != null || n.tfAt != null)) {
      const ign = n.ignoreGenes != null ? n.ignoreGenes : ['E', 'e', 'A', 'a', 'LP', 'PATN1', 'PATN2', 'nd1'];
      const rows = ign.map(function (s) { return { symbol: s, price: false, stud: 0 }; });
      [['STY', 'tfSty', 7500], ['f', 'tfF', 10000], ['At', 'tfAt', 5000]].forEach(function (x) {
        const amount = n[x[1]] != null ? n[x[1]] : x[2];
        const hit = rows.filter(function (r) { return r.symbol.toLowerCase() === x[0].toLowerCase(); })[0];
        if (hit) hit.stud = amount; else rows.push({ symbol: x[0], price: true, stud: amount });
      });
      n.genes = rows;
    }
    if (Array.isArray(n.disciplines)) n.disciplines = n.disciplines.map(function (d) {
      if (!d) return d;
      const out = {}; if (d.name != null) out.name = d.name;
      const t = d.top != null ? d.top : d.maxPct; if (t != null) out.top = t;
      return out;
    });
    if (Array.isArray(n.genes)) {            // older versions: one bonus for all "price" genes -> a bonus per gene
      const old = n.genePct != null ? n.genePct : 0.15;
      n.genes = n.genes.map(function (g) {
        if (!g) return g;
        return { symbol: g.symbol, pct: g.pct != null ? g.pct : (g.price ? old : 0), stud: g.stud || 0 };
      });
    }
    delete n.genePct; delete n.genesUnlisted;
    delete n.linePct; delete n.famousLines;   // famous lines were replaced by the manual clean-lines factor
    return n;
  }

  function mergeSettings(over) {
    const S = JSON.parse(JSON.stringify(DEFAULTS));
    over = migrate(over);
    Object.keys(over).forEach(function (k) {
      if (k === 'disciplines' && Array.isArray(over.disciplines)) {
        over.disciplines.forEach(function (d, i) { if (S.disciplines[i] && d) Object.assign(S.disciplines[i], d); });
      } else if (k === 'coi' && over.coi) {
        Object.assign(S.coi, over.coi);
      } else if (k in S) {
        S[k] = over[k];
      }
    });
    return S;
  }

  /* ---- settings store: { v: 3, breeds: { "<breed>": breed settings }, global: { hrcDP, hrcFT, hrcWT } }
   * Older versions saved one flat settings object; it becomes the settings of the default breed. */
  const DEFAULT_BREED = 'Appaloosa Horse';
  /* settings that differ from the defaults for a breed that is set up for the first time (record values are NOT part of it, they start at 0) */
  const BREED_PRESETS = {
    'Quarter Horse': {
      ptsVG: 2, ptsGPlus: 1, ptsG: 0.5,
      genes: [
        { symbol: 'CR', pct: 0.1, stud: 5000 }, { symbol: 'D', pct: 0.1, stud: 5000 }, { symbol: 'SW1', pct: 0.1, stud: 5000 }, { symbol: 'W20', pct: 0.1, stud: 5000 },
        { symbol: 'G', pct: 0.15, stud: 7500 }, { symbol: 'f', pct: 0.15, stud: 7500 }, { symbol: 'At', pct: 0.05, stud: 2500 }, { symbol: 'A+', pct: 0.05, stud: 2500 },
        { symbol: 'Z', pct: 0.1, stud: 5000 }, { symbol: 'CH', pct: 0.1, stud: 5000 }, { symbol: 'prl', pct: 0.15, stud: 7500 }, { symbol: 'OLW', pct: 0.1, stud: 5000 },
        { symbol: 'rb', pct: 0.15, stud: 7500 }, { symbol: 'RN', pct: 0.05, stud: 2500 }
      ]
    }
  };
  /* the record values of the breeds the creator has set up (used by "Reset to defaults" only; a brand-new breed starts at 0) */
  const BREED_RECORDS = {
    'Lipizzaner Horse': { topConf: 94.863, topGP: 830, topBT: 80.742, disc: [85.53, 78.94, 71.39, 81.38, 76.2, 82.8, 75.38] },
    'Quarter Horse': { topConf: 99.674, topGP: 979, topBT: 94.15, disc: [95.63, 94.94, 97.56, 97.75, 93.63, 95.88, 95.57] }
  };
  /* "Reset to defaults" for one breed: Appaloosa = the built-in defaults; a breed with known values gets its own settings and records; any other breed gets the neutral settings with records at 0 */
  function resetSettings(name) {
    if (name === DEFAULT_BREED) return mergeSettings(null);
    const nb = newBreedSettings(name, mergeSettings(null)), r = BREED_RECORDS[name];
    if (r) { nb.topConf = r.topConf; nb.topGP = r.topGP; nb.topBT = r.topBT; (nb.disciplines || []).forEach(function (d, i) { if (r.disc[i] != null) d.top = r.disc[i]; }); }
    return nb;
  }
  /* settings for a new breed: a copy of the base, records at 0, plus the preset of that breed if there is one */
  function newBreedSettings(name, base) {
    const nb = JSON.parse(JSON.stringify(base));
    nb.topConf = 0; nb.topGP = 0; nb.topBT = 0;
    (nb.disciplines || []).forEach(function (d) { d.top = 0; });
    const pr = BREED_PRESETS[name];
    if (pr) Object.keys(pr).forEach(function (k) { nb[k] = JSON.parse(JSON.stringify(pr[k])); });
    return nb;
  }
  const GLOBAL_KEYS = ['hrcDP', 'hrcFT', 'hrcWT'];

  function normalizeStore(raw) {
    const out = { v: 3, breeds: {}, global: {} };
    if (!raw || typeof raw !== 'object') return out;
    if (raw.breeds && typeof raw.breeds === 'object') {
      Object.keys(raw.breeds).forEach(function (b) { if (raw.breeds[b] && typeof raw.breeds[b] === 'object') out.breeds[b] = JSON.parse(JSON.stringify(raw.breeds[b])); });
      GLOBAL_KEYS.forEach(function (k) { if (raw.global && raw.global[k] != null) out.global[k] = raw.global[k]; });
    } else if (Object.keys(raw).length) {                    // flat settings of an older version
      const flat = JSON.parse(JSON.stringify(raw));
      GLOBAL_KEYS.forEach(function (k) { if (flat[k] != null) { out.global[k] = flat[k]; delete flat[k]; } });
      out.breeds[DEFAULT_BREED] = flat;
    }
    return out;
  }

  /* settings that apply to a breed. A breed without own settings uses a copy of the default breed (known = false). */
  function settingsFor(raw, breed) {
    const st = normalizeStore(raw);
    const name = (breed && String(breed).trim()) || '';
    let src = name ? st.breeds[name] : st.breeds[DEFAULT_BREED];
    const known = name ? (!!src || name === DEFAULT_BREED) : false;     // no breed found on the page: nothing is assumed (the user picks the breed in the panel)
    if (!src) src = st.breeds[DEFAULT_BREED] || st.breeds[Object.keys(st.breeds)[0]] || null;
    const S = mergeSettings(src);
    GLOBAL_KEYS.forEach(function (k) { if (st.global[k] != null && isFinite(Number(st.global[k]))) S[k] = Number(st.global[k]); });
    return { S: S, known: known, breed: name, detected: !!name };
  }

  const clamp = function (x, lo, hi) { return Math.max(lo, Math.min(hi, x)); };
  const num = function (v) { v = Number(v); return isFinite(v) ? v : 0; };
  const isBlank = function (v) { return v === null || v === undefined || v === '' || (typeof v === 'number' && isNaN(v)); };

  /* level 0..9 of a value: the game top is level 9, every step below it is one level less */
  function level(value, top, step) {
    return clamp(LV_TOP + (num(value) - top) / (step > 0 ? step : 1), 0, LV_MAX);
  }

  /* price factor per level; a value that is not above 1 would make better horses cheaper, so 2 is used instead */
  function factorOf(S) { return S.levelFactor > 1 ? S.levelFactor : 2; }

  function isMale(h, role) {
    if (role === 'sire') return true;
    if (role === 'foal') return h.sex === 'Stallion' || h.sex === 'Colt';
    return h.sex === 'Stallion';
  }

  /* alleles of a gene as counted for the bonus: homozygous counts as three */
  function weight(n) { n = num(n); return n >= 2 ? 3 : (n > 0 ? 1 : 0); }

  /* genes of the gene line [{token, copies}]: map = alleles per symbol; list = genes that give a price bonus */
  function countGenes(tokens, S) {
    const rule = {};
    (S.genes || []).forEach(function (g) { rule[g.symbol] = g; });
    const map = {};
    (tokens || []).forEach(function (t) {
      let k = t.token;
      if (t.bare && !rule[k] && k.length > 2) { const q = Object.keys(rule).filter(function (x) { return x.toLowerCase() === k.toLowerCase(); }); if (q.length === 1) k = q[0]; }      // Pck = PCK = pck
      map[k] = Math.max(map[k] || 0, t.copies || 1);
    });
    let count = 0; const list = [], skipped = [];
    Object.keys(map).forEach(function (sym) {
      const g = rule[sym];
      if (g && g.pct > 0) { count += weight(map[sym]); list.push(sym + (map[sym] > 1 ? '²' : '')); } else skipped.push(sym);
    });
    return { count: count, list: list, skipped: skipped, map: map };
  }

  /* Extra price levels from the competition at a given base-price level r: every discipline level above r counts
   * (all disciplines added, or only the best one), times compShare, at most compCap. */
  function extraLevelsAt(r, Ds, S) {
    let e = 0;
    if (S.compMode === 'best') Ds.forEach(function (d) { e = Math.max(e, d - r); });
    else Ds.forEach(function (d) { e += Math.max(0, d - r); });
    return Math.min(Math.max(0, S.compCap), Math.max(0, e) * S.compShare);
  }

  /* Total price level L(R) = R + extra levels. Adding all disciplines can make L fall when the base level R rises
   * (every level of R removes a level from each discipline above it). A horse with a better conformation/GP must never be
   * valued lower than a weaker horse with the same discipline levels, so L is the highest L(r) for all r <= R.
   * L is piecewise linear in r, so it is enough to look at the breakpoints. */
  function totalLevel(R, Ds, S) {
    const cand = [0, R];
    Ds.forEach(function (d) { if (d > 0 && d < R) cand.push(d); });
    const sorted = Ds.slice().sort(function (a, b) { return b - a; });
    const share = S.compShare > 0 ? S.compShare : 0;
    if (share > 0 && S.compCap >= 0) {
      let sum = 0;
      sorted.forEach(function (d, i) {                       // where the cap starts to bind
        sum += d; const r = (sum - S.compCap / share) / (i + 1); if (r > 0 && r < R) cand.push(r);
      });
      if (sorted.length) { const r = sorted[0] - S.compCap / share; if (r > 0 && r < R) cand.push(r); }
    }
    let best = -Infinity;
    cand.forEach(function (r) { best = Math.max(best, r + extraLevelsAt(r, Ds, S)); });
    return { levels: best - R, plain: extraLevelsAt(R, Ds, S) };
  }

  /* One horse: price levels from conformation and GP, competition levels, bonuses, COI. */
  function calcHorse(h, S, role) {
    role = role || 'main';
    const male = isMale(h, role);
    const cl = level(h.conf, S.topConf, S.stepConf);
    const gl = level(h.gp, S.topGP, S.stepGP);
    const R = cl + gl;                                        // level of the base price

    // competition: discipline level above the base-price level counts as extra price levels
    const comp = S.disciplines.map(function (d, i) {
      const p = h.disc ? h.disc[i] : null;
      if (isBlank(p) || !(d.top > 0)) return { name: d.name, pct: isBlank(p) ? null : p, top: d.top, level: null, excess: 0 };
      const lv = level(p, d.top, S.discStep);
      return { name: d.name, pct: p, top: d.top, level: lv, excess: Math.max(0, lv - R) };
    });
    const Ds = comp.filter(function (c) { return c.level !== null; }).map(function (c) { return c.level; });
    const tl = totalLevel(R, Ds, S);
    const compLevels = tl.levels;

    const F = factorOf(S);
    const base0 = S.basePrice * Math.pow(F, R);               // without competition
    const raw = base0 * Math.pow(F, compLevels);
    const maleF = male ? 1 - S.stallionDed : 1;
    const baseEq = Math.min(S.cap, raw);                      // as if the horse were a mare
    const base = Math.min(S.cap, raw * maleF);
    const baseNoComp = Math.min(S.cap, base0 * maleF);

    const pts = num(h.vg) * S.ptsVG + num(h.gplus) * S.ptsGPlus + num(h.g) * S.ptsG + num(h.ba) * S.ptsBA;
    const ratingPct = pts * S.ratingPct;
    const gmap = h.alleleMap || {}, geneParts = [];
    let genePct = 0;
    (S.genes || []).forEach(function (g) {
      const w = weight(gmap[g.symbol]);
      if (w > 0 && g.pct > 0) { geneParts.push({ symbol: g.symbol, alleles: num(gmap[g.symbol]), weight: w, pct: g.pct * w }); genePct += g.pct * w; }
    });
    const totalPct = ratingPct + genePct;
    const totalAmt = base * totalPct;

    const coi = num(h.coi);
    const coiPct = coi <= 0 ? 0 : Math.min(1, S.coi.base + (coi >= S.coi.threshold ? S.coi.mult * coi / 100 : 0));
    const coiAmt = -Math.max(0, base + totalAmt) * coiPct;

    const cf = h.cleanLines ? (S.cleanLinesFactor > 0 ? S.cleanLinesFactor : 1) : 1;   // clean lines: manual tick, multiplies the price
    const own = Math.max(S.minPrice, Math.min(S.cap, (base + totalAmt + coiAmt) * cf));
    const X = baseEq * (1 + totalPct);
    const eqValue = Math.max(S.minPrice, Math.min(S.cap, (X - Math.max(0, X) * coiPct) * cf));

    return { male: male, cl: cl, gl: gl, R: R, comp: comp, compLevels: compLevels, compPlain: tl.plain, compFactor: Math.pow(F, compLevels),
             compAmt: base - baseNoComp, base0: base0, base: base, baseEq: baseEq, baseNoComp: baseNoComp,
             pts: pts, ratingPct: ratingPct, genePct: genePct, geneParts: geneParts, cleanFactor: cf, totalPct: totalPct, totalAmt: totalAmt,
             coiPct: coiPct, coiAmt: coiAmt, own: own, eqValue: eqValue };
  }

  /* Price matrix (base price by conformation level x GP level). Mares, or stallions with the deduction. */
  function matrix(S, male) {
    const cs = S.stepConf > 0 ? S.stepConf : 1, gs = S.stepGP > 0 ? S.stepGP : 1;
    const cols = [], rows = [];
    for (let j = 0; j <= LV_MAX; j++) cols.push({ level: j, value: S.topGP + (j - LV_TOP) * gs });
    for (let i = 0; i <= LV_MAX; i++) {
      const cells = [];
      for (let j = 0; j <= LV_MAX; j++) cells.push(Math.min(S.cap, S.basePrice * Math.pow(factorOf(S), i + j) * (male ? 1 - S.stallionDed : 1)));
      rows.push({ level: i, value: S.topConf + (i - LV_TOP) * cs, cells: cells });
    }
    return { rows: rows, cols: cols, confStep: cs, gpStep: gs, factor: factorOf(S), top: LV_TOP };
  }

  /* Stud fee percentage: falls continuously (log scale) from studPctLow to studPctTop. */
  function studPct(basis, S) {
    const a = Math.log(S.studDeclineStart), b = Math.log(S.studLowestAt);
    let f = (Math.log(Math.max(basis, S.studDeclineStart)) - a) / (b - a);
    if (!isFinite(f)) f = 0;
    f = clamp(f, 0, 1);
    return S.studPctLow + (S.studPctTop - S.studPctLow) * f;
  }

  /* The raw fee (value x falling percentage) can dip when the percentage falls faster than the value rises.
   * The stud fee of a better stallion must never be lower than that of a worse one, so the fee is the running maximum
   * of the raw curve (it can only turn down once, inside the decline range). */
  function studPeak(S) {
    const v0 = S.studDeclineStart, v1 = S.studLowestAt;
    if (!(v1 > v0) || !(S.studPctLow > S.studPctTop)) return null;
    const k = (S.studPctLow - S.studPctTop) / Math.log(v1 / v0);
    const b = Math.max(v0, v0 * Math.exp((S.studPctLow - k) / k));
    return b < v1 ? b : null;
  }
  function studFeeAt(b, S) {
    let fee = b * studPct(b, S);
    const pk = studPeak(S);
    if (pk !== null && b >= pk) fee = Math.max(fee, pk * studPct(pk, S));
    return Math.min(S.studMax, fee);
  }
  function studOf(basis, S) {
    const fee = studFeeAt(basis, S);
    return { basis: basis, pct: studPct(basis, S), eff: basis > 0 ? fee / basis : 0, fee: fee };
  }
  /* Stud fee (curve) for a stallion whose own value (with stallion deduction) is sv. */
  function studFeeFor(sv, S) {
    const basis = Math.min(S.cap, sv / Math.max(0.0001, 1 - S.stallionDed) * S.boMult);   // Buy Out of that stallion
    return studOf(basis, S);
  }

  /* Table method: percent of the game top -> HRC, linear between the rows, clamped at both ends. */
  function tableLookup(table, pct) {
    const t = (table || []).filter(function (r) { return isFinite(r[0]) && isFinite(r[1]); }).slice().sort(function (a, b) { return a[0] - b[0]; });
    if (!t.length) return 0;
    if (pct <= t[0][0]) return t[0][1];
    if (pct >= t[t.length - 1][0]) return t[t.length - 1][1];
    for (let i = 1; i < t.length; i++) {
      if (pct <= t[i][0]) {
        const x0 = t[i - 1][0], y0 = t[i - 1][1], x1 = t[i][0], y1 = t[i][1];
        return x1 === x0 ? y1 : y0 + (y1 - y0) * (pct - x0) / (x1 - x0);
      }
    }
    return t[t.length - 1][1];
  }

  /* Stud fee (table): conformation, GP and BT = (GP/10 + conformation)/2 as % of the game top, each looked up in the table,
   * the highest of the three is used, plus the HRC per allele of the gene table, never below 0. h.alleleMap = {symbol: alleles}. */
  function studFeeTable(h, S) {
    const conf = num(h.conf), gp = num(h.gp), bt = (gp / 10 + conf) / 2;
    const pc = function (v, mx) { return mx > 0 ? v / mx * 100 : 0; };
    const pcts = [pc(conf, S.topConf), pc(gp, S.topGP), pc(bt, S.topBT)];
    const amounts = pcts.map(function (x) { return tableLookup(S.tfTable, x); });
    const best = Math.max(amounts[0], amounts[1], amounts[2]);
    const used = amounts[0] === best ? 0 : (amounts[1] === best ? 1 : 2);   // which of the three table values counts (first one on a tie)
    const map = h.alleleMap || {};
    const parts = [];
    (S.genes || []).forEach(function (g) { const n = num(map[g.symbol]); if (n > 0 && g.stud) parts.push({ symbol: g.symbol, alleles: n, amount: n * g.stud }); });
    const bonus = parts.reduce(function (s, x) { return s + x.amount; }, 0);
    return { conf: conf, gp: gp, bt: bt, pcts: pcts, amounts: amounts, best: best, used: used, geneBonus: bonus, geneParts: parts, fee: Math.max(0, best + bonus) };
  }

  /* Determines the discipline with the highest level (0..9) and checks for ties */
  function bestDiscipline(comp) {
    const valid = (comp || [])
      .map(function (c, i) { return Object.assign({ index: i }, c); })
      .filter(function (c) { return c.level !== null; })
      .sort(function (a, b) {
        if (Math.abs(b.level - a.level) > 1e-6) return b.level - a.level;
        return (b.pct / (b.top || 1)) - (a.pct / (a.top || 1));   // same level (e.g. all at the lowest): the one proportionally closest to its record
      });
    const best = valid.length ? valid[0] : null;
    /* always a recommendation: when every level is at the bottom, the one closest to its record (relative) is chosen, no tie list */
    const tied = best ? (best.level > 0.005 ? valid.filter(function (x) { return Math.abs(x.level - best.level) <= 0.005; }) : [best]) : [];
    return { best: best, tied: tied, ranked: valid };
  }

  /* HRC amount in DP / FT / WT (rates = HRC per 1 unit), whole numbers */
  function currencies(hrc, S) {
    const c = function (rate) { return rate > 0 ? Math.round(hrc / rate) : null; };
    return { hrc: hrc, dp: c(S.hrcDP), ft: c(S.hrcFT), wt: c(S.hrcWT) };
  }

  /* Short price in rounding steps, e.g. 4.095m / 725k */
  function shortPrice(x, S) {
    const step = S.roundStep;
    const r = Math.max(step, Math.round(x / step) * step);
    const fmt = function (v) { return String(Math.round(v * 1000) / 1000); };
    return r >= 1000000 ? fmt(r / 1000000) + 'm' : fmt(r / 1000) + 'k';
  }

  /* Main horse incl. foal at foot / pregnancy.
   * ctx: {foalAtFoot, foalOwn, pregnant, method:'Average'|'Stud fee', sireOwn, paidFee, unbornSex:'Filly'|'Colt'|'Untested'} */
  function calcMain(main, ctx, S) {
    ctx = ctx || {};
    const m = calcHorse(main, S, 'main');
    const isMare = main.sex !== 'Stallion';

    const foalAdd = (isMare && ctx.foalAtFoot) ? num(ctx.foalOwn) * S.foalShare : 0;

    let avg = 0, sireFeeUsed = 0, sireCalcFee = 0, factor = 1, pregAdd = 0;
    if (isMare && ctx.pregnant) {
      sireCalcFee = studFeeFor(num(ctx.sireOwn), S).fee;
      sireFeeUsed = isBlank(ctx.paidFee) ? sireCalcFee : Number(ctx.paidFee);
      factor = ctx.unbornSex === 'Filly' ? 1 : 1 - S.stallionDed;
      if (ctx.method === 'Stud fee') pregAdd = sireFeeUsed * factor;
      else { avg = (m.own + num(ctx.sireOwn)) / 2; pregAdd = avg * S.pregShare * factor; }
    }

    const sb = Math.max(S.minPrice, Math.min(S.cap, m.own + foalAdd + pregAdd));
    const bo = m.male ? Math.min(S.cap, m.eqValue * S.boMult) : Math.min(S.cap, sb * S.boMult);

    let stud = null;
    if (m.male) {
      stud = studOf(Math.min(S.cap, Math.max(S.roundStep, Math.round(bo / S.roundStep) * S.roundStep)), S);   // the Buy Out exactly as shown
    }
    const tableFee = m.male ? studFeeTable(main, S) : null;
    return { tableFee: tableFee, tableShort: tableFee ? shortPrice(tableFee.fee, S) : null, horse: m, foalAdd: foalAdd, avg: avg,
             sireCalcFee: sireCalcFee, sireFeeUsed: sireFeeUsed, factor: factor, pregAdd: pregAdd, sb: sb, bo: bo, stud: stud,
             sbShort: shortPrice(sb, S), boShort: shortPrice(bo, S), studShort: stud ? shortPrice(stud.fee, S) : null };
  }

  return { DISCIPLINES: DISCIPLINES, DEFAULTS: DEFAULTS, factorOf: factorOf, LV_TOP: LV_TOP, LV_MAX: LV_MAX, mergeSettings: mergeSettings, level: level,
           countGenes: countGenes, weight: weight, DEFAULT_BREED: DEFAULT_BREED, newBreedSettings: newBreedSettings, resetSettings: resetSettings, GLOBAL_KEYS: GLOBAL_KEYS, normalizeStore: normalizeStore, settingsFor: settingsFor, calcHorse: calcHorse, bestDiscipline: bestDiscipline, calcMain: calcMain, matrix: matrix, studFeeTable: studFeeTable,
           tableLookup: tableLookup, currencies: currencies, studPct: studPct, studFeeAt: studFeeAt, studPeak: studPeak,
           studFeeFor: studFeeFor, shortPrice: shortPrice };
});

  return module.exports;
})();
  /* ---- parser.js ---- */
  const HRParser = (function () {
  const module = { exports: {} };
  const require = function () { return HRPricing; };
/* HR Price Calculator - reads horse data from the page text
 * (game page + the summary line that HRToolkit injects). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HRParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SUP = { '¹': 1, '²': 2, '³': 3, '⁴': 4 };
  // HRToolkit codes -> index in the calculator's discipline order
  const DISC_CODES = { DR: 0, EN: 1, RC: 2, RE: 3, DV: 4, EV: 5, SJ: 6 };

  function normalize(t) {
    return String(t || '').replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/[ \t]+/g, ' ');
  }

  function parseGeneTokens(s) {
    const out = [], re = /([A-Za-z][A-Za-z0-9]*)([¹²³⁴])/g;
    let m;
    while ((m = re.exec(s || ''))) out.push({ token: m[1], copies: SUP[m[2]] });
    /* patterns without a number ("... STY¹At¹ Pck"): a separate word counts as one copy; it only matters when the gene table of the breed has it */
    String(s || '').replace(/[A-Za-z][A-Za-z0-9]*[¹²³⁴]/g, ' ').split(/\s+/).forEach(function (w) { if (/^[A-Za-z][A-Za-z0-9+]{1,11}$/.test(w) && !out.some(function (x) { return x.token === w; })) out.push({ token: w, copies: 1, bare: true }); });
    return out;
  }

  const DISC_ALIASES = { dressage: 0, endurance: 1, flatracing: 2, racing: 2, westernreining: 3, reining: 3, driving: 4, eventing: 5, showjumping: 6 };

  /* Competition scores table on the page: "Driving 276 (56.43%) 77.0 - 79.0" -> percent with 2 decimals */
  function parseDisciplineTable(t, gps) {
    const out = [null, null, null, null, null, null, null];
    const re = /(Dressage|Endurance|Flat\s*racing|Racing|Western\s*reining|Reining|Driving|Eventing|Show\s*jumping)\s*:?\s*(\d+)\s*\(\s*(\d{1,3}(?:\.\d+)?)\s*%\s*\)/gi;
    let m;
    while ((m = re.exec(t))) {
      const idx = DISC_ALIASES[m[1].toLowerCase().replace(/\s+/g, '')];
      if (idx !== undefined && out[idx] === null) { out[idx] = parseFloat(m[3]); if (gps) gps[idx] = parseInt(m[2], 10); }
    }
    return out;
  }

  function parseHorseText(raw) {
    const t = normalize(raw);
    const out = { hasData: false, disc: [null, null, null, null, null, null, null], discPrecise: [null, null, null, null, null, null, null], geneTokens: null };
    let m;

    // "587 • 71.265/[71.561]" = GP, all-time high conformation, max range
    m = t.match(/(\d{3})\s*[•·]\s*(\d{2,3}\.\d+)\s*\/\s*\[(\d{2,3}\.\d+)\]/);
    if (m) { out.gp = +m[1]; out.confAllTime = +m[2]; out.confMaxRange = +m[3]; }
    else {
      m = t.match(/Genetic Potential\s*(\d{3})/i); if (m) out.gp = +m[1];
      m = t.match(/(\d{3})\s*[•·]\s*\[(\d{2,3}\.\d+)\]/);
      if (m) { if (out.gp == null) out.gp = +m[1]; out.confMaxRange = +m[2]; }
    }

    // "0VG 0G+ 3G 1BA • E¹A¹nd1¹LP²PATN1¹SW1¹ •"  (newer HRToolkit: "0VG 0+3G 0BA • A¹CR¹nd1¹LP²SW1¹ •")
    m = t.match(/(\d+)\s*VG\s+(\d+)\s*(?:G\s*)?\+\s*(\d+)\s*G\s+(\d+)\s*BA/);
    if (m) {
      out.vg = +m[1]; out.gplus = +m[2]; out.g = +m[3]; out.ba = +m[4];
      const tail = t.slice(m.index + m[0].length);
      const gm = tail.match(/^\s*[•·]\s*([^•·\n]+?)\s*(?:[•·]|\n|$)/);
      if (gm) out.geneTokens = parseGeneTokens(gm[1]);
    } else {
      m = t.match(/Conformation\s*[-–:]?\s*((?:\d+\s*(?:VG-|VG|G\+|G|A|BA|P)(?![A-Za-z+-])\s*)+)/);      // not \b: after "G+" there is no word boundary
      if (m) {
        out.vg = 0; out.gplus = 0; out.g = 0; out.ba = 0;
        const re = /(\d+)\s*(VG-|VG|G\+|G|A|BA|P)(?![A-Za-z+-])/g; let k;
        while ((k = re.exec(m[1]))) {
          if (k[2] === 'VG') out.vg = +k[1];
          else if (k[2] === 'G+') out.gplus = +k[1];
          else if (k[2] === 'G') out.g = +k[1];
          else if (k[2] === 'BA') out.ba = +k[1];
        }
      }
    }
    // all seven ratings (VG, VG-, G+, G, A, BA, P) of the line, in any order; the code is only made when all twelve ratings are accounted for
    (function () {
      const sm = t.match(/\d+\s*VG(?!\w)[^•·\n]*/); if (!sm) return;
      const idx = { 'VG': 0, 'VG-': 1, 'G+': 2, '+': 2, 'G': 3, 'A': 4, 'BA': 5, 'P': 6 }, cnt = [null, null, null, null, null, null, null];
      const re = /(\d+)\s*(VG-|VG|G\+|\+|G|BA|A|P)(?![A-Za-z\u00b9\u00b2\u00b3\u2074])/g; let k;
      while ((k = re.exec(sm[0]))) cnt[idx[k[2]]] = +k[1];
      if (out.vg === undefined && cnt[0] !== null && cnt[3] !== null && cnt[5] !== null) { out.vg = cnt[0]; out.gplus = cnt[2] || 0; out.g = cnt[3]; out.ba = cnt[5]; }   // line with more than the four classic ratings
      const sum = cnt.reduce(function (x, y) { return x + (y || 0); }, 0);
      if (sum !== 12) return;                                   // something is missing: not used for the statistics
      out.rt = cnt.map(function (x) { return x || 0; });
      out.rtCode = out.rt.map(function (x) { return x.toString(13); }).join('');
    })();
    // the game's own header "Conformation - 1G+ 8G 3A" lists every rating present (VG, VG-, G+, G, A, BA, P): authoritative source for the statistics code
    if (!out.rtCode) {
      const hm = t.match(/Conformation\s*[-\u2013:]\s*((?:\d+\s*(?:VG-|VG|G\+|G|BA|A|P)(?![A-Za-z+-])\s*)+)/);
      if (hm) {
        const idx = { 'VG': 0, 'VG-': 1, 'G+': 2, 'G': 3, 'A': 4, 'BA': 5, 'P': 6 }, c = [0, 0, 0, 0, 0, 0, 0], re = /(\d+)\s*(VG-|VG|G\+|G|BA|A|P)(?![A-Za-z+-])/g; let k;
        while ((k = re.exec(hm[1]))) c[idx[k[2]]] += +k[1];
        if (c.reduce(function (x, y) { return x + y; }, 0) === 12) { out.rt = c; out.rtCode = c.map(function (x) { return x.toString(13); }).join(''); }
      }
    }
    if (!out.geneTokens) {   // fallback: a bullet-delimited segment made only of "token + superscript" items near the GP line
      const gi = t.search(/(\d{3})\s*[•·]\s*(\d{2,3}\.\d+)\s*\/\s*\[/);
      const seg = gi >= 0 ? t.slice(gi, gi + 600) : '';
      const gm2 = seg.match(/[•·]\s*((?:[A-Za-z][A-Za-z0-9]*[¹²³⁴]\s*)+(?:[A-Za-z][A-Za-z0-9]{1,11}\s*)*)\s*[•·]/);
      if (gm2) out.geneTokens = parseGeneTokens(gm2[1]);
    }

    // "DR-60.2/177 DV-59.0/286 ..."
    const dre = /\b(DR|DV|EN|EV|RC|RE|SJ)\s*-\s*(\d+(?:\.\d+)?)\s*\/\s*\d+/g;
    while ((m = dre.exec(t))) out.disc[DISC_CODES[m[1]]] = parseFloat(m[2]);

    out.discGP = [null, null, null, null, null, null, null]; out.discPrecise = parseDisciplineTable(t, out.discGP);
    if (out.gp == null) { m = t.match(/GP total:\s*(\d{3})/i); if (m) out.gp = +m[1]; }
    m = t.match(/\bBT\s+(\d+(?:\.\d+)?)/); if (m) out.bt = parseFloat(m[1]);
    m = t.match(/COI:\s*(\d+(?:\.\d+)?)\s*%/); if (m) out.coi = parseFloat(m[1]);
    m = t.match(/[♀♂]/); if (m) out.sex = m[0] === '♂' ? 'Stallion' : 'Mare';
    m = t.match(/^\s*(.{1,60}?)\s*[♀♂]/m); if (m) out.name = m[1].trim();
    // the page prints the sex as a word in front of the breed line: "Mare Appaloosa Horse, 4 years 4 months"
    m = t.match(/\b(Mare|Stallion|Gelding|Filly|Colt)\s+[A-Za-z\u00C0-\u024F][A-Za-z\u00C0-\u024F' .\-]{1,40},\s*\d+\s*(?:years?|months?|weeks?|days?)/);
    if (m) { out.sex = (m[1] === 'Stallion' || m[1] === 'Colt') ? 'Stallion' : 'Mare'; out.sexWord = m[1]; }

    // breed: the line under the name, "Appaloosa Horse, 3 years 1 month" (a sex word in front is removed)
    m = t.match(/^[ \t]*((?:(?:Mare|Stallion|Gelding|Filly|Colt)\s+)?[A-Z][A-Za-z\u00C0-\u024F' .\-]{1,40}?)\s*,\s*\d+\s*(?:years?|months?|weeks?|days?)/m);
    if (m) out.breed = m[1].replace(/^(?:Mare|Stallion|Gelding|Filly|Colt)\s+/, '').trim();
    if (!out.breed) {   // desktop layout: the pills are separate lines "Stallion" / "5 years 2 months" / "Quarter Horse" / "Owner: ..."
      m = t.match(/^[ \t]*(Mare|Stallion|Gelding|Filly|Colt)[ \t]*\r?\n\s*\d+\s*(?:years?|months?|weeks?|days?)[^\n]*\r?\n\s*([A-Z][A-Za-z\u00C0-\u024F' .\-]{1,40}?)[ \t]*(?:\r?\n|$)/m);
      if (m && !/^(Owner|Breeder)\b/i.test(m[2])) { out.breed = m[2].trim(); if (!out.sexWord) { out.sexWord = m[1]; out.sex = (m[1] === 'Stallion' || m[1] === 'Colt') ? 'Stallion' : 'Mare'; } }
    }
    if (!out.breed) {   // layouts where the comma is missing or the breed and the age are separate lines: "Quarter Horse" / "4 years 8 months"
      m = t.match(/^[ \t]*((?:(?:Mare|Stallion|Gelding|Filly|Colt)\s+)?[A-Z][A-Za-z\u00C0-\u024F' .\-]{1,40}?)\s*,?[ \t]*\r?\n\s*\d+\s*(?:years?|months?|weeks?|days?)\b/m);
      if (m) { const nb = m[1].replace(/^(?:Mare|Stallion|Gelding|Filly|Colt)\s+/, '').trim(); if (!/^(?:Mare|Stallion|Gelding|Filly|Colt)$/i.test(nb)) out.breed = nb; }
    }

    // Pregnancy block: "Pregnancy / Covered 2 days ago / Sire: 74.408 | 8G 4A | ..."
    m = t.match(/Pregnancy\s+(?:Covered|Pregnant)\b[\s\S]{0,160}?\bSire\s*:/);
    if (m) out.pregnant = true;
    // later in the pregnancy: "Unborn Colt / Due on Tue, Jan 05 / Sire: ..."
    m = t.match(/\bUnborn\s+([A-Za-z]+)\b[\s\S]{0,60}?\bDue on\b[\s\S]{0,80}?\bSire\s*:/);
    if (m) { out.pregnant = true; if (/^(Colt|Filly)$/.test(m[1])) out.unbornSex = m[1]; }
    m = t.match(/\bSire:\s*(\d{2,3}\.\d+)\s*\|\s*([^\n|]*)/);
    if (m && out.pregnant) { out.sireConf = +m[1]; out.sireCounts = m[2].trim(); }

    // a retired horse: only the passport row "Date of retirement" + a date counts. The badge, the name and the tagline are texts that players can write themselves, so they are never used.
    if (/^[ \t]*Date of retirement[ \t]*[\t\n][ \t\n]*\d{1,2}[ \t]+[A-Za-z]{3,9}[ \t]+\d{4}\b/m.test(String(raw || ''))) out.retired = true;      // on the raw text: label and date are separate cells (a tab or a new line between them), which a name or tagline cannot contain

    // hero tabs "Dam | Foal" only exist while a foal is at foot
    if (/\bDam\s+Foal\b/.test(t)) out.hasFoalAtFoot = true;

    // pedigree text (for famous lines)
    const pi = t.search(/Pedigree\s*COI:/);
    if (pi >= 0) {
      const seg = t.slice(pi);
      const end = seg.search(/This page was updated/);
      out.pedigreeText = end > 0 ? seg.slice(0, end) : seg.slice(0, 8000);
    }

    out.hasData = out.gp != null || out.confAllTime != null;
    return out;
  }

  /* Stats tab: HRToolkit rows "All-time Confo <high> <low> <max range>" and the table "Latest 25 show results" (fallback: highest Points value) */
  function parseStatsText(raw) {
    const t = normalize(raw).replace(/\s+/g, ' ');
    const out = { confHigh: null, confLow: null, confMax: null, showMax: null, showCount: 0, showSeen: false };
    // HRToolkit table "High Low Max Range Gap": row "All-time Confo" (older horses) or "Current Confo" (younger horses, e.g. "Current Confo 78.424 72.020 78.948 0.524")
    const m = t.match(/(?:All-?time|Current) Confo(?:rmation)?\s*(\d{2,3}\.\d+)\s*(\d{2,3}\.\d+)\s*(\d{2,3}\.\d+)/i);
    if (m) { out.confHigh = +m[1]; out.confLow = +m[2]; out.confMax = +m[3]; }
    const i = t.search(/Latest \d+ show results/i);
    if (i >= 0) {
      out.showSeen = true;
      let seg = t.slice(i, i + 12000);
      const cut = seg.slice(20).search(/Latest \d+ (?!show)[a-z]+(?: [a-z]+)? results|competition results/i);      // never read into the neighbouring "Latest 25 competition results" table (its scores are competition percentages, not conformation)
      if (cut >= 0) seg = seg.slice(0, cut + 20);
      if (/doesn't have any achievements/i.test(seg.slice(0, 200))) seg = '';
      const re = /(\d{2,3}\.\d{2,3})\s*#\d+\s*\/\s*\d+/g;     // rows: date or "Today", category, points, #position/total
      let k;
      while ((k = re.exec(seg))) { const v = +k[1]; out.showCount++; if (out.showMax === null || v > out.showMax) out.showMax = v; }
    }
    return out;
  }

  /* Colour tab ("Colours & Patterns"): the genotype of every tested gene ("CR / n", "lp / lp", ...). Returns { symbol: copies } for every gene of the gene table
   * that has a row in the table (0 = tested, not carried); genes without a row stay untested (-> the HRToolkit line is used for them). null = no such table on the page. */
  const GENE_ROW = { CR: /Cream/i, D: /\bDun\b/i, SW1: /\bMITF\b/i, W20: /\bKIT\b/i, STY: /Sooty/i, f: /Flaxen/i, At: /\bAgouti\b(?!x)/i, G: /\bGrey\b/, Z: /\bSilver\b/, Ch: /\bChampagne\b/, CH: /\bChampagne\b/, prl: /Creampearl|\bPearl\b/ };
  const ALLELE_ALIAS = { Ch: ['CH'] };                 // the Colour table writes some genes in another spelling
  function parseColourText(raw, symbols) {
    const t = normalize(raw).replace(/\s+/g, ' ');
    const i = t.search(/Colours\s*&\s*Patterns/i);
    if (i < 0) return null;
    const seg = t.slice(i, i + 8000), pairs = [];
    let m; const re = /([A-Za-z][A-Za-z0-9]*)\s*\/\s*([A-Za-z][A-Za-z0-9]*)/g;
    while ((m = re.exec(seg))) pairs.push([m[1], m[2], m.index]);
    if (!pairs.length) return null;
    const out = {};
    (symbols || []).forEach(function (sym) {
      const word = new RegExp('(^|[^A-Za-z0-9])' + escapeRe(sym) + '([^A-Za-z0-9]|$)');
      let n = 0, seen = false;
      const names = [sym].concat(ALLELE_ALIAS[sym] || []);
      pairs.forEach(function (pr) { [pr[0], pr[1]].forEach(function (al) { if (names.indexOf(al) >= 0) { n++; seen = true; } }); });
      const named = (GENE_ROW[sym] && GENE_ROW[sym].test(seg)) || (sym.length > 1 && word.test(seg));
      if (seen || named) out[sym] = Math.min(2, n);
    });
    return out;
  }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /* distinct famous-line names found in the pedigree text */
  function matchFamousLines(text, names) {
    const found = [];
    (names || []).forEach(function (n) {
      n = String(n).trim(); if (!n) return;
      const flags = n.length <= 3 ? '' : 'i';
      const re = new RegExp('(^|[^A-Za-z0-9])' + escapeRe(n) + '(?![A-Za-z0-9])', flags);
      if (re.test(text || '')) found.push(n);
    });
    return found;
  }

  /* famous-line entries: "Name 28590978", "28590978", a pasted URL, or just "Name".
   * Optional: "Karat 29350785 (descends from 28590978)" tells the calculator that LS is an ancestor of Karat. */
  function parseFamousEntries(list) {
    return (list || []).map(function (raw) {
      let s = String(raw).trim(); if (!s) return null;
      let from = [];
      const fm = s.match(/\(?\s*(?:descends?\s+from|from)\s*:?\s*([\d\s,]+)\)?/i);
      if (fm) { from = (fm[1].match(/\d{5,}/g) || []); s = s.replace(fm[0], ' ').trim(); }
      const m = s.match(/horses\/(\d{5,})/) || s.match(/(\d{5,})\s*\/?\s*$/);
      const id = m ? m[1] : null;
      const name = s.replace(/https?:\/\/\S+/g, '').replace(/\d{5,}\s*\/?\s*$/, '').replace(/[=:,\-–]+\s*$/, '').trim();
      return { label: name || id, id: id, name: name || null, from: from };
    }).filter(Boolean);
  }

  /* Entries found in the pedigree (by horse ID via links first, by name in the text as fallback).
   * An entry that descends from other lines ("(descends from ID, ID)" in the settings, or known from its own
   * cached pedigree) stands for exactly those root lines, so Karat (from LS) counts as LS, and a descendant of
   * LS and Caesar counts as both. Every root line is counted once, however many entries lead to it.
   * ancestorsOf(id) -> ancestor IDs known from that horse's own (cached) pedigree. */
  function matchFamousEntries(entries, ids, text, hasAnchors, ancestorsOf) {
    const byId = {};
    (entries || []).forEach(function (e) { if (e.id) byId[e.id] = e; });
    const hit = [];
    (entries || []).forEach(function (e) {
      if (e.id && hasAnchors) { if ((ids || []).indexOf(e.id) >= 0) hit.push(e); return; }
      if (e.name && matchFamousLines(text, [e.name]).length) hit.push(Object.assign({}, e, { label: e.label + ' [by name]', byName: true }));
    });

    function famousAnc(e) {
      const manual = e.from || [];
      const known = (e.id && ancestorsOf) ? (ancestorsOf(e.id) || []) : [];
      const out = [];
      manual.forEach(function (x) { if (x !== e.id && out.indexOf(x) < 0) out.push(x); });
      known.forEach(function (x) { if (x !== e.id && byId[x] && out.indexOf(x) < 0) out.push(x); });
      return out;
    }
    function roots(id, seen) {
      seen = seen || [];
      if (seen.indexOf(id) >= 0) return [];
      const e = byId[id];
      const anc = e ? famousAnc(e) : [];
      if (!anc.length) return [id];
      let out = [];
      anc.forEach(function (x) { roots(x, seen.concat([id])).forEach(function (r) { if (out.indexOf(r) < 0) out.push(r); }); });
      return out.length ? out : [id];
    }
    const labelOfId = function (id) { return byId[id] ? byId[id].label : id; };

    const lines = [], lineIds = [], via = [], unknownE = [], viaRootIds = [];
    hit.forEach(function (e) {
      if (!e.id) { if (lines.indexOf(e.label) < 0) { lines.push(e.label); lineIds.push(null); } return; }
      const rs = roots(e.id);
      rs.forEach(function (r) { const l = labelOfId(r); if (lines.indexOf(l) < 0) { lines.push(l); lineIds.push(r); } });
      const names = rs.map(labelOfId);
      if (!(names.length === 1 && names[0] === e.label)) { via.push({ label: e.label, counts: names }); rs.forEach(function (r) { viaRootIds.push(r); }); }
      else if (!(e.from && e.from.length) && !(ancestorsOf && (ancestorsOf(e.id) || []).length)) unknownE.push(e);
    });
    // entries that are the root of another found entry are explained already; the rest might be related to each other
    const unknown = unknownE.filter(function (e) { return viaRootIds.indexOf(e.id) < 0; }).map(function (e) { return e.label; });
    return { found: lines, ids: lineIds, via: via, unknown: lines.length > 1 ? unknown : [] };
  }

  /* special genes = distinct gene tokens that are not on the ignore list */
  function countGenes(tokens, ignore) {
    const ig = (ignore || []).map(function (x) { return String(x).toLowerCase(); });
    const seen = {};
    (tokens || []).forEach(function (t) { if (ig.indexOf(t.token.toLowerCase()) < 0) seen[t.token] = true; });
    return Object.keys(seen);
  }

  /* special genes counted per allele: "LP²" counts twice. Returns {count, list} */
  function countAlleles(tokens, ignore) {
    const ig = (ignore || []).map(function (x) { return String(x).toLowerCase(); });
    const by = {};
    (tokens || []).forEach(function (t) { if (ig.indexOf(t.token.toLowerCase()) < 0) by[t.token] = Math.max(by[t.token] || 0, t.copies || 1); });
    const keys = Object.keys(by);
    return { count: keys.reduce(function (s, k) { return s + by[k]; }, 0), list: keys.map(function (k) { return k + (by[k] > 1 ? '²' : ''); }) };
  }

  return { countAlleles: countAlleles, parseFamousEntries: parseFamousEntries, matchFamousEntries: matchFamousEntries, parseDisciplineTable: parseDisciplineTable, parseHorseText: parseHorseText, parseStatsText: parseStatsText, parseColourText: parseColourText, parseGeneTokens: parseGeneTokens, matchFamousLines: matchFamousLines, countGenes: countGenes, DISC_CODES: DISC_CODES };
});

  return module.exports;
})();
  /* ---- matrix-ui.js ---- */
  const HRMatrixUI = (function () {
  const module = { exports: {} };
  const require = function () { return HRPricing; };
/* HR Price Calculator - price matrix table (used in the panel and on the settings page). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pricing.js'));
  else root.HRMatrixUI = factory(root.HRPricing);
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';
  const trim = function (s) { return String(parseFloat(s)); };
  function fmtVal(v) {
    if (v >= 1e6) return trim((v / 1e6).toFixed(v >= 1e7 ? 1 : 2)) + 'm';
    if (v >= 1e3) return trim((v / 1e3).toFixed(v >= 1e5 ? 0 : 1)) + 'k';
    return String(Math.round(v));
  }
  const num = function (v) { return trim(Number(v).toFixed(2)); };

  /* S = settings, male = show stallion prices, hi = {cl, gl} levels of the current horse (optional) */
  function render(doc, S, male, hi) {
    const M = P.matrix(S, male);
    const wrap = doc.createElement('div');
    const note = doc.createElement('div');
    note.style.cssText = 'font-size:11px;color:#5b6866;margin:2px 0 6px;line-height:1.4';
    note.textContent = 'Base price at exactly these scores' + (male ? ' (stallion, with deduction)' : ' (mare)') +
      '. Level ' + (M.top + 1) + ' of 1-10 = current top of the game (conformation ' + S.topConf + ', GP ' + S.topGP + '). The price is multiplied by ' + num(M.factor) +
      ' per level: every ' + num(M.confStep) + ' conformation points and every ' + num(M.gpStep) + ' GP. Between the rows it rises continuously. Cap ' + fmtVal(S.cap) +
      '. Competition levels, bonuses, deductions and COI come on top.';
    wrap.appendChild(note);

    const box = doc.createElement('div');
    box.style.cssText = 'overflow-x:auto;max-width:100%;border:1px solid #cdd6d5;border-radius:6px';
    const t = doc.createElement('table');
    t.style.cssText = 'border-collapse:collapse;font-size:11px;white-space:nowrap;width:100%';
    const cell = function (tag, text, css) { const c = doc.createElement(tag); c.textContent = text; c.style.cssText = 'padding:3px 6px;border:1px solid #e3e8e7;' + (css || ''); return c; };

    const hr = doc.createElement('tr');
    const corner = cell('th', 'Conf \\ GP', 'background:#cfe0df;position:sticky;left:0;text-align:left');
    hr.appendChild(corner);
    M.cols.forEach(function (c, j) { hr.appendChild(cell('th', (j === 0 ? '≤' : '') + num(c.value), 'background:#cfe0df;text-align:right')); });
    t.appendChild(hr);

    const ri = hi ? Math.round(Math.max(0, Math.min(S.confMax, hi.cl))) : -1;
    const ci = hi ? Math.round(Math.max(0, Math.min(S.gpMax, hi.gl))) : -1;
    M.rows.forEach(function (r, i) {
      const tr = doc.createElement('tr');
      tr.appendChild(cell('th', (i === 0 ? '≤' : '') + num(r.value), 'background:#cfe0df;position:sticky;left:0;text-align:left'));
      r.cells.forEach(function (v, j) {
        const cur = i === ri && j === ci;
        tr.appendChild(cell('td', fmtVal(v), 'text-align:right;' + (cur ? 'background:#ebb29f;font-weight:700;outline:2px solid #cb775f' : (i % 2 ? 'background:#f6f9f9' : ''))));
      });
      t.appendChild(tr);
    });
    box.appendChild(t); wrap.appendChild(box);
    if (hi) {
      const f = doc.createElement('div');
      f.style.cssText = 'font-size:11px;color:#5b6866;margin-top:5px';
      f.textContent = 'Marked: nearest cell for this horse (conformation level ' + (hi.cl + 1).toFixed(2) + ', GP level ' + (hi.gl + 1).toFixed(2) + ').';
      wrap.appendChild(f);
    }
    return wrap;
  }
  return { render: render, fmtVal: fmtVal };
});

  return module.exports;
})();
  window.HRPricing = HRPricing; window.HRParser = HRParser; window.HRMatrixUI = HRMatrixUI;
  /* ---- content.js ---- */
  try {
/* HR Price Calculator - content script: reads the horse page, calculates, shows a small panel. */
(function () {
  'use strict';
  if (window.__hrpcLoaded) return;
  window.__hrpcLoaded = true;
  const P = HRPricing, X = HRParser;
  if (!P || !X) return;

  const KEY_SETTINGS = 'hrpc_settings', KEY_HORSES = 'hrpc_horses', KEY_BOOK = 'hrpc_book', KEY_CMP = 'hrpc_cmp', KEY_THEME = 'hrpc_theme', KEY_UI = 'hrpc_ui', KEY_CLEAN = 'hrpc_clean', KEY_RET = 'hrpc_retired';
  let theme = 'classic';
  const store = chrome.storage.local;
  let S = P.mergeSettings(null);
  let rawStore = null, breedInfo = { known: true, breed: P.DEFAULT_BREED, detected: false }, curBreed = '';
  let horses = {};            // id -> {id, auto, manual, opts, updated}   (saved)
  const live = {};            // id -> {pregnant, foal, sireConf}          (this session only)
  let curId = null, sr = null, host = null, ui = {};
  let saveTimer = null, tickTimer = null, open = false;

  function usNum(v) { return Number(String(v).replace(/,/g, '.')); }   // US number format: decimal point (a comma typed on a German keypad counts as a point)
  function usInput(e) { e.inputMode = 'decimal'; e.addEventListener('input', function () { if (e.value.indexOf(',') >= 0) e.value = e.value.replace(/,/g, '.'); }); }
  const fmt = function (v) { return Math.round(v).toLocaleString('en-US'); };
  const pc = function (v, d) { return (v * 100).toFixed(d === undefined ? 2 : d) + '%'; };
  const isNum = function (v) { return v !== null && v !== undefined && v !== '' && isFinite(Number(v)); };

  /* ---------- data ---------- */
  function horseId() { const m = location.pathname.match(/(\d{4,})/); return m ? m[1] : location.pathname; }

  function newRecord(id) { return { id: id, auto: { disc: [null, null, null, null, null, null, null] }, manual: {}, opts: {}, updated: Date.now() }; }

  function mergeAuto(rec, p) {
    const a = rec.auto;
    ['gp', 'confAllTime', 'confMaxRange', 'vg', 'gplus', 'g', 'ba', 'bt', 'coi', 'sex', 'sexWord', 'name', 'breed', 'rt', 'rtCode'].forEach(function (k) {
      if (p[k] !== undefined && p[k] !== null) a[k] = p[k];
    });
    a.discPrec = a.discPrec || [false, false, false, false, false, false, false];
    p.disc.forEach(function (v, i) { if (v !== null && !a.discPrec[i]) a.disc[i] = v; });
    (p.discPrecise || []).forEach(function (v, i) { if (v !== null) { a.disc[i] = v; a.discPrec[i] = true; } });
    (p.discGP || []).forEach(function (v, i) { if (v !== null && v !== undefined) { a.discGP = a.discGP || [null, null, null, null, null, null, null]; a.discGP[i] = v; } });
    if (p.geneTokens) a.geneTokens = p.geneTokens;
  }

  /* all-time high conformation: 1. Stats tab (HRToolkit row "All-time Confo", High), 2. highest Points value of the table "Latest 25 show results", 3. the HRToolkit line under the picture
   * (read earlier from the Stats tab -> stored per horse, so it is also there on the other tabs) */
  function applyStats(rec, st, p) {
    const a = rec.auto;
    if (st.confHigh !== null) { a.statsConf = st.confHigh; if (st.confMax !== null) a.statsMax = st.confMax; }
    if (st.showMax !== null) a.showMax = st.showMax;
    else if (st.showSeen) a.showMax = null;                 // the show table is there but empty: an earlier (wrong) value must go
    const was = a.confVia;
    if (a.statsConf != null) { a.confAllTime = a.statsConf; if (a.statsMax != null) a.confMaxRange = a.statsMax; a.confVia = 'stats'; }
    else if (a.showMax != null) { a.confAllTime = a.showMax; a.confVia = 'show results'; }
    else { a.confVia = 'tagline'; if (was === 'show results') a.confAllTime = (p && p.confAllTime != null) ? p.confAllTime : null; }
  }

  /* colour genes: 1. the table on the Colour tab (tested genes, stored per horse as colourMap), 2. the HRToolkit line (hidden genes, genes without a row in the table) */
  function geneInfo(a) {
    const base = a.geneTokens ? P.countGenes(a.geneTokens, S) : { count: 0, list: [], skipped: [], map: {} };
    if (!a.colourMap) return base;
    const map = Object.assign({}, base.map);
    const bare = (a.geneTokens || []).filter(function (t) { return t.bare; }).map(function (t) { return t.token.toLowerCase(); });
    Object.keys(a.colourMap).forEach(function (k) { if (!a.colourMap[k] && map[k] && bare.indexOf(k.toLowerCase()) >= 0) return; map[k] = a.colourMap[k]; });      // a pattern without a number has no row in the Colour table
    const r = P.countGenes(Object.keys(map).filter(function (k) { return map[k] > 0; }).map(function (k) { return { token: k, copies: map[k] }; }), S);
    r.map = map; return r;
  }
  function applyColour(rec, cm) { if (cm) rec.auto.colourMap = cm; }

  /* settings of the breed of the horse on this page (every breed has its own; the currencies are global) */
  function applyBreed(breed) {
    breed = breed || '';
    if (breed === curBreed && breedInfo.S === S) return;
    curBreed = breed;
    breedInfo = P.settingsFor(rawStore, breed);
    S = breedInfo.S; if (window.__hrpcShared) window.__hrpcShared(S, breedInfo.breed); breedInfo.S = S;
  }

  /* effective inputs of a record = manual override, else value read from the page */
  function inputsOf(rec) {
    const a = rec.auto, m = rec.manual;
    const confAuto = S.confSource === 'maxRange' ? a.confMaxRange : a.confAllTime;
    const pick = function (k, auto, def) { return isNum(m[k]) ? Number(m[k]) : (isNum(auto) ? Number(auto) : def); };
    return {
      noConf: !(isNum(m.conf) || isNum(confAuto)),
      conf: pick('conf', confAuto, 0), gp: pick('gp', a.gp, 0),
      vg: pick('vg', a.vg, 0), gplus: pick('gplus', a.gplus, 0), g: pick('g', a.g, 0), ba: pick('ba', a.ba, 0),
      coi: pick('coi', a.coi, 0), cleanLines: !!m.cleanLines,
      sex: m.sex || a.sex || 'Mare',
      alleleMap: (function () {
        const map = geneInfo(a).map, out = {};
        S.genes.forEach(function (g) { if (g.pct > 0 || g.stud > 0) out[g.symbol] = pick('ga_' + g.symbol, map[g.symbol] || 0, 0); });
        return out;
      })(),
      disc: a.disc.map(function (v, i) { const mv = m.disc && m.disc[i]; return isNum(mv) ? Number(mv) : (isNum(v) ? Number(v) : null); })
    };
  }

  /* horses compared in the tab "Compare": {base: id of the horse page the list belongs to, list: [{id, pin}]}; not pinned entries leave with the next horse */
  let cmp = { base: null, list: [] }, cmpTimer = null;
  const cmpPick = { open: false, q: '' };
  function saveCmp() { clearTimeout(cmpTimer); cmpTimer = setTimeout(function () { try { store.set({ [KEY_CMP]: cmp }); } catch (e) { /* ignore */ } }, 300); }
  function cmpSync(id) { if (cmp.base !== id) { cmp.list = cmp.list.filter(function (e) { return e.pin; }); cmp.base = id; saveCmp(); } }
  function cmpFind(id) { for (let i = 0; i < cmp.list.length; i++) if (cmp.list[i].id === id) return cmp.list[i]; return null; }
  function cmpToggle(id) {
    const e = cmpFind(id);
    if (!e) cmp.list.push({ id: id, pin: true });
    else if (id === curId && e.pin) cmp.list = cmp.list.filter(function (x) { return x.id !== id; });       // the horse of this page: not pinned = simply gone with the next horse
    else e.pin = !e.pin;
    saveCmp();
  }
  function cmpAdd(id) { if (!cmpFind(id)) cmp.list.push({ id: id, pin: true }); saveCmp(); }
  function cmpRemove(id) { cmp.list = cmp.list.filter(function (x) { return x.id !== id; }); saveCmp(); }
  function otherHorses() {
    return Object.keys(horses).map(function (k) { return horses[k]; })
      .filter(function (r) { return r.id !== curId && r.auto.gp != null; })
      .sort(function (a, b) { return b.updated - a.updated; });
  }
  function labelOf(r) { return (r.auto.name || r.id) + (r.auto.confAllTime ? ' · ' + r.auto.confAllTime : ''); }

  function buildCtx(rec) {
    const lv = live[rec.id] || {}, o = rec.opts, warn = [];
    const foalAtFoot = o.foalAtFoot ? o.foalAtFoot === 'Yes' : !!lv.foal;
    const pregnant = o.pregnant ? o.pregnant === 'Yes' : !!lv.pregnant;

    let foalOwn = null; const foalId = o.foalId || (rec.foalId && horses[rec.foalId] && horses[rec.foalId].auto.gp != null ? rec.foalId : null);      // picked by hand, or the foal behind the tab "Foal"
    if (foalAtFoot) {
      if (isNum(o.foalOwnManual)) foalOwn = Number(o.foalOwnManual);
      else if (foalId && horses[foalId]) foalOwn = P.calcHorse(inputsOf(horses[foalId]), S, 'foal').own;
      else warn.push(rec.foalId ? "Foal value missing: tap the tab \u201cFoal\u201d at the picture once, or enter its value." : "Foal value missing: open the foal's page once and pick it below, or enter its value.");
    }

    let sireOwn = null, sireId = o.sireId || null, sireAuto = false;
    if (pregnant) {
      if (!sireId && lv.sireId && horses[lv.sireId]) { sireId = lv.sireId; sireAuto = true; }
      if (!sireId && lv.sireConf) {
        const c = otherHorses().filter(function (r) { return r.auto.sex === 'Stallion' && Math.abs((r.auto.confAllTime || 0) - lv.sireConf) < 0.0006; });
        if (c.length === 1) { sireId = c[0].id; sireAuto = true; }
      }
      if (isNum(o.sireOwnManual)) sireOwn = Number(o.sireOwnManual);
      else if (sireId && horses[sireId]) sireOwn = P.calcHorse(inputsOf(horses[sireId]), S, 'sire').own;
      else warn.push("Sire value missing: open the sire's page once and pick him below, or enter his value.");
    }
    return {
      ctx: { foalAtFoot: foalAtFoot, foalOwn: foalOwn, pregnant: pregnant, method: o.method || 'Average', sireOwn: sireOwn,
             paidFee: isNum(o.paidFee) ? Number(o.paidFee) : null, unbornSex: o.unbornSex || (rec.preg && rec.preg.sex) || 'Untested' },
      warn: warn, foalId: foalId, sireId: sireId, sireAuto: sireAuto, foalAtFoot: foalAtFoot, pregnant: pregnant
    };
  }

  /* ---------- storage ---------- */
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 250);
  }
  function flushSave() {
    clearTimeout(saveTimer);
    const ids = Object.keys(horses).sort(function (a, b) { return horses[b].updated - horses[a].updated; });
    ids.slice(80).forEach(function (id) { delete horses[id]; });
    try { store.set({ [KEY_HORSES]: horses }); } catch (e) { /* ignore */ }
  }

  /* ---------- record book: the three best mares and stallions per breed and value (confo, GP, BT, every discipline) ---------- */
  let book = { v: 1, breeds: {} }, bookTimer = null, bookStamp = 0, retiredSet = {};
  /* retired horses (passport row "Date of retirement"): they leave the record book and are not collected again */
  let pillChk = { t: 0, u: '', v: [] };
  /* The badges over the picture are the status pills of the page: <hr-status-pill> whose text starts with its label, such as "Retired", "Pregnant" or "Covered" (a custom element, which a name or a tagline can never produce). A pill must sit in the top part of the page (the hero), so the cards further down (Foals tab) do not count. */
  function heroPills() {
    const now = Date.now(), u = location.pathname; if (u === pillChk.u && now - pillChk.t < 1000) return pillChk.v;
    const out = [];
    try {
      deepEach(document, function (e) {
        if (!e.tagName || e.tagName.toLowerCase() !== 'hr-status-pill') return;
        const tx = (deepText(e) + (e.shadowRoot ? deepText(e.shadowRoot) : '')).replace(/\s+/g, ' ').trim();      // the text sits in the shadow root of the pill
        let n = e, r = null;
        for (let k = 0; k < 6 && n; k++) { if (n.getBoundingClientRect) { const q = n.getBoundingClientRect(); if (q.width > 0 && q.height > 0) { r = q; break; } } n = n.parentNode && n.parentNode.host ? n.parentNode.host : n.parentNode; }
        const lb = tx.match(/^(Retired|Pregnant|Covered)\b/);      // the pill also holds its help text ("Covered Covered What does 'covered' mean? ..."): only the label at the start counts
        if (r && r.top + (window.scrollY || 0) < 800) out.push(lb ? lb[1] : tx.slice(0, 40));
      });
    } catch (x) { out.length = 0; }
    pillChk = { t: now, u: u, v: out }; return out;
  }
  function retiredPill() { return heroPills().indexOf('Retired') >= 0; }
  /* The tabs "Dam" / "Foal" at the picture (<hr-tab-container>): the tab that is not open is a link to the other horse. On the page of a mare the link "Foal" leads to her foal at foot. */
  function tabFoal() {
    let id = null;
    try {
      deepEach(document, function (e) {
        if (id || e.tagName !== 'A') return;
        const m = (e.getAttribute('href') || '').match(/\/horses\/(\d{5,})/); if (!m || (e.textContent || '').trim() !== 'Foal') return;
        let n = e; for (let k = 0; k < 10 && n; k++) { if (n.tagName && n.tagName.toLowerCase() === 'hr-tab-container') { id = m[1]; break; } n = n.parentNode && n.parentNode.host ? n.parentNode.host : n.parentNode; }
      });
    } catch (x) { id = null; }
    return id;
  }
  /* Foal at foot: kept with the mare (rec.foalId) until the tab is gone. Returns true when something changed. */
  function readFoal(rec, lv) {
    const before = rec.foalId || null, id = tabFoal(), now = Date.now();
    if (id && id !== String(rec.id)) { lv.noFoal = 0; rec.foalId = id; }
    else if (rec.foalId) { if (!lv.noFoal) lv.noFoal = now; else if (now - lv.noFoal > 3000) delete rec.foalId; }
    lv.foal = !!rec.foalId; return (rec.foalId || null) !== before;
  }
  /* The sire of the unborn foal: the horse link that directly follows the word "Sire" in the block "Pregnancy" (the nearest box around the link that says "Pregnancy", "Pregnant", "Covered" or "Due on"). Works whatever the sire is called and however the lines of the block are built. */
  function findSire(ownId) {
    const ids = [];
    deepEach(document, function (e) {
      if (e.tagName !== 'A') return;
      const m = (e.getAttribute('href') || '').match(/\/horses\/(\d{5,})/); if (!m || m[1] === String(ownId)) return;
      const nm = deepText(e).replace(/\s+/g, ' ').trim();
      let n = e, sire = false;
      for (let k = 0; k < 9 && n; k++) {
        n = n.parentNode && n.parentNode.host ? n.parentNode.host : n.parentNode; if (!n || n.nodeType !== 1) break;
        const tx = (deepText(n) + (n.shadowRoot ? ' ' + deepText(n.shadowRoot) : '')).replace(/\s+/g, ' ').trim(); if (tx.length > 700) break;
        if (!sire) { const at = nm ? tx.indexOf(nm) : -1; if (at >= 0 ? /\bSire\s*:?\s*$/i.test(tx.slice(0, at)) : (/\bSire\b/i.test(tx) && !/\bDam\b/.test(tx))) sire = true; else if (/\b(Dam|Pedigree)\b/.test(tx)) break; }
        if (sire && /\b(Pregnancy|Pregnant|Covered|Due on)\b/i.test(tx)) { if (ids.indexOf(m[1]) < 0) ids.push(m[1]); break; }
      }
    });
    return ids.length === 1 ? ids[0] : null;      // more than one candidate: not clear, nothing is taken
  }
  /* Pregnancy: the pill "Pregnant" or "Covered" (visible in every tab), or the block "Pregnancy" of the Info tab. State and sire are kept with the horse (rec.preg) until the pregnancy is over. Returns true when something changed. */
  function readPregnancy(rec, lv, p, text) {
    const before = JSON.stringify([rec.preg || null, !!lv.pregnant]), pills = heroPills(), now = Date.now();
    const pill = pills.indexOf('Pregnant') >= 0 ? 'Pregnant' : pills.indexOf('Covered') >= 0 ? 'Covered' : '';
    const over = function () { delete rec.preg; lv.pregnant = false; lv.sireId = null; lv.sireConf = null; };
    if (pill || p.pregnant) {
      lv.noPill = 0;
      if (rec.preg && rec.preg.s === 'Pregnant' && pill === 'Covered') over();      // covered again: a new pregnancy, the old sire no longer counts
      const g = rec.preg || (rec.preg = {}); lv.pregnant = true;
      if (pill) { g.s = pill; g.pill = true; }
      if (p.pregnant && p.sireConf && p.sireConf !== g.sireConf) { if (g.sireConf) delete g.sireId; g.sireConf = p.sireConf; g.at = now; }
      if (p.unbornSex) g.sex = p.unbornSex;      // "Unborn Colt" / "Unborn Filly"
      if (/\bSire\b/i.test(text) && (!scanAt[rec.id] || now - scanAt[rec.id] > 3000)) {      // walk over the shadow DOM: not too often
        scanAt[rec.id] = now;
        const id = findSire(rec.id); if (id && g.sireId !== id) { g.sireId = id; if (!p.sireConf) delete g.sireConf; g.at = now; }
      }
    } else if (rec.preg && rec.preg.pill) {      // this mare had the pill: missing for some seconds on a loaded page = the pregnancy is over
      if (!lv.noPill) lv.noPill = now; else if (now - lv.noPill > 3000) over();
    } else if (/\bPassport\b/.test(text) && !/\bPregnancy\b/.test(text)) over();      // a collapsed block still shows its heading
    if (rec.preg) { lv.pregnant = true; lv.sireId = rec.preg.sireId || null; lv.sireConf = rec.preg.sireConf || null; }
    return JSON.stringify([rec.preg || null, !!lv.pregnant]) !== before;
  }
  function isRetired(p, text) { return !!((p && p.retired) || (/\bRetired\b/.test(text || '') && retiredPill())); }      // the passport row "Date of retirement" with a date (parser), or the status pill over the picture; never a name or a tagline
  function bookRetire(rec) {
    const id = String(rec.id); let had = false, changed = false;
    Object.keys(book.breeds).forEach(function (b) { ['Mare', 'Stallion'].forEach(function (sx) { const s = book.breeds[b][sx] || {}; Object.keys(s).forEach(function (k) { const n = s[k].length; s[k] = s[k].filter(function (x) { return x.id !== id; }); if (s[k].length !== n) { had = true; changed = true; } }); }); });
    if (!retiredSet[id]) { retiredSet[id] = Date.now(); changed = true; const ids = Object.keys(retiredSet); if (ids.length > 3000) ids.sort(function (a, b) { return retiredSet[a] - retiredSet[b]; }).slice(0, ids.length - 3000).forEach(function (k) { delete retiredSet[k]; }); try { store.set({ [KEY_RET]: retiredSet }); } catch (x) { /* ignore */ } }
    if (changed) { saveBook(); if (tab === 'book') renderBookView(); }
    if (window.__hrpcDbg && !bookRetire.shown) { bookRetire.shown = true; window.__hrpcDbg(had ? 'Retired horse: removed from your record book' : 'Retired horse recognised (it was not in your record book)'); }      // test version only
    let sh = null; try { sh = window.__hrpcSharedBook && window.__hrpcSharedBook(); } catch (x) { sh = null; }
    let known = had; if (!known && sh && sh.book) Object.keys(sh.book).forEach(function (b) { ['Mare', 'Stallion'].forEach(function (sx) { const s = (sh.book[b] || {})[sx] || {}; Object.keys(s).forEach(function (k) { if (s[k].some(function (x) { return String(x.id) === id; })) known = true; }); }); });
    if (known && window.__hrpcReportRetired) { try { window.__hrpcReportRetired(id); } catch (x) { /* ignore */ } }
  }
  const bookView = { breed: '', sex: '' };
  const bookRange = function (key) { return key === 'topGP' ? [0, 1000] : [0, 100]; };
  function saveBook() { clearTimeout(bookTimer); bookTimer = setTimeout(function () { try { store.set({ [KEY_BOOK]: book }); } catch (e) { /* ignore */ } }, 400); }
  function bookAdd(breed, sex, key, e) {
    const r = bookRange(key);
    if (!breed || (sex !== 'Mare' && sex !== 'Stallion') || !(key === 'topConf' || key === 'topGP' || key === 'topBT' || key.indexOf('disc:') === 0)) return false;
    if (!isNum(e.v) || e.v < r[0] || e.v > r[1] || !/^\d{4,10}$/.test(String(e.id))) return false;
    if (retiredSet[String(e.id)]) return false;      // a retired horse never goes back into the record book
    const b = book.breeds[breed] || (book.breeds[breed] = {}), s = b[sex] || (b[sex] = {}), list = s[key] || (s[key] = []);
    const v = Math.round(Number(e.v) * 1000) / 1000, i = list.findIndex(function (x) { return x.id === String(e.id); });
    const t = Array.isArray(e.t) ? e.t.slice(0, 2).map(function (x) { return isNum(x) ? Math.round(Number(x) * 1000) / 1000 : 0; }) : [];
    const ne = { v: v, id: String(e.id), name: String(e.name || '').replace(/[<>]/g, '').slice(0, 60), t: t };
    if (i >= 0) {
      const old = list[i];
      if (!bookBetter(ne, old) && !(Math.abs(old.v - v) < 1e-9 && (!old.t || !old.t.length) && t.length)) {
        if (e.name && old.name !== ne.name) { old.name = ne.name; return true; }
        return false;
      }
      list.splice(i, 1);
    } else if (list.length >= 3 && !bookBetter(ne, list[2])) return false;
    list.push(ne);
    list.sort(function (x, y) { return bookBetter(x, y) ? -1 : bookBetter(y, x) ? 1 : 0; });
    if (list.length > 3) list.length = 3;
    return true;
  }
  /* tie-breakers: equal values are ordered by t[0], then t[1] (Confo: BT, GP - GP: BT, Confo - BT: Confo, GP - disciplines: the discipline GP) */
  function bookBetter(a, b) {
    if (Math.abs(a.v - b.v) > 1e-9) return a.v > b.v;
    for (let k = 0; k < 2; k++) { const x = (a.t || [])[k] || 0, y = (b.t || [])[k] || 0; if (x !== y) return x > y; }
    return false;
  }
  /* from a horse page: only values read from the page (never manual entries), only mares and stallions (no geldings) */
  function bookCollect(rec) {
    if (!(breedInfo.detected && breedInfo.breed)) return;
    const a = rec.auto, word = a.sexWord;
    let sex = null;
    if (rec.manual.sex === 'Mare' || rec.manual.sex === 'Stallion') sex = rec.manual.sex;
    else if (!word && a.sex === 'Mare') sex = 'Mare';       // no sex word on this layout: the female symbol is safe for mares, males need the word (geldings)
    else if (word === 'Mare' || word === 'Filly') sex = 'Mare';
    else if (word === 'Stallion' || word === 'Colt') sex = 'Stallion';
    if (!sex) return;
    const breed = breedInfo.breed, conf = a.confAllTime, gp = a.gp, e = { id: rec.id, name: a.name };
    const cap = function (key, v) { const top = key === 'topConf' ? S.topConf : key === 'topGP' ? S.topGP : key === 'topBT' ? S.topBT : null; return !(breedInfo.known && top > 0 && v > top * 1.25); };
    let changed = false;
    const added = [];
    const lab = function (key) { return key === 'topConf' ? 'Confo' : key === 'topGP' ? 'GP' : key === 'topBT' ? 'BT' : key.slice(5); };
    const btv = isNum(conf) && isNum(gp) ? Math.round(((Number(gp) / 10 + Number(conf)) / 2) * 1000) / 1000 : null;
    const put = function (key, v, t) {
      if (!(isNum(v) && cap(key, Number(v)))) return;
      if (bookAdd(breed, sex, key, { v: Number(v), id: e.id, name: e.name, t: t })) changed = true;
      const l = ((book.breeds[breed] || {})[sex] || {})[key] || [];      // everything of this horse that sits in the local top 3 (the report logic filters what is new for the shared book)
      if (l.some(function (x) { return x.id === String(e.id) && x.v >= Number(v) - 1e-6; })) added.push({ key: key, label: lab(key), value: Math.round(Number(v) * 1000) / 1000, t: t });
    };
    const cl = ((book.breeds[breed] || {})[sex] || {}).topConf;     // a confo value of this horse that is no longer valid (e.g. read wrongly earlier) must leave the book
    if (cl) { const ix = cl.findIndex(function (x) { return x.id === String(e.id) && !(isNum(conf) && Math.abs(x.v - Number(conf)) < 0.0006); }); if (ix >= 0) { cl.splice(ix, 1); changed = true; } }
    const bl = ((book.breeds[breed] || {})[sex] || {}).topBT;      // same for BT, which is calculated from the confo
    if (bl) { const ix2 = bl.findIndex(function (x) { return x.id === String(e.id) && !(btv !== null && Math.abs(x.v - btv) < 0.0006); }); if (ix2 >= 0) { bl.splice(ix2, 1); changed = true; } }
    put('topConf', conf, [btv, gp]); put('topGP', gp, [btv, conf]);
    if (btv !== null) put('topBT', btv, [conf, gp]);
    S.disciplines.forEach(function (d, i) { const v = a.disc && a.disc[i]; if (isNum(v)) { const top = d.top; if (!(top > 0 && Number(v) > top * 1.25)) put('disc:' + d.name, v, [a.discGP && a.discGP[i]]); } });
    if (changed) { saveBook(); if (tab === 'book') renderBookView(); }
    if (added.length && window.__hrpcReportBook) { try { window.__hrpcReportBook(breed, sex, added, String(e.id), a.name || '', location.origin + location.pathname); } catch (x) { /* ignore */ } }
  }
  /* the entries of the shared record file (userscript): the best of both lists stays */
  function bookMergeShared() {
    let sh = null; try { sh = window.__hrpcSharedBook && window.__hrpcSharedBook(); } catch (e) { sh = null; }
    if (!sh || !sh.book || sh.stamp === bookStamp) return;
    bookStamp = sh.stamp; let changed = false, reset = false;
    if (Array.isArray(sh.retired) && sh.retired.length) {      // horses that somebody reported as retired: out of this record book too, and never collected again
      let rc = false;
      sh.retired.forEach(function (id) { if (!retiredSet[id]) { retiredSet[id] = Date.now(); rc = true; } });
      Object.keys(book.breeds).forEach(function (b) { ['Mare', 'Stallion'].forEach(function (sx) { const s0 = book.breeds[b][sx] || {}; Object.keys(s0).forEach(function (k) { const n0 = s0[k].length; s0[k] = s0[k].filter(function (x) { return !retiredSet[x.id]; }); if (s0[k].length !== n0) changed = true; }); }); });
      if (rc) { try { store.set({ [KEY_RET]: retiredSet }); } catch (x) { /* ignore */ } }
    }
    if (sh.epoch && sh.epoch > (book.epoch || 0)) { book = { v: 1, epoch: sh.epoch, breeds: {} }; changed = true; reset = true; }      // the creator reset all record books (e.g. a wrong entry was removed): start from the shared book again
    Object.keys(sh.book).forEach(function (breed) { ['Mare', 'Stallion'].forEach(function (sx) {
      const s = sh.book[breed][sx]; if (!s) return;
      Object.keys(s).forEach(function (key) { s[key].forEach(function (e) { if (bookAdd(breed, sx, key, e)) changed = true; }); });
    }); });
    if (changed) { saveBook(); if (tab === 'book') renderBookView(); }
    if (reset) { const r0 = horses[curId]; if (r0) bookCollect(r0); }      // the horse on this page goes back into the fresh book
  }
  window.__hrpcRebuildBook = function () {      // button in the settings: throw away the local book and take the shared one (own horses fill it again when opened)
    let sh = null; try { sh = window.__hrpcSharedBook && window.__hrpcSharedBook(); } catch (e) { sh = null; }
    if (!sh || !sh.book) return -1;      // nothing to rebuild from: the local book stays as it is
    book = { v: 1, epoch: Math.max(book.epoch || 0, sh.epoch || 0), breeds: {} }; bookStamp = 0;
    bookMergeShared(); saveBook(); if (tab === 'book') renderBookView();
    let n = 0; Object.keys(book.breeds).forEach(function (b) { ['Mare', 'Stallion'].forEach(function (sx) { Object.keys(book.breeds[b][sx] || {}).forEach(function (k) { n += book.breeds[b][sx][k].length; }); }); });
    return n;
  };
  let bookMsg = '', bookReset = false;
  function renderBookView() {
    if (tab !== 'book') return;
    const w = ui.bookWrap; w.textContent = '';
    const nameSet = {}; Object.keys(book.breeds).forEach(function (n) { nameSet[n] = 1; });
    Object.keys(P.normalizeStore(rawStore).breeds).forEach(function (n) { nameSet[n] = 1; });          // breeds set up on this device
    try { (window.__hrpcSharedBreeds ? window.__hrpcSharedBreeds() : []).forEach(function (n) { nameSet[n] = 1; }); } catch (e) { /* ignore */ }   // breeds of the shared file
    const breeds = Object.keys(nameSet).sort();
    w.appendChild(el('div', { class: 'bkhint', text: 'The best three horses of each value, filled while you open horses and from the shared record file. Mares and stallions only, no geldings. Tap a value to open the horse.' }));
    const foot = function () {
      try { const inf = window.__hrpcSharedInfo && window.__hrpcSharedInfo(); if (inf) w.appendChild(el('div', { class: 'bkhint bkinfo', text: inf })); } catch (e) { /* ignore */ }
      if (chrome.hrpcShared && chrome.hrpcReport) {
        const row = el('div', { class: 'bkbt' });
        const col = function (btn, desc) { return el('div', { class: 'bkcol' }, [btn, el('div', { class: 'bkd', text: desc })]); };
        row.appendChild(col(el('button', { class: 'bkb', text: 'Load record file', onclick: function () {
          bookMsg = 'Loading ...'; renderBookView(); const t0 = chrome.hrpcShared.get().fetched || 0;
          chrome.hrpcShared.check(function () { const ok = (chrome.hrpcShared.get().fetched || 0) > t0; if (ok) { bookStamp = 0; bookMergeShared(); } bookMsg = ok ? 'Record file loaded.' : 'The record file could not be loaded (switched off in the settings, or no connection). Nothing was changed.'; renderBookView(); });
        } }), 'Adds the entries of the file to this device. Better values win, nothing is removed.'));
        const rb = el('button', { class: 'bkb warn2', text: bookReset ? 'Tap again to reset' : 'Reset to record file', onclick: function () {
          if (!bookReset) { bookReset = true; renderBookView(); setTimeout(function () { if (bookReset) { bookReset = false; renderBookView(); } }, 4000); return; }
          bookReset = false; bookMsg = 'Loading ...'; renderBookView();
          chrome.hrpcReport.rebuildBook(function (n) { bookMsg = n < 0 ? 'The record file could not be loaded or has no record book yet. Nothing was changed.' : 'Done: ' + n + ' entries from the record file.'; renderBookView(); });
        } });
        row.appendChild(col(rb, 'Starts over: this device\u2019s record book is replaced by the file. Entries only seen here are lost.')); w.appendChild(row);
        if (bookMsg) w.appendChild(el('div', { class: 'bkhint', text: bookMsg }));
      }
    };
    if (!breeds.length) { w.appendChild(el('div', { class: 'bkhint', text: 'Nothing here yet.' })); foot(); return; }
    if (!bookView.breed || breeds.indexOf(bookView.breed) < 0) bookView.breed = breeds.indexOf(breedInfo.breed) >= 0 ? breedInfo.breed : breeds[0];
    const rec = horses[curId], mySex = rec ? (rec.manual.sex || rec.auto.sex) : null;
    if (!bookView.sex) bookView.sex = mySex === 'Stallion' ? 'Stallion' : 'Mare';
    const sel = el('select', { class: 'mxsel', onchange: function () { bookView.breed = sel.value; renderBookView(); } });
    breeds.forEach(function (n) { const o = el('option', { text: n }); o.value = n; if (n === bookView.breed) o.selected = true; sel.appendChild(o); });
    w.appendChild(sel);
    w.appendChild(el('div', { class: 'seg' }, ['Mare', 'Stallion'].map(function (sx) {
      return el('span', { class: 'sg' + (bookView.sex === sx ? ' on' : ''), text: sx === 'Mare' ? 'Mares' : 'Stallions', onclick: function () { bookView.sex = sx; renderBookView(); } });
    })));
    const data = (book.breeds[bookView.breed] || {})[bookView.sex] || {};
    const bS = P.settingsFor(rawStore, bookView.breed).S;
    const rows = [['topConf', 'Confo', 3], ['topGP', 'GP', 0], ['topBT', 'BT', 2]].concat(bS.disciplines.map(function (d) { return ['disc:' + d.name, d.name, 2]; }));
    const t = el('table', { class: 'bk' });
    t.appendChild(el('tr', null, ['', '1st', '2nd', '3rd'].map(function (x) { return el('th', { text: x }); })));
    rows.forEach(function (r, ri) {
      if (ri === 3) t.appendChild(el('tr', { class: 'bsec' }, [el('td', { colspan: '4', text: 'Disciplines' })]));
      const list = data[r[0]] || [], tr = el('tr', null, [el('td', { class: 'l', text: r[1] })]);
      for (let i = 0; i < 3; i++) {
        const e = list[i];
        if (!e) { tr.appendChild(el('td', { class: 'c', text: '-' })); continue; }
        const a = el('a', { href: 'https://www.horsereality.com/horses/' + e.id + '/', target: '_blank', rel: 'noopener', title: e.name }, [el('span', { text: e.v.toFixed(r[2]) }), el('small', { text: e.name || ('#' + e.id) })]);
        tr.appendChild(el('td', { class: 'c' + (String(e.id) === String(curId) ? ' me' : '') }, [a]));
      }
      t.appendChild(tr);
    });
    w.appendChild(t);
    foot();
  }

  /* ---------- reading the page ---------- */
  // Horse Reality renders its pages inside web components (shadow DOM): innerText sees almost nothing,
  // so everything below walks open shadow roots as well.
  const BLOCK = { DIV: 1, P: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, LI: 1, UL: 1, OL: 1, TR: 1, TABLE: 1, SECTION: 1, ARTICLE: 1, HEADER: 1, FOOTER: 1, NAV: 1, BR: 1 };

  function deepEach(root, fn) {
    const els = root.querySelectorAll('*');
    for (let i = 0; i < els.length; i++) {
      const e = els[i];
      if (e.id === 'hrpc-host' || e.id === 'hrpc-pill') continue;
      fn(e);
      if (e.shadowRoot) deepEach(e.shadowRoot, fn);
    }
  }

  function deepText(root) {
    const parts = [];
    (function walk(n) {
      const kids = n.childNodes;
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i];
        if (c.nodeType === 3) parts.push(c.nodeValue);
        else if (c.nodeType === 1) {
          const tag = c.tagName;
          if (c.id === 'hrpc-host' || c.id === 'hrpc-pill' || tag === 'STYLE' || tag === 'SCRIPT' || tag === 'NOSCRIPT') continue;
          if (c.shadowRoot) walk(c.shadowRoot);
          walk(c);
          if (BLOCK[tag] || tag.indexOf('-') > 0) parts.push('\n');
          else if (tag === 'TD' || tag === 'TH') parts.push('\t');
        }
      }
    })(root);
    return parts.join('');
  }

  function pageText() {
    try { return deepText(document.body); } catch (e) { return document.body ? document.body.innerText : ''; }
  }

  /* the horse's name from the big heading (h1#name) under the HRToolkit line: "72.8| A Modo Mio ⨳" -> "A Modo Mio" */
  function cleanName(t) {
    t = String(t || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/^\d+(?:\.\d+)?\s*[|!]\s*/, '');
    t = t.replace(/^[^\p{L}\p{N}(]+/u, '').replace(/[^\p{L}\p{N})'"\]!?.]+$/u, '');
    return t.trim();
  }
  function readHeading() {
    try {
      let out = '';
      deepEach(document, function (e) { if (!out && e.id === 'name') out = e.textContent; });
      return cleanName(out);
    } catch (err) { return ''; }
  }

  function nameFromUrl() {
    const m = location.pathname.match(/\/horses\/\d+\/([^\/?#]+)/);
    if (!m) return null;
    let s = m[1]; try { s = decodeURIComponent(s); } catch (e) { /* ignore */ }
    s = s.replace(/^\d+-/, '').replace(/-/g, ' ').trim();
    return s ? s.replace(/\b\w/g, function (c) { return c.toUpperCase(); }) : null;
  }

  /* horse IDs found in links/attributes below a root (shadow roots included) */
  function idsFrom(root) {
    const ids = [];
    const add = function (v) { const m = String(v || '').match(/\/horses\/(\d{5,})/); if (m && ids.indexOf(m[1]) < 0) ids.push(m[1]); };
    deepEach(root, function (e) {
      for (let i = 0; i < e.attributes.length; i++) {
        const at = e.attributes[i];
        add(at.value);
        if (/^(data-)?horse-?id$/i.test(at.name) && /^\d{5,}$/.test(String(at.value).trim())) { const x = String(at.value).trim(); if (ids.indexOf(x) < 0) ids.push(x); }
      }
    });
    return ids;
  }

  /* finds the pedigree component (the one holding #coi-container) and the sire link of a pregnancy */
  function scanDeep() {
    const res = { roots: [], sireId: null };
    deepEach(document, function (e) {
      if (e.id === 'coi-container') {
        const r = e.getRootNode();
        const target = (r && r.host) ? r : e.parentElement;
        if (target && res.roots.indexOf(target) < 0) res.roots.push(target);
      } else if (e.tagName === 'A' && !res.sireId) {
        const m = (e.getAttribute('href') || '').match(/\/horses\/(\d{5,})/);
        const par = e.parentElement;
        if (m && par && par.textContent && par.textContent.length < 300 && /^\s*Sire\s*:/i.test(par.textContent)) res.sireId = m[1];
      }
    });
    return res;
  }

  function readPedigreeDeep(roots, ownId) {
    const ids = []; let text = '';
    roots.forEach(function (r) {
      idsFrom(r).forEach(function (i) { if (i !== ownId && ids.indexOf(i) < 0) ids.push(i); });
      text += '\n' + deepText(r);
    });
    let html = '';
    try { const r0 = roots[0]; html = (r0.innerHTML || r0.outerHTML || '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/\s+/g, ' ').slice(0, 1500); } catch (e) { /* ignore */ }
    lastPedHtml = html;
    return { ids: ids, text: text.slice(0, 6000), hasAnchors: ids.length >= 3 };
  }

  function detectSexDom() {
    try {
      const FEM = /(^|[^a-z])(female|venus|mare|filly|gender-f|sex-f)([^a-z]|$)/i;
      const MAL = /(^|[^a-z])(male|mars|stallion|colt|gender-m|sex-m)([^a-z]|$)/i;
      let found = null, seen = 0;
      deepEach(document, function (e) {
        if (found || seen > 1500) return;
        seen++;
        const t = e.tagName;
        if (t !== 'I' && t !== 'SPAN' && t !== 'SVG' && t !== 'IMG' && t !== 'USE' && t !== 'EM') return;
        const r = e.getBoundingClientRect();
        if (r.width > 90 || r.height > 90) return;
        const attrs = [e.getAttribute('class'), e.getAttribute('alt'), e.getAttribute('title'), e.getAttribute('aria-label'), e.getAttribute('src'), e.getAttribute('href')].filter(Boolean).join(' ');
        let glyph = '';
        try { glyph = (getComputedStyle(e, '::before').content || '') + (e.children.length ? '' : (e.textContent || '')); } catch (x) { /* ignore */ }
        if (/[♀\uf221]/.test(glyph) || FEM.test(attrs)) found = 'Mare';
        else if (/[♂\uf222]/.test(glyph) || MAL.test(attrs)) found = 'Stallion';
      });
      return found;
    } catch (e) { return null; }
  }

  function headerHtml() {
    try {
      let out = '';
      deepEach(document, function (e) {
        if (out) return;
        for (let i = 0; i < e.childNodes.length; i++) {
          const n = e.childNodes[i];
          if (n.nodeType === 3 && /,\s*\d+\s*years?/.test(n.nodeValue)) {
            let x = e;
            for (let k = 0; k < 3; k++) { const par = x.parentElement || (x.getRootNode && x.getRootNode().host); if (!par) break; x = par; }
            out = (x.outerHTML || '').replace(/\s+/g, ' ').replace(/(src|srcset)="data:[^"]{20,}"/g, '$1="data:..."').slice(0, 3000);
            return;
          }
        }
      });
      return out;
    } catch (e) { return ''; }
  }

  let lastDebug = { text: '', p: { disc: [] }, err: '' }, lastPedHtml = '';
  function debugInfo(text, p, err) {
    const allLines = text.split('\n'), lines = allLines.map(function (l, i) { return (/years? ?\d* ?months?/.test(l) ? allLines.slice(Math.max(0, i - 3), i).map(function (x) { return '[before] ' + x.trim(); }).join('\n') + '\n' : '') + l + (/years? ?\d* ?months?/.test(l) ? '\n' + allLines.slice(i + 1, i + 3).map(function (x) { return '[after] ' + x.trim(); }).join('\n') : ''); }).filter(function (l) { return /•|\bVG\b|DR-|Genetic|COI|Pregnan|Sire:|years? ?\d* ?months?/.test(l); }).slice(0, 20).join('\n').slice(0, 3000);
    const rec = horses[curId], a = rec && rec.auto;
    return ['HR Price Calculator v' + (function () { try { return chrome.runtime.getManifest().version; } catch (e) { return '?'; } })() + ' debug', 'breed: ' + (curBreed || '-') + ' -> settings of ' + breedInfo.breed + (breedInfo.known ? '' : ' (copy, not saved yet)'), 'URL: ' + location.href, 'UA: ' + navigator.userAgent,
      'text length: ' + text.length,
      'parsed: ' + JSON.stringify({ gp: p.gp, conf: p.confAllTime, max: p.confMaxRange, vg: p.vg, g: p.g, ba: p.ba, coi: p.coi, sex: p.sex, sexWord: p.sexWord, pregnant: p.pregnant, disc: p.disc, discPrecise: p.discPrecise }),
      'conformation source: ' + ((a && a.confVia) || '-') + ' (stats high ' + ((a && a.statsConf) != null ? a.statsConf : '-') + ', show results max ' + ((a && a.showMax) != null ? a.showMax : '-') + ')',
      (function () {   // what the page text contains for the conformation sources
        const flat = text.replace(/\s+/g, ' '), i1 = flat.search(/Latest \d+ show results/i), i2 = flat.search(/show results/i), i3 = flat.search(/All-?time Confo/i);
        const rows = (flat.match(/\d{2}-\d{2}-\d{4}/g) || []).length;
        return 'stats diag: "Latest N show results" ' + (i1 >= 0 ? 'found' : 'missing') + ', "show results" ' + (i2 >= 0 ? 'found' : 'missing') + ', "All-time Confo" ' + (i3 >= 0 ? 'found' : 'missing') + ', dates in text ' + rows + (i1 >= 0 ? '\n  excerpt: ' + flat.slice(i1, i1 + 420) : (i2 >= 0 ? '\n  excerpt: ' + flat.slice(Math.max(0, i2 - 60), i2 + 420) : ''));
      })(),
      'colour genes (Colour tab): ' + (a && a.colourMap ? JSON.stringify(a.colourMap) : 'not read yet - open the Colour tab') + ' | tagline tokens: ' + (a && a.geneTokens ? a.geneTokens.map(function (t) { return t.token + (t.copies > 1 ? '²' : ''); }).join(' ') : '-'),
      'sex icon (DOM): ' + detectSexDom(),
      'pedigree: ' + (a && a.pedSeen ? (a.pedSeen + ', ids ' + (a.pedIds || []).length + ': ' + (a.pedIds || []).slice(0, 12).join(',') + ', text ' + (a.pedText || '').length) : 'not read'),
      'sire id (link): ' + ((live[curId] || {}).sireId || '-'),
      'pill: mode ' + pillMode + (pillErr ? ', error ' + pillErr : '') + ', in-flow failures ' + inflowFail + ', ' + pillWhy + (tbWhy ? ' | desktop attempt: ' + tbWhy : ''),
      'settings: ' + JSON.stringify(S), err ? 'ERROR: ' + err : '',
      '--- lines of interest ---', lines, '--- pedigree html ---', lastPedHtml, '--- header html ---', headerHtml(),
      '--- first 500 chars ---', text.slice(0, 500)].join('\n');
  }
  function renderDebug() { if (ui.dbg) { try { ui.dbg.value = debugInfo(lastDebug.text, lastDebug.p, lastDebug.err); } catch (e) { ui.dbg.value = 'debug failed: ' + e; } } }

  function scheduleTick() { clearTimeout(tickTimer); tickTimer = setTimeout(tick, 1200); }

  /* A value on the page above the stored game top can only mean that the top is outdated: it is raised automatically (conformation, GP, BT and the discipline percentages of the breed of the horse) and saved. */
  let topNote = '';
  function raiseTops(rec, retired) {
    try {
      if (!breedInfo.known) return;                               // breeds without own settings are not changed
      const a = rec.auto, conf = S.confSource === 'maxRange' ? a.confMaxRange : a.confAllTime, gp = a.gp;
      const bt = isNum(conf) && isNum(gp) ? (Number(gp) / 10 + Number(conf)) / 2 : null;
      if (!retired && window.__hrpcReport && breedInfo.detected && breedInfo.breed && isNum(conf) + isNum(gp) + (a.disc ? 1 : 0) > 0) {   // userscript only: offer to report values above the shared records (values read from the page, never manual entries)
        const items = [];
        if (isNum(conf)) items.push({ key: 'topConf', label: 'Conformation', value: Number(conf), top: S.topConf });
        if (isNum(gp)) items.push({ key: 'topGP', label: 'GP', value: Number(gp), top: S.topGP });
        if (bt !== null) items.push({ key: 'topBT', label: 'BT', value: Math.round(bt * 1000) / 1000, top: S.topBT });
        S.disciplines.forEach(function (d, i) { const v = a.disc && a.disc[i]; if (isNum(v)) items.push({ key: 'disc:' + d.name, label: d.name, value: Number(v), top: d.top }); });
        try { window.__hrpcReport(breedInfo.breed, items, location.origin + location.pathname); } catch (e) { /* ignore */ }
      }
      if (window.__hrpcStat && isNum(a.confAllTime) && a.rtCode) { try { window.__hrpcStat(rec.id, a.rtCode, Number(a.confAllTime)); } catch (e) { /* ignore */ } }   // userscript only: rating statistics (rating code, all-time confo, horse ID; the breed does not matter, the ratings weigh the same in every breed)
      if (retired) return;                                       // a retired horse never raises the record values of the breed and is never offered as a record
      const ch = [], ok = function (v, top) { return isNum(v) && isFinite(v) && v > 0 && ((top > 0 && v > top + 1e-9 && v <= top * 1.25) || !(top > 0)); };   // a record of 0 (new breed) is filled by the first horse seen
      const up = {};
      if (ok(conf, S.topConf)) { up.topConf = Number(conf); ch.push('Conformation ' + S.topConf + ' → ' + Number(conf)); }
      if (ok(gp, S.topGP)) { up.topGP = Number(gp); ch.push('GP ' + S.topGP + ' → ' + Number(gp)); }
      if (bt !== null && ok(bt, S.topBT)) { up.topBT = Math.round(bt * 1000) / 1000; ch.push('BT ' + S.topBT + ' → ' + up.topBT); }
      const dtop = [];
      S.disciplines.forEach(function (d, i) { const v = a.disc && a.disc[i]; if (ok(v, d.top)) { dtop[i] = Number(v); ch.push(d.name + ' ' + d.top + ' → ' + Number(v)); } });
      if (!ch.length) return;
      const st = P.normalizeStore(rawStore), name = breedInfo.breed;
      store.get([KEY_SETTINGS], function (x) { const g = ((x && x[KEY_SETTINGS]) || {}).global || {}; P.GLOBAL_KEYS.forEach(function (k) { if (g[k] != null) st.global[k] = g[k]; }); });      // never write back exchange rates that another tab has updated
      let b = st.breeds[name];
      if (!b && name !== P.DEFAULT_BREED) return;                 // a breed that is not in the saved settings (any more) is never re-created or changed here
      if (!b) { b = JSON.parse(JSON.stringify(S)); P.GLOBAL_KEYS.forEach(function (k) { delete b[k]; }); st.breeds[name] = b; }
      Object.keys(up).forEach(function (k) { b[k] = up[k]; });
      if (dtop.length) {
        b.disciplines = JSON.parse(JSON.stringify(b.disciplines || S.disciplines));
        dtop.forEach(function (v, i) { if (v !== undefined && b.disciplines[i]) b.disciplines[i].top = v; });
      }
      rawStore = st; const bn = curBreed; curBreed = '\u0000'; applyBreed(bn);
      topNote = 'Top values raised automatically: ' + ch.join(', ');
      try { store.set({ [KEY_SETTINGS]: st }); } catch (e) { /* ignore */ }
    } catch (e) { /* ignore */ }
  }

  const scanAt = {};

  /* ---------- sale form: a button takes over the calculated prices ----------
   * The horse page keeps the shown Starting Bid / Buy Out of a horse (hrpc_prices); the page with the sale form offers them. Nothing happens without a tap, and the sale itself is always created by the player. */
  const KEY_PRICES = 'hrpc_prices';
  let lastPrice = '';
  function keepPrice(rec, r) {
    if (rec.auto.gp == null && !isNum(rec.manual.gp)) return;
    const st = S.roundStep > 0 ? S.roundStep : 1, rd = function (x) { return Math.max(st, Math.round(x / st) * st); };
    const sb = rd(r.sb), bo = rd(r.bo); if (!(sb > 0) || !(bo > 0) || !isFinite(sb + bo)) return;
    const fs = [r.stud ? r.stud.fee : null, r.tableFee ? r.tableFee.fee : null].filter(function (v) { return v !== null && v > 0; }).map(rd);      // stallions: the shown range of the stud fee
    const e = { sb: sb, bo: bo, t: Date.now() }; if (fs.length) { e.lo = Math.min.apply(null, fs); e.hi = Math.max.apply(null, fs); e.st = st; }
    const k = [rec.id, sb, bo, e.lo, e.hi].join('|'); if (k === lastPrice) return; lastPrice = k;
    try {
      store.get([KEY_PRICES], function (x) {      // read, change, write: several tabs can be open
        const m = (x && x[KEY_PRICES]) || {}; m[rec.id] = e;
        const ids = Object.keys(m); if (ids.length > 500) ids.sort(function (a, b) { return m[a].t - m[b].t; }).slice(0, ids.length - 500).forEach(function (i) { delete m[i]; });
        store.set({ [KEY_PRICES]: m });
      });
    } catch (e) { /* ignore */ }
  }
  const SALE = ['trade is private', 'accept offers', 'offer price', 'accept buyout', 'buyout price', 'duration'];
  function saleLabels() {      // label text -> element
    const out = {};
    deepEach(document, function (e) {
      if (!e.firstChild || /^(SCRIPT|STYLE|OPTION)$/.test(e.tagName) || e.id === 'hrpc-sale') return;
      let own = ''; for (let n = e.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) own += n.nodeValue;
      own = own.replace(/\s+/g, ' ').replace(/[:*]/g, '').trim().toLowerCase();
      if (own && SALE.indexOf(own) >= 0 && !out[own]) out[own] = e;
    });
    return out;
  }
  function saleField(lb, name, sel) {      // the control in the row of this label (a row with a second label is not a row any more)
    let n = lb[name]; if (!n) return null;
    for (let k = 0; k < 6 && n; k++) {
      for (let i = 0; i < SALE.length; i++) if (SALE[i] !== name && lb[SALE[i]] && n.contains(lb[SALE[i]])) return null;
      const f = n.querySelector && n.querySelector(sel); if (f) return f;
      n = n.parentElement;
    }
    return null;
  }
  const seen = function (e) { return !!(e && e.getClientRects().length); };
  const isOn = function (c) { return c.type === 'checkbox' ? c.checked : c.getAttribute('aria-checked') === 'true'; };
  const wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  async function saleOn(name) {
    const get = function () { return saleField(saleLabels(), name, 'input[type=checkbox],[role=switch]'); };
    for (let t = 0; t < 3; t++) {
      const c = get(); if (!c) return false; if (isOn(c)) return true;
      const r = c.getBoundingClientRect(), hidden = c.type === 'checkbox' && (r.width < 4 || r.height < 4 || getComputedStyle(c).opacity === '0');
      const box = c.closest('label,.toggle') || c.parentElement;
      ((t === 0) === hidden ? box : c).click();      // like a tap: on the visible switch, or on the control itself
      await wait(250);
    }
    const c = get(); return !!c && isOn(c);
  }
  async function salePut(name, v) {
    let f = null;
    for (let t = 0; t < 8; t++) { f = saleField(saleLabels(), name, 'input:not([type=checkbox]):not([type=hidden]):not([type=radio])'); if (seen(f)) break; f = null; await wait(200); }
    return f ? putValue(f, v) : false;
  }
  async function putValue(f, v) {
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(f, String(v));
    ['input', 'change'].forEach(function (ev) { f.dispatchEvent(new Event(ev, { bubbles: true })); });
    await wait(60); return f.value.replace(/\D/g, '') === String(v);
  }
  function saleHorse() {      // the horse of this sale: only when the page links to exactly one horse
    const ids = [];
    deepEach(document, function (e) { if (e.tagName !== 'A') return; const m = (e.getAttribute('href') || '').match(/\/horses?\/(\d{5,})/); if (m && ids.indexOf(m[1]) < 0) ids.push(m[1]); });
    if (!ids.length) { const m = (location.pathname + location.search).match(/\d{7,}/); if (m) ids.push(m[0]); }
    return ids;
  }
  let saleBusy = false;
  const SALE_CSS = '.b{font:14px/1.4 Roboto,Arial,sans-serif;color:#1e3c3e;padding:12px 0 14px;border-bottom:1px solid #ddd8cc;margin:0 12px}.t{font-size:12px;color:#5b6b6a}.r{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin-top:4px}.r span b{font-size:17px}button{font:600 14px Roboto,Arial,sans-serif;background:#1e3c3e;color:#fff;border:0;border-radius:6px;padding:9px 14px;cursor:pointer}button:disabled{opacity:.6}.m{font-size:12.5px;margin-top:8px}.m:empty{display:none}.m.bad{color:#a83a2c}'
    + '.s input[type=range]{width:100%;height:32px;margin:6px 0 0;accent-color:#3e8683;display:block;touch-action:pan-y}.e{display:flex;justify-content:space-between;font-size:11.5px;color:#5b6b6a;margin:-2px 0 8px}.c{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;margin:4px 0 12px}.c label{display:flex;align-items:center;gap:8px;min-height:32px;cursor:pointer}.c input{width:18px;height:18px;margin:0;accent-color:#3e8683;flex:none}.c b{font-size:16px}.c i{font-style:normal;font-size:12px;color:#5b6b6a}.c label.off b,.c label.off i{opacity:.45}.o{display:flex;align-items:center;gap:8px;margin:6px 0 10px}.o span{font-size:12px;color:#5b6b6a;flex:none}.o input,.o select{font:600 16px Roboto,Arial,sans-serif;color:#1e3c3e;background:#fff;border:1px solid #c9c4b6;border-radius:6px;height:38px;box-sizing:border-box;padding:0 10px;margin:0}.o input{flex:1 1 0;min-width:0;max-width:220px}.o select{flex:none;padding:0 6px}.o input:focus,.o select:focus{outline:2px solid #3e8683;outline-offset:0;border-color:transparent}';
  const priceDate = function (t) { return 'Calculated on ' + new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + '. Open the horse\u2019s page for current values.'; };
  /* ---------- stud form ("Put up for stud" / "Stud settings", also through My studs): a slider within the calculated range, converted to DP, FT and WT ---------- */
  const KEY_CUR = 'hrpc_studcur', CUR = ['HRC', 'DP', 'FT', 'WT'];
  function studForm() {      // the text above the prices and the four fields
    let tx = null;
    deepEach(document, function (e) { if (tx || !e.firstChild || /^(SCRIPT|STYLE)$/.test(e.tagName)) return; let own = ''; for (let n = e.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) own += n.nodeValue; if (/^\s*You can give the player who wants to breed/i.test(own.replace(/\s+/g, ' '))) tx = e; });
    if (!tx) return null;
    let n = tx, f = [];
    for (let k = 0; k < 7 && n; k++) {
      f = Array.prototype.filter.call(n.querySelectorAll('input'), function (i) { return /^(text|number|tel)$/.test(i.type) && seen(i) && !!(tx.compareDocumentPosition(i) & 4); });
      if (f.length >= 4) break; n = n.parentElement;
    }
    if (f.length !== 4) return { tx: tx, f: null, n: f.length };      // not the form as it is known: nothing is entered
    /* which field is which currency: by its name or its icon if they say so, otherwise in the order of the page (HRC, DP, FT, WT) */
    const hint = function (i) {
      const w = i.parentElement, im = w && w.querySelectorAll('input').length === 1 ? w.querySelectorAll('img') : [], ims = Array.prototype.map.call(im, function (x) { return (x.getAttribute('src') || '').split('/').pop() + ' ' + (x.alt || '') + ' ' + (x.title || ''); }).join(' ');
      const h = [i.name, i.id, i.placeholder, ims].join(' ').toLowerCase().replace(/[^a-z]+/g, ' ');
      const c = []; if (/\b(hrc|horse ?reality ?coins?|coins?|money|cash)\b/.test(h)) c.push('HRC'); if (/\b(dp|delta ?points?|deltapoints?)\b/.test(h)) c.push('DP'); if (/\b(ft|foundation( ?tickets?)?)\b/.test(h)) c.push('FT'); if (/\b(wt|wild( ?tickets?)?)\b/.test(h)) c.push('WT');
      return c.length === 1 ? c[0] : '';
    };
    const hs = f.map(hint), map = {}; let named = hs.every(Boolean) && CUR.every(function (c) { return hs.indexOf(c) >= 0; });
    if (!named && hs.some(function (h, i) { return h && h !== CUR[i]; })) return { tx: tx, f: null, n: 4, hs: hs };      // a hint against the known order: better nothing than the wrong currency
    f.forEach(function (x, i) { map[named ? hs[i] : CUR[i]] = x; });
    return { tx: tx, f: map, all: f, hs: hs };
  }
  function readFee(t) {      // '450000', '450,000', '450.000', '450 000', '450k', '1.5m'; anything unclear = 0
    t = String(t).trim().toLowerCase(); let m = t.match(/^(\d+(?:[.,]\d+)?)\s*([km])$/);
    if (m) return Math.round(Number(m[1].replace(',', '.')) * (m[2] === 'k' ? 1e3 : 1e6));
    return /^\d+$/.test(t) || /^\d{1,3}([.,' \u00a0]\d{3})+$/.test(t) ? Number(t.replace(/\D/g, '')) : 0;
  }
  function studTick(drop) {
    const F = studForm(); if (!F) return drop();
    const ids = saleHorse();
    store.get([KEY_PRICES, KEY_CUR], function (x) {
      let p = ids.length === 1 ? ((x && x[KEY_PRICES]) || {})[ids[0]] : null; if (!(p && p.lo > 0)) p = null; const ok = ids.length === 1 && !!F.f, rate = { HRC: 1, DP: S.hrcDP, FT: S.hrcFT, WT: S.hrcWT };
      const key = 'stud|' + ids.join(',') + '|' + (ok ? [p ? p.lo : 0, p ? p.hi : 0, p ? p.t : 0, rate.DP, rate.FT, rate.WT].join('|') : F.f ? 'none' : 'form');
      let h = document.getElementById('hrpc-sale'); if (h && h.isConnected && h.dataset.k === key) return; if (h) h.remove();
      h = document.createElement('div'); h.id = 'hrpc-sale'; h.dataset.k = key; h.style.cssText = 'display:block;clear:both;width:100%;flex:0 0 100%;grid-column:1/-1;box-sizing:border-box;margin:0 0 20px';
      const root = h.attachShadow({ mode: 'open' }), msg = el('div', { class: 'm' }), box = el('div', { class: 'b s' }, [el('div', { class: 't', text: 'HR Price Calculator \u00b7 stud fee' })]);
      const say = function (t, bad) { msg.textContent = t; msg.className = 'm' + (bad ? ' bad' : ''); };
      if (ok) {
        const on = Object.assign({ HRC: true, DP: true, FT: true, WT: true }, (x && x[KEY_CUR]) || {}), st = p && p.st > 0 ? p.st : 5000, num = function (v) { return v.toLocaleString('en-US'); };
        const has = Number(String(F.f.HRC.value).replace(/\D/g, '')), mid = p ? p.lo + Math.round((p.hi - p.lo) / 2 / st) * st : has;
        let v = p && has >= p.lo && has <= p.hi ? has : mid, sl = null, inCur = 'HRC';      // a fee that is already set and lies in the range is the start
        const val = function (c) { return c === 'HRC' ? Math.round(v) : rate[c] > 0 ? Math.round(v / rate[c]) : 0; };
        const cells = {}, draw = function () { CUR.forEach(function (c) { const n = val(c); cells[c].b.textContent = n > 0 ? num(n) : '-'; cells[c].l.className = on[c] && n > 0 ? '' : 'off'; }); };
        /* own fee: typed in any of the four currencies, also outside the calculated range */
        const own = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Stud fee' }), pick = el('select', { 'aria-label': 'Currency of the stud fee' }, CUR.map(function (c) { return el('option', { value: c, text: c }); }));
        const show = function () { const n = val(inCur); own.value = n > 0 ? num(n) : ''; };
        own.addEventListener('input', function () { const n = readFee(own.value); v = n > 0 && (inCur === 'HRC' || rate[inCur] > 0) ? n * (inCur === 'HRC' ? 1 : rate[inCur]) : 0; if (sl && v > 0) sl.value = v; say(''); draw(); });
        own.addEventListener('blur', function () { if (v > 0) show(); });
        own.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); own.blur(); } });
        pick.addEventListener('change', function () { inCur = pick.value; show(); say(''); });
        if (p && p.hi > p.lo) {
          sl = el('input', { type: 'range', min: p.lo, max: p.hi, step: st, 'aria-label': 'Stud fee in HRC' }); sl.value = v;
          sl.addEventListener('input', function () { v = Number(sl.value); say(''); draw(); show(); });
          box.appendChild(sl); box.appendChild(el('div', { class: 'e' }, [el('span', { text: num(p.lo) }), el('span', { text: num(p.hi) })]));
        }
        const grid = el('div', { class: 'c' });
        CUR.forEach(function (c) {
          const cb = el('input', { type: 'checkbox' }); cb.checked = !!on[c]; const b = el('b'), l = el('label', null, [cb, b, el('i', { text: c })]); cells[c] = { b: b, l: l };
          cb.addEventListener('change', function () { on[c] = cb.checked; try { store.set({ [KEY_CUR]: { HRC: !!on.HRC, DP: !!on.DP, FT: !!on.FT, WT: !!on.WT } }); } catch (e) { /* ignore */ } say(''); draw(); }); grid.appendChild(l);
        });
        box.appendChild(el('div', { class: 'o' }, [el('span', { text: 'Your fee' }), own, pick])); show();
        box.appendChild(grid); draw();
        const btn = el('button', { type: 'button', text: 'Fill in these prices' });
        btn.addEventListener('click', async function () {
          const now = studForm(), todo = CUR.filter(function (c) { return on[c] && val(c) > 0; });
          if (!(v > 0)) return say('Please enter a whole number, for example 450,000.', true);
          if (!todo.length) return say('Tick at least one currency.', true);
          if (!now || !now.f || saleHorse().join() !== ids.join()) return say('The form has changed. Please reload the page.', true);
          saleBusy = true; btn.disabled = true; const bad = [];
          try { for (let i = 0; i < todo.length; i++) if (!await putValue(now.f[todo[i]], val(todo[i]))) bad.push(todo[i]); } catch (e) { bad.push('check all fields'); }
          say(bad.length ? 'Not everything worked. Please enter this yourself: ' + bad.join(', ') + '.' : 'Filled in: ' + todo.join(', ') + '. Please check the prices, then save them yourself.', bad.length > 0);
          saleBusy = false; btn.disabled = false;
        });
        box.appendChild(btn); if (!p) say('No calculated fee for this horse yet. Open its page once, or enter your own.'); else if (Date.now() - p.t >= 864e5) say(priceDate(p.t));
      } else say(ids.length > 1 ? 'More than one horse on this page, so no prices are offered.' : !F.f ? 'The form looks different than expected, so nothing is entered here.' : 'The horse was not recognised, so no prices are offered.');
      box.appendChild(msg); root.appendChild(el('style', { text: SALE_CSS })); root.appendChild(box);
      const first = F.all ? F.all[0] : null; let at = first || F.tx; if (first) while (at.parentElement && !at.parentElement.contains(F.tx)) at = at.parentElement;
      at.parentElement.insertBefore(h, first ? at : F.tx);
      if (window.__hrpcDbg && !studTick.said) { studTick.said = 1; window.__hrpcDbg('TEST stud form | horse: ' + (ids.slice(0, 4).join(', ') || 'none') + ' | page: ' + location.pathname.replace(/\d+/g, 'N').slice(0, 50) + '\nfields: ' + (F.all ? F.all.map(function (i, k) { const im = i.parentElement && i.parentElement.querySelector('img'); return (F.hs[k] || '?') + ' ' + (i.name || i.id || '-') + (im ? ' [' + (im.getAttribute('src') || '').split('/').pop().slice(0, 30) + ']' : ''); }).join(', ') : 'not clear (' + F.n + ') ' + (F.hs || []).join('/')), 25000); }
    });
  }
  /* ---------- stud of another player: which payment is the cheapest? ----------
   * Two pages: the stud service ("Public Stud Service", four prices in a row, 0 = not offered) and the breeding page ("Select payment type", one radio button per offered currency). All prices are converted to HRC with the exchange rates of the Settings; the transport fee is the same for every option. Nothing is selected or changed. */
  function curOf(txt) {      // currency from the names of an icon or a field
    const h = String(txt || '').toLowerCase().replace(/[^a-z]+/g, ' '), c = [];
    if (/delta|\bdps?\b|dpoint/.test(h)) c.push('DP'); if (/foundation|\bfts?\b|fticket|ticketf/.test(h)) c.push('FT'); if (/wild|\bwts?\b|wticket|ticketw/.test(h)) c.push('WT'); if (/\bhrcs?\b|coin|money|cash/.test(h)) c.push('HRC');
    return c.length === 1 ? c[0] : '';
  }
  const about = function (h) { return h >= 999500 ? (h / 1e6).toFixed(1) + 'mil' : h >= 1000 ? Math.round(h / 1000) + 'k' : String(Math.round(h)); };      // rounded for the small line: 213k, 1.8mil
  const imgTxt = function (i) { return i ? [(i.getAttribute('src') || '').split('?')[0].split('/').pop(), i.alt, i.title, i.className && String(i.className)].join(' ') : ''; };
  const ownText = function (e) { let o = ''; for (let n = e.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) o += n.nodeValue; return o.replace(/[\s\u00a0]+/g, ' ').trim(); };
  function payOptions() {      // { kind, opts: [{ cur, n, at }], row } or null
    let a = null, b = null;
    deepEach(document, function (e) { if ((a && b) || !e.firstChild || /^(SCRIPT|STYLE)$/.test(e.tagName)) return; const t = ownText(e); if (!a && /^(public|private) stud service$/i.test(t)) a = e; if (!b && /^select payment type:?$/i.test(t)) b = e; });
    if (b) {
      const rs = Array.prototype.filter.call(document.querySelectorAll('input[type=radio]'), function (r) { return !!(b.compareDocumentPosition(r) & 4); }), opts = [];
      rs.forEach(function (r) {
        const other = function (n) { return n.nodeType === 1 && rs.some(function (q) { return q !== r && (n === q || n.contains(q)); }); };
        let n = r; while (n.parentElement && !other(n.parentElement) && n.parentElement !== document.body) n = n.parentElement;      // the biggest box with only this button
        let tx = '', im = null;
        for (let k = n; k && !im && (k === n || !other(k)); k = k.nextSibling) { if (k.nodeType === 3) tx += k.nodeValue; else if (k.nodeType === 1) { im = k.tagName === 'IMG' ? k : k.querySelector('img'); tx += ' ' + k.textContent; } }
        const m = tx.replace(/[\s\u00a0]+/g, ' ').match(/\d[\d .,]*/); if (!m || !im) return;
        opts.push({ cur: curOf(imgTxt(im)) || curOf(r.value + ' ' + r.id), n: Number(m[0].replace(/\D/g, '')), at: im, raw: imgTxt(im).trim() + ' / ' + r.value });
      });
      if (opts.length === 4 && opts.every(function (o) { return !o.cur; })) opts.forEach(function (o, i) { o.cur = CUR[i]; });      // all four are offered: always in the order HRC, DP, FT, WT
      return { kind: 'breed', opts: opts };
    }
    if (a) {
      let n = a, f = [];
      for (let k = 0; k < 7 && n; k++) {
        f = Array.prototype.filter.call(n.querySelectorAll('*'), function (e) { return !e.closest('[data-hrpc-cheap]') && /^\d{1,3}([ .,]?\d{3})*$/.test(ownText(e)) && !!(a.compareDocumentPosition(e) & 4); });
        if (f.length >= 4) break; n = n.parentElement;
      }
      if (f.length !== 4) return { kind: 'stud', opts: [], bad: f.length };
      const opts = f.map(function (e, i) {
        let w = e, im = null; for (let k = 0; k < 3 && w && !im; k++) { const q = w.querySelectorAll('img'); if (q.length === 1) im = q[0]; else if (q.length) break; w = w.parentElement; }
        return { im: im, cur: CUR[i], hint: curOf(imgTxt(im)), n: Number(ownText(e).replace(/\D/g, '')), at: e, raw: imgTxt(im).trim() };
      });
      if (opts.some(function (o) { return o.hint && o.hint !== o.cur; })) { if (opts.every(function (o) { return o.hint; }) && CUR.every(function (c) { return opts.some(function (o) { return o.hint === c; }); })) opts.forEach(function (o) { o.cur = o.hint; }); else return { kind: 'stud', opts: [], bad: 'icons' }; }
      let row = f[0]; while (row.parentElement && !row.parentElement.contains(f[3])) row = row.parentElement;
      const rg = document.createRange();
      opts.forEach(function (o) {      // icon and number together
        rg.selectNodeContents(o.at); const x = rg.getBoundingClientRect(), y = o.im ? o.im.getBoundingClientRect() : x, z = y.width > 0 ? y : x;
        o.box = { left: Math.min(x.left, z.left), right: Math.max(x.right, z.right), top: Math.min(x.top, z.top), bottom: Math.max(x.bottom, z.bottom) };
      });
      return { kind: 'stud', opts: opts, row: row.parentElement };
    }
    return null;
  }
  /* the list of studs on the market: every price bar has four prices (HRC, DP, FT, WT; 0 = not offered), the cheapest gets the fine frame. Not in the list of the own studs. */
  function studList(skip) {
    const done = [], K = 'data-hrpc-low';
    const rows = [], A = Array.prototype;
    if (!skip && /^v2\./.test(location.host) && !A.some.call(document.querySelectorAll('h1,h2,h3,h4'), function (e) { return /^my studs$/i.test(e.textContent.trim()); })) {
      const isN = function (e) { return !/^(OPTION|SCRIPT|STYLE)$/.test(e.tagName) && !e.closest('[' + K + ']') && /^\d{1,3}([ .,]?\d{3})*$/.test(ownText(e)); };
      const all = A.filter.call(document.querySelectorAll('span,div,b,strong,p,td,li,small,a'), isN), used = [];
      for (let i = 0; i + 3 < all.length; i++) {
        if (used.indexOf(all[i]) >= 0) continue;
        let r = all[i].parentElement; const inR = function (e) { return r.contains(e); };
        for (let k = 0; k < 5 && r && !inR(all[i + 1]); k++) r = r.parentElement;
        for (let k = 0; k < 3 && r && !inR(all[i + 3]); k++) r = r.parentElement;
        if (!r || !inR(all[i + 1]) || !inR(all[i + 3])) continue;
        const f = all.filter(inR); if (f.length !== 4 || f[0] !== all[i]) continue;
        const ims = f.map(function (e) { let w = e; for (let k = 0; k < 3 && w && w !== r; k++, w = w.parentElement) { const q = w.querySelectorAll('img,svg'); if (q.length === 1) return q[0]; if (q.length) return null; } const s = e.previousElementSibling; return s && /^(IMG|SVG)$/i.test(s.tagName) ? s : null; });
        if (ims.some(function (m) { return !m; })) continue;      // four prices with an icon each, so page numbers and the like never count
        rows.push({ r: r, f: f, im: ims }); f.forEach(function (e) { used.push(e); });
      }
    }
    const rate = { HRC: 1, DP: S.hrcDP, FT: S.hrcFT, WT: S.hrcWT }, rg = document.createRange();
    rows.forEach(function (o) {
      let cur = CUR.slice(); const hs = o.im.map(function (m) { return m.tagName === 'IMG' ? curOf(imgTxt(m)) : ''; });
      if (hs.some(function (h, i) { return h && h !== CUR[i]; })) { if (CUR.every(function (c) { return hs.indexOf(c) >= 0; })) cur = hs; else return; }
      const v = o.f.map(function (e, i) { return Number(ownText(e).replace(/\D/g, '')) * (rate[cur[i]] > 0 ? rate[cur[i]] : NaN); }), on = [0, 1, 2, 3].filter(function (i) { return v[i] !== 0; });
      if (on.length < 2 || on.some(function (i) { return !(v[i] > 0); })) return;
      const b = on.reduce(function (x, y) { return v[y] < v[x] ? y : x; });
      const R = o.r.getBoundingClientRect(); if (!(R.width > 0)) return;
      rg.selectNodeContents(o.f[b]); const x = rg.getBoundingClientRect(), y = o.im[b].getBoundingClientRect(), z = y.width > 0 ? y : x;
      const l = Math.max(Math.min(x.left, z.left) - 7, R.left) - R.left - o.r.clientLeft, rt = Math.min(Math.max(x.right, z.right) + 8, R.right) - R.left - o.r.clientLeft, t = Math.max(Math.min(x.top, z.top) - 1, R.top) - R.top - o.r.clientTop, bt = Math.min(Math.max(x.bottom, z.bottom) + 1, R.bottom) - R.top - o.r.clientTop;
      const key = [b, Math.round(l), Math.round(rt), Math.round(t), Math.round(bt)].join(); let m = null; A.forEach.call(o.r.children, function (c) { if (c.hasAttribute(K)) m = c; });
      if (m && m.getAttribute(K) === key) { done.push(m); return; } if (m) m.remove();
      if (getComputedStyle(o.r).position === 'static') o.r.style.position = 'relative';
      m = el('div', { style: 'position:absolute;box-sizing:border-box;pointer-events:none;margin:0;padding:0;left:' + l.toFixed(1) + 'px;top:' + t.toFixed(1) + 'px;width:' + (rt - l).toFixed(1) + 'px;height:' + (bt - t).toFixed(1) + 'px;border:1.5px solid #3e8683;border-radius:' + Math.min(12, (bt - t) / 2).toFixed(1) + 'px;background:rgba(62,134,131,.09)' }); m.setAttribute(K, key); o.r.appendChild(m); done.push(m);
    });
    A.forEach.call(document.querySelectorAll('[' + K + ']'), function (m) { if (done.indexOf(m) < 0) m.remove(); });
    if (window.__hrpcDbg && !skip && !studList.said && /^v2\./.test(location.host) && /\d years?/.test(document.body.textContent)) {
      studList.said = 1; const im = document.querySelectorAll('img'), nm = []; A.forEach.call(im, function (q) { const t = imgTxt(q).trim().slice(0, 30); if (t && nm.indexOf(t) < 0 && nm.length < 8) nm.push(t); });
      window.__hrpcDbg('TEST stud list | page: ' + location.pathname.replace(/\d+/g, 'N').slice(0, 50) + '\nprice bars: ' + rows.length + ' | marked: ' + done.length + '\nicons: ' + (rows[0] ? rows[0].im.map(function (m) { return m.tagName === 'IMG' ? imgTxt(m).trim().slice(0, 25) : m.tagName; }).join(', ') : nm.join(', ')), 25000);
    }
  }
  function payTick() {
    const old = document.querySelectorAll('[data-hrpc-cheap]'), clear = function () { old.forEach(function (e) { e.remove(); }); };
    const F = payOptions(); studList(!!F); if (!F) return clear();
    const rate = { HRC: 1, DP: S.hrcDP, FT: S.hrcFT, WT: S.hrcWT }, on = F.opts.filter(function (o) { return o.n > 0; });
    const ok = on.length > 1 && on.every(function (o) { return o.cur && rate[o.cur] > 0; }) && CUR.every(function (c) { return on.filter(function (o) { return o.cur === c; }).length < 2; });      // every currency must be clear
    if (window.__hrpcDbg && !payTick.said) { payTick.said = 1; window.__hrpcDbg('TEST payment | ' + F.kind + (F.bad !== undefined ? ' | not clear: ' + F.bad : '') + '\n' + F.opts.map(function (o) { return (o.cur || '?') + ' ' + o.n + ' [' + o.raw.slice(0, 60) + ']'; }).join('\n') + '\nrates: ' + CUR.slice(1).map(function (c) { return c + ' ' + rate[c]; }).join(', '), 25000); }
    if (!ok) return clear();
    on.forEach(function (o) { o.h = Math.round(o.n * rate[o.cur]); }); const best = on.reduce(function (x, y) { return y.h < x.h ? y : x; });
    const rx = F.kind === 'stud' ? F.row.getBoundingClientRect() : null;
    const key = F.kind + on.map(function (o) { return o.cur + o.n + '=' + o.h + (rx ? '@' + Math.round(o.box.left - rx.left) + ',' + Math.round(o.box.right - rx.left) + ',' + Math.round(o.box.top - rx.top) : ''); }).join('|');
    if (old.length && old[0].getAttribute('data-hrpc-cheap') === key && old.length === (F.kind === 'stud' ? 1 : on.filter(function (o) { return o === best || o.cur !== 'HRC'; }).length)) return;
    clear();
    const num = function (v) { return v.toLocaleString('en-US'); }, dotS = 'display:inline-block;width:8px;height:8px;border-radius:50%;background:#3e8683;margin-right:6px;vertical-align:middle';
    const mk = function (tag, css, kids) { const e = el(tag, { style: css }, kids); e.setAttribute('data-hrpc-cheap', key); return e; };
    if (F.kind === 'breed') on.forEach(function (o) {
      /* the options stand close together, so here the frame of the stud page is a small tag behind the cheapest option */
      const b = o === best, t = o.cur === 'HRC' ? '' : '\u2248 ' + about(o.h);
      if (!b && !t) return;
      o.at.parentNode.insertBefore(mk('span', 'display:inline-block;vertical-align:middle;white-space:nowrap;font-size:11.5px;line-height:16px;' + (b ? 'margin-left:9px;padding:0 9px;border:1.5px solid #3e8683;border-radius:10px;background:rgba(62,134,131,.07);color:#3e8683;font-weight:600' : 'margin-left:20px;color:#8a9896'), [document.createTextNode(b ? 'cheapest' + (t ? ' ' + t : '') : t)]), o.at.nextSibling);
    });
    else {
      /* a fine frame around the cheapest price with the word on its upper edge, below every price its value in HRC; drawn on top of the row, the row itself stays as it is */
      const row = F.row; if (getComputedStyle(row).position === 'static') row.style.position = 'relative';
      row.style.paddingBottom = '24px';
      const o0 = row.getBoundingClientRect(), bl = row.clientLeft, bt = row.clientTop, layer = mk('div', 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;font-family:inherit;line-height:1', []);
      on.forEach(function (o) {
        const r = o.box, b = o === best, w = Math.max(r.right - r.left + 18, b ? 86 : 0), cx = (r.left + r.right) / 2 - o0.left - bl, top = r.top - o0.top - bt - 7, hh = r.bottom - r.top + 14;
        if (b) layer.appendChild(el('div', { style: 'position:absolute;box-sizing:border-box;left:' + (cx - w / 2).toFixed(1) + 'px;top:' + top.toFixed(1) + 'px;width:' + w.toFixed(1) + 'px;height:' + hh.toFixed(1) + 'px;border:1.5px solid #3e8683;border-radius:' + (hh / 2).toFixed(1) + 'px;background:rgba(62,134,131,.07)' }, [el('span', { style: 'position:absolute;left:50%;top:-8px;transform:translateX(-50%);background:#fff;border-radius:7px;color:#3e8683;font-size:10px;line-height:10px;font-weight:600;letter-spacing:.3px;padding:2px 7px;white-space:nowrap', text: 'cheapest' })]));
        if (o.cur !== 'HRC') layer.appendChild(el('span', { style: 'position:absolute;left:' + cx.toFixed(1) + 'px;top:' + (top + hh + 5).toFixed(1) + 'px;transform:translateX(-50%);white-space:nowrap;font-size:11.5px;color:' + (b ? '#3e8683;font-weight:600' : '#8a9896'), text: '\u2248 ' + about(o.h) }));
      });
      row.appendChild(layer);
    }
  }
  /* ---------- Currency Exchange: opening the page updates the exchange rate ----------
   * Taken is the price in the block "Sell" (HRC per DP / FT / WT) as the page fills it in: it must be the lowest price of the list "Sell orders", so a number typed by the player is never saved. */
  function saveRate(cur, v) {
    const k = 'hrc' + cur; if (!(v > 0) || Number(S[k]) === v) return;
    store.get([KEY_SETTINGS], function (x) { const st = P.normalizeStore((x && x[KEY_SETTINGS]) || rawStore); st.global[k] = v; store.set({ [KEY_SETTINGS]: st }); });      // the listener applies it on this page
  }
  function syncRates() {      // the rates may have been updated in another tab, or the shared rates are newer
    const nw = window.__hrpcRateShared ? window.__hrpcRateShared() : {}; Object.keys(nw).forEach(function (c) { window.__hrpcRateSeen(c, nw[c].t); saveRate(c, nw[c].v); });
    store.get([KEY_SETTINGS], function (x) {
      const g = ((x && x[KEY_SETTINGS]) || {}).global; if (!g) return;
      const df = P.GLOBAL_KEYS.filter(function (k) { return Number(g[k]) > 0 && Number(g[k]) !== Number(S[k]); }); if (!df.length) return;
      const st = P.normalizeStore(rawStore); df.forEach(function (k) { st.global[k] = g[k]; });
      rawStore = st; const b = curBreed; curBreed = '\u0000'; applyBreed(b); renderAll();
    });
  }
  let rateLast = { k: '', t: 0, first: true };
  function rateTick() {
    if (!/\/cur/i.test(location.pathname)) return;
    let head = null, ask = null; const lbs = [];
    deepEach(document, function (e) {
      if (!e.firstChild || /^(SCRIPT|STYLE|OPTION)$/.test(e.tagName)) return; const t = ownText(e); if (!t) return;
      if (/^HRC per\s*(DP|FT|WT)\s*:?$/i.test(t)) lbs.push({ e: e, cur: t.match(/(DP|FT|WT)\s*:?$/i)[1].toUpperCase() });
      else if (/^sell$/i.test(t) && !head && !/^(BUTTON|A)$/.test(e.tagName)) head = e; else if (/^Asking price/i.test(t) && !ask) ask = e;
    });
    let hit = null;
    lbs.forEach(function (l) {      // the label in the block "You want to sell"
      let n = l.e; for (let k = 0; k < 12 && n; k++, n = n.parentElement) { const t = n.textContent; if (/You want to purchase/i.test(t)) return; if (/You want to sell/i.test(t)) { hit = l; return; } }
    });
    if (!hit || !ask) return;
    let n = hit.e, f = null; for (let k = 0; k < 4 && n && !f; k++, n = n.parentElement) { const q = n.querySelectorAll('input'); if (q.length === 1) f = q[0]; else if (q.length) break; }
    if (!f) return;
    const nr = function (t) { t = String(t).trim(); return /^\d[\d .,\u00a0]*$/.test(t) ? Number(t.replace(/\D/g, '')) : 0; }, v = nr(f.value);
    let low = 0; n = ask; for (let k = 0; k < 8 && n && !low; k++, n = n.parentElement) { if (/Bidding price/i.test(n.textContent)) break; const td = Array.prototype.filter.call(n.querySelectorAll('td'), function (d) { return nr(d.textContent) > 0; }); if (td.length) low = nr(td[0].textContent); }
    if (!v || v !== low) return;
    const k = hit.cur + v, now = Date.now();
    if (!rateLast.first && rateLast.k !== k) { rateLast.k = k; rateLast.t = now; setTimeout(scheduleTick, 1000); return; }      // the market was changed: wait until label and price belong together
    if (!rateLast.first && now - rateLast.t < 900) { setTimeout(scheduleTick, 1000); return; }
    if (rateLast.first) rateLast = { k: k, t: 0, first: false };
    if (window.__hrpcRateReport) window.__hrpcRateReport(hit.cur, v);
    if (window.__hrpcRateAuto && !window.__hrpcRateAuto()) return;      // switched off in the Settings: the own rates stay
    if (window.__hrpcRateSeen) window.__hrpcRateSeen(hit.cur, now);
    saveRate(hit.cur, v);
    const old = document.querySelector('[data-hrpc-rate]'); if (old && old.getAttribute('data-hrpc-rate') === k) return; if (old) old.remove(); if (!head) return;
    const tg = el('span', { style: 'display:inline-block;vertical-align:middle;white-space:nowrap;margin-left:10px;padding:0 9px;border:1.5px solid #3e8683;border-radius:10px;background:rgba(62,134,131,.07);color:#3e8683;font:600 11.5px/16px Roboto,Arial,sans-serif;text-transform:none;letter-spacing:0', text: '1 ' + hit.cur + ' = ' + v.toLocaleString('en-US') + ' HRC saved' }); tg.setAttribute('data-hrpc-rate', k); tg.title = 'HR Price Calculator: exchange rate updated'; head.appendChild(tg);
  }
  function saleTick() {
    try { rateTick(); } catch (e) { /* ignore */ }
    try { payTick(); } catch (e) { /* ignore */ }
    if (saleBusy) return;
    const old = document.getElementById('hrpc-sale'), drop = function () { if (old) old.remove(); };
    if (uiPref.hidePrices) return drop();
    const lb = saleLabels(), a = lb['accept buyout'] || lb['accept offers'], z = lb['duration']; if (!a || !z) return studTick(drop);
    let row = lb['trade is private'] || lb['accept offers'] || a; while (row.parentElement && !row.parentElement.contains(z)) row = row.parentElement; if (!row.parentElement) return drop();
    const ids = saleHorse();
    store.get([KEY_PRICES], function (x) {
      const p = ids.length === 1 ? ((x && x[KEY_PRICES]) || {})[ids[0]] : null, key = ids.join(',') + '|' + (p ? p.sb + '|' + p.bo + '|' + p.t : '');
      let h = document.getElementById('hrpc-sale'); if (h && h.isConnected && h.dataset.k === key) return; if (h) h.remove();
      h = document.createElement('div'); h.id = 'hrpc-sale'; h.dataset.k = key; h.style.cssText = 'display:block;clear:both;width:100%;flex:0 0 100%;grid-column:1/-1;box-sizing:border-box;margin:0 0 20px';
      const r = h.attachShadow({ mode: 'open' }), css = el('style', { text: SALE_CSS });
      const msg = el('div', { class: 'm' }), box = el('div', { class: 'b' }, [el('div', { class: 't', text: 'HR Price Calculator' })]);
      if (p) {
        const btn = el('button', { type: 'button', text: 'Fill in these prices' }), days = (Date.now() - p.t) / 864e5;
        const say = function (t, bad) { msg.textContent = t; msg.className = 'm' + (bad ? ' bad' : ''); };
        btn.addEventListener('click', async function () {
          saleBusy = true; btn.disabled = true; say('');
          const bad = [];
          try {
            if (!await saleOn('accept offers')) bad.push('switch on \u201cAccept offers\u201d');
            if (!await saleOn('accept buyout')) bad.push('switch on \u201cAccept buyout\u201d');
            if (!await salePut('offer price', p.sb)) bad.push('enter the offer price');
            if (!await salePut('buyout price', p.bo)) bad.push('enter the buyout price');
          } catch (e) { bad.push('check all fields'); }
          say(bad.length ? 'Not everything worked. Please do this yourself: ' + bad.join(', ') + '.' : 'Filled in. Please check the prices, then create the sale yourself.', bad.length > 0);
          saleBusy = false; btn.disabled = false;
        });
        box.appendChild(el('div', { class: 'r' }, [el('span', null, [document.createTextNode('SB '), el('b', { text: Number(p.sb).toLocaleString('en-US') })]), el('span', null, [document.createTextNode('BO '), el('b', { text: Number(p.bo).toLocaleString('en-US') })]), btn]));
        if (days >= 1) say(priceDate(p.t));
      } else box.appendChild(el('div', { class: 'm', text: ids.length > 1 ? 'More than one horse on this page, so no prices are offered.' : 'No prices for this horse yet. Open its page once, then come back.' }));
      box.appendChild(msg); r.appendChild(css); r.appendChild(box);
      row.parentElement.insertBefore(h, row);
      if (window.__hrpcDbg && !saleTick.said) { saleTick.said = 1; window.__hrpcDbg('TEST sale form | horse: ' + (ids.slice(0, 4).join(', ') || 'none') + ' | page: ' + location.host + location.pathname.replace(/\d+/g, 'N').slice(0, 50) + '\nfields: ' + SALE.map(function (n) { const c = saleField(lb, n, 'input,select,[role=switch]'); return n + '=' + (c ? c.tagName.toLowerCase() + (c.type ? ':' + c.type : '') + (seen(c) ? '' : '(hidden)') : '-'); }).join(', '), 25000); }
    });
  }
  /* test version only: how the page builds the block "Pregnancy" when no sire was found */
  function sireDbg() {
    const out = [], seen = {}; const t = pageText();
    const re = /Pregnancy|\bSire\b/g; let m; while ((m = re.exec(t)) && out.length < 4) { const x = t.slice(Math.max(0, m.index - 10), m.index + 130).replace(/\n+/g, ' / ').replace(/\s+/g, ' '); if (!/Covering success/.test(x)) { out.push('"' + x + '"'); re.lastIndex = m.index + 130; } }
    deepEach(document, function (e) {
      if (out.length > 9 || !Array.prototype.some.call(e.childNodes, function (n) { return n.nodeType === 3 && /\bSire\b/i.test(n.nodeValue); })) return;
      let n = e; const o = []; for (let k = 0; k < 5 && n; k++) { if (n.tagName) o.push(n.tagName.toLowerCase()); n = n.parentNode && n.parentNode.host ? n.parentNode.host : n.parentNode; }
      const par = e.parentElement, a = (par || e).querySelectorAll('a'); const x = o.join('<') + ' links: ' + Array.prototype.map.call(a, function (y) { return (y.getAttribute('href') || '').slice(0, 40); }).slice(0, 3).join(', ');
      if (!seen[x]) { seen[x] = 1; out.push(x); }
    });
    return out.length ? '\nSIRE NOT FOUND, page says:\n' + out.join('\n') : '';
  }
  /* test version only: what was recognised */
  function foalDbg(id, lv) {
    const r = horses[id] || {}, n = function (x) { return x ? (horses[x] && horses[x].auto.name ? horses[x].auto.name + ' (' + x + ')' : x + ' (page not opened yet)') : '-'; };
    if (!lv.pregnant && !lv.foal && !foalDbg.last) return;
    const tx = 'TEST  Pregnant: ' + (lv.pregnant ? 'Yes' + (r.preg && r.preg.s ? ' (' + r.preg.s + ')' : '') + (r.preg && r.preg.sex ? ', unborn ' + r.preg.sex : '') : 'No') + (lv.pregnant ? '\nSire: ' + (lv.sireId ? n(lv.sireId) : lv.sireConf || 'open the Info tab once') + (lv.sireId ? '' : sireDbg()) : '') + '\nFoal at foot: ' + (lv.foal ? n(r.foalId) : 'No');
    if (foalDbg.last === id + tx) return; foalDbg.last = id + tx; window.__hrpcDbg(tx, lv.pregnant && !lv.sireId ? 60000 : 12000);
  }
  function tick() {
    try { syncRates(); } catch (e) { /* ignore */ }
    let text = '', p = { hasData: false, disc: [] };
    try { if (!/^\/horses?\/\d+/i.test(location.pathname) || document.getElementById('hrpc-sale') || /^v2\./.test(location.host)) saleTick(); } catch (e) { /* ignore */ }
    if (!/\/horses?\/\d+/i.test(location.pathname)) { setVisible(false); return; }   // market and overview pages: no pill, no panel
    try {
      text = pageText();
      p = X.parseHorseText(text);
      const st = X.parseStatsText(text);
      const cmap = X.parseColourText(text, S.genes.map(function (g) { return g.symbol; }));
      if (!p.hasData && (st.confHigh !== null || st.showMax !== null || cmap)) { const sid = horseId(); if (horses[sid] && horses[sid].auto.gp != null) p.hasData = true; }
      lastDebug = { text: text, p: p, err: '' };
      if (!p.hasData) {
        if (reservedAt && Date.now() - reservedAt > 4000) unreserve();
        setVisible(true);
        setFab('HRPC: no horse data');
        ui.title.textContent = 'HR Price Calculator';
        ui.result.textContent = 'No horse data found on this page (the GP / conformation line is missing). Open a horse page, tab Info or Stats. If HRToolkit shows its line but this stays empty, copy the debug info below and send it.';
        return;
      }
      const id = horseId();
      let rec = horses[id], isNew = false;
      if (!rec) { rec = horses[id] = newRecord(id); isNew = true; }
      if (cleanMap[id] && !rec.manual.cleanLines) rec.manual.cleanLines = true;

      const before = JSON.stringify(rec.auto);
      mergeAuto(rec, p);
      applyStats(rec, st, p);
      applyColour(rec, cmap);
      const nm = readHeading() || nameFromUrl(); if (nm) rec.auto.name = nm;
      applyBreed(rec.manual.breed || rec.auto.breed);
      const retiredNow = isRetired(p, text);
      raiseTops(rec, retiredNow);
      if (retiredNow) bookRetire(rec); else bookCollect(rec);
      bookMergeShared();
      if (!rec.auto.sex) {
        const sx = detectSexDom();
        if (sx) rec.auto.sex = sx; else if (p.pregnant || heroPills().some(function (x) { return x === 'Pregnant' || x === 'Covered'; })) rec.auto.sex = 'Mare';
      }
      const lv = live[id] || (live[id] = rec.preg ? { pregnant: true, sireId: rec.preg.sireId || null, sireConf: rec.preg.sireConf || null } : {}); if (rec.foalId) lv.foal = true;
      const c1 = curId && curId !== id ? false : readPregnancy(rec, lv, p, text), c2 = curId && curId !== id ? false : readFoal(rec, lv), pregChanged = c1 || c2;      // right after a change of the horse the page can still show the old one: read with the next tick

      const idChanged = id !== curId;
      curId = id; cmpSync(id);
      if (isNew || idChanged || pregChanged || before !== JSON.stringify(rec.auto)) { rec.updated = Date.now(); scheduleSave(); }
      setVisible(true);
      if (idChanged || pregChanged) renderForm();
      renderResult();
      if (window.__hrpcDbg) foalDbg(id, lv);
      unreserve(); setTimeout(rememberBarH, 500);
    } catch (e) {
      try {
        unreserve();
        setVisible(true);
        setFab('HRPC error');
        lastDebug = { text: text, p: p, err: e && (e.stack || e.message || String(e)) };
        renderDebug();
      } catch (e2) { /* ignore */ }
    }
  }

  /* ---------- UI ---------- */
  /* ---------- design styles (selectable in the footer) ---------- */
  const SERIF = "Georgia,'Times New Roman',serif", SANS = "Roboto,'Segoe UI',Arial,sans-serif", DISPLAY = "'Arial Black','Helvetica Neue',Arial,sans-serif";
  const KNIT = "Rockwell,'Roboto Slab',Cambria,Georgia,serif";
  const STITCH = function (c) { return 'repeating-linear-gradient(90deg,' + c + ' 0 6px,#f3ead8 6px 9px,#2a2f4a 9px 15px,#f3ead8 15px 18px)'; };
  const TIERS = ['top', 'high', 'mid', 'base'];
  const waveBg = function (hex) { return 'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%276%27%3E%3Cpath d=%27M-6 3 Q-3 0 0 3 T6 3 T12 3 T18 3%27 fill=%27none%27 stroke=%27%23' + hex + '%27 stroke-width=%271.3%27 stroke-linecap=%27round%27/%3E%3C/svg%3E") repeat-x left bottom/12px 6px'; };
  const WAVE = 'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2770%27 height=%277%27%3E%3Cpath d=%27M0 4 Q9 0 18 4 T36 4 T54 4 T72 4%27 fill=%27none%27 stroke=%27%23d2a96a%27 stroke-width=%272%27/%3E%3C/svg%3E")';
  const THEMES = [['classic', 'Classic'], ['boho', 'Boho Waves'], ['pop', 'Sticker pop'], ['banner', 'Banner'], ['night', 'Night stable'], ['line', 'Clean line'], ['terrazzo', 'Terrazzo'], ['editorial', 'Editorial'], ['knit', 'Nordic Knit']];
  /* settings page (overlay with an iframe): tokens per style, the shim reads them through window.__hrpcOptTheme */
  const OPT = {
    boho: { bg: '#f8f2e6', ink: '#26403f', sub: '#8a7f69', bar: '#cb775f', barInk: '#fff8ee', xbg: '#fff8ee', xink: '#a4513d',
      css: ['body{font-family:' + SANS + '}h1{font:italic 600 20px ' + SERIF + ';color:#1e3c3e}h2{font:italic 600 16px ' + SERIF + ';color:#266874}',
        '.tabs{background:#f8f2e6;border-bottom:1.5px dotted #d9cfb8}.tab{background:none;color:#7a7160;border:0;border-radius:99px}.tab.on{background:#cb775f;color:#fff8ee}',
        '.card{background:#fffaf0;border:1.5px dotted #d9cfb8;border-radius:18px}.row{border-bottom:1.5px dotted #e6dcc4}.fam-row{background:#fffaf0;border:1.5px dotted #d9cfb8;border-radius:14px}.fam-row.root{background:#efe4cc}.chip{background:#efe4cc}',
        '.row input,.row select,td input,textarea,.fam-row input,select{background:#fffaf0;border:1.5px solid #dccfb3;border-radius:14px}',
        'button{background:#3e8683;color:#fff;border:0;border-radius:99px}button.sec{background:none;color:#3e8683;border:1.5px solid #3e8683}#msg{color:#cb775f}#bar{background:#f8f2e6;border-top:1.5px dotted #d9cfb8}#resetBox{background:#fffaf0;border:1.5px dotted #d9cfb8;border-radius:14px}'].join('') },
    pop: { bg: '#fffdf7', ink: '#1e3c3e', sub: '#5b6866', bar: '#1e3c3e', barInk: '#f1dd9f', xbg: '#f1dd9f', xink: '#1e3c3e',
      css: ['h1{font:900 19px ' + DISPLAY + '}h2{display:inline-block;background:#cb775f;color:#fff;font:900 12px ' + DISPLAY + ';padding:3px 12px;border-radius:99px;transform:rotate(-1.5deg)}',
        '.tabs{background:#fffdf7;border-bottom:2.5px solid #1e3c3e;gap:6px;padding-bottom:6px}.tab{background:#f1dd9f;color:#1e3c3e;border:2px solid #1e3c3e;border-radius:99px;font-weight:700}.tab.on{background:#cb775f;color:#fff}',
        '.card{background:#fff;border:2px solid #1e3c3e;border-radius:14px;box-shadow:4px 4px 0 #d2a96a}.row{border-bottom:1px solid #eee3c4}.fam-row{border:2px solid #1e3c3e;border-radius:10px}.fam-row.root{background:#bfdcdb;border-color:#1e3c3e}.chip{background:#f1dd9f;border:1.5px solid #1e3c3e}',
        '.row input,.row select,td input,textarea,.fam-row input,select{border:2px solid #1e3c3e;border-radius:10px}',
        'button{background:#cb775f;color:#fff;border:2px solid #1e3c3e;border-radius:99px;font-weight:700;box-shadow:2px 2px 0 #1e3c3e}button.sec{background:#fff;color:#1e3c3e}#msg{color:#cb775f}#bar{background:#f1dd9f;border-top:2.5px solid #1e3c3e}#resetBox{background:#fff;border:2px solid #1e3c3e;border-radius:14px}'].join('') },
    banner: { bg: '#fbf8f0', ink: '#1e3c3e', sub: '#7a8786', bar: '#1e3c3e', barInk: '#f6ecd2', xbg: '#d2a96a', xink: '#1e3c3e',
      css: ['h1{font:600 20px ' + SERIF + '}h2{font:600 16px ' + SERIF + ';color:#3e8683;border-bottom:1px solid #d2a96a;padding-bottom:3px}',
        '.tabs{background:#fbf8f0;border-bottom:2px solid #d2a96a;padding-top:6px}.tab{background:none;color:#7a8786;border:0;border-radius:10px 10px 0 0}.tab.on{background:#3e8683;color:#fff}',
        '.card{background:#fff;border:1px solid #e4dcc7;border-radius:12px}.row{border-bottom:1px solid #efe9d8}.fam-row{border:1px solid #e4dcc7}.fam-row.root{background:#f3ecd9}.chip{background:#f3ecd9}',
        '.row input,.row select,td input,textarea,.fam-row input,select{border:1.5px solid #d9d2bd;border-radius:8px}',
        'button{background:#1e3c3e;color:#f6ecd2;border:0;border-radius:8px}button.sec{background:#fff;color:#1e3c3e;border:1px solid #1e3c3e}#msg{color:#3e8683}#bar{background:#fbf8f0;border-top:2px solid #d2a96a}#resetBox{background:#fff;border:1px solid #e4dcc7}'].join('') },
    night: { bg: '#12292b', ink: '#efe6d3', sub: '#8fb2af', bar: '#0e2022', barInk: '#f1dd9f', xbg: '#3e8683', xink: '#fff',
      css: ['h1{color:#f1dd9f}h2{color:#9db89a}',
        '.tabs{background:#12292b;border-bottom:1px solid #24474a}.tab{background:none;color:#7fa7a4;border:0;border-radius:12px}.tab.on{background:#3e8683;color:#fff}',
        '.card{background:#0e2022;border:1px solid #24474a;border-radius:14px}.row{border-bottom:1px solid #1d3d40}.fam-row{background:#0e2022;border:1px solid #24474a}.fam-row.root{background:#17383b;border-color:#2c5558}.chip{background:#1d3f42;color:#efe6d3}',
        'th,td,label,summary,.count,.tag{color:#efe6d3}td input,.row input,.row select,textarea,.fam-row input,select{background:#0e2022;color:#efe6d3;border:1px solid #2c5558;border-radius:12px}details{color:#efe6d3}',
        'button{background:#3e8683;color:#fff;border:0;border-radius:12px}button.sec{background:none;color:#9fd3cf;border:1px solid #3e8683}#msg{color:#e48b6f}#bar{background:#12292b;border-top:1px solid #24474a}#resetBox{background:#0e2022;border:1px solid #24474a;color:#efe6d3}'].join('') },
    line: { bg: '#f6f7f6', ink: '#1d2e2e', sub: '#8b9695', bar: '#ffffff', barInk: '#1d2e2e', xbg: '#3e8683', xink: '#fff',
      css: ['h1{font-size:17px;font-weight:600}h2{font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#3e8683;margin-top:22px}',
        '.tabs{background:#f6f7f6;border-bottom:1px solid #e3e6e3}.tab{background:none;color:#8b9695;border:0;border-bottom:2px solid transparent;border-radius:0;font-weight:500}.tab.on{background:none;color:#1d2e2e;font-weight:700;border-bottom-color:#3e8683}',
        '.card{background:#fff;border:1px solid #e3e6e3;border-radius:8px}.row{border-bottom:1px solid #edf0ed}.fam-row{border:1px solid #e3e6e3}.fam-row.root{background:#f0f3f2}.chip{background:#edf0ed}',
        '.row input,.row select,td input,textarea,.fam-row input,select{background:#fafbfa;border:1px solid #d9dedb;border-radius:8px}',
        'button{background:#3e8683;color:#fff;border:0;border-radius:8px}button.sec{background:#fff;color:#3e8683;border:1px solid #3e8683}#msg{color:#3e8683}#bar{background:#f6f7f6;border-top:1px solid #e3e6e3}#resetBox{background:#fff;border:1px solid #e3e6e3}'].join('') },
    terrazzo: { bg: '#f8efd9', ink: '#1e3c3e', sub: '#8a7a5c', bar: '#1e3c3e', barInk: '#f8efd9', xbg: '#f1dd9f', xink: '#1e3c3e',
      css: ['h1{font:900 19px ' + DISPLAY + '}h2{font:900 14px ' + DISPLAY + ';color:#1e3c3e}h2:before{content:"";display:inline-block;width:10px;height:10px;border-radius:50%;background:#cb775f;margin-right:8px}',
        '.tabs{background:#f8efd9;border-bottom:2px dotted #d9c9a3}.tab{background:none;color:#7a6f58;border:0;border-radius:10px;font-weight:700}.tab.on{background:#1e3c3e;color:#f8efd9}',
        '.card{background:#fffaf0;border:2px dotted #d9c9a3;border-radius:16px}.row{border-bottom:2px dotted #eadfc2}.fam-row{background:#fffaf0;border:2px dotted #d9c9a3;border-radius:12px}.fam-row.root{background:#f1dd9f}.chip{background:#f1c9b8}',
        '.row input,.row select,td input,textarea,.fam-row input,select{background:#fffaf0;border:2px solid #d9c9a3;border-radius:12px}',
        'button{background:#1e3c3e;color:#f8efd9;border:0;border-radius:99px}button.sec{background:none;color:#1e3c3e;border:2px solid #1e3c3e}#msg{color:#cb775f}#bar{background:#f8efd9;border-top:2px dotted #d9c9a3}#resetBox{background:#fffaf0;border:2px dotted #d9c9a3;border-radius:12px}'].join('') },
    knit: { bg: '#f8f1e2', ink: '#2a2f4a', sub: '#9a4a45', bar: '#f3ead8', barInk: '#2a2f4a', xbg: '#2a2f4a', xink: '#f3ead8',
      css: ['body{font-family:' + KNIT + '}h1{font:700 20px ' + KNIT + ';color:#2a2f4a;border-bottom:2px dashed #b3262e;padding-bottom:6px}h2{font:700 16px ' + KNIT + ';color:#b3262e}',
        '.tabs{background:#f8f1e2;border-bottom:1.5px dashed #2a2f4a}.tab{background:none;color:#6b5f55;border:0;border-radius:4px}.tab.on{background:#b3262e;color:#f8f1e2}',
        '.card{background:#f3ead8;border:1.5px dashed #2a2f4a;border-radius:8px}.row{border-bottom:1.5px dashed #d9cdb4}.fam-row{background:#f3ead8;border:1.5px dashed #2a2f4a;border-radius:6px}.fam-row.root{background:#e9dcb9}.chip{background:#e9dcb9}',
        '.row input,.row select,td input,textarea,.fam-row input,select{background:#fffaf0;border:1.5px dashed #2a2f4a;border-radius:6px;font-family:' + KNIT + '}',
        'button{background:#2a2f4a;color:#f3ead8;border:0;border-radius:4px;font-family:' + KNIT + '}button.sec{background:none;color:#2a2f4a;border:1.5px dashed #2a2f4a}#msg{color:#b3262e}#bar{background:#f3ead8;border-top:1.5px dashed #2a2f4a}#resetBox{background:#f3ead8;border:1.5px dashed #2a2f4a;border-radius:6px}'].join('') },
    editorial: { bg: '#faf6ea', ink: '#1e3c3e', sub: '#6d7a76', bar: '#faf6ea', barInk: '#1e3c3e', xbg: '#1e3c3e', xink: '#faf6ea',
      css: ['h1{font:700 20px ' + SERIF + ';border-bottom:3px double #1e3c3e;padding-bottom:6px}h2{font:700 16px ' + SERIF + ';border-bottom:1px solid #1e3c3e;padding-bottom:2px;color:#1e3c3e}',
        '.tabs{background:#faf6ea;border-bottom:1px solid #d9d2bd}.tab{background:none;color:#8a8470;border:0;border-bottom:2px solid transparent;border-radius:0;text-transform:uppercase;letter-spacing:.06em;font-size:12px;font-weight:700}.tab.on{background:none;color:#1e3c3e;border-bottom-color:#cb775f}',
        '.card{background:transparent;border:0;border-bottom:1px solid #d9d2bd;border-radius:0}.row{border-bottom:1px solid #e6dfca}.fam-row{background:transparent;border:0;border-bottom:1px solid #d9d2bd;border-radius:0}.fam-row.root{background:#f1ead3}.chip{background:#efe8d0}',
        '.row input,.row select,td input,textarea,.fam-row input,select{background:transparent;border:0;border-bottom:1px solid #1e3c3e;border-radius:0}textarea{border:1px solid #1e3c3e}',
        'button{background:#1e3c3e;color:#faf6ea;border:0;border-radius:2px}button.sec{background:none;color:#1e3c3e;border:1px solid #1e3c3e}#msg{color:#a4513d}#bar{background:#faf6ea;border-top:3px double #1e3c3e}#resetBox{background:#faf6ea;border:1px solid #1e3c3e;border-radius:0}'].join('') }
  };
  const OPT_SPACE = '.card{padding:14px 16px;margin-bottom:8px}.row{padding:10px 0}.row input,.row select{padding:8px}h1{margin:12px 0 18px}h2{margin:32px 0 12px}.tabs{gap:6px;padding:6px 0 8px;margin-bottom:18px}.tab{padding:10px 14px}.fam-row{padding:10px;margin:8px 0}.fam-note{margin:6px 0 14px;line-height:1.5}th,td{padding:7px 5px}td input{padding:7px}button{margin:12px 8px 0 0;padding:10px 16px}button.mini{padding:6px 10px;margin:0}#bar{padding:12px 0}textarea{padding:10px;min-height:110px}.fam-top{margin:12px 0}details{margin-top:16px}.row .note{margin-top:4px}';
  window.__hrpcOptTheme = function () {
    const t = OPT[theme]; if (!t) return null;
    const pre = function (c) { return c.replace(/(^|\})([^{}@]+)\{/g, function (m, a, sel) { return a + sel.split(',').map(function (x) { return 'html.th-' + theme + ' ' + x.trim(); }).join(',') + '{'; }); };
    const css = 'html.th-' + theme + ',html.th-' + theme + ' body{background:' + t.bg + ';color:' + t.ink + '}' + pre('.row .note,.fam-note,.tag,.fam-top .count{color:' + t.sub + '}' + t.css + OPT_SPACE);
    return { id: theme, tok: { bg: t.bg, bar: t.bar, barInk: t.barInk, xbg: t.xbg, xink: t.xink }, css: css };
  };
  const TH = function (id, rules) { return rules.join('').replace(/\$P/g, '#panel.th-' + id).replace(/\$F/g, '#fab.th-' + id); };
  const tierBg = function (c) { return '$F[data-tier="top"]{background:' + c[0] + '!important}$F[data-tier="high"]{background:' + c[1] + '!important}$F[data-tier="mid"]{background:' + c[2] + '!important}$F[data-tier="base"]{background:' + c[3] + '!important}'; };
  const tierInk = function (c) { return '$F[data-tier="top"] .hb .sm.hl span{color:' + c[0] + '}$F[data-tier="high"] .hb .sm.hl span{color:' + c[1] + '}$F[data-tier="mid"] .hb .sm.hl span{color:' + c[2] + '}$F[data-tier="base"] .hb .sm.hl span{color:' + c[3] + '}'; };
  const MAN = function (bg, bd) { return '$P .row input.man,$P .row select.man{background:' + bg + ';border-color:' + bd + '}'; };
  /* rating gauge: colours per style through --g0 ... --g4 (poor ... very good), --gn needle, --gt text on the segments */
  const GAUGE_CSS = [
    '.gz{margin:14px 0 4px;--g0:#b9503f;--g1:#d98c5f;--g2:#d9c36a;--g3:#7fae8f;--g4:#3f8590;--gn:#1e3c3e;--gt:#fff}',
    '.gzc{font-size:13px;margin:4px 0 2px;color:#5b6b6a}.gzc b{color:inherit}',
    '.gsvg{width:100%;max-width:300px;display:block;margin:0 auto}.gsvg .s0{fill:var(--g0)}.gsvg .s1{fill:var(--g1)}.gsvg .s2{fill:var(--g2)}.gsvg .s3{fill:var(--g3)}.gsvg .s4{fill:var(--g4)}.gsvg .nd{fill:var(--gn)}.gsvg .gt{fill:var(--gt);font-weight:700}',
    '.gzm{text-align:center;margin-top:-6px}.gzm b{display:block;font-size:18px;line-height:1.15}.gzm span{font-size:12px;opacity:.75}',
    '.gzs{display:flex;justify-content:space-around;margin:10px 0 2px;text-align:center}.gzs em{display:block;font-style:normal;font-size:10px;letter-spacing:.08em;text-transform:uppercase;opacity:.65}.gzs b{font-size:15px}',
    '.rv{margin:6px 0 2px}.rv .rr{margin:7px 0}.rv .rh{display:flex;align-items:baseline;gap:6px;font-size:12.5px}.rv .rh .sw{flex:none}.rv .rh b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}.rv .rh em{font-style:normal;font-size:11px;opacity:.7;white-space:nowrap}.rv .rb{display:flex;align-items:center;gap:8px;margin-top:3px}.rv .rt{flex:1;height:9px;border-radius:99px;background:rgba(127,127,127,.22);overflow:hidden}.rv .rt i{display:block;height:100%;border-radius:99px}.rv .rp{min-width:42px;text-align:right;font-size:12.5px;font-weight:700}.rv .rp.na{font-size:11px;font-weight:400;opacity:.7;min-width:0}',
    '.gzn{font-size:11.5px;opacity:.7;margin:8px 0 2px;line-height:1.4}.gzn button{margin-left:6px;font-size:11px;padding:2px 8px}',
    TH('boho', ['$P .gz{--g0:#c98068;--g1:#d9a27a;--g2:#dcc684;--g3:#9db89f;--g4:#6f9f95;--gn:#26403f}']),
    TH('pop', ['$P .gz{--g0:#e8634a;--g1:#f2a541;--g2:#f1dd9f;--g3:#7bbf8e;--g4:#4aa3b8;--gn:#1e3c3e}$P .gsvg .gt{fill:#1e3c3e}']),
    TH('banner', ['$P .gz{--g0:#8f3326;--g1:#c0654d;--g2:#d2a96a;--g3:#4f8f86;--g4:#266874;--gn:#1e3c3e}']),
    TH('night', ['$P .gz{--g0:#8f3326;--g1:#b5673f;--g2:#9a8a3a;--g3:#3f7f6a;--g4:#2a6d86;--gn:#efe6d3}$P .gzc{color:#a9b8b5}']),
    TH('line', ['$P .gz{--g0:#c4584a;--g1:#d79a6b;--g2:#d9cf86;--g3:#8fb7ae;--g4:#3e7f8c;--gn:#1e3c3e}$P .gsvg .gt{fill:#1e3c3e}']),
    TH('terrazzo', ['$P .gz{--g0:#e9a58f;--g1:#f1c9a3;--g2:#e3d083;--g3:#9ec3bd;--g4:#7fb2c4;--gn:#1e3c3e}$P .gsvg .gt{fill:#1e3c3e}']),
    TH('editorial', ['$P .gz{--g0:#8a2e22;--g1:#b0573f;--g2:#c8a24a;--g3:#5f8f86;--g4:#1d6270;--gn:#1e3c3e}']),
    TH('knit', ['$P .gz{--g0:#b3262e;--g1:#d4883a;--g2:#e9dcb9;--g3:#2f5f8a;--g4:#2a2f4a;--gn:#2a2f4a}$P .gsvg text.gt:nth-of-type(2),$P .gsvg text.gt:nth-of-type(3){fill:#2a2f4a}$P .gzc{color:#9a4a45}'])
  ].join('');
  /* strongest area of the horse: a small dot in front of the heading of that value in the bar (the heading itself stays where it is) */
  const dot = function (c) { return '$F .hb .sm.best b::before{background:' + c + '}'; };
  const BEST_CSS = [
    '#fab .hb .sm.best b{overflow:visible;opacity:1}#fab .hb .sm.best b::before{content:"";display:inline-block;width:4px;height:4px;border-radius:50%;margin:0 3px 0 -7px;vertical-align:middle;position:relative;top:-.5px;background:#f1dd9f}',
    TH('boho', [dot('#3e8683')]), TH('line', [dot('#3e8683')]), TH('terrazzo', [dot('#1e3c3e')]), TH('knit', [dot('#b3262e')])
  ].join('');
  const THEME_CSS = [
    '.lvc{display:none}',
    '#panel:not([class*=th-]) .lvc{display:flex;gap:8px;padding:10px 14px 2px}#panel:not([class*=th-]) .lc{flex:1;display:flex;flex-direction:column;align-items:center;padding:8px 0;border-radius:8px;background:#f2efe6}#panel:not([class*=th-]) .lc em{font-style:normal;font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#6a7775}#panel:not([class*=th-]) .lc b{font-size:16px;font-weight:700;color:#1e3c3e}#panel:not([class*=th-]) .lc u{text-decoration:none;font-size:10px;font-weight:600;color:#3e8683}#panel:not([class*=th-]) .lc.hl{background:#1e3c3e}#panel:not([class*=th-]) .lc.hl em,#panel:not([class*=th-]) .lc.hl u{color:#bfdcdb}#panel:not([class*=th-]) .lc.hl b{color:#fff}',
    '.ft{display:flex;flex-direction:column;gap:6px}.ft1,.ft2{display:flex;align-items:center;gap:8px}.ft1 .tg{white-space:nowrap;gap:5px}.ft1 .ftt{min-width:0}.ft1 .stsel{max-width:92px;min-width:0}@media(max-width:380px){.ft1{gap:6px}.ft1 .trk{width:26px}}.ftl{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.tg{display:inline-flex;align-items:center;gap:7px;cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}.trk{width:30px;height:17px;border-radius:99px;background:rgba(120,135,135,.5);position:relative;flex:none;transition:background .15s}.trk i{position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:left .15s}.tg.on .trk{background:#3e8683}.tg.on .trk i{left:15px}.ftt{margin-left:auto;display:inline-flex;align-items:center;gap:6px}.smk{font-size:9px!important;font-variant:small-caps;letter-spacing:.05em;opacity:.65!important}.hd b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fts{flex:1;min-width:0;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.stsel{flex:none;font-size:11px;padding:2px 4px;margin:0;border:1px solid #b9c7c6;border-radius:5px;background:#fff;color:#1e3c3e;max-width:128px}',
    /* 1 Boho paper */
    TH('boho', [
      '$P{background:#f8f2e6;border:0;border-radius:22px;color:#26403f;box-shadow:0 8px 24px rgba(60,40,20,.28)}$P .top{background:#f8f2e6}',
      '$P .hd{background:none;color:#1e3c3e;padding:14px 16px 4px}$P .hd b{font:italic 600 17px ' + SERIF + ';color:#1e3c3e}$P .x{color:#9a8f7a}',
      '$P .tabs{background:none;border:0;padding:6px 10px 10px;gap:3px}$P .tab{border:0;border-radius:99px;padding:8px 2px;color:#7a7160;background:none}$P .tab.on{background:#cb775f;color:#fff8ee}$P .tab.help{color:#cb775f}$P .tab.help.on{background:#3e8683;color:#fff}',
      '$P .res{background:none;border:0;padding:6px 18px}$P .res .r{border-bottom:1.5px dotted #d9cfb8;padding-bottom:4px}$P .res .r>span:first-child{text-transform:uppercase;letter-spacing:.1em;font-size:11px;color:#8a7f69}$P .res .big{font:600 17px ' + SERIF + ';color:#1e3c3e}$P .res .sub{color:#8a7f69}',
      '$P .sec,$P .sec.big{font:italic 600 15px ' + SERIF + ';color:#266874;border-bottom:0}$P .sec:not(.sub):after{content:"";display:block;width:70px;height:7px;margin-top:3px;background:' + WAVE + '}$P .sec.sub{font:700 12px ' + SANS + ';color:#8a7f69}$P .sec.sub:after{display:none}',
      '$P .hlp h4{font:italic 600 15px ' + SERIF + ';color:#266874;border:0}$P .cin,$P .hint,$P .note{background:none;color:#8a7f69}',
      '$P .row input,$P .row select{border:1.5px solid #dccfb3;border-radius:14px;background:#fffaf0}', MAN('#fdeee3', '#e3a58e'),
      '$P .ch b{background:#cb775f}$P button{border-radius:99px}$P .seg{border-radius:99px}$P .sg.on{background:#cb775f}$P .cat .nm{font-family:' + SERIF + ';font-style:italic}$P .bar{border-radius:99px}',
      '$P .ft{background:#efe6d3;border-top:0;color:#8a7f69}$P .ft a{color:#a4513d}',
      '$P .lvc{display:flex;gap:10px;padding:12px 18px 4px}$P .lc{flex:1;display:flex;flex-direction:column;align-items:center;padding:8px 0;border-radius:40px 40px 14px 14px;background:#efe6d3}$P .lc em{font-style:normal;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#8a7f69}$P .lc b{font:600 16px ' + SERIF + ';color:#1e3c3e}$P .lc u{text-decoration:none;font-size:10px;color:#3e8683;font-weight:700}$P .lc.hl{background:#cb775f}$P .lc.hl em,$P .lc.hl u,$P .lc.hl b{color:#fff4e6}',
      '$F.hbar{border:0;border-radius:0 0 22px 22px;color:#26403f}', tierBg(['#f8f2e6', '#f8f2e6', '#f8f2e6', '#f8f2e6']),
      '$F[data-tier="top"]{box-shadow:inset 0 -3px 0 #b35f48}$F[data-tier="high"]{box-shadow:inset 0 -3px 0 #cb775f}$F[data-tier="mid"]{box-shadow:inset 0 -3px 0 #2f7480}$F[data-tier="base"]{box-shadow:inset 0 -3px 0 #8db4aa}',
      '$F .hb .lt,$F .hb .rt{background:none}$F .hb .mid{border:0;background:none}$F .hb b{color:#8a7f69;opacity:1}$F .hb span{color:#1e3c3e}$F .hb .sm span{font-family:' + SERIF + ';font-weight:600}$F .hb .cards{gap:4px;padding:0 3px}$F .hb .cd{flex:1 1 auto;padding:5px 7px 4px;border-radius:30px 30px 10px 10px;background:#efe6d3}$F .hb .cd span{font-family:' + SERIF + ';font-weight:600}',
      '$F .hb .lt,$F .hb .rt{padding-top:13px}$F .hb .sm span,$F .hb .cd span{line-height:17px}$F .hb .sm span{display:block;width:fit-content;margin:0 auto;font-size:calc(var(--sf,10px) * 1.2)}$F .hb .sm.hl span{font-weight:700;padding-bottom:4px}$F[data-tier="top"] .hb .sm.hl span{color:#a4513d;background:' + waveBg('b35f48') + '}$F[data-tier="high"] .hb .sm.hl span{color:#b5573f;background:' + waveBg('cb775f') + '}$F[data-tier="mid"] .hb .sm.hl span{color:#2f7480;background:' + waveBg('2f7480') + '}$F[data-tier="base"] .hb .sm.hl span{color:#4d7f77;background:' + waveBg('8db4aa') + '}'
    ]),
    /* 2 Sticker pop */
    TH('pop', [
      '$P{background:#fffdf7;border:2.5px solid #1e3c3e;border-radius:20px;box-shadow:6px 6px 0 #d2a96a;color:#1e3c3e}$P .top{background:#fffdf7}',
      '$P .top{background:#1e3c3e}$P .hd{background:none;border-radius:0;padding:11px 14px}$P .hd b{font:900 16px ' + DISPLAY + '}$P .x{color:#d2a96a}',
      '$P .tabs{background:#fffdf7;border:0;padding:10px 8px 6px;gap:3px;flex-wrap:wrap}$P .tab{flex:1 1 auto;border:2px solid #1e3c3e;border-radius:99px;padding:4px 5px;font-size:11px;background:#fff;color:#1e3c3e}',
      '$P .tab:nth-child(2){background:#bcd1bc}$P .tab:nth-child(3){background:#f3c9b8}$P .tab:nth-child(4){background:#f1dd9f}$P .tab:nth-child(5){background:#bfdcdb}$P .tab.on{background:#cb775f;color:#fff;border-color:#1e3c3e;transform:rotate(-2deg)}$P .tab.help{flex:0 0 auto;background:#1e3c3e;color:#f1dd9f}$P .tab.help.on{background:#cb775f;color:#fff}',
      '$P .res{background:none;border:0;padding:6px 12px}$P .res .r{padding:6px 12px;border-radius:12px;margin:6px 0;align-items:center;background:#f1dd9f}$P .res>.r+.r{background:#f3c9b8}$P .res .rw{background:#bfdcdb;border-radius:12px;margin:6px 0}$P .res .rw .r{background:none;margin:0}$P .res .rw .sub{padding:0 12px 6px;margin:0}',
      '$P .res .big{font:900 17px ' + DISPLAY + '}$P .res .r>span:first-child{font-weight:700}',
      '$P .sec,$P .sec.big{display:inline-block;margin:18px 0 6px;padding:3px 12px;background:#cb775f;color:#fff;border:0;border-radius:99px;font:900 12px ' + DISPLAY + ';transform:rotate(-1.5deg)}$P .sec.sub{display:block;background:none;color:#5b6866;font:700 12px ' + SANS + ';transform:none;padding:0;border-radius:0}',
      '$P .hlp h4{display:inline-block;background:#cb775f;color:#fff;border:0;padding:2px 10px;border-radius:99px;transform:rotate(-1deg);font-size:12px}',
      '$P .row input,$P .row select{border:2px solid #1e3c3e;border-radius:10px}', MAN('#fdeee3', '#cb775f'),
      '$P button{border:2px solid #1e3c3e;border-radius:99px;font-weight:700;box-shadow:2px 2px 0 #1e3c3e}$P .ch b{background:#cb775f}$P .sg.on{background:#cb775f}$P .bar{border:1.5px solid #1e3c3e;border-left:0;border-radius:0 8px 8px 0}',
      '$P .ft{background:#f1dd9f;border-top:2.5px solid #1e3c3e;font-weight:700;border-radius:0}',
      '$P .lvc{display:flex;gap:8px;padding:10px 14px 6px}$P .lc{flex:1;display:flex;flex-direction:column;align-items:center;padding:6px 0;border:2px solid #1e3c3e;border-radius:14px;background:#fff;box-shadow:3px 3px 0 #1e3c3e}$P .lc em{font:700 10px ' + SANS + ';font-style:normal;text-transform:uppercase}$P .lc b{font:900 16px ' + DISPLAY + '}$P .lc u{text-decoration:none;font-size:10px;font-weight:700;color:#cb775f}$P .lc.hl{background:#f1dd9f}',
      '$F.hbar{border-top-color:#1e3c3e;border-bottom-color:#1e3c3e}', tierBg(['#ab4a3e', '#cb775f', '#266874', '#1e3c3e']),
      '$F .hb .lt,$F .hb .rt{background:none}$F .hb .cd span{display:inline-block;background:#f1dd9f;color:#1e3c3e;border-radius:99px;padding:1px 9px;box-shadow:2px 2px 0 #1e3c3e;font-family:' + DISPLAY + ';font-weight:900}',
      '$F .hb b{opacity:.9;font-weight:700}$F .hb .sm.hl span{background:none;border-radius:0;padding:0;margin:0;color:#f1dd9f;font-weight:700;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px}'
    ]),
    /* 3 Banner */
    TH('banner', [
      '$P{background:#fbf8f0;border:0;border-radius:16px;box-shadow:0 6px 20px rgba(0,0,0,.3);color:#1e3c3e}$P .top{background:#fbf8f0}',
      '$P .hd{background:#1e3c3e;padding:12px 16px 12px;position:relative;color:#f6ecd2}$P .hd b{font:600 16px ' + SERIF + ';letter-spacing:.04em}$P .x{color:#d2a96a}',
      '$P .tabs{background:none;border-bottom:2px solid #d2a96a;padding:12px 8px 0}$P .tab{border:0;color:#7a8786;padding:9px 2px 8px;background:none}$P .tab.on{background:#3e8683;color:#fff;border-radius:10px 10px 0 0}$P .tab.help{color:#cb775f}$P .tab.help.on{background:#cb775f;color:#fff}',
      '$P .res{background:none;border:0;padding:10px 16px}$P .res .r>span:first-child{text-transform:uppercase;letter-spacing:.1em;font-size:11px;color:#7a8786}$P .res .big{font:600 17px ' + SERIF + '}$P .res .sub{color:#7a8786}',
      '$P .sec,$P .sec.big{display:inline-block;margin:18px 0 6px;padding:3px 16px 3px 12px;background:#3e8683;color:#fff;font:600 13px ' + SERIF + ';letter-spacing:.05em;border:0;clip-path:polygon(0 0,100% 0,calc(100% - 10px) 50%,100% 100%,0 100%)}$P .sec.sub{display:block;background:none;color:#5b6866;font:700 12px ' + SANS + ';padding:0;clip-path:none;letter-spacing:0}',
      '$P .hlp h4{font:600 15px ' + SERIF + ';color:#3e8683}$P .row input,$P .row select{border:1.5px solid #d9d2bd;border-radius:8px}', MAN('#fbe9dc', '#ebb29f'),
      '$P .ch b{background:#3e8683}$P .sg.on{background:#3e8683}',
      '$P .ft{background:#fbf8f0;border-top:2px solid #d2a96a;color:#7a8786}',
      '$F.hbar{border:0;border-bottom:3px solid #d2a96a}$F .hb .cd b{background:#d2a96a;color:#1e3c3e;opacity:1;font-weight:700;height:13px;line-height:11px;padding:0 6px 4px;margin:0 2px 3px;clip-path:polygon(0 0,100% 0,100% 100%,50% calc(100% - 3px),0 100%)}$F .hb .mid{padding-top:0}$F .hb .cd{padding:0 5px}$F .hb .cards{gap:2px}', tierBg(['#8f3326', '#c0654d', '#266874', '#1e3c3e']),
      '$F .hb .lt,$F .hb .rt{background:none}$F .hb .cd span{font-family:' + SERIF + ';font-weight:600}$F .hb b{opacity:.8}$F .hb .sm.hl span{background:none;border-radius:0;padding:0;margin:0;color:#f1dd9f;font-weight:700;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px}',
      /* level cards as rosettes (first mockup) */
      '$P .lvc{display:flex;justify-content:space-around;padding:12px 16px 2px}$P .lc{flex:none;width:92px;display:flex;flex-direction:column;align-items:center}$P .lc b{order:0;display:flex;align-items:center;justify-content:center;width:62px;height:62px;border-radius:50%;border:5px double #3e8683;background:#fff;color:#1e3c3e;font:600 14px ' + SERIF + ';box-shadow:0 0 0 3px #fbf8f0,0 0 0 4px #e4dcc7;margin:4px 0 0}',
      '$P .lc:nth-child(2) b{border-color:#cb775f}$P .lc:nth-child(3) b{border-color:#d2a96a}$P .lc em{order:2;font-style:normal;font-size:10px;text-transform:uppercase;letter-spacing:.1em;margin-top:6px;font-weight:700;color:#1e3c3e}$P .lc u{order:3;text-decoration:none;font-size:10px;color:#7a8786}$P .lc.hl b{background:#fdeee3}$P .lc.hl u{color:#a4513d;font-weight:700}'
    ]),
    /* 5 Night stable (glow only on highlighted values) */
    TH('night', [
      '$P{background:#12292b;border:1px solid #24474a;border-radius:22px;color:#efe6d3;box-shadow:0 10px 30px rgba(0,0,0,.5)}$P .top{background:#12292b}',
      '$P .hd{background:none;padding:14px 16px 4px}$P .hd b{background:linear-gradient(90deg,#f1dd9f,#e48b6f);-webkit-background-clip:text;background-clip:text;color:transparent;font-size:16px}$P .x{color:#6f9b98}',
      '$P .tabs{background:none;border:0;padding:6px 8px 8px;gap:3px}$P .tab{border:0;border-radius:12px;color:#7fa7a4;padding:8px 2px;background:none}$P .tab.on{background:linear-gradient(135deg,#3e8683,#266874);color:#fff}$P .tab.help{color:#e48b6f}$P .tab.help.on{background:linear-gradient(135deg,#cb775f,#a4513d);color:#fff}',
      '$P .res,$P .inw,$P .cv,$P .dsc,$P .bkw,$P .hlp,$P .mx{background:none;border:0}$P .res .r{border-bottom:1px solid #24474a}$P .res .r>span:first-child{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#7fa7a4}',
      '$P .res .big{background:linear-gradient(90deg,#f1dd9f,#d2a96a);-webkit-background-clip:text;background-clip:text;color:transparent;font-size:17px}$P .res .sub,$P .res .sm,$P .res .lvl,$P .hint,$P .note,$P .bkhint,$P .bkd,$P .chint{color:#8fb2af}',
      '$P .sec,$P .sec.big,$P .hlp h4,$P .ch,$P table.dt th,$P table.bk th{color:#9db89a;border-color:#24474a}$P .sec.big{letter-spacing:.14em;text-transform:uppercase;font-size:12px}$P .sec.sub{color:#8fb2af}',
      '$P .cin{background:#0e2022;color:#8fb2af}$P .cat .nm,$P .cn,$P a.tl,$P table.bk td.l,$P .hlp,$P .sg{color:#cfe3e0}$P table.bk td.c a{color:#efe6d3}$P table.bk td.c small{color:#7fa7a4}',
      '$P .row input,$P .row select,$P .mxsel,$P select.addh{background:#0e2022;border:1px solid #2c5558;color:#efe6d3;border-radius:12px}', MAN('#3a2a24', '#7a4a3b'),
      '$P .warn{background:#3a2a24;border-color:#7a4a3b;color:#f6d9cc}$P button{background:none;border-color:#3e8683;color:#9fd3cf}$P button.bkb.warn2{border-color:#cb775f;color:#e9a58e;background:none}$P button.bkb{background:none}',
      '$P .seg{border-color:#3e8683}$P .sg{background:none}$P .sg.on{background:#3e8683;color:#fff}$P .cat .bars{background:#0e2022}$P table.cs td,$P table.dt td,$P td,$P details{border-color:#24474a}$P table.cs tr.tot td{background:none;border-color:#2c5558}',
      '$P table.bk td{border-color:#24474a}$P table.bk td.me{background:#0e2022}$P table.bk tr.bsec td{background:none;color:#9db89a;border-color:#24474a}$P .cr{border-color:#24474a}$P .addcard,$P .parents{background:#0e2022;border-color:#2c5558}$P table.dt tr.dim td{color:#6f8a88}',
      '$P table.cs td.hi,$P .sm.hl{text-shadow:0 0 6px rgba(241,221,159,.35)}',
      '$P .ft{background:#0e2022;border-top:1px solid #24474a;color:#6f9b98}$P .ft a{color:#9fd3cf}$P .stsel{background:#12292b;color:#efe6d3;border-color:#2c5558}',
      '$P .lvc{display:flex;justify-content:center;gap:14px;padding:12px 20px 2px}$P .lc{display:flex;flex-direction:column;align-items:center;padding:0 6px}$P .lc em{font-style:normal;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#7fa7a4}$P .lc b{font:700 16px ' + SANS + ';color:#f6ecd2;border-bottom:3px solid #3e8683;padding-bottom:3px}$P .lc:nth-child(2) b{border-color:#e48b6f}$P .lc:nth-child(3) b{border-color:#d2a96a}$P .lc u{text-decoration:none;font-size:10px;color:#7fa7a4;margin-top:3px}$P .lc.hl b{filter:drop-shadow(0 0 4px rgba(241,221,159,.35))}',
      '$F.hbar{border-top-width:2px;border-bottom-width:2px}', tierBg(['#4d1a1f', '#6b3a26', '#0e3a4a', '#0e2022']),
      '$F .hb .lt,$F .hb .rt{background:none}$F .hb b{color:#7fa7a4;opacity:1}$F .hb .cd span{background:linear-gradient(90deg,#f1dd9f,#d2a96a);-webkit-background-clip:text;background-clip:text;color:transparent}',
      '$F[data-tier="high"] .hb .cd span,$F[data-tier="top"] .hb .cd span{background:linear-gradient(90deg,#f6c3a8,#e48b6f);-webkit-background-clip:text;background-clip:text}$F .hb .sm span{color:#cfe3e0}$F .hb .sm.hl span{color:#fff;background:none;text-shadow:0 0 6px rgba(255,255,255,.4)}'
    ]),
    /* 6 Clean line */
    TH('line', [
      '$P{background:#fff;border:1px solid #e3e6e3;border-radius:10px;color:#1d2e2e;box-shadow:0 2px 14px rgba(0,0,0,.18)}$P .top{background:#fff}',
      '$P .hd{background:none;color:#1d2e2e;padding:12px 14px 6px}$P .hd b{font-size:16px;font-weight:600}$P .x{color:#8b9695}',
      '$P .tabs{background:none;border-bottom:1px solid #e3e6e3;padding:0 6px}$P .tab{border:0;border-bottom:2px solid transparent;color:#8b9695;font-weight:500;padding:9px 2px;background:none}$P .tab.on{background:none;color:#1d2e2e;font-weight:700;border-bottom-color:#3e8683}$P .tab.help{color:#cb775f}$P .tab.help.on{background:none;color:#bb5f45;border-bottom-color:#cb775f}',
      '$P .res{background:none;border:0;padding:8px 14px}$P .res .r{border-bottom:1px solid #edf0ed;padding:5px 0}$P .res .big{font-size:17px;font-weight:700;letter-spacing:-.01em;color:#1d2e2e}$P .res .r>span:first-child{color:#8b9695;font-size:12px}$P .res .sub{color:#8b9695}',
      '$P .sec,$P .sec.big{font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#3e8683;border-bottom:0;margin-top:20px}$P .sec.sub{text-transform:none;letter-spacing:0;font-size:12px;color:#5b6866;margin-top:14px}',
      '$P .hlp h4{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#3e8683;border:0}$P .row input,$P .row select{border:1px solid #d9dedb;border-radius:8px;background:#fafbfa}', MAN('#fdeee3', '#e3a58e'),
      '$P .ch b{background:#3e8683}$P .bar{border-radius:3px}$P .ft{background:#fff;border-top:1px solid #e3e6e3;color:#8b9695}',
      '$P .lvc{display:flex;padding:12px 14px 2px}$P .lc{flex:1;display:flex;flex-direction:column;align-items:center;border-left:1px solid #e3e6e3}$P .lc:first-child{border:0}$P .lc em{font-style:normal;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#8b9695}$P .lc b{font-size:16px;font-weight:600}$P .lc u{text-decoration:none;font-size:10px;font-weight:600;color:#3e8683}$P .lc.hl u{color:#bb5f45}',
      '$F{color:#1d2e2e;border:1px solid #d9dedb}$F.hbar{border:0;border-bottom:1px solid #e3e6e3;border-top:4px solid var(--ac)}', tierBg(['#fff', '#fff', '#fff', '#fff']),
      '$F[data-tier="top"]{--ac:#bb4a3a!important}$F[data-tier="high"]{--ac:#cb775f!important}$F[data-tier="mid"]{--ac:#266874!important}$F[data-tier="base"]{--ac:#8db4aa!important}',
      '$F .l1,$F .l2,$F #fab .l2{color:#1d2e2e}$F.hbar .l2{color:#5b6866}$F .setb{color:#266874}$F .hb .lt,$F .hb .rt{background:none}$F .hb b{color:#8b9695;opacity:1}$F .hb .cd span{color:#1d2e2e;font-weight:700}$F .hb .sm span{color:#1d2e2e;opacity:1;font-weight:600}',
      '$F .hb .sm.hl span{background:none}', tierInk(['#bb4a3a', '#bb5f45', '#266874', '#4d7f77']),
      '$F .hb .rt,$F .hb .mid{border-left:1px solid #e3e6e3}'
    ]),
    /* 8 Terrazzo (without dots) */
    TH('terrazzo', [
      '$P{background:#f8efd9;border:0;border-radius:18px;color:#1e3c3e;box-shadow:0 6px 18px rgba(80,60,20,.25)}$P .top{background:#f8efd9}',
      '$P .hd{background:none;color:#1e3c3e}$P .hd b{font:900 16px ' + DISPLAY + '}$P .x{color:#8a7a5c}',
      '$P .tabs{background:none;border:0;padding:4px 8px 8px;gap:3px}$P .tab{border:0;border-radius:10px;color:#7a6f58;padding:8px 2px;background:none}$P .tab.on{background:#1e3c3e;color:#f8efd9}$P .tab.help{color:#cb775f}$P .tab.help.on{background:#cb775f;color:#fff}',
      '$P .res{background:none;border:0;padding:6px 16px}$P .res .r{border-left:6px solid #cb775f;border-radius:4px;padding:3px 0 3px 10px;margin:8px 0}$P .res>.r+.r{border-left-color:#3e8683}$P .res .rw .r{border-left-color:#d2a96a}$P .res .rw .sub{padding-left:16px}',
      '$P .res .big{font:900 17px ' + DISPLAY + '}$P .res .r>span:first-child{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#8a7a5c}$P .res .sub{color:#8a7a5c}',
      '$P .sec,$P .sec.big{font:900 13px ' + DISPLAY + ';color:#1e3c3e;border-bottom:0}$P .sec:not(.sub):before{content:"";display:inline-block;width:10px;height:10px;border-radius:50%;background:#cb775f;margin-right:8px}$P .sec.sub{font:700 12px ' + SANS + ';color:#8a7a5c}',
      '$P .hlp h4{font:900 13px ' + DISPLAY + ';border:0}$P .row input,$P .row select{border:2px solid #d9c9a3;border-radius:12px;background:#fffaf0}', MAN('#fdeee3', '#e3a58e'),
      '$P .ch b{background:#cb775f}$P .bar{border-radius:99px}$P .sg.on{background:#1e3c3e}$P .ft{background:#f8efd9;border-top:2px dotted #d9c9a3;color:#8a7a5c}',
      '$P .lvc{display:flex;gap:8px;padding:10px 16px 2px}$P .lc{flex:1;display:flex;flex-direction:column;align-items:center;padding:8px 0;border-radius:14px;background:#f1c9b8}$P .lc:nth-child(2){background:#bfd9d6}$P .lc:nth-child(3){background:#f1dd9f}$P .lc em{font-style:normal;font-size:10px;font-weight:700;text-transform:uppercase}$P .lc b{font:900 16px ' + DISPLAY + '}$P .lc u{text-decoration:none;font-size:10px;font-weight:700;opacity:.7}$P .lc.hl{box-shadow:inset 0 0 0 2px #1e3c3e}',
      '$F{color:#1e3c3e}$F.hbar{border-top:0;border-bottom:3px solid #1e3c3e}', tierBg(['#eaa28a', '#f4cdb9', '#dcebe8', '#f4ead2']),
      '$F .l1,$F .l2{color:#1e3c3e}$F.hbar .l2{color:#4a5a58}$F .setb{color:#266874}$F .hb .lt,$F .hb .rt{background:none}$F .hb b{opacity:.65;font-weight:700}$F .hb .cd span{font-family:' + DISPLAY + ';font-weight:900;color:#1e3c3e}$F .hb .sm span{color:#1e3c3e;opacity:1;font-weight:700}',
      '$F .hb .sm.hl span{background:#a9d0d4;border-radius:60% 40% 55% 45%/50% 55% 45% 50%;padding:0 8px;margin:0 -8px}$F[data-tier="high"] .hb .sm.hl span,$F[data-tier="top"] .hb .sm.hl span{background:#f1dd9f}'
    ]),
    /* 10 Editorial (no double frame in the bar) */
    TH('editorial', [
      '$P{background:#faf6ea;border:0;border-radius:4px;color:#1e3c3e;box-shadow:0 4px 14px rgba(60,50,20,.3)}$P .top{background:#faf6ea}',
      '$P .hd{background:none;margin:0 16px;padding:14px 0 6px;border-bottom:3px double #1e3c3e;color:#1e3c3e}$P .hd b{font:700 17px ' + SERIF + '}$P .x{color:#8a8470}',
      '$P .tabs{background:none;border:0;padding:6px 12px;gap:2px}$P .tab{border:0;border-bottom:2px solid transparent;color:#8a8470;font-size:10px;text-transform:uppercase;letter-spacing:.06em;padding:5px 2px;background:none}$P .tab.on{background:none;color:#1e3c3e;border-bottom-color:#cb775f}$P .tab.help{color:#cb775f}$P .tab.help.on{background:none;color:#cb775f}',
      '$P .res{background:none;border:0;padding:6px 16px}$P .res .r{border-bottom:1px solid #d9d2bd}$P .res .r>span:first-child{font:italic 400 13px ' + SERIF + ';color:#6d7a76}$P .res .big{font:700 17px ' + SERIF + '}$P .res .sub{font:italic 12px ' + SERIF + ';color:#6d7a76}',
      '$P .sec,$P .sec.big{font:700 15px ' + SERIF + ';color:#1e3c3e;border-bottom:1px solid #1e3c3e;padding-bottom:2px}$P .sec.sub{font:700 12px ' + SANS + ';border:0;color:#6d7a76}',
      '$P .hlp h4{font:700 15px ' + SERIF + ';border-bottom:1px solid #1e3c3e}$P .hint,$P .cin,$P .note{font:italic 12px ' + SERIF + ';color:#6d7a76;background:none}',
      '$P .row input,$P .row select{border:0;border-bottom:1px solid #1e3c3e;border-radius:0;background:transparent}', MAN('#fbe9dc', '#cb775f'),
      '$P .bar{border-radius:0}$P button{border-radius:2px}$P .ch b{background:#1e3c3e}$P .sg.on{background:#1e3c3e}$P .cat .nm{font-family:' + SERIF + ';font-size:11.5px}',
      '$P .ft{background:#faf6ea;border-top:3px double #1e3c3e;color:#8a8470}',
      '$P .lvc{display:flex;padding:12px 16px 2px}$P .lc{flex:1;display:flex;flex-direction:column;align-items:center;border-right:1px solid #d9d2bd}$P .lc:last-child{border:0}$P .lc em{font-style:normal;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#8a8470}$P .lc b{font:700 16px ' + SERIF + '}$P .lc u{text-decoration:none;font:italic 11px ' + SERIF + ';color:#3e8683}$P .lc.hl u{color:#a4513d}',
      '$F.hbar{border-top:1px solid #d2a96a;border-bottom:1px solid #d2a96a}', tierBg(['#8a2e22', '#a2523a', '#1d6270', '#1e3c3e']),
      '$F .hb .lt,$F .hb .rt{background:none}$F .hb .cd span{font-family:' + SERIF + ';font-weight:700}$F .hb b{font-family:' + SERIF + ';font-style:italic;letter-spacing:.03em;opacity:.85;height:12px;padding-bottom:3px;margin-bottom:3px;border-bottom:1px solid rgba(210,169,106,.6)}$F .hb .sm span{font-family:' + SERIF + ';font-weight:600;color:#f6ecd2;opacity:1}$F .hb .sm.hl span{background:none;border-radius:0;padding:0;margin:0;color:#f1dd9f;font-weight:700}'
    ]),
    /* 9 Nordic Knit: slab serif, stitch band in the colour of the level, diamonds, dashed seams */
    TH('knit', [
      '$P,$P *{font-family:' + KNIT + '}$P{background:#f8f1e2;border:0;border-radius:8px;color:#2a2f4a;box-shadow:0 6px 18px rgba(42,47,74,.3)}$P .top{background:#f8f1e2}',
      '$P .hd{background:#2a2f4a;color:#f3ead8;padding:12px 14px}$P .hd b{font-weight:700;font-size:16px;letter-spacing:.02em}$P .x{color:#e6c9a8}',
      '$P .tabs{background:' + STITCH('#b3262e') + ' top/100% 7px no-repeat,#f8f1e2;border:0;padding:12px 8px 8px;gap:3px}$P .tab{border:0;border-radius:4px;color:#6b5f55;background:none;padding:8px 2px}$P .tab.on{background:#b3262e;color:#f8f1e2}$P .tab.help{color:#b3262e}$P .tab.help.on{background:#2a2f4a;color:#f3ead8}',
      '$P .res{background:none;border:0;padding:6px 16px}$P .res .r{border-bottom:1.5px dashed rgba(42,47,74,.35);padding:4px 0}$P .res .r>span:first-child{text-transform:uppercase;letter-spacing:.12em;font-size:10px;color:#9a4a45}$P .res .r>span:first-child:before{content:"";display:inline-block;flex:none;width:6px;height:6px;background:#2a2f4a;transform:rotate(45deg);margin-right:9px;vertical-align:1px}$P .res .big{font-weight:700;font-size:17px;color:#2a2f4a}$P .res .sub{color:#9a4a45}',
      '$P .sec,$P .sec.big{color:#2a2f4a;border-bottom:1.5px dashed #2a2f4a;font-weight:700}$P .sec.sub{border:0;color:#9a4a45}$P .hlp h4{color:#b3262e;border-bottom:1.5px dashed rgba(42,47,74,.4)}$P .cin,$P .hint,$P .note{background:none;color:#9a4a45}',
      '$P .row input,$P .row select{border:1.5px dashed #2a2f4a;border-radius:6px;background:#fffaf0}', MAN('#f6dcd0', '#b3262e'),
      '$P .ch b{background:#2a2f4a}$P .sg.on{background:#2a2f4a}$P .seg{border-color:#2a2f4a;border-radius:4px}$P button{border-color:#2a2f4a;color:#2a2f4a;border-radius:4px}$P .bar{border-radius:0 3px 3px 0}',
      '$P .ft{background:#f3ead8;border-top:1.5px dashed #2a2f4a;color:#9a4a45}$P .ft a{color:#b3262e}$P .stsel{border:1px dashed #2a2f4a;background:#fffaf0;font-family:inherit}',
      '$P .lvc{display:flex;gap:8px;padding:10px 14px 2px}$P .lc{flex:1;display:flex;flex-direction:column;align-items:center;padding:8px 0;background:#f3ead8;border:1.5px dashed #2a2f4a;border-radius:6px}$P .lc em{font-style:normal;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#9a4a45}$P .lc b{font-size:16px;font-weight:700;color:#2a2f4a}$P .lc u{text-decoration:none;font-size:10px;font-weight:700;color:#2f5f8a}$P .lc.hl{background:#2a2f4a}$P .lc.hl em,$P .lc.hl u{color:#e6c9a8}$P .lc.hl b{color:#f8f1e2}',
      '$F,$F *{font-family:' + KNIT + '}$F{color:#2a2f4a}$F.hbar{border:0;border-bottom:2px solid #2a2f4a}',
      TIERS.map(function (t, i) { const c = ['#b3262e', '#d4883a', '#2f5f8a', '#8aa7b5'][i]; return '$F[data-tier="' + t + '"]{background:' + STITCH(c) + ' top/100% 5px no-repeat,#f3ead8!important;--kc:' + c + '}'; }).join(''),
      '$F .hb>div,$F .hb .mid{padding-top:11px}$F .hb .lt,$F .hb .rt{background:none}$F .hb b{color:#9a4a45;opacity:1;letter-spacing:.14em}$F .hb .cd span{color:#2a2f4a;font-weight:700}$F .hb .sm span{color:#2a2f4a;opacity:1;font-weight:600}',
      '$F .hb .sm.hl span{background:none;border-radius:0;padding:0;margin:0;font-weight:700;border-bottom:2px dashed currentColor}', tierInk(['#b3262e', '#b8691f', '#2f5f8a', '#5b7f91'])
    ]),
    /* price switch in the footer: track colours follow the style */
    [['boho', '#cb775f', '#d9cfb8'], ['pop', '#cb775f', '#bfdcdb'], ['banner', '#3e8683', '#cfc8b4'], ['night', '#3e8683', '#24474a'], ['line', '#3e8683', '#cfd6d4'], ['terrazzo', '#1e3c3e', '#d9c9a3'], ['editorial', '#1e3c3e', '#cfc8b0'], ['knit', '#b3262e', '#cdbfa5']].map(function (x) { return TH(x[0], ['$P .trk{background:' + x[2] + '}$P .tg.on .trk{background:' + x[1] + '}']) + (x[0] === 'pop' ? TH('pop', ['$P .trk{border:1.5px solid #1e3c3e}']) : ''); }).join('')
  ].join('');
  const CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box;font-family:Roboto,Arial,sans-serif}',
    '#fab{box-sizing:border-box;background:#1e3c3e;color:#fff;border-radius:18px;padding:5px 13px 6px;box-shadow:0 1px 5px rgba(0,0,0,.35);cursor:pointer;text-align:right;line-height:1.25;font-family:Roboto,Arial,sans-serif}',
    '#fab.hbar{display:block;width:100%;border-radius:0;box-shadow:none;text-align:center;padding:5px 12px 6px;border-top:3px solid var(--ac,#2a8c8a);border-bottom:3px solid var(--ac,#2a8c8a)}',
    '#fab.hbar .l2{font-size:11px;line-height:1.2;margin-top:0;color:rgba(255,255,255,.9)}',
    '#fab.hbar.wide{padding:0}',
    '#fab .hb{display:none}#fab.hbar.wide .hb{display:grid;grid-template-columns:minmax(max-content,1fr) max-content minmax(max-content,1fr);align-items:stretch}#fab.hbar.wide:not(.desk) .hb .lt{padding-left:10px}#fab.hbar.wide:not(.desk) .hb .rt{padding-right:10px}#fab.hbar.wide .old{display:none}',
    '#fab .hb>div{display:flex;gap:9px;align-items:flex-start;justify-content:space-evenly;padding:8px var(--p,8px) 6px;box-sizing:border-box;min-width:0}',
    '#fab .hb .lt,#fab .hb .rt{background:rgba(0,0,0,.2)}#fab .hb .mid{padding:8px var(--p,8px) 6px;flex-direction:column;align-items:stretch;justify-content:flex-start}#fab .hb .cards{display:flex;gap:var(--g,14px);justify-content:center}',
    '#fab.hbar.wide.desk .hb{grid-template-columns:minmax(0,1fr) minmax(0,1.7fr) minmax(0,1fr)}#fab.hbar.wide.desk .hb .cards{justify-content:space-evenly;gap:0;width:100%}',
    '#fab .hb .cd,#fab .hb .sm{text-align:center;flex:0 0 auto}',
    '#fab .hb b{display:block;font-weight:400;opacity:.65;font-size:var(--lf,7px);letter-spacing:.1em;line-height:9px;height:9px;margin-bottom:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#fab .hb .cd span,#fab .hb .sm span{display:block;line-height:16px;white-space:nowrap}',
    '#fab .hb .cd span{font-size:var(--mf,16px);font-weight:700}#fab .hb .sm span{font-size:var(--sf,10px);font-weight:400;opacity:.75;position:relative;top:var(--so,2px)}',
    '#fab .hb .sm.hl span{opacity:1;font-weight:700;background:rgba(255,255,255,.24);border-radius:4px;padding:0 4px;margin:0 -4px}',
    '#fab .l1{display:block;font-size:13px;font-weight:700;white-space:nowrap}',
    '#panel.unk .tabs,#panel.unk .dsc,#panel.unk .cv,#panel.unk .inw:not(.keep),#panel.unk details:not(.dbgd){display:none!important}',
    '#fab .l1.unk{white-space:normal;font-size:11px;font-weight:400;line-height:1.3;opacity:.85;padding:1px 0}#fab .setb{color:#fff;text-decoration:underline;font-weight:600;cursor:pointer;white-space:nowrap}',
    '#fab.stack .sep{display:none}#fab.stack .bo{display:block}',
    '#fab .l2{display:block;font-size:11px;font-weight:400;color:rgba(255,255,255,.82);margin-top:1px;overflow-wrap:break-word}',
    '#panel{position:fixed;right:8px;bottom:76px;z-index:2147483647;width:min(94vw,410px);max-height:78vh;overflow:auto;background:#fff;color:#111;border:1px solid #9fb3b2;border-radius:10px;box-shadow:0 4px 18px rgba(0,0,0,.4);font-size:13px}',
    '.top{position:sticky;top:0;z-index:3;background:#fff}',
    '.hd{display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:#1e3c3e;color:#fff}',
    '.hd b{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:75%}',
    '.x{cursor:pointer;padding:2px 8px;font-size:16px}',
    '.res{padding:8px 10px;border-bottom:1px solid #ddd8cc}',
    '.res .r{display:flex;justify-content:space-between;align-items:baseline;margin:3px 0}',
    '.res .big{font-size:17px;font-weight:700}',
    '.res .lvl{color:#5b6866;font-size:12px;font-weight:400}',
    '.res .sm{color:#5b6866;font-size:11px}',
    '.res .sub{color:#5b6866;font-size:11px;text-align:right;margin:-2px 0 4px}',
    '.dsc{padding:8px 10px}',
    '.bkw{padding:8px 10px}',
    '.bkhint{font-size:11.5px;color:#5b6866;line-height:1.4;margin:0 0 10px}',
    '.bkbt{margin:6px 0 4px}',
    '.seg{display:flex;margin:0 0 6px;border:1px solid #1e3c3e;border-radius:5px;overflow:hidden}',
    '.sg{flex:1;text-align:center;padding:6px 4px;cursor:pointer;font-weight:700;color:#1e3c3e;background:#fff}',
    '.sg.on{background:#1e3c3e;color:#fff}',
    'table.bk{width:100%;border-collapse:collapse;table-layout:fixed}',
    'table.bk th{font-size:11px;color:#5b6866;text-align:center;padding:3px;border-bottom:1px solid #c9d3d2}',
    'table.bk td{padding:5px 3px;border-bottom:1px solid #eef2f2;vertical-align:top}',
    'table.bk td.l{width:28%;font-weight:700;color:#1e3c3e;font-size:12px}',
    'table.bk td.c{text-align:center;overflow:hidden}',
    'table.bk td.c a{display:block;text-decoration:none;color:#111;font-weight:700;font-size:13px}',
    'table.bk td.c small{display:block;font-weight:400;color:#7b8a89;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    'table.bk td.me{background:#e3ecec}',
    'table.bk tr.bsec td{background:#f1f4f4;color:#5b6866;font-size:11px;font-weight:700;padding:3px 4px}',
    'table.dt{width:100%;border-collapse:collapse}',
    'table.dt th,table.dt td{padding:5px 4px;border-bottom:1px solid #eef2f2;text-align:left}',
    'table.dt .n{text-align:right}',
    'table.dt tr.dim td{color:#98a3a2}',
    '.badge{display:inline-block;background:#e3ecec;color:#1e3c3e;font-weight:700;padding:1px 6px;border-radius:4px;font-size:11px;margin-left:5px}',
    '.warn{background:#fbe9dc;border:1px solid #ebb29f;padding:6px 8px;margin:6px 10px;border-radius:6px;font-size:12px}',
    'details{padding:4px 10px;border-bottom:1px solid #eef2f2}',
    'summary{cursor:pointer;font-weight:700;padding:6px 0}',
    'table{width:100%;border-collapse:collapse;font-size:12px}',
    'td{padding:2px 3px;border-bottom:1px solid #f0f3f3;vertical-align:top}',
    'td.n{text-align:right;white-space:nowrap}',
    '.calc{padding:2px 0 6px}',
    '.cin{font-size:11px;color:#5b6b6a;background:#f3f6f6;border-radius:6px;padding:5px 7px;margin:4px 0 2px;line-height:1.35}',
    '.ch{display:flex;align-items:center;gap:6px;margin:10px 0 2px;font-weight:700;color:#1e3c3e;font-size:12.5px}',
    '.ch b{background:#1e3c3e;color:#fff;border-radius:50%;width:17px;height:17px;display:inline-flex;align-items:center;justify-content:center;font-size:10.5px}',
    '.chint{font-size:11px;color:#7a8786;margin:0 0 3px 0;line-height:1.3}',
    'table.cs td{padding:3px 3px 3px 6px}',
    'table.cs tr.tot td{font-weight:700;border-top:1px solid #c9d3d2;border-bottom:none;background:#f3f6f6}',
    'table.cs td.hi{font-weight:700}',
    '.row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:5px 0}',
    '.row label{flex:1;font-size:12px}',
    '.row input,.row select{width:46%;padding:5px;font-size:14px;border:1px solid #b9c6c5;border-radius:5px;background:#fff;color:#111}',
    '.row input.man,.row select.man{background:#fbe9dc;border-color:#ebb29f}',
    '.hint{font-size:11px;color:#5b6866;margin:-2px 0 4px}',
    '.addcard{border:2px solid #1e3c3e;border-radius:8px;padding:6px 8px;margin:6px 0;background:#f1f4f4}',
    '.parents{max-height:130px;overflow:auto;border:1px solid #cdd6d5;border-radius:6px;background:#fff;padding:4px 6px;margin-bottom:4px}',
    '.chk{display:block;font-size:12px;padding:2px 0}',
    'table.cur{margin-top:4px;font-size:11px}',
    'table.cur th{text-align:right;font-weight:700;color:#5b6866;padding:1px 3px}',
    '.tabs{display:flex;border-bottom:1px solid #ddd8cc;background:#f1f4f4}',
    '.tab{flex:1;text-align:center;padding:8px 2px;font-size:12px;cursor:pointer;font-weight:700;color:#5b6866;border-bottom:3px solid transparent}',
    '.tab.on{color:#1e3c3e;border-bottom-color:#1e3c3e;background:#fff}',
    '.inw{padding:4px 10px 10px}',
    '.sec.big{font-size:14px;border-bottom:1px solid #ddd8cc;padding-bottom:2px;margin-top:12px}',
    '.tab.help{flex:0 0 40px;color:#bb7154}',
    '.tab.help.on{color:#bb7154;border-bottom-color:#bb7154}',
    '.hlp{padding:6px 12px 14px;font-size:13px;line-height:1.45;color:#1b2a2b}',
    '.hlp h4{margin:14px 0 3px;font-size:14px;color:#1e3c3e;border-bottom:1px solid #ddd8cc;padding-bottom:2px}',
    '.hlp p{margin:5px 0}',
    '.hlp ol{margin:5px 0;padding-left:20px}.hlp li{margin:3px 0}',
    '.mx{padding:8px 10px}',
    '.mxsel{width:100%;padding:6px;font-size:13px;margin-bottom:6px;border:1px solid #b9c6c5;border-radius:5px;background:#fff}',
    '.sec{font-weight:700;margin:8px 0 2px;color:#1e3c3e}',
    'button{padding:6px 10px;font-size:12px;border:1px solid #1e3c3e;background:#fff;color:#1e3c3e;border-radius:5px;cursor:pointer;margin:4px 4px 4px 0}',
    '.cv{padding:8px 10px}',
    '.leg{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}',
    '.chip{padding:2px 9px;border-radius:10px;font-size:11px;font-weight:700}',
    '.cat{display:flex;align-items:center;gap:6px;margin:6px 0}',
    '.cat .nm{width:46px;font-size:11px;font-weight:700;color:#1e3c3e}',
    '.cat .bars{flex:1;background:#f6f9f9;border-radius:3px}',
    '.bar{height:11px;line-height:11px;font-size:8px;padding-left:3px;box-sizing:border-box;overflow:hidden;white-space:nowrap;border-radius:0 3px 3px 0}',
    '.brow{display:flex;align-items:center;gap:4px;margin:1px 0}.brow .bt{flex:1;min-width:0}',
    '.bv{width:40px;text-align:right;font-size:9px;line-height:9px;color:#9aa6a4}',
    '.cl{margin:0 0 6px}.cr{display:flex;align-items:center;gap:6px;margin:3px 0}',
    '.sw{display:inline-block;width:10px;height:10px;border-radius:3px;flex:none}',
    '.cn{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;color:#1e3c3e;text-decoration:none}',
    'a.tl{color:#1e3c3e;text-decoration:none}',
    'button.pin{margin:0;padding:2px 8px;font-size:11px;border-radius:10px;color:#5b6866;border-color:#b9c7c6}',
    'button.pin.on{background:#1e3c3e;color:#fff;border-color:#1e3c3e}',
    'button.xb{margin:0;padding:1px 6px;font-size:11px;border-color:#d4dcdb;color:#7b8886}.xx{width:24px;flex:none}',
    'select.addh{width:100%;padding:5px;margin:2px 0 8px;font-size:12px}',
    'button.addb{width:100%;margin:2px 0 8px;padding:7px;font-size:12px;background:transparent;color:inherit;border:1px solid rgba(128,128,128,.45);border-radius:6px;cursor:pointer}',
    '.addp{margin:0 0 10px}input.addq{width:100%;padding:8px;font-size:13px;background:transparent;color:inherit;border:1px solid rgba(128,128,128,.45);border-radius:6px;margin-bottom:4px}',
    '.addl{max-height:230px;overflow-y:auto;border:1px solid rgba(128,128,128,.3);border-radius:6px}',
    'button.addo{display:flex;justify-content:space-between;gap:8px;width:100%;text-align:left;padding:9px 10px;font-size:13px;background:transparent;color:inherit;border:0;border-bottom:1px solid rgba(128,128,128,.22);cursor:pointer;border-radius:0}button.addo:last-child{border-bottom:0}button.addo:hover{background:rgba(128,128,128,.14)}button.addo em{font-style:normal;opacity:.6;font-size:11px}',
    '.stk{display:flex;height:26px;border-radius:5px;overflow:hidden;margin:4px 0}',
    '.stk span{display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#fff;overflow:hidden;white-space:nowrap}',
    '.note{font-size:11px;color:#5b6866;margin:2px 0 6px}',
    '.ft{padding:6px 10px;font-size:11px;color:#5b6866;position:sticky;bottom:0;z-index:3;background:#fff;border-top:1px solid #ddd8cc}',
    '.ft a{color:#1e3c3e;text-decoration:underline;cursor:pointer}',
    /* look: a little more air and colour (later rules win) */
    '#panel{border-radius:12px;border-color:#8fb0ae}',
    '.hd{padding:10px 12px;background:linear-gradient(135deg,#1e3c3e,#266874)}.hd b{font-size:14px}',
    '.sec.sub{font-size:12px;color:#5b6866;border-bottom:0;margin:14px 0 2px;padding:0}',
    '.bkinfo{margin-top:24px}',
    '.tabs{background:#f6f3ec;border-bottom:1px solid #ddd8cc}.tab{padding:10px 2px}.tab.on{background:#3e8683;border-bottom-color:#3e8683;color:#fff}',
    '.tab.help.on{background:#cb775f;border-bottom-color:#cb775f;color:#fff}',
    '.res{padding:12px 14px 14px;background:#fff}.res .r{margin:7px 0}.res .big{color:#1e3c3e}',
    '.inw,.cv,.dsc,.bkw,.mx{padding:10px 14px 16px}',
    '.hlp{padding:8px 14px 18px}.hlp h4{margin:20px 0 6px;color:#266874;border-bottom-color:#ddd8cc}',
    '.sec{margin:20px 0 8px;padding:0 0 4px;background:none;border:0;border-bottom:1px solid #ddd8cc;border-radius:0;color:#266874}',
    '.sec.big{background:none;color:#1e3c3e;border-bottom:2px solid #ddd8cc;padding:0 0 4px;margin-top:8px;font-size:15px}',
    '.cin{background:none;padding:0;border-radius:0;margin:6px 0 10px;color:#6a7977}',
    '.row{margin:9px 0}.row input,.row select{padding:7px 6px;border-radius:6px}',
    '.row input.man,.row select.man{background:#fdeee3;border-color:#e3a58e}',
    '.hint{margin:0 0 8px;color:#6a7977}',
    '.chk{padding:6px 0}',
    '.ch{margin:18px 0 4px}.ch b{background:#3e8683}.chint{margin-bottom:6px}',
    'table.cs td{padding:5px 6px}table.cs tr.tot td{background:none;border-top:1px solid #ddd8cc}',
    'table.dt th,table.dt td{padding:7px 5px}table.dt th{color:#266874;border-bottom:1px solid #ddd8cc}',
    'table.bk th{color:#266874;padding:5px 3px;border-bottom-color:#ddd8cc}table.bk td{padding:7px 4px;border-bottom-color:#eee9de}table.bk td.me{background:#f6f3ec}table.bk tr.bsec td{background:none;color:#266874;padding:14px 4px 4px;border-bottom:1px solid #ddd8cc}',
    '.seg{border-color:#3e8683;margin:0 0 12px}.sg{padding:8px 4px;color:#266874}.sg.on{background:#3e8683;color:#fff}',
    '.mxsel,select.addh{padding:8px;border-radius:6px;margin-bottom:10px}',
    'button{padding:8px 12px;border-color:#3e8683;color:#266874;border-radius:6px}',
    '.bkhint{margin:0 0 12px}',
    '.bkbt{display:flex;gap:10px;margin:14px 0 6px}.bkcol{flex:1;min-width:0;display:flex;flex-direction:column}',
    'button.bkb{width:100%;margin:0;padding:10px 6px;font-weight:700;background:#fff}',
    'button.bkb.warn2{border-color:#cb775f;color:#a4513d}',
    '.bkd{font-size:11px;line-height:1.35;color:#6a7977;margin-top:6px}',
    '.cl{margin:2px 0 10px}.cr{gap:8px;margin:0;padding:8px 0;border-bottom:1px solid #eee9de}.cr:last-child{border-bottom:0}',
    'button.pin{padding:3px 10px}button.pin.on{background:#3e8683;border-color:#3e8683}',
    '.leg{gap:6px;margin:6px 0 10px}.note{margin:4px 0 12px;color:#6a7977}',
    '.cat{margin:14px 0}.cat .bars{padding:3px 0;background:none}.brow{margin:2px 0}.bar{height:12px;line-height:12px}',
    '.ft{padding:9px 14px;background:#f6f3ec;border-top-color:#ddd8cc}',
    '.warn{margin:8px 14px}'
  ].join('') + THEME_CSS + BEST_CSS + GAUGE_CSS;

  function el(tag, props, kids) {
    const e = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      if (k === 'class') e.className = props[k];
      else if (k === 'text') e.textContent = props[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), props[k]);
      else e.setAttribute(k, props[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }

  function buildUI() {
    host = document.createElement('div');
    host.id = 'hrpc-host';
    host.style.display = 'none';
    sr = host.attachShadow({ mode: 'open' });
    sr.appendChild(el('style', { text: CSS }));
    ui.fab = el('div', { id: 'fab', onclick: function () { open = !open; applyOpen(); } }, [el('span', { class: 'l1', text: '€' })]);
    pillHost = document.createElement('div');
    pillHost.id = 'hrpc-pill';
    pillHost.style.display = 'none';
    const pillRoot = pillHost.attachShadow({ mode: 'open' });
    pillRoot.appendChild(el('style', { text: CSS }));
    pillRoot.appendChild(ui.fab);
    ui.title = el('b', { text: 'Price' });
    ui.panel = el('div', { id: 'panel' }, [
      el('div', { class: 'top' }, [
      el('div', { class: 'hd' }, [ui.title, el('span', { class: 'hr', style: 'display:flex;align-items:center;gap:12px' }, [(ui.sentMark = el('span', { class: 'smk', style: 'font-size:12px;opacity:.8;display:none;white-space:nowrap' })), el('span', { class: 'x', text: '✕', onclick: function () { open = false; applyOpen(); } })])]),
      el('div', { class: 'tabs' }, [
        (ui.tabPrice = el('span', { class: 'tab on', text: 'Price', onclick: function () { showTab('price'); } })),
        (ui.tabCalc = el('span', { class: 'tab', text: 'Details', onclick: function () { showTab('calc'); } })),
        (ui.tabDisc = el('span', { class: 'tab', text: 'Disciplines', onclick: function () { showTab('disc'); } })),
        (ui.tabCharts = el('span', { class: 'tab', text: 'Compare', onclick: function () { showTab('charts'); } })),
        (ui.tabBook = el('span', { class: 'tab', text: 'Records', onclick: function () { showTab('book'); } })),
        (ui.tabHelp = el('span', { class: 'tab help', text: '?', title: 'Help', onclick: function () { showTab('help'); } }))
      ])]),
      (ui.main = el('div', null, [
        (ui.result = el('div', { class: 'res' })),
        (ui.warn = el('div')),
        el('div', { class: 'inw' }, [
          el('div', { class: 'sec big', text: 'Inputs' }),
          el('div', { class: 'cin', text: 'Values in grey are read from the page. Tap a field to type your own value for this horse only.' }),
          (ui.form = el('div'))]),
        el('details', { class: 'dbgd', ontoggle: function () { renderDebug(); } }, [el('summary', { text: 'Debug info (for support)' }),
          (ui.dbg = el('textarea', { readonly: '', rows: '12', style: 'width:100%;font-size:11px' })),
          el('button', { text: 'Copy', onclick: function () { try { renderDebug(); ui.dbg.select(); document.execCommand('copy'); } catch (e) { /* ignore */ } } })])
      ])),
      (ui.calcWrap = el('div', { class: 'inw', style: 'display:none' }, [(ui.breakdown = el('div'))])),
      (ui.discWrap = el('div', { class: 'dsc', style: 'display:none' })),
      (ui.chartWrap = el('div', { class: 'cv', style: 'display:none' })),
      (ui.bookWrap = el('div', { class: 'bkw', style: 'display:none' })),
      (ui.helpWrap = el('div', { class: 'hlp', style: 'display:none' })),
      el('div', { class: 'ft' }, [
        el('div', { class: 'ft1' }, [
          (ui.ftPrice = el('span', { class: 'tg on', role: 'switch', title: 'Show or hide the calculated prices', onclick: function () { uiPref = { hidePrices: !uiPref.hidePrices, swipe: uiPref.swipe }; try { store.set({ [KEY_UI]: uiPref }); } catch (e) { /* ignore */ } fitKey = ''; renderAll(); renderChartView(); } }, [el('span', { class: 'trk' }, [el('i')]), el('span', { text: 'Show prices' })])),
          (ui.ftSwipe = el('span', { class: 'tg', role: 'switch', title: 'Swipe left or right over the horse picture to go to the next or the previous horse (uses the arrows next to the horse name)', onclick: function () { uiPref = { hidePrices: uiPref.hidePrices, swipe: !uiPref.swipe }; try { store.set({ [KEY_UI]: uiPref }); } catch (e) { /* ignore */ } ui.ftSwipe.classList.toggle('on', !!uiPref.swipe); swStyle(); } }, [el('span', { class: 'trk' }, [el('i')]), el('span', { text: 'Swipe' })])),
          el('span', { class: 'ftt' }, [el('span', { text: 'Theme' }),
            (ui.stSel = el('select', { class: 'stsel', title: 'Theme', onchange: function () { applyTheme(ui.stSel.value, true); } },
              THEMES.map(function (t) { return el('option', { value: t[0], text: t[1] }); })))])
        ]),
        el('div', { class: 'ft2' }, [
          el('span', { class: 'ftl' }, [el('a', { text: 'Settings', onclick: function () { openSettings(); } }),
            document.createTextNode(' · v1.20.2 test'), (ui.ftBreed = document.createElement('span'), null)]),
          (ui.ftSend = el('span', { class: 'fts' }))
        ])
      ])
    ]);
    sr.appendChild(ui.panel);
    (document.body || document.documentElement).appendChild(host);
    (document.body || document.documentElement).appendChild(pillHost);
    applyTheme(theme);
    applyOpen();
  }
  function applyTheme(id, save) {
    if (!THEMES.some(function (t) { return t[0] === id; })) id = 'classic';
    theme = id;
    [ui.panel, ui.fab].forEach(function (e) {
      if (!e) return;
      THEMES.forEach(function (t) { e.classList.remove('th-' + t[0]); });
      if (id !== 'classic') e.classList.add('th-' + id);
    });
    if (ui.stSel) ui.stSel.value = id;
    if (save) { try { store.set({ [KEY_THEME]: id }); } catch (e) { /* ignore */ } }
    fitKey = '';
    try { fitBar(); placePill(); fitPanel(); } catch (e) { /* ignore */ }
  }
  let tab = 'price', pillHost = null;
  function showTab(t) {
    tab = t;
    ui.main.style.display = t === 'price' ? 'block' : 'none';
    ui.tabPrice.className = 'tab' + (t === 'price' ? ' on' : '');
    ui.calcWrap.style.display = t === 'calc' ? 'block' : 'none';
    ui.tabCalc.className = 'tab' + (t === 'calc' ? ' on' : '');
    ui.discWrap.style.display = t === 'disc' ? 'block' : 'none';
    ui.tabDisc.className = 'tab' + (t === 'disc' ? ' on' : '');
    ui.chartWrap.style.display = t === 'charts' ? 'block' : 'none';
    ui.tabCharts.className = 'tab' + (t === 'charts' ? ' on' : '');
    ui.bookWrap.style.display = t === 'book' ? 'block' : 'none';
    ui.tabBook.className = 'tab' + (t === 'book' ? ' on' : '');
    ui.helpWrap.style.display = t === 'help' ? 'block' : 'none';
    ui.tabHelp.className = 'tab help' + (t === 'help' ? ' on' : '');
    if (t === 'help') renderHelp();
    if (t === 'book') renderBookView();
    if (t === 'charts') renderChartView();
    if (t === 'disc') renderDiscView();
  }
  /* tab "?": everything the tool does, in plain words (static text, built once) */
  function renderHelp() {
    const w = ui.helpWrap; if (w.childNodes.length) return;
    const h = function (t) { w.appendChild(el('h4', { text: t })); };
    const para = function (t) { w.appendChild(el('p', { text: t })); };
    const lead = function (b, t) { const p = el('p'); p.appendChild(el('b', { text: b + ' ' })); p.appendChild(document.createTextNode(t)); w.appendChild(p); };
    const steps = function (a) { const o = el('ol'); a.forEach(function (t) { o.appendChild(el('li', { text: t })); }); w.appendChild(o); };
    h('What this does');
    para('Open a horse in Horse Reality and the bar under its picture shows a fair price: the Starting Bid, the Buy Out and, for stallions, a stud fee. Tap the bar to open this panel. Everything is read from the horse page, including the line that HRToolkit adds, so HRToolkit has to be running too.');
    h('The bar');
    lead('Left:', 'conformation and GP.');
    lead('Middle:', 'Starting Bid and Buy Out (stallions also the stud fee range).');
    lead('Right:', 'BT and the best discipline (short name and percentage).');
    para('The small dot in front of a heading in the bar (Confo, GP, BT or Comp) shows where the horse is strongest, that is where it has the highest level. BT is only marked from level 8 and when it is clearly ahead, because as a mean value it is nearly always the highest. Without a Confo score only GP and the disciplines are compared. It says nothing about how good the horse is overall.');
    para('The better a horse, the more the bar changes colour: dark blue-green normally, teal from level 8, terracotta from level 9, brick red at level 10. A value that causes the colour is highlighted. A “-” for conformation and BT means the horse has no conformation score yet. If the breed is not set up yet, a small bar with “Set up breed” appears instead.');
    h('The tabs of this panel');
    lead('Price:', 'the prices, any warnings and, below them, \u201cInputs\u201d: all values of the horse, filled in by themselves. What you usually have to type in comes first (see below).');
    lead('Details:', 'how each price came about, step by step.');
    lead('Disciplines:', 'all disciplines in the order of their level, with percentages.');
    lead('Compare:', 'this horse next to the breed top. Add other horses of the same breed to compare them, for example the sire of a foal or several foals to decide which one to keep. Tap a name to open the horse. \u201cPinned\u201d keeps a horse when you open the next one, \u201cTemporary\u201d removes it then.');
    lead('Records:', 'the record book: the best three mares and the best three stallions of each breed for conformation, GP, BT and every discipline, with a link to each horse. Geldings are not counted. It fills while you open horses and from the shared record file, so all your devices end up with the same list. Equal values are decided by the other values (conformation: BT, then GP; GP: BT, then conformation; BT: conformation, then GP; disciplines: the discipline GP).');
    h('Changing a value for one horse');
    para('Under “Inputs” (Price tab) everything is filled in by itself. Tap a field to type your own value for this horse only. “Clear my overrides for this horse” sets everything back. The breed can be picked there as well if it was not recognised. Hidden genes (Sooty, Flaxen …) cannot be seen on the page, so add them by hand in the gene list. Visible colour genes come from the Colour tab of the horse.');
    h('Selling a horse');
    para('On the page where you create a sale, the button \u201cFill in these prices\u201d enters the Starting Bid as offer price and the Buy Out as buyout price, and switches both on. It uses the prices from your last visit to the page of the horse. You can still change everything, and you create the sale yourself.');
    para('In the stud form (\u201cPut up for stud\u201d or \u201cStud settings\u201d) you choose the stud fee with a slider between the lower and the higher calculated value. DP, FT and WT follow with the exchange rates from the Settings. Only the ticked currencies are entered, the ticks are remembered.');
    h('Breeding with a stud of another player');
    para('The page of the stud service and the breeding page show which payment is the cheapest, and in the list of studs on the market the cheapest price has a frame: DP, FT and WT are converted to HRC with the exchange rates from the Settings. The transport fee is not included, it is the same for every payment.');
    para('The exchange rates are updated by themselves: whenever you open a market of the Currency Exchange (DP, FT or WT), the price from the block “Sell” is saved. With “Send rating statistics” switched on, only currency and price are also sent, and the middle value of the day is shared with all players. You can switch the updates off in the Settings, at the currencies.');
    h('Mares with a foal at foot');
    steps([
      'Open the foal’s page once (tab “Foal” at the picture), so the tool knows its values. It is then picked by itself.',
      'Open the mare, then the Price tab, under “Inputs”, section “Foal at foot”. “Foal at foot?” is on Auto and switches to Yes when the page shows a foal. Otherwise set it to Yes.',
      'To use another foal or value, pick it under “Foal (recently viewed)” or type it into “or: foal value”.'
    ]);
    para('The foal’s value is added to the mare’s price. How much of it counts is set in Settings, Foals.');
    h('Pregnant mares and the stallion');
    steps([
      'Open the stallion’s page once, unless he is found automatically.',
      'Open the mare, then the Price tab, under “Inputs”, section “Pregnancy”. “Pregnant?” is on Auto and switches to Yes for a pregnant mare. Otherwise set it to Yes.',
      'The stallion is taken from the mare’s pedigree and shown as “Auto: name”. If not, pick him under “Sire (recently viewed)” or type his value into “or: sire value”.',
      'Choose the “Surcharge method”: Average (own stallion) uses the average of mare and stallion; Stud fee (external) uses his stud fee, which you can enter under “Stud fee paid”.',
      '“Unborn foal” is on Auto and takes the sex from the Info tab, if the foal was tested. You can also set it to Filly, Colt or Untested. Colt and Untested get the stallion deduction.'
    ]);
    h('What the price is based on');
    para('Mostly on how good the horse is compared with the best horses in the game: conformation, GP and its strongest disciplines. On top come extras and deductions: ratings (VG, G+, G, BA), colour genes, clean lines, inbreeding (COI) and, for mares, a foal or a pregnancy.');
    para('The recommended discipline is the one where the horse’s percentage is closest to the game’s best value for that discipline, not the one with the highest percentage. There is always a recommendation.');
    para('The prices are a recommendation, not a rule. The current factors were worked out with a lot of testing and in talks with many players. Everyone may change them in the settings.');
    h('Settings');
    para('The link “Settings” at the bottom of this panel opens them. Records holds the best values in the game, which every horse is measured against (raised by itself when a better horse is seen). The other tabs are Prices, Bonuses, Competition, Stud fee, Foals, Reading (which conformation value counts) and Price table (a look at what your settings result in). Every breed has its own settings; only the currencies (DP, FT, WT) are shared. “Back up / restore settings” at the bottom of the settings page saves them or moves them to another device.');
    h('Your data');
    para(chrome.hrpcReport ? 'All values stay in your own browser. The only thing that can be sent is a top-3 result you may report (Settings, Records, “Report new records”): breed, sex, value, horse name and horse ID, and only if you agree. By default the tool asks first; you can also send automatically or never.' : 'All values stay in your own browser. Nothing is sent anywhere.');
  }
  /* tab "Disciplines": all disciplines in the order of their level, with percentage */
  function renderDiscView() {
    if (tab !== 'disc') return;
    const rec = horses[curId];
    ui.discWrap.textContent = '';
    if (!rec) return;
    const m = P.calcHorse(inputsOf(rec), S, 'main');
    const ranked = P.bestDiscipline(m.comp).ranked;
    const t = el('table', { class: 'dt' });
    t.appendChild(el('tr', null, ['#', 'Discipline', '%', 'Level'].map(function (x, i) { return el('th', { class: i > 1 ? 'n' : '', text: x }); })));
    ranked.forEach(function (x, i) {
      t.appendChild(el('tr', null, [el('td', { text: String(i + 1) }), el('td', { text: x.name }),
        el('td', { class: 'n', text: x.pct.toFixed(1) + '%' }), el('td', { class: 'n', text: (x.level + 1).toFixed(2) })]));
    });
    m.comp.filter(function (x) { return x.level === null; }).forEach(function (x) {
      t.appendChild(el('tr', { class: 'dim' }, [el('td', { text: '–' }), el('td', { text: x.name }),
        el('td', { class: 'n', text: x.pct === null ? '–' : x.pct.toFixed(1) + '%' }), el('td', { class: 'n', text: x.pct === null ? 'no value' : 'no top set' })]));
    });
    ui.discWrap.appendChild(t);
    /* radar of the main horse only (no foals), % of the game top, scale from 60 % */
    const d = chartHorses(rec), dd = { male: d.male, main: d.main, foal: null, sire: null };
    const dLab = S.disciplines.map(function (x) { return ABBR[x.name] || x.name.slice(0, 2).toUpperCase(); }), dTop = S.disciplines.map(function (x) { return x.top; });
    const dVal = function (h) { return S.disciplines.map(function (_, i) { return isNum(h.disc[i]) ? Number(h.disc[i]) : null; }); };
    ui.discWrap.appendChild(radarChart(dLab, seriesFor(dd, dVal, dTop)));
    ui.discWrap.appendChild(el('div', { class: 'note', text: 'Ratio to the breed top (outer ring = 100 %). The scale starts at 60 %.' }));
  }

  /* tab "Charts": the same comparisons as the spreadsheet - everything as % of the game top (top = 100), scale from 60 %, no numbers on the axis */
  const COL = { top: '#ddd8cc', mare: '#3e8683', stal: '#266874', foal: '#ebb29f', unb: '#cb775f' };
  const ABBR = { 'Dressage': 'DR', 'Endurance': 'EN', 'Flat Racing': 'FR', 'Western Reining': 'WR', 'Driving': 'DV', 'Eventing': 'EV', 'Show Jumping': 'SJ' };
  const CMIN = 60, CMAX = 105;
  function chartWidth(v) { return Math.max(0, Math.min(100, (v - CMIN) / (CMAX - CMIN) * 100)); }
  function chartHorses(rec) {
    const c = buildCtx(rec), o = rec.opts, main = inputsOf(rec);
    const out = { male: main.sex === 'Stallion', main: main, foal: null, sire: null };
    if (!out.male) {   // foal / unborn foal only with the switch on (Yes) and the horse found
      if (c.foalAtFoot && c.foalId && horses[c.foalId]) out.foal = inputsOf(horses[c.foalId]);
      if (c.pregnant && c.sireId && horses[c.sireId]) out.sire = inputsOf(horses[c.sireId]);
    }
    return out;
  }
  /* one category: one line per horse, highest value first = bar (share of the game top) with the name inside and, small and light on the right, the value itself */
  function inkOn(hex) { const n = parseInt(String(hex).slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1e3c3e' : '#fff'; }
  function chartRow(label, top, list, dec) {
    const bars = el('div', { class: 'bars' });
    list.filter(function (x) { return isNum(x.v) && top > 0; }).sort(function (a, b) { return b.v - a.v; }).forEach(function (x) {
      bars.appendChild(el('div', { class: 'brow' }, [
        el('div', { class: 'bt' }, [el('div', { class: 'bar', style: 'width:' + chartWidth(x.v / top * 100).toFixed(1) + '%;background:' + x.color + ';color:' + inkOn(x.color), text: x.name || '' })]),
        el('span', { class: 'bv', text: Number(x.v).toFixed(dec) })]));
    });
    return el('div', { class: 'cat' }, [el('span', { class: 'nm', text: label }), bars]);
  }
  function avgOf(a, b) { return isNum(a) && isNum(b) ? (Number(a) + Number(b)) / 2 : (isNum(a) ? Number(a) : (isNum(b) ? Number(b) : null)); }
  /* chart styles: bars / lines / radar (SVG, no library). A series = {color, vals:[ratio in % of the top or null]} */
  const SVGNS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, kids) {
    const n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (k) { n.appendChild(k); });
    return n;
  }
  function clampR(v) { return Math.max(CMIN, Math.min(CMAX, v)); }
  function pathOf(pts) {   // pts: [[x,y]|null]; gaps break the line
    let d = '', pen = false;
    pts.forEach(function (p) { if (!p) { pen = false; return; } d += (pen ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); pen = true; });
    return d;
  }
  function radarChart(labels, series) {
    const S0 = 230, cx = S0 / 2, cy = S0 / 2 + 2, rad = 80, n = labels.length;
    const ang = function (i) { return -Math.PI / 2 + 2 * Math.PI * i / n; };
    const P_ = function (i, v) { const r = rad * (clampR(v) - CMIN) / (CMAX - CMIN); return [cx + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))]; };
    const svg = sv('svg', { viewBox: '0 0 ' + S0 + ' ' + (S0 + 4), width: '100%', class: 'svgc', style: 'max-width:300px;display:block;margin:0 auto' });
    [70, 80, 90, 100].forEach(function (g) {   // web rings (no numbers)
      svg.appendChild(sv('polygon', { points: labels.map(function (_, i) { return P_(i, g).map(function (z) { return z.toFixed(1); }).join(','); }).join(' '), fill: g === 70 ? '#f6f9f9' : 'none', stroke: '#dde6e6', 'stroke-width': 1 }));
    });
    labels.forEach(function (t, i) {
      const e = P_(i, CMAX), a = ang(i), lx = cx + (rad + 16) * Math.cos(a) * (CMAX - CMIN) / (CMAX - CMIN), ly = cy + (rad + 16) * Math.sin(a);
      svg.appendChild(sv('line', { x1: cx, y1: cy, x2: e[0].toFixed(1), y2: e[1].toFixed(1), stroke: '#dde6e6', 'stroke-width': 1 }));
      const tx = sv('text', { x: lx.toFixed(1), y: (ly + 3.5).toFixed(1), 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: '#1e3c3e' }); tx.textContent = t; svg.appendChild(tx);
    });
    series.forEach(function (s) {
      if (!s.vals.every(isNum)) return;
      svg.appendChild(sv('polygon', { points: s.vals.map(function (v, i) { return P_(i, v).map(function (z) { return z.toFixed(1); }).join(','); }).join(' '), fill: s.top ? 'none' : s.color, 'fill-opacity': s.top ? 0 : 0.12, stroke: s.color, 'stroke-width': s.top ? 1.5 : 2.2, 'stroke-linejoin': 'round' }));
    });
    return svg;
  }
  function seriesFor(d, valsOf, tops) {   // valsOf(horse) -> array of raw values, tops -> array of tops
    const ratio = function (arr) { return arr.map(function (v, i) { return isNum(v) && tops[i] > 0 ? Number(v) / tops[i] * 100 : null; }); };
    const main = valsOf(d.main), sire = d.sire ? valsOf(d.sire) : null;
    const out = [{ color: COL.top, top: true, vals: tops.map(function () { return 100; }) }, { color: d.male ? COL.stal : COL.mare, vals: ratio(main) }];
    if (d.foal) out.push({ color: COL.foal, vals: ratio(valsOf(d.foal)) });
    if (sire) out.push({ color: COL.unb, vals: ratio(main.map(function (v, i) { return avgOf(v, sire[i]); })) });
    return out;
  }
  /* price composition for mares with foal at foot and/or pregnancy: shown in the price block (nothing for stallions / mares without foal) */
  function compositionEl(r) {
    if (r.horse.male) return null;
    const parts = [['Mare', r.horse.own, COL.mare], ['Foal at foot', r.foalAdd || 0, COL.foal], ['Pregnancy', r.pregAdd || 0, COL.unb]].filter(function (x) { return x[1] > 0; });
    if (parts.length < 2) return null;
    const total = parts.reduce(function (s, x) { return s + x[1]; }, 0);
    const stk = el('div', { class: 'stk' });
    parts.forEach(function (x) { stk.appendChild(el('span', { text: x[1] / total >= 0.08 ? P.shortPrice(x[1], S) : '', style: 'width:' + (x[1] / total * 100).toFixed(1) + '%;background:' + x[2] + ';color:' + (x[2] === COL.foal ? '#1e3c3e' : '#fff') })); });
    return el('div', { class: 'cmp' }, [stk, el('div', { class: 'note', text: parts.map(function (x) { return x[0] + ' ' + Math.round(x[1] / total * 100) + ' %'; }).join('  ·  ') })]);
  }
  const CCOL = ['#d2a96a', '#8fa58b', '#7d6b91', '#4f7fa3', '#b08968'];
  function renderChartView() {
    if (tab !== 'charts') return;
    const rec = horses[curId];
    const keep = { focus: false, sel: 0, top: 0 };      // the list of horses stays open and keeps focus, scroll and text over a refresh
    try { const oi = ui.chartWrap.querySelector('input.addq'), ol = ui.chartWrap.querySelector('.addl'); if (oi) { keep.focus = ui.chartWrap.getRootNode().activeElement === oi; keep.sel = oi.selectionStart || 0; } if (ol) keep.top = ol.scrollTop; } catch (e) { /* ignore */ }
    ui.chartWrap.textContent = '';
    if (!rec) return;
    const d = chartHorses(rec), w = ui.chartWrap, brOf = function (r) { return (r.manual && r.manual.breed) || r.auto.breed || ''; };
    /* the horses of the comparison: this page's horse first, then the others of the list */
    const mem = [{ id: rec.id, rec: rec, inp: d.main, color: d.male ? COL.stal : COL.mare, main: true, name: rec.auto.name || rec.id }];
    cmp.list.forEach(function (e) {
      const r = horses[e.id]; if (!r || e.id === curId || r.auto.gp == null) return;
      mem.push({ id: e.id, rec: r, inp: inputsOf(r), color: CCOL[(mem.length - 1) % CCOL.length], pin: e.pin, name: r.auto.name || r.id });
    });
    const sh = mem.slice(0, 6);
    if (!uiPref.hidePrices) { const gz0 = gaugeSection(rec); if (gz0) w.appendChild(gz0); }      // first item of the Compare tab while prices are shown
    /* list of horses with pin switch */
    const lst = el('div', { class: 'cl' });
    sh.forEach(function (m) {
      const pinned = m.main ? !!(cmpFind(m.id) && cmpFind(m.id).pin) : !!m.pin;
      const pb = el('button', { class: 'pin' + (pinned ? ' on' : ''), text: pinned ? 'Pinned' : 'Temporary', title: pinned ? 'Stays when you open another horse. Tap to let it go with the next horse.' : 'Goes away with the next horse. Tap to keep it.',
        onclick: function () { cmpToggle(m.id); renderChartView(); } });
      lst.appendChild(el('div', { class: 'cr' }, [el('span', { class: 'sw', style: 'background:' + m.color }),
        el('a', { class: 'cn', href: 'https://www.horsereality.com/horses/' + m.id + '/', target: '_blank', rel: 'noopener', title: 'Open the horse', text: (m.main ? 'This horse: ' : '') + m.name }), pb,
        m.main ? el('span', { class: 'xx' }) : el('button', { class: 'xb', text: '✕', title: 'Remove', onclick: function () { cmpRemove(m.id); renderChartView(); } })]));
    });
    w.appendChild(lst);
    const cand = otherHorses().filter(function (r) { return !cmpFind(r.id) && (!brOf(r) || !brOf(rec) || brOf(r) === brOf(rec)); });
    if (sh.length >= 6) w.appendChild(el('div', { class: 'note', text: 'Up to 6 horses can be compared.' }));
    else if (cand.length) {
      w.appendChild(el('button', { class: 'addb' + (cmpPick.open ? ' on' : ''), text: cmpPick.open ? 'Close the list' : '+ Add a horse to compare ...',
        onclick: function () { cmpPick.open = !cmpPick.open; if (!cmpPick.open) cmpPick.q = ''; renderChartView(); } }));
      if (cmpPick.open) {
        const box = el('div', { class: 'addp' });
        const inp = el('input', { class: 'addq', type: 'text', placeholder: 'Type a name to search ...', autocomplete: 'off' });
        inp.value = cmpPick.q;
        const lst2 = el('div', { class: 'addl' });
        const fill = function () {
          lst2.textContent = '';
          const q = cmpPick.q.trim().toLowerCase();
          const hit = cand.filter(function (r) { return !q || String(r.auto.name || '').toLowerCase().indexOf(q) >= 0 || String(r.id).indexOf(q) >= 0; });
          if (!hit.length) lst2.appendChild(el('div', { class: 'note', text: q ? 'No horse with this name. Only horses you opened before are listed.' : 'No other horse yet.' }));
          hit.forEach(function (r) {
            lst2.appendChild(el('button', { class: 'addo', onclick: function () { cmpAdd(r.id); renderChartView(); } }, [el('span', { text: r.auto.name || r.id }), el('em', { text: r.auto.confAllTime ? String(r.auto.confAllTime) : '' })]));
          });
        };
        inp.addEventListener('input', function () { cmpPick.q = inp.value; fill(); });
        fill();
        box.appendChild(inp); box.appendChild(lst2); w.appendChild(box);
        if (keep.focus) { try { inp.focus(); inp.setSelectionRange(keep.sel, keep.sel); } catch (e) { /* ignore */ } }
        lst2.scrollTop = keep.top;
      }
    } else w.appendChild(el('div', { class: 'note', text: 'Open other horses of this breed once, and they can be added here.' }));
    /* score for the ratings: where each compared horse stands among the horses with exactly its own twelve ratings (0 to 100 %), so horses with different ratings can be compared */
    if (sh.length > 1) {
      const rows = sh.map(function (m, i) { return { m: m, i: i, v: ratingView(m.rec) }; });
      rows.sort(function (x, y) { const a = x.v && x.v.pos !== null ? x.v.pos : -1, b = y.v && y.v.pos !== null ? y.v.pos : -1; return b - a || x.i - y.i; });
      w.appendChild(el('div', { class: 'sec', text: 'Score for the ratings' }));
      const box = el('div', { class: 'rv' });
      rows.forEach(function (q) {
        const v = q.v, m = q.m, pct = v && v.pos !== null ? Math.round(v.pos / 5 * 100) : null;
        let right;
        if (pct !== null) right = [el('div', { class: 'rt' }, [el('i', { style: 'width:' + pct + '%;background:' + m.color })]), el('span', { class: 'rp', text: pct + ' %' })];
        else right = [el('div', { class: 'rt' }), el('span', { class: 'rp na', text: !v ? 'no ratings read' : (v.e && v.e.n < 5 ? 'too few horses' : (v.state === 'loading' ? 'loading ...' : 'no data')) })];
        box.appendChild(el('div', { class: 'rr', title: v && v.e ? v.e.n + ' horses with these ratings' + (v.prelim ? ' (preliminary: fewer than 10)' : '') : '' }, [
          el('div', { class: 'rh' }, [el('span', { class: 'sw', style: 'background:' + m.color }), el('b', { text: m.name }), el('em', { text: v ? v.text + ' \u00b7 ' + v.conf.toFixed(3) + (v.prelim && pct !== null ? ' \u00b7 preliminary' : '') : '' })]),
          el('div', { class: 'rb' }, right)]));
      });
      w.appendChild(box);
      w.appendChild(el('div', { class: 'note', text: '100 % = best among all horses reported with exactly these ratings, 0 % = weakest (all-time highest confo, approximate). Sorted from high to low.' }));
    }
    w.appendChild(el('div', { class: 'sec', text: 'Confo, GP and BT' }));
    w.appendChild(el('div', { class: 'note', text: 'Bars: share of the breed top (= 100 %), scale from 60 %. Small numbers: the values.' }));
    const mLab = ['Confo', 'GP', 'BT'], mTop = [S.topConf, S.topGP, S.topBT], mDec = [3, 0, 3];
    const f = [function (h) { return h.conf; }, function (h) { return h.gp; }, function (h) { return (Number(h.gp) / 10 + Number(h.conf)) / 2; }];
    const line = function (top, g) {      // one value per horse: top, this horse, foal, unborn foal, then the compared horses
      const l = [{ v: top, color: COL.top, name: 'Breed top' }, { v: g(sh[0].inp), color: sh[0].color, name: sh[0].name }];
      if (d.foal) l.push({ v: g(d.foal), color: COL.foal, name: 'Foal at foot' });
      if (d.sire) l.push({ v: avgOf(g(d.main), g(d.sire)), color: COL.unb, name: 'Unborn foal' });
      sh.slice(1).forEach(function (m) { l.push({ v: g(m.inp), color: m.color, name: m.name }); });
      return l;
    };
    mLab.forEach(function (lab, k) { w.appendChild(chartRow(lab, mTop[k], line(mTop[k], function (h) { return h ? f[k](h) : null; }), mDec[k])); });
    w.appendChild(el('div', { class: 'sec', text: 'Disciplines' }));
    S.disciplines.forEach(function (dd, i) {
      const g = function (h) { return h && isNum(h.disc[i]) ? Number(h.disc[i]) : null; };
      w.appendChild(chartRow(ABBR[dd.name] || dd.name.slice(0, 2).toUpperCase(), dd.top, line(dd.top, g), 2));
    });
    /* prices of the compared horses */
    if (sh.length > 1 && !uiPref.hidePrices) {
      w.appendChild(el('div', { class: 'sec', text: 'Prices' }));
      const t = el('table', { class: 'dt' });
      t.appendChild(el('tr', null, ['Horse', 'Start', 'Buy Out', 'Best disc.'].map(function (x, i) { return el('th', { class: i ? 'n' : '', text: x }); })));
      const prow = sh.map(function (m) {
        let sb = '-', bo = '-', bd = '-', v = -1;
        try {
          const r = P.calcMain(m.inp, buildCtx(m.rec).ctx, S), b = P.bestDiscipline(r.horse.comp);
          sb = P.shortPrice(r.sb, S); bo = P.shortPrice(r.bo, S); v = Number(r.bo) || 0;
          if (b.best) bd = (ABBR[b.best.name] || b.best.name.slice(0, 2).toUpperCase()) + ' ' + b.best.pct.toFixed(1) + '%';
        } catch (e) { /* ignore */ }
        return { m: m, sb: sb, bo: bo, bd: bd, v: v };
      }).sort(function (x, y) { return y.v - x.v; });      // most expensive first
      prow.forEach(function (q) {
        const m = q.m, sb = q.sb, bo = q.bo, bd = q.bd;
        t.appendChild(el('tr', null, [el('td', null, [el('span', { class: 'sw', style: 'background:' + m.color }), document.createTextNode(' '), el('a', { class: 'tl', href: 'https://www.horsereality.com/horses/' + m.id + '/', target: '_blank', rel: 'noopener', text: m.name })]),
          el('td', { class: 'n', text: sb }), el('td', { class: 'n', text: bo }), el('td', { class: 'n', text: bd })]));
      });
      w.appendChild(t);
    }
  }
  function fitPanel() {      // the panel must not reach under the address bar of the phone browser: leave room above
    if (!ui.panel) return;
    const vv = window.visualViewport, h = (vv && vv.height) || window.innerHeight || 700;
    ui.panel.style.maxHeight = Math.max(260, Math.min(h * 0.8, h - 76 - 130)) + 'px';
  }
  function applyOpen() { ui.panel.style.display = open ? 'block' : 'none'; if (open) fitPanel(); }
  function setVisible(v) { if (!v) releasePad(); if (host) host.style.display = v ? 'block' : 'none'; if (pillHost) { pillHost.style.display = v ? 'block' : 'none'; if (v) placePill(); } }

  function saveRec(rec) { rec.updated = Date.now(); scheduleSave(); }
  /* the 'clean lines' check mark is kept apart from the horse records: only the 80 most recent horses are kept, a check mark of an older horse would be lost */
  let cleanMap = {};
  function setClean(id, on) {
    if (!id) return;
    if (on) cleanMap[id] = Date.now(); else delete cleanMap[id];
    const ids = Object.keys(cleanMap);
    if (ids.length > 3000) ids.sort(function (a, b) { return cleanMap[a] - cleanMap[b]; }).slice(0, ids.length - 3000).forEach(function (k) { delete cleanMap[k]; });
    try { store.set({ [KEY_CLEAN]: cleanMap }); } catch (e) { /* ignore */ }
  }

  /* a numeric/select field row */
  function numField(rec, key, label, step, autoVal, hint, bag) {
    const B = bag || rec.manual;
    const cur = B[key];
    const inp = el('input', { type: 'text', inputmode: 'decimal', placeholder: isNum(autoVal) ? String(autoVal) : '—' });
    usInput(inp);
    if (isNum(cur)) { inp.value = cur; inp.className = 'man'; }
    inp.addEventListener('input', function () {
      if (inp.value === '') { delete B[key]; inp.className = ''; } else { B[key] = usNum(inp.value); inp.className = 'man'; }
      saveRec(rec); renderResult();
    });
    const row = el('div', { class: 'row' }, [el('label', { text: label }), inp]);
    return hint ? [row, el('div', { class: 'hint', text: hint })] : [row];
  }
  function discField(rec, i) {
    const cur = rec.manual.disc && rec.manual.disc[i];
    const autoVal = rec.auto.disc[i];
    const inp = el('input', { type: 'text', inputmode: 'decimal', placeholder: isNum(autoVal) ? String(autoVal) : '—' });
    usInput(inp);
    if (isNum(cur)) { inp.value = cur; inp.className = 'man'; }
    inp.addEventListener('input', function () {
      rec.manual.disc = rec.manual.disc || [];
      if (inp.value === '') { rec.manual.disc[i] = null; inp.className = ''; } else { rec.manual.disc[i] = usNum(inp.value); inp.className = 'man'; }
      saveRec(rec); renderResult();
    });
    return el('div', { class: 'row' }, [el('label', { text: S.disciplines[i].name + ' %' }), inp]);
  }
  function selField(rec, store_, key, label, options, current, onChange) {
    const sel = el('select');
    options.forEach(function (o) {
      const opt = el('option', { value: o[0], text: o[1] });
      if (String(o[0]) === String(current === undefined || current === null ? '' : current)) opt.selected = true;
      sel.appendChild(opt);
    });
    if (sel.value !== '') sel.className = 'man';
    sel.addEventListener('change', function () {
      if (sel.value === '') delete store_[key]; else store_[key] = sel.value;
      sel.className = sel.value === '' ? '' : 'man';
      saveRec(rec); if (onChange) onChange(); renderResult();
    });
    return el('div', { class: 'row' }, [el('label', { text: label }), sel]);
  }

  function renderForm() {
    const rec = horses[curId]; if (!rec) return;
    const a = rec.auto;
    const fr = { top: document.createDocumentFragment(), page: document.createDocumentFragment(), disc: document.createDocumentFragment(), col: document.createDocumentFragment() };
    let f = fr.top;                              // sections are collected in the order they are shown: what the player usually types in comes first
    ui.form.textContent = '';
    const add = function (arr) { arr.forEach(function (n) { f.appendChild(n); }); };
    const gAl = geneInfo(a);
    const confAuto = S.confSource === 'maxRange' ? a.confMaxRange : a.confAllTime;

    (function () {
      const cb = el('input', { type: 'checkbox' }); cb.checked = !!rec.manual.cleanLines;
      cb.addEventListener('change', function () { if (cb.checked) rec.manual.cleanLines = true; else delete rec.manual.cleanLines; setClean(rec.id, cb.checked); saveRec(rec); renderResult(); });
      f.appendChild(el('label', { class: 'chk' }, [cb, document.createTextNode(' Clean lines (price × ' + S.cleanLinesFactor + ')')]));
      f.appendChild(el('div', { class: 'hint', text: 'Clean lines: no very popular lines in the pedigree.' }));
    })();
    f = fr.page;
    f.appendChild(el('div', { class: 'sec', text: 'Horse (read from the page)' }));
    const brNames = Object.keys(P.normalizeStore(rawStore).breeds); if (brNames.indexOf(P.DEFAULT_BREED) < 0) brNames.push(P.DEFAULT_BREED); brNames.sort();
    if (rec.manual.breed && brNames.indexOf(rec.manual.breed) < 0) brNames.push(rec.manual.breed);
    f.appendChild(selField(rec, rec.manual, 'breed', 'Breed', [['', 'Auto (' + (a.breed || 'not found on this page') + ')']].concat(brNames.map(function (n) { return [n, n]; })), rec.manual.breed, function () { applyBreed(rec.manual.breed || rec.auto.breed); renderForm(); }));
    f.appendChild(selField(rec, rec.manual, 'sex', 'Sex', [['', 'Auto (' + (a.sex || 'not found: Mare') + ')'], ['Mare', 'Mare'], ['Stallion', 'Stallion']], rec.manual.sex, renderForm));
    add(numField(rec, 'conf', 'Conformation score', '0.001', confAuto, S.confSource === 'maxRange' ? 'using max range' : 'using all-time high'));
    add(numField(rec, 'gp', 'Genetic potential', '1', a.gp));
    add(numField(rec, 'vg', 'Very Good (count)', '1', a.vg));
    add(numField(rec, 'gplus', 'Good+ (count)', '1', a.gplus));
    add(numField(rec, 'g', 'Good (count)', '1', a.g));
    add(numField(rec, 'ba', 'Below Average (count)', '1', a.ba));
    add(numField(rec, 'coi', 'COI %', '0.01', a.coi));

    f = fr.disc;
    f.appendChild(el('div', { class: 'sec', text: 'Competition suitability %' }));
    for (let i = 0; i < 7; i++) f.appendChild(discField(rec, i));

    const male = inputsOf(rec).sex === 'Stallion';
    const geneRowsUI = S.genes.filter(function (g) { return g.symbol && (g.pct > 0 || g.stud > 0); });
    if (geneRowsUI.length) {
      /* hidden genes first (they are not on the Colour tab, so they are typed in by hand), then the sections of the Colour tab in the order of that table */
      const LAYOUT = [
        { title: 'Hidden genes (enter these yourself)', syms: ['f', 'STY', 'At', 'A+'], rest: true },
        { title: 'Colours & modifiers', syms: ['E', 'e', 'A', 'a', 'G', 'g'] },
        { title: 'Dilutions', syms: ['CR', 'prl', 'D', 'Ch', 'CH', 'Z', 'z'] },
        { title: 'White patterns', syms: ['OLW', 'O', 'SW1', 'RN', 'W10', 'W20'] }
      ];
      const placed = {}, groups = LAYOUT.map(function (L) { return { title: L.title, rows: [] }; });
      LAYOUT.forEach(function (L, gi) {
        L.syms.forEach(function (s) { geneRowsUI.forEach(function (g) { if (g.symbol === s && !placed[g.symbol]) { placed[g.symbol] = 1; groups[gi].rows.push(g); } }); });
      });
      geneRowsUI.forEach(function (g) { if (!placed[g.symbol]) { placed[g.symbol] = 1; groups[0].rows.push(g); } });   // genes the Colour table does not list (e.g. rb) count as hidden
      const mapA = geneInfo(a).map;
      let first = true;
      let colHead = false;
      groups.forEach(function (gr, gi) {
        if (!gr.rows.length) return;
        f = gi === 0 ? fr.top : fr.col;
        if (gi === 0) {
          f.appendChild(el('div', { class: 'sec', text: gr.title }));
          f.appendChild(el('div', { class: 'hint', text: 'Genes: 1 = one allele, 2 = homozygous. Hidden genes cannot be seen on the page.' }));
        } else {
          if (!colHead) { colHead = true; f.appendChild(el('div', { class: 'sec', text: 'Colours' })); f.appendChild(el('div', { class: 'hint', text: 'Read from the Colour tab of the horse. Change a value only if it is wrong.' })); }
          f.appendChild(el('div', { class: 'sec sub', text: gr.title }));
        }
        gr.rows.forEach(function (g) {
          const info = (g.pct > 0 ? '+' + Math.round(g.pct * 1000) / 10 + '%' : 'no bonus') + (g.stud > 0 ? ' · stud ' + g.stud + ' HRC' : '');
          add(numField(rec, 'ga_' + g.symbol, g.symbol + ' (' + info + ')', '1', (a.geneTokens || a.colourMap) ? (mapA[g.symbol] || 0) : undefined,
            first && !a.geneTokens && !a.colourMap ? 'gene line not found on the page' : undefined));
          first = false;
        });
      });
    }
    if (!male) {
      f = fr.top;
      const lv = live[rec.id] || {};
      const o = rec.opts;
      f.appendChild(el('div', { class: 'sec', text: 'Foal at foot' }));
      f.appendChild(selField(rec, o, 'foalAtFoot', 'Foal at foot?', [['', 'Auto (' + (lv.foal ? 'Yes' : 'No') + ')'], ['Yes', 'Yes'], ['No', 'No']], o.foalAtFoot, renderForm));
      if (o.foalAtFoot ? o.foalAtFoot === 'Yes' : lv.foal) {
        f.appendChild(selField(rec, o, 'foalId', 'Foal (recently viewed)', [['', rec.foalId && horses[rec.foalId] && horses[rec.foalId].auto.gp != null ? 'Auto: ' + labelOf(horses[rec.foalId]) : '— pick —']].concat(otherHorses().map(function (r) { return [r.id, labelOf(r)]; })), o.foalId));
        add(numField(rec, 'foalOwnManual', 'or: foal value', '1', undefined, undefined, o));
      }
      f.appendChild(el('div', { class: 'sec', text: 'Pregnancy' }));
      f.appendChild(selField(rec, o, 'pregnant', 'Pregnant?', [['', 'Auto (' + (lv.pregnant ? 'Yes' : 'No') + ')'], ['Yes', 'Yes'], ['No', 'No']], o.pregnant, renderForm));
      if (o.pregnant ? o.pregnant === 'Yes' : lv.pregnant) {
        f.appendChild(selField(rec, o, 'method', 'Surcharge method', [['Average', 'Average (own stallion)'], ['Stud fee', 'Stud fee (external)']], o.method || 'Average'));
        const ctxInfo = buildCtx(rec);
        const sireOpts = [['', ctxInfo.sireAuto ? 'Auto: ' + labelOf(horses[ctxInfo.sireId]) : '— pick —']]
          .concat(otherHorses().map(function (r) { return [r.id, labelOf(r)]; }));
        f.appendChild(selField(rec, o, 'sireId', 'Sire (recently viewed)', sireOpts, o.sireId));
        f.appendChild(el('div', { class: 'hint', text: lv.sireId && !horses[lv.sireId] ? "Sire's page (ID " + lv.sireId + ") not seen yet - open it once." : (lv.sireConf && !ctxInfo.sireId ? 'Page says: sire ' + lv.sireConf + ' - open his page once so he appears in the list.' : (!lv.sireId && !lv.sireConf && lv.pregnant ? 'Open the Info tab of this mare once (block \u201cPregnancy\u201d), then the tool knows the sire.' : '')) }));
        add(numField(rec, 'sireOwnManual', 'or: sire value', '1', undefined, undefined, o));
        add(numField(rec, 'paidFee', 'Stud fee paid (optional)', '1', undefined, undefined, o));
        f.appendChild(selField(rec, o, 'unbornSex', 'Unborn foal', [['', 'Auto (' + ((rec.preg && rec.preg.sex) || 'Untested') + ')'], ['Untested', 'Untested'], ['Filly', 'Filly'], ['Colt', 'Colt']], o.unbornSex));
      }
    }
    f = ui.form;
    ['top', 'page', 'disc', 'col'].forEach(function (k) { f.appendChild(fr[k]); });
    f.appendChild(el('button', { text: 'Clear my overrides for this horse', onclick: function () { rec.manual = {}; rec.opts = {}; setClean(rec.id, false); saveRec(rec); renderForm(); renderResult(); } }));
  }

  /* ---- pill position: top right inside the horse picture, level with the status pills ("Stud or semen", "For sale" ...).
   * It is an absolutely positioned element of the page (document coordinates), so it scrolls with the picture.
   * The picture is found through its "View in DB" button; without it the pill falls back to a fixed spot at the bottom right. */
  let heroEl = null, heroAt = 0;
  function findHero() {
    const now = Date.now();
    if (heroEl && heroEl.isConnected && now - heroAt < 5000) return heroEl;
    heroEl = null; heroAt = now;
    /* anchors inside the picture: the "View in DB" button (own horses) or the status pill / BETA button (horses of other players) */
    const cands = [], isAnchor = function (t) { return /View in DB/.test(t) || /^\s*BETA\s*$/.test(t) || /^\s*(For sale|Stud or semen|Not for sale|Auction)\s*$/i.test(t); };
    let seen = 0;
    try {
      deepEach(document, function (e) {
        if (cands.length > 8 || ++seen > 6000 || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/.test(e.tagName)) return;
        for (let i = 0; i < e.childNodes.length; i++) { const n = e.childNodes[i]; if (n.nodeType === 3 && isAnchor(n.nodeValue)) { cands.push(e); break; } }
      });
    } catch (e) { return null; }
    for (let c = 0; c < cands.length && !heroEl; c++) {
      let a = cands[c];
      for (let k = 0; a && k < 25; k++) {
        const r = a.getBoundingClientRect();
        if (r.width >= window.innerWidth * 0.85 && r.height >= 180 && r.height <= 800) { heroEl = a; break; }
        a = a.parentElement || (a.getRootNode && a.getRootNode().host) || null;
      }
    }
    return heroEl;
  }
  /* right edge and bottom of the status pills at the top of the picture (text of the pills + their padding) */
  function pillsBand(hero) {
    let right = 0, bottom = 0;
    const hr = hero.getBoundingClientRect();
    try {
      deepEach(hero, function (e) {
        if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName)) return;
        for (let i = 0; i < e.childNodes.length; i++) {
          const n = e.childNodes[i];
          if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
          const rg = document.createRange(); rg.selectNodeContents(n);
          const r = rg.getBoundingClientRect();
          if (r.width > 0 && r.top >= hr.top && r.top < hr.top + 40 && r.bottom < hr.top + 60) { right = Math.max(right, r.right + 12); bottom = Math.max(bottom, r.bottom + 10); }
        }
      });
    } catch (e) { /* ignore */ }
    return { right: right, bottom: bottom };
  }
  let pillMode = '-', pillErr = '', pillWhy = '', inflowFail = 0;
  function fixedPill() {   // fallback: fixed bottom right
    releasePad();
    const st = pillHost.style, bodyEl = document.body || document.documentElement;
    if (pillHost.parentNode !== bodyEl) bodyEl.appendChild(pillHost);
    st.display = 'block'; st.width = ''; st.position = 'fixed'; st.right = '10px'; st.bottom = '76px'; st.left = 'auto'; st.top = 'auto'; st.zIndex = '2147483646';
    ui.fab.classList.remove('hbar'); ui.fab.classList.remove('desk'); ui.fab.style.width = ''; ui.fab.style.maxWidth = '80vw'; pillMode = 'fixed';
  }
  /* desktop layout: the text lies inside the picture and the tab row (Care / Info / Colour ...) starts right below it.
   * The bar sits (absolute) directly above the tab row, and the row is moved down by the height of the bar (margin). */
  const TB_UP = 4;   // desktop: the bar sits a few px higher so that the light edge of the picture does not show
  let tbEl = null, tbPrev = '', tbBase = 0, tbM = 0, tbFail = 0, tbWhy = '';
  function releaseTabs() { if (tbEl) { try { tbEl.style.marginTop = tbPrev; } catch (e) { /* ignore */ } } tbEl = null; }
  function parentOf(n) { return n.parentElement || (n.getRootNode && n.getRootNode().host) || null; }
  function leafByText(txt, nearTop) {
    let best = null;
    deepEach(document, function (e) {
      if (e.childElementCount > 3) return;
      let t = ''; for (let i = 0; i < e.childNodes.length; i++) if (e.childNodes[i].nodeType === 3) t += e.childNodes[i].nodeValue;
      if (t.trim() !== txt) return;
      const r = e.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) return;
      if (nearTop != null && Math.abs(r.top - nearTop) > 45) return;
      if (!best) best = e;
    });
    return best;
  }
  function findTabRow() {
    const col = leafByText('Colour'); if (!col) return null;
    const top = col.getBoundingClientRect().top;
    let hits = 0;
    ['Care', 'Info', 'Stats', 'Foals'].forEach(function (w) { if (leafByText(w, top)) hits++; });
    if (hits < 3) return null;
    let n = col, best = null;
    for (let k = 0; k < 14 && n; k++) {
      const p = parentOf(n);
      if (!p || p === document.body || p === document.documentElement || p.nodeType !== 1) break;
      const r = p.getBoundingClientRect();
      if (r.height > 140 || r.width > window.innerWidth + 2) break;
      best = p; n = p;
    }
    return best;
  }
  function tabsLayout(row) {
    const st = pillHost.style, bodyEl = document.body || document.documentElement;
    if (pillHost.parentNode !== bodyEl) bodyEl.appendChild(pillHost);
    ui.fab.classList.remove('stack'); ui.fab.classList.add('hbar'); ui.fab.style.maxWidth = 'none'; ui.fab.style.width = '100%';
    const r = row.getBoundingClientRect();
    st.display = 'block'; st.position = 'absolute'; st.right = 'auto'; st.bottom = 'auto'; st.zIndex = '900'; st.flex = ''; st.alignSelf = ''; st.gridColumn = ''; st.minWidth = '';
    st.left = Math.round(r.left + window.pageXOffset) + 'px'; st.width = Math.round(r.width) + 'px';
    ui.fab.classList.toggle('desk', r.width >= 720);
    return r;
  }
  function tabsUpdate() {
    const r = tabsLayout(tbEl);
    const h = Math.ceil(ui.fab.getBoundingClientRect().height);
    if (!(h > 10 && h < 260)) return;
    const orig = r.top - (tbM - tbBase), want = Math.ceil(tbBase + h) - TB_UP;
    if (Math.abs(want - tbM) > 1) { tbEl.style.marginTop = want + 'px'; tbM = want; }
    pillHost.style.top = Math.round(orig + window.pageYOffset - TB_UP) + 'px';
  }
  function tabsPlace() {
    if (tbFail >= 3) return false;
    if (tbEl && tbEl.isConnected && pillMode === 'tabs') { tabsUpdate(); fitBar(); return true; }
    const row = findTabRow();
    if (!row) { tbWhy = 'tab row not found'; return false; }
    releasePad();
    if (pillHost.parentNode) pillHost.parentNode.removeChild(pillHost);
    const r0 = tabsLayout(row);
    const h = Math.ceil(ui.fab.getBoundingClientRect().height);
    if (!(h > 10 && h < 260)) { tbWhy = 'bar height ' + h; tbFail++; return false; }
    const brd = leafByText('Breed', r0.top + 20), b0 = brd ? brd.getBoundingClientRect().top : null;
    const prev = row.style.marginTop, base = parseFloat(getComputedStyle(row).marginTop) || 0, want = Math.ceil(base + h) - TB_UP;
    row.style.marginTop = want + 'px';
    const r1 = row.getBoundingClientRect(), moved = r1.top - r0.top;
    const bMoved = brd ? brd.getBoundingClientRect().top - b0 : moved;
    if (Math.abs(moved - (want - base)) > 6 || Math.abs(bMoved - (want - base)) > 6) {
      row.style.marginTop = prev; tbFail++;
      tbWhy = 'tab row ' + row.tagName + ' moved ' + Math.round(moved) + ', buttons ' + Math.round(bMoved) + ' of ' + (want - base);
      if (pillHost.parentNode) pillHost.parentNode.removeChild(pillHost);
      return false;
    }
    tbEl = row; tbPrev = prev; tbBase = base; tbM = want; pillMode = 'tabs';
    pillHost.style.top = Math.round(r0.top + window.pageYOffset - TB_UP) + 'px';
    pillWhy = 'desktop: above tab row (' + row.tagName + ' ' + Math.round(r0.width) + 'x' + Math.round(r1.height) + '), bar ' + h;
    fitBar();
    return true;
  }

  /* a big layer of the site itself (opened phone menu, dialog) covers the page: the bar steps back until it is closed */
  function siteLayerOpen() {
    try {
      const vw = document.documentElement.clientWidth, vh = window.innerHeight;
      if (vw >= 700) return false;
      const hero = (function () { try { return findHero(); } catch (e) { return null; } })();
      const pts = [[vw / 2, vh * 0.3], [vw / 2, vh * 0.6], [vw * 0.12, vh * 0.45], [vw * 0.88, vh * 0.8]];
      for (let i = 0; i < pts.length; i++) {
        const stack = document.elementsFromPoint(pts[i][0], pts[i][1]);
        for (let j = 0; j < stack.length; j++) {
          for (let e = stack[j]; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
            if (e === pillHost || e === host || e.contains(pillHost) || (hero && e.contains(hero))) break;
            const cs = getComputedStyle(e);
            if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
            if (cs.position === 'absolute' && !(parseInt(cs.zIndex, 10) >= 1)) continue;
            if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) < 0.5) continue;
            const r = e.getBoundingClientRect();
            if (r.width < vw * 0.85 || r.height < vh * 0.5 || (cs.position === 'absolute' && r.height > vh * 3)) continue;
            const m = /rgba?\(([^)]+)\)/.exec(cs.backgroundColor || ''), a = m ? (m[1].split(',')[3] === undefined ? 1 : parseFloat(m[1].split(',')[3])) : 0;
            if (a >= 0.9) return true;
          }
        }
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  function placePill() {
    if (!pillHost || !ui.fab || pillHost.style.display === 'none') return;
    const cov = siteLayerOpen();
    if (cov !== (pillHost.style.visibility === 'hidden')) pillHost.style.visibility = cov ? 'hidden' : '';
    if (cov) return;
    placePillSafe();
  }
  /* placePill2 with the browser's scroll anchoring switched off (it moves the page back when the bar is put in above the visible part, and the bar's position checks then fail: the bar fell back to the floating one);
     the page is kept in place by hand instead */
  function placePillSafe() {
    const root = document.documentElement, y0 = window.scrollY;
    let wasH = 0;
    if (pillHost.isConnected && pillHost.style.position === 'static') { const q = pillHost.getBoundingClientRect(); if (q.top + q.height <= 1) wasH = q.height; }
    const prev = root.style.overflowAnchor; root.style.overflowAnchor = 'none';
    try { placePill2(); } catch (e) { pillErr = String(e && e.message || e); try { fixedPill(); } catch (x) { /* ignore */ } }
    root.style.overflowAnchor = prev;
    try {
      let nowH = 0;
      if (pillHost.isConnected && pillHost.style.position === 'static') { const q = pillHost.getBoundingClientRect(); if (q.top + q.height <= 1) nowH = q.height; }
      const d = nowH - wasH;
      if (y0 > 0 && Math.abs(d) > 0.5) window.scrollBy(0, d);
    } catch (e) { /* ignore */ }
  }
  function fallbackPill() {      // no good place for the bar: floating bar, but not while the page is scrolled far down (then the bar waits until the page is scrolled up)
    if (window.scrollY > 250) { try { if (pillHost.parentNode) pillHost.parentNode.removeChild(pillHost); } catch (e) { /* ignore */ } pillMode = '-'; pillWhy = 'scrolled down: bar waits for the place under the picture'; return; }
    fixedPill();
  }
  function placePill2() {
    if (window.innerWidth >= 700 && tabsPlace()) return;
    const hero = findHero();
    const st = pillHost.style;
    if (inflowFail < 3) {
      const sum = findSummary(), tgt = sum && sum.proxy;
      if (!tgt) pillWhy = 'summary-info not found or without visible content';
      if (tgt) {
        if (pillMode === 'below picture' && pillHost.isConnected && pillHost.style.position === 'static' && barFits(pillHost.getBoundingClientRect(), tgt, null)) return;   // still in place
        if (pillMode === 'overlay' && padEl && padEl.isConnected && padEl === sum.el.parentElement) { overlayUpdate(sum); fitBar(); return; }
        releasePad();
        const res = flowInsert(sum);
        if (res.level < 0) {
          const ov = overlayInsert(sum);
          if (ov) { pillMode = 'overlay'; pillWhy = 'summary-info, overlay: bar ' + ov.h + ', picture edge ' + ov.edge + ', block top ' + ov.peTop + ', padding ' + ov.pad + ' (in-flow attempts: ' + res.tried.join(' | ') + ')'; inflowFail = 0; return; }
        }
        if (res.level >= 0) { pillMode = 'below picture'; pillWhy = 'summary-info, level ' + res.level + ' (' + res.tried.join(' | ') + ')'; inflowFail = 0; return; }
        if (window.scrollY <= 250) inflowFail++; pillWhy = 'summary-info found, no level works: ' + res.tried.join(' | ');
        fallbackPill(); return;   // do not guess a worse place
      }
    }
    if (!hero) { fallbackPill(); return; }
    if (pillMode === 'below picture' && !pillHost.isConnected) inflowFail += 3;   // the page threw the bar out again: use the fallback from now on
    const hr = hero.getBoundingClientRect(), M = 9;
    let pic = pictureEnd(hero), ip = null;
    ui.fab.classList.remove('stack');
    if (inflowFail < 3) {
      if (pic && pic.start) ip = normalizeIp(insertionPoint(pic.start, pic.bottom), pic.bottom) || normalizeIp(textInsertion(pic.bottom), pic.bottom);
      if (!ip) { const bb = blockBelow(hero); if (bb) { pic = { start: null, bottom: bb.bottom, via: 'block' }; ip = normalizeIp(bb, bb.bottom); } }
    }
    if (ip && ip.parent && (ip.parent.nodeType === 1 || ip.parent.nodeType === 11)) {
      /* full-width bar directly below the picture, in the page flow */
      ui.fab.classList.add('hbar'); ui.fab.style.maxWidth = 'none'; ui.fab.style.width = '100%';
      st.position = 'static'; st.left = ''; st.top = ''; st.right = ''; st.bottom = ''; st.zIndex = ''; st.display = 'block'; st.width = '100%'; st.alignSelf = 'stretch'; st.flex = '0 0 auto'; st.gridColumn = '1 / -1'; st.minWidth = '0';
      if (pillHost.parentNode !== ip.parent || pillHost.nextElementSibling !== ip.before) ip.parent.insertBefore(pillHost, ip.before);
      /* check that the bar is really there and visible; otherwise do not use the in-flow variant again */
      const r = pillHost.getBoundingClientRect();
      let ok = pillHost.isConnected && r.height > 10 && r.height < 260 && r.width >= window.innerWidth * 0.85 && Math.abs(r.top - pic.bottom) < 60, hit = 'n/a';
      if (ok && r.top >= 0 && r.top + r.height / 2 < window.innerHeight) {
        try { const root = pillHost.getRootNode(); const t = root.elementFromPoint(Math.round(window.innerWidth / 2), Math.round(r.top + r.height / 2)); hit = t ? t.tagName + (t.id ? '#' + t.id : '') : 'null'; if (t !== pillHost) ok = false; } catch (e) { /* ignore */ }
      }
      pillWhy = pic.via + ' B ' + Math.round(pic.bottom) + ', bar top ' + Math.round(r.top) + ' w ' + Math.round(r.width) + ' h ' + Math.round(r.height) + ', parent ' + (ip.parent.nodeType === 1 ? ip.parent.tagName + ' ' + getComputedStyle(ip.parent).display + '/' + getComputedStyle(ip.parent).flexDirection : 'shadow-root') + ', viewport ' + window.innerWidth + 'x' + window.innerHeight + ', scrollY ' + Math.round(window.pageYOffset) + ', hit ' + hit + ', connected ' + pillHost.isConnected;
      if (ok) { pillMode = 'below picture'; inflowFail = 0; return; }
      if (window.scrollY <= 250) inflowFail++;
    } else if (pic) pillWhy = pic.via + ' B ' + Math.round(pic.bottom) + ': no insertion point found; ' + (pic.start ? pillTrace(pic.start) : '');
    else pillWhy = 'no picture edge found';
    fallbackPill();
  }

  /* the text block under the picture (#summary-info of the horse page): the bar goes in front of it or of the first ancestor level where this really works */
  function findSummary() {
    let hit = null;
    try {
      deepEach(document, function (e) { if (!hit && e.id === 'summary-info') hit = e; });
    } catch (e) { return null; }
    if (!hit) return null;
    /* #summary-info itself may have no box of its own (display: contents): measure with its first visible child */
    let proxy = hit;
    if (!(hit.getBoundingClientRect().height > 0)) {
      proxy = null;
      for (let c = hit.firstElementChild; c; c = c.nextElementSibling) { if (c.getBoundingClientRect().height > 0) { proxy = c; break; } }
      if (!proxy) return null;
    }
    return { el: hit, proxy: proxy };
  }
  function barFits(r, target, T) {
    return r.width >= window.innerWidth * 0.85 && r.height > 10 && r.height < 260 && Math.abs(r.top + r.height - target.getBoundingClientRect().top) < 40 && (T == null || Math.abs(r.top - T) < 40);
  }
  function inflowStyle() {
    const st = pillHost.style;
    ui.fab.classList.add('hbar'); ui.fab.classList.remove('desk'); ui.fab.style.maxWidth = 'none'; ui.fab.style.width = '100%';
    st.position = 'static'; st.left = ''; st.top = ''; st.right = ''; st.bottom = ''; st.zIndex = ''; st.display = 'block'; st.width = '100%'; st.alignSelf = 'stretch'; st.flex = '0 0 auto'; st.gridColumn = '1 / -1'; st.minWidth = '0';
  }
  /* overlay mode (for grid layouts with fixed placement): the bar is positioned absolutely, and the block under the picture gets as much extra padding at the top as the bar is high */
  let padEl = null, padPrev = '', padBase = 0, padH = 0;
  function releasePad() {
    releaseTabs();
    if (padEl) { try { padEl.style.paddingTop = padPrev; } catch (e) { /* ignore */ } }
    padEl = null;
  }
  function overlayPlace(sum) {
    const st = pillHost.style, bodyEl = document.body || document.documentElement;
    if (pillHost.parentNode !== bodyEl) bodyEl.appendChild(pillHost);
    ui.fab.classList.add('hbar'); ui.fab.classList.remove('desk'); ui.fab.style.maxWidth = 'none'; ui.fab.style.width = '100%';
    st.display = 'block'; st.position = 'absolute'; st.right = 'auto'; st.bottom = 'auto'; st.zIndex = '900'; st.flex = ''; st.alignSelf = ''; st.gridColumn = ''; st.minWidth = '';
    st.left = Math.round(window.pageXOffset) + 'px'; st.width = document.documentElement.clientWidth + 'px';
  }
  /* lower edge of the picture (from the BETA / View in DB button); the bar starts there, not at the text block, so there is no gap between picture and bar */
  function imageEdge(peTop) {
    let B = null;
    try { const hero = findHero(); if (hero) { const p = pictureEnd(hero); if (p && p.via === 'anchor') B = p.bottom; } } catch (e) { /* ignore */ }
    const w = window.innerWidth;
    if (B !== null && B <= peTop + 2 && peTop - B <= 60) {      // the buttons are there: also remember the distance for horses without them
      const g = Math.max(0, Math.round(peTop - B)); if (edgeGap[w] !== g) { edgeGap[w] = g; try { store.set({ hrpc_edge: edgeGap }); } catch (e) { /* ignore */ } }
      return B;
    }
    /* neither "View in DB" (horse not in the database) nor BETA (hidden by the player): the distance seen on other horses; before that the lower edge of the picture itself; else the usual 16 px of the phone layout */
    if (isNum(edgeGap[w])) return peTop - edgeGap[w];
    const L = layerEdge(peTop); if (L !== null) return L;
    return w < 700 ? peTop - 16 : peTop;
  }
  let edgeGap = {}, layChk = { t: 0, g: null };
  try { store.get(['hrpc_edge'], function (x) { const v = x && x.hrpc_edge; if (v && typeof v === 'object') edgeGap = v; }); } catch (e) { /* ignore */ }
  function layerEdge(peTop) {
    const now = Date.now(); if (now - layChk.t < 5000) return layChk.g === null ? null : peTop - layChk.g;
    let b = null; const vw = window.innerWidth;
    try {
      deepEach(document, function (e) {
        if (!/^(IMG|CANVAS|PICTURE|VIDEO)$/.test(e.tagName)) return; const r = e.getBoundingClientRect();
        if (r.width < vw * 0.9 || r.height < 150 || r.height > 900 || r.bottom > peTop + 2 || peTop - r.bottom > 60) return; if (b === null || r.bottom > b) b = r.bottom;
      });
    } catch (e) { b = null; }
    layChk = { t: now, g: b === null ? null : peTop - b }; return b;
  }
  function overlayInsert(sum) {
    const pe = sum.el.parentElement;
    if (!pe || pe === document.body) return null;
    if (pillHost.parentNode) pillHost.parentNode.removeChild(pillHost);
    releasePad();
    overlayPlace(sum);
    const h = Math.ceil(ui.fab.getBoundingClientRect().height);
    if (!(h > 10 && h < 260)) return null;
    const T = sum.proxy.getBoundingClientRect().top;
    const prev = pe.style.paddingTop, base = parseFloat(getComputedStyle(pe).paddingTop) || 0;
    const peTop = pe.getBoundingClientRect().top, edge = imageEdge(peTop);
    const padNew = Math.max(base, Math.ceil(edge + h - peTop));
    pe.style.paddingTop = padNew + 'px';
    const T2 = sum.proxy.getBoundingClientRect().top;
    if (Math.abs((T2 - T) - (padNew - base)) > 6) { pe.style.paddingTop = prev; return null; }
    padEl = pe; padPrev = prev; padBase = base; padH = padNew;
    pillHost.style.top = Math.round(edge + window.pageYOffset) + 'px';
    return { h: h, edge: Math.round(edge), peTop: Math.round(peTop), pad: padNew };
  }
  function overlayUpdate(sum) {   // every tick: keep padding and position in sync with the bar
    overlayPlace(sum);
    const h = Math.ceil(ui.fab.getBoundingClientRect().height);
    if (!(h > 10 && h < 260)) return;
    const peTop = padEl.getBoundingClientRect().top, edge = imageEdge(peTop);
    const padNew = Math.max(padBase, Math.ceil(edge + h - peTop));
    if (Math.abs(padNew - padH) > 1) { padEl.style.paddingTop = padNew + 'px'; padH = padNew; }
    pillHost.style.top = Math.round(edge + window.pageYOffset) + 'px';
  }

  function flowInsert(sum) {
    const target = sum.proxy;
    if (pillHost.parentNode) pillHost.parentNode.removeChild(pillHost);
    const T = target.getBoundingClientRect().top;
    inflowStyle();
    let n = sum.el, tried = [];
    for (let k = 0; k < 6 && n; k++) {
      const par = n.parentNode;
      if (!par || (par.nodeType !== 1 && par.nodeType !== 11)) break;
      par.insertBefore(pillHost, n);
      const r = pillHost.getBoundingClientRect(), T2 = target.getBoundingClientRect().top;
      tried.push((n.id || n.tagName) + ':' + Math.round(r.width) + 'x' + Math.round(r.height) + '@' + Math.round(r.top) + '/T' + Math.round(T) + '>' + Math.round(T2));
      if (barFits(r, target, T) && Math.abs((T2 - T) - r.height) < 40) { return { level: k, tried: tried }; }
      par.removeChild(pillHost);
      n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
      if (n === document.body || n === document.documentElement) break;
    }
    return { level: -1, tried: tried };
  }

  function firstShown(el) {   // first visible child element (the bar goes in front of it); null = append
    for (let c = el.firstElementChild; c; c = c.nextElementSibling) { if (c === pillHost) continue; const q = c.getBoundingClientRect(); if (q.width > 0 && q.height > 0) return c; }
    return null;
  }

  /* picture block = the nearest wide, 180-900px tall ancestor of an anchor element (status pill / BETA / View in DB) or the hero itself;
   * the bar goes in front of its next visible sibling, which has to start right at the lower edge of that block (last resort) */
  function blockBelow(hero) {
    const starts = [];
    try {
      deepEach(hero, function (e) {
        if (starts.length > 14) return;
        for (let i = 0; i < e.childNodes.length; i++) { const n = e.childNodes[i]; if (n.nodeType === 3 && (/View in DB/.test(n.nodeValue) || /^\s*(BETA|For sale|Stud or semen|Not for sale|Auction|Pregnant)\s*$/i.test(n.nodeValue))) { starts.push(e); break; } }
      });
    } catch (e) { /* ignore */ }
    starts.push(hero);
    const vw = window.innerWidth;
    for (let s = 0; s < starts.length; s++) {
      let n = starts[s];
      for (let k = 0; k < 25 && n; k++) {
        const r = n.getBoundingClientRect();
        if (r.width >= vw * 0.85 && r.height >= 180 && r.height <= 900) {
          let nx = n.nextElementSibling;
          for (; nx; nx = nx.nextElementSibling) { if (nx === pillHost) continue; const q = nx.getBoundingClientRect(); if (q.height > 0 && q.width > 0) break; }
          if (nx) {
            const q = nx.getBoundingClientRect();
            const adj = (pillHost.isConnected && pillHost.nextElementSibling === nx) ? pillHost.getBoundingClientRect().height : 0;
            if (q.top - adj >= r.bottom - 6 && q.top - adj <= r.bottom + 60 && nx.parentNode) return { parent: nx.parentNode, before: nx, bottom: r.bottom, alt: { parent: nx, before: firstShown(nx) } };
          }
        }
        n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
        if (!n || n === document.body || n === document.documentElement) break;
      }
    }
    return null;
  }

  /* second way: via the HRToolkit info line ("706 • /[] • 0VG 0+1G 3BA • ..."), the first text block below the picture; the bar goes in front of the outermost element that starts below the picture */
  function textInsertion(B) {
    let hit = null, seen = 0;
    try {
      deepEach(document, function (e) {
        if (++seen > 8000 || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/.test(e.tagName)) return;
        for (let i = 0; i < e.childNodes.length; i++) {
          const n = e.childNodes[i];
          if (n.nodeType === 3 && /•[^•]*\dBA\b/.test(n.nodeValue)) {
            const r = e.getBoundingClientRect();
            if (r.height > 0 && r.top >= B - 30 && r.top <= B + 160 && (!hit || r.top < hit.r.top)) hit = { el: e, r: r };
            break;
          }
        }
      });
    } catch (e) { return null; }
    if (!hit) return null;
    let el = hit.el;
    for (let k = 0; k < 20; k++) {
      const p = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
      if (!p || p === document.body || p === document.documentElement) break;
      const pr = p.getBoundingClientRect();
      if (pr.top >= B - 30 && el.parentElement) el = p; else break;
    }
    if (el === pillHost || !el.parentNode) return null;
    return { parent: el.parentNode, before: el };
  }

  /* where the bar goes: directly in front of the first visible element that starts right below the picture (looked for among the following siblings of the picture and of its ancestors) */
  function insertionPoint(start, B) {
    let n = start;
    for (let k = 0; k < 16 && n; k++) {
      const par = n.parentNode;
      if (par && (par.nodeType === 1 || par.nodeType === 11)) {
        /* all children of this level (the page may put the text block anywhere in the DOM order): the one that starts right below the picture */
        let best = null;
        const adj = (pillHost.isConnected && pillHost.parentNode === par) ? pillHost.getBoundingClientRect().height : 0;
        for (let s = par.firstElementChild; s; s = s.nextElementSibling) {
          if (s === pillHost || s === n) continue;
          const r = s.getBoundingClientRect();
          if (!(r.height > 0 && r.width > 0)) continue;
          let pos = ''; try { pos = getComputedStyle(s).position; } catch (e) { /* ignore */ }
          if (pos === 'absolute' || pos === 'fixed') continue;
          let top = r.top;
          if (adj && pillHost.compareDocumentPosition(s) & 4) top -= adj;   // s is behind the bar: the bar has pushed it down
          if (top >= B - 24 && top <= B + 80 && (!best || top < best.top)) best = { el: s, top: top };
        }
        if (best) return { parent: par, before: best.el };
      }
      const p = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
      if (!p || p === document.body || p === document.documentElement) break;
      n = p;
    }
    return null;
  }

  /* a bar placed inside a flex or grid container would become a narrow column: go up to the container itself, as long as it still starts below the picture */
  function normalizeIp(ip, B) {
    if (!ip) return null;
    for (let k = 0; k < 5; k++) {
      let d = '', dir = '', wrap = '';
      try { if (ip.parent && ip.parent.nodeType === 1) { const cs = getComputedStyle(ip.parent); d = cs.display; dir = cs.flexDirection; wrap = cs.flexWrap; } } catch (e) { /* ignore */ }
      if (!/flex|grid/.test(d)) return ip;
      if (/flex/.test(d) && /column/.test(dir)) return ip;    // children are stacked: a full-width bar fits in
      if (/flex/.test(d) && wrap !== 'nowrap') return ip;      // wraps: the bar takes a full row (flex-basis 100%)
      if (/grid/.test(d)) {
        /* grid items are placed by the page (explicit rows): a new item would land somewhere else, so the bar goes into the block below the picture instead */
        if (ip.alt && ip.alt.parent) {
          let d2 = '', dir2 = '';
          try { const cs2 = getComputedStyle(ip.alt.parent); d2 = cs2.display; dir2 = cs2.flexDirection; } catch (e) { /* ignore */ }
          if (!/grid/.test(d2) && !(/flex/.test(d2) && !/column/.test(dir2))) return ip.alt;
        }
        return ip;
      }
      const el = ip.parent, up = el.parentNode;
      if (!up || el === document.body || el.getBoundingClientRect().top < B - 30) return null;
      ip = { parent: up, before: el };
    }
    return null;
  }

  /* what the page looks like around the picture, for the Debug text */
  function pillTrace(start) {
    const out = []; let n = start;
    for (let k = 0; k < 8 && n; k++) {
      const r = n.getBoundingClientRect(), s = n.nextElementSibling, sr = s && s.getBoundingClientRect();
      out.push(n.tagName + (n.className && n.className.baseVal === undefined ? '.' + String(n.className).trim().split(/\s+/).slice(0, 2).join('.') : '') + '[' + Math.round(r.top) + '-' + Math.round(r.bottom) + ']' + (s ? ' next ' + s.tagName + '.' + String(s.className || '').trim().split(/\s+/).slice(0, 2).join('.') + '[' + Math.round(sr.top) + ',h' + Math.round(sr.height) + ']' : ' (no next)'));
      n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
      if (n === document.body) break;
    }
    return out.join(' <- ');
  }

  /* lower edge of the horse picture: the wide image layer / background of the hero (fallback: the lowest anchor button + 8px);
   * returns the outermost element that ends at that edge, after which the bar is inserted */
  function pictureEnd(hero) {
    const hr = hero.getBoundingClientRect(), vw = window.innerWidth;
    /* 1. the lowest anchor button inside the picture (View in DB / BETA), the picture ends a few pixels below it */
    let low = null;
    try {
      deepEach(hero, function (e) {
        for (let i = 0; i < e.childNodes.length; i++) { const n = e.childNodes[i]; if (n.nodeType === 3 && /View in DB|^\s*BETA\s*$/.test(n.nodeValue)) { const r = e.getBoundingClientRect(); if (r.height > 0 && r.top > hr.top + 120 && (!low || r.bottom > low.r.bottom)) low = { el: e, r: r }; } }
      });
    } catch (e) { /* ignore */ }
    if (low) return { start: low.el, bottom: low.r.bottom + 8, via: 'anchor' };
    /* 2. otherwise the wide image layer / background of the hero */
    let best = null, seen = 0;
    try {
      deepEach(hero, function (e) {
        if (++seen > 4000 || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName)) return;
        const r = e.getBoundingClientRect();
        if (r.width < vw * 0.9 || r.height < 150 || r.height > 900 || r.top > hr.top + 6) return;
        let ok = /^(IMG|CANVAS|PICTURE|VIDEO)$/.test(e.tagName);
        if (!ok) { try { const bg = getComputedStyle(e).backgroundImage; ok = bg && bg !== 'none'; } catch (x) { /* ignore */ } }
        if (ok && (!best || r.height > best.r.height)) best = { el: e, r: r };
      });
    } catch (e) { /* ignore */ }
    if (!best) return null;
    return { start: best.el, bottom: best.r.bottom, via: 'layer' };
  }

  /* floating pill content: line 1 = SB/BO (bold), line 2 = best discipline (smaller, dezent).
   * Rebuilds both lines so the pill always reflects the latest calculation. */
  /* guard: nothing in the bar may overlap or be cut off; when a compartment is too full, all sizes shrink step by step (down to a minimum) */
  let fitKey = "";
  /* common checks for every style: baselines of labels/values line up, text keeps a margin to the bar edge and to its neighbour */
  const EDGE = 10, GAP = 8;
  function hbBoxes(f) {
    return Array.prototype.slice.call(f.querySelectorAll('.hb .sm,.hb .cd')).map(function (e) {
      const r1 = document.createRange(), r2 = document.createRange();
      r1.selectNodeContents(e.firstChild); r2.selectNodeContents(e.lastChild);
      const a = r1.getBoundingClientRect(), b = r2.getBoundingClientRect();
      return { l: Math.min(a.left, b.left), r: Math.max(a.right, b.right) };
    }).sort(function (x, y) { return x.l - y.l; });
  }
  function guardBad(f) {
    const fr = f.getBoundingClientRect(), bx = hbBoxes(f);
    if (!bx.length) return false;
    if (bx[0].l < fr.left + EDGE - 0.5 || bx[bx.length - 1].r > fr.right - EDGE + 0.5) return true;
    for (let i = 1; i < bx.length; i++) if (bx[i].l - bx[i - 1].r < GAP - 0.5) return true;
    return false;
  }
  function baseY(e) {
    const p = document.createElement('i'); p.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    e.appendChild(p); const y = p.getBoundingClientRect().bottom; e.removeChild(p); return y;
  }
  function alignBaselines(f) {
    [['.hb .cd span', '.hb .sm span'], ['.hb .cd b', '.hb .sm b']].forEach(function (q) {
      const ref = f.querySelector(q[0]); if (!ref) return;
      const all = Array.prototype.slice.call(f.querySelectorAll(q[0] + ',' + q[1]));
      all.forEach(function (e) { e.style.transform = ''; });
      const t = baseY(ref);
      all.forEach(function (e) { const d = t - baseY(e); if (Math.abs(d) > 0.3) e.style.transform = 'translateY(' + d.toFixed(2) + 'px)'; });
    });
    if (f.classList.contains('th-banner')) {   // Banner only: left/right headings sit on the line of the flag tips
      const tip = f.querySelector('.hb .cd b').getBoundingClientRect().bottom;
      Array.prototype.slice.call(f.querySelectorAll('.hb .sm b')).forEach(function (e) { e.style.transform = ''; const d = tip - baseY(e); if (Math.abs(d) > 0.3) e.style.transform = 'translateY(' + d.toFixed(2) + 'px)'; });
    }
  }
  function fitBar() {
    const f = ui.fab;
    if (!f.classList.contains('hbar') || !f.classList.contains('wide')) return;
    const w = f.clientWidth; if (!(w > 0)) return;
    const key = w + '|' + f.textContent; if (key === fitKey) return;
    const cells = Array.prototype.slice.call(f.querySelectorAll('.hb > div'));
    const over = function () { return f.scrollWidth > f.clientWidth + 0.5 || cells.some(function (e) { return e.scrollWidth > e.clientWidth + 0.5; }) || guardBad(f); };
    /* first the free space between the values is used up, only then the type gets smaller. The distances never go below the limits that guardBad asks for (otherwise the bar would count as too full for ever and shrink to the smallest size). */
    for (let i = 0; i <= 22; i++) {
      const q = Math.min(i, 6), z = Math.max(0, i - 6);
      const mf = Math.max(9, 16 - z * 0.45), sf = Math.max(7, 10 - z * 0.19), lf = Math.max(5.2, 7 - z * 0.11);
      f.style.setProperty('--mf', mf.toFixed(2) + 'px'); f.style.setProperty('--sf', sf.toFixed(2) + 'px'); f.style.setProperty('--lf', lf.toFixed(2) + 'px');
      f.style.setProperty('--so', (0.34 * (mf - sf)).toFixed(2) + 'px');
      f.style.setProperty('--g', (14 - q * 0.6).toFixed(1) + 'px'); f.style.setProperty('--p', (8 - q * 0.3).toFixed(1) + 'px');
      if (!over()) break;
    }
    alignBaselines(f);
    fitKey = key;
  }

  function openSettings(tab) {
    if (!breedInfo.known && breedInfo.detected) {      // the assistant for a new breed gets the values of this horse: they certainly exist
      try { const a = (horses[curId] || {}).auto || {}; tab = (tab || 'game') + '&wiz=' + encodeURIComponent(JSON.stringify({ c: isNum(a.confAllTime) ? Number(a.confAllTime) : 0, g: isNum(a.gp) ? Number(a.gp) : 0, d: (a.disc || []).map(function (x) { return isNum(x) ? Number(x) : 0; }) })); } catch (e) { /* ignore */ }
    }
    window.__hrpcOpenSettings(breedInfo.breed, tab); }
  function setFab(sb, bo, line2, lv, tier, d) {
    ui.fab.textContent = '';
    ui.fab.setAttribute('data-tier', tier || 'base');
    if (!breedInfo.known) {   // breed without its own settings: no prices, but an offer to set it up
      ui.fab.classList.remove('wide'); ui.fab.style.background = '#1e3c3e'; ui.fab.style.setProperty('--ac', '#1fa39b');
      ui.fab.appendChild(el('span', { class: 'l1 old unk' }, [document.createTextNode(breedInfo.detected ? breedInfo.breed + ' is not saved yet, so there are no values. ' : 'Breed not found on this page. Pick it in the panel (field Breed). '), (breedInfo.detected ? el('a', { class: 'setb', text: 'Set up breed', onclick: function (ev) { ev.stopPropagation(); openSettings('game'); } }) : document.createTextNode(''))]));
      fitKey = ''; placePill(); return;
    }
    /* colour by the highest level of Confo, GP and best discipline: brick red at level 10, terracotta from 9, teal from 8, otherwise deep petrol */
    const pc = tier === 'top' ? '#ab4a3e' : tier === 'high' ? '#cb775f' : tier === 'mid' ? '#266874' : '#1e3c3e';
    ui.fab.style.background = pc;
    ui.fab.style.setProperty('--ac', tier === 'top' ? '#e5402a' : tier === 'high' ? '#ff7f55' : tier === 'mid' ? '#1fa5c4' : '#1fa39b');   // accent for the lines above and below: the same hue, more vivid
    ui.fab.appendChild(el('span', { class: 'l1 old' }, bo == null ? [el('span', { text: sb })] : [el('span', { class: 'sb', text: sb }), el('span', { class: 'sep', text: ' · ' }), el('span', { class: 'bo', text: bo })]));
    if (lv) ui.fab.appendChild(el('span', { class: 'l2 old', text: lv }));
    if (line2) ui.fab.appendChild(el('span', { class: 'l2 old', text: line2 }));
    ui.fab.classList.toggle('wide', !!d);
    if (d) {   // wide bar layout: left levels, centre prices, right best discipline
      const sm = function (k, v, hl, key) { return el('div', { class: 'sm' + (hl ? ' hl' : '') + (key && key === d.best ? ' best' : '') }, [el('b', { text: k }), el('span', { text: v })]); };
      let cards;
      if (d.hide) {      // prices switched off: the middle shows what the confo is worth for the ratings of this horse
        const rb = d.rb || { label: 'CONFO VS RATINGS', value: '-' };
        cards = el('div', { class: 'cards' }, [el('div', { class: 'cd' }, [el('b', { text: rb.label, title: rb.label }), el('span', { text: rb.value })])]);
      } else {
        cards = el('div', { class: 'cards' }, [el('div', { class: 'cd' }, [el('b', { text: 'SB' }), el('span', { text: d.sb })])]);
        if (d.stud) cards.appendChild(el('div', { class: 'cd' }, [el('b', { text: 'STUD FEE' }), el('span', { text: d.stud })]));   // stud fee always in the middle
        if (d.bo != null) cards.appendChild(el('div', { class: 'cd' }, [el('b', { text: 'BO' }), el('span', { text: d.bo })]));
      }
      const mid = el('div', { class: 'mid' }, [cards]);
      const rt = el('div', { class: 'rt' }, [sm('BT', d.bt, d.hlB, 'B')].concat(d.disc ? [sm('COMP', d.disc.abbr + ' ' + d.disc.pct, d.disc.hl, 'D')] : []));
      ui.fab.appendChild(el('div', { class: 'hb' }, [el('div', { class: 'lt' }, [sm('CONFO', d.confRaw, d.hlC, 'C'), sm('GP', d.gpRaw, d.hlG, 'G')]), mid, rt]));
    }
    fitKey = '';
    placePill();
    fitBar();
  }

  function row2(label, val, cls) { return el('tr', null, [el('td', { text: label }), el('td', { class: 'n' + (cls ? ' ' + cls : ''), text: val })]); }

  /* ---------- rating statistics: this horse compared with the horses with the same twelve ratings (any breed) (data from the creator's collector, see the userscript part) ---------- */
  const RWORDS = ['Poor', 'Below avg', 'Average', 'Good', 'Very Good'], RNAMES = ['VG', 'VG-', 'G+', 'G', 'A', 'BA', 'P'];
  let uiPref = { hidePrices: false, swipe: false };
  function uiP(o) { return { hidePrices: !!(o && o.hidePrices), swipe: !!(o && o.swipe) }; }
  function comboText(rt) { return rt.map(function (c, i) { return c ? c + RNAMES[i] : ''; }).filter(Boolean).join(' '); }
  function ratingView(rec) {
    const a = rec.auto;
    if (!window.__hrpcStatLookup || !Array.isArray(a.rt) || !a.rtCode || !isNum(a.confAllTime)) return null;
    const e = window.__hrpcStatLookup(a.rtCode), v = { text: comboText(a.rt), conf: Number(a.confAllTime), e: e, state: window.__hrpcStatState ? window.__hrpcStatState() : 'ready', pos: null, word: '' };
    if (e && e.n >= 5) {
      const b = e.q ? [e.min].concat(e.q, [e.max]) : [0, 1, 2, 3, 4, 5].map(function (i) { return e.min + (e.max - e.min) * i / 5; });
      for (let i = 1; i < 6; i++) if (b[i] < b[i - 1]) b[i] = b[i - 1];
      const x = v.conf; let pos;
      if (e.max - e.min < 1e-9) pos = 2.5;
      else if (x <= b[0]) pos = 0; else if (x >= b[5]) pos = 5;
      else { let i = 0; while (i < 4 && x > b[i + 1]) i++; pos = i + (b[i + 1] - b[i] > 1e-12 ? (x - b[i]) / (b[i + 1] - b[i]) : 0.5); }
      v.pos = Math.max(0, Math.min(5, pos)); v.word = RWORDS[Math.min(4, Math.floor(v.pos))]; v.prelim = e.n < 10;
    }
    return v;
  }
  function gaugeSvg(pos) {
    const cx = 130, cy = 112, pt = function (r, ang) { return [cx + r * Math.cos(ang * Math.PI / 180), cy - r * Math.sin(ang * Math.PI / 180)]; };
    const svg = sv('svg', { viewBox: '0 0 260 124', class: 'gsvg', role: 'img', 'aria-label': 'Position among horses with the same ratings' });
    for (let i = 0; i < 5; i++) {
      const a0 = 180 - 36 * i - 0.8, a1 = 180 - 36 * (i + 1) + 0.8, p0 = pt(100, a0), p1 = pt(100, a1), p2 = pt(64, a1), p3 = pt(64, a0);
      svg.appendChild(sv('path', { class: 's' + i, d: 'M' + p0[0].toFixed(1) + ' ' + p0[1].toFixed(1) + 'A100 100 0 0 1 ' + p1[0].toFixed(1) + ' ' + p1[1].toFixed(1) + 'L' + p2[0].toFixed(1) + ' ' + p2[1].toFixed(1) + 'A64 64 0 0 0 ' + p3[0].toFixed(1) + ' ' + p3[1].toFixed(1) + 'Z' }));
      const ra = 79.6, q0 = pt(ra, a0 + 0.8), q1 = pt(ra, a1 - 0.8), pid = 'hrpcg' + (gaugeSvg.n = (gaugeSvg.n || 0) + 1) + '_' + i;      // text runs along the curve of the segment
      svg.appendChild(sv('path', { id: pid, d: 'M' + q0[0].toFixed(1) + ' ' + q0[1].toFixed(1) + 'A' + ra + ' ' + ra + ' 0 0 1 ' + q1[0].toFixed(1) + ' ' + q1[1].toFixed(1), fill: 'none', stroke: 'none' }));
      const t = sv('text', { class: 'gt', 'font-size': 7, 'text-anchor': 'middle' }), tpath = sv('textPath', { startOffset: '50%' });
      tpath.setAttribute('href', '#' + pid); tpath.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#' + pid);
      tpath.textContent = RWORDS[i]; t.appendChild(tpath); svg.appendChild(t);
    }
    const an = 180 - 36 * pos, tip = pt(90, an), b1 = pt(5, an + 90), b2 = pt(5, an - 90);
    svg.appendChild(sv('polygon', { class: 'nd', points: tip[0].toFixed(1) + ',' + tip[1].toFixed(1) + ' ' + b1[0].toFixed(1) + ',' + b1[1].toFixed(1) + ' ' + b2[0].toFixed(1) + ',' + b2[1].toFixed(1) }));
    svg.appendChild(sv('circle', { class: 'nd', cx: cx, cy: cy, r: 8 }));
    return svg;
  }
  function gaugeSection(rec) {
    const v = ratingView(rec); if (!v) return null;
    const box = el('div', { class: 'gz' }), e = v.e;
    box.appendChild(el('div', { class: 'sec', text: 'Compared with other ' + v.text + ' horses' }));
    box.appendChild(el('div', { class: 'gzc' }, [document.createTextNode(e ? e.n + (e.n === 1 ? ' horse' : ' horses') + ' with these ratings' : v.text)]));
    if (v.pos !== null) {
      box.appendChild(gaugeSvg(v.pos));
      box.appendChild(el('div', { class: 'gzm' }, [el('b', { text: v.conf.toFixed(3) }), el('span', { text: v.word + ' for these ratings' })]));
    }
    if (e) box.appendChild(el('div', { class: 'gzs' }, [['Lowest', e.min], ['Average', e.avg], ['Highest', e.max]].map(function (x) { return el('div', null, [el('em', { text: x[0] }), el('b', { text: Number(x[1]).toFixed(3) })]); })));
    let note = 'Compared with horses that have exactly these ratings, as reported by other players (all-time highest confo score).';
    if (!e) note = (v.state === 'loading' ? 'Loading the comparison ... ' : 'No horse with these ratings has been reported yet. ') + 'This horse: ' + v.conf.toFixed(3) + '.';
    else if (e.n < 5) note = 'Not enough horses yet for a gauge (it needs 5). This horse: ' + v.conf.toFixed(3) + '.';
    else if (v.prelim) note += ' Preliminary: fewer than 10 horses so far.';
    box.appendChild(el('div', { class: 'gzn', text: note }));
    if (window.__hrpcStatNotice && window.__hrpcStatNotice()) box.appendChild(el('div', { class: 'gzn' }, [document.createTextNode('New: this tool now sends anonymous rating statistics (ratings, all-time confo, horse ID) so that everyone gets this comparison. You can switch it off in Settings (Records).'),
      el('button', { text: 'Got it', onclick: function () { window.__hrpcStatNoticeDone(); renderResult(); renderChartView(); } })]));
    return box;
  }
  function ratingBarCard(rec) {      // for the bar when prices are hidden: what the confo is worth for these ratings
    const v = ratingView(rec); if (!v) return null;
    return { label: 'VS. OTHER ' + v.text, value: v.pos !== null ? v.word : (v.e ? 'few data' : (v.state === 'loading' ? '...' : 'no data')) };
  }

  let sendFlash = null;
  function updateSend() {      // footer: what is being sent right now; header mark: is this horse in the statistics with its current confo
    try {
      const p = window.__hrpcStatPending ? window.__hrpcStatPending() : null;
      if (ui.ftSend) {
        ui.ftSend.textContent = '';
        if (p && p.n > 0 && p.fail) {
          ui.ftSend.appendChild(document.createTextNode(p.n + ' not sent yet \u00b7 '));
          ui.ftSend.appendChild(el('a', { text: 'Send now', title: 'Try again right now (it also retries by itself)', onclick: function () { if (window.__hrpcStatSendNow) window.__hrpcStatSendNow(); updateSend(); } }));
        } else if (p && p.n > 0) ui.ftSend.textContent = 'Sending ' + p.n + (p.n === 1 ? ' horse' : ' horses') + ' ...';
        else if (p && p.okAt && Date.now() - p.okAt < 6000) { ui.ftSend.textContent = 'Sent'; clearTimeout(sendFlash); sendFlash = setTimeout(updateSend, 6200); }
      }
      if (ui.sentMark) {
        const rec = horses[curId], a = rec && rec.auto;
        const st = a && a.rtCode && isNum(a.confAllTime) && window.__hrpcStatInfo ? window.__hrpcStatInfo(rec.id, Number(a.confAllTime)) : 'none';
        ui.sentMark.style.display = st === 'sent' || st === 'queued' ? '' : 'none';
        ui.sentMark.textContent = st === 'sent' ? '\u2713 included in the statistics' : 'not yet included';
        ui.sentMark.title = st === 'sent' ? 'This horse is part of the shared rating statistics with its current confo.' : 'This horse has not been sent to the shared rating statistics yet.';
      }
    } catch (e) { /* ignore */ }
  }
  /* In which area is this horse strongest? The highest level of Confo, GP and best discipline (without the limits 1 and 10, so two weak values can still be told apart).
   * BT is the mean of Confo and GP and its level is therefore nearly always the highest: it only counts when it is really high (level 8 or more) and at least one level above the others.
   * A horse without a Confo score (no show yet): only GP and best discipline are compared, and both must be known. */
  function strongest(h, bd) {
    const c = Number(h.conf), g = Number(h.gp), d = bd.best;
    const nc = !!h.noConf || !(c > 0), hasD = !!(d && d.top > 0 && d.pct > 0);
    if (!(g > 0) || !(S.topGP > 0) || (nc ? !hasD : !(S.topConf > 0) || !(S.topBT > 0))) return '';
    const st = function (x) { return x > 0 ? x : 1; }, lv = function (v, top, step) { return 10 - (top - v) / st(step); };
    const l = { D: hasD ? lv(d.pct, d.top, S.discStep) : -Infinity, C: nc ? -Infinity : lv(c, S.topConf, S.stepConf), G: lv(g, S.topGP, S.stepGP) }, b = nc ? -Infinity : lv((g / 10 + c) / 2, S.topBT, S.stepConf);
    let k = 'D'; if (l.C > l[k]) k = 'C'; if (l.G > l[k]) k = 'G';
    return b >= 8 && b - l[k] >= 1 ? 'B' : k;
  }
  function renderResult() {
    const rec = horses[curId]; if (!rec || !ui.result) return;
    if (ui.panel) { ui.panel.classList.toggle('unk', !breedInfo.known); if (!breedInfo.known && tab !== 'price' && tab !== 'help' && tab !== 'book') showTab('price'); }
    if (!breedInfo.known) {   // breed without its own settings: no numbers at all, only the offer to set it up
      ui.title.textContent = rec.auto.name || ('Horse ' + rec.id);
      ui.result.textContent = ''; ui.warn.textContent = ''; ui.ftBreed.textContent = breedInfo.breed || 'breed not found'; if (ui.ftPrice) ui.ftPrice.classList.toggle('on', !uiPref.hidePrices); if (ui.ftSwipe) ui.ftSwipe.classList.toggle('on', !!uiPref.swipe);
      ui.result.appendChild(el('div', { class: 'warn' }, [document.createTextNode(breedInfo.detected ? 'This breed (' + breedInfo.breed + ') has not been saved yet, so there are no values for it and nothing can be calculated. Set up the breed once, and prices will appear here. ' : 'The breed could not be found on this page, so nothing can be calculated. Choose the breed in the field "Breed" below (the list shows the breeds you have saved). '), (breedInfo.detected ? el('a', { text: 'Set up this breed and its settings', style: 'text-decoration:underline;cursor:pointer;font-weight:700', onclick: function () { openSettings('game'); } }) : document.createTextNode(''))]));
      setFab('', null, '', '', '');
      return;
    }
    const h = inputsOf(rec);
    const c = buildCtx(rec);
    const r = P.calcMain(h, c.ctx, S);
    const m = r.horse;
    keepPrice(rec, r);
    const bd = P.bestDiscipline(m.comp);

    ui.title.textContent = rec.auto.name || ('Horse ' + rec.id);
    const bestNames = bd.best ? (bd.tied.length > 1 ? bd.tied : [bd.best]).map(function (x) { return x.name; }).join(' / ') : '';
    const cLv = m.cl + 1, gLv = m.gl + 1, dLv = bd.best ? bd.best.level + 1 : 0, bLv = P.level((Number(h.gp) / 10 + Number(h.conf)) / 2, S.topBT, S.stepConf > 0 ? S.stepConf : 1) + 1, hiLv = Math.max(cLv, gLv, dLv, bLv);   // best discipline counts too
    let studTxt = '';   // stallions: recommended stud fee as range (lower value first)
    if (h.sex === 'Stallion') {
      const fs = [r.stud ? r.stud.fee : null, r.tableFee ? r.tableFee.fee : null].filter(function (v) { return v !== null; });
      if (fs.length) { const a0 = P.shortPrice(Math.min.apply(null, fs), S), b0 = P.shortPrice(Math.max.apply(null, fs), S); studTxt = a0 === b0 ? a0 : a0 + '–' + b0; }
    }
    const thr = hiLv >= 9.995 ? 9.995 : hiLv >= 9 ? 9 : hiLv >= 8 ? 8 : Infinity;   // values that reach the current colour tier are highlighted
    const sk = strongest(h, bd);
    const hide = !!uiPref.hidePrices, rb = hide ? ratingBarCard(rec) : null;
    if (ui.ftPrice) ui.ftPrice.classList.toggle('on', !hide); if (ui.ftSwipe) ui.ftSwipe.classList.toggle('on', !!uiPref.swipe);
    updateSend();
    if (ui.tabPrice) ui.tabPrice.textContent = hide ? 'Overview' : 'Price';
    if (ui.tabCalc) { ui.tabCalc.style.display = hide ? 'none' : ''; if (hide && tab === 'calc') showTab('price'); }
    setFab(hide ? (rb ? 'vs. other ' + rb.label.slice(10) + ': ' + rb.value : 'Prices hidden') : 'SB ' + r.sbShort, hide ? null : 'BO ' + r.boShort, bd.best ? bestNames + ' · Lvl ' + (bd.best.level + 1).toFixed(2) + ' · ' + bd.best.pct.toFixed(1) + '%' : '',
      'Lvl Confo ' + (h.noConf ? '-' : cLv.toFixed(2)) + ' · GP ' + gLv.toFixed(2) + ' · BT ' + (h.noConf ? '-' : bLv.toFixed(2)), hiLv >= 9.995 ? 'top' : hiLv >= 9 ? 'high' : hiLv >= 8 ? 'mid' : '',
      { best: sk, hide: hide, rb: rb, sb: r.sbShort, bo: r.boShort, confRaw: h.noConf ? '-' : Number(h.conf).toFixed(3), gpRaw: String(Math.round(Number(h.gp))), btRaw: h.noConf ? '-' : ((Number(h.gp) / 10 + Number(h.conf)) / 2).toFixed(2), confo: cLv.toFixed(2), gp: gLv.toFixed(2), hlC: !h.noConf && cLv >= thr, hlG: gLv >= thr, bt: h.noConf ? '-' : ((Number(h.gp) / 10 + Number(h.conf)) / 2).toFixed(2), hlB: !h.noConf && bLv >= thr, stud: studTxt, disc: bd.best ? { abbr: (bd.tied.length > 1 ? bd.tied : [bd.best]).map(function (x) { return ABBR[x.name] || x.name.slice(0, 2).toUpperCase(); }).join('/'), name: bestNames, lvl: (bd.best.level + 1).toFixed(2), pct: bd.best.pct.toFixed(1) + '%', hl: dLv >= thr } : null });
    renderDiscView(); renderChartView();

    ui.result.textContent = '';
    if (topNote) ui.result.appendChild(el('div', { class: 'note', text: topNote }));
    const line = function (label, big, small) {
      const row = el('div', { class: 'r' }, [el('span', { text: label }), el('span', { class: 'big', text: big })]);
      return small ? el('div', { class: 'rw' }, [row, el('div', { class: 'sub', text: small })]) : row;
    };
    if (!hide) ui.result.appendChild(line('Starting Bid', r.sbShort));
    if (!hide) ui.result.appendChild(line('Buy Out', r.boShort));
    if (bd.best) ui.result.appendChild(line('Best discipline', bestNames, 'Lvl ' + (bd.best.level + 1).toFixed(2) + ' · ' + bd.best.pct.toFixed(1) + '%'));
    /* one "Stud fee" line: lower value first, then the higher one; only one value when both are equal; the conversion to DP / FT / WT as a range too, in whole numbers and from the HRC value as shown, so it matches the slider in the stud form */
    const fees = [r.stud ? r.stud.fee : null, r.tableFee ? r.tableFee.fee : null].filter(function (v) { return v !== null; });
    if (fees.length && !hide) {
      const lo = Math.min.apply(null, fees), hi = Math.max.apply(null, fees);
      const sLo = P.shortPrice(lo, S), sHi = P.shortPrice(hi, S);
      const rate = { DP: S.hrcDP, FT: S.hrcFT, WT: S.hrcWT };
      const rng = function (u) {
        if (!(rate[u] > 0)) return '-';
        const st = S.roundStep > 0 ? S.roundStep : 1, q = function (v) { return Math.round(Math.max(st, Math.round(v / st) * st) / rate[u]); }, a1 = q(lo), b1 = q(hi), f = function (v) { return v.toLocaleString('en-US'); };
        return (a1 === b1 ? f(a1) : f(a1) + '–' + f(b1)) + ' ' + u;
      };
      ui.result.appendChild(line('Stud fee', sLo === sHi ? sLo : sLo + ' – ' + sHi, rng('DP') + ' · ' + rng('FT') + ' · ' + rng('WT')));
    }
    const lcard = function (k, raw, lv, hl) { return el('div', { class: 'lc' + (hl ? ' hl' : '') }, [el('em', { text: k }), el('b', { text: raw }), el('u', { text: lv === null ? '\u00a0' : (h.noConf && k !== 'GP' ? '' : 'Level ' + lv) })]); };
    ui.result.appendChild(el('div', { class: 'lvc' }, [
      lcard('Confo', h.noConf ? '-' : Number(h.conf).toFixed(3), cLv.toFixed(2), !h.noConf && cLv >= thr),
      lcard('BT', h.noConf ? '-' : ((Number(h.gp) / 10 + Number(h.conf)) / 2).toFixed(2), bLv.toFixed(2), !h.noConf && bLv >= thr),      // BT: the mean of GP/10 and Confo (in the Confo format, so with the Confo step), between the two
      lcard('GP', String(Math.round(Number(h.gp))), gLv.toFixed(2), gLv >= thr)
    ]));
    const gz = hide ? gaugeSection(rec) : null; if (gz) ui.result.appendChild(gz);      // prices on: the comparison is the first item of the Compare tab
    const cmp = hide ? null : compositionEl(r); if (cmp) ui.result.appendChild(cmp);

    ui.warn.textContent = '';
    const noTop = S.disciplines.filter(function (d) { return !(d.top > 0); }).map(function (d) { return d.name; });
    if (noTop.length) ui.warn.appendChild(el('div', { class: 'warn', text: 'Competition bonus: no top % set for ' + (noTop.length === 7 ? 'any discipline' : noTop.join(', ')) + ' (Settings > Game values).' }));
    ui.ftBreed.textContent = breedInfo.breed || 'breed not found';
    c.warn.forEach(function (w) { ui.warn.appendChild(el('div', { class: 'warn', text: w })); });
    if (rec.auto.gp == null || rec.auto.confAllTime == null && rec.auto.confMaxRange == null) {
      ui.warn.appendChild(el('div', { class: 'warn', text: 'Conformation or GP could not be read. Enter them under Inputs.' }));
    }

    const sg = function (v) { return (v < 0 ? '−' : '+') + fmt(Math.abs(v)); };
    const sp = function (v) { return (v < 0 ? '−' : '+') + pc(Math.abs(v)); };
    const box = el('div', { class: 'calc' });
    const sect = function (no, title, hint) {
      const t = el('table', { class: 'cs' });
      box.appendChild(el('div', { class: 'ch' }, [el('b', { text: no }), el('span', { text: title })]));
      if (hint) box.appendChild(el('div', { class: 'chint', text: hint }));
      box.appendChild(t);
      return t;
    };
    const tot = function (t, label, val) { t.appendChild(el('tr', { class: 'tot' }, [el('td', { text: label }), el('td', { class: 'n', text: val })])); };
    const geneTxt = Object.keys(h.alleleMap).filter(function (k) { return h.alleleMap[k] > 0; }).map(function (k) { return k + (h.alleleMap[k] > 1 ? '²' : ''); }).join(' ') || 'none';
    box.appendChild(el('div', { class: 'cin', text: breedInfo.breed + ' · ' + h.sex + ' · Confo ' + h.conf + ' · GP ' + h.gp + ' · ' + h.vg + 'VG ' + h.gplus + 'G+ ' + h.g + 'G ' + h.ba + 'BA · COI ' + h.coi + '% · genes ' + geneTxt + (h.cleanLines ? ' · clean lines' : '') }));

    let t = sect('1', 'Level of the horse', 'Conformation and GP are compared with the record values (record = level 10). Both levels together give the base level.');
    t.appendChild(row2('Confo ' + h.conf, 'level ' + (m.cl + 1).toFixed(2)));
    t.appendChild(row2('Genetic potential ' + h.gp, 'level ' + (m.gl + 1).toFixed(2)));
    tot(t, 'Base level', (m.R + 2).toFixed(2));

    const lifts = m.comp.filter(function (x) { return x.level !== null && x.level > 0 && x.excess > 0; });
    t = sect('2', 'Competition boost', 'A discipline that is stronger than the base level adds extra price levels.');
    if (!lifts.length) t.appendChild(row2('No discipline is above the base level', '–'));
    lifts.forEach(function (x) { t.appendChild(row2(x.name + ' ' + x.pct + '%  →  level ' + (x.level + 1).toFixed(2), '+' + x.excess.toFixed(2) + ' above base')); });
    if (m.compLevels > 0.005) {
      if (m.compLevels - m.compPlain > 0.005) t.appendChild(row2('Plus levels so that a better base is never valued lower', '+' + (m.compLevels - m.compPlain).toFixed(2)));
      tot(t, 'Extra price levels counted (×' + m.compFactor.toFixed(2) + ' price)', '+' + m.compLevels.toFixed(2));
    }

    t = sect('3', 'Base price', 'The price that belongs to the level.');
    t.appendChild(row2('Price at base level' + (m.male ? ' (stallion deduction −' + Math.round(S.stallionDed * 1000) / 10 + '% included)' : ''), fmt(m.baseNoComp)));
    t.appendChild(row2('Competition boost', m.compAmt > 0 ? sg(m.compAmt) : '–'));
    tot(t, 'Base price', fmt(m.base));

    t = sect('4', 'Extras and deductions', 'Percentages of the base price.');
    t.appendChild(row2('Ratings (VG, G+, G, BA)  ' + sp(m.ratingPct), m.ratingPct ? sg(m.base * m.ratingPct) : '–', m.ratingPct < 0 ? 'neg' : ''));
    t.appendChild(row2('Colour genes  ' + sp(m.genePct) + (m.geneParts.length ? '  (' + m.geneParts.map(function (x) { return x.symbol + (x.alleles > 1 ? '²' : ''); }).join(', ') + ')' : ''), m.genePct ? sg(m.base * m.genePct) : '–'));
    t.appendChild(row2('Inbreeding (COI)  ' + (m.coiPct ? '−' + pc(m.coiPct) : '0%'), m.coiPct ? sg(m.coiAmt) : '–', m.coiAmt < 0 ? 'neg' : ''));
    if (m.cleanFactor !== 1) t.appendChild(row2('Clean lines  ×' + m.cleanFactor, 'price ×' + m.cleanFactor));
    tot(t, 'Value of the horse', fmt(m.own));

    t = sect('5', 'Result');
    t.appendChild(row2('Value of the horse', fmt(m.own)));
    if (r.foalAdd) t.appendChild(row2('+ Foal at foot', sg(r.foalAdd)));
    if (r.pregAdd) t.appendChild(row2('+ Pregnancy' + (c.ctx.method === 'Stud fee' ? ' (stud fee)' : ' (average)'), sg(r.pregAdd)));
    tot(t, 'Starting Bid', fmt(r.sb));
    tot(t, 'Buy Out' + (m.male ? ' (no stallion deduction)' : ''), fmt(r.bo));

    if (r.stud || r.tableFee) {
      t = sect('6', 'Stud fee', 'Two ways; the panel shows both as a range.');
      if (r.stud) t.appendChild(row2('Share of the Buy Out (' + fmt(r.stud.basis) + ')', fmt(r.stud.fee)));
      if (r.tableFee) {
        const tf = r.tableFee, nm = ['Conformation', 'GP', 'BT'], val = [tf.conf.toFixed(3), tf.gp, tf.bt.toFixed(3)], mx = [S.topConf, S.topGP, S.topBT];
        t.appendChild(row2('Table: each value as % of the record', ''));
        for (let k = 0; k < 3; k++) t.appendChild(row2(' ' + nm[k] + ' ' + val[k] + ' / ' + mx[k] + ' = ' + tf.pcts[k].toFixed(2) + '%', fmt(tf.amounts[k]), k === tf.used ? 'hi' : ''));
        t.appendChild(row2(' Highest of the three used: ' + nm[tf.used], fmt(tf.best)));
        t.appendChild(row2(' Genes: ' + (tf.geneParts.map(function (x) { return x.symbol + ' ' + x.alleles; }).join(' / ') || 'none'), sg(tf.geneBonus)));
        tot(t, 'Table fee (not below 0)', fmt(tf.fee));
      }
    }
    ui.breakdown.textContent = '';
    if (hide) ui.breakdown.appendChild(el('div', { class: 'note', text: 'Prices are switched off (Settings, Show prices), so there is no price calculation to show.' }));
    else ui.breakdown.appendChild(box);
  }

  function renderAll() { if (!ui.form) return; renderForm(); renderResult(); }


  /* ---------- swipe over the horse picture = the arrows next to the horse name (off by default; one swipe is one tap on the game's own arrow, nothing is repeated or automated) ---------- */
  const SW_PREV = /prev|left|back|before/i, SW_NEXT = /next|right|forward|after/i;
  function swInfo(e) {
    const a = function (n) { const c = n.className; return (c && c.baseVal !== undefined ? c.baseVal : c || '') + ' ' + (n.id || '') + ' ' + (n.getAttribute('aria-label') || '') + ' ' + (n.getAttribute('title') || '') + ' ' + (n.getAttribute('rel') || '') + ' ' + (n.getAttribute('href') || n.getAttribute('xlink:href') || ''); };
    let s = a(e); Array.prototype.forEach.call(e.querySelectorAll('i,svg,use,span,img'), function (c) { s += ' ' + a(c); });
    return s;
  }
  function swArrows(all) {
    const out = { prev: null, next: null, list: [] };
    deepEach(document, function (e) {
      if (!(e.tagName === 'A' || e.tagName === 'BUTTON' || e.getAttribute('role') === 'button')) return;
      if (!e.getClientRects().length) return;
      const r = e.getBoundingClientRect(), top = r.top + window.scrollY;
      if (r.width < 12 || r.height < 12 || r.width > 140 || r.height > 140 || top > 1600 || (e.textContent || '').trim().length > 2) return;
      const info = swInfo(e), p = SW_PREV.test(info), n = SW_NEXT.test(info);
      if (all) out.list.push({ e: e, info: info.replace(/\s+/g, ' ').trim().slice(0, 160) });
      const tl = ((e.getAttribute('title') || '') + ' ' + (e.getAttribute('aria-label') || '')).toLowerCase();
      if (/previous horse/.test(tl)) { out.prev = e; out.pe = 1; } else if (/next horse/.test(tl)) { out.next = e; out.ne = 1; }
      else if (p && !n && !out.prev && !out.pe) out.prev = e; else if (n && !p && !out.next && !out.ne) out.next = e;
    });
    return out;
  }
  function swStyle() {      // while swipe is on: the browser must not use horizontal swipes for back/forward itself
    try {
      const on = !!uiPref.swipe && /\/horses?\/\d+/i.test(location.pathname); let st = document.getElementById('hrpc-sw-style');
      if (on && !st) { st = document.createElement('style'); st.id = 'hrpc-sw-style'; st.textContent = 'html,body{overscroll-behavior-x:none !important}html{touch-action:pan-y pinch-zoom !important}'; (document.head || document.documentElement).appendChild(st); }
      else if (!on && st) st.remove();
    } catch (e) { /* ignore */ }
  }
  function swInit() {
    swStyle();
    let t0 = null;
    try { window.addEventListener('pageshow', function () { t0 = null; }); } catch (e) { /* ignore */ }
    const horsePage = function () { return /\/horses?\/\d+/i.test(location.pathname); };
    try {      // the page was reloaded after a swipe: back to the same height
      const j = JSON.parse(sessionStorage.getItem('hrpc_swy') || 'null'); sessionStorage.removeItem('hrpc_swy');
      if (j && Date.now() - j.t < 15000 && j.y > 20 && horsePage()) swHold = { y: j.y, from: '', t: Date.now(), done: 0, at: 0, lastMx: null, stable: 0, lastH: -1, sa: 0 };
    } catch (e) { /* ignore */ }

    const blocked = function (ev) {
      const path = ev.composedPath ? ev.composedPath() : [];
      for (let i = 0; i < path.length; i++) {
        const n = path[i]; if (!n || n.nodeType !== 1 || n === document.body || n === document.documentElement) continue;
        if (n.id === 'hrpc-host' || n.id === 'hrpc-pill') return 'panel';
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(n.tagName)) return 'input';
        if (n.scrollWidth > n.clientWidth + 40) { const ox = getComputedStyle(n).overflowX; if (ox === 'auto' || ox === 'scroll') return 'scroll area ' + n.tagName.toLowerCase() + '.' + String(n.className && n.className.baseVal !== undefined ? n.className.baseVal : n.className).split(' ')[0]; }
      }
      return '';
    };
    const cnt = window.__hrpcSw = { start: 0, move: 0, end: 0, cancel: 0, last: '-' };
    const note = function (r) { cnt.last = r; return r; };
    let lx = 0, ly = 0;
    const onStart = function (ev) {
      cnt.start++; t0 = null; swHold = null; if (!uiPref.swipe) { note('swipe is off'); return; } if (!horsePage()) { note('not a horse page'); return; } if (ev.touches.length !== 1) { note('more than one finger'); return; }
      const bl = blocked(ev); if (bl) { note('blocked: ' + bl); return; }
      const t = ev.touches[0]; if (t.clientX < 8 || t.clientX > window.innerWidth - 8) { note('screen edge'); return; }
      lx = t.clientX; ly = t.clientY; t0 = { x: t.clientX, y: t.clientY, t: Date.now() }; note('started');
    };
    const onMove = function (ev) {
      cnt.move++; if (t0 && ev.touches.length) { lx = ev.touches[0].clientX; ly = ev.touches[0].clientY; const mx = lx - t0.x, my = ly - t0.y; if (ev.cancelable && Math.abs(mx) > 12 && Math.abs(mx) > 1.5 * Math.abs(my)) { try { ev.preventDefault(); } catch (e) { /* ignore */ } } }      // a clearly horizontal swipe is ours, not the browser's
    };
    const onEnd = function (ev, canceled) {
      if (canceled) cnt.cancel++; else cnt.end++;
      const s = t0; t0 = null; if (!s) return;
      let ex = lx, ey = ly; if (!canceled && ev.changedTouches && ev.changedTouches.length) { ex = ev.changedTouches[0].clientX; ey = ev.changedTouches[0].clientY; }
      const dx = ex - s.x, dy = ey - s.y;
      if (Math.abs(dx) < 90 || Math.abs(dy) > 45 || Math.abs(dx) < 2 * Math.abs(dy) || Date.now() - s.t > 700) { note('rejected dx=' + Math.round(dx) + ' dy=' + Math.round(dy) + ' ms=' + (Date.now() - s.t) + (canceled ? ' (cancel)' : '')); return; }
      const a = swArrows(false), el = dx < 0 ? a.next : a.prev;      // swipe to the left: next horse, to the right: previous horse
      if (!el) { note('arrow missing'); return; }
      note('go ' + (dx < 0 ? 'next' : 'previous'));
      const href = el.getAttribute('href'), u0 = location.href;
      let y0 = Math.round(window.scrollY);
      try {      // on a short page (a foal at the foal pastures) the old height cannot be reached: it stays the target for the next horse
        const mx0 = Math.max(0, document.documentElement.scrollHeight - window.innerHeight), st = JSON.parse(sessionStorage.getItem('hrpc_swt') || 'null');
        if (st && Date.now() - st.t < 600000 && st.y > y0 && y0 >= mx0 - 3) y0 = st.y;
        sessionStorage.setItem('hrpc_swt', JSON.stringify({ y: y0, t: Date.now() }));
      } catch (e) { /* ignore */ }
      swHold = y0 > 20 ? { y: y0, from: location.pathname, t: Date.now(), done: 0, at: 0, lastMx: null, stable: 0, lastH: -1, sa: 0 } : null;      // keep the height on the next horse
      try { if (y0 > 20) sessionStorage.setItem('hrpc_swy', JSON.stringify({ y: y0, t: Date.now() })); else sessionStorage.removeItem('hrpc_swy'); } catch (e) { /* ignore */ }      // the page may be reloaded: the height survives that
      el.click();      // the same tap as on the game's own arrow: the page changes the horse itself
      if (href && /\/horses?\/\d+/i.test(href)) setTimeout(function () {      // fallback: if nothing happened, open the horse page directly (the page is reloaded then, at the same height)
        try { if (location.href === u0) { try { sessionStorage.setItem('hrpc_swy', JSON.stringify({ y: y0, t: Date.now() })); } catch (e) { /* ignore */ } location.href = new URL(href, location.href).href; } } catch (e) { /* ignore */ }
      }, 1800);
    };
    const o = { passive: true, capture: true };
    window.addEventListener('touchstart', onStart, o); window.addEventListener('touchmove', onMove, { passive: false, capture: true });
    window.addEventListener('touchend', function (ev) { onEnd(ev, false); }, o); window.addEventListener('touchcancel', function (ev) { onEnd(ev, true); }, o);
  }

  /* ---------- reserve the bar's place before the page is first drawn: a bar that appears later pushes the whole page down ---------- */
  const BARH = 'hrpc_barh';
  let earlyOn = true, earlyRaf = 0, earlyLast = 0, earlyT0 = Date.now(), reservedAt = 0;
  function barHeightSaved() { try { const v = Number(localStorage.getItem(BARH)); return v >= 24 && v <= 160 ? v : 0; } catch (e) { return 0; } }
  function rememberBarH() {      // the height of the finished bar, for the next horse page
    try {
      if (reservedAt || !pillHost || !pillHost.isConnected || pillMode !== 'below picture' || !ui.fab.classList.contains('wide')) return;
      const h = Math.round(pillHost.getBoundingClientRect().height);
      if (h >= 24 && h <= 160 && h !== barHeightSaved()) localStorage.setItem(BARH, String(h));
    } catch (e) { /* ignore */ }
  }
  function unreserve() {
    if (!reservedAt) return;
    reservedAt = 0;
    try { pillHost.style.height = ''; pillHost.style.overflow = ''; ui.fab.style.visibility = ''; } catch (e) { /* ignore */ }
  }
  function earlyReserve() {
    if (!earlyOn) return;
    if (Date.now() - earlyT0 > 8000 || !/\/horses?\/\d+/i.test(location.pathname) || window.innerWidth >= 700 || !pillHost || !ui.fab || (pillMode === 'below picture' && pillHost.style.display !== 'none')) { earlyOn = false; return; }
    const h = barHeightSaved(); if (!h) { earlyOn = false; return; }
    const sum = findSummary(); if (!sum) return;      // the page is not there yet: try again with the next change
    const keep = inflowFail;
    pillHost.style.height = h + 'px'; pillHost.style.overflow = 'hidden'; ui.fab.style.visibility = 'hidden'; reservedAt = Date.now();
    pillHost.style.display = 'block';
    try { placePillSafe(); } catch (e) { /* ignore */ }
    if (pillMode === 'below picture' && pillHost.isConnected && pillHost.style.position === 'static') { earlyOn = false; return; }
    try { (document.body || document.documentElement).appendChild(pillHost); } catch (e) { /* ignore */ }      // it did not sit properly: back to the normal way
    pillHost.style.display = 'none'; unreserve(); inflowFail = keep; pillMode = '-'; earlyOn = false;
  }
  let earlyGap = 0;
  function earlyKick() {
    if (!earlyOn || earlyRaf) return;
    earlyRaf = requestAnimationFrame(function () {      // runs before the next drawing of the page; the changes inside the page's own shadow DOM cannot be observed, so it looks at every frame (as long as that is cheap)
      earlyRaf = 0;
      if (!earlyOn) return;
      if (Date.now() - earlyLast < earlyGap) { earlyKick(); return; }
      const t = Date.now();
      try { earlyReserve(); } catch (e) { earlyOn = false; }
      earlyLast = Date.now(); earlyGap = Math.min(90, (earlyLast - t) * 8);
      earlyKick();
    });
  }

  /* ---------- watch loop (once per frame, cheap): a new horse inside the page, the bar's reserved place, the height after a swipe ---------- */
  let swHold = null, watchPath = location.pathname, lastPoll = 0;
  function rearmEarly() {
    if (!pillHost) return;
    if (!pillHost.isConnected) pillMode = '-';
    earlyOn = true; earlyT0 = Date.now(); earlyGap = 0; earlyKick();
  }
  function watchStep() {
    const isHorse = /\/horses?\/\d+/i.test(location.pathname);
    if (location.pathname !== watchPath) { watchPath = location.pathname; if (isHorse) rearmEarly(); }
    else if (isHorse && !earlyOn && pillHost && pillMode === 'below picture' && !pillHost.isConnected) rearmEarly();      // the game replaced its content and threw the bar out
    if (reservedAt && Date.now() - lastPoll > 400) { lastPoll = Date.now(); if (Date.now() - reservedAt < 7000) tick(); }
    const h = swHold;
    if (h) {      // one jump back to the old height as soon as the new page is tall enough
      const now = Date.now();
      if (now - h.t > 9000 || !isHorse) { swHold = null; try { sessionStorage.removeItem('hrpc_swy'); } catch (e) { /* ignore */ } }
      else if (!h.done && (h.from === '' || location.pathname !== h.from)) {
        const mx = document.documentElement.scrollHeight - window.innerHeight;
        const barReady = (pillMode === 'below picture' && pillHost && pillHost.isConnected && pillHost.style.position === 'static') || !barHeightSaved() || now - h.t > 2500;      // the bar first (it pushes the page down by its height)
        if (mx !== h.lastMx) { h.lastMx = mx; h.stable = now; }
        if (barReady && now - h.stable > 800 && now - h.t > 1200) {      // the page has stopped growing: jump once, not while the game still shows its grey placeholders
          if (now - (h.lt || 0) > 250) { h.lt = now; try { h.loading = /\bLoading\b/.test(deepText(document)); } catch (e) { h.loading = false; } }
          if (!h.loading || now - h.t > 6500) {
            if (mx >= h.y - 2) { window.scrollTo(0, h.y); h.done = 1; h.at = now; }
            else { window.scrollTo(0, Math.max(0, mx)); h.done = 3; h.at = now; }      // the page is shorter: as far down as it goes
          }
        }
      }
      else if (h.done === 3 && now - h.at > 450) { swHold = null; try { sessionStorage.removeItem('hrpc_swy'); } catch (e) { /* ignore */ } }
      else if (h.done === 1) {      // the game is still filling the page: wait until its height stays the same, then one last correction (instead of reacting to every step)
        const hh = document.documentElement.scrollHeight;
        if (hh !== h.lastH) { h.lastH = hh; h.sa = now; }
        if (now - h.sa > 700 || now - h.at > 6000) {
          if (Math.abs(window.scrollY - h.y) > 4 && document.documentElement.scrollHeight - window.innerHeight >= h.y - 2) window.scrollTo(0, h.y);
          swHold = null; try { sessionStorage.removeItem('hrpc_swy'); } catch (e) { /* ignore */ }
        }
      }
    }
  }
  function watchLoop() { requestAnimationFrame(function () { try { watchStep(); } catch (e) { /* ignore */ } watchLoop(); }); }

  /* ---------- start ---------- */
  async function init() {
    try {
      const r = await new Promise(function (res) { try { store.get([KEY_SETTINGS, KEY_HORSES, KEY_BOOK, KEY_CMP, KEY_THEME, KEY_UI, KEY_CLEAN, KEY_RET], function (x) { res(x || {}); }); } catch (e) { res({}); } });
      rawStore = r[KEY_SETTINGS] || null; curBreed = '\u0000'; applyBreed('');
      horses = r[KEY_HORSES] || {};
      if (r[KEY_CLEAN] && typeof r[KEY_CLEAN] === 'object') cleanMap = r[KEY_CLEAN];
      if (r[KEY_RET] && typeof r[KEY_RET] === 'object') retiredSet = r[KEY_RET];
      Object.keys(horses).forEach(function (k) { if (horses[k] && horses[k].manual && horses[k].manual.cleanLines && !cleanMap[k]) cleanMap[k] = horses[k].updated || Date.now(); });
      if (r[KEY_BOOK] && r[KEY_BOOK].breeds) book = r[KEY_BOOK];
      if (typeof r[KEY_THEME] === 'string') theme = r[KEY_THEME];
      if (r[KEY_UI] && typeof r[KEY_UI] === 'object') uiPref = uiP(r[KEY_UI]);
      if (r[KEY_CMP] && Array.isArray(r[KEY_CMP].list)) cmp = { base: r[KEY_CMP].base || null, list: r[KEY_CMP].list.filter(function (e) { return e && e.id; }).slice(0, 8) };
    } catch (e) { console.warn('HR Price Calculator: storage not available', e); }
    try { buildUI(); } catch (e) { console.error('HR Price Calculator: UI failed', e); return; }
    try { swInit(); } catch (e) { /* ignore */ }
    window.__hrpcStatEvent = updateSend;
    window.__hrpcStatChanged = function () { try { renderResult(); renderChartView(); } catch (e) { /* ignore */ } };
    try {
      chrome.storage.onChanged.addListener(function (ch, area) {
        if (area === 'local' && ch[KEY_UI]) { uiPref = uiP(ch[KEY_UI].newValue); swStyle(); fitKey = ''; renderAll(); }
        if (area === 'local' && ch[KEY_SETTINGS]) { rawStore = ch[KEY_SETTINGS].newValue || null; const b = curBreed; curBreed = '\u0000'; applyBreed(b); renderAll(); }
      });
    } catch (e) { /* ignore */ }
    earlyKick(); watchLoop();
    new MutationObserver(function () { scheduleTick(); earlyKick(); }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    setInterval(scheduleTick, 3500);
    setInterval(placePill, 1200);
    window.addEventListener('resize', function () { placePill(); fitPanel(); });
    document.addEventListener('click', function () { setTimeout(placePill, 120); setTimeout(placePill, 500); }, true);
    try { if (window.visualViewport) window.visualViewport.addEventListener('resize', fitPanel); } catch (e) { /* ignore */ }
    setTimeout(tick, 400);
    window.addEventListener('pagehide', flushSave);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushSave(); });
  }
  init();
})();

  } catch (e) { showError(e && e.message ? e.message : String(e)); }
})();
