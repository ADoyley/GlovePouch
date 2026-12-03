/* Small helpers for the Digital Glove Box's localStorage keys (dgb_ prefix).
   settings.js uses these. Older page scripts still talk to localStorage
   directly; they use the same key names, so both ways work together. */
(function (global) {
  var PREFIX = "dgb_";

  function keyName(name) {
    if (name.indexOf(PREFIX) === 0) {
      return name;
    }
    return PREFIX + name;
  }

  function dgbGet(name) {
    return localStorage.getItem(keyName(name));
  }

  function dgbSet(name, value) {
    localStorage.setItem(keyName(name), value);
  }

  function dgbRemove(name) {
    localStorage.removeItem(keyName(name));
  }

  // Remove every dgb_ key (used by "Clear all my data"). Other sites' or
  // apps' data on the same origin is left alone.
  function dgbClearAll() {
    var keys = [];
    var i;
    for (i = 0; i < localStorage.length; i += 1) {
      var key = localStorage.key(i);
      if (key && key.indexOf(PREFIX) === 0) {
        keys.push(key);
      }
    }
    for (i = 0; i < keys.length; i += 1) {
      localStorage.removeItem(keys[i]);
    }
    return keys.length;
  }

  global.dgbGet = dgbGet;
  global.dgbSet = dgbSet;
  global.dgbRemove = dgbRemove;
  global.dgbClearAll = dgbClearAll;
})(window);
