/* Adds a delivery time (and "time to be confirmed") to the Log order form.
   Works alongside app.js: after an order is logged it opens that order's own date/time editor,
   sets the time and saves, so the plan, chart and orders table all treat it like any edited delivery. */
(function () {
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtD(iso) {
    var p = iso.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return DOW[d.getUTCDay()] + ' ' + p[2] + ' ' + MON[p[1] - 1];
  }
  function field(label, input) {
    var l = document.createElement('label');
    l.className = 'fld';
    var s = document.createElement('span');
    s.textContent = label;
    l.appendChild(s);
    l.appendChild(input);
    return l;
  }
  function inject() {
    var d = document.getElementById('orDate');
    if (!d || document.getElementById('orTime')) return;
    var after = d.closest('label') || d.parentNode;
    var t = document.createElement('input');
    t.type = 'time'; t.id = 'orTime';
    t.title = 'Leave blank for the usual 9 pm. A time before noon puts the load in ahead of that day\'s use.';
    var timeLab = field('Delivery time', t);
    var c = document.createElement('input');
    c.type = 'checkbox'; c.id = 'orTbc';
    var tbcLab = field('Time TBC', c);
    after.insertAdjacentElement('afterend', tbcLab);
    after.insertAdjacentElement('afterend', timeLab);
  }
  function readState() {
    try { return JSON.parse(localStorage.getItem('balterCo2.v1')) || {}; } catch (e) { return {}; }
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  async function apply(date, tm, tbc) {
    await sleep(250);
    var orders = (readState().orders || []).filter(function (o) { return o.date === date && !o.arrived; });
    if (!orders.length) return;
    orders.sort(function (a, b) { return (+b.id.slice(1) || 0) - (+a.id.slice(1) || 0); });
    var o = orders[0];
    if (!(Date.now() - (+o.id.slice(1) || 0) < 15000)) return;            // only the order that was just logged
    var btn = document.querySelector('[data-act="editOrder"][data-id="' + o.id + '"]');
    if (!btn) return;                                                       // not in the schedule (e.g. dated today or in the past)
    btn.click();
    await sleep(150);
    var te = document.getElementById('edT-' + o.id), be = document.getElementById('edB-' + o.id), sv = document.querySelector('[data-act="saveOrderEdit"]');
    if (!te || !sv) return;
    if (tm) te.value = tm;
    if (be) be.checked = !!tbc;
    sv.click();
    // rescheduling adds a "did not arrive" note: wait for it to show, then drop it (this is a new order, not a late one)
    for (var i = 0; i < 30; i++) {
      await sleep(200);
      var fresh = (readState().events || []).filter(function (x) { return x.d === date && /^ev\d+$/.test(x.id) && Date.now() - (+x.id.slice(2)) < 30000 && /now expected|back on schedule/.test(x.text || ''); });
      var done = false;
      fresh.forEach(function (x) {
        var ev = document.querySelector('[data-act="delEvent"][data-id="' + x.id + '"]');
        if (ev) { ev.click(); done = true; }
      });
      if (done) break;
    }
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-act="addOrder"]');
    if (!b) return;
    var d = document.getElementById('orDate'), t = document.getElementById('orTime'), c = document.getElementById('orTbc');
    var date = d && d.value, tm = t && t.value, tbc = !!(c && c.checked);
    if (!date || ((!tm || tm === '21:00') && !tbc)) return;
    apply(date, tm || '', tbc);
  }, true);
  // The "Notes for this plan" box is hidden (not removed, so the rest of the page keeps working).
  function hideNotes() {
    var box = document.getElementById('notesBox');
    if (!box) return;
    box.style.display = 'none';
    var p = box.previousElementSibling;
    if (p && /Notes for this plan/i.test(p.textContent || '')) p.style.display = 'none';
  }
  new MutationObserver(function () { inject(); hideNotes(); }).observe(document.body, { childList: true, subtree: true });
  inject();
  hideNotes();
})();
