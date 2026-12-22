// Sends a visitor of the root page to the language of their browser. The two links on the page work without this script.
(function () {
  var langs =
    navigator.languages && navigator.languages.length
      ? navigator.languages
      : [navigator.language || 'en'];
  var first = String(langs[0] || 'en').toLowerCase();
  location.replace((first.indexOf('es') === 0 ? 'es' : 'en') + '/index.html');
})();
