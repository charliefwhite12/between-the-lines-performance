// Opens and closes the phone menu. A file rather than inline, because the sign-in pages only run scripts from files.
(function () {
  var b = document.querySelector('.nav-toggle'), n = document.getElementById('site-nav');
  if (!b || !n) return;
  b.addEventListener('click', function () {
    var open = n.classList.toggle('open');
    b.setAttribute('aria-expanded', open);
    b.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  });
})();
