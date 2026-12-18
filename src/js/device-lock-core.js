/*
 * Device unlock, part 2 of 2: the passkey (WebAuthn) work itself.
 *
 * This file is loaded on demand by device-lock.js (through loader.js) the
 * first time the phone's lock is actually used: setting it up, unlocking,
 * re-checking the owner to leave the hand-over viewer, or turning it off.
 * Most visits never need it, so it isn't downloaded on every page.
 *
 * See device-lock.js for how Device unlock works (PRF vs app gate, no server).
 * Needs: device-lock.js (config, available) and secure-store.js (DGBStore).
 */
window.DGBLockCore = (function () {
  "use strict";

  var CONFIG_KEY = "dgb_lock";
  var enc = new TextEncoder();
  function config() { return window.DGBLock.config(); }
  function available() { return window.DGBLock.available(); }

  // ---------- small helpers ----------
  function b64u(buf) {
    var bytes = new Uint8Array(buf);
    var s = "";
    for (var i = 0; i < bytes.length; i += 1) { s += String.fromCharCode(bytes[i]); }
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function unb64u(str) {
    var s = atob(str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i += 1) { out[i] = s.charCodeAt(i); }
    return out;
  }
  function random(n) { return crypto.getRandomValues(new Uint8Array(n)); }
  function sameBytes(a, b) {
    a = new Uint8Array(a); b = new Uint8Array(b);
    if (a.length !== b.length) { return false; }
    for (var i = 0; i < a.length; i += 1) { if (a[i] !== b[i]) { return false; } }
    return true;
  }
  async function sha256(data) { return new Uint8Array(await crypto.subtle.digest("SHA-256", data)); }

  // ---------- session (see lock-guard.js) ----------
  function startSession() {
    if (!sessionStorage.getItem("dgb_sid")) {
      sessionStorage.setItem("dgb_sid", b64u(random(16)));
    }
    sessionStorage.setItem("dgb_active", String(Date.now()));
  }

  // ---------- checking an answer locally ----------
  // ECDSA signatures arrive DER-encoded; Web Crypto wants raw r||s (64 bytes).
  function derToRaw(der) {
    var d = new Uint8Array(der);
    var pos = 2;
    if (d[1] & 0x80) { pos += d[1] & 0x7f; }
    function readInt() {
      pos += 1;                    // 0x02 INTEGER
      var len = d[pos]; pos += 1;
      var v = d.slice(pos, pos + len); pos += len;
      while (v.length > 32 && v[0] === 0) { v = v.slice(1); }
      var out = new Uint8Array(32); out.set(v, 32 - v.length);
      return out;
    }
    var r = readInt(); var s = readInt();
    var raw = new Uint8Array(64); raw.set(r, 0); raw.set(s, 32);
    return raw;
  }

  async function verifySignature(cfg, authData, clientDataJSON, signature) {
    var signed = new Uint8Array(authData.byteLength + 32);
    signed.set(new Uint8Array(authData), 0);
    signed.set(await sha256(clientDataJSON), authData.byteLength);
    var spki = unb64u(cfg.publicKey);
    if (cfg.alg === -7) {
      var ec = await crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, ec, derToRaw(signature), signed);
    }
    if (cfg.alg === -257) {
      var rsa = await crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      return crypto.subtle.verify("RSASSA-PKCS1-v1_5", rsa, signature, signed);
    }
    return false;
  }

  // Checks shared by setup and unlock. Throws with a clear reason.
  async function checkResponse(response, challenge, type) {
    var clientData = JSON.parse(new TextDecoder().decode(response.clientDataJSON));
    if (clientData.type !== type) { throw new Error("Unexpected answer type."); }
    if (clientData.challenge !== b64u(challenge)) { throw new Error("The answer was for a different request."); }
    if (clientData.origin !== window.location.origin) { throw new Error("The answer came from a different site."); }
    var authData = new Uint8Array(response.authenticatorData || response.getAuthenticatorData());
    if (!sameBytes(authData.slice(0, 32), await sha256(enc.encode(window.location.hostname)))) {
      throw new Error("The answer was for a different site.");
    }
    var flags = authData[32];
    if (!(flags & 0x01) || !(flags & 0x04)) {   // UP = user present, UV = user verified
      throw new Error("The phone didn't confirm it was you.");
    }
    return authData;
  }

  // ---------- setup ----------
  // Version 2 (v17): a key that stays on THIS phone. Android's own screen lock
  // (pattern, PIN, fingerprint or face) protects it, instead of a synced
  // passkey in Google Password Manager or Samsung Pass.
  //  - residentKey "discouraged" = a non-discoverable credential. Chrome on
  //    Android sends these to the phone's built-in (Play Services) FIDO
  //    store, which shows the system screen-lock prompt and never syncs, not
  //    the passkey provider picker. We keep its id and always ask for it by
  //    id (allowCredentials) when unlocking.
  //  - hints ["client-device"] (Chrome 128+) also says "this device, please".
  //  - PRF: asked for as before. If this phone's store gives the app a secret,
  //    the vault key is locked with it ("prf"); if not, Device unlock still
  //    works as the app lock ("gate"), as before.
  // iPhone/iPad: Safari always keeps platform passkeys in iCloud Keychain, so
  // there it can still sync to the owner's other Apple devices.
  var CRED_VERSION = 2;

  function creationOptions(challenge, prfSalt) {
    return {
      rp: { name: "Digital Glove Box" },            // id defaults to this site
      user: { id: random(16), name: "glovebox-owner", displayName: "Glove box owner" },
      challenge: challenge,
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        residentKey: "discouraged",
        requireResidentKey: false,
        userVerification: "required"
      },
      hints: ["client-device"],
      attestation: "none",
      timeout: 60000,
      extensions: { prf: { eval: { first: prfSalt } }, credProps: true }
    };
  }

  // Makes the new key on this phone and finds out whether it can give the
  // app a PRF secret. Nothing is saved yet. Returns { cfg, secret }.
  async function createKey() {
    if (!(await available())) {
      throw new Error("This phone or browser can't use its lock here (needs a screen lock and https).");
    }
    var challenge = random(32);
    var prfSalt = random(32);
    var credential = await navigator.credentials.create({ publicKey: creationOptions(challenge, prfSalt) });
    var response = credential.response;
    var clientData = JSON.parse(new TextDecoder().decode(response.clientDataJSON));
    if (clientData.type !== "webauthn.create" || clientData.challenge !== b64u(challenge) ||
        clientData.origin !== window.location.origin) {
      throw new Error("The phone's answer didn't match the request.");
    }
    var authData = new Uint8Array(response.getAuthenticatorData ? response.getAuthenticatorData() : new ArrayBuffer(37));
    var flags = authData[32] || 0;
    var ext = credential.getClientExtensionResults ? credential.getClientExtensionResults() : {};
    var cfg = {
      enabled: true,
      mode: "gate",
      v: CRED_VERSION,
      credId: b64u(credential.rawId),
      publicKey: b64u(response.getPublicKey()),
      alg: response.getPublicKeyAlgorithm(),
      prfSalt: b64u(prfSalt),
      // What the phone reported (for Settings and support; nothing secret):
      discoverable: ext.credProps && typeof ext.credProps.rk === "boolean" ? ext.credProps.rk : null,
      synced: !!(flags & 0x08),        // "backup eligible": the key can sync (e.g. iCloud Keychain)
      createdAt: new Date().toISOString()
    };
    var secret = ext.prf && ext.prf.results ? ext.prf.results.first : null;
    // PRF "enabled" true, or not reported at all (some phones only answer when
    // signing in): ask once to find out. Reported false: it's an app lock.
    if (!secret && !(ext.prf && ext.prf.enabled === false)) {
      try { secret = (await assert(cfg)).prf; } catch (e) {
        if (ext.prf && ext.prf.enabled) { throw e; }   // a real failure, not just "no PRF"
        secret = null;
      }
    }
    return { cfg: cfg, secret: secret || null };
  }

  // Creates the key and (if the phone gives a PRF secret) locks the vault key
  // with it. Returns the saved config: { mode: "prf" | "gate", ... }.
  async function setup() {
    var made = await createKey();
    if (made.secret) {
      await window.DGBStore.enablePrfKey(made.secret);
      made.cfg.mode = "prf";
    }
    localStorage.setItem(CONFIG_KEY, JSON.stringify(made.cfg));
    startSession();
    return made.cfg;
  }

  // ---------- update an older (synced passkey) Device unlock ----------
  // For people who set it up before v17. The app must be unlocked (it is, on
  // the dashboard or in Settings), so the vault key is in this session.
  // Order matters, so nobody is locked out:
  //  1. make the new key on this phone (the old setup is untouched so far);
  //  2. re-wrap the vault key with the new secret, or move it back to the
  //     phone's app key if the new one has no PRF (one database transaction:
  //     all or nothing);
  //  3. only then save the new settings.
  // If 1 or 2 fails (cancelled, no key), the old setup keeps working.
  async function upgrade() {
    var old = config();
    if (!old || !old.enabled) { throw new Error("Device unlock isn't on."); }
    var made = await createKey();
    if (made.secret) {
      await window.DGBStore.enablePrfKey(made.secret);
      made.cfg.mode = "prf";
    } else if (old.mode === "prf") {
      await window.DGBStore.disablePrfKey();
    }
    made.cfg.upgradedFrom = { credId: old.credId, at: new Date().toISOString() };
    localStorage.setItem(CONFIG_KEY, JSON.stringify(made.cfg));
    startSession();
    // Tell the old passkey provider (Google Password Manager, etc.) that the
    // old passkey isn't used any more, so it can tidy it away (Chrome 132+;
    // other browsers ignore this, and the person can delete it themselves).
    try {
      if (window.PublicKeyCredential && PublicKeyCredential.signalUnknownCredential && old.credId) {
        PublicKeyCredential.signalUnknownCredential({ rpId: window.location.hostname, credentialId: old.credId }).catch(function () {});
      }
    } catch (e) { /* not supported */ }
    return made.cfg;
  }

  // One verification with the saved key, asked for BY ID with transport
  // "internal" (so Android uses this phone's own store and screen lock).
  // Returns { prf } (secret or null).
  async function assert(cfg) {
    var challenge = random(32);
    var options = {
      challenge: challenge,
      allowCredentials: [{ type: "public-key", id: unb64u(cfg.credId), transports: ["internal"] }],
      userVerification: "required",
      timeout: 60000
    };
    options.extensions = { prf: { eval: { first: unb64u(cfg.prfSalt) } } };
    var credential = await navigator.credentials.get({ publicKey: options });
    if (!sameBytes(credential.rawId, unb64u(cfg.credId))) {
      throw new Error("That isn't the passkey set up for this glove box.");
    }
    var response = credential.response;
    var authData = await checkResponse(response, challenge, "webauthn.get");
    if (cfg.publicKey && !(await verifySignature(cfg, authData, response.clientDataJSON, response.signature))) {
      throw new Error("The phone's signature didn't check out.");
    }
    var ext = credential.getClientExtensionResults ? credential.getClientExtensionResults() : {};
    return { prf: ext.prf && ext.prf.results ? ext.prf.results.first : null };
  }

  // ---------- unlock / verify / turn off / reset ----------
  async function unlock() {
    var cfg = config();
    if (!cfg || !cfg.enabled) { startSession(); return; }
    var result = await assert(cfg);
    if (cfg.mode === "prf") {
      if (!result.prf) { throw new Error("The phone didn't give the app its key. Try again."); }
      try {
        await window.DGBStore.unlockPrf(result.prf);
      } catch (e) {
        throw new Error("The key from your phone didn't open the glove box.");
      }
    }
    startSession();
  }

  // Just "is the owner here?" (e.g. to leave the hand-over viewer).
  async function verify() {
    var cfg = config();
    if (!cfg || !cfg.enabled) { return true; }
    await assert(cfg);
    return true;
  }

  async function disable() {
    var cfg = config();
    if (!cfg) { return; }
    await unlock(); // the owner must confirm, and prf mode needs the key unlocked
    if (cfg.mode === "prf") {
      await window.DGBStore.disablePrfKey();
    }
    localStorage.removeItem(CONFIG_KEY);
    // Note: the passkey itself stays in the phone's passkey list; the phone's
    // settings can delete it. It can't open anything any more.
  }

  return { setup: setup, upgrade: upgrade, unlock: unlock, verify: verify, disable: disable,
    creationOptions: creationOptions, CRED_VERSION: CRED_VERSION };
})();
