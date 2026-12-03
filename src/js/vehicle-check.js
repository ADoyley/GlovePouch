/*
 * Linked vehicle check: the Certificate of Fitness and the Motor Vehicle
 * Registration Certificate should describe ONE vehicle.
 *
 * DGBVehicle.compare(fitnessFields, registrationFields) compares the details
 * both certificates have. The chassis number is the main one: it is stamped on
 * the vehicle and never changes. Plate, engine number, make, year and colour
 * are checked too when both certificates show them.
 *
 * DGBVehicle.mask("ABC1234") -> "•••1234" (only the last 4 characters shown).
 */
window.DGBVehicle = (function () {
  "use strict";

  var FIELDS = [
    { key: "chassisNumber", label: "Chassis no.", primary: true, sensitive: true },
    { key: "plateNumber", label: "Plate", sensitive: true },
    { key: "engineNumber", label: "Engine no.", sensitive: true },
    { key: "make", label: "Make" },
    { key: "year", label: "Year" },
    { key: "colour", label: "Colour" }
  ];

  function normalise(value) {
    return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  function mask(value) {
    var s = String(value || "");
    return s.length <= 4 ? s : "\u2022\u2022\u2022" + s.slice(-4);
  }

  function compare(a, b) {
    a = a || {};
    b = b || {};
    var result = { compared: [], matches: [], mismatches: [], primaryMatch: null };
    FIELDS.forEach(function (f) {
      var va = a[f.key];
      var vb = b[f.key];
      if (!va || !vb) {
        return;
      }
      var row = { key: f.key, label: f.label, a: va, b: vb, sensitive: !!f.sensitive, primary: !!f.primary };
      result.compared.push(row);
      if (normalise(va) === normalise(vb)) {
        result.matches.push(row);
      } else {
        result.mismatches.push(row);
      }
      if (f.primary) {
        result.primaryMatch = normalise(va) === normalise(vb);
      }
    });
    return result;
  }

  // Value as shown on screen: sensitive values masked to the last 4 characters.
  function show(row, which) {
    var v = which === "a" ? row.a : row.b;
    return row.sensitive ? mask(v) : String(v);
  }

  return { FIELDS: FIELDS, compare: compare, mask: mask, show: show, normalise: normalise };
})();
