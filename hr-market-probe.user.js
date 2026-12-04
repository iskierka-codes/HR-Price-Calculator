// ==UserScript==
// @name         HR Market Probe (test only)
// @namespace    hr-market-probe
// @version      0.2
// @description  Test tool: checks whether the confo, GP and ratings of a market horse can be read from its horse page. Reads three horses, changes nothing, sends nothing.
// @match        https://*.horsereality.com/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==
(function () {
  'use strict';
  if (document.getElementById('hrmp-btn')) return;
  const btn = document.createElement('button');
  btn.id = 'hrmp-btn'; btn.textContent = 'Probe';
  btn.style.cssText = 'position:fixed;left:8px;bottom:90px;z-index:2147483647;padding:8px 12px;font:700 13px Arial;background:#1e3c3e;color:#fff;border:0;border-radius:18px;opacity:.9;display:none';
  document.body.appendChild(btn);
  setInterval(function () { btn.style.display = /Market Overview|Explore/.test(document.body.innerText || '') ? 'block' : 'none'; }, 1500);

  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function cardEl() {      // the smallest block that holds the text "offer" and is big enough to be a card
    let best = null;
    document.querySelectorAll('div,li,article,section,tr').forEach(function (e) {
      if (!/offer/i.test(e.textContent || '')) return;
      const n = e.outerHTML.length; if (n < 250 || n > 12000) return;
      if (!best || n < best.outerHTML.length) best = e;
    });
    return best;
  }
  function cardLinks() {      // horse ids: from links, or from any number of 6 to 9 digits inside the first card
    const seen = {}, out = [];
    const add = function (id, via) { if (id && !seen[id]) { seen[id] = 1; out.push({ id: id, href: new URL('/horses/' + id + '/', location.origin).href, via: via }); } };
    document.querySelectorAll('a[href*="/horses/"]').forEach(function (a) { const m = /\/horses\/(\d{4,})/.exec(a.getAttribute('href') || ''); if (m) add(m[1], 'link'); });
    if (!out.length) {
      const c = cardEl(); if (c) { [].slice.call(c.parentElement ? c.parentElement.children : [c]).slice(0, 4).forEach(function (x) { const re = /\b(\d{6,9})\b/g; let m; const h = x.outerHTML; while ((m = re.exec(h))) add(m[1], 'card attribute/text'); }); }
    }
    return out;
  }
  function cardHtml() { const c = cardEl(); return c ? c.outerHTML.replace(/\s+/g, ' ').slice(0, 4500) : '(no block with "offers" found)'; }
  function pageInfo(id) {
    const out = [];
    const anchors = [].slice.call(document.querySelectorAll('a[href]')).slice(0, 14).map(function (a) { return (a.getAttribute('href') || '').slice(0, 90) + ' [' + (a.textContent || '').trim().slice(0, 20) + ']'; });
    out.push('first links: ' + anchors.join(' | '));
    if (id) {
      let hit = '';
      document.querySelectorAll('script').forEach(function (sc) { if (hit) return; const t = sc.textContent || ''; const i = t.indexOf(id); if (i >= 0) hit = t.slice(Math.max(0, i - 200), i + 300).replace(/\s+/g, ' '); });
      out.push('first card id ' + id + ' inside a script: ' + (hit || 'no'));
    }
    out.push('scripts: ' + [].slice.call(document.querySelectorAll('script[src]')).slice(0, 10).map(function (x) { return x.getAttribute('src').slice(0, 70); }).join(' | '));
    return out;
  }
  function probeText(t) {
    const g = function (re) { const m = re.exec(t); return m ? m[0].replace(/\s+/g, ' ').slice(0, 140) : '-'; };
    return {
      allTimeConfo: g(/All-time Confo[^A-Za-z]{0,60}/i), show25: /Latest 25 show results/i.test(t) ? 'yes' : 'no',
      gp: g(/Genetic Potential\s*\(?GP?\)?\s*\d{3}|\b\d{3}\s*[•·|]\s*\d/), header: g(/Conformation\s*[-–:]\s*(?:\d+\s*(?:VG-|VG|G\+|G|BA|A|P)\s*)+/)
    };
  }
  btn.onclick = async function () {
    btn.disabled = true; btn.textContent = 'Working ...';
    const lines = ['HR Market Probe 0.2', 'URL: ' + location.href, 'UA: ' + navigator.userAgent];
    try {
      const links = cardLinks(); lines.push('horse ids found: ' + links.length + ' ' + links.slice(0, 5).map(function (l) { return l.id + '(' + l.via + ')'; }).join(' , '));
      lines.push('', '--- first card html ---', cardHtml(), '', '--- page ---'); pageInfo(links[0] && links[0].id).forEach(function (x) { lines.push(x); });
      for (const l of links.slice(0, 3)) {
        lines.push('', '--- horse ' + l.id + ' ---');
        const t0 = Date.now();
        try {
          const r = await fetch(l.href, { credentials: 'include' }); const html = await r.text();
          lines.push('status ' + r.status + ', ' + html.length + ' bytes, ' + (Date.now() - t0) + ' ms, final url ' + r.url);
          const doc = new DOMParser().parseFromString(html, 'text/html'), txt = (doc.body ? doc.body.textContent : html).replace(/\s+/g, ' ');
          const p = probeText(txt); lines.push('in raw page: All-time Confo = ' + p.allTimeConfo, 'Latest 25 show results: ' + p.show25, 'GP: ' + p.gp, 'ratings header: ' + p.header);
          const ep = {}; (html.match(/["'](\/[A-Za-z0-9_\-\/]*(?:ajax|api|stats|tab)[A-Za-z0-9_\-\/.?=&]*)["']/gi) || []).forEach(function (s) { ep[s.slice(1, -1)] = 1; });
          lines.push('possible extra endpoints in the page: ' + (Object.keys(ep).slice(0, 12).join(' , ') || 'none'));
        } catch (e) { lines.push('failed: ' + (e && e.message || e)); }
        await sleep(2000);
      }
    } catch (e) { lines.push('error: ' + (e && e.message || e)); }
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:20px 8px;z-index:2147483647;background:#fff;color:#000;border:2px solid #1e3c3e;border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px';
    const ta = document.createElement('textarea'); ta.value = lines.join('\n'); ta.style.cssText = 'flex:1;font:11px monospace;width:100%;box-sizing:border-box';
    const row = document.createElement('div');
    const cp = document.createElement('button'); cp.textContent = 'Copy'; cp.style.cssText = 'padding:8px 14px;margin-right:8px';
    cp.onclick = function () { ta.select(); try { document.execCommand('copy'); cp.textContent = 'Copied'; } catch (e) { /* ignore */ } };
    const cl = document.createElement('button'); cl.textContent = 'Close'; cl.style.cssText = 'padding:8px 14px'; cl.onclick = function () { box.remove(); };
    row.appendChild(cp); row.appendChild(cl); box.appendChild(ta); box.appendChild(row); document.body.appendChild(box);
    btn.disabled = false; btn.textContent = 'Probe';
  };
})();
