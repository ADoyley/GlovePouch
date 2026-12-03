/*
 * Lock guard: keeps the app's pages behind Device unlock.
 *
 * Load it in the <head> of every private page (dashboard, documents, profile,
 * intro), right after theme.js, WITHOUT defer, so a locked visitor is sent to
 * the lock screen before anything is drawn.
 *
 * How "unlocked" works
 *  - Device unlock settings live in localStorage "dgb_lock" (no secrets in it).
 *  - After a successful unlock, device-lock.js puts a random session id in
 *    sessionStorage ("dgb_sid") and the time of last use ("dgb_active").
 *    sessionStorage is wiped when the app/tab is closed.
 *  - The app locks itself when it has been in the background (or unused) for
 *    AUTO_LOCK_MS. Locking deletes the session id and the unlocked copy of the
 *    vault key (see secure-store.js), then goes back to the lock screen.
 */
(function () {
  "use strict";

  var AUTO_LOCK_MS = 5 * 60 * 1000; // 5 minutes
  var LOCK_PAGE = new URL("../../index.html", window.location.href).href;

  function config() {
    try {
      return JSON.parse(localStorage.getItem("dgb_lock") || "null");
    } catch (e) {
      return null;
    }
  }

  function isUnlocked() {
    var last = Number(sessionStorage.getItem("dgb_active")) || 0;
    return !!sessionStorage.getItem("dgb_sid") && Date.now() - last < AUTO_LOCK_MS;
  }

  function touch() {
    sessionStorage.setItem("dgb_active", String(Date.now()));
  }

  // Delete the unlocked key copy without creating the database if it's missing.
  function forgetSessionKey(done) {
    var finished = false;
    function finish() {
      if (!finished) {
        finished = true;
        if (done) { done(); }
      }
    }
    try {
      var req = indexedDB.open("dgb-vault");
      req.onupgradeneeded = function () { req.transaction.abort(); }; // no vault: don't create one
      req.onsuccess = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("keys")) { db.close(); finish(); return; }
        var t = db.transaction("keys", "readwrite");
        t.objectStore("keys").delete("session");
        t.oncomplete = t.onerror = t.onabort = function () { db.close(); finish(); };
      };
      req.onerror = finish;
    } catch (e) {
      finish();
    }
    setTimeout(finish, 1500); // never get stuck on the way to the lock screen
  }

  function lock(reason) {
    sessionStorage.removeItem("dgb_sid");
    sessionStorage.removeItem("dgb_active");
    document.documentElement.style.visibility = "hidden";
    forgetSessionKey(function () {
      window.location.replace(LOCK_PAGE + "?locked=" + encodeURIComponent(reason || "1"));
    });
  }

  window.DGBGuard = { lock: lock, AUTO_LOCK_MS: AUTO_LOCK_MS, isUnlocked: isUnlocked };

  var cfg = config();
  if (!cfg || !cfg.enabled) {
    return; // Device unlock isn't turned on
  }

  if (!isUnlocked()) {
    lock("1");
    return;
  }
  touch();

  // Keep "last used" fresh while the app is on screen.
  setInterval(function () {
    if (document.visibilityState === "visible") {
      touch();
    }
  }, 15000);

  // Coming back from the background: lock if it's been too long.
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") {
      if (!isUnlocked()) {
        lock("timeout");
      } else {
        touch();
      }
    } else {
      touch(); // the background clock starts now
    }
  });

  // Back/forward cache: a page restored from history must be checked again.
  window.addEventListener("pageshow", function (event) {
    if (event.persisted && !isUnlocked()) {
      lock("timeout");
    }
  });
})();
