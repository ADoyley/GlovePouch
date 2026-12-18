/* Digital Glove Box — service worker (works offline after the first visit).

   Two caches:
   1. APP SHELL (precached when the app is installed): every page, style and
      app script. All small (about 0.3 MB in total), so installing is quick
      even on a slow connection or a phone with little storage.
   2. RUNTIME (filled on first use): the big third-party files, i.e. pdf.js
      and its worker (about 1.8 MB), the QR reader jsQR (about 250 KB) and
      jQuery from its CDN. They're stored the first time a page uses them,
      then served from the phone, also offline. Once a real document is saved,
      the dashboard asks for the PDF reader to be stored in the background
      ("dgb-keep" message below), so the hand-over viewer works with no signal.
      This cache keeps its name across app updates (the files have their
      version in their path), so updating the app doesn't re-download them.
*/
var CACHE_NAME = "dgb-shell-v18"; // bump this whenever the file list changes
var RUNTIME_CACHE = "dgb-runtime-v1";
var SHELL_FILES = [
  "./index.html",
  "./manifest.json",
  "./src/pages/intro.html",
  "./src/pages/profile.html",
  "./src/pages/documents.html",
  "./src/pages/dashboard.html",
  "./src/pages/terms.html",
  "./src/css/base.css",
  "./src/css/lock.css",
  "./src/css/intro.css",
  "./src/css/profile.css",
  "./src/css/documents.css",
  "./src/css/dashboard.css",
  "./src/css/settings.css",
  "./src/css/navbar.css",
  "./src/css/terms.css",
  "./src/js/theme.js",
  "./src/js/doc-order.js",
  "./src/js/storage.js",
  "./src/js/register-sw.js",
  "./src/js/profile.js",
  "./src/js/documents.js",
  "./src/js/dashboard.js",
  "./src/js/settings.js",
  "./src/js/navbar.js",
  "./src/js/doc-rules.js",
  "./src/js/doc-sig.js",
  "./src/js/doc-check.js",
  "./src/js/pdf-loader.js",
  "./src/js/secure-store.js",
  "./src/js/vehicle-check.js",
  "./src/js/lock-guard.js",
  "./src/js/loader.js",
  "./src/js/device-lock.js",
  "./src/js/device-lock-core.js",
  "./src/js/lock-screen.js",
  "./src/js/doc-viewer.js",
  "./src/js/landscape.js",
  "./src/css/doc-viewer.css",
  "./src/js/layout.js",
  "./src/css/layout.css",
  "./src/assets/icons/icon-192.png",
  "./src/assets/icons/icon-512.png",
  "./src/assets/icons/icon-maskable-512.png",
  "./src/assets/icons/apple-touch-icon.png",
  "./src/assets/icons/favicon.png",
  "./src/assets/icons/favicon.svg"
];

// Files that may go into the runtime cache: vendored libraries and the jQuery CDN.
function isRuntimeFile(url) {
  return url.indexOf("/src/js/vendor/") !== -1 ||
    url.indexOf("https://code.jquery.com/") === 0;
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(SHELL_FILES);
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (key) {
          return key !== CACHE_NAME && key !== RUNTIME_CACHE;
        }).map(function (key) {
          return caches.delete(key);
        })
      );
    })
  );
  self.clients.claim();
});

// Store a copy of a good response in the runtime cache.
function keep(request, response) {
  if (response && (response.ok || response.type === "opaque") && isRuntimeFile(request.url)) {
    var copy = response.clone();
    caches.open(RUNTIME_CACHE).then(function (cache) { cache.put(request, copy); });
  }
  return response;
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") {
    return;
  }
  // Pages are matched without their ?query, so links like
  // documents.html?add=fitness also open offline.
  var options = request.mode === "navigate" ? { ignoreSearch: true } : undefined;
  event.respondWith(
    caches.match(request, options).then(function (cached) {
      // Cache-first: the app shell and anything already stored at runtime;
      // otherwise the network (keeping big library files for next time).
      return cached || fetch(request).then(function (response) {
        return keep(request, response);
      });
    })
  );
});

// The page can ask for files to be kept for offline use:
// postMessage({ type: "dgb-keep", urls: [...] }) (see loader.js keepOffline).
// Only our own app files and the jQuery CDN file are accepted, and nothing
// is fetched twice.
self.addEventListener("message", function (event) {
  var data = event.data || {};
  if (data.type !== "dgb-keep" || !Array.isArray(data.urls)) {
    return;
  }
  var own = data.urls.filter(function (url) {
    return typeof url === "string" &&
      (url.indexOf(self.location.origin + "/") === 0 || isRuntimeFile(url));
  });
  event.waitUntil(
    caches.open(RUNTIME_CACHE).then(function (cache) {
      return Promise.all(own.map(function (url) {
        return caches.match(url).then(function (hit) {
          if (hit) { return null; }
          return fetch(url).then(function (response) {
            if (response.ok) { return cache.put(url, response); }
            return null;
          }).catch(function () { return null; });
        });
      }));
    })
  );
});
