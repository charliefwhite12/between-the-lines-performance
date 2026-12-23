// Marks the training phase that is running today on the home page's season plan.
(function () {
  var d = new Date(), md = (d.getMonth() + 1) * 100 + d.getDate();
  var now = md >= 1201 || md < 215 ? 'winter' : md < 316 ? 'preseason' : md < 601 ? 'in-season' : md < 901 ? 'summer' : 'fall';
  var li = document.querySelector('[data-phase="' + now + '"]');
  if (!li) return;
  li.classList.add('now'); li.setAttribute('aria-current', 'date');
  li.querySelector('.phase-when').insertAdjacentHTML('beforeend', '<b class="mark">On now</b>');
})();
