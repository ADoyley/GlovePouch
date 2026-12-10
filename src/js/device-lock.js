/*
 * Device unlock: open the glove box with the phone's own lock
 * (Face ID / face unlock, fingerprint, or the phone's PIN/pattern).
 *
 * It uses WebAuthn passkeys with the phone's built-in ("platform")
 * authenticator. We never see a face, fingerprint or PIN: the phone checks
 * them and only tells us "the owner verified".
 *
 * Two strengths, depending on the phone:
 *  - "prf"  The passkey supports the PRF extension, which gives the app a
 *           secret only after verification. We turn that secret into the key
 *           that wraps the vault key (secure-store.js), so the documents are
 *           cryptographically locked until you unlock.
 *  - "gate" No PRF on this phone/browser. The lock is an app gate: the app
 *           won't open documents without verification, but the documents stay
 *           encrypted with the phone's app key (as before). Settings says so.
 *
 * NO SERVER: the challenge is made here on the phone, and we check the answer
 * here (credential id, challenge, origin, "user verified" flag, and the
 * signature against the public key saved at setup). Without a server this only
 * proves the person at the phone just passed the phone's own lock. That's
 * exactly what we need here, but it isn't a login to any online account.
 *
 * WebAuthn needs a secure page: https, or http://localhost while developing.
 * Settings live in localStorage "dgb_lock" (ids, public key, salts: nothing
 * secret).
 *
 * LIGHTWEIGHT ON PURPOSE: this file only has the quick, everyday parts
 * (is it on? which mode? friendly error text). The passkey code itself is in
 * device-lock-core.js and the vault in secure-store.js; loader.js fetches
 * them the first time they're needed. Every function below keeps the same
 * name and returns the same thing as before, so pages don't need to care.
 * Call DGBLock.preload() just before a tap that will use the passkey, so
 * the code is already there when the tap happens (some phones only show
 * the face/fingerprint prompt straight after a tap).
 */
window.DGBLock = (function () {
  "use strict";

  var CONFIG_KEY = "dgb_lock";

  function config() {
    try { return JSON.parse(localStorage.getItem(CONFIG_KEY) || "null"); } catch (e) { return null; }
  }
  function isEnabled() { var c = config(); return !!(c && c.enabled); }

  // Friendly messages for WebAuthn errors.
  function friendly(error) {
    if (error && error.name === "NotAllowedError") {
      return "Not unlocked: it was cancelled or not recognised. Try again.";
    }
    if (error && error.name === "SecurityError") {
      return "Device unlock needs a secure page (https).";
    }
    if (error && error.name === "InvalidStateError") {
      return "This phone already has a passkey for the glove box. Try again.";
    }
    return (error && error.message) || "Something went wrong.";
  }

  // ---------- availability ----------
  async function available() {
    if (!window.isSecureContext || !window.PublicKeyCredential ||
        !PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) {
      return false;
    }
    try {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch (e) {
      return false;
    }
  }

  // ---------- the heavier parts, loaded on first use ----------
  function core() {
    return window.DGBLoad.use("lockCore").then(function () { return window.DGBLockCore; });
  }
  function preload() { window.DGBLoad.preload("lockCore"); }

  // The face/fingerprint/PIN prompt can briefly hide or unfocus the page.
  // Tell lock-guard.js it's expected, so it doesn't count as leaving the app.
  function prompt(name) {
    if (window.DGBAway) { window.DGBAway.expect("passkey", 120000); }
    return core().then(function (c) { return c[name](); }).finally(function () {
      if (window.DGBAway) { window.DGBAway.done(); }
    });
  }

  // Creates the passkey; returns the saved config { mode: "prf" | "gate", ... }.
  function setup() { return prompt("setup"); }
  // Asks the phone's lock, then opens the glove box for this visit.
  function unlock() { return prompt("unlock"); }
  // Just "is the owner here?" (e.g. to leave the hand-over viewer).
  function verify() { return prompt("verify"); }
  // Turns Device unlock off (the owner confirms first).
  function disable() { return prompt("disable"); }

  // ---------- lock now (see lock-guard.js) ----------
  async function lockNow() {
    // Forget this visit straight away, then remove the vault's session key.
    sessionStorage.removeItem("dgb_active");
    try {
      await window.DGBLoad.use("store");
      await window.DGBStore.lockSession();
    } catch (e) { /* nothing saved yet, or offline before first use */ }
    sessionStorage.removeItem("dgb_sid");
  }

  // Lost the passkey? The only way back in is to wipe everything. No backdoor.
  async function reset() {
    await window.DGBLoad.use("store");
    await window.DGBStore.wipeAll();
    if (window.dgbClearAll) { window.dgbClearAll(); } else { localStorage.removeItem(CONFIG_KEY); }
    sessionStorage.removeItem("dgb_sid");
    sessionStorage.removeItem("dgb_active");
  }

  return {
    available: available,
    config: config,
    isEnabled: isEnabled,
    setup: setup,
    unlock: unlock,
    verify: verify,
    disable: disable,
    lockNow: lockNow,
    reset: reset,
    friendly: friendly,
    preload: preload
  };
})();
