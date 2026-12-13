// Age gate + deferred media. Content stays in the DOM (so crawlers can read it);
// third-party video players are only requested after the visitor confirms 18+.
(function () {
  var KEY = 'mrbx-age-ok';
  var root = document.documentElement;
  function loadEmbeds() {
    document.querySelectorAll('iframe[data-src]').forEach(function (f) {
      f.src = f.getAttribute('data-src');
      f.removeAttribute('data-src');
    });
  }
  function confirmed() {
    try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; }
  }
  if (confirmed()) { root.classList.add('age-ok'); loadEmbeds(); return; }
  var yes = document.getElementById('age-yes');
  if (yes) {
    yes.addEventListener('click', function () {
      try { localStorage.setItem(KEY, '1'); } catch (e) {}
      root.classList.add('age-ok');
      loadEmbeds();
    });
    yes.focus();
  }
})();
