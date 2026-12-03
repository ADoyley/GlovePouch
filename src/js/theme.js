/* Digital Glove Box: shared theme loader.
 *
 * Load this in the <head> of EVERY page, before the stylesheets, as a normal
 * (not deferred) script. It reads the saved Customization choices from
 * localStorage and sets CSS variables on <html> straight away, so the page
 * never flashes the default colours first.
 *
 * Plain JavaScript on purpose: jQuery has not loaded yet at this point.
 * Settings (settings.js) calls window.dgbApplyTheme() to preview a change live.
 *
 * It also sets <html data-nav-side="right|left"> (Settings > Customization >
 * Navigation side). That decides which edge the menu rail sits on when a phone
 * is held sideways. Setting it here, before the page draws, avoids a jump.
 */
(function () {
  // Accent colours. "gold" is the original look.
  var ACCENTS = {
    gold:    { main: "#d4af37", light: "#f3d77a", deep: "#a8841f", rgb: "212, 175, 55" },
    silver:  { main: "#c0c6cf", light: "#eef1f5", deep: "#8a919c", rgb: "192, 198, 207" },
    emerald: { main: "#3fb37f", light: "#9be5c0", deep: "#23774f", rgb: "63, 179, 127" },
    ruby:    { main: "#d1495b", light: "#f2a0aa", deep: "#8f2433", rgb: "209, 73, 91" }
  };

  // Leather colours. "navy" is the original look.
  var LEATHERS = {
    navy:  { dark: "#0b1730", mid: "#14284f", light: "#1d3768" },
    black: { dark: "#0d0d0f", mid: "#1c1c20", light: "#2b2b31" },
    brown: { dark: "#24150b", mid: "#3d2414", light: "#5a3720" }
  };

  function read(key, fallback) {
    try {
      return localStorage.getItem("dgb_" + key) || fallback;
    } catch (error) {
      return fallback; // storage blocked (for example some private modes)
    }
  }

  function applyTheme(accentName, leatherName, textSize) {
    var root = document.documentElement;
    var accent = ACCENTS[accentName] || ACCENTS.gold;
    var leather = LEATHERS[leatherName] || LEATHERS.navy;

    root.style.setProperty("--gold", accent.main);
    root.style.setProperty("--gold-light", accent.light);
    root.style.setProperty("--gold-deep", accent.deep);
    root.style.setProperty("--accent-rgb", accent.rgb);

    root.style.setProperty("--navy-dark", leather.dark);
    root.style.setProperty("--navy", leather.mid);
    root.style.setProperty("--navy-light", leather.light);

    root.setAttribute("data-text-size", textSize === "large" ? "large" : "normal");

    // Match the browser bar colour to the leather.
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", leather.dark);
    }
  }

  applyTheme(read("accent", "gold"), read("leather", "navy"), read("textSize", "normal"));

  // Which edge the landscape menu rail uses. Right-handed by default.
  function applyNavSide(side) {
    document.documentElement.setAttribute("data-nav-side", side === "left" ? "left" : "right");
  }
  applyNavSide(read("navSide", "right"));
  window.dgbApplyNavSide = applyNavSide;

  // Shared with settings.js.
  window.DGB_THEME = { accents: ACCENTS, leathers: LEATHERS };
  window.dgbApplyTheme = applyTheme;
})();
