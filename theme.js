/* Applies the saved colour theme before the page paints, so there is no flash.
   Loaded from <head>; the toggle itself lives in app.js. "auto" (nothing saved) follows the system. */
(function () {
  try {
    var t = localStorage.getItem('jobhunt.theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) { /* storage blocked: stay on auto */ }
})();
