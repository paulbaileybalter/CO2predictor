/* Loads model.js and app.js with the Supagas changes applied:
   - wording: "confirm delivery" instead of "order by" (Supagas deliver from tank telemetry, so there is nothing to order)
   - confirmations are never due on a weekend: a Saturday or Sunday date moves back to the Friday before
   If anything goes wrong here, the unchanged files are used instead. */
(function () {
  var APP = 'app.js?v=2026-11-19.2';
  var MODEL = 'model.js?v=2026-11-19.2';
  var APP_RULES = [
    ['Place the order', 'Confirm the delivery with Supagas'],       // before the "order by" rules, which would otherwise catch "Place the order by"
    ['Order by', 'Confirm delivery by'],
    ['order by', 'confirm delivery by'],
    ['NOT YET ORDERED', 'NOT YET CONFIRMED'],
    ['Order was due ', 'Delivery confirmation was due '],
    [' \u2014 call the supplier now', ' \u2014 call Supagas now'],
    ["I've placed this order", "I've confirmed this delivery"],
    ['Next load to order', 'Next load'],
    ['you need to order', 'you want to confirm the delivery'],
    ['Order notice (days)', 'Confirmation notice (days)'],
    // the notice shown next to the date is the real gap between confirming and delivery (longer when it moves to a Friday)
    ["plural(set.lead, 'day')} notice", "plural(M.diffDays(p.orderBy, p.d), 'day')} notice"]
  ];
  var MODEL_RULES = [
    ['orderBy: addDays(r.d, -cfg.lead)',
     'orderBy: (function (d) { var w = dow(d); return w === 6 ? addDays(d, -1) : w === 0 ? addDays(d, -2) : d; })(addDays(r.d, -cfg.lead))']
  ];
  function patch(src, rules, label) {
    var out = src;
    rules.forEach(function (r) {
      if (out.indexOf(r[0]) < 0) console.warn(label + ': rule not matched:', r[0]);
      out = out.split(r[0]).join(r[1]);
    });
    return out;
  }
  function get(u) {
    return fetch(u, { credentials: 'same-origin' }).then(function (r) { if (!r.ok) throw new Error(u + ' ' + r.status); return r.text(); });
  }
  function run(text, name) {
    var s = document.createElement('script');
    s.text = text + '\n//# sourceURL=' + name;
    document.body.appendChild(s);
  }
  function plain() {
    var s = document.createElement('script');
    s.src = APP;
    document.body.appendChild(s);
  }
  Promise.all([get(MODEL), get(APP)])
    .then(function (r) {
      var model = patch(r[0], MODEL_RULES, 'model.js');
      try { new Function(model); } catch (e) { console.warn('model.js patch skipped:', e); model = null; }
      if (model && model !== r[0]) run(model, 'model.js');          // replaces window.CO2 before app.js picks it up
      run(patch(r[1], APP_RULES, 'app.js'), 'app.js');
      // safety net: if the changed app has not drawn the page after a few seconds, go back to the original files
      setTimeout(function () {
        var a = document.getElementById('app');
        if (a && a.querySelector('.loading')) {
          console.warn('Changed app did not start; loading the original');
          var m = document.createElement('script');
          m.src = MODEL;
          m.onload = plain;
          document.body.appendChild(m);
        }
      }, 6000);
    })
    .catch(function (err) {
      console.warn('Using original app.js:', err);
      plain();
    });
})();
