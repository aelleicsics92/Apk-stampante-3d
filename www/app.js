'use strict';
/* Spoolio - magazzino filamenti, archivio stampe, calcolo costi. Sync cloud via Firebase Realtime Database (REST). */
const KEY = 'spoolio_v1', CFG = 'spoolio_cfg', PH = 'spoolio_photos', CALC = 'spoolio_calc';
const OF = 'onfocus="this.select()"';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : 0; };
const eur = n => (n || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const fmtT = m => { m = Math.round(m || 0); return m ? (m >= 60 ? Math.floor(m / 60) + 'h ' : '') + (m % 60 ? (m % 60) + 'm' : '') : '—'; };
const roundHalf = n => Math.ceil(n * 2 - 1e-9) / 2;
const jget = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn(e); } };

const BRANDS = {
  'sunlu': 'sunlu.com', 'bambu lab': 'bambulab.com', 'bambu': 'bambulab.com', 'esun': 'esun3d.com',
  'polymaker': 'polymaker.com', 'elegoo': 'elegoo.com', 'creality': 'creality.com', 'overture': 'overture3d.com',
  'eryone': 'eryone3d.com', 'jayo': 'jayo3d.com', 'anycubic': 'anycubic.com', 'kingroon': 'kingroon.com',
  'flashforge': 'flashforge.com', 'prusament': 'prusa3d.com', 'geeetech': 'geeetech.com', 'siraya tech': 'siraya.tech',
  'hatchbox': 'hatchbox3d.com', 'fiberlogy': 'fiberlogy.com', 'filamentive': 'filamentive.com', 'fillamentum': 'fillamentum.com',
};
const PAL = [['Nero', '#1a1a1a'], ['Antracite', '#3b3f45'], ['Grigio', '#8b9097'], ['Grigio chiaro', '#c9cdd2'], ['Bianco', '#f6f6f4'], ['Bone', '#eee5d0'], ['Beige', '#e3cfb4'], ['Sabbia', '#d8b98a'],
  ['Rosso', '#d62828'], ['Ciliegia', '#a4161a'], ['Corallo', '#ff6b6b'], ['Sakura', '#f7c6d4'], ['Rosa', '#f7a8c4'], ['Fucsia', '#e91e8c'], ['Magenta', '#d6249f'], ['Pesca', '#ffb48a'],
  ['Arancio', '#ff8a1f'], ['Terracotta', '#c8553d'], ['Giallo', '#f8d21b'], ['Oro', '#d4a72c'], ['Senape', '#c79a1d'], ['Lime', '#a3d93b'], ['Verde', '#3f9d46'], ['Foresta', '#1f6b3a'],
  ['Oliva', '#6b7a2a'], ['Salvia', '#9db38a'], ['Menta', '#a6e6d0'], ['Verde acqua', '#2cc5b0'], ['Ice', '#bfe4f3'], ['Azzurro', '#6ec1f0'], ['Cielo', '#4aa3df'], ['Blu', '#2563eb'],
  ['Klein', '#002fa7'], ['Navy', '#1c2541'], ['Oceano', '#1b6ca8'], ['Blu grey', '#6f8397'], ['Lavanda', '#c8b5ea'], ['Lilla', '#b9a2d8'], ['Viola', '#7c3aed'], ['Prugna', '#5b2a6e'],
  ['Galaxy', '#4f4a8f'], ['Cioccolato', '#5b3a29'], ['Caffe', '#7a4a2b'], ['Quercia', '#b38a58'], ['Argilla', '#b8704f'], ['Argento', '#c0c0c8'], ['Rame', '#b87333'], ['Bronzo', '#8c6a3f']];
const TYPES = ['PLA', 'PLA+', 'PLA Matte', 'PLA Silk', 'PLA Basic', 'PLA Marble', 'PLA Galaxy', 'PETG', 'ABS', 'ASA', 'TPU', 'PA', 'PC'];

/* ---------- stato ---------- */
let S = jget(KEY, null);
if (!S || !S.filaments) S = seedState();
S.settings = { ...DEF_SETTINGS, ...S.settings };
S.queue = S.queue || [];
S.sales = S.sales || [];
S.meta = { dirty: {}, photoDirty: {}, pushedAll: 0, ...S.meta };
if (!S.meta.mig2) { // migrazione unica: marca Sunlu e costo 12,99 sulle bobine gia' presenti
  S.meta.mig2 = 1;
  for (const f of S.filaments) if (f.id.startsWith('f_') && !f.d) { if (!f.brand) f.brand = 'Sunlu'; if (!(f.costo > 0)) f.costo = 12.99; f.u = Date.now(); S.meta.dirty['filaments:' + f.id] = 1; }
  jset(KEY, S);
}
const ensurePrinters = () => { if (!Array.isArray(S.settings.printers) || !S.settings.printers.length) S.settings.printers = [{ id: 'p1', nome: 'Bambu Lab P2S', watt: S.settings.watt || 150, usuraOra: S.settings.usuraOra ?? 0.25 }]; };
ensurePrinters();
let PHOTOS = jget(PH, {});
let V = { tab: 'mag', q: '', flt: 'all', sort: 'nome', pv: 'obj', r0: '', r1: '', pq: '', ft: [], fc: [], fb: [] };
const save = () => jset(KEY, S);
const list = c => S[c].filter(x => !x.d);
const fil = id => S.filaments.find(f => f.id === id && !f.d);
function touch(coll, rec) {
  rec.u = Date.now();
  S.meta.dirty[(coll === 'settings' ? 'settings:main' : coll + ':' + rec.id)] = 1;
  save(); schedSync();
}

/* ---------- logica filamenti / costi ---------- */
const fname = f => [f.brand, f.type, f.color].filter(Boolean).join(' ');
const tot = f => (f.nuove || 0) + (f.usate || 0);
const gTot = f => f.residuo || 0; // il residuo include già le bobine nuove
const fgr = f => { const g = Math.round(gTot(f)); return g >= 1000 ? (g / 1000).toFixed(2).replace('.', ',') + ' kg' : g + ' g'; };
function reWhy(f) {
  if (f.mk) return 'Segnato';
  if (f.ignora) return '';
  const st = S.settings;
  if (tot(f) <= 0) return '0 bobine';
  if (f.riordina) return 'Forzato';
  if (st.sogliaNuove > 0 && (f.nuove || 0) < st.sogliaNuove) return (f.nuove || 0) + ' nuove';
  if (st.sogliaGr > 0 && gTot(f) < st.sogliaGr) return Math.round(gTot(f)) + ' g rimasti';
  return '';
}
const needRe = f => !!reWhy(f);
const gcost = f => (f.costo > 0 ? f.costo / (f.peso || 1000) : S.settings.costoKg / 1000);
const gSearch = q => 'https://www.google.com/search?q=' + encodeURIComponent(q);
const site = b => BRANDS[(b || '').toLowerCase().trim()];
const isSunlu = f => (f.brand || '').toLowerCase().trim() === 'sunlu';
const IT_EN = { grigio: 'grey', giallo: 'yellow', rosa: 'pink', bianco: 'white', verde: 'green', blu: 'blue', rosso: 'red', nero: 'black', arancio: 'orange', viola: 'purple', marrone: 'brown', azzurro: 'light blue', oro: 'gold', argento: 'silver', lucido: 'silk', opaco: 'matte', matt: 'matte', cioccolato: 'chocolate', lavanda: 'lavender', acqua: 'aqua', viola_: 'violet' };
const trWords = t => t.split(/\s+/).filter(Boolean).map(w => IT_EN[w.toLowerCase()] || w).join(' ');
function colorQueries(f) {
  const m = f.color.match(/\((.*?)\)/), outer = f.color.replace(/\(.*?\)/g, '').trim(), inner = m ? m[1].trim() : '';
  const t = f.type || 'PLA', qs = [];
  [outer, inner].filter(Boolean).forEach(c => { const e = trWords(c); qs.push(`${t} ${e}`, `${t} ${e.split(' ').pop()}`); });
  qs.push(`${t} ${trWords(outer).split(' ')[0]}`, t, 'PLA');
  return [...new Set(qs.map(x => x.replace(/\s+/g, ' ').trim()))];
}
function productLink(f) {
  if (f.url) return f.url;
  if (isSunlu(f)) return 'https://store.sunlu.com/search?type=product&q=' + encodeURIComponent(colorQueries(f)[0]);
  const s = site(f.brand);
  return s ? gSearch(`site:${s} ${f.type || ''} ${f.color}`.replace(/\s+/g, ' ')) : gSearch(`${fname(f)} filamento 3D`);
}
const brandLink = f => site(f.brand) ? 'https://' + (site(f.brand) === 'sunlu.com' ? 'store.sunlu.com' : site(f.brand)) : gSearch(f.brand + ' filamento 3D');
function openUrl(u) { // browser predefinito del telefono
  try {
    const L = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AppLauncher;
    if (L && L.openUrl) { L.openUrl({ url: u }); return; }
  } catch (e) { }
  window.open(u, '_blank');
}
/* prezzi e link dal sito Sunlu (richieste native dal telefono, nessun blocco CORS) */
async function nget(url) {
  const H = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
  if (H && H.get) { const r = await H.get({ url, headers: { Accept: 'application/json' } }); if (r.status >= 400) throw new Error('HTTP ' + r.status); return typeof r.data === 'string' ? JSON.parse(r.data) : r.data; }
  const r = await fetch(url, { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
}
const SUNLU = 'https://store.sunlu.com', PRK = 'spoolio_pr2';
const okTitle = t => /filament|pla|petg|abs|tpu|asa|silk/i.test(t) && !/combo|bundle|spools|box|gift|dryer|printer|sample|sticker|nozzle/i.test(t);
async function sunluLookup(f, cache) {
  for (const q of colorQueries(f)) {
    if (!(q in cache)) {
      try { const d = await nget(`${SUNLU}/search/suggest.json?q=${encodeURIComponent(q)}&resources[type]=product&resources[limit]=6`); cache[q] = (d.resources && d.resources.results && d.resources.results.products) || []; } catch { cache[q] = []; }
    }
    const p = cache[q].find(x => okTitle(x.title || ''));
    if (p) { let pr = parseFloat(p.price) || 0; if (pr >= 100 && /^\d+$/.test(String(p.price))) pr /= 100; return { url: SUNLU + String(p.url).split('?')[0], price: pr }; }
  }
  return null;
}
const rateCache = {};
async function eurRate(origin) {
  if (origin in rateCache) return rateCache[origin];
  let r = 0;
  try {
    const c = (await nget(origin + '/cart.js')).currency;
    r = !c || c === 'EUR' ? 1 : ((await nget('https://api.frankfurter.app/latest?from=' + c + '&to=EUR')).rates.EUR || 0);
  } catch { r = 0; }
  return (rateCache[origin] = r);
}
const spoolsOf = t => { const m = t.match(/(\d+)\s*(?:x\s*)?(?:spools?|rolls?|pcs|pack|bobine)/i) || t.match(/(\d+)\s*kg/i); return m ? Math.max(1, +m[1]) : 1; };
/* prezzo per UNA bobina da 1 kg dalla pagina prodotto (variante del colore giusto) */
async function productPrice(f, url) {
  const m = url.match(/^(https?:\/\/[^/]*sunlu[^/]*)\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?products\/([^/?#]+)/i); if (!m) return null;
  const d = await nget(`${m[1]}/products/${m[2]}.js`), vs = d.variants || []; if (!vs.length) return null;
  const vtxt = v => v.title || [v.option1, v.option2, v.option3].filter(Boolean).join(' / ');
  const per = v => v.price / 100 / spoolsOf(vtxt(v));
  const vid = (url.match(/[?&]variant=(\d+)/) || [])[1];
  let pick = vid ? vs.find(v => String(v.id) === vid) : null;
  if (!pick) {
    const outer = f.color.replace(/\(.*?\)/g, '').trim(), inner = (f.color.match(/\((.*?)\)/) || [])[1] || '';
    const words = [...new Set([outer, inner].filter(Boolean).flatMap(c => [...c.toLowerCase().split(/\s+/), ...trWords(c).toLowerCase().split(/\s+/)]))].filter(w => w.length > 2 && !['matte', 'matt', 'pla'].includes(w));
    const sc = v => words.filter(w => vtxt(v).toLowerCase().includes(w)).length;
    const best = Math.max(...vs.map(sc));
    let pool = best > 0 ? vs.filter(v => sc(v) === best) : vs;
    const one = pool.filter(v => spoolsOf(vtxt(v)) === 1); if (one.length) pool = one;
    pick = pool.reduce((a, v) => (per(v) < per(a) ? v : a), pool[0]);
  }
  const mq = (String(d.title || '') + ' ' + vtxt(pick)).match(/(?:\bmin\.?|moq)\s*(\d+)/i);
  return { price: per(pick), origin: m[1], variant: vtxt(pick), id: pick.id, moq: mq ? +mq[1] : 0 };
}
async function cartSheet() {
  const fs = list('filaments').filter(f => needRe(f) && /^https?:\/\/[^/]+\/(?:[a-z-]+\/)?products\//i.test(f.url || ''));
  if (!fs.length) { toast('Nessuna bobina da riordinare con link prodotto'); return; }
  toast('Preparo il carrello…');
  const PU = /^https?:\/\/[^/]+\/(?:[a-z-]+\/)?products\//i;
  const extraFs = list('filaments').filter(f => !needRe(f) && !f.ignora && PU.test(f.url || '') && tot(f) > 0).sort((a, b) => gTot(a) - gTot(b) || (b.fin || 0) - (a.fin || 0)).slice(0, 8);
  const mk1 = async (f, extra) => {
    try {
      const pv = await productPrice(f, f.url); if (!pv) return null;
      const rate = await eurRate(pv.origin), pr = rate ? Math.round(pv.price * rate * 100) / 100 : (f.costo || 0);
      return { f, h: (f.url.match(/products\/([^/?#]+)/) || [])[1] || '', o: pv.origin, id: pv.id, v: pv.variant, pr, q: 1, on: !extra, extra, moq: pv.moq, why: extra ? '' : reWhy(f) };
    } catch (e) { console.warn(e); return null; }
  };
  const main = (await Promise.all(fs.map(f => mk1(f, false)))).filter(Boolean).sort((a, b) => gTot(a.f) - gTot(b.f));
  const ext = (await Promise.all(extraFs.map(f => mk1(f, true)))).filter(Boolean);
  const it = [...main, ...ext], nMain = main.length;
  if (!it.length) { toast('Impossibile leggere gli store'); return; }
  const eur = n => n.toFixed(2).replace('.', ',') + ' €';
  const row = (x, i) => `<div class="crow ${x.on ? '' : 'off'}" data-i="${i}" style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #f1f5f9;min-width:0">
    <input type="checkbox" class="cc" ${x.on ? 'checked' : ''} style="width:20px;height:20px;flex:none">
    <span style="width:14px;height:14px;border-radius:50%;background:${esc(x.f.hex || '#999')};border:1px solid #0002;flex:none"></span>
    <div style="flex:1;min-width:0"><div style="font-weight:600;font-size:.9rem">${esc(fname(x.f))}</div>
      <div style="font-size:.76rem;color:#111827;margin-top:1px">Nuove&nbsp;<b>${x.f.nuove || 0}</b> · Usate&nbsp;<b>${x.f.usate || 0}</b> · ≈&nbsp;<b>${fgr(x.f)}</b> · 🧵 <b>${x.f.fin || 0}</b></div>
      <div style="font-size:.72rem;color:#6b7280">${esc(x.v)} · ${eur(x.pr)}${x.why ? ` · <span class="badge b-amb" style="padding:1px 6px">${esc(x.why)}</span>` : ''}</div></div>
    <div style="display:flex;align-items:center;gap:4px;flex:none"><button class="btn ghost cm" style="padding:2px 8px">−</button><b class="cn" style="min-width:18px;text-align:center">${x.q}</b><button class="btn ghost cp" style="padding:2px 8px">+</button></div>
    <b class="ct" style="width:54px;text-align:right;font-size:.8rem;flex:none">${eur(x.pr * x.q)}</b>
    <button class="cd" style="border:0;background:none;font-size:1.1rem;flex:none">🗑</button></div>`;
  const body = `<div id="clist">${it.map((x, i) => (i === nMain && ext.length ? '<div style="margin:12px 0 2px;font-weight:700;font-size:.82rem;color:#6b7280">Per arrivare al minimo (non segnate, le più scarse): spunta per aggiungere</div>' : '') + row(x, i)).join('')}</div>
    <div id="cwarn" style="display:none;margin-top:8px;padding:8px 10px;border-radius:10px;background:#fffbeb;color:#92400e;font-size:.82rem"></div>
    <div id="ctot" style="margin:10px 0 6px;font-weight:700"></div>
    <button class="btn ghost" id="ccopy" style="width:100%">Copia lista spesa</button>`;
  const sel = () => it.filter(x => x.on && x.q > 0);
  openSheet('Carrello riordino', body, { label: 'Apri carrello', save: el => {
    const g = {}; sel().forEach(x => (g[x.o] = g[x.o] || []).push(x.id + ':' + x.q));
    const urls = Object.entries(g).map(([o, l]) => o + '/cart/' + l.join(','));
    if (!urls.length) { toast('Nessuna bobina selezionata'); return false; }
    urls.forEach((u, i) => setTimeout(() => openUrl(u), i * 1500));
  }, init: el => {
    const upd = () => {
      el.querySelectorAll('.crow').forEach(r => { const x = it[+r.dataset.i]; r.classList.toggle('off', !x.on); r.style.opacity = x.on ? 1 : .45; r.querySelector('.cn').textContent = x.q; r.querySelector('.ct').textContent = eur(x.pr * x.q); r.querySelector('.cc').checked = x.on; });
      const n = sel().reduce((a, x) => a + x.q, 0), t = sel().reduce((a, x) => a + x.q * x.pr, 0);
      $('#ctot', el).textContent = `Totale stimato: ${eur(t)} · ${n} bobine`;
      const grp = {}; it.forEach(x => { const g = grp[x.o + x.h] = grp[x.o + x.h] || { moq: 0, n: 0 }; g.moq = Math.max(g.moq, x.moq || 0); if (x.on) g.n += x.q; });
      const mm = S.settings.sogliaMin || 0, tn = sel().reduce((a, x) => a + x.q, 0);
      const bad = Object.values(grp).filter(g => g.moq && g.n > 0 && g.n < g.moq).map(g => g.moq - g.n);
      const lack = Math.max(mm > tn ? mm - tn : 0, ...bad, 0), mx = Math.max(mm, ...Object.values(grp).map(g => g.moq), 0);
      const w = $('#cwarn', el); w.style.display = mx ? 'block' : 'none';
      w.style.background = lack ? '#fffbeb' : '#ecfdf5'; w.style.color = lack ? '#92400e' : '#065f46';
      w.textContent = lack ? `⚠️ Minimo ${mx} bobine per prodotto/ordine: ne mancano ${lack}.` : `✓ Minimo ordine ${mx} bobine rispettato.`;
      const miss = lack, moq = mx;
      const ok = el.querySelector('[data-s=ok]'); ok.textContent = `Apri carrello (${n})` + (moq && miss > 0 ? ` · mancano ${miss}` : '');
    };
    el.addEventListener('click', e => {
      const r = e.target.closest('.crow'); if (!r) { if (e.target.id === 'ccopy') share('Lista spesa:\n' + sel().map(x => `- ${x.q}x ${fname(x.f)}`).join('\n') + `\nTotale: ${eur(sel().reduce((a, x) => a + x.q * x.pr, 0))}`, 'Lista spesa'); return; }
      const x = it[+r.dataset.i];
      if (e.target.closest('.cp')) x.q++;
      else if (e.target.closest('.cm')) x.q = Math.max(1, x.q - 1);
      else if (e.target.closest('.cd')) x.on = false;
      else if (e.target.classList.contains('cc')) x.on = e.target.checked;
      else return;
      upd();
    });
    upd();
  } });
}
let PRB = false;
async function refreshPrices(force) {
  if (PRB) return;
  if (!force && Date.now() - jget(PRK, 0) < 600e3) return;
  const fs = list('filaments').filter(f => isSunlu(f) && f.auto !== 0 && (!f.url || /sunlu/i.test(f.url)));
  if (!fs.length) { if (force) toast('Nessuna bobina Sunlu da aggiornare'); return; }
  PRB = true; let n = 0, ok = 0;
  try {
    const cache = {};
    for (const f of fs) {
      try {
        let url = f.url, ch = false;
        if (!/\/products\//.test(url || '')) {
          const r = await sunluLookup(f, cache); if (!r) continue;
          url = r.url; if (!f.url || f.urlAuto) { f.url = url; f.urlAuto = 1; ch = true; }
        }
        const pv = await productPrice(f, url); if (!pv) continue; ok++;
        const rate = await eurRate(pv.origin), pr = Math.round(pv.price * rate * 100) / 100;
        if ((f.costo || 0) > 25) { f.costo = 12.99; ch = true; }
        if (rate && pr >= 6 && pr <= 25) { if (Math.abs((f.costo || 0) - pr) > 0.004) { f.costo = pr; ch = true; } if (f.pvar !== pv.variant) { f.pvar = pv.variant; ch = true; } if (!f.pagg || ch) f.pagg = Date.now(); }
        if (ch) { touch('filaments', f); n++; }
      } catch (e) { console.warn(e); }
    }
    if (ok) jset(PRK, Date.now());
  } catch (e) { console.warn(e); }
  PRB = false;
  if (n && !sheet && V.tab === 'mag') render();
  if (force) toast(ok ? `Prezzi aggiornati (${n} modificati su ${ok})` : 'Sito Sunlu non raggiungibile');
}
/* costi */
const printerOf = id => { const L = S.settings.printers || []; return L.find(p => p.id === id) || L[0] || { id: 'p1', nome: 'Stampante', watt: S.settings.watt || 150, usuraOra: S.settings.usuraOra || 0.25 }; };
function calc(items, min, o = {}) {
  const st = S.settings, pr = printerOf(o.pid); let mat = 0, est = false, nc = 0;
  for (const it of items) {
    if (!(it.g > 0)) continue; nc++;
    if (it.f) { mat += it.g * gcost(it.f); if (!(it.f.costo > 0)) est = true; }
    else { const k = it.costKg > 0 ? it.costKg : st.costoKg; mat += it.g * k / 1000; if (!(it.costKg > 0)) est = true; }
  }
  const purge = nc > 1 ? mat * (st.purge || 0) / 100 : 0;
  const h = (min || 0) / 60, kwhP = st.kwh > 0 ? st.bolletta / st.kwh : 0;
  const en = h * kwhP * pr.watt / 1000, us = h * pr.usuraOra;
  const lav = (o.lav || 0) / 60 * (st.manoOra || 0), extra = o.extra || 0;
  const run = mat + purge + en + us, fail = run * st.fallimento / 100, t = run + fail + lav + extra;
  return { mat, purge, en, us, fail, lav, extra, tot: t, price: roundHalf(t * st.ricarico), est, kwhP, pr };
}
const printItems = p => (p.colori || []).map(c => ({ f: fil(c.fid), g: num(c.g) }));
const printGrams = p => (p.colori || []).reduce((a, c) => a + num(c.g), 0);
const printCalc = p => calc(printItems(p), p.minuti, { pid: p.pid, extra: p.extra, lav: p.lav });
const hexOf = c => (c.fid && fil(c.fid) ? fil(c.fid).hex : '');
function consume(f, g) { // scarico automatico: prima le bobine usate, poi apre le nuove
  const w = f.peso || 1000, open0 = Math.max(0, f.residuo - f.nuove * w), t0 = tot(f);
  f.residuo = Math.max(0, f.residuo - g);
  if (g < open0) f.usate = Math.max(1, Math.ceil(f.usate * (open0 - g) / open0));
  else {
    const k = Math.min(f.nuove, Math.ceil((g - open0) / w)); f.nuove -= k;
    f.usate = f.residuo - f.nuove * w > 0.5 ? 1 : 0;
  }
  if (tot(f) < t0) f.fin = (f.fin || 0) + (t0 - tot(f));
}

/* ---------- UI helpers ---------- */
let toastT;
function toast(msg, undo) {
  const t = $('#toast'); t.innerHTML = esc(msg) + (undo ? '<button>Annulla</button>' : '');
  t.className = 'on'; clearTimeout(toastT);
  if (undo) $('button', t).onclick = () => { undo(); t.className = ''; };
  toastT = setTimeout(() => t.className = '', undo ? 5000 : 2200);
}
let acBoxes = [];
function clearAC() { acBoxes.forEach(b => b.remove()); acBoxes = []; }
function attachAC(input, getItems, onPick) {
  const box = document.createElement('div'); box.className = 'ac'; box.hidden = true;
  document.body.appendChild(box); acBoxes.push(box);
  let idx = -1, items = [];
  const hide = () => { box.hidden = true; idx = -1; };
  const mark = () => $$('div', box).forEach((d, i) => d.classList.toggle('on', i === idx));
  const show = () => {
    items = getItems(input.value.trim()).slice(0, 8);
    if (!items.length) return hide();
    box.innerHTML = items.map((it, i) => `<div data-i="${i}">${it.hex ? `<i style="background:${esc(it.hex)}"></i>` : ''}<span>${esc(it.label)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</div>`).join('');
    const r = input.getBoundingClientRect();
    box.style.left = r.left + 'px'; box.style.width = Math.max(r.width, 200) + 'px';
    const below = innerHeight - r.bottom > 200;
    box.style.top = below ? r.bottom + 2 + 'px' : 'auto'; box.style.bottom = below ? 'auto' : innerHeight - r.top + 2 + 'px';
    box.hidden = false; idx = -1;
  };
  const pick = i => { hide(); onPick(items[i]); };
  input.addEventListener('input', show); input.addEventListener('focus', show);
  input.addEventListener('keydown', e => {
    if (box.hidden) return;
    if (e.key === 'ArrowDown') { idx = (idx + 1) % items.length; mark(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { idx = (idx - 1 + items.length) % items.length; mark(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); pick(idx >= 0 ? idx : 0); }
    else if (e.key === 'Tab' && idx >= 0) { pick(idx); }
    else if (e.key === 'Escape') { e.stopPropagation(); hide(); }
  }, true);
  input.addEventListener('blur', () => setTimeout(hide, 160));
  box.addEventListener('mousedown', e => { e.preventDefault(); const d = e.target.closest('[data-i]'); if (d) pick(+d.dataset.i); });
}
const filItems = q => {
  const t = q.toLowerCase().split(/\s+/).filter(Boolean);
  return list('filaments').filter(f => t.every(w => fname(f).toLowerCase().includes(w)))
    .sort((a, b) => (tot(b) > 0) - (tot(a) > 0) || fname(a).localeCompare(fname(b)))
    .map(f => ({ label: fname(f), hex: f.hex, sub: tot(f) > 0 ? tot(f) + ' bob.' : 'esaurito', f }));
};
const listItems = arr => q => arr().filter(x => x.toLowerCase().includes(q.toLowerCase()) && x.toLowerCase() !== q.toLowerCase()).map(x => ({ label: x }));

/* sheet (finestra modale) */
let sheet = null, skipPop = false;
function openSheet(title, body, o = {}) {
  removeSheet();
  const el = document.createElement('div'); el.className = 'sheet-bg';
  el.innerHTML = `<div class="sheet" role="dialog"><div class="grab"></div><h2>${esc(title)}</h2><div class="sbody">${body}</div><div class="sbtns">${o.del ? '<button class="btn danger" data-s="del">Elimina</button>' : ''}${o.dup ? '<button class="btn ghost" data-s="dup">⧉ Duplica</button>' : ''}<span style="flex:1"></span><button class="btn ghost" data-s="x">Annulla</button><button class="btn primary" data-s="ok">${o.label || 'Salva'}</button></div></div>`;
  document.body.appendChild(el);
  sheet = { el, ...o }; history.pushState({ sheet: 1 }, '');
  const doSave = () => { if (o.save && o.save(el) === false) return; closeSheet(); };
  el.addEventListener('mousedown', e => { if (e.target === el) closeSheet(); });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    if (b.dataset.s === 'x') closeSheet();
    else if (b.dataset.s === 'ok') doSave();
    else if (b.dataset.s === 'dup') o.dup(el);
    else if (b.dataset.s === 'del') {
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Sicuro? Tocca ancora'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Elimina'; }, 3000); return; }
      o.del(); closeSheet();
    }
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeSheet(); }
    else if (e.key === 'Enter' && e.target.matches('input:not([type=file]):not([type=checkbox])')) { e.preventDefault(); doSave(); }
  });
  if (o.init) o.init(el);
  const sh = $('.sheet', el), sb = $('.sbody', el); let y0 = 0, dy = 0, drag = false, t0 = 0, hdr = false, noDrag = false;
  sh.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; dy = 0; drag = false; t0 = Date.now(); hdr = !e.target.closest('.sbody'); noDrag = !!e.target.closest('input[type=range]'); }, { passive: true });
  sh.addEventListener('touchmove', e => {
    const d = e.touches[0].clientY - y0;
    if (!drag) { if (!noDrag && d > 8 && (hdr || sb.scrollTop <= 0) && !e.target.closest('.sbtns')) { drag = true; acBoxes.forEach(b => b.hidden = true); if (document.activeElement) document.activeElement.blur(); } else return; }
    dy = Math.max(0, d); sh.style.transition = 'none'; sh.style.transform = `translateY(${dy}px)`; el.style.background = `rgba(15,23,42,${.45 * Math.max(0, 1 - dy / 500)})`; e.preventDefault();
  }, { passive: false });
  sh.addEventListener('touchend', () => {
    if (!drag) return; drag = false;
    sh.style.transition = 'transform .18s';
    if (dy > 110 || dy / Math.max(1, Date.now() - t0) > .6) { sh.style.transform = 'translateY(100%)'; setTimeout(closeSheet, 170); }
    else { sh.style.transform = ''; el.style.background = ''; }
  });
}
function removeSheet() { if (sheet) { sheet.el.remove(); sheet = null; } clearAC(); if (SY.pend) { SY.pend = 0; setTimeout(render, 0); } }
function closeSheet() { removeSheet(); if (history.state && history.state.sheet) { skipPop = true; history.back(); } }
try {
  const A = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (A && A.addListener) A.addListener('backButton', () => {
    if ($('.scan')) $('.scan button').click(); else if (sheet) closeSheet(); else if (V.tab !== 'mag') { V.tab = 'mag'; render(); } else if (A.exitApp) A.exitApp();
  });
} catch (e) { }
addEventListener('popstate', () => { if (skipPop) { skipPop = false; return; } removeSheet(); });

/* ---------- render ---------- */
function render() {
  clearAC(); document.documentElement.style.setProperty('--hh', $('#top').offsetHeight + 'px');
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === V.tab));
  $('#fab').style.display = (V.tab === 'mag' || V.tab === 'print' || V.tab === 'queue') ? 'grid' : 'none';
  const v = $('#view');
  v.innerHTML = { mag: viewMag, print: viewPrint, queue: viewQueue, calc: viewCalc, set: viewSet }[V.tab]();
  ({ calc: bindCalc, set: bindSet }[V.tab] || (() => { }))();
  setDot();
}

const MAT = { PLA: 'b-g', PETG: 'b-b', ABS: 'b-red', ASA: 'b-o', TPU: 'b-q' };
const typeBadge = f => {
  if (!f.type) return `<a class="badge b-gy" data-a="edit" data-id="${f.id}">tipo?</a>`;
  const k = Object.keys(MAT).find(m => f.type.toUpperCase().startsWith(m));
  return `<span class="badge ${MAT[k] || 'b-gy'}">${esc(f.type)}</span>`;
};
const STATI = { sigillata: '🔒 Sigillata', drybox: '📦 Dry Box', essicca: '💧 Da essiccare' };
const COLF = [['Bianco', '#f5f5f5'], ['Nero', '#111'], ['Grigio', '#888'], ['Rosso', '#e11d2e'], ['Arancione', '#f97316'], ['Giallo', '#facc15'], ['Verde', '#16a34a'], ['Azzurro', '#06b6d4'], ['Blu', '#2563eb'], ['Viola', '#7c3aed'], ['Rosa', '#ec4899'], ['Marrone', '#92400e']];
function colFam(hx) {
  if (!/^#?[0-9a-f]{6}$/i.test(hx || '')) return 'Grigio';
  const [H, S, L] = hex2hsl(hx);
  if (L > 90) return 'Bianco'; if (L < 14) return 'Nero'; if (S < 14) return L > 75 ? 'Bianco' : L < 25 ? 'Nero' : 'Grigio';
  if (H < 15 || H >= 345) return L < 38 ? 'Marrone' : 'Rosso';
  if (H < 40) return L < 55 ? 'Marrone' : 'Arancione';
  if (H < 70) return 'Giallo'; if (H < 165) return 'Verde'; if (H < 200) return 'Azzurro';
  if (H < 255) return 'Blu'; if (H < 295) return 'Viola'; return 'Rosa';
}
const nFilt = () => V.ft.length + V.fc.length + V.fb.length;
function filtSheet() {
  const all = list('filaments'), uniq = a => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y));
  const T = uniq(all.map(f => f.type)), B = uniq(all.map(f => f.brand)), C = COLF.filter(([n]) => all.some(f => colFam(f.hex) === n));
  const sel = { ft: [...V.ft], fc: [...V.fc], fb: [...V.fb] };
  const grp = (k, t, items) => items.length ? `<h4 style="margin:12px 0 6px;font-size:.8rem;color:#6b7280;text-transform:uppercase">${t}</h4><div class="chips" style="flex-wrap:wrap">${items.map(([v, dot]) => `<button class="chip ${sel[k].includes(v) ? 'on' : ''}" data-fk="${k}" data-fv="${esc(v)}">${dot ? `<i style="display:inline-block;width:11px;height:11px;border-radius:50%;background:${dot};border:1px solid #0003;margin-right:5px"></i>` : ''}${esc(v)}</button>`).join('')}</div>` : '';
  openSheet('Filtri', grp('ft', 'Categoria / tipo', T.map(v => [v])) + grp('fc', 'Colore', C.map(([n, c]) => [n, c])) + grp('fb', 'Marca', B.map(v => [v])) + `<button class="btn ghost" id="frs" style="width:100%;margin-top:14px">Azzera filtri</button>`, { label: 'Applica', save: () => { V.ft = sel.ft; V.fc = sel.fc; V.fb = sel.fb; render(); }, init: el => {
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-fk]');
      if (b) { const a = sel[b.dataset.fk], v = b.dataset.fv, i = a.indexOf(v); i < 0 ? a.push(v) : a.splice(i, 1); b.classList.toggle('on'); }
      else if (e.target.id === 'frs') { sel.ft = []; sel.fc = []; sel.fb = []; el.querySelectorAll('[data-fk]').forEach(x => x.classList.remove('on')); }
    });
  } });
}
function viewMag() {
  const all = list('filaments');
  const out = f => tot(f) <= 0, low = f => !out(f) && (f.residuo < S.settings.soglia || needRe(f));
  const nOut = all.filter(needRe).length;
  const q = V.q.toLowerCase();
  let rows = all.filter(f => (!q || (fname(f) + ' ' + f.note + ' ' + (f.barcode || '')).toLowerCase().includes(q)) && (!V.ft.length || V.ft.includes(f.type)) && (!V.fb.length || V.fb.includes(f.brand)) && (!V.fc.length || V.fc.includes(colFam(f.hex))) && ({
    all: () => true, stock: () => !out(f), low: () => low(f), done: () => out(f), out: () => needRe(f), new: () => f.nuove > 0, used: () => f.usate > 0, dry: () => f.stato === 'essicca' || f.stato === 'drybox',
  })[V.flt]());
  const nm = (a, b) => fname(a).localeCompare(fname(b)), cf = f => COLF.findIndex(c => c[0] === colFam(f.hex));
  const SORTS = { nome: (a, b) => (out(a) - out(b)) || nm(a, b), marca: (a, b) => (a.brand || '').localeCompare(b.brand || '') || nm(a, b), tipo: (a, b) => (a.type || '').localeCompare(b.type || '') || nm(a, b),
    colore: (a, b) => cf(a) - cf(b) || nm(a, b), qd: (a, b) => tot(b) - tot(a) || nm(a, b), qa: (a, b) => tot(a) - tot(b) || nm(a, b),
    gd: (a, b) => gTot(b) - gTot(a) || nm(a, b), ga: (a, b) => gTot(a) - gTot(b) || nm(a, b), pd: (a, b) => (b.costo || 0) - (a.costo || 0) || nm(a, b), pa: (a, b) => (a.costo || 0) - (b.costo || 0) || nm(a, b), fd: (a, b) => (b.fin || 0) - (a.fin || 0) || nm(a, b) };
  rows.sort(SORTS[V.sort] || SORTS.nome);
  const SL = { nome: 'Nome', marca: 'Marca', tipo: 'Tipo', colore: 'Colore', qd: 'Bobine: più prima', qa: 'Bobine: meno prima', gd: 'Grammi: più prima', ga: 'Grammi: meno prima', pd: 'Prezzo: alto prima', pa: 'Prezzo: basso prima', fd: 'Più usati (esaurite)' };
  return `<div class="stats">
    <button class="stat ${V.flt === 'stock' ? 'on' : ''}" data-a="flt" data-t="1" data-k="stock"><b>${all.filter(f => !out(f)).length}</b><span>Tipi</span></button>
    <button class="stat ${V.flt === 'new' ? 'on' : ''}" data-a="flt" data-t="1" data-k="new"><b>${all.reduce((a, f) => a + (f.nuove || 0), 0)}</b><span>Nuove</span></button>
    <button class="stat ${V.flt === 'used' ? 'on' : ''}" data-a="flt" data-t="1" data-k="used"><b>${all.reduce((a, f) => a + (f.usate || 0), 0)}</b><span>Usate</span></button>
    <button class="stat ${nOut ? 'warn' : ''} ${V.flt === 'out' ? 'on' : ''}" data-a="flt" data-t="1" data-k="out"><b>${nOut}</b><span>Riordina</span></button></div>
  <div class="sbar"><input class="search" id="q" type="text" ${OF} placeholder="Cerca marca, tipo, colore o codice" value="${esc(V.q)}" style="flex:1;min-width:0"><button data-a="cart" aria-label="Carrello riordino" style="position:relative;flex:none;width:46px;height:46px;border-radius:14px;border:1px solid #d1fae5;background:#ecfdf5;font-size:1.25rem">🛒${nOut ? `<span style="position:absolute;top:-6px;right:-6px;min-width:19px;height:19px;border-radius:10px;background:#059669;color:#fff;font-size:.7rem;font-weight:700;line-height:19px;text-align:center;padding:0 4px">${nOut}</span>` : ''}</button></div>
  <div class="fbar"><button class="fbtn ${nFilt() ? 'on' : ''}" data-a="filt">⚙ Filtri${nFilt() ? ' (' + nFilt() + ')' : ''}</button><label class="fbtn sel">⇅ ${SL[V.sort] || "Nome"}<select id="fsort" ${OF}>${Object.entries(SL).map(([k, l]) => `<option value="${k}" ${V.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
  <div class="chips">${[['all', 'Tutti'], ['stock', 'In scorta'], ['low', 'Bassi'], ['done', 'Finiti'], ['dry', '💧 Essiccazione']].map(([k, l]) => `<button class="chip ${V.flt === k ? 'on' : ''}" data-a="flt" data-k="${k}">${l}</button>`).join('')}
    <button class="chip" data-a="scan">📷 Scansiona</button><button class="chip" data-a="prices">↻ Prezzi Sunlu</button>
    ${V.flt === 'out' && rows.length ? '<button class="chip" data-a="copyreorder">Copia lista</button>' : ''}${V.flt === 'out' && list('filaments').some(f => f.mk) ? `<button class="chip" data-a="unmk" style="background:#ede9fe;color:#6d28d9;border-color:#c4b5fd">✓ Deseleziona segnati (${list('filaments').filter(f => f.mk).length})</button>` : ''}</div>
  <div class="list">${rows.map(filCard).join('') || '<div class="empty">Nessuna bobina. Tocca + per aggiungerne una, oppure collega il cloud in Impostazioni.</div>'}</div>`;
}
function filCard(f) {
  const t = tot(f), isOut = t <= 0, isLow = !isOut && (f.residuo < S.settings.soglia || needRe(f));
  const pct = t > 0 ? Math.min(100, Math.round(100 * f.residuo / (t * (f.peso || 1000)))) : 0;
  return `<div class="card${f.mk ? ' mk' : ''}" data-id="${f.id}" data-c="f">
    <div class="crow1"><div class="sw" style="background:${esc(f.hex || '#ccc')}"></div>
      <div class="ti"><div class="small">${f.brand ? `<a class="lk has" data-a="brand" data-id="${f.id}">${esc(f.brand)}</a>` : '<a class="lk" data-a="edit" data-id="' + f.id + '">marca?</a>'} ${typeBadge(f)}
        ${f.mk ? '<span class="badge b-mk">✓ Da riordinare</span>' : ''}${isOut ? '<span class="badge b-red">Esaurito</span>' : ''}${needRe(f) && !isOut && !f.mk ? `<span class="badge b-amb">Riordina · ${esc(reWhy(f))}</span>` : ''}${isLow ? '<span class="badge b-amb">Basso</span>' : ''}${STATI[f.stato] ? `<span class="badge b-gy">${STATI[f.stato]}</span>` : ''}</div>
        <div class="name"><a class="lk ${f.url ? 'has' : ''}" data-a="link" data-id="${f.id}" title="${f.url ? 'Apri link prodotto' : 'Cerca sul sito'}">${esc(f.color)} ${f.url ? '↗' : '🔍'}</a></div></div>
      <div class="money">${f.costo > 0 ? eur(f.costo) : '<span class="small">costo?</span>'}<small>bobina${f.pagg && f.auto !== 0 ? ' · dal sito' : ''}</small></div></div>
    <div class="bar ${isLow || isOut ? 'low' : ''}"><i style="width:${pct}%"></i></div>
    <div class="small" style="margin-top:-3px;${f.fin ? 'color:#374151' : 'color:#9ca3af'}">🧵 Esaurite: <b>${f.fin || 0}</b></div>
    <div class="meta"><div class="steps">
      <div class="stp">Nuove <button data-a="n" data-id="${f.id}" data-k="nuove" data-d="-1">−</button><b>${f.nuove}</b><button data-a="n" data-id="${f.id}" data-k="nuove" data-d="1">+</button></div>
      <div class="stp">Usate <button data-a="n" data-id="${f.id}" data-k="usate" data-d="-1">−</button><b>${f.usate}</b><button data-a="n" data-id="${f.id}" data-k="usate" data-d="1">+</button></div></div>
      <a class="lk" data-a="resid" data-id="${f.id}" title="Imposta peso residuo">≈ ${f.residuo >= 1000 ? (f.residuo / 1000).toFixed(2) + ' kg' : Math.round(f.residuo) + ' g'} ✎</a></div></div>`;
}

const isoD = d => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 6e4); return z.toISOString().slice(0, 10); };
function monthRange(off) { const n = new Date(), a = new Date(n.getFullYear(), n.getMonth() + off, 1), b = new Date(n.getFullYear(), n.getMonth() + off + 1, 0); return [isoD(a), isoD(b)]; }
function viewSales() {
  if (!V.r0 || !V.r1) [V.r0, V.r1] = monthRange(0);
  const all = list('sales').filter(x => x.data >= V.r0 && x.data <= V.r1).sort((a, b) => b.data.localeCompare(a.data) || (b.u || 0) - (a.u || 0));
  const rev = x => (x.prezzo || 0) * (x.qty || 1), cst = x => (x.costo || 0) * (x.qty || 1);
  const R = all.reduce((a, x) => a + rev(x), 0), C = all.reduce((a, x) => a + cst(x), 0), N = all.reduce((a, x) => a + (x.qty || 1), 0);
  const byM = {}, byO = {};
  all.forEach(x => { const m = x.data.slice(0, 7); (byM[m] = byM[m] || { r: 0, c: 0, n: 0 }); byM[m].r += rev(x); byM[m].c += cst(x); byM[m].n += x.qty || 1; const o = byO[x.nome] = byO[x.nome] || { r: 0, c: 0, n: 0 }; o.r += rev(x); o.c += cst(x); o.n += x.qty || 1; });
  const MN = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'], ml = m => MN[+m.slice(5) - 1] + ' ' + m.slice(0, 4), dl = d => d.split('-').reverse().join('/');
  const mg = (r, c) => `<b class="${r - c >= 0 ? 'pos' : 'neg'}">${eur(r - c)}</b>`;
  return `<div class="seg"><button data-a="pv" data-k="obj">Oggetti</button><button class="on" data-a="pv" data-k="sales">Vendite</button></div>
  <div class="chips"><button class="chip" data-a="srm" data-d="-1">‹ Prec.</button><button class="chip" data-a="srq" data-k="m0">Questo mese</button><button class="chip" data-a="srm" data-d="1">Succ. ›</button><button class="chip" data-a="srq" data-k="y">Anno</button><button class="chip" data-a="srq" data-k="all">Tutto</button></div>
  <div class="g2" style="margin:8px 0"><div class="f"><label>Dal</label><input id="sr0" type="date" ${OF} value="${V.r0}"></div><div class="f"><label>Al</label><input id="sr1" type="date" ${OF} value="${V.r1}"></div></div>
  <div class="stats"><div class="stat"><b>${eur(R).replace(',00', '')}</b><span>Vendite</span></div><div class="stat"><b>${eur(R - C).replace(',00', '')}</b><span>Margine</span></div><div class="stat"><b>${N}</b><span>Pezzi</span></div><div class="stat"><b>${R ? Math.round((R - C) / R * 100) + '%' : '—'}</b><span>Margine %</span></div></div>
  ${Object.keys(byM).length > 1 ? `<div class="lab" style="margin:12px 0 4px">Per mese</div><table class="dt"><tr><th>Mese</th><th>Pezzi</th><th>Vendite</th><th>Margine</th></tr>${Object.keys(byM).sort().reverse().map(m => `<tr><td>${ml(m)}</td><td>${byM[m].n}</td><td>${eur(byM[m].r)}</td><td>${mg(byM[m].r, byM[m].c)}</td></tr>`).join('')}</table>` : ''}
  ${Object.keys(byO).length ? `<div class="lab" style="margin:12px 0 4px">Per oggetto</div><table class="dt"><tr><th>Oggetto</th><th>Pezzi</th><th>Vendite</th><th>Margine</th></tr>${Object.entries(byO).sort((a, b) => b[1].r - a[1].r).map(([n, o]) => `<tr><td>${esc(n)}</td><td>${o.n}</td><td>${eur(o.r)}</td><td>${mg(o.r, o.c)}</td></tr>`).join('')}</table>` : ''}
  <div class="lab" style="margin:12px 0 4px">Registro vendite</div>
  <div class="list">${all.map(x => `<div class="qi"><div class="qh"><div class="qn">${esc(x.nome)}<small>${dl(x.data)} · ${x.qty || 1} × ${eur(x.prezzo)} · margine ${eur(rev(x) - cst(x))}${x.col ? ' · ' + esc(x.col.join(', ')) : ''}</small></div><b>${eur(rev(x))}</b><div class="qs"><button data-a="sedit" data-id="${x.id}" aria-label="Modifica">✎</button><button data-a="sdel" data-id="${x.id}" aria-label="Elimina">🗑</button></div></div></div>`).join('') || '<div class="empty">Nessuna vendita nel periodo. Tocca + o "💰 Vendi" su un oggetto.</div>'}</div>`;
}
function saleEdit(x) {
  if (!x) return;
  const o = x.pid && list('prints').find(p => p.id === x.pid), uc = o ? Math.round(unitCost(o) * 100) / 100 : 0;
  const body = `<p style="margin:0 0 8px;font-weight:700">${esc(x.nome)}</p>
    <div class="g2"><div class="f"><label>Quantità</label><input id="sq" type="number" min="1" step="1" inputmode="numeric" ${OF} value="${x.qty || 1}"></div>
    <div class="f"><label>Prezzo per pezzo €</label><input id="sp" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${x.prezzo || 0}"></div></div>
    <div class="g2"><div class="f"><label>Costo per pezzo €</label><input id="sc" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${x.costo || 0}"></div>
    <div class="f"><label>Data</label><input id="sd" type="date" ${OF} value="${esc(x.data || isoD(new Date()))}"></div></div>
    ${uc > 0 ? `<button class="btn ghost" type="button" id="suc" style="width:100%;margin-top:4px">Usa costo attuale (${eur(uc)})</button>` : ''}`;
  openSheet('Modifica vendita', body, { label: 'Salva', init: el => { const b = $('#suc', el); if (b) b.onclick = () => { $('#sc', el).value = uc; }; }, save: el => {
    x.qty = Math.max(1, Math.round(num($('#sq', el).value) || 1)); x.prezzo = num($('#sp', el).value); x.costo = num($('#sc', el).value); x.data = $('#sd', el).value || x.data;
    touch('sales', x); render(); toast('Vendita aggiornata');
  } });
}
function sellSheet(p) {
  let pr = p || null;
  const body = `${p ? `<p style="margin:0 0 8px;font-weight:700">${esc(p.nome)}</p>` : `<div class="f"><label>Oggetto (cerca tra i salvati o scrivi)</label><input id="svn" type="text" ${OF} autocomplete="off" placeholder="es. Snoopy"></div>`}
    <div class="g2"><div class="f"><label>Quantità</label><input id="svq" type="number" min="1" step="1" inputmode="numeric" ${OF} value="1"></div>
    <div class="f"><label>Prezzo per pezzo €</label><input id="svp" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${p ? p.prezzo || '' : ''}"></div></div>
    <div id="svcw"></div>
    <div class="f"><label>Data</label><input id="svd" type="date" ${OF} value="${isoD(new Date())}"></div>
    <label class="row" style="font-size:.9rem;font-weight:600"><input id="svs" type="checkbox" ${p && p.scorta > 0 ? 'checked' : ''}> Scala dai pezzi in magazzino</label>`;
  openSheet('Registra vendita', body, { label: 'Salva', init: el => {
    const drawC = () => {
      const o = pr && list('prints').find(x => x.id === pr.id), n = o && cpOn(o) ? Math.min(o.scorta || 0, 30) : 0, w = $('#svcw', el);
      w.innerHTML = n && $('#svs', el).checked ? `<div class="lab" style="margin:4px 0">Quale copia hai venduto?</div>` + Array.from({ length: n }, (_, i) => { const x = (o.cp || [])[i] || []; return `<label class="row" style="font-size:.92rem;padding:4px 0"><input type="checkbox" class="svc" data-i="${i}" ${i === 0 ? 'checked' : ''} style="width:20px;height:20px"> <span class="dots">${x.length ? x.map(c => `<span class="dot"><i style="background:${esc(c.h || '#999')}"></i>${esc(c.n)}</span>`).join('') : `<span class="dot x">Copia ${i + 1} (colore non indicato)</span>`}</span></label>`; }).join('') : '';
    };
    el.addEventListener('change', e => {
      if (e.target.matches('.svc')) { const k = $$('.svc:checked', el).length; $('#svq', el).value = Math.max(1, k); }
      if (e.target.id === 'svs') drawC();
    });
    drawC();
    if (!p) { const inp = $('#svn', el); attachAC(inp, q => list('prints').filter(x => !q || x.nome.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.nome.localeCompare(b.nome)).map(x => ({ label: x.nome, p: x })), it => { inp.value = it.label; pr = it.p; $('#svp', el).value = it.p.prezzo || ''; $('#svs', el).checked = it.p.scorta > 0; $('#svq', el).value = 1; drawC(); $('#svq', el).focus(); }); inp.addEventListener('input', () => { pr = null; drawC(); }); }
  }, save: el => {
    const nome = p ? p.nome : $('#svn', el).value.trim(); if (!nome) { toast('Scegli l\'oggetto'); return false; }
    const q = Math.max(1, Math.round(num($('#svq', el).value) || 1)), prezzo = num($('#svp', el).value), data = $('#svd', el).value || isoD(new Date());
    if (!pr) pr = list('prints').find(x => x.nome.toLowerCase() === nome.toLowerCase()) || null;
    const o = pr && list('prints').find(x => x.id === pr.id), has = o && (printGrams(o) > 0 || o.minuti > 0);
    const rec = { id: uid(), pid: o ? o.id : '', nome, qty: q, prezzo, costo: o ? Math.round(unitCost(o) * 100) / 100 : 0, data };
    if (o && $('#svs', el).checked && o.scorta > 0) {
      const cp = o.cp = o.cp || []; while (cp.length < o.scorta) cp.push([]);
      let idx = $$('.svc:checked', el).map(x => +x.dataset.i); for (let i = 0; idx.length < q && i < o.scorta; i++) if (!idx.includes(i)) idx.push(i);
      idx = idx.slice(0, q).sort((a, b) => a - b);
      const cols = idx.map(i => (cp[i] || []).map(c => c.n).join(' + ')).filter(Boolean); if (cols.length) rec.col = cols;
      o.cp = cp.filter((_, i) => !idx.includes(i)); o.scorta = Math.max(0, o.scorta - q); touch('prints', o); ensureQueue(o);
    }
    S.sales.push(rec); touch('sales', rec);
    toast('Vendita registrata'); render();
  } });
}

function quickSell(p) {
  const o = list('prints').find(x => x.id === p.id) || p, sc = Math.max(0, Math.floor(o.scorta || 0));
  if (sc < 1) { toast('Nessun pezzo in magazzino'); return; }
  const cp = o.cp || [], useC = cpOn(o), n = Math.min(sc, 30), keyOf = i => (cp[i] || []).map(c => c.n).join(' + ');
  const groups = []; if (useC) for (let i = 0; i < n; i++) { const k = keyOf(i); let g = groups.find(x => x.k === k); if (!g) groups.push(g = { k, idx: [], c: cp[i] || [] }); g.idx.push(i); }
  const byCol = groups.length > 1;
  const stp = (id, v, mx) => `<div class="stp" style="display:inline-flex;align-items:center;gap:6px"><button type="button" data-q="${id}" data-d="-1">−</button><b id="${id}" data-max="${mx}" style="min-width:24px;text-align:center">${v}</b><button type="button" data-q="${id}" data-d="1">+</button></div>`;
  const body = `<p style="margin:0 0 8px;font-weight:700">${esc(o.nome)} <small style="font-weight:500;color:#6b7280">· in magazzino ${sc}</small></p>
    ${byCol ? `<div class="lab" style="margin:4px 0">Quale colore vendi?</div>` + groups.map((g, gi) => `<div class="row" style="justify-content:space-between;padding:6px 0;gap:8px"><span class="dots">${g.c.length ? g.c.map(c => `<span class="dot"><i style="background:${esc(c.h || '#999')}"></i>${esc(c.n)}</span>`).join('') : '<span class="dot x">Colore non indicato</span>'}</span>${stp('svg' + gi, gi === 0 ? 1 : 0, g.idx.length)}</div>`).join('')
      : `<div class="row" style="justify-content:space-between;padding:6px 0"><span style="font-weight:600">Quantità</span>${stp('svq1', 1, sc)}</div>`}
    <div class="g2"><div class="f"><label>Prezzo per pezzo €</label><input id="svp" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${o.prezzo || ''}"></div>
    <div class="f"><label>Data</label><input id="svd" type="date" ${OF} value="${isoD(new Date())}"></div></div>`;
  openSheet('Vendi', body, { label: 'Salva', init: el => {
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-q]'); if (!b) return; e.preventDefault();
      const t = $('#' + b.dataset.q, el), mx = +t.dataset.max;
      let tot = $$('[data-max]', el).reduce((a, x) => a + +x.textContent, 0);
      const v = +t.textContent + +b.dataset.d;
      if (v < 0 || v > mx) return; t.textContent = v;
    });
  }, save: el => {
    let idx = [];
    if (byCol) groups.forEach((g, gi) => { const k = +$('#svg' + gi, el).textContent; idx.push(...g.idx.slice(0, k)); });
    else { const k = +$('#svq1', el).textContent; for (let i = 0; i < k; i++) idx.push(i); }
    idx.sort((a, b) => a - b); const q = idx.length;
    if (q < 1) { toast('Scegli almeno 1 pezzo'); return false; }
    const prezzo = num($('#svp', el).value), data = $('#svd', el).value || isoD(new Date());
    const rec = { id: uid(), pid: o.id, nome: o.nome, qty: q, prezzo, costo: Math.round(unitCost(o) * 100) / 100, data };
    if (useC) { const cols = idx.map(i => keyOf(i)).filter(Boolean); if (cols.length) rec.col = cols; o.cp = cp.filter((_, i) => !idx.includes(i)); }
    o.scorta = Math.max(0, sc - q); touch('prints', o); ensureQueue(o);
    S.sales.push(rec); touch('sales', rec); toast('Vendita registrata'); render();
  } });
}
function viewPrint() {
  if (V.pv === 'sales') return viewSales();
  const all = list('prints'), q = V.pq.toLowerCase();
  const rows = all.filter(p => !q || p.nome.toLowerCase().includes(q) || (p.colori || []).some(c => c.nome.toLowerCase().includes(q))).sort((a, b) => a.nome.localeCompare(b.nome));
  const withCost = all.filter(p => printGrams(p) > 0 || p.minuti > 0);
  const marg = withCost.length ? withCost.reduce((a, p) => a + (p.prezzo - printCalc(p).tot), 0) / withCost.length : null;
  return `<div class="seg"><button class="on" data-a="pv" data-k="obj">Oggetti</button><button data-a="pv" data-k="sales">Vendite</button></div><div class="stats">
    <div class="stat"><b>${all.length}</b><span>Oggetti</span></div>
    <div class="stat"><b>${all.reduce((a, p) => a + (p.scorta || 0), 0)}</b><span>In magazzino</span></div>
    <div class="stat"><b>${eur(all.reduce((a, p) => a + (p.scorta || 0) * (p.prezzo || 0), 0)).replace(',00', '')}</b><span>Valore</span></div>
    <div class="stat"><b>${marg === null ? '—' : eur(marg).replace(',00', '')}</b><span>Margine medio</span></div></div>
  <input class="search" id="pq" type="text" ${OF} placeholder="Cerca oggetto o colore" value="${esc(V.pq)}">
  <div style="height:10px"></div>
  <div class="list">${rows.map(printCard).join('') || '<div class="empty">Nessuna stampa. Tocca + per aggiungerne una.</div>'}</div>`;
}
function platesOf(p) {
  const m = new Map();
  (p.colori || []).forEach((c, i) => {
    const n = (c.piatto || '').trim() || 'Piatto ' + (i + 1);
    if (!m.has(n)) m.set(n, { colors: [], min: 0 });
    const f = c.fid && fil(c.fid), o = m.get(n); o.min += num(c.m);
    o.colors.push({ fid: f ? f.id : '', n: f ? fname(f) : (c.nome || ''), h: hexOf(c), g: num(c.g) });
  });
  if (!m.size) (p.piatti || []).forEach(n => m.set(n, { colors: [], min: 0 }));
  return [...m].map(([name, o]) => ({ name, colors: o.colors, min: o.min }));
}
const qMin = (q, i) => { const o = q.pid && list('prints').find(x => x.id === q.pid), pl = o ? platesOf(o).find(x => x.name === (q.pn || [])[i]) : null; return pl ? pl.min : 0; };
/* spunta/annulla un piatto della coda, scalando i grammi dal filamento scelto */
function qDelta(f, fn) { const b = { n: f.nuove, u: f.usate, r: f.residuo }; fn(); return { fid: f.id, dn: f.nuove - b.n, du: f.usate - b.u, dr: f.residuo - b.r }; }
function qApply(q, i, m) { // segna fatto: scala i filamenti assegnati; ritorna i grammi non assegnati
  q.cn = q.cn || []; q.cn[i] = [];
  let miss = 0;
  for (const e of (q.pc || [])[i] || []) {
    if (!(e.g > 0)) continue;
    const f = e.fid && fil(e.fid), gg = e.g * (m || 1);
    if (!f) { if (!e.skip) miss += gg; continue; }
    q.cn[i].push(qDelta(f, () => consume(f, gg))); touch('filaments', f);
  }
  q.pl[i] = 1; touch('queue', q); qCompleted(q); return miss;
}
const cpOn = p => !(p.colori || []).some(c => c.fid);
/* ---------- progetti batch: producono altri articoli ---------- */
const outList = p => (p.out || []).filter(x => x.q > 0 && x.pid !== p.id).map(x => ({ o: list('prints').find(y => y.id === x.pid), q: x.q })).filter(x => x.o);
const unitCost = p => (p.cN > 0 ? p.cMed : ((printGrams(p) > 0 || p.minuti > 0) ? printCalc(p).tot : 0));
function produce(p, cols) { // carica a magazzino gli articoli collegati; ritorna il record per l'annullo
  const L = outList(p), rec = [];
  const total = (printGrams(p) > 0 || p.minuti > 0) ? printCalc(p).tot : 0, byG = L.every(x => printGrams(x.o) > 0);
  const W = L.reduce((a, x) => a + x.q * (byG ? printGrams(x.o) : 1), 0) || 1;
  L.forEach(({ o, q }) => {
    const unit = total * (q * (byG ? printGrams(o) : 1) / W) / q, b = { s: o.scorta || 0, n: o.cN || 0, m: o.cMed || 0, c: (o.cp || []).length };
    o.cMed = ((o.cMed || 0) * (o.cN || 0) + unit * q) / ((o.cN || 0) + q); o.cN = (o.cN || 0) + q;
    o.scorta = (o.scorta || 0) + q; o.cp = o.cp || []; while (o.cp.length < o.scorta - q) o.cp.push([]); for (let i = 0; i < q; i++) o.cp.push(cols && cols.length && cpOn(o) ? cols.map(c => ({ ...c })) : []);
    touch('prints', o); rec.push({ pid: o.id, q, b });
  });
  p.nf = (p.nf || 0) + 1; touch('prints', p); return rec;
}
function unproduce(p, rec) {
  (rec || []).forEach(r => { const o = list('prints').find(x => x.id === r.pid); if (!o) return; o.scorta = Math.max(0, (o.scorta || 0) - r.q); (o.cp = o.cp || []).length = Math.min(o.cp.length, Math.max(0, o.scorta)); o.cN = r.b.n; o.cMed = r.b.m; touch('prints', o); });
  p.nf = Math.max(0, (p.nf || 0) - 1); touch('prints', p);
}
const missOut = p => (p.out || []).filter(x => x.q > 0 && x.pid !== p.id && !list('prints').find(y => y.id === x.pid));
const missMsg = p => missOut(p).length ? ' · ⚠ ' + missOut(p).length + ' articolo/i collegato/i eliminato/i, non caricato/i: ricollega' : '';
const isTargetOf = p => list('prints').filter(b => !b.d && (b.out || []).some(x => x.pid === p.id));
const CPSEP = /\s+\+\s+|\s*[,;]\s*/;
const fn0 = t => { const f = list('filaments').find(f => fname(f).toLowerCase() === t.toLowerCase()); return f ? [t] : null; };
function cpFixAll() {
  let any = false;
  list('prints').forEach(p => {
    if (!p.cp) return; let ch = false;
    p.cp = p.cp.map(cp => {
      let out = [];
      for (let i = 0; i < cp.length; i++) {
        const e = cp[i], L = (e.n || '').toLowerCase(), f = L && list('filaments').find(f => fname(f).toLowerCase().startsWith(L + '+ '));
        if (f) { const rest = fname(f).slice(e.n.length + 2).toLowerCase(); if (cp[i + 1] && cp[i + 1].n.toLowerCase() === rest) i++; if (!out.some(o => o.n === fname(f))) out.push({ n: fname(f), h: f.hex || '' }); } else out.push(e);
      }
      out = out.filter((e, i, a) => a.findIndex(o => o.n === e.n) === i);
      out = out.filter((e, i, a) => !a.some((o, j) => j !== i && o.n.length > e.n.length && o.n.toLowerCase().startsWith(e.n.toLowerCase())));
      if (out.length !== cp.length || out.some((e, i) => e.n !== cp[i].n)) ch = true; return out;
    });
    if (ch) { touch('prints', p); any = true; }
  });
  return any;
}
function qCopyColors(q) {
  const seen = new Set(), out = [];
  (q.pc || []).forEach(pl => (pl || []).forEach(c => { const f = c.fid && fil(c.fid), n = f ? fname(f) : (c.skip ? '' : c.n); if (!n || seen.has(n)) return; seen.add(n); out.push({ n, h: f ? f.hex : (c.h || '') }); }));
  return out;
}
function qUndo(q, i) {
  for (const d of (q.cn || [])[i] || []) { const f = fil(d.fid); if (f) { f.nuove = Math.max(0, f.nuove - d.dn); f.usate = Math.max(0, f.usate - d.du); f.residuo = Math.max(0, f.residuo - d.dr); touch('filaments', f); } }
  if (q.cn) q.cn[i] = [];
  q.pl[i] = 0; q.d = 0;
  if (q.sc && q.so) { const o = list('prints').find(x => x.id === q.pid); if (o) unproduce(o, q.so); q.so = null; q.sc = 0; }
  else if (q.sc) { const o = list('prints').find(x => x.id === q.pid); if (o) { o.scorta = Math.max(0, (o.scorta || 0) - 1); (o.cp = o.cp || []).pop(); touch('prints', o); } q.sc = 0; }
  touch('queue', q);
}
function qCompleted(q) {
  if (!q.pid || q.sc || !q.pl.every(Boolean)) return;
  const o = list('prints').find(x => x.id === q.pid); if (!o) return;
  if (outList(o).length) { q.so = produce(o, qCopyColors(q)); q.sc = 1; toast(`${o.nome} completato: ` + outList(o).map(x => x.q + '× ' + x.o.nome).join(', ') + missMsg(o)); return; }
  o.scorta = (o.scorta || 0) + 1; (o.cp = o.cp || []).push(cpOn(o) ? qCopyColors(q) : []); touch('prints', o); q.sc = 1; toast(`${o.nome} completato: +1 in magazzino`);
}
function colorPicker(title, g, cb) {
  const body = `<div class="f"><input id="cpq" type="text" ${OF} autocomplete="off" placeholder="Cerca marca, tipo o colore"></div><div id="cpl"></div><button class="btn ghost" id="cps" style="width:100%;margin-top:8px">Non scalare dal magazzino</button>`;
  let pick = null;
  openSheet(title + (g ? ` · ${Math.round(g)} g` : ''), body, { label: 'Chiudi', save: () => { }, init: el => {
    const draw = () => { const t = $('#cpq', el).value.toLowerCase().split(/\s+/).filter(Boolean); $('#cpl', el).innerHTML = list('filaments').filter(f => t.every(w => fname(f).toLowerCase().includes(w))).sort((a, b) => (tot(b) > 0) - (tot(a) > 0) || fname(a).localeCompare(fname(b))).slice(0, 40).map(f => `<button class="chip pkf" data-id="${f.id}" style="display:flex;width:100%;margin:4px 0;justify-content:flex-start;gap:8px"><i class="cd" style="background:${esc(f.hex || '#999')}"></i>${esc(fname(f))}<small style="margin-left:auto;color:#6b7280">${tot(f)} bob.</small></button>`).join(''); };
    draw(); $('#cpq', el).addEventListener('input', draw);
    el.addEventListener('click', e => {
      const b = e.target.closest('.pkf'); if (b) { pick = fil(b.dataset.id); closeSheet(); setTimeout(() => cb(pick), 50); }
      else if (e.target.id === 'cps') { closeSheet(); setTimeout(() => cb(null), 50); }
    });
  } });
}
function qConfirm(q, i) { // popup di conferma del piatto, con moltiplicatore
  if (q.pl[i]) { qTick(q, i); return; }
  const ents = ((q.pc || [])[i] || []).filter(e => e.g > 0), nm = (q.pn || [])[i] || 'Piatto ' + (i + 1);
  let m = 1;
  const sum = () => ents.length ? '<div style="background:#f1f5f9;border-radius:14px;padding:6px 12px">' + ents.map(e => `<div class="row" style="justify-content:space-between;padding:3px 0;font-size:.9rem"><span>${esc(e.n || 'Colore da scegliere')}</span><b>${Math.round(e.g * m * 10) / 10} g${m > 1 ? ' <small style="color:#6b7280;font-weight:500">(' + Math.round(e.g * 10) / 10 + ' × ' + m + ')</small>' : ''}</b></div>`).join('') + (ents.length > 1 ? `<div class="row" style="justify-content:space-between;padding:5px 0 3px;border-top:1px solid #dbe2ea;margin-top:3px;font-size:.92rem"><span>Totale</span><b>${Math.round(ents.reduce((a, e) => a + e.g, 0) * m * 10) / 10} g</b></div>` : '') + '</div>' : '<p class="hint" style="margin:0">Nessun grammo previsto per questo piatto.</p>';
  const body = `<p style="margin:0 0 8px;font-weight:700">${esc(q.nome)} · ${esc(nm)}</p>
    <div class="lab" style="margin:4px 0">Quante volte è stato stampato questo piatto? (nessuna scelta = una volta)</div>
    <div id="mlt" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px">${[2, 3, 4].map(k => `<button type="button" class="chip" data-m="${k}" style="justify-content:center;padding:12px 0;font-size:1rem;font-weight:800;border-radius:14px">×${k}</button>`).join('')}</div>
    <div class="lab" style="margin:4px 0">Grammi che verranno scalati dal magazzino</div><div id="msum">${sum()}</div>`;
  openSheet('Conferma piatto', body, { label: 'Conferma', init: el => {
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-m]'); if (!b) return; e.preventDefault();
      m = m === +b.dataset.m ? 1 : +b.dataset.m;
      $$('[data-m]', el).forEach(x => { const on = +x.dataset.m === m; x.style.background = on ? '#10b981' : ''; x.style.color = on ? '#fff' : ''; });
      $('#msum', el).innerHTML = sum();
    });
  }, save: () => { setTimeout(() => qTick(q, i, 0, m), 30); } });
}
function qTick(q, i, fromPick, m) {
  if (q.pl[i]) { qUndo(q, i); render(); return; }
  const ents = (q.pc || [])[i] || [], e = ents.find(x => x.g > 0 && !x.fid && !x.skip);
  if (e) {
    colorPicker((q.pn || [])[i] || 'Piatto ' + (i + 1), e.g, f => { if (f) { e.fid = f.id; e.n = fname(f); e.h = f.hex; } else e.skip = 1; touch('queue', q); qTick(q, i, 1, m); });
    return;
  }
  const miss = qApply(q, i, m);
  if (q.pl.every(Boolean)) { q.d = 1; touch('queue', q); }
  render();
  toast(q.pl.every(Boolean) ? (q.sc ? `${q.nome} completato: +1 in magazzino` : `${q.nome} completato`) : 'Piatto fatto' + (miss ? ' (colore non assegnato)' : ''), () => { qUndo(q, i); render(); });
}
function qFail(q, i) {
  const ents = (q.pc || [])[i] || [], tot0 = ents.reduce((a, e) => a + (e.g || 0), 0);
  const asg = ents.filter(e => e.fid && e.g > 0);
  let bp = 0; if (BBS && BBS.st && BBS.st.mc_percent && ['FAILED', 'PAUSE', 'RUNNING'].includes(BBS.st.gcode_state)) bp = Math.round(+BBS.st.mc_percent);
  const body = `<p class="hint" style="margin:0 0 8px">${esc((q.pn || [])[i] || 'Piatto ' + (i + 1))} · peso previsto ${Math.round(tot0)} g${bp ? ` · stampante: ${bp}%` : ''}</p>
    <div class="g2"><div class="f"><label>% completata</label><input id="fp" type="number" min="0" max="100" step="1" inputmode="numeric" ${OF} value="${bp || ''}"></div>
    <div class="f"><label>Grammi usati (stima)</label><input id="fg" type="number" min="0" step="any" inputmode="decimal" ${OF}></div></div>
    <p class="hint" id="fh" style="margin:4px 0 0"></p>
    ${asg.length ? '' : '<p class="hint" style="color:#b45309">Nessun colore assegnato: scegli prima il colore nel piatto, altrimenti i grammi non vengono scalati.</p>'}
    <p class="hint">Per più precisione pesa la bobina e correggi il residuo in Magazzino.</p>`;
  openSheet('Piatto fallito', body, { label: 'Scala i grammi', init: el => {
    const pc = $('#fp', el), gr = $('#fg', el);
    pc.addEventListener('input', () => { gr.value = Math.round(tot0 * Math.min(100, num(pc.value)) / 100 * 10) / 10 || ''; });
    if (bp) pc.dispatchEvent(new Event('input'));
  }, save: el => {
    const pct = Math.min(100, num($('#fp', el).value)), g = num($('#fg', el).value);
    if (!(g > 0)) { toast('Inserisci % o grammi'); return false; }
    const done = [];
    for (const e of ents) { const f = e.fid && fil(e.fid); if (!f || !(e.g > 0) || !(tot0 > 0)) continue; const share = g * e.g / tot0; done.push(qDelta(f, () => consume(f, share))); touch('filaments', f); }
    q.fl = q.fl || []; (q.fl[i] = q.fl[i] || []).push({ pct, g: Math.round(g * 10) / 10, cn: done, t: Date.now() }); touch('queue', q); render();
    toast(done.length ? `Scalati ${Math.round(g)} g, piatto da rifare` : 'Registrato (nessun colore: grammi non scalati)', () => {
      for (const d of done) { const f = fil(d.fid); if (f) { f.nuove = Math.max(0, f.nuove - d.dn); f.usate = Math.max(0, f.usate - d.du); f.residuo = Math.max(0, f.residuo - d.dr); touch('filaments', f); } }
      q.fl[i].pop(); touch('queue', q); render();
    });
  } });
}
function qChoose(q, i, j) {
  const e = q.pc[i][j];
  colorPicker((q.pn || [])[i] || 'Piatto ' + (i + 1), e.g, f => { if (f) { e.fid = f.id; e.n = fname(f); e.h = f.hex; e.skip = 0; } else e.skip = 1; touch('queue', q); render(); });
}
function syncQueueFromPrint(p) {
  if (!p || p.d) return;
  const pls = platesOf(p);
  const merge = (nc, oc) => nc.map((c, j) => { const o = (oc || [])[j]; return c.fid || !o || !(o.fid || o.skip) ? { ...c } : { ...c, fid: o.fid, n: o.n, h: o.h, skip: o.skip }; });
  list('queue').filter(q => q.pid === p.id && !q.pl.every(Boolean)).forEach(q => {
    const before = JSON.stringify([q.nome, q.pl, q.pn, q.pc]), auto = q.id === 'auto_' + p.id, names = pls.map(x => x.name), on = q.pn || [];
    const find = (n, i) => { let k = names.indexOf(n); if (k < 0 && i < pls.length && !names.includes(n) && !(auto ? false : false)) k = i; return k; };
    if (auto) {
      const op = q.pl.slice(), opn = on.slice(), opc = (q.pc || []).slice(), ocn = (q.cn || []).slice(), ofl = (q.fl || []).slice();
      const used = new Set(), npl = [], npn = [], npc = [], ncn = [], nfl = [];
      pls.forEach((x, k) => {
        let i = opn.indexOf(x.name); if (i < 0 || used.has(i)) { i = k < opn.length && !used.has(k) && !names.includes(opn[k]) ? k : -1; }
        if (i >= 0) used.add(i);
        const done = i >= 0 && op[i];
        npl.push(done ? 1 : 0); npn.push(x.name); npc.push(done ? opc[i] : merge(x.colors, i >= 0 ? opc[i] : null));
        if (i >= 0) { ncn[k] = ocn[i]; nfl[k] = ofl[i]; }
      });
      if (!npl.length) return;
      Object.assign(q, { nome: p.nome, pl: npl, pn: npn, pc: npc, cn: ncn, fl: nfl });
    } else {
      q.pn = on.map((n, i) => { const k = find(n, i); return k >= 0 ? pls[k].name : n; });
      q.pc = (q.pc || []).map((c, i) => { const k = find(on[i], i); return k >= 0 && !q.pl[i] ? merge(pls[k].colors, c) : c; });
    }
    if (JSON.stringify([q.nome, q.pl, q.pn, q.pc]) !== before) touch('queue', q);
  });
}
function ensureQueue(p) {
  if (!p || p.d) return;
  const bs = isTargetOf(p); if (bs.length) { bs.forEach(ensureQ1); return; }
  ensureQ1(p);
}
function ensureQ1(p) {
  if (!p || p.d) return;
  syncQueueFromPrint(p);
  if (outList(p).length ? outList(p).every(x => (x.o.scorta || 0) >= x.q) : (p.scorta || 0) > 0) return;
  if (list('queue').some(x => x.pid === p.id && x.id !== 'auto_' + p.id && !x.pl.every(Boolean))) return;
  const pl = platesOf(p), pls = pl.length ? pl : [{ name: 'Piatto 1', colors: [] }], id = 'auto_' + p.id;
  let q = S.queue.find(x => x.id === id);
  if (q && !q.d && !q.pl.every(Boolean)) return;
  if (!q) { q = { id, pid: p.id }; S.queue.push(q); }
  Object.assign(q, { d: 0, cn: [], sc: 0, nome: p.nome, pl: pls.map(() => 0), pn: pls.map(x => x.name), pc: pls.map(x => x.colors) });
  touch('queue', q);
}
const soldT = p => soldN(p.id);
const soldN = id => list('sales').filter(x => x.pid === id).reduce((a, x) => a + (x.qty || 1), 0);
function printCard(p) {
  const g = printGrams(p), has = g > 0 || p.minuti > 0, c = has ? printCalc(p) : null, uc = unitCost(p), bo = outList(p), m = (c || p.cN > 0) ? p.prezzo - uc : null;
  const ph = PHOTOS[p.id] && PHOTOS[p.id].data;
  return `<div class="card" data-id="${p.id}" data-c="p">
    <div class="crow1">${ph ? `<img class="thumb" src="${ph}" alt="">` : '<div class="thumb">🧸</div>'}
      <div class="ti"><div class="name">${esc(p.nome)}</div><div class="small">${p.minuti ? '⏱ ' + fmtT(p.minuti) : ''}${p.minuti && g ? ' · ' : ''}${g ? '⚖ ' + Math.round(g) + ' g' : ''}${(() => { const np = new Set((p.colori || []).map(c => c.piatto).filter(Boolean)).size || (p.piatti || []).length; return np ? ' · 🍽 ' + np + ' piatti' : ''; })()}${!has ? 'ore e grammi da inserire' : ''}</div></div>
      <div class="money">${bo.length ? 'Batch' : eur(p.prezzo).replace(',00', '')}<small>${bo.length ? 'costo ' + eur(uc) : (c || p.cN > 0) ? 'costo ' + eur(uc) + (p.cN > 0 ? ' (medio)' : '') + ' · <span class="' + (m >= 0 ? 'pos' : 'neg') + '">' + (m >= 0 ? '+' : '') + eur(m) + '</span>' : 'prezzo'}</small></div></div>
    <div class="dots">${(p.colori || []).slice(0, 3).map(x => `<span class="dot ${hexOf(x) ? '' : 'x'}"><i style="background:${esc(hexOf(x))}"></i>${esc(x.nome)}</span>`).join('')}${(p.colori || []).length > 3 ? `<span class="dot x">+${p.colori.length - 3}</span>` : ''}</div>
    ${cpOn(p) && (p.cp || []).slice(0, p.scorta || 0).some(x => x.length) ? `<div class="dots" style="margin-bottom:6px">${(p.cp || []).slice(0, p.scorta || 0).map((x, i) => x.length ? `<span class="dot"><b style="font-weight:700;color:#6b7280">${i + 1}</b>${x.map(c => `<i style="background:${esc(c.h || '#999')}"></i>${esc(c.n)}`).join(' ')}</span>` : '').join('')}</div>` : ''}
    ${bo.length ? `<div class="dots" style="margin-bottom:6px">${bo.map(x => `<span class="dot">${x.q}× ${esc(x.o.nome)}</span>`).join('')}</div>
    <div class="meta"><div class="stp">Fatte <b>${p.nf || 0}</b></div><button class="chip sellb" data-a="pn" data-id="${p.id}" data-d="1">＋ Stampa completata</button></div></div>` : `
    <div class="meta"><div class="stp">In magazzino <button data-a="pn" data-id="${p.id}" data-d="-1">−</button><b>${p.scorta || 0}</b><button data-a="pn" data-id="${p.id}" data-d="1">+</button></div>
      <button class="chip sellb" data-a="sell" data-id="${p.id}">💰 Vendi</button>${soldT(p) > 0 ? `<span class="small" style="color:#6b7280">vendute ${soldT(p)}</span>` : ''}
      ${p.file ? `<a class="lk has small" data-a="pfile" data-id="${p.id}">📎 File 3D</a>` : ''}</div></div>`}`;
}

/* ---------- calcolatore ---------- */
const freshCS = () => ({ rows: [{ fid: '', name: '', g: '' }], h: '', m: '', x: '', l: '', pid: '' });
let CS = freshCS();
const prChips = (cur, attr) => { const L = S.settings.printers || [], c = printerOf(cur); return `<div class="lab" style="margin:10px 0 4px">Stampante</div><div class="chips wrap" style="padding:2px 0">${L.map(p => `<button type="button" class="chip ${c.id === p.id ? 'on' : ''}" ${attr}="${p.id}">🖨 ${esc(p.nome)}</button>`).join('')}</div><p class="hint" style="margin:2px 0 6px">${c.watt} W · usura ${eur(c.usuraOra)}/h</p>`; };
function viewCalc() {
  return `<div class="res"><button class="rst" data-a="resetcalc">Azzera</button><div class="rl">Costo totale</div><div class="rbig" id="rtot">€0,00</div>
    <div class="rrow"><div><span>Prezzo consigliato</span><b id="rprice">€0</b></div><div><span>Guadagno</span><b id="rgain">€0</b></div></div>
    <div class="rl" id="rest" style="margin-top:8px;text-transform:none"></div></div>
  <div class="panel"><h3>Filamenti</h3><div id="crows">${CS.rows.map(rowHtml).join('')}</div>
    <button class="btn sm" data-a="addrow">+ Colore</button>
    <p class="hint" id="purgehint"></p>
    <h3 style="margin-top:14px">Tempo di stampa</h3><div class="g2">
      <div class="f"><label>Ore</label><input id="ch" type="number" min="0" step="1" inputmode="numeric" ${OF} value="${esc(CS.h)}"></div>
      <div class="f"><label>Minuti</label><input id="cm" type="number" min="0" step="1" inputmode="numeric" ${OF} value="${esc(CS.m)}"></div></div>
    <div class="chips wrap" style="padding-top:0">${[15, 30, 60, 120].map(m => `<button type="button" class="chip" data-a="addt" data-m="${m}">+${m < 60 ? m + ' min' : m / 60 + ' h'}</button>`).join('')}</div>
    ${prChips(CS.pid, 'data-pr')}
    <h3 style="margin-top:14px">Extra</h3><div class="g2">
      <div class="f"><label>Accessori €</label><input id="cx" type="number" min="0" step="any" inputmode="decimal" ${OF} placeholder="magneti, viti, box" value="${esc(CS.x)}"></div>
      <div class="f"><label>Lavorazione (min)</label><input id="cl" type="number" min="0" step="1" inputmode="numeric" ${OF} placeholder="rifinitura" value="${esc(CS.l)}"></div></div></div>
  <div class="panel"><h3>Dettaglio costi</h3><table class="dt" id="cbreak"></table></div>
  <button class="btn primary" style="width:100%" data-a="saveprint">Salva come stampa</button>`;
}
function rowHtml(r, t) {
  const tm = t || r.t ? `<div class="ctm"><span>⏱</span><input class="inp cth" type="number" min="0" step="1" inputmode="numeric" ${OF} placeholder="ore" value="${r.mm ? Math.floor(r.mm / 60) || '' : ''}"><input class="inp ctmn" type="number" min="0" max="59" step="1" inputmode="numeric" ${OF} placeholder="min" value="${r.mm ? r.mm % 60 || '' : ''}"><span>🍽</span><input class="inp cpt" type="text" ${OF} placeholder="Nome piatto" value="${esc(r.pt || '')}" style="flex:1;width:auto;min-width:90px"></div>` : '';
  return `<div class="crow${tm ? ' wt' : ''}"><input class="inp cname" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Marca / colore" value="${esc(r.name)}" data-fid="${esc(r.fid || '')}"><input class="inp cg" type="number" min="0" step="any" inputmode="decimal" ${OF} placeholder="grammi" value="${esc(r.g)}"><button data-a="delrow" tabindex="-1">✕</button>${tm}</div>`;
}
function bindRows(root, onChange) {
  $$('.crow', root).forEach(row => {
    const inp = $('.cname', row);
    if (inp.dataset.bound) return; inp.dataset.bound = 1;
    attachAC(inp, filItems, it => { inp.value = it.label; inp.dataset.fid = it.f.id; onChange(); $('.cg', row).focus(); });
    inp.addEventListener('input', () => { inp.dataset.fid = ''; onChange(); });
    inp.addEventListener('change', () => {
      const m = list('filaments').find(f => fname(f).toLowerCase() === inp.value.trim().toLowerCase());
      if (m) inp.dataset.fid = m.id; onChange();
    });
  });
}
const readRows = root => $$('.crow', root).map(r => ({ fid: $('.cname', r).dataset.fid || '', name: $('.cname', r).value.trim(), g: $('.cg', r).value, mm: $('.cth', r) ? num($('.cth', r).value) * 60 + num($('.ctmn', r).value) : 0, pt: $('.cpt', r) ? $('.cpt', r).value.trim() : '' }));
function breakHtml(r) {
  const row = (l, v) => `<tr><td>${l}</td><td>${eur(v)}</td></tr>`, st = S.settings;
  return `<tr><th>Voce</th><th>Costo</th></tr>${row('Filamento', r.mat)}${r.purge > 0 ? row(`Spreco cambio colore (${st.purge}%)`, r.purge) : ''}${row(`Energia (${eur(r.kwhP)}/kWh · ${r.pr.watt} W)`, r.en)}${row('Usura ' + esc(r.pr.nome), r.us)}${row(`Rischio fallimento (${st.fallimento}%)`, r.fail)}${r.lav > 0 ? row('Lavorazione manuale', r.lav) : ''}${r.extra > 0 ? row('Accessori extra', r.extra) : ''}<tr class="tot"><td>Totale</td><td>${eur(r.tot)}</td></tr>${row(`Prezzo consigliato (×${st.ricarico})`, r.price)}`;
}
function bindCalc() {
  const root = $('#view');
  const opts = () => ({ pid: CS.pid, extra: num(CS.x), lav: num(CS.l) });
  const upd = () => {
    CS = { ...CS, rows: readRows($('#crows')), h: $('#ch').value, m: $('#cm').value, x: $('#cx').value, l: $('#cl').value };
    const min = num(CS.h) * 60 + num(CS.m), r = calc(CS.rows.map(x => ({ f: fil(x.fid), g: num(x.g) })), min, opts());
    $('#rtot').textContent = eur(r.tot); $('#rprice').textContent = eur(r.price); $('#rgain').textContent = eur(r.price - r.tot);
    $('#rest').textContent = r.est ? '* include costo stimato (€/kg di riserva) per bobine senza costo' : '';
    $('#purgehint').textContent = r.purge > 0 ? `Più colori: aggiunto ${S.settings.purge}% di spreco per cambi colore e torre di spurgo.` : '';
    $('#cbreak').innerHTML = breakHtml(r);
  };
  bindRows(root, upd); upd();
  root.oninput = e => { if (e.target.matches('#ch,#cm,#cx,#cl,.cg')) upd(); };
  root.onkeydown = e => {
    if (e.key !== 'Enter' || e.defaultPrevented) return;
    if (e.target.matches('.cg')) { e.preventDefault(); const rows = $$('.crow'); if (e.target.closest('.crow') === rows[rows.length - 1] && num(e.target.value) > 0) addRow(); else $$('.cname')[rows.indexOf(e.target.closest('.crow')) + 1]?.focus(); }
    else if (e.target.matches('#ch')) { e.preventDefault(); $('#cm').focus(); }
    else if (e.target.matches('#cm')) { e.preventDefault(); $('#cx').focus(); }
    else if (e.target.matches('#cx')) { e.preventDefault(); $('#cl').focus(); }
    else if (e.target.matches('#cl')) { e.preventDefault(); e.target.blur(); }
  };
  function addRow() { $('#crows').insertAdjacentHTML('beforeend', rowHtml({ fid: '', name: '', g: '' })); bindRows(root, upd); $$('.cname').pop().focus(); }
  root.onclick = e => {
    const pc = e.target.closest('[data-pr]'); if (pc) { upd(); CS.pid = pc.dataset.pr; render(); return; }
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'resetcalc') { CS = freshCS(); render(); return; }
    if (b.dataset.a === 'addt') { const t = num($('#ch').value) * 60 + num($('#cm').value) + +b.dataset.m; $('#ch').value = Math.floor(t / 60) || ''; $('#cm').value = t % 60 || ''; upd(); return; }
    if (b.dataset.a === 'addrow') addRow();
    if (b.dataset.a === 'delrow') { if ($$('.crow').length > 1) b.closest('.crow').remove(); else { $('.cname').value = ''; $('.cname').dataset.fid = ''; $('.cg').value = ''; } upd(); }
    if (b.dataset.a === 'saveprint') {
      upd(); const rows = CS.rows.filter(r => r.name || num(r.g) > 0), min = num(CS.h) * 60 + num(CS.m);
      printSheet({ nome: '', prezzo: calc(CS.rows.map(x => ({ f: fil(x.fid), g: num(x.g) })), min, opts()).price, scorta: 0, minuti: min, pid: CS.pid, extra: num(CS.x), lav: num(CS.l), colori: rows.map(r => ({ fid: r.fid, nome: r.name, g: num(r.g) })), note: '' }, true);
    }
  };
}

/* ---------- schede modifica ---------- */
const hex2hsl = hx => { hx = hx.replace('#', ''); const r = parseInt(hx.slice(0, 2), 16) / 255, g = parseInt(hx.slice(2, 4), 16) / 255, b = parseInt(hx.slice(4, 6), 16) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let H = 0; if (d) { H = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; H = Math.round(H * 60); if (H < 0) H += 360; } const L = (mx + mn) / 2; return [H, Math.round((d ? d / (1 - Math.abs(2 * L - 1)) : 0) * 100), Math.round(L * 100)]; };
const hsl2hex = (h, s, l) => { s /= 100; l /= 100; const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return '#' + [f(0), f(8), f(4)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join(''); };
async function scanBarcode() {
  if (!('BarcodeDetector' in window)) { toast('Scanner non supportato su questo telefono: scrivi il codice a mano'); return null; }
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch { toast('Permesso fotocamera negato'); return null; }
  return new Promise(res => {
    const ov = document.createElement('div'); ov.className = 'scan'; ov.innerHTML = '<video playsinline muted></video><div class="frame"></div><p>Inquadra il codice a barre o QR</p><button class="btn">Chiudi</button>';
    document.body.appendChild(ov); const v = $('video', ov); v.srcObject = stream; v.play();
    const det = new BarcodeDetector(); let on = true;
    const done = c => { on = false; stream.getTracks().forEach(t => t.stop()); ov.remove(); res(c); };
    $('button', ov).onclick = () => done(null);
    (async function loop() { while (on) { try { const r = await det.detect(v); if (r.length) return done(r[0].rawValue); } catch { } await new Promise(r => setTimeout(r, 250)); } })();
  });
}
async function scanAction() {
  const c = await scanBarcode(); if (!c) return;
  const f = list('filaments').find(x => x.barcode === c);
  if (f) { toast('Bobina trovata'); filSheet(f); } else { toast('Codice nuovo: aggiungi la bobina'); filSheet(null, { barcode: c }); }
}
function residSheet(f) {
  openSheet('Peso residuo', `<p class="hint" style="margin:0 0 10px">${esc(fname(f) || f.color)}: grammi rimasti in totale (pesa la bobina e togli il rocchetto vuoto).</p>
    <div class="f"><label>Grammi residui</label><input id="rg" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${Math.round(f.residuo)}"></div>
    <div class="chips wrap">${[0, 100, 250, 500, 750, 1000].map(g => `<button type="button" class="chip" data-g="${g}">${g} g</button>`).join('')}</div>`, {
    init: el => { el.addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) { $('#rg', el).value = b.dataset.g; } }); },
    save: el => { f.residuo = Math.max(0, num($('#rg', el).value)); touch('filaments', f); render(); },
  });
}
function filSheet(f, pre) {
  const isNew = !f; f = f || { id: uid(), brand: '', type: '', color: '', hex: '#10b981', url: '', nuove: 1, usate: 0, peso: 1000, residuo: 1000, costo: 0, note: '', riordina: 0, stato: '', barcode: '', ...pre };
  let stato = f.stato || '';
  const hx = esc(f.hex || '#10b981');
  const body = `<div class="g2"><div class="f"><label>Marca</label><input id="fb" type="text" ${OF} value="${esc(f.brand)}" placeholder="es. Sunlu"></div>
    <div class="f"><label>Tipo</label><input id="ft" type="text" ${OF} value="${esc(f.type)}" placeholder="es. PLA Matte"></div></div>
    <div class="f"><label>Colore</label><input id="fc" type="text" ${OF} value="${esc(f.color)}" placeholder="es. Grigio"></div>
    <div class="pick"><div class="sw big" id="fprev" style="background:${hx}"></div><div><div class="name" id="fpn"></div><div class="small">Scegli la tinta</div></div></div>
    <div class="hsl" id="hsl" hidden>
      <div class="hr"><span>Tonalità</span><input type="range" id="hh" min="0" max="360" class="rng hue"></div>
      <div class="hr"><span>Intensità</span><input type="range" id="hs" min="0" max="100" class="rng"></div>
      <div class="hr"><span>Luce</span><input type="range" id="hl" min="0" max="100" class="rng"></div>
      <div class="hr"><span>Codice</span><input class="inp" id="hx" type="text" maxlength="7" ${OF}></div></div>
    <div class="pal" id="pal">${PAL.map(([n, h]) => `<button type="button" class="pc" data-h="${h}" title="${n}" style="background:${h}"></button>`).join('')}<button type="button" class="pc cust" id="pcust" title="Colore personalizzato"></button></div>
    <input id="fh" type="hidden" value="${hx}">
    <div class="f"><label>Stato bobina</label><div class="chips wrap" id="fst" style="padding:2px 0">${[['', 'Non indicato'], ['sigillata', '🔒 Sigillata'], ['aperta', 'Aperta'], ['drybox', '📦 Dry Box'], ['essicca', '💧 Da essiccare']].map(([k, l]) => `<button type="button" class="chip ${stato === k ? 'on' : ''}" data-st="${k}">${l}</button>`).join('')}</div></div>
    <div class="f"><label>Link prodotto (opzionale)</label><input id="fu" type="text" ${OF} value="${esc(f.url)}" placeholder="https://..."></div>
    <div class="row" style="margin:-4px 0 10px"><button class="btn sm" type="button" id="fsearch">🔍 Cerca sul sito</button><button class="btn sm" type="button" id="fopen">↗ Apri link</button></div>
    <div class="g3"><div class="f"><label>Nuove</label><input id="fn" type="number" min="0" step="1" inputmode="numeric" ${OF} value="${f.nuove}"></div>
    <div class="f"><label>Usate</label><input id="fus" type="number" min="0" step="1" inputmode="numeric" ${OF} value="${f.usate}"></div>
    <div class="f"><label>Peso bobina g</label><input id="fp" type="number" min="1" step="any" inputmode="decimal" ${OF} value="${f.peso}"></div></div>
    <div class="g2"><div class="f"><label>Residuo totale g</label><input id="fr" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${Math.round(f.residuo)}"></div>
    <div class="f"><label>Costo bobina €</label><input id="fk" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${f.costo || ''}"></div></div>
    <label class="row" style="font-size:.86rem;font-weight:600;margin-bottom:4px"><input id="fau" type="checkbox" ${f.auto !== 0 ? 'checked' : ''}> Prezzo e link automatici dal sito (solo Sunlu)</label>
    ${f.pagg ? `<p class="hint" style="margin:0 0 10px">Prezzo letto dal sito il ${new Date(f.pagg).toLocaleDateString('it-IT')}${f.pvar ? ' (variante: ' + esc(f.pvar) + ')' : ''}</p>` : '<div style="height:8px"></div>'}
    <div class="f"><label>Codice a barre / QR</label><div class="row" style="flex-wrap:nowrap"><input id="fbc" class="inp" type="text" ${OF} value="${esc(f.barcode || '')}" placeholder="scansiona o scrivi"><button class="btn sm" type="button" id="fscan">📷</button></div></div>
    <div class="f"><label>Note</label><input id="fno" type="text" ${OF} value="${esc(f.note)}"></div>
    <div class="f"><label>Bobine esaurite (storico)</label><input id="ffin" type="number" min="0" step="1" inputmode="numeric" ${OF} value="${f.fin || 0}"></div>
    <label class="row" style="font-size:.9rem;font-weight:600"><input id="fri" type="checkbox" ${f.riordina ? 'checked' : ''}> Forza riordino</label>
    <label class="row" style="font-size:.9rem;font-weight:600"><input id="fig" type="checkbox" ${f.ignora ? 'checked' : ''}> Ignora riordino (colore raro)</label>`;
  openSheet(isNew ? 'Nuova bobina' : 'Modifica bobina', body, {
    del: isNew ? null : () => { f.d = 1; touch('filaments', f); render(); toast('Bobina eliminata'); },
    init: el => {
      attachAC($('#fb', el), listItems(() => [...new Set([...list('filaments').map(x => x.brand).filter(Boolean), ...Object.keys(BRANDS).map(b => b.replace(/\b\w/g, c => c.toUpperCase()))])]), it => { $('#fb', el).value = it.label; $('#ft', el).focus(); });
      attachAC($('#ft', el), listItems(() => [...new Set([...list('filaments').map(x => x.type).filter(Boolean), ...TYPES])]), it => { $('#ft', el).value = it.label; $('#fc', el).focus(); });
      const est = () => { if (!$('#fr', el).dataset.m) $('#fr', el).value = Math.round(num($('#fn', el).value) * num($('#fp', el).value) + num($('#fus', el).value) * num($('#fp', el).value) / 2); };
      ['#fn', '#fus', '#fp'].forEach(q => $(q, el).addEventListener('input', est));
      $('#fr', el).addEventListener('input', () => $('#fr', el).dataset.m = 1);
      $('#fk', el).addEventListener('input', () => $('#fau', el).checked = false);
      const grad = (h, s2, l) => { $('#hs', el).style.background = `linear-gradient(90deg,${hsl2hex(h, 0, l)},${hsl2hex(h, 100, l)})`; $('#hl', el).style.background = `linear-gradient(90deg,#000,${hsl2hex(h, s2, 50)},#fff)`; };
      const setHex = (h, fromPal, keepSliders) => {
        $('#fh', el).value = h; $('#fprev', el).style.background = h;
        const m = PAL.find(p => p[1].toLowerCase() === h.toLowerCase());
        $$('.pc[data-h]', el).forEach(b => b.classList.toggle('on', !!m && b.dataset.h.toLowerCase() === h.toLowerCase()));
        $('#pcust', el).classList.toggle('on', !m);
        $('#fpn', el).textContent = m ? m[0] : 'Personalizzato';
        if (!keepSliders) { const [H, S2, L] = hex2hsl(h); $('#hh', el).value = H; $('#hs', el).value = S2; $('#hl', el).value = L; $('#hx', el).value = h; grad(H, S2, L); }
        if (fromPal && m && !$('#fc', el).value.trim()) $('#fc', el).value = m[0];
      };
      setHex($('#fh', el).value);
      $('#pal', el).addEventListener('click', e => { const b = e.target.closest('.pc[data-h]'); if (b) { setHex(b.dataset.h, true); $('#hsl', el).hidden = true; } });
      $('#pcust', el).onclick = () => { $('#hsl', el).hidden = !$('#hsl', el).hidden; };
      const fromSl = () => { const h = hsl2hex(+$('#hh', el).value, +$('#hs', el).value, +$('#hl', el).value); $('#hx', el).value = h; grad(+$('#hh', el).value, +$('#hs', el).value, +$('#hl', el).value); setHex(h, false, true); };
      ['#hh', '#hs', '#hl'].forEach(q => $(q, el).addEventListener('input', fromSl));
      $('#hx', el).addEventListener('input', e => { let v = e.target.value.trim(); if (v && v[0] !== '#') v = '#' + v; if (/^#[0-9a-f]{6}$/i.test(v)) setHex(v.toLowerCase()); });
      $('#fc', el).addEventListener('input', e => { const m = PAL.find(p => p[0].toLowerCase() === e.target.value.trim().toLowerCase()); if (m) setHex(m[1]); });
      $('#fst', el).addEventListener('click', e => { const b = e.target.closest('[data-st]'); if (!b) return; stato = b.dataset.st; $$('#fst .chip', el).forEach(x => x.classList.toggle('on', x === b)); });
      $('#fscan', el).onclick = async () => { const c = await scanBarcode(); if (c) $('#fbc', el).value = c; };
      const tmp = () => ({ brand: $('#fb', el).value.trim(), type: $('#ft', el).value.trim(), color: $('#fc', el).value.trim(), url: $('#fu', el).value.trim() });
      $('#fsearch', el).onclick = () => openUrl(productLink({ ...tmp(), url: '' }));
      $('#fopen', el).onclick = () => openUrl(productLink(tmp()));
    },
    save: el => {
      const color = $('#fc', el).value.trim(); if (!color) { $('#fc', el).focus(); toast('Inserisci il colore'); return false; }
      const nu = $('#fu', el).value.trim(); if (nu !== f.url) f.urlAuto = 0;
      const nuPrima = f.nuove || 0, nuDopo = Math.max(0, Math.round(num($('#fn', el).value)));
      Object.assign(f, {
        brand: $('#fb', el).value.trim(), type: $('#ft', el).value.trim(), color, hex: $('#fh', el).value, url: nu,
        nuove: Math.max(0, Math.round(num($('#fn', el).value))), usate: Math.max(0, Math.round(num($('#fus', el).value))),
        peso: num($('#fp', el).value) || 1000, residuo: Math.max(0, num($('#fr', el).value)), costo: num($('#fk', el).value),
        fin: Math.max(0, Math.round(num($('#ffin', el).value))), note: $('#fno', el).value.trim(), riordina: $('#fri', el).checked && !(nuDopo > nuPrima && f.riordina) ? 1 : 0, ignora: $('#fig', el).checked ? 1 : 0, stato, barcode: $('#fbc', el).value.trim(), auto: $('#fau', el).checked ? 1 : 0,
      });
      if (isNew) S.filaments.push(f); touch('filaments', f); render();
      if (isSunlu(f) && f.auto !== 0 && !f.url) refreshPrices(true);
    },
  });
}

function compress(file, max = 320) {
  return new Promise(res => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', .72));
    };
    img.onerror = () => res(null); img.src = u;
  });
}
/* ---------- import .3mf (Bambu Studio) ---------- */
async function unzipMeta(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), out = {}, names = [];
  let e = u8.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  const inflate = async (data, max) => {
    const rd = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = []; let len = 0;
    try { while (len < max) { const r = await rd.read(); if (r.done) break; parts.push(r.value); len += r.value.length; } } catch (x) { if (!len) throw x; }
    try { rd.cancel(); } catch (x) { }
    const o = new Uint8Array(len); let k = 0; parts.forEach(c => { o.set(c, k); k += c.length; }); return o;
  };
  for (let i = 0; i < n; i++) {
    const meth = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl; names.push(name);
    const base = name.split('/').pop(), gc = /^plate_\d+\.gcode$/.test(base);
    if (!/^(slice_info|model_settings|project_settings)\.config$/.test(base) && !gc) continue;
    const st = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), data = u8.subarray(st, st + csz);
    const raw = meth === 0 ? data.subarray(0, gc ? 300000 : csz) : await inflate(data, gc ? 300000 : 1e9);
    out[base] = new TextDecoder().decode(raw);
  }
  out._names = names; return out;
}
const hmsMin = t => { const m = /(?:(\d+)d)?\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?/.exec(t || '') || []; return Math.round(((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) / 60); };
async function parse3mf(file) {
  const z = await unzipMeta(await file.arrayBuffer()), dp = new DOMParser();
  const md = (el, k) => { const m = [...el.children].find(x => x.tagName === 'metadata' && x.getAttribute('key') === k); return m ? m.getAttribute('value') : ''; };
  const names = {};
  if (z['model_settings.config']) dp.parseFromString(z['model_settings.config'], 'text/xml').querySelectorAll('plate').forEach(pl => { const n = md(pl, 'plater_name'); if (n) names[md(pl, 'plater_id')] = n; });
  let plates = [];
  if (z['slice_info.config']) plates = [...dp.parseFromString(z['slice_info.config'], 'text/xml').querySelectorAll('plate')].map((pl, i) => {
    const idx = md(pl, 'index') || String(i + 1);
    return { name: names[idx] || 'Piatto ' + idx, min: Math.round(num(md(pl, 'prediction')) / 60), fil: [...pl.querySelectorAll('filament')].map(f => ({ type: f.getAttribute('type') || '', color: (f.getAttribute('color') || '').slice(0, 7), g: Math.round(num(f.getAttribute('used_g')) * 10) / 10 })).filter(f => f.g > 0) };
  }).filter(p => p.fil.length || p.min);
  if (!plates.length) { // alternativa: intestazione del gcode dentro il file
    const ps = z['project_settings.config'] || '', arr = k => { const m = new RegExp('"' + k + '"\\s*:\\s*\\[([^\\]]*)\\]').exec(ps); return m ? m[1].split(',').map(x => x.replace(/["\s]/g, '')) : []; }, ty = arr('filament_type'), co = arr('filament_colour');
    plates = Object.keys(z).filter(k => /^plate_\d+\.gcode$/.test(k)).sort((a, b) => parseInt(a.slice(6)) - parseInt(b.slice(6))).map(k => {
      const t = z[k], idx = k.match(/\d+/)[0], tm = /total estimated time:\s*([^\n;]+)/.exec(t) || /model printing time:\s*([^\n;]+)/.exec(t), w = /total filament weight \[g\]\s*:\s*([^\n]+)/.exec(t);
      return { name: names[idx] || 'Piatto ' + idx, min: hmsMin(tm && tm[1]), fil: (w ? w[1].split(',').map(x => num(x)) : []).map((g, i) => ({ type: ty[i] || '', color: co[i] || '', g: Math.round(g * 10) / 10 })).filter(f => f.g > 0) };
    }).filter(p => p.fil.length || p.min);
  }
  return { name: file.name.replace(/\.3mf$/i, ''), plates, entries: z._names };
}
function matchStock(type, hex) {
  const rgb = h => /^#?[0-9a-f]{6}$/i.test(h || '') ? [1, 3, 5].map(i => parseInt(h.replace('#', '').slice(i - 1, i + 1), 16)) : null, a = rgb(hex);
  if (!a) return null; let best = null, bd = 1e9;
  list('filaments').forEach(f => {
    const b = rgb(f.hex); if (!b) return; const ft = (f.type || '').toLowerCase(), t = (type || '').toLowerCase();
    if (t && ft && !ft.includes(t.replace(/[^a-z]/g, '')) && !t.includes(ft.split(/[ +]/)[0])) return;
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - (tot(f) > 0 ? 15 : 0);
    if (d < bd) { bd = d; best = f; }
  });
  return bd < 70 ? best : null;
}
const plRow = n => `<div class="plr"><input class="inp ppn" type="text" ${OF} placeholder="Nome piatto (es. Corpo)" value="${esc(n)}"><button type="button" data-a="delpl" tabindex="-1">✕</button></div>`;
const outRow = x => { const o = x && list('prints').find(y => y.id === x.pid); return `<div class="orow" style="display:flex;gap:6px;margin-bottom:6px"><input class="inp onm" type="text" ${OF} autocomplete="off" placeholder="Articolo prodotto (es. Cane Palloncino NEW)" value="${esc(o ? o.nome : '')}" data-pid="${x ? esc(x.pid) : ''}" style="flex:1;min-width:0"><input class="inp oq" type="number" min="1" step="1" inputmode="numeric" ${OF} value="${x ? x.q : 1}" style="width:70px"><button type="button" data-a="delout" tabindex="-1">✕</button></div>`; };
function printSheet(p, isNew) {
  isNew = isNew || !p; p = p || { id: uid(), nome: '', prezzo: 0, scorta: 0, minuti: 0, colori: [], note: '', foto: 0, fu: 0 };
  if (!p.id) p = { ...p, id: uid() };
  let photo = (PHOTOS[p.id] && PHOTOS[p.id].data) || null, photoChanged = false, pid = p.pid || '';
  const rows = (p.colori && p.colori.length ? p.colori : [{ fid: '', nome: '', g: '' }]).map(c => ({ fid: c.fid, name: c.nome, g: c.g || '', mm: c.m || 0, pt: c.piatto || '', t: 1 }));
  const body = `<div id="pph"></div>
    <div class="f"><button class="btn sm" type="button" id="p3b" style="width:100%">📂 Importa da .3mf (Bambu Studio)</button><input id="p3f" type="file" accept=".3mf" hidden></div>
    <div class="f"><label>Nome oggetto</label><input id="pn" type="text" ${OF} value="${esc(p.nome)}" placeholder="es. Snoopy"></div>
    <div class="g2"><div class="f"><label>Prezzo vendita €</label><input id="pp" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${p.prezzo || ''}"></div>
    <div class="f"><label>Pezzi in magazzino</label><input id="ps" type="number" min="0" step="1" inputmode="numeric" ${OF} value="${p.scorta || 0}"></div></div>
    <div class="f"><label>Venduti in totale (aumenta/diminuisci: aggiunge o toglie vendite, incassi e margini compresi)</label><input id="pvn" type="number" min="0" step="1" inputmode="numeric" ${OF} value="${soldT(p)}"></div>
    <div id="pcp"></div>
    <div class="lab" style="margin:8px 0 4px">Pezzi prodotti da questo progetto (solo se è un batch)</div><div id="orows">${(p.out || []).map(x => outRow(x)).join('')}</div>
    <button class="btn sm" type="button" id="oadd" style="margin-bottom:10px">+ Articolo prodotto</button>
    <div class="g2"><div class="f"><label>Ore stampa</label><input id="ph" type="number" min="0" step="1" inputmode="numeric" ${OF} value="${Math.floor((p.minuti || 0) / 60) || ''}"></div>
    <div class="f"><label>Minuti</label><input id="pm" type="number" min="0" max="59" step="1" inputmode="numeric" ${OF} value="${(p.minuti || 0) % 60 || ''}"></div></div>
    <div id="ppr">${prChips(pid, 'data-pp')}</div>
    <div class="lab" style="margin:8px 0 4px">Colori usati (dal magazzino) e grammi</div><div id="crows">${rows.map(r => rowHtml(r, 1)).join('')}</div>
    <button class="btn sm" type="button" id="padd" style="margin-bottom:10px">+ Colore</button>
    <div class="g2"><div class="f"><label>Accessori extra €</label><input id="pex" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${p.extra || ''}"></div>
    <div class="f"><label>Lavorazione (min)</label><input id="plv" type="number" min="0" step="1" inputmode="numeric" ${OF} value="${p.lav || ''}"></div></div>
    <div class="f"><label>File 3D / profilo (link 3MF, G-code, MakerWorld)</label><div class="row" style="flex-wrap:nowrap"><input id="pfl" class="inp" type="text" ${OF} value="${esc(p.file || '')}" placeholder="https://... oppure nota"><button class="btn sm" type="button" id="pfo">↗</button></div></div>
    <div class="f"><label>Foto</label><input id="pf" type="file" accept="image/*"></div>
    <div class="f"><label>Note</label><input id="pno" type="text" ${OF} value="${esc(p.note)}"></div>
    <table class="dt" id="pbreak"></table><p class="hint" id="pgain"></p>`;
  openSheet(isNew ? 'Nuova stampa' : 'Modifica stampa', body, {
    dup: isNew ? null : el => {
      const d = { nome: $('#pn', el).value.trim() + ' (copia)', prezzo: num($('#pp', el).value), scorta: 0, minuti: Math.round(num($('#ph', el).value) * 60 + num($('#pm', el).value)), pid, extra: num($('#pex', el).value), lav: num($('#plv', el).value), file: $('#pfl', el).value.trim(), note: $('#pno', el).value.trim(), foto: 0, fu: 0,
        colori: readRows($('#crows', el)).filter(r => r.name || num(r.g) > 0 || r.mm > 0).map(r => ({ fid: r.fid, nome: r.name, g: num(r.g), m: r.mm || 0, piatto: r.pt || '' })) };
      closeSheet(); setTimeout(() => { printSheet(d, true); const n = $('#pn'); if (n) { n.focus(); n.select(); } toast('Copia pronta: modifica e salva'); }, 80);
    },
    del: isNew ? null : () => { p.d = 1; touch('prints', p); const bt = isTargetOf(p); bt.forEach(b => { b.out = b.out.filter(x => x.pid !== p.id); touch('prints', b); }); if (bt.length) setTimeout(() => toast('Scollegata da: ' + bt.map(b => b.nome).join(', ')), 1800); delete PHOTOS[p.id]; jset(PH, PHOTOS); render(); toast('Stampa eliminata'); },
    init: el => {
      const showPh = () => { $('#pph', el).innerHTML = photo ? `<img class="photo" src="${photo}" alt=""><button class="btn sm danger" type="button" id="prm" style="margin-bottom:8px">Rimuovi foto</button>` : ''; const r = $('#prm', el); if (r) r.onclick = () => { photo = null; photoChanged = true; showPh(); }; };
      showPh();
      const cpv = (p.cp || []).map(x => (x || []).map(c => c.n).join(' + '));
      let drawCp = () => { const n = cpOn({ colori: readRows($('#crows', el)) }) ? Math.max(0, Math.round(num($('#ps', el).value))) : 0; $('#pcp', el).innerHTML = n ? `<div class="lab" style="margin:4px 0">Colore di ogni copia in magazzino</div>` + Array.from({ length: n }, (_, i) => `<div class="f" style="margin-bottom:6px"><input class="inp cpi" type="text" ${OF} autocomplete="off" placeholder="Copia ${i + 1}: colore (es. Giallo)" value="${esc(cpv[i] || '')}"></div>`).join('') : ''; };
      const acCp = () => $$('.cpi', el).forEach(inp => attachAC(inp, q => { const seg = q.split(CPSEP).pop().toLowerCase(); return list('filaments').filter(f => !seg || fname(f).toLowerCase().includes(seg)).sort((a, b) => (tot(b) > 0) - (tot(a) > 0) || fname(a).localeCompare(fname(b))).slice(0, 12).map(f => ({ label: fname(f), sub: tot(f) + ' bob.' })); }, it => { const parts = inp.value.split(/(\s+\+\s+|\s*[,;]\s*)/); parts[parts.length - 1] = it.label; inp.value = parts.join(''); }));
      const drawCp0 = drawCp; drawCp = () => { drawCp0(); acCp(); };
      drawCp(); $('#ps', el).addEventListener('input', () => { $$('.cpi', el).forEach((x, i) => cpv[i] = x.value); drawCp(); });
      const upd = () => {
        const m = num($('#ph', el).value) * 60 + num($('#pm', el).value), r = readRows($('#crows', el));
        const c = calc(r.map(x => ({ f: fil(x.fid), g: num(x.g) })), m, { pid, extra: num($('#pex', el).value), lav: num($('#plv', el).value) });
        $('#pbreak', el).innerHTML = breakHtml(c);
        const gain = num($('#pp', el).value) - c.tot;
        $('#pgain', el).innerHTML = `Margine sul prezzo inserito: <b class="${gain >= 0 ? 'pos' : 'neg'}">${eur(gain)}</b>${c.est ? ' (costo filamento stimato)' : ''}`;
      };
      const syncT = () => { const t = readRows($('#crows', el)).reduce((a, r) => a + r.mm, 0); if (t > 0) { $('#ph', el).value = Math.floor(t / 60) || ''; $('#pm', el).value = t % 60 || ''; } };
      bindRows(el, upd); upd();
      el.addEventListener('input', e => {
        if (e.target.matches('.cth,.ctmn')) syncT();
        if (e.target.matches('#ph,#pm,#pp,#pex,#plv,.cg,.cth,.ctmn')) upd();
      });
      $('#padd', el).onclick = () => { $('#crows', el).insertAdjacentHTML('beforeend', rowHtml({ fid: '', name: '', g: '' }, 1)); bindRows(el, upd); $$('.cname', el).pop().focus(); };
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-a=delrow]'); if (b) { if ($$('.crow', el).length > 1) b.closest('.crow').remove(); else { $('.cname', el).value = ''; $('.cname', el).dataset.fid = ''; $('.cg', el).value = ''; } syncT(); upd(); }
        const pc = e.target.closest('[data-pp]'); if (pc) { pid = pc.dataset.pp; $('#ppr', el).innerHTML = prChips(pid, 'data-pp'); upd(); }
      });
      const acOut = () => $$('.onm', el).forEach(inp => { if (inp.dataset.ac) return; inp.dataset.ac = 1; attachAC(inp, q => list('prints').filter(x => x.id !== p.id && (!q || x.nome.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => a.nome.localeCompare(b.nome)).map(x => ({ label: x.nome, p: x })), it => { inp.value = it.label; inp.dataset.pid = it.p.id; }); inp.addEventListener('input', () => { inp.dataset.pid = ''; }); });
      acOut();
      $('#oadd', el).onclick = () => { $('#orows', el).insertAdjacentHTML('beforeend', outRow(null)); acOut(); $$('.onm', el).pop().focus(); };
      el.addEventListener('click', e => { const b = e.target.closest('[data-a=delout]'); if (b) b.closest('.orow').remove(); });
      $('#p3b', el).onclick = () => $('#p3f', el).click();
      $('#p3f', el).onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        try {
          const r = await parse3mf(f);
          if (!r.plates.length) { toast('Nessun dato di slicing nel file. Contenuto: ' + r.entries.filter(x => /Metadata\/[^/]+$/.test(x)).map(x => x.split('/').pop()).slice(0, 12).join(', ')); clearTimeout(toastT); toastT = setTimeout(() => $('#toast').className = '', 12000); return; }
          const nn = $('#pn', el); if (!nn.value.trim()) nn.value = r.name;
          const rows = []; r.plates.forEach(pl => pl.fil.forEach((c, k) => { const s = matchStock(c.type, c.color); rows.push({ fid: s ? s.id : '', name: s ? fname(s) : [c.type, c.color].filter(Boolean).join(' '), g: c.g, mm: k ? 0 : pl.min, pt: pl.name, t: 1 }); }));
          $('#crows', el).innerHTML = rows.map(x => rowHtml(x, 1)).join(''); bindRows(el, upd);
          const t = r.plates.reduce((a, x) => a + x.min, 0); $('#ph', el).value = Math.floor(t / 60) || ''; $('#pm', el).value = t % 60 || '';
          upd(); toast(`Importati ${r.plates.length} piatti`);
        } catch (err) { toast('File .3mf non leggibile'); }
        e.target.value = '';
      };
      $('#pfo', el).onclick = () => { const v = $('#pfl', el).value.trim(); if (/^https?:\/\//i.test(v)) openUrl(v); else toast('Inserisci un link che inizia con https://'); };
      $('#pf', el).onchange = async e => { const f = e.target.files[0]; if (f) { photo = await compress(f); photoChanged = true; showPh(); } };
    },
    save: el => {
      const nome = $('#pn', el).value.trim(); if (!nome) { $('#pn', el).focus(); toast('Inserisci il nome'); return false; }
      Object.assign(p, {
        nome, prezzo: num($('#pp', el).value), scorta: Math.max(0, Math.round(num($('#ps', el).value))),
        minuti: Math.round(num($('#ph', el).value) * 60 + num($('#pm', el).value)), note: $('#pno', el).value.trim(), pid,
        extra: num($('#pex', el).value), lav: num($('#plv', el).value), file: $('#pfl', el).value.trim(),
        colori: readRows($('#crows', el)).filter(r => r.name || num(r.g) > 0 || r.mm > 0).map(r => ({ fid: r.fid, nome: r.name || (fil(r.fid) ? fname(fil(r.fid)) : ''), g: num(r.g), m: r.mm || 0, piatto: r.pt || '' })),
      });
      if (photoChanged) {
        p.fu = Date.now(); p.foto = photo ? 1 : 0;
        if (photo) { PHOTOS[p.id] = { fu: p.fu, data: photo }; S.meta.photoDirty[p.id] = 1; } else { delete PHOTOS[p.id]; S.meta.photoDirty[p.id] = -1; }
        jset(PH, PHOTOS);
      }
      p.out = $$('.orow', el).map(r => { const inp = $('.onm', r), nm = inp.value.trim().toLowerCase(), t = (inp.dataset.pid && list('prints').find(x => x.id === inp.dataset.pid)) || list('prints').find(x => x.nome.toLowerCase() === nm); return t && t.id !== p.id ? { pid: t.id, q: Math.max(1, Math.round(num($('.oq', r).value) || 1)) } : null; }).filter(Boolean);
      { const old = p.cp || []; p.cp = $$('.cpi', el).map((x, i) => { const t = x.value.trim(); if (!t) return []; const prev = old[i] || []; return (fn0(t) || t.split(CPSEP)).filter(Boolean).map(n => { const o = prev.find(c => c.n === n); if (o) return o; const L = n.toLowerCase(), fs = list('filaments'), f = fs.find(f => fname(f).toLowerCase() === L) || (fs.filter(f => (f.color || '').toLowerCase() === L).length === 1 ? fs.find(f => (f.color || '').toLowerCase() === L) : null); return f ? { n: fname(f), h: f.hex || '' } : { n, h: '' }; }); }); }
      if (!S.prints.includes(p)) S.prints.push(p);
      { const diff = Math.round(num($('#pvn', el).value)) - soldN(p.id);
        if (diff > 0) { const r = { id: uid(), pid: p.id, nome: p.nome, qty: diff, prezzo: p.prezzo || 0, costo: Math.round(unitCost(p) * 100) / 100, data: isoD(new Date()), adj: 1 }; S.sales.push(r); touch('sales', r); setTimeout(() => toast('Aggiunte ' + diff + ' vendite (modificabili con ✎ in Vendite)'), 600); }
        else if (diff < 0) {
          let rem = -diff; const snap = [], L = list('sales').filter(x => x.pid === p.id).sort((x, y) => (y.data || '').localeCompare(x.data || '') || y.id.localeCompare(x.id));
          for (const x of L) { if (rem <= 0) break; const q = x.qty || 1; snap.push([x, x.qty, x.d || 0]); if (q <= rem) { x.d = 1; rem -= q; } else { x.qty = q - rem; rem = 0; } touch('sales', x); }
          setTimeout(() => toast('Tolte ' + (-diff - rem) + ' vendite', () => { snap.forEach(([x, q, d]) => { x.qty = q; x.d = d; touch('sales', x); }); render(); }), 600);
        } }
      touch('prints', p); ensureQueue(p); render();
    },
  });
}

/* ---------- Bambu cloud (sperimentale, solo APK) ---------- */
const BBK = 'spoolio_bb', BBD = 'spoolio_bbd';
const BBH = { 'Content-Type': 'application/json', 'User-Agent': 'bambu_network_agent/01.09.05.01', 'X-BBL-Client-Name': 'OrcaSlicer', 'X-BBL-Client-Type': 'slicer', 'X-BBL-Client-Version': '01.09.05.51', 'X-BBL-Language': 'en-US', 'X-BBL-OS-Type': 'android' };
const bbCfg = () => jget(BBK, {});
const bbIsApp = () => { const C = window.Capacitor; return !!C && ((C.Plugins && !!C.Plugins.CapacitorHttp) || (C.getPlatform ? C.getPlatform() !== 'web' : true)); };
const BBP = () => { const C = window.Capacitor; if (!C) return null; try { return (BBP.p = BBP.p || (C.registerPlugin ? C.registerPlugin('BambuMqtt') : (C.Plugins || {}).BambuMqtt || null)); } catch (e) { BBP.err = String(e); return null; } };
const BBUA = ['bambu_network_agent/01.09.05.01', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'];
async function bbHttp(method, path, body, tok) {
  const url = 'https://api.bambulab.com' + path; let last = '';
  for (const ua of BBUA) {
    const headers = { ...BBH, 'User-Agent': ua, Accept: 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) };
    const H = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
    let r;
    if (H && H.request) r = await H.request({ url, method, headers, data: body || undefined });
    else { const f = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined }); r = { status: f.status, data: await f.json().catch(() => ({})) }; }
    let d = r.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { last = 'HTTP ' + r.status + ' ' + d.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90); continue; } }
    if (r.status >= 400) throw new Error((d && (d.message || d.error)) || 'HTTP ' + r.status);
    return d || {};
  }
  throw new Error('Bambu blocca la richiesta (' + last + ')');
}
const bbUid = t => { try { const b = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); return String(b.username || b.uid || '').replace(/^u_/, ''); } catch { return ''; } };
async function bbFromToken(tok, email) {
  const uid = bbUid(tok); if (!uid) throw new Error('Token non valido');
  const dv = await bbHttp('GET', '/v1/iot-service/api/user/bind', null, tok);
  const devices = (dv.devices || []).map(x => ({ id: x.dev_id, name: x.name || x.dev_product_name || x.dev_id }));
  jset(BBK, { email: email || 'token', tok, uid, devices, dev: devices[0] ? devices[0].id : '', t: Date.now() });
}
async function bbLogin(email, pass, code) {
  const d = await bbHttp('POST', '/v1/user-service/user/login', code ? { account: email, code } : { account: email, password: pass });
  if (!d.accessToken) {
    if (d.loginType === 'verifyCode') { await bbHttp('POST', '/v1/user-service/user/sendemail/code', { email, type: 'codeLogin' }); return { need: 'code' }; }
    if (d.loginType === 'tfa') throw new Error('Account con verifica 2FA: non supportato');
    throw new Error(d.message || 'Login non riuscito');
  }
  const tok = d.accessToken, pr = await bbHttp('GET', '/v1/design-user-service/my/preference', null, tok);
  if (!pr.uid) throw new Error('ID utente non trovato');
  const dv = await bbHttp('GET', '/v1/iot-service/api/user/bind', null, tok);
  const devices = (dv.devices || []).map(x => ({ id: x.dev_id, name: x.name || x.dev_product_name || x.dev_id }));
  const old = bbCfg();
  jset(BBK, { email, tok, uid: pr.uid, devices, dev: devices.find(x => x.id === old.dev) ? old.dev : (devices[0] ? devices[0].id : ''), t: Date.now() });
  return { ok: 1 };
}
let BBS = { st: {}, conn: 'off', err: '', t: 0 }, BBON = false, BBNEED = '';
const BBSTATE = { RUNNING: 'In stampa', PAUSE: 'In pausa', FINISH: 'Finita', IDLE: 'Libera', FAILED: 'Fallita', PREPARE: 'Preparazione', SLICING: 'Preparazione' };
const nrm = t => String(t || '').toLowerCase().replace(/\.(3mf|gcode)$/g, '').replace(/[^a-z0-9]+/g, '');
const bbJob = () => BBS.st.subtask_name || BBS.st.gcode_file || '';
const bbKey = () => (BBS.st.task_id || BBS.st.job_id || '') + '|' + bbJob();
function bbMatch() {
  const job = nrm(bbJob()); if (!job) return null;
  let best = null;
  for (const q of list('queue')) {
    const pend = q.pl.map((x, i) => (x ? -1 : i)).filter(i => i >= 0); if (!pend.length) continue;
    const qn = nrm(q.nome); if (!qn || !(job.includes(qn) || qn.includes(job))) continue;
    const i = pend.find(k => { const pn = nrm((q.pn || [])[k]); return pn && job.includes(pn); });
    const m = { q, i: i !== undefined ? i : pend[0], exact: i !== undefined, len: qn.length };
    if (!best || m.len > best.len) best = m;
  }
  return best;
}
function bbCardInner() {
  const c = bbCfg(), st = BBS.st;
  if (BBS.conn === 'err') return `<b>🖨 Bambu</b> <span class="small">non connessa${BBS.err ? ': ' + esc(BBS.err.slice(0, 80)) : ''}</span> <button class="chip" data-a="bbre">Riprova</button>`;
  if (!st.gcode_state) return `<b>🖨 Bambu</b> <span class="small">${BBS.conn === 'ok' ? 'in attesa dei dati…' : 'connessione…'}</span>`;
  const pct = Math.round(+st.mc_percent || 0), rem = +st.mc_remaining_time || 0, m = bbMatch(), fin = st.gcode_state === 'FINISH', done = jget(BBD, '') === bbKey();
  const pn = m ? esc((m.q.pn || [])[m.i] || 'Piatto ' + (m.i + 1)) : '';
  return `<div style="display:flex;justify-content:space-between;gap:8px"><b>🖨 ${esc((c.devices || []).find(x => x.id === c.dev)?.name || 'Bambu')} · ${BBSTATE[st.gcode_state] || esc(st.gcode_state)}</b><span class="small">${pct}%</span></div>
    <div style="font-weight:600;margin:2px 0">${esc(bbJob() || '—')}</div>
    <div style="height:8px;background:#e5e7eb;border-radius:6px;overflow:hidden"><i style="display:block;height:100%;width:${fin ? 100 : pct}%;background:linear-gradient(90deg,#10b981,#6366f1)"></i></div>
    <div class="small" style="margin-top:4px">${st.layer_num ? 'Layer ' + st.layer_num + '/' + (st.total_layer_num || '?') + ' · ' : ''}${rem && !fin ? '⏱ ' + fmtT(rem) + ' rimasti · ' : ''}ugello ${Math.round(st.nozzle_temper || 0)}° · piatto ${Math.round(st.bed_temper || 0)}°</div>
    ${m ? `<div class="small" style="margin-top:4px">Dalla coda: <b>${esc(m.q.nome)} · ${pn}</b>${m.exact ? '' : ' (probabile)'}</div>` : ''}
    ${fin && !done ? `<div style="display:flex;gap:8px;margin-top:8px">${m ? `<button class="btn primary sm" data-a="bbdone" data-id="${m.q.id}" data-i="${m.i}">✔ Segna fatto: ${pn}</button>` : ''}<button class="btn sm" data-a="bbpick">${m ? 'Altro piatto…' : 'Segna un piatto…'}</button></div>` : ''}`;
}
function renderBB() { const el = $('#bbcard'); if (el) el.innerHTML = bbCardInner(); if (typeof renderSugg === 'function') renderSugg(); }
function bbMsg(m) { try { const j = JSON.parse(m.payload); if (j.print) { Object.assign(BBS.st, j.print); BBS.t = Date.now(); renderBB(); } } catch { } }
async function bbConnect() {
  const P = BBP(), c = bbCfg(); if (!P || !c.tok || !c.dev || BBON) return;
  BBON = true; BBS.conn = 'busy'; BBS.err = '';
  if (!BBP.l) { BBP.l = 1; P.addListener('msg', bbMsg); P.addListener('lost', () => { BBS.conn = 'err'; BBON = false; renderBB(); }); }
  try { await P.connect({ host: 'us.mqtt.bambulab.com', user: 'u_' + c.uid, pass: c.tok, topic: `device/${c.dev}/report`, reqTopic: `device/${c.dev}/request`, push: JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall' } }) }); BBS.conn = 'ok'; }
  catch (e) { BBS.conn = 'err'; BBS.err = String((e && e.message) || e); BBON = false; }
  renderBB();
}
async function bbDisconnect() { const P = BBP(); if (P && BBON) { BBON = false; try { await P.disconnect(); } catch { } BBS.conn = 'off'; } }
function bbPickSheet() {
  const items = []; list('queue').forEach(q => q.pl.forEach((x, i) => { if (!x) items.push({ q, i }); }));
  if (!items.length) { toast('Nessun piatto in coda'); return; }
  openSheet('Quale piatto hai stampato?', items.map((x, k) => `<label class="row" style="padding:6px 0"><input type="radio" name="bbp" value="${k}" ${k === 0 ? 'checked' : ''} style="width:20px;height:20px"> ${esc(x.q.nome)} · ${esc((x.q.pn || [])[x.i] || 'Piatto ' + (x.i + 1))}</label>`).join(''), { label: 'Segna fatto', save: el => { const r = el.querySelector('input:checked'); if (!r) return false; const x = items[+r.value]; jset(BBD, bbKey()); setTimeout(() => qTick(x.q, x.i), 80); } });
}
if (BBP()) {
  setTimeout(bbConnect, 1500);
  document.addEventListener('visibilitychange', () => { document.visibilityState === 'visible' ? bbConnect() : bbDisconnect(); });
}
function bbPanel() {
  const c = bbCfg();
  if (!bbIsApp()) return `<div class="panel"><h3>Stampante Bambu Lab</h3><p class="hint">Disponibile solo nell'app Android.</p></div>`;
  if (c.tok) return `<div class="panel"><h3>Stampante Bambu Lab</h3><p class="hint" style="margin:0 0 8px">Collegata come ${esc(c.email)} (sperimentale, cloud). Plugin: ${BBP() ? 'ok' : 'non trovato'}</p>
    <div class="f"><label>Stampante</label><select class="inp" id="bbdev" ${OF}>${(c.devices || []).map(d => `<option value="${esc(d.id)}" ${d.id === c.dev ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>
    <button class="btn sm danger" data-a="bblogout">Scollega account</button></div>`;
  return `<div class="panel"><h3>Stampante Bambu Lab</h3><p class="hint" style="margin:0 0 8px">Vedi cosa sta stampando e segna i piatti dalla coda. Sperimentale: usa l'account Bambu (password non salvata).</p>
    <div class="f"><label>Email Bambu</label><input class="inp" id="bb_em" type="email" ${OF} value="${esc(c.email || '')}"></div>
    <div class="f"><label>Password</label><input class="inp" id="bb_pw" type="password" ${OF}></div>
    <div class="f"><label>Codice ricevuto via mail (se richiesto)</label><input class="inp" id="bb_cd" type="text" inputmode="numeric" ${OF} placeholder="6 cifre"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-a="bbsend">Invia codice alla mail</button><button class="btn primary sm" data-a="bblogin">Accedi</button></div>
    <details style="margin-top:10px"><summary class="small">Se l'accesso viene bloccato: incolla il token</summary><div class="f" style="margin-top:8px"><label>Token di accesso Bambu</label><input class="inp" id="bb_tk" type="text" ${OF} placeholder="eyJ..."></div><button class="btn sm" data-a="bbtok">Usa token</button></details></div>`;
}

/* ---------- coda di stampa ---------- */
const qHid = q => { const o = q.pid && list('prints').find(x => x.id === q.pid); return !!o && !outList(o).length && isTargetOf(o).length > 0; };
const queueTodo = () => list('queue').filter(q => !q.pl.every(Boolean) && !qHid(q)).sort((a, b) => (b.top || 0) - (a.top || 0));
function viewQueue() {
  const todo = queueTodo();
  const miss = todo.reduce((a, q) => a + q.pl.filter(x => !x).length, 0);
  const item = q => {
    const open = !!(V.qo || {})[q.id], left = q.pl.filter(x => !x).length, t = q.pl.reduce((a, x, i) => a + (x ? 0 : qMin(q, i)), 0);
    const plate = i => { const x = 0, ents = ((q.pc || [])[i]) || [];
      return `<div class="qpl"><label><input type="checkbox" data-a="qpl" data-id="${q.id}" data-i="${i}"><b>${esc((q.pn || [])[i] || 'Piatto ' + (i + 1))}</b>${qMin(q, i) ? `<span class="small" style="margin-left:auto">⏱ ${fmtT(qMin(q, i))}</span>` : ''}</label>
        <div class="qcs">${ents.map((c, j) => c.fid ? `<span class="qcc"><i class="cd" style="background:${esc(c.h || '#999')}"></i>${esc(c.n)}${c.g ? ` · ${Math.round(c.g)} g` : ''} <a data-a="qcol" data-id="${q.id}" data-i="${i}" data-j="${j}">cambia</a></span>` : c.skip ? `<span class="qcc">senza scalare <a data-a="qcol" data-id="${q.id}" data-i="${i}" data-j="${j}">scegli</a></span>` : `<button class="chip qcb" data-a="qcol" data-id="${q.id}" data-i="${i}" data-j="${j}">🎨 ${c.n ? esc(c.n) : 'Scegli colore'}${c.g ? ' · ' + Math.round(c.g) + ' g' : ''}</button>`).join('')}<button class="chip qfb" data-a="qfail" data-id="${q.id}" data-i="${i}">⚠ Fallito</button>${((q.fl || [])[i] || []).length ? `<span class="qcc" style="color:#b45309">⚠ ${q.fl[i].length} fallit${q.fl[i].length > 1 ? 'i' : 'o'} · ${Math.round(q.fl[i].reduce((a, f) => a + f.g, 0))} g persi</span>` : ''}</div></div>`; };
    return `<div class="qi"><div class="qh" data-a="qtog" data-id="${q.id}"><span class="qarr${open ? ' o' : ''}">▸</span>
      <div class="qn">${esc(q.nome)}<small>${left} piatt${left > 1 ? 'i rimasti' : 'o rimasto'}${t ? ' · ⏱ ' + fmtT(t) : ''}</small></div>
      <div class="qs"><button data-a="qdel" data-id="${q.id}" aria-label="Elimina">🗑</button></div></div>
      ${open ? `<div class="qp">${q.pl.map((x, i) => x ? '' : plate(i)).join('')}<div style="text-align:right"><button class="chip" data-a="qn" data-id="${q.id}" data-d="1">+ piatto</button></div></div>` : ''}</div>`;
  };
  const bbc = BBP() && bbCfg().dev ? `<div class="qi" id="bbcard" style="margin-bottom:10px">${bbCardInner()}</div>` : '';
  const cq = (V.cq || '').trim().toLowerCase(), qm = q => !cq || [q.nome, ...(q.pn || [])].join(' ').toLowerCase().includes(cq);
  return `<input class="search" id="cq" type="text" ${OF} placeholder="Cerca fra le stampe in coda e in lavorazione" value="${esc(V.cq || '')}" style="margin-bottom:10px">${bbc}<div class="stats" style="grid-template-columns:repeat(2,1fr)"><div class="stat"><b>${todo.length}</b><span>Da stampare</span></div><div class="stat"><b>${miss}</b><span>Piatti mancanti</span></div></div>
  ${suggCard()}
  ${todo.length ? [['w', 'In lavorazione', todo.filter(q => q.pl.some(Boolean) && qm(q))], ['c', 'In coda', todo.filter(q => !q.pl.some(Boolean) && qm(q))]].map(([k, t, L]) => { const o = cq ? 1 : (V.qs || { w: 1 })[k]; return `<div class="qsec"><button class="qsh" data-a="qsec" data-k="${k}"><span class="qarr${o ? ' o' : ''}">▸</span>${t}<span class="qcnt">${L.length}</span></button>${o ? `<div class="list">${L.map(item).join('') || '<div class="empty" style="padding:10px">Nessun progetto</div>'}</div>` : ''}</div>`; }).join('') : '<div class="empty">Coda vuota. Tocca + per aggiungere cosa stampare.</div>'}`;
}
/* ---------- suggerimenti piatti (orari negozio + priorità) ---------- */
const hmMin = v => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim()); return m ? +m[1] * 60 + +m[2] : -1; };
const clk = d => d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
const atMin = (b, m) => { const d = new Date(b); d.setHours(Math.floor(m / 60), m % 60, 0, 0); return d; };
const shopDays = () => Array.isArray(S.settings.giorni) ? S.settings.giorni : [1, 2, 3, 4, 5, 6];
function shopSlots() {
  const s = S.settings, r = [];
  [[s.ap1, s.ch1], [s.ap2, s.ch2]].forEach(([a, c]) => { const x = hmMin(a), y = hmMin(c); if (x >= 0 && y > x) r.push([x, y]); });
  return r.sort((a, b) => a[0] - b[0]);
}
/* stato del negozio all'istante t: {open, end} se aperto, {open:0, next} se chiuso, {none} se orari non validi */
function shopState(t) {
  const sl = shopSlots(), dd = shopDays(); if (!sl.length || !dd.length) return { none: 1 };
  for (let k = 0; k < 9; k++) {
    const b = new Date(t); b.setHours(0, 0, 0, 0); b.setDate(b.getDate() + k);
    if (!dd.includes(b.getDay())) continue;
    for (const [a, c] of sl) { const A = atMin(b, a), C = atMin(b, c); if (t < C) return t >= A ? { open: 1, end: C } : { open: 0, next: A }; }
  }
  return { none: 1 };
}
const BB_RUN = ['RUNNING', 'PAUSE', 'PREPARE', 'SLICING'];
/* quando si libera la stampante e che finestra (giorno / notte / pausa) offre */
function suggCtx() {
  const now = Date.now(), st = BBS.st || {}, run = BB_RUN.includes(st.gcode_state);
  const free = new Date(Math.max(now, run ? (BBS.t || now) + (+st.mc_remaining_time || 0) * 60000 : now));
  const a = shopState(free), ctx = { free, start: free, mode: 'day', W: 0, lab: 'Giorno', idle: free.getTime() <= now + 60000 ? 0 : 1 };
  if (a.none) return { ...ctx, none: 1 };
  if (!a.open) { // libera a negozio chiuso: il piatto parte alla riapertura
    const b = shopState(a.next); ctx.start = a.next;
    return { ...ctx, W: b.open ? (b.end - a.next) / 60000 : 0 };
  }
  const R = (a.end - free) / 60000;
  if (R >= 60) return { ...ctx, W: R };
  const n = shopState(new Date(a.end.getTime() + 60000)), nx = n.open ? a.end : n.next;
  return { ...ctx, mode: 'night', lab: nx && nx.toDateString() === a.end.toDateString() ? 'Pausa' : 'Notte', W: nx ? (nx - free) / 60000 : 0 };
}
const suggFit = (d, c) => {
  if (!d || !c.W) return 0.5;
  if (c.mode === 'day') return d <= c.W ? 0.5 + 0.5 * d / c.W : Math.max(0, 0.45 - 0.45 * (d - c.W) / c.W);
  return d <= c.W ? d / c.W : Math.max(0, 1 - (d - c.W) / 180);
};
const prOuts = p => outList(p).length ? outList(p).map(x => x.o) : [p];
const prSold = p => Math.max(...prOuts(p).map(o => soldN(o.id)));
const prStock = p => Math.min(...prOuts(p).map(o => Math.max(0, o.scorta || 0)));
const prNeed = p => Math.max(...prOuts(p).map(o => { const s = soldN(o.id); return 0.6 / (1 + Math.max(0, o.scorta || 0)) + 0.4 * s / (s + 3); }));
function suggCompute() {
  const ctx = suggCtx(), todo = queueTodo(), wipMax = Math.max(1, Math.round(S.settings.wip || 4));
  const wip = todo.filter(q => q.pl.some(Boolean)).length;
  const act = BB_RUN.concat('FINISH').includes((BBS.st || {}).gcode_state) ? bbMatch() : null; // piatto in stampa adesso
  const cur = act ? ((act.q.pc || [])[act.i] || []).map(e => e.fid).filter(Boolean) : [];
  const pinTop = Math.max(0, ...todo.filter(q => q.top && Date.now() - q.top < 36 * 3600e3).map(q => q.top));
  const prs = todo.map(q => q.pid && list('prints').find(x => x.id === q.pid));
  const maxSold = Math.max(0, ...prs.filter(Boolean).map(prSold));
  const out = [], overs = [];
  todo.forEach((q, k) => {
    const isW = q.pl.some(Boolean); if (!isW && wip >= wipMax) return;
    const pend = q.pl.map((x, i) => (!x && !(act && act.q === q && act.i === i) ? i : -1)).filter(i => i >= 0); if (!pend.length) return;
    const left = pend.length, rem = pend.reduce((a, i) => a + qMin(q, i), 0), p = prs[k];
    let best = null, over = null;
    pend.forEach(i => {
      const d = qMin(q, i), fit = suggFit(d, ctx), ents = ((q.pc || [])[i] || []).filter(e => e.fid);
      const short = ents.some(e => { const f = fil(e.fid); return !f || gTot(f) < (e.g || 0); });
      let sc = (isW ? 100 + 40 / left + 20 * (1 - Math.min(1, rem / 600)) : 0) + (p ? 25 * prNeed(p) : 0) + 20 * fit;
      sc += short ? -10 : ents.length ? 4 : 0; if (!short && ents.some(e => cur.includes(e.fid))) sc += 3;
      const pin = q.top === pinTop && pinTop && q.topi === i; if (pin) sc += 500;
      const c = { q, i, d, sc, isW, left, short, pin, p, fit };
      if (ctx.mode === 'day' && ctx.W && d > ctx.W) { if (!over || d < over.d) over = c; return; } // sfora la chiusura: scartato
      if (!best || sc > best.sc) best = c;
    });
    if (best) out.push(best); else if (over) overs.push(over);
  });
  out.sort((a, b) => b.sc - a.sc);
  if (!out.length) out.push(...overs.sort((a, b) => a.d - b.d)); // nessun piatto entra: propone il più corto
  out.slice(0, 3).forEach(x => {
    const t = [], sold = x.p ? prSold(x.p) : 0, st = x.p ? prStock(x.p) : -1;
    if (x.pin) t.push('Fissato in cima');
    t.push(x.left === 1 ? 'Chiude il progetto' : x.isW ? 'Progetto avviato' : 'Nuovo progetto');
    if (st === 0) t.push('0 in stock'); else if (st === 1) t.push('1 in stock');
    if (sold >= 3 && sold === maxSold) t.push('Più venduto');
    if (x.short) t.push('Filamento corto');
    else if (x.d && ctx.W) t.push(ctx.mode === 'day' ? (x.d <= ctx.W ? 'Entro chiusura' : 'Oltre chiusura') : (x.d >= 0.6 * ctx.W ? 'Sfrutta la ' + ctx.lab.toLowerCase() : ''));
    x.tags = t.filter(Boolean);
  });
  return { ctx, items: out.slice(0, 3) };
}
function suggInner() {
  const { ctx, items } = suggCompute(); if (!items.length) return '';
  const [b, ...alts] = items, open = !!V.sg && alts.length > 0, pn = x => esc((x.q.pn || [])[x.i] || 'Piatto ' + (x.i + 1));
  const badge = ctx.none ? 'Imposta gli orari' : ctx.mode === 'day' ? (b.d ? 'Giorno · fine ~' + clk(new Date(ctx.start.getTime() + b.d * 60000)) : 'Giorno · da ' + clk(ctx.start)) : ctx.lab + ' · ' + fmtT(ctx.W);
  const info = ctx.none ? '' : `Stampante libera ${ctx.idle ? 'alle ' + clk(ctx.free) : 'ora'}${ctx.start - ctx.free > 60000 ? ' · avvio ' + clk(ctx.start) : ''}`;
  const btns = (x, sm) => `<button class="${sm ? 'chip' : 'btn primary sm'}" data-a="sgok" data-id="${x.q.id}" data-i="${x.i}">✔${sm ? '' : ' Fatto'}</button><button class="${sm ? 'chip' : 'btn sm'}" data-a="sgtop" data-id="${x.q.id}" data-i="${x.i}">⬆${sm ? '' : ' In cima'}</button>`;
  return `<div class="sgh" data-a="sgt"><span class="qarr${open ? ' o' : ''}">${alts.length ? '▸' : ''}</span><b>Prossimo consigliato</b><span class="sgb">${esc(badge)}</span></div>
    <div class="qn">${esc(b.q.nome)}<small>${pn(b)} · ⏱ ${fmtT(b.d)}${info ? ' · ' + info : ''}</small></div>
    <div class="sgt">${b.tags.slice(0, 3).map(t => `<span class="sgc">${esc(t)}</span>`).join('')}</div>
    <div class="sga">${btns(b)}</div>
    ${open ? alts.map(x => `<div class="sgr"><div class="qn">${esc(x.q.nome)}<small>${pn(x)} · ⏱ ${fmtT(x.d)} · ${esc(x.tags.slice(0, 2).join(', '))}</small></div>${btns(x, 1)}</div>`).join('') : ''}`;
}
function suggCard() { const h = suggInner(); return `<div class="qi sg" id="sugg"${h ? '' : ' hidden'}>${h}</div>`; }
function renderSugg() { const el = $('#sugg'); if (!el) return; const h = suggInner(); el.innerHTML = h; el.hidden = !h; }
setInterval(() => { if (V.tab === 'queue' && !document.querySelector('.sheet-bg')) renderSugg(); }, 60000);

function queueSheet() {
  let pr = null;
  const body = `<div class="f"><label>Cosa stampare (cerca tra le salvate o scrivi nuovo)</label><input id="qnm" type="text" ${OF} autocomplete="off" placeholder="es. Snoopy"></div>
    <div id="qplw" hidden><div class="lab" style="margin:4px 0">Parti mancanti da stampare (togli la spunta a quelle già fatte)</div><div id="qpls"></div></div>`;
  openSheet('Aggiungi in coda', body, { label: 'Aggiungi', init: el => {
    const inp = $('#qnm', el), show = () => {
      const pl = pr ? platesOf(pr) : [], has = pl.length > 0;
      $('#qplw', el).hidden = !has;
      $('#qpls', el).innerHTML = has ? pl.map((x, i) => `<label class="row" style="font-size:.92rem;padding:4px 0"><input type="checkbox" class="qpk" data-i="${i}" checked style="width:20px;height:20px"> <span>${esc(x.name)}<small style="display:block;color:#6b7280">${x.colors.map(c => esc(c.n)).join(', ')}${x.min ? ' · ⏱ ' + fmtT(x.min) : ''}</small></span></label>`).join('') : '';
    };
    attachAC(inp, q => list('prints').filter(p => !q || p.nome.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.nome.localeCompare(b.nome)).map(p => ({ label: p.nome, sub: platesOf(p).length ? platesOf(p).length + ' piatti' : '', p })), it => { inp.value = it.label; pr = it.p; show(); });
    inp.addEventListener('input', () => { if (pr && pr.nome !== inp.value.trim()) { pr = null; show(); } });
  }, save: el => {
    const nome = $('#qnm', el).value.trim(); if (!nome) { toast('Scrivi cosa stampare'); return false; }
    if (!pr) pr = list('prints').find(x => x.nome.toLowerCase() === nome.toLowerCase()) || null;
    let sel;
    const all = pr ? platesOf(pr) : [];
    if (all.length && !$('#qplw', el).hidden) { sel = $$('.qpk', el).filter(c => c.checked).map(c => all[+c.dataset.i]); if (!sel.length) { toast('Seleziona almeno una parte'); return false; } }
    else if (all.length) sel = all;
    else sel = [{ name: 'Piatto 1', colors: [{ fid: '', n: '', h: '', g: 0 }] }];
    const pn = sel.map(x => x.name);
    const q = { id: uid(), nome, pid: pr ? pr.id : '', pl: pn.map(() => 0), pn, pc: sel.map(x => x.colors) }; S.queue.push(q); touch('queue', q); render();
  } });
}

/* ---------- impostazioni ---------- */
const RULES = '{\n  "rules": {\n    ".read": false,\n    ".write": false,\n    "archivi": {\n      "$code": { ".read": true, ".write": true }\n    }\n  }\n}';
const SB_SQL = `create table if not exists spoolio (
  code text not null, coll text not null, id text not null,
  data jsonb, u bigint default 0, primary key (code, coll, id));
alter table spoolio enable row level security;
create policy "per codice" on spoolio for all
  using (code = (current_setting('request.headers', true)::json->>'x-code'))
  with check (code = (current_setting('request.headers', true)::json->>'x-code'));`;
const cfg = () => ({ url: '', code: '', ...jget(CFG, {}) });
const setCfg = c => jset(CFG, c);
function viewSet() {
  const s = S.settings, c = cfg(), kwhP = s.kwh > 0 ? s.bolletta / s.kwh : 0;
  const srow = (k, l, sub, step = 'any') => `<div class="srow"><label for="s_${k}">${l}<small>${sub}</small></label><input class="inp" id="s_${k}" data-k="${k}" type="number" min="0" step="${step}" inputmode="decimal" ${OF} value="${s[k] ?? ''}"></div>`;
  const prow = p => `<div class="prow" data-id="${p.id}"><input class="inp pn" type="text" ${OF} value="${esc(p.nome)}" placeholder="Nome"><input class="inp pw" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${p.watt}" placeholder="W"><input class="inp pu" type="number" min="0" step="any" inputmode="decimal" ${OF} value="${p.usuraOra}" placeholder="€/h"><button data-a="delpr" data-id="${p.id}" tabindex="-1">✕</button></div>`;
  const trow = (k, l) => `<div class="srow"><label for="s_${k}">${l}</label><input class="inp" id="s_${k}" data-tk="${k}" type="time" ${OF} value="${esc(s[k] || '')}"></div>`;
  const gg = shopDays(), DG = [[1, 'Lun'], [2, 'Mar'], [3, 'Mer'], [4, 'Gio'], [5, 'Ven'], [6, 'Sab'], [0, 'Dom']];
  return `<div class="panel"><h3>Stampanti</h3>
    <div class="prow ph"><span>Nome</span><span>Watt</span><span>Usura €/h</span><span></span></div>
    <div id="prl">${s.printers.map(prow).join('')}</div>
    <button class="btn sm" data-a="addpr">+ Stampante</button>
    <p class="hint">Watt = potenza media in stampa (Bambu P2S circa 120-180 W). Usura €/h = prezzo macchina / ore di vita. Con più stampanti scegli quale usare nel calcolo.</p></div>
  <div class="panel"><h3>Orari di lavoro / stampa</h3>
    ${trow('ap1', 'Apertura')}${trow('ch1', 'Chiusura (o pausa pranzo)')}${trow('ap2', 'Riapertura pomeriggio')}${trow('ch2', 'Chiusura serale')}
    <p class="hint" style="margin:-2px 0 8px">Orario continuato: lascia vuoti riapertura e chiusura serale. Giorni di apertura:</p>
    <div class="chips wrap" style="padding:0 0 8px">${DG.map(([d, l]) => `<button class="chip${gg.includes(d) ? ' on' : ''}" data-a="sgg" data-d="${d}">${l}</button>`).join('')}</div>
    ${srow('wip', 'Max progetti in lavorazione', 'oltre, i suggerimenti non aprono nuovi progetti', '1')}</div>
  <div class="panel"><h3>Costi di stampa</h3>
    ${srow('kwh', 'kWh consumati nel mese', 'dalla bolletta')}${srow('bolletta', 'Costo bolletta €', 'stesso periodo')}
    <p class="hint" id="kwhinfo" style="margin:-2px 0 10px">= ${eur(kwhP)} per kWh</p>
    ${srow('fallimento', 'Fallimento stampe %', 'aggiunto al costo')}${srow('purge', 'Spreco cambio colore %', 'solo con più colori (spurgo)')}
    ${srow('manoOra', 'Manodopera €/ora', 'per la lavorazione manuale')}${srow('ricarico', 'Ricarico prezzo consigliato ×', 'costo × ricarico')}
    ${srow('costoKg', 'Costo di riserva €/kg', 'se la bobina non ha un costo')}${srow('soglia', 'Soglia scorta bassa (g)', 'sotto = badge "Basso"')}
    ${srow('sogliaNuove', 'Riordina se bobine nuove sotto', '0 = disattivo (es. 1)')}${srow('sogliaMin', 'Minimo bobine per ordine', '0 = automatico dal sito (es. "Min. 6")')}${srow('sogliaGr', 'Riordina se grammi totali sotto', '0 = disattivo (es. 500)')}</div>
  ${bbPanel()}
  <div class="panel"><h3>Cloud condiviso</h3>
    <p class="hint" style="margin:0 0 10px">Stesso archivio su tutti i dispositivi. Senza cloud l'app funziona solo in locale.</p>
    <div class="f"><label>URL database (Supabase o Firebase)</label><input class="inp" id="c_url" type="text" ${OF} placeholder="https://xxxx.supabase.co" value="${esc(c.url)}"></div>
    <div class="f"><label>Chiave anon (solo Supabase)</label><input class="inp" id="c_key" type="text" ${OF} value="${esc(c.key || '')}"></div>
    <div class="f"><label>Codice archivio (segreto)</label><input class="inp" id="c_code" type="text" ${OF} value="${esc(c.code)}"></div>
    <div class="row"><button class="btn primary sm" data-a="syncnow">Sincronizza ora</button><button class="btn sm" data-a="newcode">Nuovo codice</button><button class="btn sm" data-a="sharelink">Condividi collegamento</button></div>
    <div class="f" style="margin-top:10px"><label>Incolla collegamento ricevuto</label><input class="inp" id="c_paste" type="text" ${OF} placeholder="spoolio:..."></div>
    <details><summary>Come attivarlo (2 minuti)</summary><ol>
      <li><b>Supabase (consigliato):</b> supabase.com, New project. SQL Editor, incolla lo script sotto, Run. Settings, API: copia Project URL e anon key.</li>
      <li><b>Firebase:</b> console.firebase.google.com, crea un progetto (senza Analytics).</li>
      <li>Build, Realtime Database, Crea database (qualsiasi regione).</li>
      <li>Scheda Regole: incolla le regole qui sotto e Pubblica.</li>
      <li>Copia l'URL del database in cima alla scheda Dati e incollalo sopra.</li>
      <li>Premi "Condividi collegamento" e incollalo sugli altri dispositivi.</li></ol>
      <pre class="code" id="rules">${esc(RULES)}</pre><button class="btn sm" data-a="copyrules">Copia regole Firebase</button>
      <pre class="code">${esc(SB_SQL)}</pre><button class="btn sm" data-a="copysql">Copia script Supabase</button></details></div>
  <div class="panel"><h3>Dati</h3><div class="row"><button class="btn sm" data-a="csvf">CSV bobine</button><button class="btn sm" data-a="csvp">CSV stampe</button><button class="btn sm" data-a="export">Backup completo</button><button class="btn sm" data-a="import">Ripristina backup</button></div>
    <div class="row" style="margin-top:8px"><button class="btn sm danger" data-a="wipe">Svuota archivio locale</button></div>
    <input type="file" id="impf" accept=".json,application/json" hidden><p class="hint">Spoolio · v6.8</p></div>`;
}
function savePrinters() {
  S.settings.printers = $$('#prl .prow').map(r => ({ id: r.dataset.id, nome: $('.pn', r).value.trim() || 'Stampante', watt: num($('.pw', r).value), usuraOra: num($('.pu', r).value) }));
  touch('settings', S.settings);
}
function bindSet() {
  const root = $('#view');
  root.onchange = e => {
    const k = e.target.dataset.k, tk = e.target.dataset.tk;
    if (k) { S.settings[k] = num(e.target.value); touch('settings', S.settings); }
    if (tk) { S.settings[tk] = e.target.value; touch('settings', S.settings); }
    if (e.target.closest('#prl')) savePrinters();
    if (e.target.id === 'c_url' || e.target.id === 'c_code' || e.target.id === 'c_key') {
      setCfg({ key: $('#c_key').value.trim(), url: $('#c_url').value.trim().replace(/\.json$/, '').replace(/\/+$/, '').replace(/\/rest\/v1.*$/, ''), code: $('#c_code').value.trim().replace(/[^A-Za-z0-9_-]/g, '') });
      $('#c_code').value = cfg().code; $('#c_url').value = cfg().url; S.meta.pushedAll = 0; save(); setDot(); if (cfgOK()) syncNow(true);
    }
    if (e.target.id === 'c_paste') { parseLink(e.target.value); e.target.value = ''; }
    if (e.target.id === 'impf') importFile(e.target.files[0]);
  };
  root.oninput = e => {
    if (!e.target.dataset.k) return;
    const s = { ...S.settings, [e.target.dataset.k]: num(e.target.value) };
    $('#kwhinfo').textContent = '= ' + eur(s.kwh > 0 ? s.bolletta / s.kwh : 0) + ' per kWh';
  };
  root.onkeydown = e => { if (e.key === 'Enter' && e.target.matches('input') && e.target.id !== 'impf') { e.preventDefault(); const i = $$('input.inp', root), n = i[i.indexOf(e.target) + 1]; e.target.blur(); if (n) n.focus(); } };
}
function parseLink(v) {
  try {
    const o = JSON.parse(atob(v.trim().replace(/^spoolio:/, '')));
    if (!o.u || !o.c) throw 0;
    setCfg({ url: o.u, code: o.c, key: o.k || '' }); S.meta.pushedAll = 0; save(); render(); toast('Collegato al cloud'); syncNow(true);
  } catch { toast('Collegamento non valido'); }
}
const randCode = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
async function share(text, title) {
  try { if (navigator.share) { await navigator.share({ title, text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Copiato negli appunti'); } catch { prompt(title, text); }
}
async function shareFile(file, title) {
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); toast('File scaricato');
}
const csvCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
const toCsv = rows => '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n');
const fmtN = n => String(Math.round(n * 100) / 100).replace('.', ',');
function exportCsv(kind) {
  const rows = kind === 'f'
    ? [['Marca', 'Tipo', 'Colore', 'Nuove', 'Usate', 'Residuo g', 'Costo bobina', 'Stato', 'Codice', 'Link'], ...list('filaments').map(f => [f.brand, f.type, f.color, f.nuove, f.usate, Math.round(f.residuo), fmtN(f.costo || 0), STATI[f.stato] || f.stato || '', f.barcode || '', f.url || ''])]
    : [['Oggetto', 'Prezzo', 'Pezzi', 'Minuti', 'Grammi', 'Costo', 'Margine', 'Colori', 'File 3D'], ...list('prints').map(p => { const c = printCalc(p), has = printGrams(p) > 0 || p.minuti > 0; return [p.nome, fmtN(p.prezzo || 0), p.scorta || 0, p.minuti || 0, Math.round(printGrams(p)), has ? fmtN(c.tot) : '', has ? fmtN(p.prezzo - c.tot) : '', (p.colori || []).map(x => x.nome).join(', '), p.file || '']; })];
  shareFile(new File([toCsv(rows)], kind === 'f' ? 'spoolio-bobine.csv' : 'spoolio-stampe.csv', { type: 'text/csv' }), 'Export Spoolio');
}
async function exportData() {
  const data = JSON.stringify({ v: 1, filaments: list('filaments'), prints: list('prints'), queue: list('queue'), sales: list('sales'), settings: S.settings, photos: PHOTOS }, null, 1);
  const file = new File([data], 'spoolio-backup.json', { type: 'application/json' });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Backup Spoolio' }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); toast('Backup scaricato');
}
async function importFile(f) {
  if (!f) return;
  try {
    const o = JSON.parse(await f.text()); let n = 0;
    for (const c of ['filaments', 'prints', 'queue', 'sales']) for (const r of o[c] || []) { const i = S[c].findIndex(x => x.id === r.id); if (i >= 0) S[c][i] = r; else S[c].push(r); touch(c, r); n++; }
    if (o.photos) { PHOTOS = { ...PHOTOS, ...o.photos }; jset(PH, PHOTOS); }
    if (o.settings) { S.settings = { ...S.settings, ...o.settings }; touch('settings', S.settings); }
    render(); toast(n + ' elementi importati');
  } catch { toast('File non valido'); }
}

/* ---------- sync Firebase RTDB ---------- */
const SY = { busy: false, t: null, state: 'off', msg: '' };
const isSb = () => /supabase\.co/.test(cfg().url) || !!cfg().key;
const cfgOK = () => { const c = cfg(); return c.url && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1))/.test(c.url) && c.code && (!isSb() || c.key); };
const base = () => cfg().url + '/archivi/' + cfg().code;
async function fb(path, opt = {}) {
  const r = await fetch(base() + path + '.json', { ...opt, headers: { 'Content-Type': 'application/json' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function sb(q, opt = {}) {
  const c = cfg(), r = await fetch(c.url + '/rest/v1/spoolio' + q, { ...opt, headers: { apikey: c.key, ...(c.key.startsWith('eyJ') ? { Authorization: 'Bearer ' + c.key } : {}), 'x-code': c.code, 'Content-Type': 'application/json', ...(opt.headers || {}) } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const sbq = c => `?code=eq.${encodeURIComponent(cfg().code)}&coll=eq.${c}`;
// interfaccia unica: Firebase RTDB oppure Supabase
async function bGet(c) {
  if (!isSb()) return (await fb('/' + c)) || {};
  const o = {}; for (const r of (await sb(sbq(c) + '&select=id,data')) || []) o[r.id] = r.data; return o;
}
async function bPush(upd) { // upd: {'coll/id': rec}
  if (!isSb()) return fb('', { method: 'PATCH', body: JSON.stringify(upd) });
  const code = cfg().code, rows = Object.entries(upd).map(([k, d]) => { const [coll, id] = k.split('/'); return { code, coll, id, data: d, u: d.u || 0 }; });
  return sb('?on_conflict=code,coll,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(rows) });
}
async function bPhotoGet(id) { if (!isSb()) return fb('/photos/' + id); const r = await sb(sbq('photos') + '&id=eq.' + id + '&select=data'); return r && r[0] ? r[0].data : null; }
async function bPhotoPut(id, d) { return isSb() ? bPush({ ['photos/' + id]: { d, u: Date.now() } }) : fb('/photos/' + id, { method: 'PUT', body: JSON.stringify(d) }); }
async function bPhotoDel(id) { return isSb() ? sb(sbq('photos') + '&id=eq.' + id, { method: 'DELETE' }) : fb('/photos/' + id, { method: 'DELETE' }); }
function setDot() {
  const b = $('#syncbtn'); if (!b) return;
  const st = !cfgOK() ? 'off' : SY.state;
  b.className = 'sync ' + st; $('span', b).textContent = { off: 'Locale', ok: 'Sincronizzato', busy: 'Sync…', err: 'Errore sync' }[st];
}
function schedSync() { if (!cfgOK()) return; clearTimeout(SY.t); SY.t = setTimeout(() => syncNow(), 1500); }
async function syncNow(manual) {
  if (!cfgOK()) { if (manual) toast('Configura il cloud in Impostazioni'); return; }
  if (SY.busy) return; SY.busy = true; SY.state = 'busy'; setDot();
  try {
    const remote = {};
    for (const c of ['filaments', 'prints', 'queue', 'sales', 'settings']) remote[c] = await bGet(c);
    if (!S.meta.pushedAll && !Object.keys(remote.filaments).length && !Object.keys(remote.prints).length && !Object.keys(remote.settings).length) {
      S.filaments.forEach(r => S.meta.dirty['filaments:' + r.id] = 1); S.prints.forEach(r => S.meta.dirty['prints:' + r.id] = 1); S.queue.forEach(r => S.meta.dirty['queue:' + r.id] = 1); S.sales.forEach(r => S.meta.dirty['sales:' + r.id] = 1); S.meta.dirty['settings:main'] = 1;
    }
    S.meta.pushedAll = 1;
    let changed = false;
    for (const c of ['filaments', 'prints', 'queue', 'sales']) for (const id in remote[c]) {
      const r = remote[c][id]; if (!r || !r.id) continue; r.colori = r.colori || []; if (c === 'queue') r.pl = r.pl || [0];
      const i = S[c].findIndex(x => x.id === id);
      if (i < 0) { S[c].push(r); changed = true; } else if ((r.u || 0) > (S[c][i].u || 0)) { S[c][i] = r; delete S.meta.dirty[c + ':' + id]; changed = true; }
    }
    const rs = remote.settings.main;
    if (rs && (rs.u || 0) > (S.settings.u || 0)) { S.settings = { ...DEF_SETTINGS, ...rs }; ensurePrinters(); delete S.meta.dirty['settings:main']; changed = true; }
    // foto mancanti o aggiornate
    for (const p of S.prints) if (!p.d && p.foto && (!PHOTOS[p.id] || PHOTOS[p.id].fu < p.fu)) {
      try { let d = await bPhotoGet(p.id); if (d && d.d) d = d.d; if (d) { PHOTOS[p.id] = { fu: p.fu, data: d }; changed = true; } } catch { }
    }
    jset(PH, PHOTOS);
    if (cpFixAll()) changed = true;
    // push
    const upd = {}, keys = Object.keys(S.meta.dirty);
    for (const k of keys) {
      const [c, id] = k.split(':'), rec = c === 'settings' ? S.settings : S[c].find(x => x.id === id);
      if (rec) upd[c === 'settings' ? 'settings/main' : c + '/' + id] = rec;
    }
    if (Object.keys(upd).length) await bPush(upd);
    for (const id in S.meta.photoDirty) {
      if (S.meta.photoDirty[id] === 1 && PHOTOS[id]) await bPhotoPut(id, PHOTOS[id].data);
      else await bPhotoDel(id);
    }
    S.meta.dirty = {}; S.meta.photoDirty = {}; save();
    SY.state = 'ok'; SY.msg = '';
    if (changed) { if (!sheet) render(); else SY.pend = 1; }
    if (manual) toast('Sincronizzato');
  } catch (e) {
    SY.state = 'err'; SY.msg = String(e.message || e);
    if (manual) toast('Errore sync: ' + SY.msg);
  }
  SY.busy = false; setDot();
}
setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 30000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });

/* ---------- eventi globali ---------- */
function stepFil(id, k, d) { const f = fil(id); if (k === 'nuove' && d > 0) { f.riordina = 0; f.mk = 0; } if (k === 'usate' && d < 0 && (f.usate || 0) > 0) f.fin = (f.fin || 0) + 1; f[k] = Math.max(0, (f[k] || 0) + d); if (k === 'nuove') f.residuo = Math.max(0, f.residuo + d * f.peso); touch('filaments', f); render(); }
function stepPrint(id, d) {
  const p = list('prints').find(x => x.id === id), prev = []; let used = 0;
  if (outList(p).length) {
    if (d < 0) return;
    for (const c of p.colori || []) { const f = fil(c.fid); if (f && num(c.g) > 0) { prev.push(JSON.stringify(f)); used += num(c.g); consume(f, num(c.g)); touch('filaments', f); } }
    const rec = produce(p); ensureQueue(p); render();
    toast('Stampa completata: ' + outList(p).map(x => x.q + '× ' + x.o.nome).join(', ') + missMsg(p) + (used ? ` · scalati ${Math.round(used)} g` : ''), () => { unproduce(p, rec); prev.forEach(j => { const o = JSON.parse(j), f = fil(o.id); Object.assign(f, o); touch('filaments', f); }); ensureQueue(p); render(); });
    return;
  }
  if (d > 0) for (const c of p.colori || []) { const f = fil(c.fid); if (f && num(c.g) > 0) { prev.push(JSON.stringify(f)); used += num(c.g); consume(f, num(c.g)); touch('filaments', f); } }
  const was = p.scorta || 0, cpb = JSON.stringify(p.cp || []); p.scorta = Math.max(0, was + d); p.cp = p.cp || []; if (d > 0) p.cp.push([]); else p.cp.shift(); touch('prints', p); ensureQueue(p); render();
  toast(d > 0 ? (used ? `+1 ${p.nome} · scalati ${Math.round(used)} g` : `+1 ${p.nome}`) : `−1 ${p.nome}`, () => {
    p.scorta = was; p.cp = JSON.parse(cpb); touch('prints', p);
    prev.forEach(j => { const o = JSON.parse(j), f = fil(o.id); Object.assign(f, o); touch('filaments', f); }); render();
  });
}
document.addEventListener('change', e => { if (e.target.id === 'bbdev') { const c = bbCfg(); c.dev = e.target.value; jset(BBK, c); BBS.st = {}; bbDisconnect().then(() => bbConnect()); }
   if (e.target.id === 'sr0' || e.target.id === 'sr1') { V[e.target.id === 'sr0' ? 'r0' : 'r1'] = e.target.value; if (V.r0 && V.r1) render(); } if (e.target.id === 'fsort') { V.sort = e.target.value; render(); } });
document.addEventListener('click', e => {
  const tab = e.target.closest('#tabs [data-tab]'); if (tab) { V.tab = tab.dataset.tab; render(); scrollTo(0, 0); return; }
  const a = e.target.closest('[data-a]');
  if (a && !a.closest('.sheet') && !(a.closest('#view') && V.tab === 'calc')) {
    const id = a.dataset.id, act = a.dataset.a;
    if (act === 'link') { e.stopPropagation(); openUrl(productLink(fil(id))); return; }
    if (act === 'brand') { e.stopPropagation(); openUrl(brandLink(fil(id))); return; }
    if (act === 'edit') { e.stopPropagation(); filSheet(fil(id)); return; }
    if (act === 'resid') { e.stopPropagation(); residSheet(fil(id)); return; }
    if (act === 'pfile') { e.stopPropagation(); const p = list('prints').find(x => x.id === id); if (p && /^https?:\/\//i.test(p.file)) openUrl(p.file); else toast(p ? p.file : ''); return; }
    if (act === 'scan') { scanAction(); return; }
    if (act === 'prices') { refreshPrices(true); return; }
    if (act === 'csvf') { exportCsv('f'); return; }
    if (act === 'csvp') { exportCsv('p'); return; }
    if (act === 'addpr') { S.settings.printers.push({ id: uid(), nome: 'Nuova stampante', watt: 100, usuraOra: 0.2 }); touch('settings', S.settings); render(); return; }
    if (act === 'delpr') { if (S.settings.printers.length > 1) { S.settings.printers = S.settings.printers.filter(p => p.id !== id); touch('settings', S.settings); render(); } else toast('Serve almeno una stampante'); return; }
    if (act === 'n') { e.stopPropagation(); stepFil(id, a.dataset.k, +a.dataset.d); return; }
    if (act === 'pn') { e.stopPropagation(); stepPrint(id, +a.dataset.d); return; }
    if (act === 'flt') { V.flt = (a.dataset.t && V.flt === a.dataset.k) ? 'all' : a.dataset.k; render(); return; }
    if (act === 'add') { V.tab === 'print' ? (V.pv === 'sales' ? sellSheet() : printSheet()) : V.tab === 'queue' ? queueSheet() : filSheet(); return; }
    if (act === 'sell') { e.stopPropagation(); quickSell(list('prints').find(x => x.id === id)); return; }
    if (act === 'pv') { V.pv = a.dataset.k; render(); scrollTo(0, 0); return; }
    if (act === 'srm') { const d = new Date(V.r0 + 'T12:00'); const o = new Date(d.getFullYear(), d.getMonth() + +a.dataset.d, 1); [V.r0, V.r1] = [isoD(o), isoD(new Date(o.getFullYear(), o.getMonth() + 1, 0))]; render(); return; }
    if (act === 'srq') { const k = a.dataset.k, y = new Date().getFullYear(); if (k === 'm0') [V.r0, V.r1] = monthRange(0); else if (k === 'y') [V.r0, V.r1] = [y + '-01-01', y + '-12-31']; else [V.r0, V.r1] = ['2000-01-01', '2100-12-31']; render(); return; }
    if (act === 'sdel') { const x = S.sales.find(q => q.id === id); if (x) { x.d = 1; touch('sales', x); render(); toast('Vendita eliminata', () => { x.d = 0; touch('sales', x); render(); }); } return; }
    if (act === 'bblogin') { (async () => { const em = $('#bb_em').value.trim(), pw = $('#bb_pw').value, cd = $('#bb_cd') ? $('#bb_cd').value.trim() : ''; if (!em || (!pw && !cd)) { toast('Inserisci email e password, oppure email e codice'); return; } toast('Accesso…'); try { const r = await bbLogin(em, pw, cd); if (r.need) { BBNEED = em; toast('Codice inviato alla tua mail'); } else { BBNEED = ''; toast('Collegata'); BBON = false; bbConnect(); } render(); } catch (err) { toast('Errore: ' + (err.message || err)); } })(); return; }
    if (act === 'bbsend') { (async () => { const em = $('#bb_em').value.trim(); if (!em) { toast('Inserisci l\'email'); return; } try { await bbHttp('POST', '/v1/user-service/user/sendemail/code', { email: em, type: 'codeLogin' }); toast('Codice inviato, poi inseriscilo e tocca Accedi'); } catch (err) { toast('Errore: ' + (err.message || err)); } })(); return; }
    if (act === 'bbtok') { (async () => { const t = $('#bb_tk').value.trim(); if (!t) { toast('Incolla il token'); return; } try { await bbFromToken(t, $('#bb_em').value.trim()); toast('Collegata'); BBON = false; bbConnect(); render(); } catch (err) { toast('Errore: ' + (err.message || err)); } })(); return; }
    if (act === 'bblogout') { bbDisconnect(); jset(BBK, {}); BBS = { st: {}, conn: 'off', err: '', t: 0 }; render(); return; }
    if (act === 'bbre') { BBON = false; bbConnect(); return; }
    if (act === 'bbdone') { const q = S.queue.find(x => x.id === id); if (q) { jset(BBD, bbKey()); if (!q.pl[+a.dataset.i]) qConfirm(q, +a.dataset.i); } return; }
    if (act === 'bbpick') { bbPickSheet(); return; }
    if (act === 'qpl') { const q = S.queue.find(x => x.id === id); if (q) { e.preventDefault(); qConfirm(q, +a.dataset.i); } return; }
    if (act === 'qfail') { const q = S.queue.find(x => x.id === id); if (q) qFail(q, +a.dataset.i); return; }
    if (act === 'qcol') { const q = S.queue.find(x => x.id === id); if (q) qChoose(q, +a.dataset.i, +a.dataset.j); return; }
    if (act === 'sgt') { V.sg = !V.sg; renderSugg(); return; }
    if (act === 'sgok') { const q = S.queue.find(x => x.id === id); if (q) qConfirm(q, +a.dataset.i); return; }
    if (act === 'sgtop') { const q = S.queue.find(x => x.id === id); if (q) { q.top = Date.now(); q.topi = +a.dataset.i; touch('queue', q); (V.qo = V.qo || {})[q.id] = true; (V.qs = V.qs || { w: 1 })[q.pl.some(Boolean) ? 'w' : 'c'] = 1; render(); toast('Fissato in cima'); } return; }
    if (act === 'sgg') { const d = +a.dataset.d, g = shopDays().slice(), i = g.indexOf(d); i >= 0 ? g.splice(i, 1) : g.push(d); S.settings.giorni = g; touch('settings', S.settings); render(); return; }
    if (act === 'qsec') { V.qs = V.qs || { w: 1 }; V.qs[a.dataset.k] = V.qs[a.dataset.k] ? 0 : 1; render(); return; }
    if (act === 'qtog') { V.qo = V.qo || {}; V.qo[id] = !V.qo[id]; render(); return; }
    if (act === 'qn') { const q = S.queue.find(x => x.id === id); if (q) { const d = +a.dataset.d; if (d > 0) { q.pl.push(0); (q.pn = q.pn || [])[q.pl.length - 1] = 'Piatto ' + q.pl.length; } else if (q.pl.length > 1) { q.pl.pop(); if (q.pn) q.pn.length = q.pl.length; } touch('queue', q); render(); } return; }
    if (act === 'qdel') { const q = S.queue.find(x => x.id === id); if (q) { q.d = 1; touch('queue', q); render(); } return; }
    if (act === 'sync') { if (!cfgOK()) { V.tab = 'set'; render(); } else syncNow(true); return; }
    if (act === 'syncnow') { syncNow(true); return; }
    if (act === 'newcode') { $('#c_code').value = randCode(); $('#c_code').dispatchEvent(new Event('change', { bubbles: true })); return; }
    if (act === 'sharelink') { const c = cfg(); if (!cfgOK()) { toast('Prima inserisci URL e codice'); return; } share('spoolio:' + btoa(JSON.stringify({ u: c.url, c: c.code, k: c.key || '' })), 'Collegamento Spoolio'); return; }
    if (act === 'copysql') { share(SB_SQL, 'Script Supabase'); return; }
    if (act === 'copyrules') { share(RULES, 'Regole Firebase'); return; }
    if (act === 'filt') { filtSheet(); return; }
    if (act === 'cart') { cartSheet(); return; }
    if (act === 'unmk') { const L = list('filaments').filter(f => f.mk); L.forEach(f => { f.mk = 0; touch('filaments', f); }); render(); toast('Deselezionati ' + L.length, () => { L.forEach(f => { f.mk = 1; touch('filaments', f); }); render(); }); return; }
    if (act === 'sedit') { saleEdit(S.sales.find(q => q.id === id)); return; }
    if (act === 'copyreorder') { share('Da riordinare:\n' + list('filaments').filter(needRe).map(f => '- ' + fname(f)).join('\n'), 'Lista riordino'); return; }
    if (act === 'export') { exportData(); return; }
    if (act === 'import') { $('#impf').click(); return; }
    if (act === 'wipe') {
      if (!a.dataset.sure) { a.dataset.sure = 1; a.textContent = 'Sicuro? Tocca ancora'; setTimeout(() => { a.dataset.sure = ''; a.textContent = 'Svuota archivio locale'; }, 3000); return; }
      S.filaments = []; S.prints = []; S.meta.dirty = {}; PHOTOS = {}; jset(PH, PHOTOS); save(); toast('Archivio locale svuotato'); render(); return;
    }
  }
  const card = e.target.closest('.card[data-id]');
  if (card && !e.target.closest('a,button')) { card.dataset.c === 'f' ? filSheet(fil(card.dataset.id)) : printSheet(list('prints').find(p => p.id === card.dataset.id)); }
});
document.addEventListener('input', e => {
  if (e.target.id === 'q') { V.q = e.target.value; const p = e.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(p, p); }
  if (e.target.id === 'cq') { V.cq = e.target.value; const p = e.target.selectionStart; render(); const q = $('#cq'); q.focus(); q.setSelectionRange(p, p); }
  if (e.target.id === 'pq') { V.pq = e.target.value; const p = e.target.selectionStart; render(); const q = $('#pq'); q.focus(); q.setSelectionRange(p, p); }
});
if (!S.meta.mig3) { S.meta.mig3 = 1; list('prints').forEach(ensureQueue); save(); }
if (!S.meta.mig5) { S.meta.mig5 = 1; S.queue.filter(q => !q.d && q.id.startsWith('auto_') && !q.pl.some(Boolean)).forEach(q => { const p = list('prints').find(x => x.id === q.pid); if (p) { q.d = 1; ensureQueue(p); } }); save(); }
cpFixAll(); save();
if (!S.meta.mig9) { S.meta.mig9 = 1; S.prints.forEach(p => { if (p.vx > 0 && !p.d) { const r = { id: uid(), pid: p.id, nome: p.nome, qty: p.vx, prezzo: p.prezzo || 0, costo: Math.round(unitCost(p) * 100) / 100, data: isoD(new Date()), adj: 1 }; S.sales.push(r); touch('sales', r); } if (p.vx) { p.vx = 0; touch('prints', p); } }); save(); }
if (!S.meta.mig8) { S.meta.mig8 = 1; S.filaments.forEach(f => { if (f.riordina && (f.nuove || 0) > 0) { f.riordina = 0; touch('filaments', f); } }); save(); }
if (!S.meta.mig7) { S.meta.mig7 = 1; list('prints').forEach(p => { if (!p.cp) return; let ch = 0; p.cp = p.cp.map(cp => { const out = []; for (let i = 0; i < cp.length; i++) { const e = cp[i], f = list('filaments').find(f => fname(f).toLowerCase().startsWith(e.n.toLowerCase() + '+ ')); if (f) { ch = 1; const rest = fname(f).slice(e.n.length + 2).toLowerCase(); if (cp[i + 1] && cp[i + 1].n.toLowerCase() === rest) i++; if (!out.some(o => o.n === fname(f))) out.push({ n: fname(f), h: f.hex || '' }); } else out.push(e); } return out; }); if (ch) touch('prints', p); }); save(); }
if (!S.meta.mig6) { S.meta.mig6 = 1; S.queue.filter(q => !q.d && q.pl.length && q.pl.every(Boolean)).forEach(q => { q.d = 1; touch("queue", q); }); save(); }
if (!S.meta.mig4) { S.meta.mig4 = 1; S.queue.filter(q => !q.d && q.id.startsWith('auto_') && !q.pl.some(Boolean)).forEach(q => { const p = list('prints').find(x => x.id === q.pid); if (p) { q.d = 1; ensureQueue(p); } }); save(); }
render();
if (cfgOK()) syncNow();
setTimeout(() => refreshPrices(), 2500);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(() => refreshPrices(), 1500); });

/* tastiera: il campo attivo resta visibile */
document.addEventListener('focusin', e => {
  if (!e.target.matches('input:not([type=range]):not([type=checkbox]):not([type=file]),textarea')) return;
  document.body.classList.add('kb');
  setTimeout(() => { try {
    const t = e.target, r = t.getBoundingClientRect(), vh = (window.visualViewport || {}).height || innerHeight;
    if (r.top < 60 || r.bottom > vh - 20) t.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } catch (x) { } }, 320);
});
/* long press su card filamento: segna/rimuovi "da riordinare" */
let LPT = null, LPX = 0, LPY = 0, NOCLK = 0;
const lpStop = () => { clearTimeout(LPT); LPT = null; };
document.addEventListener('pointerdown', e => {
  lpStop(); if (e.pointerType === 'mouse' && e.button) return;
  const c = e.target.closest && e.target.closest('.card[data-c="f"]'); if (!c || e.target.closest('button,a,input,select,textarea,label')) return;
  LPX = e.clientX; LPY = e.clientY;
  LPT = setTimeout(() => {
    LPT = null; const f = fil(c.dataset.id); if (!f) return;
    f.mk = f.mk ? 0 : 1; touch('filaments', f); NOCLK = Date.now() + 700;
    try { navigator.vibrate && navigator.vibrate(f.mk ? 40 : [20, 40, 20]); } catch (x) { }
    render(); toast(f.mk ? '✓ Da riordinare: ' + fname(f) : 'Segno rimosso: ' + fname(f));
  }, 550);
}, true);
document.addEventListener('pointermove', e => { if (LPT && Math.hypot(e.clientX - LPX, e.clientY - LPY) > 10) lpStop(); }, true);
['pointerup', 'pointercancel', 'scroll', 'dragstart'].forEach(t => document.addEventListener(t, lpStop, true));
document.addEventListener('contextmenu', e => { if (e.target.closest && e.target.closest('.card[data-c="f"]')) e.preventDefault(); }, true);
document.addEventListener('click', e => { if (Date.now() < NOCLK) { e.stopPropagation(); e.preventDefault(); } }, true);
let wasF = null;
document.addEventListener('pointerdown', e => { wasF = e.target === document.activeElement ? e.target : null; }, true);
document.addEventListener('click', e => {
  const t = e.target; if (!t.matches || !t.matches('input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=color]):not([type=button]),textarea')) return;
  if (t.matches('input.search') && t.value) { t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); return; }
  if (wasF === t) { wasF = null; return; } // secondo tocco: lascia posizionare il cursore
  try { t.select(); } catch (x) { }
});
document.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement || !document.activeElement.matches('input,textarea')) document.body.classList.remove('kb'); }, 250));

const H0 = Math.max(innerHeight, screen.height * 0.5);
const kbCheck = () => document.body.classList.toggle('kbopen', Math.min(innerHeight, (window.visualViewport || { height: 1e9 }).height) < H0 * 0.78);
addEventListener('resize', kbCheck); if (window.visualViewport) visualViewport.addEventListener('resize', kbCheck);
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'cq') e.target.blur(); });
