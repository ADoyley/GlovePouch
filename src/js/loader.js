/*
 * Loads scripts and styles only when they are needed ("lazy loading").
 *
 * Why: phones with little memory open the app faster when each page only
 * downloads and runs what it shows. Heavier parts (the PDF reader, the
 * document checks, the hand-over viewer, the passkey code, the settings
 * drawer) arrive the first time you use them, then stay ready.
 *
 *   DGBLoad.use("viewer").then(function () { DGBViewer.open(...); });
 *
 * Every file is fetched once: asking again returns the same promise.
 * If a load fails (for example offline before the file was ever cached),
 * the next call tries again.
 *
 * Paths are relative to the src/ folder, worked out from where this file
 * lives, so the same names work from index.html and from src/pages/.
 */
window.DGBLoad = (function () {
  "use strict";

  var me = document.currentScript;
  var SRC = new URL("../", me ? me.src : window.location.href); // .../src/
  var files = {};    // path -> promise (one download per file)
  var modules = {};  // module name -> promise

  // What each module needs, in the order it must run. "has" names the global
  // a script creates: if it already exists (the page loaded it with a normal
  // <script> tag) the file is skipped.
  var MODULES = {
    store: [{ js: "js/secure-store.js", has: "DGBStore" }],
    lockCore: ["store", { js: "js/device-lock-core.js", has: "DGBLockCore" }],
    pdf: [{ js: "js/pdf-loader.js", has: "DGBPdf" }],
    vehicle: [{ js: "js/vehicle-check.js", has: "DGBVehicle" }],
    viewer: ["pdf", { css: "css/doc-viewer.css" }, { js: "js/doc-viewer.js", has: "DGBViewer" }],
    checks: ["pdf", "vehicle",
      { js: "js/doc-rules.js", has: "DGB_RULES" },
      { js: "js/doc-sig.js", has: "DGBSig" },
      { js: "js/doc-check.js", has: "DGBCheck" }],
    settings: [{ css: "css/settings.css" }, { js: "js/settings.js", has: "DGBSettings" }]
  };

  // ---------- device hints ----------
  // navigator.deviceMemory is in GB, rounded (0.25 ... 8). Only some browsers
  // (Chrome, Edge, Samsung Internet) report it; others count as "not low".
  var memory = navigator.deviceMemory || 0;
  var lowMemory = memory > 0 && memory <= 2;
  // Save-Data (data saver switched on) or the newer prefers-reduced-data.
  var saveData = !!(navigator.connection && navigator.connection.saveData) ||
    !!(window.matchMedia && window.matchMedia("(prefers-reduced-data: reduce)").matches);

  function url(path) { return new URL(path, SRC).href; }

  // ---------- one file ----------
  function script(path) {
    if (!files[path]) {
      files[path] = new Promise(function (resolve, reject) {
        var el = document.createElement("script");
        el.src = url(path);
        el.async = false;   // several at once still run in the order added
        el.onload = function () { resolve(); };
        el.onerror = function () {
          delete files[path];   // allow a retry later
          el.remove();
          reject(new Error("Couldn't load " + path + ". Check your connection and try again."));
        };
        document.head.appendChild(el);
      });
    }
    return files[path];
  }

  function style(path) {
    if (!files[path]) {
      files[path] = new Promise(function (resolve, reject) {
        var el = document.createElement("link");
        el.rel = "stylesheet";
        el.href = url(path);
        el.onload = function () { resolve(); };
        el.onerror = function () {
          delete files[path];
          el.remove();
          reject(new Error("Couldn't load " + path));
        };
        // Insert BEFORE layout.css, which must stay last so its phone-sideways
        // and desktop rules still win over the page styles.
        var last = document.querySelector('link[href$="layout.css"]');
        document.head.insertBefore(el, last);
      });
    }
    return files[path];
  }

  // ---------- a module (a group of files) ----------
  function flatten(name, out, seen) {
    seen = seen || {};
    if (seen[name]) { return out; }
    seen[name] = true;
    (MODULES[name] || []).forEach(function (item) {
      if (typeof item === "string") { flatten(item, out, seen); } else { out.push(item); }
    });
    return out;
  }

  function use(name) {
    if (!MODULES[name]) { return Promise.reject(new Error("Unknown module " + name)); }
    if (!modules[name]) {
      // Start every download at once; scripts still run in order.
      var jobs = flatten(name, []).map(function (item) {
        if (item.css) { return style(item.css); }
        if (item.has && window[item.has]) { return Promise.resolve(); }
        return script(item.js);
      });
      modules[name] = Promise.all(jobs).catch(function (error) {
        delete modules[name];
        throw error;
      });
    }
    return modules[name];
  }

  // Start loading in the background without waiting (e.g. when a finger
  // touches a button, so the code is ready by the time the tap finishes).
  function preload(name) { use(name).catch(function () {}); }

  // ---------- keep big files for offline use ----------
  // Asks the service worker (sw.js) to store files in its runtime cache, so
  // a saved document can still be shown with no signal. Skipped when data
  // saver is on; the files then get cached the first time they're used.
  function keepOffline(paths) {
    if (saveData || !navigator.serviceWorker) { return; }
    var whenIdle = window.requestIdleCallback || function (fn) { return setTimeout(fn, 2000); };
    whenIdle(function () {
      navigator.serviceWorker.ready.then(function (reg) {
        if (reg.active) {
          reg.active.postMessage({ type: "dgb-keep", urls: paths.map(url) });
        }
      }).catch(function () {});
    });
  }

  return {
    use: use,
    preload: preload,
    script: script,
    style: style,
    url: url,
    keepOffline: keepOffline,
    lowMemory: lowMemory,
    saveData: saveData
  };
})();
