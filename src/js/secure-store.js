/*
 * Encrypted storage for the documents ("the vault").
 *
 * What it does
 *  - Keeps each certificate FILE and its details (chassis, plate, numbers...)
 *    in IndexedDB, encrypted with AES-GCM 256 using the browser's Web Crypto.
 *  - IndexedDB belongs to this website only. It is not a folder you can find
 *    in the phone's file manager or photo gallery.
 *  - The encryption key is created on this phone as NON-EXTRACTABLE: the app
 *    can use it, but no code (ours included) can read the key's bytes out.
 *  - Every file gets its own random IV (number used once).
 *  - The SHA-256 of the original file is stored inside the encrypted details and
 *    checked every time the file is opened. If the encrypted data was changed,
 *    decryption fails; if the file doesn't match its fingerprint, we say so.
 *
 * Two key modes
 *  - "device" (default): the data key is a non-extractable key kept in
 *    IndexedDB. Anyone who can unlock the phone and open the app can view the
 *    documents (unless Device unlock is on as an app gate, see device-lock.js).
 *  - "prf" (Device unlock on a phone that supports the WebAuthn PRF extension):
 *    the data key is stored only WRAPPED (encrypted) by a key derived from the
 *    passkey's PRF secret. The phone only releases that secret after Face ID,
 *    fingerprint or the phone PIN, so the documents can't be decrypted until then.
 *    While unlocked, a non-extractable copy of the data key is kept in the
 *    "session" row; it only works with this tab's session id and is deleted
 *    when the app locks (lock-guard.js). After that only the wrapped key is left.
 *
 * Honest limits
 *  - Clearing the browser's site data deletes the vault (and the key).
 *  - While the app is unlocked, the documents can be viewed by whoever holds the phone.
 *
 * localStorage only keeps harmless flags (added? when? overall result), so other
 * screens can tell what's there without unlocking anything.
 */
window.DGBStore = (function () {
  "use strict";

  var DB_NAME = "dgb-vault";
  var DB_VERSION = 1;
  var KEY_ID = "main";
  var FLAG_PREFIX = "dgb_";   // dgb_fitness / dgb_registration hold flags only
  var SLOTS = (window.DGB_DOCS && window.DGB_DOCS.REAL) || ["registration", "fitness"];

  // ---------- IndexedDB basics ----------
  var dbPromise = null;
  function openDb() {
    if (!dbPromise) {
      dbPromise = new Promise(function (resolve, reject) {
        if (!window.indexedDB) {
          reject(new Error("This browser has no IndexedDB"));
          return;
        }
        var request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = function () {
          var db = request.result;
          if (!db.objectStoreNames.contains("keys")) {
            db.createObjectStore("keys", { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains("docs")) {
            db.createObjectStore("docs", { keyPath: "slot" });
          }
        };
        request.onsuccess = function () { resolve(request.result); };
        request.onerror = function () { reject(request.error); };
      });
    }
    return dbPromise;
  }

  function tx(storeName, mode, work) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(storeName, mode);
        var store = t.objectStore(storeName);
        var result;
        var req = work(store);
        if (req) {
          req.onsuccess = function () { result = req.result; };
        }
        t.oncomplete = function () { resolve(result); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }

  // ---------- The key ----------
  // keys store rows:  "main"    { key }                       device mode
  //                   "wrapped" { wrapped, iv, salt }         prf mode (locked at rest)
  //                   "session" { key, sid, expiresAt }       prf mode, while unlocked
  var SESSION_MAX_MS = 12 * 60 * 60 * 1000; // hard cap; lock-guard.js locks much sooner
  var keyPromise = null;

  function lockedError() {
    var e = new Error("The glove box is locked.");
    e.locked = true;
    return e;
  }

  function getRow(id) {
    return tx("keys", "readonly", function (s) { return s.get(id); });
  }

  function getKey() {
    if (!keyPromise) {
      keyPromise = (async function () {
        var main = await getRow(KEY_ID);
        if (main && main.key) {
          return main.key;
        }
        var wrapped = await getRow("wrapped");
        if (wrapped) {
          var session = await getRow("session");
          if (session && session.sid && session.sid === sessionStorage.getItem("dgb_sid") && Date.now() < session.expiresAt) {
            return session.key;
          }
          throw lockedError();
        }
        // First use: false = non-extractable, the key can be used but never exported.
        var key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        await tx("keys", "readwrite", function (s) { return s.put({ id: KEY_ID, key: key, createdAt: new Date().toISOString() }); });
        return key;
      })();
      // Don't remember a failure (e.g. "locked"), so a later unlock can work.
      keyPromise.catch(function () { keyPromise = null; });
    }
    return keyPromise;
  }

  // "device", "prf" or "empty" (no key yet)
  async function keyMode() {
    if (await getRow(KEY_ID)) { return "device"; }
    if (await getRow("wrapped")) { return "prf"; }
    return "empty";
  }

  // Turn the passkey's PRF secret into the key that wraps the data key.
  async function kekFrom(prfSecret, salt) {
    var base = await crypto.subtle.importKey("raw", prfSecret, "HKDF", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: salt, info: enc.encode("dgb-vault-kek-v1") },
      base, { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
  }
  // Ties the wrapped key to its purpose (made on use, after "enc" exists).
  function wrapAad() { return enc.encode("dgb:vault-key"); }

  // Re-encrypt every saved document from oldKey to newKey, and change the key
  // rows, all in ONE transaction (either everything changes or nothing does).
  async function rekey(oldKey, newKey, keyRowsToPut, keyIdsToDelete) {
    var rows = await tx("docs", "readonly", function (s) { return s.getAll(); }) || [];
    var fresh = [];
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var copy = Object.assign({}, row);
      copy.meta = await encryptWith(newKey, row.slot, "meta", await decryptWith(oldKey, row.slot, "meta", row.meta));
      copy.file = row.file ? await encryptWith(newKey, row.slot, "file", await decryptWith(oldKey, row.slot, "file", row.file)) : null;
      fresh.push(copy);
    }
    var db = await openDb();
    await new Promise(function (resolve, reject) {
      var t = db.transaction(["docs", "keys"], "readwrite");
      fresh.forEach(function (r) { t.objectStore("docs").put(r); });
      keyRowsToPut.forEach(function (r) { t.objectStore("keys").put(r); });
      keyIdsToDelete.forEach(function (id) { t.objectStore("keys").delete(id); });
      t.oncomplete = resolve;
      t.onerror = function () { reject(t.error); };
      t.onabort = function () { reject(t.error); };
    });
    keyPromise = null;
  }

  function newSessionRow(key) {
    var sid = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(16)), function (b) {
      return ("0" + b.toString(16)).slice(-2);
    }).join("");
    sessionStorage.setItem("dgb_sid", sid);
    return { id: "session", key: key, sid: sid, expiresAt: Date.now() + SESSION_MAX_MS };
  }

  // Device unlock with PRF: move the vault to a new data key that is stored
  // only wrapped by the passkey's secret. prfSecret = ArrayBuffer from WebAuthn.
  async function enablePrfKey(prfSecret) {
    var oldKey = await getKey();
    var salt = crypto.getRandomValues(new Uint8Array(32));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var kek = await kekFrom(prfSecret, salt);
    // Extractable only so it can be wrapped; this object lives in memory for a moment.
    var temp = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    var wrapped = await crypto.subtle.wrapKey("raw", temp, kek, { name: "AES-GCM", iv: iv, additionalData: wrapAad() });
    // The copy we actually use is non-extractable.
    var dataKey = await crypto.subtle.unwrapKey("raw", wrapped, kek, { name: "AES-GCM", iv: iv, additionalData: wrapAad() },
      { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    temp = null;
    await rekey(oldKey, dataKey,
      [{ id: "wrapped", wrapped: wrapped, iv: iv, salt: salt, createdAt: new Date().toISOString() }, newSessionRow(dataKey)],
      [KEY_ID]);
  }

  // Unlock (prf mode): unwrap the data key with the passkey's secret.
  // Throws if the secret is wrong (the wrapped key won't decrypt).
  async function unlockPrf(prfSecret) {
    var row = await getRow("wrapped");
    if (!row) {
      throw new Error("No locked key found.");
    }
    var kek = await kekFrom(prfSecret, row.salt);
    var dataKey = await crypto.subtle.unwrapKey("raw", row.wrapped, kek,
      { name: "AES-GCM", iv: row.iv, additionalData: wrapAad() }, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    var session = newSessionRow(dataKey);
    await tx("keys", "readwrite", function (s) { return s.put(session); });
    keyPromise = null;
  }

  // Turn Device unlock off (prf mode): back to a plain device key. Must be unlocked.
  async function disablePrfKey() {
    var oldKey = await getKey();
    var key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await rekey(oldKey, key, [{ id: KEY_ID, key: key, createdAt: new Date().toISOString() }], ["wrapped", "session"]);
  }

  // Forget the unlocked copy of the key (prf mode). Device mode: nothing to do.
  async function lockSession() {
    keyPromise = null;
    sessionStorage.removeItem("dgb_sid");
    try {
      await tx("keys", "readwrite", function (s) { return s.delete("session"); });
    } catch (e) { /* no vault yet */ }
  }

  // ---------- Encrypt / decrypt ----------
  var enc = new TextEncoder();
  var dec = new TextDecoder();

  // "additionalData" ties each blob to its slot, so a fitness file can't be
  // swapped into the registration slot without decryption failing.
  function aad(slot, part) {
    return enc.encode("dgb:" + slot + ":" + part);
  }

  async function encryptWith(key, slot, part, data) {
    var iv = crypto.getRandomValues(new Uint8Array(12)); // new random IV every time
    var cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv, additionalData: aad(slot, part) }, key, data);
    return { iv: iv, data: cipher };
  }

  function decryptWith(key, slot, part, box) {
    return crypto.subtle.decrypt({ name: "AES-GCM", iv: box.iv, additionalData: aad(slot, part) }, key, box.data);
  }

  async function encrypt(slot, part, data) {
    return encryptWith(await getKey(), slot, part, data);
  }

  async function decrypt(slot, part, box) {
    return decryptWith(await getKey(), slot, part, box);
  }

  async function sha256Hex(data) {
    var d = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
    return Array.prototype.map.call(d, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }

  // ---------- Flags in localStorage (nothing sensitive) ----------
  function setFlag(slot, record) {
    localStorage.setItem(FLAG_PREFIX + slot, JSON.stringify({
      added: true,
      inVault: true,
      addedAt: record.addedAt,
      level: record.verdict ? record.verdict.level : ""
    }));
  }

  function getFlag(slot) {
    try {
      return JSON.parse(localStorage.getItem(FLAG_PREFIX + slot) || "null");
    } catch (e) {
      return null;
    }
  }

  // ---------- Public API ----------

  // Save a document: bytes = the file (ArrayBuffer), record = details + results.
  async function saveDoc(slot, bytes, mime, record) {
    var fileHash = await sha256Hex(bytes);
    var full = Object.assign({}, record, { mime: mime, storedSha256: fileHash, size: bytes.byteLength });
    var file = await encrypt(slot, "file", bytes);
    var meta = await encrypt(slot, "meta", enc.encode(JSON.stringify(full)));
    await tx("docs", "readwrite", function (s) {
      return s.put({ slot: slot, v: 1, file: file, meta: meta, savedAt: new Date().toISOString() });
    });
    setFlag(slot, full);
    return full;
  }

  // Just the details (no file). Returns null if nothing is saved,
  // or { tampered: true } if the details can't be decrypted.
  async function getRecord(slot) {
    var row = await tx("docs", "readonly", function (s) { return s.get(slot); });
    if (!row) {
      return null;
    }
    var key = await getKey(); // throws { locked: true } when the glove box is locked
    try {
      return JSON.parse(dec.decode(await decryptWith(key, slot, "meta", row.meta)));
    } catch (e) {
      return { tampered: true, problem: "The saved details couldn't be unlocked. They may have been changed." };
    }
  }

  // The file + details, with the tamper checks.
  // Returns { ok, bytes, mime, record, problem }.
  async function openDoc(slot) {
    var row = await tx("docs", "readonly", function (s) { return s.get(slot); });
    if (!row) {
      return { ok: false, missing: true, problem: "No document saved." };
    }
    var record;
    var key;
    try {
      key = await getKey();
    } catch (locked) {
      return { ok: false, locked: true, problem: "The glove box is locked. Unlock it to view your documents." };
    }
    try {
      record = JSON.parse(dec.decode(await decryptWith(key, slot, "meta", row.meta)));
    } catch (e) {
      return { ok: false, problem: "The saved details couldn't be unlocked. They may have been changed." };
    }
    if (!row.file) {
      return { ok: false, noFile: true, record: record,
        problem: "Only the details were saved (from an older version of the app). Add the file again to view it here." };
    }
    var bytes;
    try {
      bytes = await decryptWith(key, slot, "file", row.file);
    } catch (e2) {
      return { ok: false, record: record, problem: "The saved file couldn't be unlocked. It may have been changed." };
    }
    var hash = await sha256Hex(bytes);
    if (hash !== record.storedSha256) {
      return { ok: false, record: record, problem: "The saved file doesn't match its fingerprint. It may have been changed." };
    }
    return { ok: true, bytes: bytes, mime: record.mime, record: record };
  }

  async function remove(slot) {
    await tx("docs", "readwrite", function (s) { return s.delete(slot); });
    localStorage.removeItem(FLAG_PREFIX + slot);
  }

  // Delete the whole vault, key included.
  function wipeAll() {
    keyPromise = null;
    sessionStorage.removeItem("dgb_sid");
    return openDb().then(function (db) {
      db.close();
      dbPromise = null;
      return new Promise(function (resolve) {
        var req = indexedDB.deleteDatabase(DB_NAME);
        req.onsuccess = req.onerror = req.onblocked = function () { resolve(); };
      });
    }, function () { return undefined; });
  }

  // Ask the browser not to clear our storage when space runs low.
  function requestPersist() {
    if (navigator.storage && navigator.storage.persist) {
      return navigator.storage.persisted().then(function (already) {
        return already || navigator.storage.persist();
      }).catch(function () { return false; });
    }
    return Promise.resolve(false);
  }

  // Older versions kept details (chassis, plate...) in plain localStorage.
  // Move them into the vault (without a file) and leave only the flags behind.
  async function migrateLegacy() {
    for (var i = 0; i < SLOTS.length; i += 1) {
      var slot = SLOTS[i];
      var flag = getFlag(slot);
      if (flag && !flag.inVault) {
        var existing = await getRecord(slot);
        if (!existing) {
          var legacy = Object.assign({}, flag, { legacyNoFile: true });
          var meta = await encrypt(slot, "meta", enc.encode(JSON.stringify(legacy)));
          await tx("docs", "readwrite", function (s) {
            return s.put({ slot: slot, v: 1, file: null, meta: meta, savedAt: new Date().toISOString() });
          });
        }
        setFlag(slot, flag);
      }
    }
  }

  return {
    SLOTS: SLOTS,
    saveDoc: saveDoc,
    getRecord: getRecord,
    openDoc: openDoc,
    remove: remove,
    wipeAll: wipeAll,
    requestPersist: requestPersist,
    migrateLegacy: migrateLegacy,
    getFlag: getFlag,
    sha256Hex: sha256Hex,
    keyMode: keyMode,
    enablePrfKey: enablePrfKey,
    unlockPrf: unlockPrf,
    disablePrfKey: disablePrfKey,
    lockSession: lockSession
  };
})();
