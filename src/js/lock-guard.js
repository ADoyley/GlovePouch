/*
 * Lock guard: keeps the app's pages behind Device unlock, and sends you back
 * to the start screen when you leave the app.
 *
 * Load it in the <head> of every page except index.html, right after
 * theme.js, WITHOUT defer, so a locked visitor is sent to the lock screen
 * before anything is drawn. Public pages (terms) load it with
 * data-public: they get "return to start" but no unlock gate.
 *
 * How "unlocked" works
 *  - Device unlock settings live in localStorage "dgb_lock" (no secrets in it).
 *  - After a successful unlock, device-lock.js puts a random session id in
 *    sessionStorage ("dgb_sid") and the time of last use ("dgb_active").
 *    sessionStorage is wiped when the app/tab is closed.
 *  - The app locks itself when it has been in the background (or unused) for
 *    AUTO_LOCK_MS. Locking deletes the session id and the unlocked copy of the
 *    vault key (see secure-store.js), then goes back to the lock screen.
 *
 * Return to start when you leave the app (always on; it used to be a
 * Settings switch, removed in v16)
 *  - Leaving = the page is hidden (switching apps, home, screen off, a call
 *    answered, a notification tapped). On the way out a navy cover with the
 *    pouch logo goes over the page at once, so the app switcher picture
 *    doesn't show documents.
 *  - Coming back after 1 second or more: straight to index.html with
 *    location.replace (Back can't return to the old page). With Device unlock
 *    on you must unlock again.
 *  - Things that are part of normal use don't count: the file picker or
 *    camera, links that open the official site, the share sheet and the
 *    face/fingerprint prompt. Those call DGBAway.expect() first.
 *    Turning the screen / full screen (the landscape viewer, v18) use the
 *    narrower DGBAway.expect("screen"): never treated as leaving.
 *  - The police hand-over viewer always returns to start, so the document
 *    is never left on screen.
 *  - First-time setup: until a document is saved there's nothing private on
 *    screen, so leaving (e.g. to find a certificate in your email) covers the
 *    page but keeps you where you were. With Device unlock already set up,
 *    the 5-minute timer below still locks the app.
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

  // =====================================================================
  // Leaving the app -> back to the start screen
  // =====================================================================
  var START_PAGE = new URL("../../index.html", window.location.href).href;
  var MIN_AWAY_MS = 1000;     // shorter hides are ignored (a flicker, a quick reload)
  var LEFT_KEY = "dgb_left";  // sessionStorage: { t: when, page: which page }
  var isPublic = !!(document.currentScript && document.currentScript.hasAttribute("data-public"));

  var cfg = config();         // Device unlock settings (null = never set up)
  var awayStart = 0;          // when the current "away" began (0 = here)
  var awayExcused = false;    // this away was started by an expected interruption
  var expectUntil = 0;        // an expected interruption may start until this time
  var expectWhy = "";
  var screenUntil = 0;        // a screen change (rotate, full screen, resize) just happened
  var awayKind = "";          // "blur" or "hidden": how the current away started
  var leaving = false;        // already on the way to the start screen
  var navigatedAway = false;  // the last hide was a move to another page

  // The old "Return to start" switch (v13-v15) could store "off". It's
  // always on now, so tidy the old value away.
  try { localStorage.removeItem("dgb_returnToStart"); } catch (e) { /* storage blocked */ }

  // Only once there's something to protect: a saved document. (During
  // first-time setup, leaving to find a certificate number in your email
  // shouldn't throw away where you were, even with Device unlock set up;
  // the unlock timer still applies.)
  function hasSomethingPrivate() {
    return ((window.DGB_DOCS && window.DGB_DOCS.REAL) || ["registration", "fitness"]).some(function (slot) {
      try { var f = JSON.parse(localStorage.getItem("dgb_" + slot) || "null"); return !!(f && f.added); }
      catch (e) { return false; }
    });
  }
  function viewerOpen() {
    return !!(document.body && document.body.classList.contains("hv-open"));
  }
  function shouldReturn() {
    if (viewerOpen()) { return true; }              // hand-over viewer: always
    return hasSomethingPrivate();
  }

  // ----- Expected interruptions (file picker, passkey prompt, share sheet...) -----
  // Call DGBAway.expect("picker") just BEFORE opening one. An away that starts
  // within `ms` is excused; DGBAway.done() ends the window early.
  // An excused away still goes back to start if it lasts longer than
  // AUTO_LOCK_MS (5 minutes), and the Device unlock timer still applies.
  //
  // DGBAway.expect("screen") is the narrow kind, for turning the screen
  // (orientation lock, the rotated viewer), full screen on/off and resizes.
  // Those never hide the app, but some phones blur the page for a moment,
  // which would put the cover on. So a "screen" change only excuses that
  // blur; a real hide (switching apps) still counts as leaving.
  function expect(why, ms) {
    if (why === "screen") { screenChange(ms); return; }
    expectUntil = Date.now() + (ms || 5000);
    expectWhy = why || "expected";
  }
  function done() {
    expectUntil = 0;
    expectWhy = "";
  }
  function screenChange(ms) {
    screenUntil = Math.max(screenUntil, Date.now() + (ms || 1500));
    // A blur caused by the change itself: not leaving, take the cover off.
    if (awayStart && awayKind === "blur" && document.visibilityState === "visible") {
      awayStart = 0;
      awayExcused = false;
      awayKind = "";
      uncover();
    }
  }

  // ----- The privacy cover (navy + pouch logo) -----
  var COVER_SVG = '<svg viewBox="112 108 288 288" aria-hidden="true" focusable="false">' +
    '<rect x="130" y="176" width="252" height="206" rx="28" style="fill:var(--gold-deep)"/>' +
    '<rect x="160" y="122" width="132" height="160" rx="8" fill="#f7f1de" transform="rotate(-7 220 200)"/>' +
    '<rect x="218" y="118" width="132" height="160" rx="8" fill="#fbf7ea" transform="rotate(6 290 200)"/>' +
    '<path d="M118 232Q256 214 394 232V354Q394 390 358 390H154Q118 390 118 354Z" style="fill:var(--gold)"/>' +
    '<path d="M132 246Q256 230 380 246V352Q380 376 356 376H156Q132 376 132 352Z" fill="none" style="stroke:var(--navy-dark)" stroke-opacity=".55" stroke-width="5" stroke-dasharray="12 9" stroke-linecap="round"/>' +
    '<path d="M222 220H290V300Q290 318 256 330Q222 318 222 300Z" style="fill:var(--gold-deep)"/>' +
    '<circle cx="256" cy="292" r="30" style="fill:var(--navy-dark);stroke:var(--gold-light)" stroke-width="5"/></svg>';

  function cover() {
    // The class hides everything on the page at once (see base.css); the
    // cover element adds the navy background and logo on top.
    document.documentElement.classList.add("dgb-away");
    if (!document.body || document.getElementById("dgbAwayCover")) { return; }
    var el = document.createElement("div");
    el.id = "dgbAwayCover";
    el.className = "away-cover";
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = COVER_SVG + "<span>The Digital Glove Box</span>";
    document.body.appendChild(el);
  }
  function uncover() {
    if (leaving) { return; }
    document.documentElement.classList.remove("dgb-away");
    var el = document.getElementById("dgbAwayCover");
    if (el) { el.remove(); }
  }

  function goToStart() {
    if (leaving) { return; }
    leaving = true;
    cover();
    document.documentElement.style.visibility = "hidden"; // nothing flashes on the way out
    sessionStorage.removeItem(LEFT_KEY);
    if (!isPublic && cfg && cfg.enabled) {
      lock("left");                     // must unlock again
    } else {
      window.location.replace(START_PAGE);
    }
  }

  // ----- Going away -----
  function away(kind) {
    if (leaving) { return; }
    if (kind === "blur" && Date.now() <= screenUntil) { return; } // turning / full screen
    if (!awayStart) {
      awayStart = Date.now();
      awayExcused = awayStart <= expectUntil;
      awayKind = kind;
    } else if (kind === "hidden" && !awayExcused && awayStart <= expectUntil) {
      awayExcused = true;
    }
    if (kind === "blur" && awayExcused) { return; }   // e.g. passkey sheet: no cover
    if (kind === "hidden") {
      awayKind = "hidden";
      // Remember it across a reload: Android may discard a background page
      // and load it again when you come back.
      try { sessionStorage.setItem(LEFT_KEY, JSON.stringify({ t: awayStart, page: location.pathname, ok: awayExcused })); } catch (e) { /* full */ }
    }
    if (kind === "hidden" && !awayExcused) {
      cover();
    } else if (kind === "blur" || viewerOpen()) {
      cover();                          // viewer: never leave the document showing
    }
  }

  // ----- Coming back -----
  function back() {
    if (leaving || !awayStart) { return; }
    var gone = Date.now() - awayStart;
    var excused = awayExcused && gone < AUTO_LOCK_MS;
    awayStart = 0;
    awayExcused = false;
    awayKind = "";
    sessionStorage.removeItem(LEFT_KEY);
    if (!excused && gone >= MIN_AWAY_MS && shouldReturn()) {
      goToStart();
      return;
    }
    if (excused) { done(); }
    uncover();
  }

  // Desktop-style window focus changes are normal (clicking another window),
  // so "blur" only covers the page on touch phones/tablets, and never while a
  // native picker (dropdown, date) is open on a form control.
  var touchDevice = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  function nativePickerOpen() {
    var a = document.activeElement;
    return !!(a && (a.tagName === "SELECT" || (a.tagName === "INPUT" && /^(date|time|month|week|datetime-local|color|file)$/.test(a.type))));
  }

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      // Moving to another page fires pagehide first, then this: not leaving the app.
      if (!navigatedAway) { away("hidden"); }
    } else {
      back();
    }
  });
  // pagehide = the page itself is being left for another page (a link, Back,
  // or the lock screen), not the app. Forget the record so the next page
  // doesn't mistake it for "left the app", but keep the document covered
  // (some older iPhones fire only this when switching apps).
  window.addEventListener("pagehide", function () {
    sessionStorage.removeItem(LEFT_KEY);
    navigatedAway = true;
    awayStart = 0;
    awayExcused = false;
    if (viewerOpen()) { cover(); }
  });
  // Chrome: frozen in the background (ignored for a page parked in the
  // back/forward cache after moving to another page).
  document.addEventListener("freeze", function () { if (!navigatedAway) { away("hidden"); } });
  document.addEventListener("resume", function () {
    if (document.visibilityState === "visible") { back(); }
  });
  window.addEventListener("blur", function () {
    if (touchDevice && !nativePickerOpen() && document.visibilityState === "visible") { away("blur"); }
  });
  window.addEventListener("focus", function () {
    if (document.visibilityState === "visible") { back(); }
  });

  // A page loaded again (Android discarded it) or restored from the
  // back/forward cache after you left: check what was recorded.
  function checkRecord() {
    var rec = null;
    try { rec = JSON.parse(sessionStorage.getItem(LEFT_KEY) || "null"); } catch (e) { rec = null; }
    if (!rec) { return false; }
    sessionStorage.removeItem(LEFT_KEY);
    // A different page = a normal move inside the app (the old page hid
    // as it was replaced). The same page, a while later = you left and came back.
    if (rec.page !== location.pathname) { return false; }
    var gone = Date.now() - rec.t;
    if (gone >= MIN_AWAY_MS && !(rec.ok && gone < AUTO_LOCK_MS) && shouldReturn()) {
      goToStart();
      return true;
    }
    return false;
  }
  // Back/forward cache: the page is shown again with its memory intact.
  //  - after moving to another page and pressing Back: a normal move, not leaving;
  //  - after the app was in the background (no pagehide): count it as coming back.
  window.addEventListener("pageshow", function (event) {
    if (!event.persisted) { return; }
    leaving = false;
    if (navigatedAway) {
      navigatedAway = false;
      awayStart = 0;
      uncover();
    } else if (awayStart) {
      back();
    } else if (!checkRecord()) {
      uncover();
    }
  });

  // Normal-use interruptions that briefly hide the page:
  // the file picker / camera (any file input) and links that open outside the app.
  document.addEventListener("click", function (event) {
    var t = event.target;
    if (!t || !t.closest) { return; }
    if (t.closest('input[type="file"]')) { expect("picker", 60000); return; }
    var label = t.closest("label[for]");
    var input = label && document.getElementById(label.getAttribute("for"));
    if (input && input.type === "file") { expect("picker", 60000); return; }
    if (t.closest('a[target="_blank"]')) { expect("link", 10000); }
  }, true);
  // (Opening the picker from code, like documents.js's
  // $("#fileInput").trigger("click"), fires a click event too, so it's caught here.)
  document.addEventListener("change", function (e) { if (e.target && e.target.type === "file") { done(); } }, true);
  document.addEventListener("cancel", function (e) { if (e.target && e.target.type === "file") { done(); } }, true);
  // The phone's share sheet (quick share, when it's built) is excused too.
  if (navigator.share) {
    var nativeShare = navigator.share.bind(navigator);
    navigator.share = function (data) {
      expect("share", 60000);
      return nativeShare(data).finally(done);
    };
  }

  // Turning the phone, full screen on/off (including the Back gesture that
  // leaves full screen) and resizes are screen changes, never "leaving".
  function onScreen() { screenChange(1500); }
  document.addEventListener("fullscreenchange", onScreen);
  document.addEventListener("webkitfullscreenchange", onScreen);
  window.addEventListener("resize", onScreen);
  window.addEventListener("orientationchange", onScreen);
  if (window.screen && screen.orientation && screen.orientation.addEventListener) {
    screen.orientation.addEventListener("change", onScreen);
  }

  window.DGBAway = { expect: expect, done: done, MIN_AWAY_MS: MIN_AWAY_MS };

  if (checkRecord()) { return; }

  // =====================================================================
  // Device unlock gate (private pages only)
  // =====================================================================
  if (isPublic || !cfg || !cfg.enabled) {
    return; // public page, or Device unlock isn't turned on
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
  // (Covers first-time setup before a document is saved, and excused
  // interruptions such as a long stay in the file picker.)
  document.addEventListener("visibilitychange", function () {
    if (leaving) { return; } // already going to the lock screen (left the app)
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
    if (event.persisted && !leaving && !isUnlocked()) {
      lock("timeout");
    }
  });
})();
