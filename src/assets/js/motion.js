// Plays each section's entrance once as it scrolls into view. Does nothing for
// visitors who ask for reduced motion or whose browser can't run it.
(function () {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window) || !Element.prototype.animate) return;
  var EASE = 'cubic-bezier(.16,1,.3,1)';
  var KINDS = {
    rise: { on: '.statement p, .statement .btn, .sec-head > *, .pair > *, .cards > *, .levels-head, .levels-grid > *, .phases > *, .app-copy > *, .track.glass, .track-steps > *, .coach-copy > *, .levels > *, .members .glass, .cta-row > *, .offers > *, .docs > *, .compare tr, .qa details, .band h2, .band .lede, .story-grid > *, .cred-list > *, .employment h2, .coach h2, .plate-body, .panel, .form .field',
      from: { opacity: 0, translate: '0 2rem' }, ms: 800 },
    roll: { on: '.plate-logo', from: { opacity: 0, scale: '.4', rotate: '-160deg' }, ms: 1100 },
    wipe: { on: '.coach-photo img, .contact-side .photo, .about-hero-photo img', from: { opacity: 0, clipPath: 'inset(0 0 100% 0 round 1.5rem)' }, to: { opacity: 1, clipPath: 'inset(0 0 0% 0 round 1.5rem)' }, ms: 1200 },
    stage: { on: '.app-stage, .phases-wrap' }
  };
  var kindOf = new Map();

  function show(el, i) {
    var k = KINDS[kindOf.get(el)];
    el.classList.remove('mv'); el.classList.add('mv-in');
    if (k.from) el.animate(k.to ? [k.from, k.to] : [k.from, {}], { duration: k.ms, delay: i * 90, easing: EASE, fill: 'backwards' });
    if (el.matches('.app-stage')) demo(el);
  }

  var io = new IntersectionObserver(function (entries) {
    var seen = new Map();
    entries.forEach(function (e) {
      var el = e.target;
      if (!e.isIntersecting) {
        // Already scrolled past (a jump link or a refresh partway down): just show it.
        if (e.boundingClientRect.bottom < 0) { el.classList.remove('mv'); el.classList.add('mv-in'); io.unobserve(el); }
        return;
      }
      var n = seen.get(el.parentNode) || 0; seen.set(el.parentNode, n + 1);
      io.unobserve(el); show(el, Math.min(n, 7));
    });
  }, { rootMargin: '0px 0px -8% 0px' });

  Object.keys(KINDS).forEach(function (name) {
    document.querySelectorAll(KINDS[name].on).forEach(function (el) {
      if (kindOf.has(el)) return;
      kindOf.set(el, name); el.classList.add(name === 'stage' ? 'mv-stage' : 'mv'); io.observe(el);
    });
  });

  // Main buttons: the two lines close in once as each one comes on screen (buttons.css).
  var btns = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { if (e.isIntersecting) { btns.unobserve(e.target); e.target.classList.add('btn-in'); } });
  }, { threshold: 1 });
  document.querySelectorAll('.btn:not(.secondary, .google, .alt)').forEach(function (b) { btns.observe(b); });

  // App preview: tick off the next exercise once, unless the visitor is already using it.
  function demo(stage) {
    var used = false;
    stage.addEventListener('pointerdown', function () { used = true; });
    stage.addEventListener('focusin', function () { used = true; });
    setTimeout(function () {
      var b = stage.querySelector('.lg-ex:not(.done) .lg-check');
      if (b && !used) b.click();
    }, 2600);
  }

  // Scrolling: a frosted header, and the hero photo moving a little slower than the page.
  var header = document.querySelector('.site-header'), heroBg = document.querySelector('.hero-bg');
  var queued = false;
  function onScroll() {
    queued = false;
    var y = window.scrollY;
    if (header) header.classList.toggle('is-scrolled', y > 12);
    if (heroBg && y < innerHeight * 1.2) heroBg.style.translate = '0 ' + (y * 0.28).toFixed(1) + 'px';
  }
  addEventListener('scroll', function () { if (!queued) { queued = true; requestAnimationFrame(onScroll); } }, { passive: true });
  addEventListener('resize', onScroll);
  onScroll();

  // Cards: a soft light follows the pointer (mouse and trackpad only).
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
    document.querySelectorAll('.glass-hover, .track.glass, .members .glass, .offers > *').forEach(function (card) {
      var shine = document.createElement('span'); shine.className = 'mv-shine'; shine.setAttribute('aria-hidden', 'true');
      card.classList.add('mv-lit'); card.appendChild(shine);
      card.addEventListener('pointermove', function (e) {
        var r = card.getBoundingClientRect();
        card.style.setProperty('--mx', (e.clientX - r.left) + 'px'); card.style.setProperty('--my', (e.clientY - r.top) + 'px');
      });
    });
  }
})();
