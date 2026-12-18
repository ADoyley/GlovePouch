/*
 * Lock screen (index.html).
 *  - No documents saved yet: "Let's Get Started" (onboarding), as before.
 *  - Documents saved, Device unlock ON: "Unlock" asks the phone's lock
 *    (pattern, PIN, fingerprint or face), then opens the dashboard.
 *  - Documents saved, Device unlock OFF: "Open my glove box", plus a link to
 *    turn on Device unlock in Settings.
 *  - "Can't unlock? Reset glove box" is the only way back in if the passkey
 *    is lost: it wipes everything. There is no backdoor.
 * Plain JavaScript (no jQuery) so the first screen stays light.
 */
(function () {
  "use strict";

  var btn = document.getElementById("startBtn");
  var msg = document.getElementById("lockMsg");
  var resetLink = document.getElementById("resetLink");
  var resetBox = document.getElementById("resetConfirm");
  var DASHBOARD = "src/pages/dashboard.html";

  // Neutral icon: a padlock (works for face, fingerprint or PIN).
  var LOCK_ICON = '<svg class="unlock-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>' +
    '<circle cx="12" cy="15.5" r="1.4"/></svg>';

  function hasDocs() {
    return ((window.DGB_DOCS && window.DGB_DOCS.REAL) || ["registration", "fitness"]).some(function (slot) {
      try {
        var flag = JSON.parse(localStorage.getItem("dgb_" + slot) || "null");
        return !!(flag && flag.added);
      } catch (e) {
        return false;
      }
    });
  }

  // Back at the start: nothing to "return" from any more (see lock-guard.js).
  sessionStorage.removeItem("dgb_left");
  // A new visit starts here: the dashboard's status banner may show again.
  sessionStorage.removeItem("dgb_statusSeen");

  var params = new URLSearchParams(window.location.search);
  var lockOn = window.DGBLock && window.DGBLock.isEnabled();

  if (lockOn) {
    // A fresh visit to the lock screen always starts locked.
    window.DGBLock.lockNow();
    // Unlock will need the passkey code: fetch it now, so the face/fingerprint
    // prompt appears straight after the tap.
    window.DGBLock.preload();
  }

  if (lockOn) {  // (also with no documents, so the private pages never loop back here)
    btn.innerHTML = LOCK_ICON + "<span>Unlock</span>";
    btn.setAttribute("href", DASHBOARD);
    btn.classList.add("start-btn--unlock");
    resetLink.hidden = false;
    if (params.get("locked") === "left") {
      msg.textContent = "Locked because you left the app. Unlock to continue.";
    } else if (params.get("locked") === "timeout") {
      msg.textContent = "Locked after 5 minutes away. Unlock to continue.";
    } else if (params.get("locked")) {
      msg.textContent = "Locked. Use this phone's lock (pattern, PIN, fingerprint or face) to open.";
    }

    var busy = false;
    btn.addEventListener("click", function (event) {
      event.preventDefault();
      if (busy) { return; }
      busy = true;
      btn.setAttribute("aria-busy", "true");
      msg.textContent = "Waiting for your phone\u2026";
      window.DGBLock.unlock().then(function () {
        msg.textContent = "Unlocked.";
        window.location.href = DASHBOARD;
      }, function (error) {
        msg.textContent = window.DGBLock.friendly(error);
      }).then(function () {
        busy = false;
        btn.removeAttribute("aria-busy");
      });
    });
  } else if (hasDocs()) {
    btn.textContent = "Open my glove box";
    btn.setAttribute("href", DASHBOARD);
    window.DGBLock.available().then(function (ok) {
      document.getElementById("protectLink").hidden = !ok;
    });
  }

  // ----- Reset (lost passkey) -----
  resetLink.addEventListener("click", function () {
    resetBox.hidden = false;
    resetLink.hidden = true;
    document.getElementById("resetYes").focus();
  });
  document.getElementById("resetNo").addEventListener("click", function () {
    resetBox.hidden = true;
    resetLink.hidden = false;
    resetLink.focus();
  });
  document.getElementById("resetYes").addEventListener("click", function () {
    window.DGBLock.reset().then(function () {
      window.location.replace("index.html?reset=1");
    });
  });
  if (params.get("reset")) {
    msg.textContent = "Your glove box was reset. You can start again.";
  }
})();
