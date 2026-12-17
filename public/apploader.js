/* Loads app.js with the Supagas wording applied ("confirm delivery" instead of "order by").
   Supagas deliver from tank telemetry, so there is nothing to order: the site now prompts you to confirm the delivery with them.
   If anything goes wrong here, the unchanged app.js is loaded instead. */
(function () {
  var SRC = 'app.js?v=2026-11-19.2';
  var RULES = [
    ['Place the order', 'Confirm the delivery with Supagas'],       // before the "order by" rules, which would otherwise catch "Place the order by"
    ['Order by', 'Confirm delivery by'],
    ['order by', 'confirm delivery by'],
    ['NOT YET ORDERED', 'NOT YET CONFIRMED'],
    ['Order was due ', 'Delivery confirmation was due '],
    [' — call the supplier now', ' — call Supagas now'],
    ["I've placed this order", "I've confirmed this delivery"],
    ['Next load to order', 'Next load'],
    ['you need to order', 'you want to confirm the delivery']
  ];
  function run(text, name) {
    var s = document.createElement('script');
    s.text = text + '\n//# sourceURL=' + name;
    document.body.appendChild(s);
  }
  fetch(SRC, { credentials: 'same-origin' })
    .then(function (r) { if (!r.ok) throw new Error('app.js ' + r.status); return r.text(); })
    .then(function (src) {
      var out = src;
      RULES.forEach(function (r) {
        if (out.indexOf(r[0]) < 0) console.warn('wording rule not matched:', r[0]);
        out = out.split(r[0]).join(r[1]);
      });
      run(out, 'app.js');
      // safety net: if the reworded app has not drawn the page after a few seconds, load the unchanged one
      setTimeout(function () {
        var a = document.getElementById('app');
        if (a && a.querySelector('.loading')) {
          console.warn('Reworded app.js did not start; loading the original');
          var s = document.createElement('script');
          s.src = SRC;
          document.body.appendChild(s);
        }
      }, 6000);
    })
    .catch(function (err) {
      console.warn('Using original app.js:', err);
      var s = document.createElement('script');
      s.src = SRC;
      document.body.appendChild(s);
    });
})();
