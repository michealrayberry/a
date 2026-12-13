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

// Repost buttons: copy link, and the device share sheet where available.
document.querySelectorAll('.share').forEach(function (box) {
  var url = box.getAttribute('data-share-url');
  var title = box.getAttribute('data-share-title');
  var copy = box.querySelector('[data-copy]');
  if (copy) copy.addEventListener('click', function () {
    var done = function () { copy.textContent = 'Link copied'; };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, function () {});
  });
  var native = box.querySelector('[data-native]');
  if (native && navigator.share) {
    native.hidden = false;
    native.addEventListener('click', function () { navigator.share({ title: title, url: url }).catch(function () {}); });
  }
});
