/* Balter CO2 Predictor — UI */
(function () {
  'use strict';
  const M = window.CO2, LBB = window.LBB;
  const KEY = 'balterCo2.v1';
  const DEFAULTS = { cap: 30, load: 20, maxFill: 95, floor: 15, scale: 10, halt: 5, expT: null, lead: 4, dows: [1, 2, 3, 4, 5] };
  const Z = 1.28;                                   // ~90% band
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- today (override with ?today=YYYY-MM-DD for testing) ---------- */
  const qs = new URLSearchParams(location.search);
  const localISO = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };
  const TODAY = /^\d{4}-\d{2}-\d{2}$/.test(qs.get('today') || '') ? qs.get('today') : localISO();

  /* ---------- state ---------- */
  function load() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { s = null; }
    return normalise(s);
  }
  function normalise(s) {
    const seed = window.SEED || { board: {}, readings: [], version: '' };
    if (!s || typeof s !== 'object') {
      s = { seedVersion: seed.version, settings: {}, readings: seed.readings.map((r) => ({ ...r })), board: { ...seed.board }, overrides: {} };
    } else if (s.seedVersion !== seed.version) {          // site was redeployed with newer spreadsheet data: seed wins on shared dates
      const map = new Map((s.readings || []).map((r) => [r.d, r]));
      seed.readings.forEach((r) => map.set(r.d, { ...r }));
      s.readings = [...map.values()].sort((a, b) => (a.d < b.d ? -1 : 1));
      s.board = { ...(s.board || {}), ...seed.board };
      s.seedVersion = seed.version; s.invNeedsSeed = true;
    }
    const seedInv = window.INVOICES || [];
    if (!Array.isArray(s.invoices)) s.invoices = seedInv.map((x) => ({ ...x }));
    else if (s.invNeedsSeed) { const m = new Map(s.invoices.map((x) => [x.date + '|' + x.docket, x])); seedInv.forEach((x) => m.set(x.date + '|' + x.docket, { ...x })); s.invoices = [...m.values()]; }
    delete s.invNeedsSeed;
    const seedOrders = (window.SEED && window.SEED.orders) || [];
    if (!Array.isArray(s.orders)) s.orders = [];
    s.orders.forEach((o) => { o.when = 'pm'; });
    if (typeof s.notes !== 'string') s.notes = '';
    if (typeof s.summary !== 'string') s.summary = '';
    if (!Array.isArray(s.events)) s.events = [];
    if (!Array.isArray(s.pods)) s.pods = [];                                      // Supagas delivery dockets uploaded as PDFs
    if (!s.deliveryT || typeof s.deliveryT !== 'object') s.deliveryT = {};      // delivery sizes (t) you have recorded, by date
    if (!s.bocSeeded) {                                                          // BOC tax invoices received 19 Nov: they supersede any earlier estimate or entry for those days
      (window.BOC_INVOICES || []).forEach((x) => { if (!s.invoices.some((i) => i.date === x.date && i.docket === x.docket)) s.invoices.push({ ...x }); s.deliveryT[x.date] = x.kg / 1000; });
      s.bocSeeded = true;
    }
    ((window.SEED && window.SEED.events) || []).forEach((ev) => { if (!s.events.some((x) => x.id === ev.id) && !(s.removedEvents || []).includes(ev.id)) s.events.push({ ...ev }); });
    if (s.invNeedsSeed || !s.seededOrders) { seedOrders.forEach((o) => { if (!s.orders.some((x) => x.id === o.id)) s.orders.push({ ...o }); }); s.seededOrders = true; }
    s.settings = { ...DEFAULTS, ...(s.settings || {}) };
    if (!s.fill95) { if (s.settings.maxFill === 90) s.settings.maxFill = 95; s.fill95 = true; }   // earlier default was 90
    s.overrides = s.overrides || {};
    return s;
  }
  let state = load();
  /* Saved in this browser AND (when the Worker's KV store is bound) shared with everyone who signs in. */
  let pushT = null, syncOK = null;
  function save() {
    state.updated = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage unavailable: keep working in memory */ }
    clearTimeout(pushT); pushT = setTimeout(push, 600);
  }
  async function push() {
    try {
      const r = await fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state) });
      if (r.status === 401) { location.href = '/login'; return; }
      syncOK = r.ok; if (!r.ok) toast('Saved on this computer only — shared storage is not set up');
    } catch (e) { syncOK = false; }
  }
  async function pull() {
    try {
      const r = await fetch('/api/state', { cache: 'no-store' });
      if (r.status === 401) { location.href = '/login'; return; }
      if (!r.ok) { syncOK = false; return; }
      syncOK = true;
      const remote = await r.json();
      if (!remote) { push(); return; }                        // first use: publish what we have
      if ((remote.updated || 0) > (state.updated || 0)) {
        state = normalise(remote); state.updated = remote.updated;
        try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
        render();
      } else if ((remote.updated || 0) < (state.updated || 0)) push();
    } catch (e) { syncOK = false; }
  }

  /* ---------- formatting ---------- */
  const fmtD = (d) => { const [, m, day] = d.split('-').map(Number); return `${DOW[M.dow(d)]} ${day} ${MON[m - 1]}`; };
  const fmtS = (d) => { const [, m, day] = d.split('-').map(Number); return `${day} ${MON[m - 1]}`; };
  const S = () => state.settings;
  const tn = (pct) => (pct * S().cap / 100);
  const fT = (pct, dp) => tn(pct).toFixed(dp === undefined ? 1 : dp) + ' t';
  const fP = (pct, dp) => pct.toFixed(dp === undefined ? 1 : dp) + '%';
  const rel = (d) => { const n = M.diffDays(TODAY, d); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 0 ? `in ${n} days` : `${-n} days ago`; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /* ---------- derived numbers ---------- */
  let C = null;

  // typical delivery size: invoiced kg of recent full loads (>= 14 t; smaller lines are part loads), plus loads seen on the gauge since the last invoice
  function deliverySize(past, set) {
    const inv = (state.invoices || []).filter((i) => i.kg >= 14000).sort((a, b) => (a.date < b.date ? -1 : 1));
    const supa = inv.filter((i) => !i.supplier), lastInv = supa.length ? supa[supa.length - 1].date : '0000';
    // gauge points per tonne, from loads that appear on both the invoices and the gauge
    const ratios = [];
    inv.forEach((i) => { const g = past.find((x) => Math.abs(M.diffDays(i.date, x.d)) <= 2 && x.pts > 20); if (g) ratios.push(i.kg / g.pts); });
    ratios.sort((a, b) => a - b);
    const kgPt = ratios.length >= 3 ? ratios[Math.floor(ratios.length / 2)] : set.cap * 10;
    const samples = inv.slice(-12).map((i) => ({ d: i.date, kg: i.kg, src: 'invoice' }));
    const maxKg = inv.length ? Math.max(...inv.map((i) => i.kg)) : set.load * 1000;      // a gauge estimate cannot beat the biggest load ever invoiced
    past.filter((x) => x.rec !== null && !inv.some((i) => Math.abs(M.diffDays(i.date, x.d)) <= 2)).forEach((x) => samples.push({ d: x.d, kg: x.rec * 1000, src: 'confirmed' }));
    past.filter((x) => x.rec === null && x.d > lastInv && x.pts > 20 && !inv.some((i) => Math.abs(M.diffDays(i.date, x.d)) <= 2)).forEach((x) => samples.push({ d: x.d, kg: Math.min(maxKg, x.pts * kgPt), src: 'gauge' }));
    samples.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
    const kgs = samples.slice(-12).map((x) => x.kg).sort((a, b) => a - b);
    if (!kgs.length) return { med: set.load, lo: set.load, hi: set.load, n: 0, kgPt, samples: [] };
    const at = (p) => kgs[Math.min(kgs.length - 1, Math.max(0, Math.round(p * (kgs.length - 1))))] / 1000;
    return { med: at(0.5), lo: at(0.1), hi: at(0.9), n: kgs.length, kgPt, samples: samples.slice(-12) };
  }
  const ldT = (pts) => (pts * (C ? C.kgPt : S().cap * 10) / 1000).toFixed(1) + ' t';

  const cfgLoadPct = () => S().load / S().cap * 100;
  function compute() {
    const set = S();
    const q = M.observations(state.readings, state.board);
    const model = M.fit(q.obs);
    const rows = q.rows;
    const latest = rows[rows.length - 1];
    let startDate, startLevel, lastLabel, frac0 = 1;
    if (latest && latest.cur && latest.pm === null) {
      const h = +latest.cur.h.split(':')[0] + +latest.cur.h.split(':')[1] / 60;
      startDate = latest.d; startLevel = latest.cur.v; lastLabel = `${fmtS(latest.d)} ${latest.cur.h}`;
      frac0 = h < 6 ? 1 : Math.min(1, Math.max(0.05, (17 - h) / 11));     // working-day draw runs ~6am–5pm
    } else if (latest && latest.pm !== null) { startDate = M.addDays(latest.d, 1); startLevel = latest.pm; lastLabel = `${fmtS(latest.d)} evening`; }
    else if (latest && latest.am !== null) { startDate = latest.d; startLevel = latest.am; lastLabel = `${fmtS(latest.d)} morning`; }
    else { startDate = TODAY; startLevel = 50; lastLabel = 'no readings yet'; }

    const withTransfers = Object.keys(state.board).filter((d) => state.board[d][0] + state.board[d][1] + state.board[d][2] > 0).sort();
    const boardEnd = withTransfers.length ? withTransfers[withTransfers.length - 1] : null;
    const lastBoard = Object.keys(state.board).sort().pop() || null;
    let end = boardEnd && boardEnd > startDate ? boardEnd : M.addDays(startDate, 6);
    const recFor = (d) => {
      const base = state.board[d] || [0, 0, 0, 0, 0], ov = state.overrides[d];
      return base.map((v, i) => (ov && ov[i] !== null && ov[i] !== undefined ? ov[i] : v));
    };
    // deliveries already received: estimate size = observed rise + the use that happened over the same days
    const meanUse = model.perDayMean || 8.8;
    const amOn = {}; rows.forEach((r) => { if (r.am !== null) amOn[r.d] = r.am; });
    const pmOn = {}; rows.forEach((r) => { if (r.pm !== null) pmOn[r.d] = r.pm; });
    const past = q.deliveries.map((x) => {
      const before = pmOn[x.from];
      // morning reading already above last night's level = it was taken after the truck: size is read straight off the gauge
      const pts = amOn[x.d] !== undefined && amOn[x.d] > before + 3 ? amOn[x.d] - before : x.rise + x.days * meanUse;
      const full = cfgLoadPct(), short = pts < full * 0.85 && before + pts < set.maxFill - 5;   // a load that stopped at max fill is not "short"
      const rec = +state.deliveryT[x.d] > 0 ? +state.deliveryT[x.d] : null;
      return { ...x, pts, t: rec !== null ? rec : tn(pts), rec, before, short: rec !== null ? rec < set.load - 1.5 : short };
    });

    // how big do deliveries really turn out? learned from the invoices (kg) plus gauge-estimated loads since the last invoice
    const size = deliverySize(past, set);
    const kgPt = size.kgPt;
    past.forEach((x) => { x.t = x.rec !== null ? x.rec : x.pts * kgPt / 1000; });   // delivery sizes use the invoice-calibrated kg per gauge point, same as the Gauge ≈ chips
    const expT = set.expT > 0 ? +set.expT : size.med;
    const days = M.range(startDate, end).map((d, i) => ({ d, rec: recFor(d), frac: i === 0 ? frac0 : 1 }));
    const cfg = { floor: set.floor, scale: set.scale, halt: set.halt, loadPct: expT * 1000 / kgPt, maxFill: set.maxFill, lead: set.lead, allowedDows: set.dows, z: Z };
    const orderArr = effDate;                              // trucks arrive 9 pm on the delivery date (or the rescheduled date)
    const orders = state.orders.filter((o) => !o.arrived).map((o) => ({ i: days.findIndex((x) => x.d === orderArr(o)), pts: Math.max(0, o.t) / (set.load || 20) * expT * 1000 / kgPt, am: isAm(o), ref: o })).filter((o) => o.i >= 0);
    const sim = M.simulate({ startLevel, days, model, cfg, orders });

    // history of single/multi-day observed use, for the fit chart
    const hist = q.obs.map((o, i) => ({ ...o, pred: model.ok ? model.pred[i] : null }));
    const last7 = hist.filter((o) => M.diffDays(o.d, startDate) <= 8);
    const act7 = last7.length ? last7.reduce((s, o) => s + o.use, 0) / last7.reduce((s, o) => s + o.n, 0) : null;
    C = { size, kgPt, expT, inv: null, frac0, q, model, rows, latest, startDate, startLevel, lastLabel, days, end, boardEnd, lastBoard, cfg, sim, past, hist, act7, recFor };
    C.inv = matchInvoices();
  }

  /* ---------- late / rescheduled deliveries ---------- */
  // a load marked delayed keeps rolling forward: the plan never expects it earlier than tomorrow
  function effDate(o) {
    const d = o.eta || o.date;
    if (o.delayed && !o.arrived && d <= TODAY) return M.addDays(TODAY, 1);
    return d;
  }
  const timeOf = (o) => (o && o.time) || '21:00';
  const isAm = (o) => timeOf(o) < '12:00';                       // arrives before the day's use gets going, so it goes in ahead of it
  // Three different things get called "the delivery size": what was ORDERED, what the GAUGE says arrived, and what the SUPPLIER CONFIRMS.
  const gaugeT = (dv) => dv.pts * C.kgPt / 1000;
  const gaugeNear = (d) => { const x = C.past.find((p) => Math.abs(M.diffDays(p.d, d)) <= 1); return x || null; };
  function dvChip(dv) {
    const g = gaugeT(dv), has = dv.rec !== null;
    return `<span class="chip ${dv.short && !has ? 'st-order' : 'info'}" title="Worked out from how far the gauge rose"><i></i>Gauge ≈ ${g.toFixed(1)} t${dv.short && !has ? ' — short?' : ''}</span> <span class="chip ${has ? 'st-ok' : 'plain'}" title="${has ? 'The figure you entered (e.g. from the supplier)' : 'Not yet confirmed — type the supplier\'s figure'}"><i></i>${has ? 'Confirmed' : 'Unconfirmed'} <input type="number" class="dvT" step="0.1" min="0" data-d="${dv.d}" value="${has ? dv.rec.toFixed(1) : ''}" placeholder="t" aria-label="Supplier-confirmed tonnes ${dv.d}"> t</span>`;
  }
  function tLab(o) { const [h, m] = timeOf(o).split(':').map(Number); const hh = h % 12 || 12; return `${hh}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}${o && o.tbc ? ' (TBC)' : ''}`; }
  const tAt = (d) => { const o = state.orders.find((x) => effDate(x) === d); return o ? tLab(o) : '9 pm'; };
  let editOrder = null;
  // an order whose (current) date has passed, with no rise on the gauge around it and not marked as arrived
  function overdueOrders() {
    return state.orders.filter((o) => {
      const d = effDate(o);
      if (o.arrived || d >= TODAY || M.diffDays(TODAY, d) > 21) return false;
      return !C.past.some((x) => Math.abs(M.diffDays(x.d, d)) <= 1 && x.pts > 8);
    });
  }
  function moveOrder(id, nd, tm, tbc) {
    const o = state.orders.find((x) => x.id === id); if (!o || !nd) return;
    const curD = effDate(o), curT = timeOf(o); tm = tm || curT;
    tbc = !!tbc; if (nd === curD && tm === curT && tbc === !!o.tbc) return;
    if (!o.was) { o.was = o.date; o.wasTime = curT; }
    const back = nd === o.was && tm === (o.wasTime || '21:00');
    o.eta = nd === o.was ? null : nd; o.time = tm === '21:00' ? null : tm; o.arrived = false; o.tbc = tbc; o.delayed = false; o.preEta = null; editOrder = null;   // a date typed in by hand always wins over the automatic roll-forward
    const txt = back ? `Delivery due ${fmtD(o.was)} is back on schedule` : `Delivery due ${fmtD(o.was)} did not arrive — now expected ${fmtD(nd)} at ${tLab(o)}`;
    const ev = o.evId && state.events.find((x) => x.id === o.evId);
    if (o.rem) { /* a top-up load: no 'did not arrive' note */ } else if (ev) { ev.text = txt; } else { o.evId = 'ev' + Date.now(); state.events.push({ id: o.evId, d: o.was, text: txt }); }
    save(); render(); toast(back ? 'Delivery back on its original date' : `Delivery now expected ${fmtD(nd)} at ${tLab(o)}`);
  }

  /* ---------- status of next delivery ---------- */
  function nextStatus() {
    const p = C.sim.planned[0];
    if (!p) return { st: 'ok', text: 'No delivery needed in the planning window', p: null };
    if (p.ordered) {
      const lo = p.lowBefore, nx = C.sim.planned.find((x) => !x.ordered);
      const more = nx ? ` Next load to order: ${fmtD(nx.d)} — order by ${fmtD(nx.orderBy)}.` : '';
      const S2 = S();
      if (p.before < S2.halt) return { st: 'risk', text: `Order placed, but the vessel is forecast to fall below ${S2.halt}% (production stops) before it arrives.${more}`, p };
      if (p.before < S2.scale || C.sim.planned.some((x) => x.tooLate)) return { st: 'risk', text: `Order placed — but the vessel is forecast to drop under ${S2.scale}% (production scale-back) before it arrives.${more}`, p };
      if (lo < S2.halt) return { st: 'watch', text: `Order placed — arrives with ≈${fP(p.before)}, but in a heavy-use case it could dip under ${S2.halt}% (production stop level).${more}`, p };
      if (lo < S2.scale) return { st: 'watch', text: `Order placed — arrives with ≈${fP(p.before)}; in a heavy-use case it could dip under ${S2.scale}% (scale-back level).${more}`, p };
      if (p.before < S2.floor) return { st: 'watch', text: `Order placed — arrives with ≈${fP(p.before)} left: under your ${S2.floor}% comfort floor but above the ${S2.scale}% scale-back level.${more}`, p };
      return { st: 'ok', text: `Order placed — arrives with ≈${fP(p.before, 0)} (${fT(p.before)}) left.${more}`, p };
    }
    const left = M.diffDays(TODAY, p.orderBy);
    if (left < 0) return { st: 'risk', text: `Order was due ${fmtD(p.orderBy)} — call the supplier now`, p };
    if (left === 0) return { st: 'order', text: 'Place the order today', p };
    if (left <= 2) return { st: 'watch', text: `Place the order ${left === 1 ? 'tomorrow' : 'in 2 days'} (${fmtD(p.orderBy)})`, p };
    return { st: 'ok', text: `Place the order by ${fmtD(p.orderBy)}`, p };
  }


  /* ---------- quick add ---------- */
  let quickType = null, quickDateTouched = false;
  const defaultType = () => { const h = new Date().getHours(); return h < 11 ? 'am' : h < 17 ? 'cur' : 'pm'; };
  const defaultDate = (t) => (t === 'pm' && new Date().getHours() < 12 ? M.addDays(TODAY, -1) : TODAY);
  function renderQuick() {
    const t = quickType || defaultType();
    const seg = (k, label) => `<button type="button" class="seg${t === k ? ' on' : ''}" data-act="qType" data-t="${k}">${label}</button>`;
    return `<div class="panel quick" id="quick">
      <div class="quick-in">
        <div><span class="eyebrow">Add a reading</span><div class="segs">${seg('am', 'Morning')}${seg('pm', 'Evening')}${seg('cur', 'Live now')}</div></div>
        <label class="fld"><span>Gauge level %</span><input type="number" id="qVal" step="0.1" min="0" max="100" inputmode="decimal" placeholder="e.g. 44.2"></label>
        <label class="fld"><span>Date</span><input type="date" id="qDate" value="${defaultDate(t)}"></label>
        <label class="fld" id="qTimeWrap" style="${t === 'cur' ? '' : 'display:none'}"><span>Time</span><input type="time" id="qTime" value="${nowHM()}"></label>
        <button class="btn teal" data-act="quickSave">Save reading</button>
      </div>
      <p class="muted" style="font-size:12px;margin:8px 0 0">Morning and evening are the gauge levels at the start and end of the day. “Live now” is a mid-day check — the forecast then counts only the rest of today's use.</p>
    </div>`;
  }



  function renderNotes() {
    const has = (state.summary || '').trim().length > 0;
    return `<div class="panel pad notes" id="notes">
      <div class="notes-head"><div><span class="eyebrow">Summary</span><b>AI summary</b></div>
        <div class="row"><button class="btn small teal" data-act="aiSummary" id="aiBtn">${has ? 'Regenerate with AI' : 'Write summary with AI'}</button>${has ? '<button class="btn small" data-act="clearSummary">Clear</button>' : ''}</div></div>
      <textarea id="summaryBox" rows="4" placeholder="Press “Write summary with AI” for a short plain-English update, then edit it however you like. It goes into the email version.">${esc(state.summary || '')}</textarea>
      <p class="muted" style="font-size:12px;margin:6px 0 14px">Written by Cloudflare Workers AI from the figures on this page. Check it before sending: you can edit the text, and your edits are kept until you regenerate.</p>
      <div class="notes-head"><div><span class="eyebrow">Notes</span><b>Notes for this plan</b></div><span class="muted" style="font-size:12px">Saved for everyone using the site · included in the email version</span></div>
      <textarea id="notesBox" rows="3" placeholder="e.g. Truck confirmed with Supagas for 9 pm. Brite CIPs planned Wed — expect extra use.">${esc(state.notes || '')}</textarea>
    </div>`;
  }

  // plain-text facts handed to the AI: every number comes from the model, the AI only words it
  function factsText() {
    const ns = nextStatus(), p = ns.p, sim = C.sim, set = S(), L = [];
    L.push(`Site: Balter Brewing CO2 bulk vessel, ${set.cap} t capacity, deliveries of ${set.load} t arrive at 9 pm on the delivery date.`);
    const lastDel = C.past.length ? C.past[C.past.length - 1] : null;
    if (lastDel) { const rr = C.rows.find((r) => r.d === lastDel.d), lv = rr ? (rr.pm !== null ? rr.pm : rr.am) : null;
      L.push(`Most recent delivery: ${fmtD(lastDel.d)}, the gauge rose by about ${fT(lastDel.pts)}${lastDel.rec !== null ? ', and a confirmed figure of ' + lastDel.rec.toFixed(1) + ' t has been entered' : ' (not yet confirmed by the supplier)'}${lv !== null && lv !== undefined ? ', leaving the vessel at ' + fP(lv) + ' on the gauge' : ''}${lastDel.short ? '; that is less than a full ' + set.load + ' t load' : ''}.`); }
    L.push(`Latest vessel reading: ${fP(C.startLevel)} (${fT(C.startLevel)}), ${C.lastLabel}.`);
    L.push(`Levels that matter: comfort floor ${set.floor}%, production scale-back ${set.scale}%, production stops ${set.halt}%.`);
    if (p) {
      L.push(`Next delivery: ${fmtD(p.d)} at ${tAt(p.d)}, ${ldT(p.add)}${p.ordered ? ', ORDER ALREADY PLACED' + (p.order.placed ? ' on ' + fmtD(p.order.placed) : '') + ((p.order.eta || p.order.delayed) ? '; the truck did not arrive on ' + fmtD(p.order.was || p.order.date) + ' and is now expected on ' + fmtD(p.d) : '') :', NOT YET ORDERED, order by ' + fmtD(p.orderBy)}.`);
      L.push(`Expected level when it arrives: ${fP(p.before)} (${fT(p.before)}); after it: ${fP(p.after)}. In a heavy-use case the level on arrival could be as low as ${fP(Math.max(0, p.lowBefore), 0)}.`);
    } else L.push(`No delivery needed before ${fmtD(C.end)}.`);
    L.push(`Delivery size: ${set.load} t is ordered but trucks have recently delivered ${C.size.lo.toFixed(1)} to ${C.size.hi.toFixed(1)} t, typically ${C.size.med.toFixed(1)} t; the plan assumes ${C.expT.toFixed(1)} t per delivery.`);
    L.push(`Status line: ${ns.text}`);
    if (sim.planned.length > 1) L.push('Following loads: ' + sim.planned.slice(1).map((x) => `${fmtD(x.d)} (${x.ordered ? 'ordered' : 'order by ' + fmtD(x.orderBy)})`).join('; ') + '.');
    L.push(`Without any delivery: reaches ${set.floor}% on ${sim.floorDate ? fmtD(sim.floorDate) : 'not in the window'}, ${set.scale}% on ${sim.scaleDate ? fmtD(sim.scaleDate) : 'not in the window'}, ${set.halt}% on ${sim.haltDate ? fmtD(sim.haltDate) : 'not in the window'}.`);
    const n7 = sim.rows.slice(0, 7), avg = n7.length ? n7.reduce((a, r) => a + r.use, 0) / n7.length : 0;
    L.push(`Forecast use averages ${fT(avg)} per day over the next 7 days${C.act7 === null ? '' : '; measured use over the last week was ' + fT(C.act7) + ' per day'}. Typical daily forecast error is about ${fT(Math.max(0.6, C.model.sigma || C.model.loo || C.model.rmse))}.`);
    const evs = state.events.filter((e) => M.diffDays(e.d, TODAY) <= 14 && M.diffDays(e.d, TODAY) >= -14).map((e) => `${fmtD(e.d)}: ${e.text}`);
    if (evs.length) L.push('Recent site events: ' + evs.join('; ') + '.');
    if ((state.notes || '').trim()) L.push('Manager notes: ' + state.notes.trim().replace(/\s+/g, ' '));
    return L.join('\n');
  }

  function renderUpdateRow() {
    const when = state.boardUpdated ? new Date(state.boardUpdated.at).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : null;
    const status = C.lastBoard
      ? `Board covers <b>${fmtS(Object.keys(state.board).sort()[0])} → ${fmtD(C.lastBoard)}</b>; transfers planned to <b>${C.boardEnd ? fmtD(C.boardEnd) : 'none'}</b>.${when ? ' Last updated ' + when + '.' : ''}`
      : 'No board loaded yet.';
    return `<div class="updates">
      ${renderQuick()}
      <div class="panel drop" id="drop" tabindex="0" role="button" aria-label="Drop the Live Brewery Board spreadsheet here, or press Enter to choose a file">
        <span class="eyebrow">Update the plan</span>
        <div class="drop-title">Drop the latest Live Brewery Board here</div>
        <p class="muted" style="font-size:12.5px;margin:4px 0 0">or click to choose the .xlsx file. The forecast recalculates straight away.</p>
        <p class="drop-status" style="font-size:12px;margin:10px 0 0">${status}</p>
      </div>
    </div>`;
  }


  /* ---------- live "where are we right now" estimate ---------- */
  const DAY_START = 6, DAY_END = 17;                       // working-day draw runs ~6am–5pm
  const drawn = (h) => Math.min(1, Math.max(0, (h - DAY_START) / (DAY_END - DAY_START)));
  function nowHours() {
    const t = qs.get('time'); if (/^\d{1,2}:\d{2}$/.test(t || '')) { const [h, m] = t.split(':').map(Number); return h + m / 60; }
    const n = new Date(); return n.getHours() + n.getMinutes() / 60;
  }
  function liveEstimate() {
    if (!C || !C.model) return null;
    const today = C.q.rows.find((r) => r.d === TODAY), prev = C.q.rows.filter((r) => r.d < TODAY && (r.pm !== null || r.cur || r.am !== null)).pop();
    const h = nowHours();
    if (today && today.pm !== null) return { done: true, level: today.pm };
    const rec = C.recFor(TODAY), use = M.predictDay(C.model, rec).total;
    let anchor, anchorH, label;
    if (today && today.cur) { const [ch, cm] = today.cur.h.split(':').map(Number); anchor = today.cur.v; anchorH = ch + cm / 60; label = `live check ${today.cur.v}% at ${today.cur.h}`; }
    else if (today && today.am !== null) { anchor = today.am; anchorH = DAY_START; label = `this morning's ${today.am}%`; }
    else if (prev) {
      // latest reading of any kind (evening, live check or morning), less the forecast use since, plus any load ticked as delivered after it
      const dayUse = (d) => M.predictDay(C.model, C.recFor(d)).total;
      let lv, hh0, lab;
      if (prev.pm !== null) { lv = prev.pm; hh0 = 24; lab = `${fmtS(prev.d)} evening's ${prev.pm}%`; }
      else if (prev.cur) { const [ch, cm] = prev.cur.h.split(':').map(Number); lv = prev.cur.v; hh0 = ch + cm / 60; lab = `${fmtS(prev.d)} live check ${prev.cur.v}% at ${prev.cur.h}`; }
      else { lv = prev.am; hh0 = DAY_START; lab = `${fmtS(prev.d)} morning's ${prev.am}%`; }
      let gone = hh0 >= 24 ? 0 : (1 - drawn(hh0)) * dayUse(prev.d);
      for (let d = M.addDays(prev.d, 1); d < TODAY; d = M.addDays(d, 1)) gone += dayUse(d);
      const got = state.orders.filter((o) => o.arrived && o.arrivedOn && o.arrivedOn >= prev.d && o.arrivedOn <= TODAY && !(o.arrivedOn === prev.d && prev.pm !== null));
      const amt = (o) => (state.deliveryT[o.arrivedOn] > 0 ? +state.deliveryT[o.arrivedOn] : +o.t);
      const add = got.reduce((a, o) => a + amt(o) * 1000 / C.kgPt, 0);
      anchor = lv - gone + add; anchorH = DAY_START;
      label = `${lab}, less forecast use since${got.length ? ' and the ' + got.map((o) => amt(o).toFixed(1)).join(' + ') + ' t delivered' : ''}`;
    }
    else return null;
    const el = Math.max(0, drawn(h) - drawn(anchorH)), used = use * el;
    const sig = Math.max(0.6, C.model.sigma || C.model.loo || C.model.rmse || 1), band = Z * sig * Math.sqrt(Math.max(el, 0.02));
    const level = anchor - used;
    return { done: false, level, lo: level - band, hi: Math.min(100, level + band), use, used, el, h, label, rec };
  }
  function liveTileHTML() {
    const L = liveEstimate();
    if (!L) return '';
    if (L.done) return `<small>Right now</small><b>${fT(L.level)} <span>${fP(L.level)}</span></b><p>Day closed: evening reading is in.</p>`;
    const hh = Math.floor(L.h), mm = String(Math.round((L.h - hh) * 60) % 60).padStart(2, '0'), ap = hh >= 12 ? 'pm' : 'am', h12 = ((hh + 11) % 12) + 1;
    const rec = L.rec, bits = [rec[0] ? rec[0] + '×70HL' : '', rec[1] ? rec[1] + '×300HL' : '', rec[2] ? rec[2] + '×500HL' : '', rec[3] ? rec[3].toLocaleString('en-AU') + ' cartons' : '', rec[4] ? rec[4] + ' kegs' : ''].filter(Boolean).join(', ') || 'nothing on the board';
    const pct = Math.round(drawn(L.h) * 100);
    return `<small>Where we probably are · ${h12}:${mm} ${ap}</small><b>${fT(L.level)} <span>${fP(L.level)}</span></b>
      <p>Likely ${fP(Math.max(0, L.lo), 0)}–${fP(L.hi, 0)}. Today's board (${esc(bits)}) forecasts ${fT(L.use)} for the day; about ${pct}% of the day's draw is done (${fT(L.used)}), counted from ${esc(L.label)}.</p>`;
  }
  function todaySoFar() { const L = liveEstimate(); return L && !L.done ? `<b>${fT(L.used)}</b><small>so far (est.) · day in progress</small>` : '–'; }
  function updateLive() { const el = $('#liveTile'); if (el) el.innerHTML = liveTileHTML(); }
  setInterval(updateLive, 60000);

  /* ---------- hero ---------- */
  function vesselSVG(level) {
    const lv = Math.max(0, Math.min(100, level)), floor = S().floor;
    const yB = 214, yT = 40, h = yB - yT, yL = yB - lv / 100 * h, yF = yB - floor / 100 * h;
    const body = 'M30,74 Q30,28 80,28 Q130,28 130,74 L130,200 Q130,214 116,214 L44,214 Q30,214 30,200 Z';
    let bubbles = '';
    for (let i = 0; i < 9; i++) {
      const x = 42 + (i * 37) % 76, r = 2 + (i % 3), d = (i * 0.9).toFixed(1), y = yB - 6 - (i * 13) % 18;
      bubbles += `<circle class="vb" cx="${x}" cy="${y}" r="${r}" fill="#fff" fill-opacity=".7" style="animation-delay:${d}s;animation-duration:${4 + (i % 4)}s"/>`;
    }
    const ty = Math.min(Math.max(yL + 36, 120), 190, yF - 24);      // keep the level figure clear of the floor label
    const wave = `M30,${yL} q12,-5 25,0 t25,0 t25,0 t25,0 V${yL + 9} H30 Z`;
    return `<svg class="vessel" viewBox="0 0 160 250" role="img" aria-label="Vessel level ${fP(lv)}">
      <defs><clipPath id="vclip"><path d="${body}"/></clipPath></defs>
      <path d="${body}" fill="#fff"/>
      <g clip-path="url(#vclip)">
        <rect x="30" y="${yL}" width="100" height="${yB - yL + 4}" fill="#FFD637"/>
        <path d="${wave}" fill="#F1EB9C"/>
        ${bubbles}
        <line x1="30" x2="130" y1="${yF}" y2="${yF}" stroke="#000" stroke-width="1.5" stroke-dasharray="5 4"/>
      </g>
      <path d="${body}" fill="none" stroke="#000" stroke-width="2.5"/>
      <line x1="46" y1="214" x2="40" y2="232" stroke="#000" stroke-width="2.5" stroke-linecap="round"/>
      <line x1="114" y1="214" x2="120" y2="232" stroke="#000" stroke-width="2.5" stroke-linecap="round"/>
      <text x="80" y="${ty}" text-anchor="middle" font-size="26" font-weight="700">${lv.toFixed(0)}%</text>
      <text x="80" y="${ty + 17}" text-anchor="middle" font-size="12" font-weight="500">${fT(lv)}</text>
      <text x="125" y="${yF - 4}" text-anchor="end" font-size="9" font-weight="600" fill="#000">floor ${floor}%</text>
    </svg>`;
  }

  function renderHero() {
    const ns = nextStatus(), p = ns.p, sim = C.sim, set = S();
    const stale = M.diffDays(C.latest ? (C.latest.pm !== null ? C.latest.d : C.latest.d) : TODAY, TODAY);
    let banners = '';
    if (!C.q.rows.length) banners += `<div class="banner"><span><b>No readings yet.</b> Add the latest CO2 level in the Add a reading panel to start forecasting.</span></div>`;
    else if (stale >= 2) banners += `<div class="banner"><span><b>Latest reading is ${stale} days old (${esc(C.lastLabel)}).</b> The forecast runs from that reading — add recent levels for a tighter prediction.</span><a class="btn small" href="#quick">Add reading</a></div>`;
    if (!C.model.ok) banners += `<div class="banner"><span><b>Not enough clean readings to fit the model yet</b> (${C.model.n} usable days). Showing a plain average until more readings are added.</span></div>`;
    overdueOrders().forEach((o) => {
      const d = effDate(o), nx = M.addDays(TODAY, 1);
      banners += `<div class="banner bad"><span><b>The ${fmtD(d)} delivery (${(+o.t).toFixed(0)} t) hasn't shown on the gauge.</b> Did it arrive? If not, tell the plan when it's now expected${o.was ? ` (originally ${fmtD(o.was)})` : ''}.</span>
        <span class="ovbar"><input type="date" id="ov-${esc(o.id)}" value="${nx}" min="${TODAY}" aria-label="New delivery date"><button class="btn small teal" data-act="moveOrder" data-id="${esc(o.id)}">Didn't arrive — expect it then</button><input type="number" step="0.1" min="0" class="gt" id="gtb-${esc(o.id)}" placeholder="t received" aria-label="Tonnes received (leave blank for a full load)"><button class="btn small" data-act="arrivedOrder" data-id="${esc(o.id)}">It arrived</button></span></div>`;
    });
    if (sim.unresolved) banners += `<div class="banner bad"><span><b>Heads up:</b> the vessel gets close to the floor before a delivery can land (weekend or already too late). Consider an earlier or extra load.</span></div>`;

    let when, relTxt, list;
    if (p) {
      when = fmtD(p.d); relTxt = rel(p.d);
      const ordLine = p.ordered ? `<li><b>Order</b><span>Placed ${p.order.placed ? fmtD(p.order.placed) : ''} for ${fmtD(p.d)} at ${tAt(p.d)} <span class="muted">(${(+p.order.t).toFixed(0)} t${(p.order.eta || p.order.delayed) ? ' · delayed from ' + fmtD(p.order.was || p.order.date) : ''})</span></span></li>` : `<li><b>Order by</b><span>${fmtD(p.orderBy)} <span class="muted">(${plural(set.lead, 'day')} notice)</span></span></li>`;
      list = `
        ${ordLine}
        <li><b>Expected load</b><span>${ldT(p.add)} <span class="muted">${p.partial ? '— only part of the load fits' : p.ordered ? '— ' + (+p.order.t).toFixed(0) + ' t ordered' : '— a ' + set.load + ' t order'}; recent loads ${C.size.lo.toFixed(1)}–${C.size.hi.toFixed(1)} t</span></span></li>
        <li><b>Level on arrival (${tAt(p.d)})</b><span>${fP(p.before)} <span class="muted">(${fT(p.before)}) → ${fP(p.after)}</span></span></li>
        <li><b>Hits ${set.floor}% floor</b><span>${sim.floorDate ? fmtD(sim.floorDate) : 'not in window'}${sim.floorDateLo && sim.floorDateLo < sim.floorDate ? ` <span class="muted">(as early as ${fmtD(sim.floorDateLo)})</span>` : ''}</span></li>
        <li><b>Scale back (${set.scale}%) if none</b><span>${sim.scaleDate ? fmtD(sim.scaleDate) : 'not in window'}</span></li>
        <li><b>Production stops (${set.halt}%) if none</b><span>${sim.haltDate ? fmtD(sim.haltDate) : 'not in window'}</span></li>`;
    } else {
      when = 'None needed'; relTxt = `to ${fmtS(C.end)}`;
      list = `<li><b>Lowest level</b><span>${fP(Math.min(...sim.rows.map((r) => r.pre)))} before ${fmtD(C.end)}</span></li>`;
    }
    const gauge = vesselSVG(C.startLevel);
    const next7 = sim.rows.slice(0, 7); const avg7 = next7.length ? next7.reduce((s, r) => s + r.use, 0) / next7.length : 0;
    const err = Math.max(0.6, C.model.sigma || C.model.loo || C.model.rmse);
    return `${banners}
    <section class="sec" id="plan">
      <div class="sec-head"><div><span class="eyebrow">Delivery plan</span><h2>When do we need CO2?</h2>
        <p>Forecast from the latest vessel reading and the Live Brewery Board. Transfers and packaging set the daily draw; deliveries are kept to your accepted days.</p></div></div>
      <div class="hero">
        <div class="next st-${ns.st}">
          <span class="eyebrow">${p && p.ordered ? 'Next delivery · ordered' : 'Next delivery'}</span>
          <div class="when">${when}</div>
          <span class="rel">${relTxt}</span>
          <ul>${list}</ul>
          <div class="ask">${esc(ns.text)}</div>
          ${p && !p.ordered ? `<div style="margin-top:10px"><button class="btn small" data-act="logOrder" data-d="${p.d}">I've placed this order</button></div>` : ''}
        </div>
        <div class="panel gauge-panel">
          <div>${gauge}</div>
          <div class="tiles">
            <div class="tile t-orange" id="liveTile" style="grid-column:1 / -1">${liveTileHTML()}</div>
            <div class="tile t-gold"><small>Last reading</small><b>${fT(C.startLevel)} <span>${fP(C.startLevel)}</span></b><p>${esc(C.lastLabel)}</p></div>
            <div class="tile t-teal"><small>Forecast use / day</small><b>${fT(avg7)} <span>${fP(avg7)}</span></b><p>Average of the next 7 planned days</p></div>
            <div class="tile t-purple"><small>Actual use / day</small><b>${C.act7 === null ? '–' : fT(C.act7)} <span>${C.act7 === null ? '' : fP(C.act7)}</span></b><p>Measured over the last week</p></div>
            <div class="tile"><small>Typical miss</small><b>± ${fT(err)} <span>per day</span></b><p>Based on ${C.model.n} days of readings</p></div>
          </div>
        </div>
      </div>
      ${renderNotes()}
      ${renderUpdateRow()}
      ${renderSchedule()}
      ${renderOrders()}
    </section>`;
  }

  // editor shown when you click an ordered delivery in the schedule
  function orderEditor(o) {
    return `<div class="oed"><div class="oed-row"><input type="date" id="edD-${esc(o.id)}" value="${effDate(o)}" aria-label="Delivery date"><input type="time" id="edT-${esc(o.id)}" value="${timeOf(o)}" aria-label="Delivery time"></div>
      <div class="oed-row"><button class="btn small teal" data-act="saveOrderEdit" data-id="${esc(o.id)}">Save</button><button class="btn small" data-act="cancelOrderEdit">Cancel</button>${o.eta || o.time ? `<button class="btn small" data-act="resetOrderEdit" data-id="${esc(o.id)}" title="Back to ${fmtD(o.was || o.date)}, 9 pm">Undo change</button>` : ''}</div>
      <label class="oed-tbc"><input type="checkbox" id="edB-${esc(o.id)}"${o.tbc ? ' checked' : ''}> Date and time still to be confirmed (plan uses the date shown)</label>
      <small>Before noon counts as arriving ahead of that day's use; noon or later, after it.</small></div>`;
  }
  function renderSchedule() {
    const pl = C.sim.planned;
    const late = overdueOrders();
    const cell = (o, d, subtxt) => editOrder === o.id ? orderEditor(o) : `<button type="button" class="dlink" data-act="editOrder" data-id="${esc(o.id)}" title="Click to change the date or time"><b>${fmtD(d)}</b> <span class="pen">✎</span></button><small>${subtxt}</small>`;
    const lateRows = late.map((o) => `<tr class="late"><td>!</td><td class="sticky-col2">${cell(o, effDate(o), `${tLab(o)} · hasn't shown on the gauge${(o.eta || o.delayed) ? ' · delayed from ' + fmtD(o.was || o.date) : ''}`)}</td><td>Placed${o.placed ? ' ' + fmtS(o.placed) : ''}</td><td class="r num">–</td><td class="r num">–</td><td class="r num">${(+o.t).toFixed(1)} t</td><td><span class="chip st-bad"><i></i>Not arrived yet?</span> <button class="btn small" data-act="toggleDelayed" data-id="${esc(o.id)}">Mark delayed</button> <input type="number" step="0.1" min="0" class="gt" id="gt-${esc(o.id)}" placeholder="t received" aria-label="Tonnes received (leave blank for a full load)"><button class="btn small" data-act="arrivedOrder" data-id="${esc(o.id)}">It arrived</button></td></tr>`).join('');
    const doneRows = state.orders.filter((o) => o.arrived && o.arrivedOn && M.diffDays(TODAY, o.arrivedOn) <= 6).map((o) => `<tr class="done"><td>✓</td><td class="sticky-col2"><b>${fmtD(o.arrivedOn)}</b><small><input type="date" class="dvD" data-id="${esc(o.id)}" value="${o.arrivedOn}" aria-label="Date delivered"> <input type="time" class="dvM" data-id="${esc(o.id)}" value="${o.arrivedAt || ''}" aria-label="Time delivered"></small><small>Delivered${o.arrivedAt ? ' · ' + tLab({ time: o.arrivedAt }) : ''}${o.ordT ? ' · ' + (+o.t).toFixed(1) + ' of ' + (+o.ordT).toFixed(0) + ' t ordered' : ''}${effDate(o) !== o.arrivedOn ? ' · was due ' + fmtD(effDate(o)) : ''}</small></td><td>Placed${o.placed ? ' ' + fmtS(o.placed) : ''}</td><td class="r num">–</td><td class="r num">–</td><td class="r num dvcell"><div>Ordered <b>${(+(o.ordT || o.t)).toFixed(1)} t</b></div><div>${(() => { const g = gaugeNear(o.arrivedOn); return g ? 'Gauge ≈ <b>' + gaugeT(g).toFixed(1) + ' t</b>' : 'Gauge: no reading yet'; })()}</div><div>Confirmed <input type="number" class="dvO gt" step="0.1" min="0" data-id="${esc(o.id)}" value="${state.deliveryT[o.arrivedOn] > 0 ? (+state.deliveryT[o.arrivedOn]).toFixed(1) : ''}" placeholder="t" aria-label="Supplier-confirmed tonnes"> t</div></td><td><span class="chip st-ok"><i></i>Delivered</span> <button class="btn small" data-act="undoArrived" data-id="${esc(o.id)}">Undo</button></td></tr>`).join('');
    const tick = (o) => `<span class="ovbar"><input type="number" step="0.1" min="0" class="gt" id="gt-${esc(o.id)}" placeholder="t received" aria-label="Tonnes received (blank = full load)"><button class="btn small" data-act="arrivedOrder" data-id="${esc(o.id)}" title="Tick when the truck has been and gone, even if it came early">✓ Delivered</button><button class="btn small${o.delayed ? ' on' : ''}" data-act="toggleDelayed" data-id="${esc(o.id)}" title="Toggle: the truck didn't come when expected">${o.delayed ? '↺ Delayed — undo' : 'Mark delayed'}</button></span>`;
    const rows = doneRows + lateRows + pl.map((x, i) => {
      const left = M.diffDays(TODAY, x.orderBy);
      const chip = x.ordered ? `<span class="chip st-ok"><i></i>Ordered</span>${x.order.delayed ? ' <span class="chip st-bad"><i></i>Delayed</span>' : ''}${x.order.tbc ? ' <span class="chip st-watch"><i></i>Date TBC</span>' : ''}${x.before < S().floor ? ' <span class="chip st-watch"><i></i>Low on arrival</span>' : ''}${tick(x.order)}` : x.tooLate ? '<span class="chip st-risk"><i></i>Needed before your order lands</span>' : left < 0 ? '<span class="chip st-risk"><i></i>Overdue</span>' : left === 0 ? '<span class="chip st-order"><i></i>Order today</span>' : left <= 2 ? '<span class="chip st-watch"><i></i>Soon</span>' : '<span class="chip st-ok"><i></i>On track</span>';
      const first = x.ordered ? cell(x.order, x.d, `${rel(x.d)} · ${tLab(x.order)}${(x.order.eta || x.order.delayed) ? ' · delayed from ' + fmtD(x.order.was || x.order.date) : ''}`) : `<b>${fmtD(x.d)}</b><small>${rel(x.d)}</small>`;
      return `<tr><td>${i + 1}</td><td class="sticky-col2">${first}</td><td>${x.ordered ? 'Placed' + (x.order.placed ? ' ' + fmtS(x.order.placed) : '') : fmtD(x.orderBy)}</td><td class="r num">${fP(x.before)}<small>${fT(x.before)}</small></td><td class="r num">${fP(x.after)}<small>${fT(x.after)}</small></td><td class="r num">${ldT(x.add)}${x.partial ? '<small>part load</small>' : ''}</td><td>${chip}</td></tr>`;
    }).join('');
    const any = pl.length || late.length || doneRows;
    return `<div class="panel" style="margin-top:14px" id="schedule">
      <div class="pad" style="padding-bottom:6px"><b>Delivery schedule to ${fmtD(C.end)}</b> <span class="muted" style="font-size:12px">· click an ordered delivery to change its date or time · tick ✓ Delivered when it has arrived, even if early</span></div>
      <div class="note" style="padding:0 18px 8px"><b>Ordered</b> = what was booked · <b>Gauge</b> = what the level rise suggests arrived (an estimate) · <b>Confirmed</b> = the figure you enter once the supplier confirms it. Until then the gauge figure is used.</div>
      ${any ? `<div class="tbl-wrap"><table><thead><tr><th>#</th><th>Deliver on</th><th>Order by</th><th class="r">Level before</th><th class="r">Level after</th><th class="r">Load</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="pad muted" style="font-size:13px">No deliveries needed before ${fmtD(C.end)} — the vessel stays above the ${S().floor}% floor.</div>`}
      <div class="note" style="padding-top:10px">Where the board has no transfers entered yet (${C.boardEnd && C.lastBoard > C.boardEnd ? 'after ' + fmtS(C.boardEnd) : 'beyond the last planned week'}) the forecast stops, because transfers are the biggest swing in daily use.</div>
    </div>`;
  }


  /* ---------- orders ---------- */
  function renderOrders() {
    const set = S();
    const arr = effDate;
    const list = state.orders.slice().sort((a, b) => (arr(a) < arr(b) ? 1 : -1)).map((o) => {
      const gone = arr(o) < C.startDate;
      const late = overdueOrders().includes(o);
      return `<tr class="${gone && !late ? 'hist' : ''}"><td class="sticky-col">${fmtD(arr(o))}${(o.eta || o.delayed) ? `<small>delayed from ${fmtD(o.was || o.date)}</small>` : ''}</td><td>${tLab(o)}</td><td class="r num">${(+o.t).toFixed(1)} t</td><td>${o.placed ? fmtD(o.placed) : ''}</td><td>${esc(o.note || '')}</td><td>${o.arrived ? '<span class="chip st-ok"><i></i>Delivered' + (o.arrivedOn ? ' ' + fmtS(o.arrivedOn) : '') + '</span>' : late ? '<span class="chip st-bad"><i></i>Not arrived yet?</span>' : gone ? '<span class="chip plain"><i></i>' + (o.arrived ? 'Arrived' : 'Should have arrived') + '</span>' : '<span class="chip st-ok"><i></i>Counted in forecast</span>'}</td><td class="r"><button class="btn small x" data-act="delOrder" data-id="${esc(o.id)}" aria-label="Delete order">×</button></td></tr>`;
    }).join('');
    return `<div class="panel" style="margin-top:14px" id="orders">
      <div class="pad" style="padding-bottom:6px"><b>Orders placed with Supagas</b> <span class="muted" style="font-size:12px">· a logged order is treated as arriving; the forecast then plans the load after it</span></div>
      <div class="pad" style="padding-top:6px"><div class="form-row">
        <label class="fld"><span>Delivery date</span><input type="date" id="orDate"></label>
        <label class="fld" style="min-width:90px"><span>Quantity (t)</span><input type="number" id="orT" step="0.1" min="1" value="${set.load}"></label>
        <label class="fld"><span>Order placed</span><input type="date" id="orPlaced" value="${TODAY}"></label>
        <label class="fld" style="flex:1;min-width:150px"><span>Note (optional)</span><input type="text" id="orNote" placeholder="PO / confirmation no."></label>
        <button class="btn teal" data-act="addOrder">Log order</button></div></div>
      ${list ? `<div class="tbl-wrap"><table><thead><tr><th>Delivery date</th><th>Arrival</th><th class="r">Quantity</th><th>Placed</th><th>Note</th><th>Status</th><th></th></tr></thead><tbody>${list}</tbody></table></div>` : '<div class="note" style="padding-top:0">No orders logged yet.</div>'}
    </div>`;
  }

  /* ---------- level chart ---------- */
  let tips = {};
  let chartBack = 28, planBack = 7;       // how far back (days) the chart and the plan table reach; 0 in planBack = hidden, 9999 = everything
  const bt = { key: '', cache: {} };
  // what the model would have predicted for a past day using only the readings available before it
  function predictedAtTime(o) {
    const key = (state.updated || 0) + '|' + C.q.obs.length + '|' + JSON.stringify(state.overrides).length;
    if (bt.key !== key) { bt.key = key; bt.cache = {}; }
    const ck = o.d; if (ck in bt.cache) return bt.cache[ck];
    const train = C.q.obs.filter((x) => x.d < o.days[0]);
    let v = null;
    if (train.length >= 12) { const m = M.fit(train); if (m.ok) v = o.days.reduce((a, d) => a + M.predictDay(m, C.recFor(d)).total, 0) / o.days.length; }
    return (bt.cache[ck] = v);
  }
  function levelChart() {
    const W = 960, H = 380, L = 46, R = 20, T = 20, B = 38;
    const first0 = chartBack ? M.addDays(C.startDate, -chartBack) : '0000-00-00', hist = C.q.rows.filter((r) => r.d >= first0), first = hist.length ? hist[0].d : C.startDate, last = C.end;
    const t0 = M.parse(first), t1 = M.parse(last) + 864e5;
    const x = (d, f) => L + ((M.parse(d) + f * 864e5) - t0) / (t1 - t0) * (W - L - R);
    const y = (v) => T + (1 - Math.max(0, Math.min(100, v)) / 100) * (H - T - B);
    const FA = 0.27, FP = 0.72;
    let g = '';
    // weekend wash + x labels
    const nDays = M.diffDays(first, last) + 1, step = nDays > 45 ? 7 : nDays > 24 ? 4 : 2;
    M.range(first, last).forEach((d, i) => {
      if ([0, 6].includes(M.dow(d))) g += `<rect x="${x(d, 0)}" y="${T}" width="${x(d, 1) - x(d, 0)}" height="${H - T - B}" fill="#FAFAF7"/>`;
      if (i % step === 0 || M.dow(d) === 1 && step > 2 && false) g += `<text class="ax" x="${x(d, 0.5)}" y="${H - 16}" text-anchor="middle">${fmtS(d)}</text><text class="ax" x="${x(d, 0.5)}" y="${H - 4}" text-anchor="middle">${DOW[M.dow(d)]}</text>`;
    });
    [0, 25, 50, 75, 100].forEach((v) => {
      g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#E7E5DE" stroke-width="1"/><text class="ax" x="${L - 7}" y="${y(v) + 3.5}" text-anchor="end">${v}%</text>`;
    });
    g += `<text class="ax" x="${L - 7}" y="${T - 7}" text-anchor="end">${(S().cap).toFixed(0)} t</text>`;
    // floor
    g += `<line x1="${L}" x2="${W - R}" y1="${y(S().floor)}" y2="${y(S().floor)}" stroke="#000" stroke-width="1.4" stroke-dasharray="6 5"/><text class="lbl" x="${W - R - 4}" y="${y(S().floor) - 6}" text-anchor="end">Reorder floor ${S().floor}%</text>`;
    g += `<line x1="${L}" x2="${W - R}" y1="${y(S().scale)}" y2="${y(S().scale)}" stroke="#E0782A" stroke-width="1.4" stroke-dasharray="2 4"/><text class="lbl" x="${W - R - 4}" y="${y(S().scale) - 5}" text-anchor="end" fill="#E0782A">Scale back ${S().scale}%</text>`;
    g += `<line x1="${L}" x2="${W - R}" y1="${y(S().halt)}" y2="${y(S().halt)}" stroke="#C0392B" stroke-width="1.6"/><text class="lbl" x="${W - R - 4}" y="${y(S().halt) - 5}" text-anchor="end" fill="#C0392B">Production stops ${S().halt}%</text>`;
    // band
    const sim = C.sim;
    if (sim.rows.length) {
      const up = [`${x(C.startDate, FA)},${y(C.startLevel)}`], lo = [];
      sim.rows.forEach((r) => { up.push(`${x(r.d, FP)},${y(r.hi)}`); lo.unshift(`${x(r.d, FP)},${y(r.lo)}`); if (r.add) { up.push(`${x(r.d, 0.93)},${y(r.hiE)}`); lo.unshift(`${x(r.d, 0.93)},${y(r.loE)}`); } });
      lo.push(`${x(C.startDate, FA)},${y(C.startLevel)}`);
      g += `<polygon points="${up.concat(lo).join(' ')}" fill="#99D6EA" fill-opacity=".45"/>`;
    }
    // history line + dots
    const hp = [];
    hist.forEach((r) => { if (r.am !== null) hp.push([x(r.d, FA), y(r.am), r.d, 'AM', r.am]); if (r.pm !== null) hp.push([x(r.d, FP), y(r.pm), r.d, 'PM', r.pm]); });
    const liveCur = C.latest && C.latest.cur && C.latest.pm === null ? C.latest : null;
    if (liveCur) { const h = +liveCur.cur.h.split(':')[0] + +liveCur.cur.h.split(':')[1] / 60; hp.push([x(liveCur.d, Math.min(FP, Math.max(FA, FA + (h - 6.5) / 10.75 * (FP - FA)))), y(liveCur.cur.v), liveCur.d, 'NOW', liveCur.cur.v]); }
    if (hp.length) g += `<polyline points="${hp.map((p) => p[0] + ',' + p[1]).join(' ')}" fill="none" stroke="#000" stroke-width="2.2" stroke-linejoin="round"/>`;
    hp.forEach((p) => (g += `<circle cx="${p[0]}" cy="${p[1]}" r="2.8" fill="#fff" stroke="#000" stroke-width="1.6"/>`));
    // forecast line
    const fp = [];
    if (hp.length && C.latest && (C.latest.pm !== null || liveCur)) fp.push(hp[hp.length - 1].slice(0, 2));
    sim.rows.forEach((r, i) => { if (!(i === 0 && liveCur)) fp.push([x(r.d, FA), y(r.s)]); fp.push([x(r.d, FP), y(r.pre)]); if (r.add) fp.push([x(r.d, 0.93), y(r.e)]); });
    if (fp.length) g += `<polyline points="${fp.map((p) => p[0] + ',' + p[1]).join(' ')}" fill="none" stroke="#7566A0" stroke-width="2.6" stroke-dasharray="7 5" stroke-linejoin="round"/>`;
    // deliveries received
    C.past.forEach((dv) => {
      const r = hist.find((h) => h.d === dv.d); if (!r) return;
      const v = r.am !== null ? r.am : r.pm, fr = r.am !== null ? FA : FP, cx = x(dv.d, fr), cy = y(v);
      g += `<path d="M${cx},${cy - 11} l7,12 h-14 z" fill="#47D7AC" stroke="#000" stroke-width="1.3"/>`;
    });
    // planned deliveries
    sim.planned.forEach((p) => {
      const cx = x(p.d, 0.93), cy = y(p.after);
      g += `<path d="M${cx},${cy - 9} l8,9 -8,9 -8,-9 z" fill="${p.ordered ? '#7566A0' : '#FDAA63'}" stroke="#000" stroke-width="1.5"/>`;
      const anchor = cx > W - 140 ? 'end' : 'start';
      g += `<text class="lbl" x="${cx + (anchor === 'end' ? -12 : 12)}" y="${cy - 12}" text-anchor="${anchor}">${p.ordered ? 'Ordered' : 'Deliver'} ${fmtD(p.d)}</text>`;
    });
    // today
    if (TODAY >= first && TODAY <= last) g += `<line x1="${x(TODAY, 0.5)}" x2="${x(TODAY, 0.5)}" y1="${T}" y2="${H - B}" stroke="#000" stroke-width="1"/><text class="lbl" x="${x(TODAY, 0.5) + 5}" y="${T + 9}">Today</text>`;
    // tooltips
    tips = {};
    hist.forEach((r) => { tips[r.d] = `<b>${fmtD(r.d)}</b><br>${r.cur && r.pm === null ? 'Now (' + r.cur.h + ') ' + fP(r.cur.v) + ' (' + fT(r.cur.v) + ')<br>' : ''}${r.am !== null ? 'Morning ' + fP(r.am) + ' (' + fT(r.am) + ')<br>' : ''}${r.pm !== null ? 'Evening ' + fP(r.pm) + ' (' + fT(r.pm) + ')' : ''}`; });
    C.past.forEach((dv) => { tips[dv.d] = (tips[dv.d] || '') + `<br><span style="color:#47D7AC">▲ Delivery received ≈ ${dv.t.toFixed(1)} t (${dv.rec !== null ? 'confirmed' : 'gauge est.'})</span>`; });
    sim.rows.forEach((r) => { tips[r.d] = `<b>${fmtD(r.d)}</b> · forecast<br>Use ${fT(r.use)} (${fP(r.use)})<br>Start ${fP(r.s)} → end ${fP(r.pre)} (${fT(r.pre)})${r.add ? '<br><span style="color:#FDAA63">◆ ' + tAt(r.d) + ' delivery +' + ldT(r.add) + ' → ' + fP(r.e) + '</span>' : ''}<br><span style="opacity:.7">90% range at end ${fP(r.lo, 0)}–${fP(r.hi, 0)}</span>`; });
    const plotX = [x(first, 0), x(last, 1)];
    g += `<rect id="lvlHit" x="${plotX[0]}" y="${T}" width="${plotX[1] - plotX[0]}" height="${H - T - B}" fill="transparent"/>`;
    const svg = `<svg class="chart" id="lvlChart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Vessel level history and forecast" data-first="${first}" data-last="${last}" data-l="${L}" data-r="${R}" data-w="${W}">${g}</svg>`;
    return svg;
  }

  function renderForecast() {
    const set = S();
    const rowsHtml = C.sim.rows.map((r, i) => {
      const d = r.d, rec = C.days[i].rec, base = state.board[d] || [0, 0, 0, 0, 0], ov = state.overrides[d] || [];
      const cells = [0, 1, 2, 3, 4].map((k) => {
        const isOv = ov[k] !== null && ov[k] !== undefined && ov[k] !== base[k];
        return `<td class="r"><input type="number" class="plan${isOv ? ' ov' : ''}" min="0" step="${k === 3 ? 50 : 1}" value="${rec[k]}" data-d="${d}" data-k="${k}" aria-label="${M.FEATURES[k].label} on ${fmtD(d)}"></td>`;
      }).join('');
      const wk = [0, 6].includes(M.dow(d));
      const notes = [];
      if (i === 0 && C.frac0 < 1) notes.push('<span class="chip info"><i></i>Rest of today</span>');
      if (r.add) notes.push(`<span class="chip st-ok"><i></i>Delivery +${ldT(r.add)}</span>`);
      if (r.pre < set.floor) notes.push('<span class="chip st-order"><i></i>Below floor</span>');
      if (r.pre < 0) notes.push('<span class="chip st-risk"><i></i>Empty</span>');
      return `<tr class="${r.add ? 'dlv' : wk ? 'wk' : ''}${r.pre < set.floor ? ' low' : ''}"><td class="sticky-col">${fmtD(d)}</td>${cells}<td class="r num"><b>${fT(r.use)}</b><small>${fP(r.use)}</small></td><td class="r num muted">${i === 0 && d === TODAY ? todaySoFar() : '–'}</td><td class="r num">${fP(r.s)} → <b>${fP(r.pre)}</b><small>${fT(r.pre)} left${r.add ? ' · ' + fP(r.e) + ' after ' + tAt(d) + ' load' : ''}</small></td><td>${notes.join(' ')}</td></tr>`;
    }).join('');
    // past days: what was predicted at the time vs what actually happened
    const actualOn = {}; C.hist.forEach((o) => o.days.forEach((d) => { actualOn[d] = { a: o.use / o.n, n: o.n, o }; }));
    const rdOn = {}; C.q.rows.forEach((r) => { rdOn[r.d] = r; });
    const delOn = {}; C.past.forEach((x) => { delOn[x.d] = x; });
    const pastDays = planBack ? M.range(planBack >= 9999 ? (C.q.rows[0] ? C.q.rows[0].d : C.startDate) : M.addDays(C.startDate, -planBack), M.addDays(C.startDate, -1)) : [];
    const pastHtml = pastDays.map((d) => {
      const rec = C.recFor(d), a = actualOn[d], rd = rdOn[d], dv = delOn[d], ev = state.events.filter((e) => e.d === d);
      const pr = a ? predictedAtTime(a.o) : null;
      const wk = [0, 6].includes(M.dow(d));
      const diff = a && pr !== null ? a.a - pr : null;
      const lv = rd ? `${rd.am !== null ? fP(rd.am) : '–'} → <b>${rd.pm !== null ? fP(rd.pm) : '–'}</b>` : '–';
      const notes = [];
      if (dv) notes.push(dvChip(dv));
      if (a && a.n > 1) notes.push(`<span class="chip plain"><i></i>avg of ${a.n} days</span>`);
      ev.forEach((e) => notes.push(`<span class="chip st-watch" title="${esc(e.text)}"><i></i>${esc(e.text.length > 28 ? e.text.slice(0, 26) + '…' : e.text)}</span>`));
      const bigMiss = diff !== null && Math.abs(diff) > 1.5;
      return `<tr class="past${wk ? ' wk' : ''}"><td class="sticky-col">${fmtD(d)}</td>${rec.map((v, k) => `<td class="r num muted">${k === 3 ? (v ? v.toLocaleString('en-AU') : '–') : v || '–'}</td>`).join('')}<td class="r num">${pr === null ? '–' : `${fT(pr)}<small>${fP(pr)} · as predicted then</small>`}</td><td class="r num">${a ? `<b>${fT(a.a)}</b><small>${fP(a.a)}${diff === null ? '' : ' · <span style="' + (bigMiss ? 'font-weight:700;color:#000' : '') + '">' + (diff > 0 ? '+' : '−') + fT(Math.abs(diff)) + (diff > 0 ? ' over' : ' under') + '</span>'}</small>` : '–'}</td><td class="r num">${lv}</td><td>${notes.join(' ')}</td></tr>`;
    }).join('');
    const todayRow = pastHtml ? `<tr class="today-sep"><td colspan="10">▼ From here: forecast</td></tr>` : '';
    const nOv = Object.keys(state.overrides).filter((d) => (state.overrides[d] || []).some((v) => v !== null && v !== undefined)).length;
    return `<section class="sec" id="forecast">
      <div class="sec-head"><div><span class="eyebrow">Forecast</span><h2>Vessel level, day by day</h2>
        <p>Black line = readings, purple dashed = forecast with its 90% range (blue). Change any number in the table below to test a what-if; it recalculates straight away.</p></div></div>
      <div class="panel">
        <div class="pad" style="display:flex;gap:8px;align-items:center;justify-content:flex-end;padding-bottom:0"><span class="muted" style="font-size:12px">Show past:</span><div class="segs">${[[14, '2 wks'], [28, '4 wks'], [56, '8 wks'], [0, 'All']].map(([v, l]) => `<button type="button" class="seg${chartBack === v ? ' on' : ''}" data-act="chartBack" data-v="${v}">${l}</button>`).join('')}</div></div>
        <div class="chart-wrap" id="lvlWrap">${levelChart()}<div class="tip" id="tip"></div></div>
        <div class="legend"><span><i class="line"></i>Readings</span><span><i class="dash" style="border-top-color:#7566A0"></i>Forecast</span><span><i style="background:#99D6EA"></i>90% range</span><span><i style="background:#7566A0"></i>Ordered</span><span><i style="background:#FDAA63"></i>Suggested delivery</span><span><i style="background:#47D7AC"></i>Delivery received</span><span><i class="dash"></i>Reorder floor</span><span><i style="background:#E0782A"></i>Scale back 10%</span><span><i style="background:#C0392B"></i>Stop 5%</span></div>
      </div>
      <div class="panel" style="margin-top:14px">
        <div class="pad" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:space-between"><div><b>Plan &amp; predicted use</b> <span class="muted" style="font-size:12px">· transfers counted per tank, cartons and kegs from the board</span></div>
          <div class="row"><span class="muted" style="font-size:12px">Show past days:</span><div class="segs">${[[0, 'Hide'], [7, '1 wk'], [14, '2 wks'], [28, '4 wks'], [9999, 'All']].map(([v, l]) => `<button type="button" class="seg${planBack === v ? ' on' : ''}" data-act="planBack" data-v="${v}">${l}</button>`).join('')}</div>
          ${nOv ? `<button class="btn small" data-act="resetOv">Reset ${plural(nOv, 'changed day')}</button>` : ''}</div></div>
        <div class="tbl-wrap" id="planWrap" style="${planBack ? 'max-height:560px;overflow:auto' : ''}"><table class="sticky-head"><thead><tr><th>Date</th><th class="r">70HL</th><th class="r">300HL</th><th class="r">500HL</th><th class="r">Cartons</th><th class="r">Kegs</th><th class="r">Predicted use</th><th class="r">Actual use</th><th class="r">Level start → end</th><th></th></tr></thead><tbody>${pastHtml}${todayRow}${rowsHtml}</tbody></table></div>
        <div class="note" style="padding-top:10px">Orange boxes are your what-if changes. Weekends are shaded. Level is shown as % of the ${set.cap} t vessel.</div>
      </div>
    </section>`;
  }

  /* ---------- drivers ---------- */
  function driversChart() {
    const W = 960, H = 330, L = 46, R = 20, T = 18, B = 38;
    const first = M.addDays(C.startDate, -28), last = C.end;
    const days = M.range(first, last), n = days.length, bw = (W - L - R) / n;
    const actual = {}; C.hist.forEach((o) => o.days.forEach((d) => (actual[d] = o.use / o.n)));
    const parts = (d) => {
      const rec = C.recFor(d), pd = M.predictDay(C.model, rec), p = pd.parts;
      return { base: p.base, tr: p.t70 + p.t300 + p.t500, ca: p.cartons, ke: p.kegs, total: pd.total };
    };
    let maxV = 12; days.forEach((d) => { maxV = Math.max(maxV, parts(d).total + 0.5, actual[d] || 0); });
    maxV = Math.ceil(maxV / 2) * 2;
    const y = (v) => T + (1 - v / maxV) * (H - T - B);
    let g = '';
    for (let v = 0; v <= maxV; v += 2) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#E7E5DE"/><text class="ax" x="${L - 7}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`;
    g += `<text class="ax" x="${L - 7}" y="${T - 6}" text-anchor="end">% / day</text>`;
    const col = { base: '#99D6EA', tr: '#7566A0', ca: '#47D7AC', ke: '#FDAA63' };
    days.forEach((d, i) => {
      const x0 = L + i * bw + bw * 0.14, w = bw * 0.72, p = parts(d); let acc = 0;
      ['base', 'tr', 'ca', 'ke'].forEach((k) => { const h = (p[k] / maxV) * (H - T - B); g += `<rect x="${x0}" y="${y(acc + p[k])}" width="${w}" height="${h}" fill="${col[k]}"${[0, 6].includes(M.dow(d)) ? ' fill-opacity=".8"' : ''}/>`; acc += p[k]; });
      if (i % (n > 45 ? 7 : n > 24 ? 4 : 2) === 0) g += `<text class="ax" x="${x0 + w / 2}" y="${H - 16}" text-anchor="middle">${fmtS(d)}</text><text class="ax" x="${x0 + w / 2}" y="${H - 4}" text-anchor="middle">${DOW[M.dow(d)]}</text>`;
      if (actual[d] !== undefined) g += `<circle cx="${x0 + w / 2}" cy="${y(actual[d])}" r="4.2" fill="#000" stroke="#fff" stroke-width="1.5"/>`;
    });
    const ti = days.indexOf(TODAY);
    if (ti >= 0) g += `<line x1="${L + ti * bw + bw / 2}" x2="${L + ti * bw + bw / 2}" y1="${T}" y2="${H - B}" stroke="#000"/><text class="lbl" x="${L + ti * bw + bw / 2 + 5}" y="${T + 9}">Today</text>`;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Predicted daily CO2 use by driver, with measured use">${g}</svg>`;
  }

  function renderDrivers() {
    const m = C.model, set = S(), unit = (k) => M.FEATURES[k];
    const effText = (k) => {
      const c = m.coef[k];
      if (!m.ok) return '';
      if (c < 0.02) return 'No measurable effect in the readings so far';
      const per = unit(k).unit;
      return `<b>+${c.toFixed(2)} pts</b> (${(c * set.cap / 100).toFixed(2)} t) ${per}`;
    };
    const drv = M.FEATURES.map((f, k) => {
      const r = m.ok ? m.corr[k] : 0;
      return `<div class="driver"><div class="nm">${f.label}<small>correlation with daily use</small></div>
        <div style="display:flex;gap:10px;align-items:center"><div class="rbar${r < 0 ? ' neg' : ''}" style="flex:1"><span style="width:${Math.min(100, Math.abs(r) * 100).toFixed(0)}%"></span></div><span class="num" style="font-size:12px;width:46px;text-align:right">r = ${r.toFixed(2)}</span></div>
        <div class="eff">${effText(k)}</div></div>`;
    }).join('');
    const strong = M.FEATURES.filter((f, k) => m.ok && m.corr[k] >= 0.25 && m.coef[k] > 0.02).map((f) => f.label.toLowerCase());
    const weak = M.FEATURES.filter((f, k) => m.ok && !(m.corr[k] >= 0.25 && m.coef[k] > 0.02)).map((f) => f.label.toLowerCase());
    const histRows = C.hist.slice().reverse().map((o) => {
      const d = o.use / o.n, p = o.pred / o.n, diff = d - p;
      return `<tr><td>${o.n > 1 ? fmtS(o.days[0]) + ' – ' + fmtS(o.d) : fmtD(o.d)}</td><td class="r num">${o.x.slice(0, 3).map((v) => v).join(' / ')}</td><td class="r num">${(o.x[3]).toFixed(1)}k</td><td class="r num">${Math.round(o.x[4] * 100)}</td><td class="r num">${d.toFixed(1)}</td><td class="r num">${p.toFixed(1)}</td><td class="r num" style="color:${Math.abs(diff) > 1.5 ? '#000' : 'var(--muted)'};font-weight:${Math.abs(diff) > 1.5 ? 700 : 400}">${diff > 0 ? '+' : ''}${diff.toFixed(1)}</td></tr>`;
    }).join('');
    return `<section class="sec" id="drivers">
      <div class="sec-head"><div><span class="eyebrow">The model</span><h2>What drives CO2 usage</h2>
        <p>Each day's measured draw (evening-to-evening) is matched to what the board shows for that day. The model learns how much each activity adds, on top of a base load.</p></div></div>
      <div class="drv">
        <div class="panel pad">
          <div style="margin-bottom:6px"><b>Daily use vs. board activity</b></div>
          ${drv}
          <div class="driver"><div class="nm">Base load<small>no transfers or packing</small></div><div class="eff" style="grid-column:2"><b>${m.base.toFixed(1)} pts/day</b> (${(m.base * set.cap / 100).toFixed(1)} t) — brite CIPs, tank purging, carbonation and anything else the board doesn't show</div></div>
        </div>
        <div class="panel">
          <div class="kpis" style="grid-template-columns:repeat(2,minmax(0,1fr))">
            <div class="kpi"><small>Fit (R²)</small><b>${m.ok ? m.r2.toFixed(2) : '–'}</b><p>Share of day-to-day swing explained by the board</p></div>
            <div class="kpi"><small>Typical miss</small><b>± ${m.ok ? m.sigma.toFixed(1) : '–'} pts</b><p>≈ ${m.ok ? (m.sigma * set.cap / 100).toFixed(1) : '–'} t a day, tested on days the model hadn't seen</p></div>
            <div class="kpi"><small>Days used</small><b>${m.n}</b><p>Observation periods with a clean reading at each end</p></div>
            <div class="kpi"><small>Average draw</small><b>${m.ok ? fT(m.perDayMean) : '–'}</b><p>${m.ok ? fP(m.perDayMean) + ' of the vessel per day' : ''}</p></div>
          </div>
          <div class="note" style="padding-top:0"><b>Reading this honestly:</b> ${strong.length ? strong.join(', ') + (strong.length > 1 ? ' are' : ' is') + ' the clearest signal' + (strong.length > 1 ? 's' : '') + '.' : 'No single driver stands out yet.'} ${weak.length ? weak.join(' and ') + ' show' + (weak.length > 1 ? '' : 's') + ' little effect so far — too small or too irregular to separate out.' : ''} Brite CIPs are not on the board, so they sit in the base load and are the main source of the ± above. A CO2 leak at the DAW Plant, likely running since at least February, was fixed on 30 Oct (size unknown, probably small). It has been in every reading used here, so it sits inside the base load; from 30 Oct actual use may run slightly under the prediction, and the base load will settle lower as new days come in. Fitted on ${m.n} periods since ${C.hist.length ? fmtS(C.hist[0].days[0]) : '–'}; a few odd days are down-weighted automatically and listed under Data checks.</div>
        </div>
      </div>
      <div class="panel" style="margin-top:14px">
        <div class="pad" style="padding-bottom:0"><b>Predicted daily use, by driver</b> <span class="muted" style="font-size:12px">· black dots are measured use</span></div>
        <div class="chart-wrap">${driversChart()}</div>
        <div class="legend"><span><i style="background:#99D6EA"></i>Base load</span><span><i style="background:#7566A0"></i>Transfers</span><span><i style="background:#47D7AC"></i>Packaging (cartons)</span><span><i style="background:#FDAA63"></i>Kegs</span><span><i class="dot"></i>Measured</span></div>
      </div>
      <details class="panel" style="margin-top:14px"><summary>Measured vs. predicted, day by day <small>${C.hist.length} periods</small></summary>
        <div class="tbl-wrap"><table><thead><tr><th>Date</th><th class="r">Transfers 70/300/500</th><th class="r">Cartons</th><th class="r">Kegs</th><th class="r">Measured pts/day</th><th class="r">Predicted</th><th class="r">Diff</th></tr></thead><tbody>${histRows}</tbody></table></div></details>
    </section>`;
  }


  /* ---------- invoices vs gauge ---------- */
  const RATE_RISE_OCT = 0.075;                       // Supagas notice: bulk liquids +7.5% from 1 Oct 2026
  function matchInvoices() {
    const set = S(), kgPt = set.cap * 10, rows = C.q.rows, R = {};
    rows.forEach((r) => (R[r.d] = r));
    const firstR = rows.length ? rows[0].d : null;
    const useSum = (a, b) => { let t = 0; for (let d = a; d <= b; d = M.addDays(d, 1)) t += M.predictDay(C.model, C.recFor(d)).total; return t; };
    const pmOnly = (d) => (R[d] && R[d].pm !== null ? R[d].pm : null);
    const endAny = (d) => (pmOnly(d) !== null ? pmOnly(d) : (R[M.addDays(d, 1)] && R[M.addDays(d, 1)].am !== null ? R[M.addDays(d, 1)].am : null));
    const list = state.invoices.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.docket < b.docket ? -1 : 1));
    const out = list.map((inv) => {
      const o = { ...inv, rate: inv.kg ? inv.ex / inv.kg : 0, pts: null, gaugeKg: null, diff: null, status: 'nodata', note: '', gdate: null, S: null };
      if (inv.kg < 1000) { o.status = 'tiny'; o.note = `Only ${inv.kg} kg — looks keyed in tonnes. Likely a duplicate of the real load on this date.`; return o; }
      if (!firstR || inv.date <= firstR) return o;
      for (const off of [0, -1, 1, -2, 2]) {
        const D = M.addDays(inv.date, off);
        let S0 = null, Sd = null;
        for (let k = 1; k <= 3 && S0 === null; k++) { const dd = M.addDays(D, -k); const v = pmOnly(dd) !== null ? pmOnly(dd) : (k > 1 && R[M.addDays(dd, 1)] && R[M.addDays(dd, 1)].am !== null ? R[M.addDays(dd, 1)].am : null); if (v !== null) { S0 = v; Sd = dd; } }
        if (S0 === null) continue;
        const r = R[D] || {};
        let pts, how, gap = M.diffDays(Sd, D) - 1;
        if (r.am !== null && r.am !== undefined && r.am > S0 + 3) { pts = r.am - S0 + (gap > 0 ? useSum(M.addDays(Sd, 1), M.addDays(D, -1)) : 0); how = 'morning'; }
        else {
          let Ed = D, E = endAny(D); if (E === null) { Ed = M.addDays(D, 1); E = endAny(Ed); }
          if (E === null) continue;
          pts = E - S0 + useSum(M.addDays(Sd, 1), Ed); how = 'evening'; gap += M.diffDays(D, Ed);
        }
        if (pts > 8) { o.pts = pts; o.S = S0; o.Sd = Sd; o.gdate = D; o.how = how; o.gap = gap; break; }
      }
      if (o.pts === null) { o.note = 'No clear rise on the gauge around this date (readings missing?).'; o.status = 'nogauge'; return o; }
      o.gaugeKg = o.pts * kgPt; o.diff = inv.kg - o.gaugeKg;
      const tol = Math.max(1500 + 600 * o.gap, 0.12 * inv.kg);
      const Seff = o.S - (M.diffDays(o.Sd, inv.date) > 1 ? useSum(M.addDays(o.Sd, 1), M.addDays(inv.date, -1)) : 0);   // level just before the truck
      if (Seff + inv.kg / kgPt > 105) { o.status = 'nofit'; o.note = `A ${(inv.kg / 1000).toFixed(1)} t load can't fit on top of the ≈${fP(Math.max(0, Seff))} the gauge implies just before it (${fmtS(o.Sd)} evening was ${fP(o.S)}). Check the readings around ${fmtS(inv.date)}.`; }
      else if (Math.abs(o.diff) <= tol) { o.status = 'ok'; }
      else if (o.diff > 0) { o.status = 'low'; o.note = `Invoiced ${(o.diff / 1000).toFixed(1)} t more than the gauge rose${o.gap > 0 ? ' (readings missing around it)' : ''}.`; }
      else { o.status = 'high'; o.note = `Gauge rose ${(-o.diff / 1000).toFixed(1)} t more than invoiced.`; }
      if (o.gdate !== inv.date) o.note = (o.note ? o.note + ' ' : '') + `Gauge shows it on ${fmtS(o.gdate)}.`;
      return o;
    });
    // gauge deliveries with no invoice
    const invDates = out.map((x) => x.date), supaOut = out.filter((x) => !x.supplier), lastInv = supaOut.length ? supaOut[supaOut.length - 1].date : '0000';
    const unmatched = C.past.filter((x) => x.pts > 8 && !invDates.some((d) => Math.abs(M.diffDays(d, x.d)) <= 2));
    const missing = unmatched.filter((x) => x.d <= lastInv), upcoming = unmatched.filter((x) => x.d > lastInv);
    // rate history
    const rates = []; supaOut.forEach((x) => { if (x.kg >= 1000) { const r = +x.rate.toFixed(4), l = rates[rates.length - 1]; if (!l || l.rate !== r) rates.push({ date: x.date, rate: r }); } });
    const matched = out.filter((x) => x.gaugeKg !== null && x.status !== 'nofit');
    const ratios = matched.filter((x) => x.pts > 20).map((x) => x.kg / x.pts).sort((a, b) => a - b);
    const calib = ratios.length >= 3 ? ratios[Math.floor(ratios.length / 2)] : null;
    const lastRate = rates.length ? rates[rates.length - 1].rate : 0.75;
    return { out, missing, upcoming, rates, calib, lastRate, newRate: lastRate * (1 + RATE_RISE_OCT) };
  }

  const STATUS = {
    ok: ['st-ok', 'Matches gauge'], low: ['st-order', 'Invoiced more'], high: ['info', 'Gauge higher'], nofit: ['st-risk', "Doesn't fit"],
    tiny: ['st-risk', 'Odd line'], nogauge: ['st-watch', 'No gauge rise'], nodata: ['plain', 'Before readings']
  };
  const money = (v) => '$' + v.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function bocPanel(boc) {
    const kg = boc.reduce((a, x) => a + x.kg, 0), ex = boc.reduce((a, x) => a + x.ex, 0), g = boc.filter((x) => x.pts !== null), gKg = g.reduce((a, x) => a + x.pts * C.kgPt, 0), gInv = g.reduce((a, x) => a + x.kg, 0);
    const l = boc[boc.length - 1], prodRate = l.prod / l.kg, surRate = l.sur / l.kg;
    const body = boc.slice().reverse().map((x) => {
      const gk = x.pts !== null ? x.pts * C.kgPt : null;
      return `<tr><td class="sticky-col">${fmtD(x.date)}</td><td>${esc(x.docket)}<small>${esc(x.ref || '')}${x.po ? ' · ' + esc(x.po) : ''}</small></td><td class="r num"><b>${(x.kg / 1000).toFixed(2)} t</b></td><td class="r num">${money(x.prod)}</td><td class="r num">${money(x.sur)}</td><td class="r num">${money(x.ex)}<small>${money(x.ex * 1.1)} inc GST</small></td><td class="r num">$${(x.ex / x.kg).toFixed(4)}</td><td class="r num">${gk !== null ? (gk / 1000).toFixed(1) + ' t' : '–'}<small>${gk !== null ? (x.kg - gk >= 0 ? '+' : '−') + (Math.abs(x.kg - gk) / 1000).toFixed(1) + ' t invoiced' : ''}</small></td></tr>`;
    }).join('');
    return `<div class="pad" style="border-top:1px solid var(--line,#e6e6ee)"><b>BOC invoices</b> <span class="muted" style="font-size:12.5px">· from 3 Nov · bulk CO2 supplied, with the quantity taken straight off each tax invoice</span>
      <div class="tbl-wrap" style="margin-top:8px"><table><thead><tr><th>Delivered</th><th>Invoice · Del ref · PO</th><th class="r">Supplied</th><th class="r">Product</th><th class="r">Surcharge</th><th class="r">Total ex GST</th><th class="r">All-in $/kg</th><th class="r">Gauge ≈ (calibrated)</th></tr></thead><tbody>${body}</tbody>
      <tfoot><tr><td><b>Total</b></td><td></td><td class="r num"><b>${(kg / 1000).toFixed(2)} t</b></td><td></td><td></td><td class="r num"><b>${money(ex)}</b><small>${money(ex * 1.1)} inc GST</small></td><td class="r num">$${(ex / kg).toFixed(4)}</td><td class="r num">${g.length ? (gKg / 1000).toFixed(1) + ' t' : '–'}<small>${g.length ? (gInv - gKg >= 0 ? '+' : '−') + (Math.abs(gInv - gKg) / 1000).toFixed(1) + ' t invoiced' : ''}</small></td></tr></tfoot></table></div>
      <p class="muted" style="font-size:12.5px;margin:8px 0 0">BOC bills the product at $${prodRate.toFixed(4)}/kg plus a product surcharge of $${surRate.toFixed(2)}/kg — $${(prodRate + surRate).toFixed(4)}/kg all-in ex GST, against $${I_lastSupaRate().toFixed(4)}/kg on the Supagas statements. The gauge figure is an estimate at about ${C.kgPt.toFixed(0)} kg per point.</p></div>`;
  }
  const I_lastSupaRate = () => { const r = C.inv.rates; return r.length ? r[r.length - 1].rate : 0.7478; };
  function renderInvoices() {
    const I = C.inv, set = S(), kgPt = set.cap * 10;
    const rows = I.out.filter((x) => !x.supplier), boc = I.out.filter((x) => x.supplier === 'BOC');
    const real = rows.filter((x) => x.kg >= 1000);
    const totKg = real.reduce((s, x) => s + x.kg, 0), totEx = rows.reduce((s, x) => s + x.ex, 0);
    const flagged = rows.filter((x) => ['low', 'high', 'nofit', 'tiny', 'nogauge'].includes(x.status));
    const dup = rows.filter((x) => x.status === 'tiny');
    const part = real.filter((x) => x.kg < 12000);
    // months
    const mon = {}; rows.forEach((x) => { const k = x.date.slice(0, 7); (mon[k] = mon[k] || { n: 0, kg: 0, ex: 0 }); if (x.kg >= 1000) mon[k].n++; mon[k].kg += x.kg; mon[k].ex += x.ex; });
    const monRows = Object.keys(mon).sort().map((k) => { const m = mon[k], [y, mm] = k.split('-'); return `<tr><td class="sticky-col">${MON[+mm - 1]} ${y}</td><td class="r num">${m.n}</td><td class="r num">${(m.kg / 1000).toFixed(1)} t</td><td class="r num">${(m.kg / 1000 / (new Date(+y, +mm, 0).getDate()) * 1000 / 1000).toFixed(2)} t</td><td class="r num">${money(m.ex)}</td></tr>`; }).join('');
    const finds = [];
    dup.forEach((x) => finds.push(`<li><b>${fmtD(x.date)} — ${(x.kg).toFixed(2)} kg line (${money(x.ex * 1.1)} inc GST).</b> Docket ${esc(x.docket)} sits beside the real ${fmtD(x.date)} load (docket ${esc((rows.find((y) => y.date === x.date && y.kg >= 1000) || {}).docket || '–')}), whose docket number is one digit short — it looks like the same delivery entered twice, once in tonnes. Worth querying with Supagas for a credit.</li>`));
    rows.filter((x) => x.status === 'nofit').forEach((x) => finds.push(`<li><b>${fmtD(x.date)} — ${(x.kg / 1000).toFixed(1)} t invoiced.</b> ${esc(x.note)} Either the reading is off or the load size is.</li>`));
    rows.filter((x) => x.status === 'low' || x.status === 'high').forEach((x) => finds.push(`<li><b>${fmtD(x.date)} — ${(x.kg / 1000).toFixed(1)} t invoiced vs ≈${(x.gaugeKg / 1000).toFixed(1)} t on the gauge.</b> ${esc(x.note)}</li>`));
    rows.filter((x) => x.status === 'nogauge').forEach((x) => finds.push(`<li><b>${fmtD(x.date)} — ${(x.kg / 1000).toFixed(1)} t invoiced.</b> ${esc(x.note)}</li>`));
    I.missing.forEach((x) => finds.push(`<li><b>${fmtD(x.d)}</b> — the gauge rose about ${fT(x.pts)} but there is no invoice line within 2 days. Small top-up, or a reading error?</li>`));
    const ratesTxt = I.rates.length > 1 ? I.rates.map((r, i) => `${i ? '→ ' : ''}$${r.rate.toFixed(4)}/kg from ${fmtS(r.date)}`).join(' ') : '';
    const up = I.upcoming;
    const upKg = up.reduce((s, x) => s + x.pts * kgPt, 0);
    const calibTxt = I.calib ? `Across the matched loads, one gauge point works out to about <b>${I.calib.toFixed(0)} kg</b> invoiced (you've set ${kgPt}). ${Math.abs(I.calib - kgPt) / kgPt > 0.05 ? 'If that holds, the true vessel size is nearer ' + (I.calib / 10).toFixed(0) + ' t than ' + set.cap + ' t.' : 'That is in line with a ' + set.cap + ' t vessel.'}` : '';
    const body = rows.slice().reverse().map((x) => {
      const [cls, lbl] = STATUS[x.status];
      return `<tr class="${x.status === 'ok' || x.status === 'nodata' ? '' : 'wk'}"><td class="sticky-col">${fmtD(x.date)}</td><td>${esc(x.docket)}</td><td class="r num"><b>${x.kg >= 1000 ? (x.kg / 1000).toFixed(2) + ' t' : x.kg + ' kg'}</b></td><td class="r num">${money(x.ex)}</td><td class="r num">${x.kg ? '$' + x.rate.toFixed(4) : ''}</td><td class="r num">${x.gaugeKg === null ? '<span class="muted">–</span>' : (x.gaugeKg / 1000).toFixed(1) + ' t'}</td><td class="r num">${x.diff === null ? '' : (x.diff > 0 ? '+' : '') + (x.diff / 1000).toFixed(1) + ' t'}</td><td><span class="chip ${cls}"><i></i>${lbl}</span>${x.note ? `<small>${esc(x.note)}</small>` : ''}</td><td class="r"><button class="btn small x" data-act="delInvoice" data-key="${esc(x.date + '|' + x.docket)}" aria-label="Delete line">×</button></td></tr>`;
    }).join('');
    return `<section class="sec" id="invoices">
      <div class="sec-head"><div><span class="eyebrow">Supagas statements</span><h2>Bulk CO2 invoiced vs. recorded</h2>
        <p>Every “CO2 GAS BULK” line from the monthly statements, set against how far the vessel gauge rose that day (plus the use predicted for it). The gauge figure is an estimate — treat gaps of a couple of tonnes as noise and look at the big ones.</p></div>
        <div class="row"><button class="btn small" data-act="csv">Download CSV</button></div></div>
      <div class="panel"><div class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="kpi"><small>Delivered, Jan–Sep</small><b>${(totKg / 1000).toFixed(0)} t</b><p>${real.length} loads on the statements</p></div>
        <div class="kpi"><small>Billed (ex GST)</small><b>${money(totEx)}</b><p>bulk CO2 gas only, excl. tank rental</p></div>
        <div class="kpi"><small>Price per kg</small><b>$${I.lastRate.toFixed(4)}</b><p>${esc(ratesTxt)}${ratesTxt ? '. ' : ''}From 1 Oct: +7.5% ≈ $${I.newRate.toFixed(4)}</p></div>
        <div class="kpi"><small>Lines to query</small><b>${flagged.length + I.missing.length}</b><p>${part.length} part loads under 12 t are normal top-ups</p></div>
      </div>
      ${finds.length ? `<div class="banner bad" style="margin:0 18px 14px;display:block"><b>Differences worth checking</b><ul class="plain" style="margin-top:6px">${finds.join('')}</ul></div>` : ''}
      ${up.length ? `<div class="note" style="padding-top:0"><b>Expected on the October statement:</b> ${up.map((x) => fmtS(x.d)).join(', ')} — about ${(upKg / 1000).toFixed(0)} t by the gauge, roughly ${money(upKg * I.newRate)} ex GST at the new rate. Compare when it arrives.</div>` : ''}
      ${calibTxt ? `<div class="note" style="padding-top:0">${calibTxt}</div>` : ''}
      ${boc.length ? bocPanel(boc) : ''}
      <div class="panel pad" style="margin-top:14px"><b>What size do deliveries actually come in?</b>
        <p class="muted" style="font-size:12.5px;margin:4px 0 8px">Plans assume about <b>${C.expT.toFixed(1)} t</b> per delivery${S().expT > 0 ? ' (your override)' : ''}, not the ${S().load} t ordered. From the last ${C.size.n} full loads: typical <b>${C.size.med.toFixed(1)} t</b>, usually between <b>${C.size.lo.toFixed(1)}</b> and <b>${C.size.hi.toFixed(1)} t</b>. Part loads under 14 t are left out. <b>(gauge)</b> sizes are estimates from the level rise; <b>(confirmed)</b> are figures you have entered; the rest are invoiced.</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${C.size.samples.map((x) => `<span class="chip ${x.src === 'invoice' ? 'plain' : 'info'}" title="${x.src === 'gauge' ? 'Estimated from the gauge — no invoice yet' : x.src === 'confirmed' ? 'Confirmed figure you entered' : 'Invoiced'}"><i></i>${fmtS(x.d)} · ${(x.kg / 1000).toFixed(1)} t${x.src === 'gauge' ? ' (gauge)' : x.src === 'confirmed' ? ' (confirmed)' : ''}</span>`).join('')}</div></div>
      </div>
      <div class="drv" style="margin-top:14px;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr)">
        <div class="panel"><div class="tbl-wrap" style="max-height:520px;overflow:auto"><table><thead><tr><th>Invoice date</th><th>Docket</th><th class="r">Invoiced</th><th class="r">$ ex GST</th><th class="r">$/kg</th><th class="r">Gauge est.</th><th class="r">Diff</th><th>Check</th><th></th></tr></thead><tbody>${body}</tbody></table></div></div>
        <div class="panel"><div class="pad" style="padding-bottom:4px"><b>By month</b></div><div class="tbl-wrap"><table><thead><tr><th>Month</th><th class="r">Loads</th><th class="r">Delivered</th><th class="r">t / day</th><th class="r">$ ex GST</th></tr></thead><tbody>${monRows}</tbody></table></div></div>
      </div>
      ${podPanel()}
      <details class="panel" style="margin-top:14px"><summary>Add an invoice line <small>from next month's statement</small></summary><div class="pad"><div class="form-row">
        <label class="fld"><span>Date</span><input type="date" id="ivDate"></label>
        <label class="fld"><span>Docket</span><input type="text" id="ivDocket" placeholder="e.g. 1913290"></label>
        <label class="fld"><span>Quantity (kg)</span><input type="number" id="ivKg" step="1" min="0"></label>
        <label class="fld"><span>Line total ex GST ($)</span><input type="number" id="ivEx" step="0.01" min="0" placeholder="blank = qty × latest rate"></label>
        <button class="btn teal" data-act="addInvoice">Add line</button></div></div></details>
    </section>`;
  }

  /* ---------- readings ---------- */
  function renderReadings() {
    const set = S();
    const rows = state.readings.slice().sort((a, b) => (a.d < b.d ? 1 : -1));
    const dl = {}; C.past.forEach((x) => (dl[x.d] = x));
    // actual (evening-to-evening) vs what the board-based model predicts for that day; multi-day gaps show the per-day average
    const av = {}; C.hist.forEach((o) => o.days.forEach((d) => { if (o.pred !== null) av[d] = { a: o.use / o.n, p: o.pred / o.n, n: o.n }; }));
    const body = rows.map((r) => {
      const dv = dl[r.d], u = av[r.d], evs = state.events.filter((x) => x.d === r.d);
      const useCells = u ? (() => { const df = u.a - u.p, big = Math.abs(df) > 1.5; return `<td class="r num">${fT(u.a)}<small>${fP(u.a)}${u.n > 1 ? ' · avg of ' + u.n + ' days' : ''}</small></td><td class="r num">${fT(u.p)}<small>${fP(u.p)}</small></td><td class="r num" style="color:${big ? '#000' : 'var(--muted)'};font-weight:${big ? 700 : 400}">${df > 0 ? '+' : '−'}${fT(Math.abs(df))}<small>${df > 0 ? 'more than predicted' : 'less than predicted'}</small></td>`; })() : '<td class="r muted">–</td><td class="r muted">–</td><td class="r muted">–</td>';
      return `<tr><td class="sticky-col">${fmtD(r.d)}</td>
        <td class="r"><input type="number" class="rd" step="0.1" min="0" max="100" value="${r.am === null ? '' : r.am}" data-d="${r.d}" data-f="am" aria-label="Morning level ${r.d}"></td>
        <td class="r"><input type="number" class="rd" step="0.1" min="0" max="100" value="${r.pm === null ? '' : r.pm}" data-d="${r.d}" data-f="pm" aria-label="Evening level ${r.d}"></td>
        ${useCells}
        <td>${evs.map((x) => `<span class="chip st-watch" title="${esc(x.text)}"><i></i>${esc(x.text.length > 34 ? x.text.slice(0, 32) + '…' : x.text)}</span> `).join('')}${r.cur ? `<span class="chip info"><i></i>Now ${r.cur.v}% at ${r.cur.h}</span> ` : ''}${dv ? dvChip(dv) : ''}</td>
        <td class="r"><button class="btn small x" data-act="delReading" data-d="${r.d}" aria-label="Delete reading ${r.d}">×</button></td></tr>`;
    }).join('');
    const outNotes = C.model.outliers.map((o) => `<li><b>${o.days.length > 1 ? fmtS(o.days[0]) + '–' + fmtS(o.d) : fmtS(o.d)}:</b> measured ${o.use.toFixed(1)} pts/day but the board predicts ${o.pred.toFixed(1)} — worth checking that day's readings or whether the plan changed.</li>`).join('');
    const notes = outNotes + C.q.notes.map((n) => `<li><b>${fmtS(n.d)}:</b> ${esc(n.text)}</li>`).join('');
    const pastNotes = C.past.filter((x) => x.short && x.rec === null).map((x) => `<li><b>${fmtS(x.d)}:</b> the level rose about ${fT(x.pts)} (${fP(x.before, 0)} → ${fP(x.before + x.pts, 0)}), well short of a ${set.load} t load that fits — was this a short delivery?</li>`).join('');
    const boardMsg = C.lastBoard ? `Board loaded to <b>${fmtD(C.lastBoard)}</b>; transfers planned to <b>${C.boardEnd ? fmtD(C.boardEnd) : 'none'}</b>.` : 'No board loaded.';
    return `<section class="sec" id="readings">
      <div class="panel pad" id="events">
        <b>Site notes</b> <span class="muted" style="font-size:12px">· things that change CO2 use but are not on the board (leaks, equipment fixes). Shown against the day in the table below.</span>
        <ul class="plain" style="margin:8px 0">${state.events.slice().sort((a, b) => (a.d < b.d ? 1 : -1)).map((x) => `<li><b>${fmtD(x.d)}:</b> ${esc(x.text)} <button class="btn small x" data-act="delEvent" data-id="${esc(x.id)}" aria-label="Delete note">×</button></li>`).join('') || '<li class="muted">None yet.</li>'}</ul>
        <div class="form-row"><label class="fld"><span>Date</span><input type="date" id="evDate" value="${TODAY}"></label>
          <label class="fld" style="flex:1;min-width:200px"><span>Note</span><input type="text" id="evText" placeholder="e.g. Leak fixed at DAW Plant"></label>
          <button class="btn" data-act="addEvent">Add note</button></div>
      </div>
      ${notes || pastNotes ? `<div class="banner" style="margin:14px 0 0;display:block"><b>Data checks</b><ul class="plain" style="margin-top:4px">${pastNotes}${notes}</ul></div>` : ''}
      <div class="panel" style="margin-top:14px"><div class="tbl-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th>Date</th><th class="r">Morning %</th><th class="r">Evening %</th><th class="r">Actual use</th><th class="r">Predicted use</th><th class="r">Difference</th><th>Detected</th><th></th></tr></thead><tbody>${body || '<tr><td colspan="8" class="muted">No readings yet.</td></tr>'}</tbody></table></div></div>
    </section>`;
  }

  function renderSettings() {
    const s = S();
    const f = (k, label, hint, step, min, max) => `<label class="fld"><span>${label}</span><input type="number" class="set" data-k="${k}" value="${s[k]}" step="${step}" min="${min}" max="${max}"><small>${hint}</small></label>`;
    const dows = [1, 2, 3, 4, 5, 6, 0].map((d) => `<label><input type="checkbox" class="dow" value="${d}"${s.dows.includes(d) ? ' checked' : ''}>${DOW[d]}</label>`).join('');
    return `<section class="sec" id="settings">
      <div class="sec-head"><div><span class="eyebrow">Settings</span><h2>Vessel &amp; ordering rules</h2></div></div>
      <div class="panel">
        <div class="settings">
          ${f('cap', 'Vessel capacity (t)', 'Gauge % × this = tonnes', 1, 1, 200)}
          ${f('load', 'Delivery load (t)', 'Standard tanker load', 1, 1, 100)}
          ${f('maxFill', 'Max fill (%)', 'Level a delivery can fill to', 1, 50, 100)}
          ${f('floor', 'Comfort floor (%)', 'Plan deliveries to stay above this (conservative)', 1, 0, 60)}
          ${f('scale', 'Scale-back level (%)', 'Production is reduced and tough calls start', 1, 0, 60)}
          ${f('halt', 'Production stops (%)', 'Production stops altogether', 1, 0, 60)}
          <label class="fld"><span>Expected delivery size (t)</span><input type="number" class="set" data-k="expT" value="${s.expT > 0 ? s.expT : ''}" placeholder="auto: ${C.size.med.toFixed(1)}" step="0.1" min="1" max="${s.load}"><small>Blank = learn from invoices (typical ${C.size.med.toFixed(1)} t, range ${C.size.lo.toFixed(1)}–${C.size.hi.toFixed(1)}). Type a number to override.</small></label>
          ${f('lead', 'Order notice (days)', 'How far ahead you need to order', 1, 0, 14)}
          <div class="fld"><span>Delivery days accepted</span><div class="dows">${dows}</div><small>Deliveries are only placed on ticked days</small></div>
        </div>
        <div class="pad" style="border-top:1px solid var(--line)"><div class="row">
          <button class="btn small" data-act="export">Export data</button>
          <button class="btn small" data-act="import">Import data</button>
          <button class="btn small" data-act="defaults">Reset settings</button>
          <span class="muted" style="font-size:12px">Readings, board uploads and plan changes are shared with everyone who signs in. Export to keep a backup.</span></div></div>
      </div>
    </section>`;
  }

  /* ---------- render ---------- */
  function render() {
    const y = window.scrollY;
    compute();
    $('#app').innerHTML = renderHero() + renderForecast() + renderDrivers() + renderInvoices() + renderReadings() + renderSettings();
    window.scrollTo(0, y);
    bindChart();
    const pw = $('#planWrap'); if (pw && planBack) { const sep = pw.querySelector('.today-sep'); if (sep) pw.scrollTop = Math.max(0, sep.offsetTop - 86); }   // open on today, past days above
  }

  function bindChart() {
    const svg = $('#lvlChart'), tip = $('#tip'), wrap = $('#lvlWrap');
    if (!svg) return;
    const first = svg.dataset.first, last = svg.dataset.last, L = +svg.dataset.l, R = +svg.dataset.r, W = +svg.dataset.w;
    const n = M.diffDays(first, last) + 1;
    svg.addEventListener('pointermove', (e) => {
      const b = svg.getBoundingClientRect(), px = (e.clientX - b.left) / b.width * W;
      const i = Math.floor((px - L) / (W - L - R) * n);
      const d = M.addDays(first, Math.max(0, Math.min(n - 1, i)));
      if (!tips[d]) { tip.classList.remove('show'); return; }
      tip.innerHTML = tips[d];
      const wb = wrap.getBoundingClientRect();
      tip.style.left = Math.max(80, Math.min(wb.width - 80, e.clientX - wb.left)) + 'px';
      tip.style.top = (e.clientY - wb.top - 12) + 'px';
      tip.classList.add('show');
    });
    svg.addEventListener('pointerleave', () => tip.classList.remove('show'));
  }

  /* ---------- actions ---------- */
  const toastEl = $('#toast'); let toastT;
  function toast(msg) { toastEl.textContent = msg; toastEl.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), 3600); }
  const num = (v) => { if (v === '' || v === null || v === undefined) return null; const n = parseFloat(v); return isFinite(n) ? n : null; };

  const nowHM = () => { const n = new Date(); return String(n.getHours()).padStart(2, '0') + ':' + String(n.getMinutes()).padStart(2, '0'); };
  function setReading(d, field, val) {
    let r = state.readings.find((x) => x.d === d);
    if (!r) { r = { d, am: null, pm: null }; state.readings.push(r); }
    if (field === 'cur') { if (val) r.cur = val; else delete r.cur; } else r[field] = val;
    if (r.am === null && r.pm === null && !r.cur) state.readings = state.readings.filter((x) => x !== r);
    state.readings.sort((a, b) => (a.d < b.d ? -1 : 1));
  }

  function summaryText() {
    const ns = nextStatus(), p = ns.p, sim = C.sim;
    const lines = ['CO2 delivery request — Balter Brewing'];
    if (p) {
      lines.push(`Deliver: ${fmtD(p.d)}, ${tAt(p.d)} — 1 × ${ldT(p.add)} load${p.partial ? ' (part load fits)' : ''}`);
      lines.push(`Order by: ${fmtD(p.orderBy)}`);
      lines.push(`Expected level on arrival: ${fP(p.before)} (${fT(p.before)})`);
    } else lines.push(`No delivery needed before ${fmtD(C.end)}.`);
    lines.push(`Latest reading: ${fP(C.startLevel)} (${fT(C.startLevel)}), ${C.lastLabel}`);
    if (sim.floorDate) lines.push(`Reaches ${S().floor}% floor: ${fmtD(sim.floorDate)}`);
    if (sim.planned.length > 1) lines.push('Following loads: ' + sim.planned.slice(1).map((x) => fmtD(x.d)).join(', '));
    return lines.join('\n');
  }


  /* ---------- email version (inline-styled, table layout so it survives Outlook / Gmail paste) ---------- */
  function emailHTML() {
    const ns = nextStatus(), p = ns.p, sim = C.sim, set = S();
    const F = "font-family:Lexend,'Segoe UI',Arial,Helvetica,sans-serif;";
    const INK = '#000', MUTE = '#5b5b66', LINE = '#E6E3EE';
    const eyebrow = (t, c) => `<div style="${F}font-size:11px;letter-spacing:1.2px;text-transform:uppercase;font-weight:600;color:${c || '#7566A0'};margin:0 0 4px">${t}</div>`;
    const stCol = { ok: ['#E8FAF4', '#47D7AC'], watch: ['#FFF8D6', '#FFD637'], order: ['#FFF1E4', '#FDAA63'], risk: ['#FFF1E4', '#FDAA63'] }[ns.st] || ['#E8FAF4', '#47D7AC'];
    let kpiN = 0;
    const kpi = (label, val, sub, col) => `<td width="25%" valign="top" style="padding:${['0 4px 0 0', '0 4px', '0 4px', '0 0 0 4px'][kpiN++ % 4]}"><table width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${LINE};border-top:4px solid ${col};border-radius:10px"><tr><td style="padding:10px 12px;${F}"><div style="font-size:10.5px;letter-spacing:1px;text-transform:uppercase;font-weight:600;color:${MUTE}">${label}</div><div style="font-size:20px;font-weight:700;color:${INK};padding-top:2px">${val}</div><div style="font-size:11.5px;color:${MUTE};padding-top:2px">${sub}</div></td></tr></table></td>`;
    const next7 = sim.rows.slice(0, 7), avg7 = next7.length ? next7.reduce((a, r) => a + r.use, 0) / next7.length : 0;
    const err = Math.max(0.6, C.model.sigma || C.model.loo || C.model.rmse);

    // next delivery card
    let card;
    if (p) {
      const li = (k, v) => `<tr><td valign="top" style="padding:3px 14px 3px 0;${F}font-size:13px;font-weight:600;color:${INK};white-space:nowrap">${k}</td><td style="padding:3px 0;${F}font-size:13px;color:${INK}">${v}</td></tr>`;
      const ordered = p.ordered ? li('Order', `Placed ${p.order.placed ? fmtD(p.order.placed) : ''} — truck at ${tAt(p.d)} (${(+p.order.t).toFixed(0)} t)${(p.order.eta || p.order.delayed) ? ', delayed from ' + fmtD(p.order.was || p.order.date) : ''}`) : li('Order by', `${fmtD(p.orderBy)} (${plural(set.lead, 'day')} notice)`);
      card = `${eyebrow(p.ordered ? 'Next delivery · ordered' : 'Next delivery')}
        <div style="${F}font-size:30px;font-weight:700;color:${INK};line-height:1.15">${fmtD(p.d)}</div>
        <div style="${F}font-size:12.5px;color:${MUTE};padding:2px 0 10px">${rel(p.d)}${p.ordered ? '' : ' · ' + tAt(p.d) + ' truck'}</div>
        <table cellpadding="0" cellspacing="0" border="0">${ordered}${li('Expected load', `${ldT(p.add)} ${p.partial ? '— only part of the load fits' : p.ordered ? '— ' + (+p.order.t).toFixed(0) + ' t ordered' : '— ' + set.load + ' t order'} (recent loads ${C.size.lo.toFixed(1)}–${C.size.hi.toFixed(1)} t)`)}${li('Level on arrival', `${fP(p.before)} (${fT(p.before)}) → ${fP(p.after)}`)}${li('Hits ' + set.floor + '% floor', sim.floorDate ? fmtD(sim.floorDate) : 'not in window')}${li('Scale back (' + set.scale + '%) if none', sim.scaleDate ? fmtD(sim.scaleDate) : 'not in window')}${li('Production stops (' + set.halt + '%) if none', sim.haltDate ? fmtD(sim.haltDate) : 'not in window')}</table>
        <div style="${F}font-size:13px;font-weight:600;color:${INK};padding-top:10px">${esc(ns.text)}</div>`;
    } else card = `${eyebrow('Next delivery')}<div style="${F}font-size:26px;font-weight:700;color:${INK}">None needed</div><div style="${F}font-size:13px;color:${MUTE};padding-top:4px">The vessel stays above the ${set.floor}% floor to ${fmtD(C.end)}.</div>`;

    // forecast level chart — bars built from table cells
    const days = sim.rows.slice(0, 21), H = 120;
    const cols = days.map((r) => {
      const e = Math.max(0, Math.min(100, r.e)), h = Math.round(e / 100 * H), col = r.add ? '#FDAA63' : r.pre < set.floor ? '#F5A08A' : '#FFD637';
      const dd = +r.d.slice(8);
      return `<td valign="bottom" align="center" style="padding:0 1px"><table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="${H - h}" style="font-size:1px;line-height:1px;height:${H - h}px">&nbsp;</td></tr><tr><td height="${h}" bgcolor="${col}" style="font-size:1px;line-height:1px;height:${h}px;background:${col};border-radius:3px 3px 0 0">&nbsp;</td></tr></table></td>`;
    }).join('');
    const pct = days.map((r) => `<td align="center" style="${F}font-size:9.5px;color:${INK};padding-top:3px;font-weight:600">${Math.round(r.e)}</td>`).join('');
    const lab = days.map((r) => `<td align="center" style="${F}font-size:9px;color:${MUTE};padding-top:1px;line-height:1.25">${DOW[M.dow(r.d)].charAt(0)}<br>${+r.d.slice(8)}${r.add ? '<br><span style="color:#E0782A;font-weight:700">▲</span>' : ''}</td>`).join('');
    const chart = days.length ? `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed"><tr>${cols}</tr><tr>${pct}</tr><tr>${lab}</tr></table>
      <div style="${F}font-size:11px;color:${MUTE};padding-top:8px">End-of-day vessel level (%), forecast. <span style="color:#E0782A;font-weight:700">▲</span> = delivery day (orange bar). Bars turn pink below the ${set.floor}% floor.</div>` : '';

    // schedule
    const th = (t, r) => `<th align="${r ? 'right' : 'left'}" style="${F}font-size:10.5px;letter-spacing:.8px;text-transform:uppercase;color:${MUTE};padding:6px 8px;border-bottom:2px solid ${LINE}">${t}</th>`;
    const td = (t, r, b) => `<td align="${r ? 'right' : 'left'}" style="${F}font-size:12.5px;color:${INK};padding:7px 8px;border-bottom:1px solid ${LINE};${b ? 'font-weight:600;' : ''}">${t}</td>`;
    const chipFor = (x) => { const left = M.diffDays(TODAY, x.orderBy); return x.ordered ? 'Ordered' + (x.before < set.floor ? ' · low on arrival' : '') : x.tooLate ? 'Needed before your order lands' : left < 0 ? 'Overdue' : left === 0 ? 'Order today' : left <= 2 ? 'Order soon' : 'On track'; };
    const sched = sim.planned.length ? `<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${th('#')}${th('Deliver on')}${th('Order by')}${th('Level before', 1)}${th('Level after', 1)}${th('Load', 1)}${th('Status')}</tr>${sim.planned.map((x, i) => `<tr>${td(i + 1)}${td(fmtD(x.d) + (x.ordered ? ' · ' + tAt(x.d) : ''), 0, 1)}${td(x.ordered ? 'Placed' + (x.order.placed ? ' ' + fmtS(x.order.placed) : '') : fmtD(x.orderBy))}${td(fP(x.before) + ' <span style="color:' + MUTE + '">(' + fT(x.before) + ')</span>', 1)}${td(fP(x.after), 1)}${td(ldT(x.add) + (x.partial ? ' part' : ''), 1)}${td(chipFor(x))}</tr>`).join('')}</table>` : `<div style="${F}font-size:13px;color:${MUTE}">No deliveries needed before ${fmtD(C.end)}.</div>`;

    // what's planned
    const use = sim.rows.slice(0, 10), tr = (r) => { const b = state.board[r.d] || [0, 0, 0, 0, 0]; const ov = state.overrides[r.d] || []; const v = (k) => (ov[k] !== null && ov[k] !== undefined ? ov[k] : b[k]); return [v(0), v(1), v(2), v(3), v(4)]; };
    const useTbl = `<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${th('Day')}${th('70HL', 1)}${th('300HL', 1)}${th('500HL', 1)}${th('Cartons', 1)}${th('Kegs', 1)}${th('Forecast use', 1)}${th('End level', 1)}</tr>${use.map((r) => { const q = tr(r); return `<tr>${td(fmtD(r.d), 0, 1)}${td(q[0] || '–', 1)}${td(q[1] || '–', 1)}${td(q[2] || '–', 1)}${td(q[3] ? q[3].toLocaleString('en-AU') : '–', 1)}${td(q[4] || '–', 1)}${td(fT(r.use) + ' <span style="color:' + MUTE + '">(' + fP(r.use) + ')</span>', 1)}${td(fP(r.pre, 0) + (r.add ? ' <span style="color:#E0782A;font-weight:700">▲</span>' : ''), 1)}</tr>`; }).join('')}</table>`;

    const GAP = '<div style="height:18px;line-height:18px;font-size:1px">&nbsp;</div>';
    const box = (inner, extra) => `${GAP}<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${LINE};border-radius:12px"><tr><td style="padding:14px 16px;${extra || ''}">${inner}</td></tr></table>`;
    const stamp = new Date().toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    return `<div style="max-width:760px;margin:0;background:#ffffff;${F}color:${INK}">
      <table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="5" bgcolor="#47D7AC" width="25%" style="height:5px;font-size:1px;line-height:1px">&nbsp;</td><td bgcolor="#FDAA63" width="25%" style="font-size:1px;line-height:1px">&nbsp;</td><td bgcolor="#7566A0" width="25%" style="font-size:1px;line-height:1px">&nbsp;</td><td bgcolor="#99D6EA" width="25%" style="font-size:1px;line-height:1px">&nbsp;</td></tr></table>
      <table cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 4px"><tr><td width="52" style="padding-right:12px"><table width="40" cellpadding="0" cellspacing="0" border="0" style="width:40px"><tr><td width="40" height="40" align="center" bgcolor="#47D7AC" style="width:40px;height:40px;border-radius:8px;${F}font-size:22px;font-weight:700;color:#fff">B</td></tr></table></td><td>${eyebrow('Balter Brewing · Supply Planning')}<div style="${F}font-size:20px;font-weight:700;color:${INK}">CO2 Delivery Plan</div></td></tr></table>
      <div style="${F}font-size:12px;color:${MUTE};padding-bottom:10px">Prepared ${stamp} · ${esc(C.lastLabel)} · 30 t vessel, 20 t loads</div>
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${stCol[1]};border-left:6px solid ${stCol[1]};border-radius:12px;background:${stCol[0]}" bgcolor="${stCol[0]}"><tr><td style="padding:16px 18px">${card}</td></tr></table>
      ${GAP}<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${kpi('Vessel now', fT(C.startLevel) + ' <span style="font-size:12px;color:' + MUTE + ';font-weight:600">' + fP(C.startLevel) + '</span>', esc(C.lastLabel), '#FFD637')}${kpi('Forecast use / day', fT(avg7), 'Next 7 planned days', '#47D7AC')}${kpi('Actual use / day', C.act7 === null ? '–' : fT(C.act7), 'Last week measured', '#7566A0')}${kpi('Typical miss', '± ' + fT(err), 'per day', '#99D6EA')}</tr></table>
      ${state.summary && state.summary.trim() ? box(eyebrow('Summary') + `<div style="${F}font-size:13px;line-height:1.55;color:${INK}">${esc(state.summary.trim()).replace(/\n/g, '<br>')}</div>`) : ''}
      ${state.notes && state.notes.trim() ? box(eyebrow('Notes') + `<div style="${F}font-size:13px;line-height:1.55;color:${INK}">${esc(state.notes.trim()).replace(/\n/g, '<br>')}</div>`) : ''}
      ${days.length ? box(eyebrow('Forecast') + `<div style="${F}font-size:15px;font-weight:700;padding-bottom:10px">Vessel level, day by day</div>` + chart) : ''}
      ${box(`<div style="${F}font-size:15px;font-weight:700;padding-bottom:6px">Delivery schedule to ${fmtD(C.end)}</div>` + sched + `<div style="${F}font-size:11px;color:${MUTE};padding-top:8px">Assumes each truck arrives at the time shown (9 pm unless changed), after that day's use if it is an evening arrival, and the Live Brewery Board plan is followed.</div>`)}
      ${box(`<div style="${F}font-size:15px;font-weight:700;padding-bottom:6px">What's planned — next ${use.length} days</div>` + useTbl)}
      <div style="${F}font-size:11px;color:${MUTE};padding-top:12px;line-height:1.5">Forecast built from transfers (70/300/500 HL), packaging cartons and kegs on the Live Brewery Board, fitted to daily gauge readings. Brite CIPs are not tracked separately, so allow about ± ${fT(err)} per day.</div>
    </div>`;
  }

  function emailSubject() {
    const p = C.sim.planned[0];
    return p ? `CO2 delivery plan — ${p.ordered ? 'ordered ' : 'next load '}${fmtD(p.d)}` : 'CO2 delivery plan — no delivery needed';
  }

  async function copyRich(html, text) {
    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
        return true;
      }
    } catch (_) { /* fall through to selection copy */ }
    const host = $('#emailBody'); if (!host) return false;
    const r = document.createRange(); r.selectNodeContents(host);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    let ok = false; try { ok = document.execCommand('copy'); } catch (_) { /* ignore */ }
    sel.removeAllRanges(); return ok;
  }

  function openEmail() {
    const html = emailHTML(), subj = emailSubject();
    let m = $('#emailModal'); if (m) m.remove();
    m = document.createElement('div'); m.id = 'emailModal'; m.className = 'modal';
    m.innerHTML = `<div class="modal-card" role="dialog" aria-label="Email version">
      <div class="modal-head"><div><span class="eyebrow">Email version</span><b>Preview — pastes into Outlook, Gmail or Teams</b></div>
        <div class="modal-actions"><button class="btn small" id="emSubj">Copy subject</button><button class="btn teal" id="emCopy">Copy email</button><button class="btn" id="emClose">Close</button></div></div>
      <div class="modal-subj"><span class="muted">Suggested subject:</span> ${esc(subj)}</div>
      <div class="modal-body"><div id="emailBody">${html}</div></div></div>`;
    document.body.appendChild(m);
    const doCopy = async () => { const ok = await copyRich(html, summaryText()); toast(ok ? 'Email copied — paste it into your message' : 'Copy blocked by the browser — select the preview and copy it'); };
    $('#emCopy').onclick = doCopy;
    $('#emSubj').onclick = async () => { try { await navigator.clipboard.writeText(subj); toast('Subject copied'); } catch (_) { toast(subj); } };
    const close = () => { m.remove(); document.removeEventListener('keydown', esc2); };
    const esc2 = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc2);
    $('#emClose').onclick = close; m.addEventListener('click', (e) => { if (e.target === m) close(); });
    doCopy();
  }

  async function readXlsx(file) {
    if (!window.XLSX) throw new Error('Spreadsheet reader did not load');
    return window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
  }

  const app = $('#app');
  app.addEventListener('change', (e) => {
    const t = e.target;
    if (t.classList.contains('plan')) {
      const d = t.dataset.d, k = +t.dataset.k, v = num(t.value), base = (state.board[d] || [0, 0, 0, 0, 0])[k];
      const ov = state.overrides[d] || [null, null, null, null, null];
      ov[k] = v === null || v === base ? null : Math.max(0, v);
      if (ov.every((x) => x === null)) delete state.overrides[d]; else state.overrides[d] = ov;
      save(); render();
    } else if (t.classList.contains('dvT')) {
      const v = num(t.value), d = t.dataset.d; if (v !== null && v > 0) state.deliveryT[d] = v; else delete state.deliveryT[d];
      save(); render(); toast(v ? `Confirmed size for ${fmtD(d)}: ${v} t` : 'Back to the gauge estimate (unconfirmed)');
    } else if (t.classList.contains('dvD') || t.classList.contains('dvM')) {
      const o = state.orders.find((x) => x.id === t.dataset.id); if (!o) return;
      if (t.classList.contains('dvD') && t.value) { if (state.deliveryT[o.arrivedOn] !== undefined) { state.deliveryT[t.value] = state.deliveryT[o.arrivedOn]; delete state.deliveryT[o.arrivedOn]; } o.arrivedOn = t.value; }
      if (t.classList.contains('dvM')) o.arrivedAt = t.value || null;
      save(); render(); toast('Delivery date and time updated');
    } else if (t.classList.contains('dvO')) {
      const o = state.orders.find((x) => x.id === t.dataset.id), v = num(t.value); if (!o) return;
      if (!(v > 0)) { if (o.arrivedOn) delete state.deliveryT[o.arrivedOn]; save(); render(); toast('Back to the gauge estimate'); return; }
      if (o.arrivedOn) state.deliveryT[o.arrivedOn] = v; save(); render(); toast(`Confirmed size recorded: ${v} t`);
    } else if (t.classList.contains('rd')) {
      setReading(t.dataset.d, t.dataset.f, num(t.value)); save(); render();
    } else if (t.id === 'summaryBox') {
      state.summary = t.value.replace(/\s+$/, ''); save(); toast('Summary saved');
    } else if (t.id === 'notesBox') {
      state.notes = t.value.replace(/\s+$/, ''); save(); toast('Notes saved');
    } else if (t.classList.contains('set')) {
      const v = num(t.value); if (v !== null) { state.settings[t.dataset.k] = v; save(); render(); }
    } else if (t.classList.contains('dow')) {
      state.settings.dows = [...app.querySelectorAll('.dow:checked')].map((c) => +c.value);
      if (!state.settings.dows.length) { state.settings.dows = [1, 2, 3, 4, 5]; toast('At least one delivery day is needed'); }
      save(); render();
    }
  });

  app.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('#quick')) { e.preventDefault(); app.querySelector('[data-act=quickSave]').click(); } });
  app.addEventListener('input', (e) => { if (e.target.id === 'qDate') quickDateTouched = true; });
  app.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act;
    if (a === 'saveReading') {
      const d = $('#rdDate').value, am = num($('#rdAm').value), pm = num($('#rdPm').value);
      if (!d) return toast('Pick a date');
      const now = num($('#rdNow').value), tm = $('#rdTime').value || nowHM();
      if (am === null && pm === null && now === null) return toast('Enter a morning, evening or right-now level');
      if ([am, pm, now].some((v) => v !== null && (v < 0 || v > 100))) return toast('Levels are a percentage between 0 and 100');
      if (now !== null) setReading(d, 'cur', { v: now, h: tm });
      if (am !== null) setReading(d, 'am', am);
      if (pm !== null) setReading(d, 'pm', pm);
      save(); render(); toast(`Saved ${fmtD(d)}`);
    } else if (a === 'delReading') { state.readings = state.readings.filter((r) => r.d !== b.dataset.d); save(); render(); }
    else if (a === 'pickPod') $('#podFile').click();
    else if (a === 'podAdd') applyPod();
    else if (a === 'podCancel') { podPending = null; render(); }
    else if (a === 'delPod') { state.pods = state.pods.filter((x) => x.docket !== b.dataset.docket); save(); render(); toast('Docket removed from the list (the delivery it recorded is unchanged)'); }
    else if (a === 'delInvoice') { state.invoices = state.invoices.filter((x) => x.date + '|' + x.docket !== b.dataset.key); save(); render(); }
    else if (a === 'addInvoice') {
      const d = $('#ivDate').value, dk = $('#ivDocket').value.trim() || 'manual', kg = num($('#ivKg').value); let ex = num($('#ivEx').value);
      if (!d || !kg) return toast('Enter a date and a quantity in kg');
      if (ex === null) ex = Math.round(kg * C.inv.lastRate * 100) / 100;
      state.invoices.push({ date: d, docket: dk, kg, ex, stmt: 'manual' }); save(); render(); toast('Invoice line added');
    } else if (a === 'csv') {
      const head = ['Invoice date', 'Docket', 'Invoiced kg', '$ ex GST', '$/kg', 'Gauge estimate kg', 'Difference kg', 'Check', 'Note'];
      const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
      const lines = [head.join(',')].concat(C.inv.out.map((x) => [x.date, q(x.docket), x.kg, x.ex.toFixed(2), x.rate.toFixed(4), x.gaugeKg === null ? '' : Math.round(x.gaugeKg), x.diff === null ? '' : Math.round(x.diff), q(STATUS[x.status][1]), q(x.note)].join(',')));
      const el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); el.download = 'balter-co2-invoices-vs-gauge.csv'; el.click(); setTimeout(() => URL.revokeObjectURL(el.href), 2000);
    }
    else if (a === 'planBack') { planBack = +b.dataset.v; render(); }
    else if (a === 'chartBack') { chartBack = +b.dataset.v; render(); }
    else if (a === 'qType') {
      quickType = b.dataset.t;
      app.querySelectorAll('#quick .seg').forEach((x) => x.classList.toggle('on', x === b));
      $('#qTimeWrap').style.display = quickType === 'cur' ? '' : 'none';
      if (!quickDateTouched) $('#qDate').value = defaultDate(quickType);
      $('#qVal').focus();
    } else if (a === 'quickSave') {
      const t = quickType || defaultType(), v = num($('#qVal').value), d = $('#qDate').value;
      if (!d) return toast('Pick a date');
      if (v === null || v < 0 || v > 100) return toast('Enter the gauge level as a percentage (0–100)');
      if (t === 'am') setReading(d, 'am', v); else if (t === 'pm') setReading(d, 'pm', v); else setReading(d, 'cur', { v, h: $('#qTime').value || nowHM() });
      quickDateTouched = false; save(); render();
      const p = nextStatus().p;
      toast(`Saved ${t === 'am' ? 'morning' : t === 'pm' ? 'evening' : 'live'} reading ${v}% for ${fmtD(d)}.${p ? ' Next delivery: ' + fmtD(p.d) + '.' : ' No delivery needed in the window.'}`);
    }
    else if (a === 'addOrder') {
      const d = $('#orDate').value, t = num($('#orT').value);
      if (!d) return toast('Pick the delivery date');
      if (!t || t <= 0) return toast('Enter the quantity in tonnes');
      state.orders.push({ id: 'o' + Date.now(), date: d, when: 'pm', t, placed: $('#orPlaced').value || TODAY, note: $('#orNote').value.trim() });
      save(); render(); toast(`Order logged for ${fmtD(d)}`);
    } else if (a === 'logOrder') {
      state.orders.push({ id: 'o' + Date.now(), date: b.dataset.d, when: 'pm', t: S().load, placed: TODAY, note: '' });
      save(); render(); toast(`Order logged for ${fmtD(b.dataset.d)}`);
    } else if (a === 'addEvent') {
      const d = $('#evDate').value, t = $('#evText').value.trim(); if (!d || !t) return toast('Enter a date and a short note');
      state.events.push({ id: 'ev' + Date.now(), d, text: t }); save(); render(); toast('Note added');
    } else if (a === 'delEvent') { state.events = state.events.filter((x) => x.id !== b.dataset.id); (state.removedEvents = state.removedEvents || []).push(b.dataset.id); save(); render();
    } else if (a === 'moveOrder') { const el = $('#ov-' + b.dataset.id); moveOrder(b.dataset.id, el && el.value);
    } else if (a === 'editOrder') { editOrder = b.dataset.id; render(); const el = $('#edD-' + editOrder); if (el) el.focus();
    } else if (a === 'cancelOrderEdit') { editOrder = null; render();
    } else if (a === 'saveOrderEdit') { const id = b.dataset.id, d = $('#edD-' + id), t = $('#edT-' + id); const bx = $('#edB-' + id); if (d && d.value) moveOrder(id, d.value, t && t.value, bx && bx.checked); else toast('Pick a date');
    } else if (a === 'resetOrderEdit') { const o = state.orders.find((x) => x.id === b.dataset.id); if (o) moveOrder(o.id, o.was || o.date, o.wasTime || '21:00');
    } else if (a === 'arrivedOrder') {
      const o = state.orders.find((x) => x.id === b.dataset.id); if (!o) return;
      const vals = [$('#gt-' + o.id), $('#gtb-' + o.id)].map((g) => (g ? num(g.value) : null)).filter((v) => v && v > 0), got = vals.length ? vals[0] : null;
      o.arrived = true; o.tbc = false; o.arrivedOn = TODAY; o.arrivedAt = nowHM(); editOrder = null;
      if (got) state.deliveryT[TODAY] = got;
      if (got && got < o.t - 0.5) {
        const left = Math.round((o.t - got) * 10) / 10;
        o.ordT = o.t; o.t = got;
        state.orders.push({ id: 'o' + Date.now(), date: M.addDays(TODAY, 1), time: null, t: left, placed: o.placed || TODAY, note: `Remainder of the ${(+o.ordT).toFixed(0)} t order — date and time to be confirmed`, tbc: true, rem: true, src: o.id, when: 'pm' });
        save(); render(); toast(`Part load of ${got} t recorded. ${left} t still to come — click it in the schedule to set its date and time. Add the level after delivery as a Live now reading.`);
      } else { if (got) { o.ordT = o.t; o.t = got; } save(); render(); toast('Marked as delivered — add the level after the delivery as a Live now reading so the forecast restarts from it.'); }
    } else if (a === 'toggleDelayed') {
      const o = state.orders.find((x) => x.id === b.dataset.id); if (!o) return;
      if (!o.was) { o.was = o.date; o.wasTime = timeOf(o); }
      if (o.delayed) {
        o.delayed = false; o.tbc = !!o.rem; o.eta = o.preEta || null; o.preEta = null;
        if (o.evId) { state.events = state.events.filter((x) => x.id !== o.evId); o.evId = null; }
      } else {
        const cur = effDate(o); o.preEta = o.eta || null; o.delayed = true; o.tbc = true; o.arrived = false; o.eta = cur <= TODAY ? M.addDays(TODAY, 1) : M.addDays(cur, 1);
        const txt = `Delivery due ${fmtD(o.was)} did not arrive — delayed, new date to be confirmed`;
        const ev = o.evId && state.events.find((x) => x.id === o.evId);
        if (o.rem) { /* top-up load: no site note */ } else if (ev) ev.text = txt; else { o.evId = 'ev' + Date.now(); state.events.push({ id: o.evId, d: o.was, text: txt }); }
      }
      editOrder = null; save(); render(); toast(o.delayed ? 'Marked delayed — the plan now expects it no earlier than tomorrow night. Set a date when you know it.' : 'Delay removed');
    } else if (a === 'undoArrived') {
      const o = state.orders.find((x) => x.id === b.dataset.id); if (!o) return;
      if (o.arrivedOn) delete state.deliveryT[o.arrivedOn]; o.arrived = false; o.arrivedOn = null; o.arrivedAt = null; if (o.ordT) { o.t = o.ordT; o.ordT = null; }
      state.orders = state.orders.filter((x) => x.src !== o.id); save(); render(); toast('Delivery un-ticked');
    } else if (a === 'delOrder') { state.orders = state.orders.filter((o) => o.id !== b.dataset.id); save(); render(); }
    else if (a === 'resetOv') { state.overrides = {}; save(); render(); toast('Plan changes cleared'); }
    else if (a === 'aiSummary') {
      const btn = b; btn.disabled = true; const old = btn.textContent; btn.textContent = 'Writing…';
      try {
        const r = await fetch('/api/summary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ facts: factsText() }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.text) throw new Error(j.error || (r.status === 501 || r.status === 404 ? 'AI summary only works on the deployed Cloudflare site' : 'Request failed (' + r.status + ')'));
        state.summary = j.text; save(); render(); toast('Summary written — edit it if you like');
      } catch (err) { btn.disabled = false; btn.textContent = old; toast(err.message); }
    } else if (a === 'clearSummary') { state.summary = ''; save(); render(); }
    else if (a === 'pickLbb') $('#lbbFile').click();
    else if (a === 'defaults') { state.settings = { ...DEFAULTS }; save(); render(); toast('Settings reset'); }
    else if (a === 'import') $('#jsonFile').click();
    else if (a === 'export') {
      const blob = new Blob([JSON.stringify({ app: 'balter-co2', exported: new Date().toISOString(), ...state }, null, 1)], { type: 'application/json' });
      const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = `balter-co2-data-${TODAY}.json`; el.click(); setTimeout(() => URL.revokeObjectURL(el.href), 2000);
    }
  });

  async function importSheet(f) {
    if (!/\.(xlsx|xlsm)$/i.test(f.name)) return toast(`${f.name}: please use an Excel file (.xlsx)`);
    toast(`Reading ${f.name} — this can take a few seconds…`);
    try {
      const wb = await readXlsx(f);
      const res = LBB.parseBoardWorkbook(wb, window.XLSX, { minDate: M.addDays(TODAY, -75) });
      const nd = Object.keys(res.days).length;
      if (nd) {
        Object.assign(state.board, res.days); state.boardUpdated = { at: Date.now(), name: f.name };
        save(); render();
        const wk = Object.keys(res.days).sort().pop();
        return toast(`Board updated from ${f.name}: ${nd} days, through ${fmtD(wk)}`);
      }
      toast(`${f.name}: that does not look like a Live Brewery Board (expected the weekly sheets with Transfer and Cartons rows)`);
    } catch (err) { toast('Could not read that file: ' + err.message); }
  }
  $('#lbbFile').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importSheet(f); });

  /* ---------- Supagas proof-of-delivery PDFs ---------- */
  let podPending = null, pdfjsP = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfjsP) pdfjsP = new Promise((res, rej) => {
      const sc = document.createElement('script'); sc.src = 'vendor/pdfjs/pdf.min.js?v=3.11.174';
      sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js?v=3.11.174'; res(window.pdfjsLib); };
      sc.onerror = () => { pdfjsP = null; rej(new Error('could not load the PDF reader')); };
      document.head.appendChild(sc);
    });
    return pdfjsP;
  }
  async function pdfText(file) {
    const lib = await loadPdfJs();
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    let out = '';
    for (let i = 1; i <= doc.numPages; i++) { const c = await (await doc.getPage(i)).getTextContent(); out += c.items.map((x) => x.str).join(' ') + '\n'; }
    return out;
  }
  // Pulls the docket number, delivery date/time and CO2 quantity (kg) out of a Supagas "Proof of Delivery" PDF
  function parsePod(txt) {
    const t = txt.replace(/\s+/g, ' ');
    const r = { docket: '', date: '', time: '', kg: null, netKg: null, text: t };
    let m = t.match(/Docket\s*No:?\s*([A-Z0-9]+)/i); if (m) r.docket = m[1];
    m = t.match(/On:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?)?/i);
    if (m) {
      r.date = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      if (m[4]) { let h = +m[4]; if (m[6]) { h = h % 12; if (/p/i.test(m[6])) h += 12; } r.time = String(h).padStart(2, '0') + ':' + m[5]; }
    }
    m = t.match(/CO2\s*BULK\s+([\d,]+(?:\.\d+)?)/i); if (m) r.kg = parseFloat(m[1].replace(/,/g, ''));
    m = t.match(/Net Delivery Total\s+([\d,]+(?:\.\d+)?)/i); if (m) r.netKg = parseFloat(m[1].replace(/,/g, ''));
    return r;
  }
  async function importPod(f) {
    try {
      toast('Reading ' + f.name + '…');
      const p = parsePod(await pdfText(f));
      if (!p.docket && !p.kg && !p.date) return toast(f.name + ': that does not look like a Supagas proof of delivery');
      podPending = { file: f.name, docket: p.docket, date: p.date, time: p.time, kg: p.kg, netKg: p.netKg };
      render(); const el = $('#podCard'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast(p.kg ? `Read ${(p.kg / 1000).toFixed(2)} t from docket ${p.docket || ''}. Check it below and press Add delivery.` : 'Could not find the quantity — type it in below.');
    } catch (err) { toast('Could not read that PDF: ' + err.message); }
  }
  function applyPod() {
    if (!podPending) return;
    const docket = ($('#podDocket').value || '').trim(), date = $('#podDate').value, time = $('#podTime').value || '21:00', kg = num($('#podKg').value);
    if (!date || !kg || kg <= 0) return toast('Enter the delivery date and the quantity in kg');
    if (docket && state.pods.some((x) => x.docket === docket)) return toast(`Docket ${docket} has already been entered`);
    const t = Math.round(kg) / 1000;
    state.deliveryT[date] = t;
    // match an order due around that date that hasn't been ticked off; otherwise log the delivery as a new, already-arrived order
    const open = state.orders.filter((o) => !o.arrived && Math.abs(M.diffDays(effDate(o), date)) <= 1).sort((a, b) => Math.abs(M.diffDays(effDate(a), date)) - Math.abs(M.diffDays(effDate(b), date)));
    let o = open[0], how;
    if (o) {
      if (Math.abs(o.t - t) > 0.05) { o.ordT = o.t; o.t = t; }
      o.arrived = true; o.tbc = false; o.arrivedOn = date; o.arrivedAt = time; o.delayed = false; o.note = ((o.note ? o.note + ' · ' : '') + 'Supagas docket ' + docket).trim();
      how = `matched the order for ${fmtD(effDate(o))}`;
    } else {
      o = { id: 'o' + Date.now(), date, time, t, placed: date, note: 'Supagas docket ' + docket, arrived: true, arrivedOn: date, arrivedAt: time, when: 'pm', src: 'pod' };
      state.orders.push(o); how = 'no matching order, so it was logged as a new delivery';
    }
    state.pods.push({ docket, date, time, kg: Math.round(kg), file: podPending.file, order: o.id, added: Date.now() });
    editOrder = null; podPending = null; save(); render();
    toast(`${t.toFixed(2)} t delivered ${fmtD(date)} recorded (${how}). Add the level after the delivery as a Live now reading so the forecast restarts from it.`);
  }
  function podPanel() {
    const pend = podPending;
    const card = pend ? `<div id="podCard" class="banner" style="display:block;margin:12px 0 0"><b>Check what was read from ${esc(pend.file)}</b>
        <div class="form-row" style="margin-top:8px">
          <label class="fld"><span>Docket</span><input type="text" id="podDocket" value="${esc(pend.docket)}"></label>
          <label class="fld"><span>Delivered on</span><input type="date" id="podDate" value="${esc(pend.date)}"></label>
          <label class="fld"><span>Time</span><input type="time" id="podTime" value="${esc(pend.time)}"></label>
          <label class="fld"><span>Quantity (kg)</span><input type="number" id="podKg" step="1" min="0" value="${pend.kg === null ? '' : pend.kg}"></label>
          <button class="btn teal" data-act="podAdd">Add delivery</button> <button class="btn" data-act="podCancel">Cancel</button></div>
        ${pend.netKg !== null && pend.kg !== null && Math.abs(pend.netKg - pend.kg) > pend.kg * 0.01 ? `<p class="muted" style="font-size:12.5px;margin:6px 0 0">The docket's Net Delivery Total reads ${pend.netKg} — different from the line quantity. Check which one is right.</p>` : ''}
        <p class="muted" style="font-size:12.5px;margin:6px 0 0">Adding sets the confirmed delivery size for that day and ticks off the matching order as delivered.</p></div>` : '';
    const rows = state.pods.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 8).map((x) => `<span class="chip plain" title="${esc(x.file || '')}"><i></i>${fmtS(x.date)} · ${(x.kg / 1000).toFixed(2)} t · ${esc(x.docket || 'no docket')} <button class="btn small x" data-act="delPod" data-docket="${esc(x.docket)}" aria-label="Remove docket ${esc(x.docket)} from the list">×</button></span>`).join(' ');
    return `<div class="panel pad" style="margin-top:14px"><b>Supagas delivery dockets</b> <span class="muted" style="font-size:12.5px">· upload the proof-of-delivery PDF and the delivery is entered for you (you can also drop a PDF anywhere on the page)</span>
      <div style="margin-top:8px"><button class="btn teal" data-act="pickPod">Upload docket PDF</button></div>${card}
      ${rows ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${rows}</div>` : ''}</div>`;
  }
  $('#podFile').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; fs.forEach((f) => importPod(f)); });

  // drag and drop (the zone is re-created on every render, so listen on the page)
  const isFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  ['dragenter', 'dragover'].forEach((t) => window.addEventListener(t, (e) => {
    if (!isFiles(e)) return; e.preventDefault();
    const z = e.target.closest && e.target.closest('#drop'); const el = $('#drop'); if (el) el.classList.toggle('over', !!z);
  }));
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) { const el = $('#drop'); if (el) el.classList.remove('over'); } });
  window.addEventListener('drop', (e) => {
    if (!isFiles(e)) return; e.preventDefault();
    const el = $('#drop'); if (el) el.classList.remove('over');
    [...e.dataTransfer.files].forEach((f) => (/\.pdf$/i.test(f.name) || f.type === 'application/pdf' ? importPod(f) : importSheet(f)));   // anywhere on the page works, the zone just shows where
  });
  app.addEventListener('click', (e) => { if (e.target.closest('#drop')) $('#lbbFile').click(); });
  app.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.id === 'drop') { e.preventDefault(); $('#lbbFile').click(); } });

  $('#jsonFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!Array.isArray(j.readings) || typeof j.board !== 'object') throw new Error('not a Balter CO2 export');
      state = { ...state, readings: j.readings, board: j.board, overrides: j.overrides || {}, orders: j.orders || [], deliveryT: j.deliveryT || {}, events: j.events || [], notes: typeof j.notes === 'string' ? j.notes : (state.notes || ''), summary: typeof j.summary === 'string' ? j.summary : (state.summary || ''), invoices: j.invoices || state.invoices, settings: { ...DEFAULTS, ...(j.settings || {}) } };
      save(); render(); toast('Data imported');
    } catch (err) { toast('Could not import: ' + err.message); }
  });

  $('#copyBtn').addEventListener('click', async () => {
    const t = summaryText();
    try { await navigator.clipboard.writeText(t); toast('Order summary copied'); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('Order summary copied'); } catch (_) { toast('Copy not available here'); } ta.remove(); }
  });
  $('#emailBtn').addEventListener('click', () => { if (!C) return; openEmail(); });
  $('#printBtn').addEventListener('click', () => window.print());

  /* bubbles */
  (function () {
    const host = $('#bubbles'); if (!host) return;
    for (let i = 0; i < 18; i++) {
      const s = document.createElement('span'), sz = 8 + Math.random() * 26;
      s.style.cssText = `left:${Math.random() * 100}%;width:${sz}px;height:${sz}px;animation-duration:${14 + Math.random() * 16}s;animation-delay:${-Math.random() * 24}s`;
      host.appendChild(s);
    }
  })();

  render();
  pull();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });
})();
