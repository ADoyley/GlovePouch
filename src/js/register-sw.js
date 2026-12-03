/* Register the root service worker when the page is served over http(s). */
(function () {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  var onAPage = window.location.pathname.indexOf("/src/pages/") !== -1;
  var swUrl = onAPage ? "../../sw.js" : "./sw.js";
  navigator.serviceWorker.register(swUrl).catch(function () {
    // Ignore failures (for example, opening a file:// page).
  });

  // jQuery comes from its CDN. Ask the service worker to keep a copy (it
  // skips this if it already has one), so every page also works offline.
  // Must match the <script> tag in the pages exactly.
  var JQUERY = "https://code.jquery.com/jquery-3.7.1.min.js";
  navigator.serviceWorker.ready.then(function (reg) {
    if (reg.active) {
      reg.active.postMessage({ type: "dgb-keep", urls: [JQUERY] });
    }
  }).catch(function () {});
})();
