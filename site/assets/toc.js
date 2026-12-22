// Marks, in the table of contents of a page, the section being read. The links work without this script.
(function () {
  var links = Array.prototype.slice.call(document.querySelectorAll('.toc a'));
  if (!links.length || !('IntersectionObserver' in window)) return;
  var byId = {};
  links.forEach(function (a) {
    byId[decodeURIComponent(a.getAttribute('href').slice(1))] = a;
  });
  var heads = Object.keys(byId)
    .map(function (id) {
      return document.getElementById(id);
    })
    .filter(Boolean);
  var current = null;
  var visible = {};
  function mark() {
    var first = heads.filter(function (h) {
      return visible[h.id];
    })[0];
    if (!first || first.id === current) return;
    if (current) byId[current].removeAttribute('aria-current');
    current = first.id;
    byId[current].setAttribute('aria-current', 'true');
  }
  var obs = new IntersectionObserver(
    function (entries) {
      entries.forEach(function (e) {
        visible[e.target.id] = e.isIntersecting;
      });
      mark();
    },
    { rootMargin: '-80px 0px -65% 0px' },
  );
  heads.forEach(function (h) {
    obs.observe(h);
  });
})();
