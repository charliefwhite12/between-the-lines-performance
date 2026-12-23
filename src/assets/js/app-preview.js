// Interactive athlete-app preview: tick off exercises, log weights.
(function () {
  document.querySelectorAll('.lg-screen').forEach(function (screen) {
    var ring = screen.querySelector('.lg-ring'), count = screen.querySelector('.lg-count');
    function update() {
      var all = screen.querySelectorAll('.lg-ex').length, d = screen.querySelectorAll('.lg-ex.done').length;
      count.textContent = d; ring.style.setProperty('--p', Math.round(d / all * 100));
    }
    screen.addEventListener('click', function (e) {
      var b = e.target.closest('.lg-check'); if (!b) return;
      var on = b.closest('.lg-ex').classList.toggle('done'); b.setAttribute('aria-pressed', on); update();
    });
    screen.addEventListener('input', function (e) {
      if (e.target.matches('input')) e.target.value = e.target.value.replace(/[^0-9]/g, '');
    });
    update();
  });
})();
