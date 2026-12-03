/*
 * Layout helper, shared by every page (load with defer).
 *
 * The three layouts are pure CSS media queries (see navbar.css and layout.css):
 *   portrait   phone held upright      -> menu bar at the bottom
 *   landscape  phone held sideways     -> menu rail on the right (or left) edge
 *              (orientation: landscape and max-height: 500px)
 *   desktop    wide screen             -> menu bar at the top
 *              (min-width: 1024px and min-height: 501px)
 * Tablets held upright (e.g. 768 x 1024) use the portrait layout.
 *
 * This file only:
 *  1. puts the current mode on <html data-layout="..."> for scripts that need it;
 *  2. keeps your place when the layout changes (turning the phone): it remembers
 *     which element is at the top of the screen and scrolls back to it, so the
 *     page doesn't jump to somewhere else.
 */
(function () {
  "use strict";

  var LANDSCAPE = "(orientation: landscape) and (max-height: 500px)";
  var DESKTOP = "(min-width: 1024px) and (min-height: 501px)";
  var landscapeQuery = window.matchMedia(LANDSCAPE);
  var desktopQuery = window.matchMedia(DESKTOP);

  function mode() {
    if (landscapeQuery.matches) { return "landscape"; }
    if (desktopQuery.matches) { return "desktop"; }
    return "portrait";
  }

  var current = mode();
  document.documentElement.setAttribute("data-layout", current);

  // ----- Remember the element at the top of the screen -----
  var anchor = null;

  function remember() {
    var x = window.innerWidth / 2;
    var el = document.elementFromPoint(x, 80) || document.elementFromPoint(x, window.innerHeight / 2);
    // Skip the fixed menu itself and tiny inline bits.
    while (el && el !== document.body && (el.closest(".tabbar") || el.getBoundingClientRect().height < 24)) {
      el = el.parentElement;
    }
    if (el && el !== document.body && el !== document.documentElement) {
      anchor = { el: el, offset: el.getBoundingClientRect().top };
    } else {
      anchor = null;
    }
  }

  var ticking = false;
  window.addEventListener("scroll", function () {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(function () { remember(); ticking = false; });
    }
  }, { passive: true });
  window.addEventListener("load", remember);

  function onChange() {
    var next = mode();
    if (next === current) { return; }
    current = next;
    document.documentElement.setAttribute("data-layout", next);
    // Let the new layout draw, then bring the same element back into view.
    var saved = anchor;
    window.requestAnimationFrame(function () {
      if (saved && document.contains(saved.el) && window.scrollY > 0) {
        var top = saved.el.getBoundingClientRect().top + window.scrollY - Math.max(0, Math.min(saved.offset, 120));
        window.scrollTo(0, Math.max(0, top));
      }
      remember();
      document.dispatchEvent(new CustomEvent("dgb:layoutchange", { detail: { layout: next } }));
    });
  }

  [landscapeQuery, desktopQuery].forEach(function (q) {
    if (q.addEventListener) { q.addEventListener("change", onChange); } else { q.addListener(onChange); }
  });

  window.DGBLayout = { mode: mode };
})();
