/*
 * The order documents appear in, everywhere in the app (most important first):
 *   1. Motor Vehicle Registration (MVRC)
 *   2. Certificate of Fitness
 *   3. Insurance        (sample placeholder for now)
 *   4. Driver's licence (sample placeholder for now)
 *
 * Dashboard wallet, desktop panels, the vehicle check, the documents page,
 * the hand-over viewer's tabs and swipe order all read this list, so the
 * order only has to change here. (The wallet's sleeve positions follow it in
 * dashboard.css: first = the big sleeve on the left.)
 * Loaded in the <head> of every page, before anything that uses it.
 */
window.DGB_DOCS = (function () {
  "use strict";
  var ORDER = ["registration", "fitness", "insurance", "licence"];
  return {
    ORDER: ORDER,
    // The two that can be added and checked today (in the same order).
    REAL: ORDER.filter(function (id) { return id === "registration" || id === "fitness"; }),
    TITLE: {
      registration: "Certificate of Registration",
      fitness: "Certificate of Fitness",
      insurance: "Insurance",
      licence: "Driver's licence"
    },
    SHORT: { registration: "Registration", fitness: "Fitness", insurance: "Insurance", licence: "Licence" },
    // Sort any list of ids (or objects with an id) into this order.
    sort: function (list, idOf) {
      idOf = idOf || function (x) { return x; };
      return list.slice().sort(function (a, b) { return ORDER.indexOf(idOf(a)) - ORDER.indexOf(idOf(b)); });
    }
  };
})();
