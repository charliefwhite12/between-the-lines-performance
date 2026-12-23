// Says, in words, where the training year is right now and what comes next.
// The dates are the five phases shown on the home page. Pages carry a plain
// sentence that stays if this can't run.
(function () {
  var d = new Date(), md = (d.getMonth() + 1) * 100 + d.getDate();
  var PHASES = [
    { id: 'winter', from: 1201, say: 'Winter is the main development window, and it closes when preseason starts in February.' },
    { id: 'preseason', from: 215, to: 315, say: 'Preseason is here. These are the last weeks to turn strength into game speed.' },
    { id: 'in-season', from: 316, to: 531, say: 'The season is on. Train now so you finish it as strong as you started.' },
    { id: 'summer', from: 601, to: 831, say: 'Summer is when the base gets built, and fall training starts in September.' },
    { id: 'fall', from: 901, to: 1130, say: 'Fall strength work is on now. Winter, the main development window, opens in December.' }
  ];
  var now = PHASES.filter(function (p) { return p.to && md >= p.from && md <= p.to; })[0] || PHASES[0];
  document.querySelectorAll('[data-season-now]').forEach(function (el) { el.textContent = now.say; });
  var li = document.querySelector('[data-phase="' + now.id + '"]');
  if (li) {
    li.classList.add('now'); li.setAttribute('aria-current', 'date');
    li.querySelector('.phase-when').insertAdjacentHTML('beforeend', '<b class="mark">On now</b>');
  }
})();
