/*
 * Landscape for the hand-over viewer (v18): "show the officer" uses the
 * whole phone, sideways.
 *
 * On a phone, tapping a document card:
 *  1. Android / Chrome (and the installed app): asks for full screen
 *     (requestFullscreen, browser bars hidden), then locks the screen to
 *     landscape (screen.orientation.lock). The tap is the "user gesture"
 *     the browser needs, so DGBLandscape.enter() is called straight from it.
 *  2. Where that isn't possible (iPhone/iPad Safari have no orientation lock;
 *     full screen or the lock refused), the viewer is turned sideways with
 *     CSS instead: the class "hv--rotated" rotates it 90 degrees, so the
 *     document fills the screen in landscape (see doc-viewer.css). This only
 *     happens while the phone is held upright; turn the phone and the
 *     viewer simply uses the real landscape layout.
 *  3. Closing the viewer undoes everything (unlock, leave full screen,
 *     remove the rotation). If the person leaves full screen themselves
 *     (Back gesture), the viewer stays open in the normal upright layout.
 *
 * Desktops and tablets: nothing changes (no full screen, no rotation).
 * Rotating, resizing and full screen are never "leaving the app": each step
 * tells lock-guard.js first with DGBAway.expect("screen").
 *
 * Usage (dashboard.js / doc-viewer.js):
 *   DGBLandscape.enter();        // in the tap handler
 *   DGBLandscape.attach(hvRoot); // when the viewer is on screen
 *   DGBLandscape.exit();         // when the viewer closes
 */
window.DGBLandscape = (function () {
  "use strict";

  var COARSE = window.matchMedia ? window.matchMedia("(pointer: coarse)") : null;
  var PORTRAIT = window.matchMedia ? window.matchMedia("(orientation: portrait)") : null;
  var PHONE_MAX = 600; // a phone's short side is under this (CSS px)

  var active = false;    // the viewer wants landscape right now
  var pending = false;   // waiting for full screen / the lock to answer
  var locked = false;    // the browser locked the screen to landscape
  var wentFull = false;  // we asked for full screen and got it
  var userLeft = false;  // the person left full screen themselves
  var rotated = false;   // the CSS-rotated stage is on
  var root = null;       // the viewer element (.hv)
  var lastError = "";

  // Tell lock-guard.js that the screen is about to change (not leaving the app).
  function excuse() {
    if (window.DGBAway && window.DGBAway.expect) { window.DGBAway.expect("screen", 2000); }
  }
  function isPhone() {
    var coarse = COARSE ? COARSE.matches : false;
    return coarse && Math.min(window.innerWidth, window.innerHeight) <= PHONE_MAX;
  }
  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  // Full screen: resolves true/false, never throws.
  function goFullscreen() {
    var el = document.documentElement;
    try {
      if (fullscreenElement()) { return Promise.resolve(true); }
      if (el.requestFullscreen) {
        return el.requestFullscreen({ navigationUI: "hide" }).then(function () { return true; }, function (e) {
          lastError = "fullscreen: " + (e && e.name || e);
          return false;
        });
      }
      if (el.webkitRequestFullscreen) { // older Safari (iPad): no promise
        el.webkitRequestFullscreen();
        return Promise.resolve(!!fullscreenElement());
      }
    } catch (e) {
      lastError = "fullscreen: " + (e && e.name || e);
    }
    return Promise.resolve(false);
  }

  // Orientation lock: resolves true/false, never throws.
  function lockLandscape() {
    try {
      if (window.screen && screen.orientation && typeof screen.orientation.lock === "function") {
        return screen.orientation.lock("landscape").then(function () { return true; }, function (e) {
          lastError = "lock: " + (e && e.name || e);
          return false;
        });
      }
      lastError = "lock: not supported";
    } catch (e) {
      lastError = "lock: " + (e && e.name || e);
    }
    return Promise.resolve(false);
  }

  // Turn the CSS-rotated stage on or off, to match the situation.
  function update() {
    var want = !!(active && root && !pending && !locked && !userLeft && isPhone() && PORTRAIT && PORTRAIT.matches);
    if (root) { root.classList.toggle("hv--rotated", want); }
    if (want !== rotated) {
      rotated = want;
      // The viewer redraws its pages at the new size (doc-viewer.js).
      document.dispatchEvent(new CustomEvent("dgb:stagechange", { detail: { rotated: want } }));
    }
  }

  // Called straight from the tap that opens the viewer.
  function enter() {
    if (active || !isPhone()) { return; }
    active = true;
    pending = true;
    locked = false;
    wentFull = false;
    userLeft = false;
    lastError = "";
    excuse();
    goFullscreen().then(function (full) {
      wentFull = full;
      if (!active) { return false; }    // closed already
      excuse();
      return lockLandscape();
    }).then(function (ok) {
      pending = false;
      if (!active) { undo(); return; }
      locked = !!ok;
      update();
    });
  }

  // The viewer is on screen: apply the rotated stage if needed.
  function attach(el) {
    root = el;
    if (!active) { enter(); }
    update();
  }

  function undo() {
    excuse();
    try {
      if (locked && screen.orientation && screen.orientation.unlock) { screen.orientation.unlock(); }
    } catch (e) { /* not supported: fine */ }
    locked = false;
    try {
      if (fullscreenElement()) {
        var p = document.exitFullscreen ? document.exitFullscreen() : (document.webkitExitFullscreen && document.webkitExitFullscreen());
        if (p && p.catch) { p.catch(function () {}); }
      }
    } catch (e) { /* already out: fine */ }
    wentFull = false;
  }

  // The viewer closed: back to the normal upright app.
  function exit() {
    var wasActive = active;
    active = false;
    if (root) { root.classList.remove("hv--rotated"); }
    root = null;
    rotated = false;
    if (wasActive) { undo(); }
  }

  // Left full screen with the Back gesture (or the browser ended it):
  // leave landscape cleanly; the viewer stays open, upright.
  function onFullscreenChange() {
    excuse();
    if (fullscreenElement() || !active || !wentFull) { return; }
    wentFull = false;
    userLeft = true;
    try {
      if (screen.orientation && screen.orientation.unlock) { screen.orientation.unlock(); }
    } catch (e) { /* fine */ }
    locked = false;
    update();
  }
  document.addEventListener("fullscreenchange", onFullscreenChange);
  document.addEventListener("webkitfullscreenchange", onFullscreenChange);

  // The phone turned or the window changed size: rotated stage or not?
  function onTurn() { if (active) { update(); } }
  if (PORTRAIT && PORTRAIT.addEventListener) { PORTRAIT.addEventListener("change", onTurn); }
  window.addEventListener("resize", onTurn);

  return {
    enter: enter,
    attach: attach,
    exit: exit,
    // For tests and support: what's happening right now.
    state: function () {
      return { active: active, pending: pending, locked: locked, fullscreen: !!fullscreenElement(), wentFull: wentFull,
        userLeft: userLeft, rotated: rotated, phone: isPhone(), lastError: lastError };
    }
  };
})();
