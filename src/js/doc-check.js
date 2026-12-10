/*
 * Document checker for the Digital Glove Box.
 *
 * Call:  DGBCheck.run(file, slot, otherRecord)  ->  Promise of a report
 *   file        the File the user picked
 *   slot        "fitness" or "registration" (which card they are adding)
 *   otherRecord the saved record of the other document, if any (for cross-checks)
 *
 * The report has a list of checks. Each check is
 *   { id, status: "pass" | "warn" | "fail" | "info", title, detail }
 * plus the fields we found, the SHA-256 fingerprint and an overall verdict.
 *
 * Everything runs on the phone. The file is never uploaded anywhere. If the user
 * adds it, documents.js saves the file and the fields ENCRYPTED (secure-store.js).
 *
 * Needs: doc-rules.js, doc-sig.js, pdf-loader.js and vehicle-check.js loaded
 * first. pdf.js and jsQR (in src/js/vendor) are loaded only when a file is checked.
 */
window.DGBCheck = (function () {
  "use strict";

  var RULES = window.DGB_RULES;

  // A short line everyone sees under the results.
  var DISCLAIMER = "These checks look for signs that a file is genuine and unchanged. " +
    "They can't guarantee a document is authentic. The official CGDS portal is the only place " +
    "that can confirm a certificate.";

  // ---------- Loading the libraries (only when needed) ----------
  // pdf.js comes from pdf-loader.js (DGBPdf); jsQR (about 250 KB) is fetched
  // through loader.js the first time a QR code needs reading.
  function loadJsQR() {
    if (window.jsQR) { return Promise.resolve(window.jsQR); }
    return window.DGBLoad.script("js/vendor/jsqr-1.4.0/jsQR.js").then(function () {
      if (!window.jsQR) { throw new Error("QR reader didn't load"); }
      return window.jsQR;
    });
  }

  // Done with a PDF: close it and stop pdf.js's worker to give memory back.
  function closePdf(doc) {
    try { doc.destroy(); } catch (e) { /* already closed */ }
    window.DGBPdf.release();
  }

  // ---------- Level 1: what kind of file is it really? ----------
  // "Magic bytes": the first few bytes of a file say what it really is,
  // whatever its name or type says.
  function sniffType(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    var png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length >= 8 && png.every(function (b, i) { return bytes[i] === b; })) {
      return "image/png";
    }
    // "%PDF-" must appear in the first 1 KB.
    var head = window.DGBSig.bytesToLatin1(bytes.subarray(0, Math.min(1024, bytes.length)));
    if (head.indexOf("%PDF-") !== -1) {
      return "application/pdf";
    }
    return "";
  }

  async function sha256Hex(bytes) {
    var digest = await crypto.subtle.digest("SHA-256", bytes);
    return window.DGBSig.toHex(new Uint8Array(digest));
  }

  // ---------- Reading the PDF ----------
  async function readPdf(bytes) {
    var lib = await window.DGBPdf.load();
    // Safety options (no eval, no XFA forms) are set in pdf-loader.js.
    var doc = await window.DGBPdf.open(bytes);

    var items = [];
    var pageCount = Math.min(doc.numPages, 3); // certificates are 1-2 pages
    for (var p = 1; p <= pageCount; p += 1) {
      var page = await doc.getPage(p);
      // The viewport includes the page's rotation. CGDS certificates are
      // landscape pages rotated 90 degrees, so raw PDF positions would be sideways.
      var viewport = page.getViewport({ scale: 1 });
      var tc = await page.getTextContent();
      tc.items.forEach(function (item) {
        var str = (item.str || "").replace(/\s+/g, " ").trim();
        if (str) {
          // Position on the page as you see it: x to the right, y downwards.
          var t = lib.Util.transform(viewport.transform, item.transform);
          items.push({
            str: str,
            x: t[4],
            y: (p * 10000) + t[5], // keep pages apart
            w: item.width,
            h: Math.hypot(t[2], t[3]) || item.height || 10 // font size
          });
        }
      });
    }
    var meta = {};
    try {
      var info = (await doc.getMetadata()).info || {};
      meta = {
        producer: info.Producer || "", creator: info.Creator || "", author: info.Author || "",
        subject: info.Subject || "", title: info.Title || "",
        created: info.CreationDate || "", modified: info.ModDate || "",
        linearized: !!info.IsLinearized, xfa: !!info.IsXFAPresent, collection: !!info.IsCollectionPresent,
        encrypted: !!info.EncryptFilterName
      };
    } catch (e) {
      meta = {};
    }
    return { doc: doc, items: items, pageCount: doc.numPages, meta: meta };
  }

  // Group text pieces into rows (same height on the page), left to right.
  function toRows(items) {
    var sorted = items.slice().sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    var rows = [];
    sorted.forEach(function (item) {
      var row = rows[rows.length - 1];
      if (row && Math.abs(row.y - item.y) <= Math.max(3, item.h * 0.5)) {
        row.items.push(item);
      } else {
        rows.push({ y: item.y, items: [item] });
      }
    });
    rows.forEach(function (row) {
      row.items.sort(function (a, b) { return a.x - b.x; });
    });
    return rows;
  }

  // ---------- Finding the fields ----------
  function cleanValue(text) {
    return String(text || "").replace(/^[\s:#.\-–]+/, "").replace(/\s+/g, " ").trim();
  }

  function normalise(text) {
    return String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

  // Find a date in text and return "YYYY-MM-DD", or "" if there is none.
  // Jamaica writes dates day first, so 03/04/2026 means 3 April 2026.
  function parseDate(text) {
    var t = String(text || "");
    var m;
    var y;
    var mo;
    var d;
    if ((m = /\b(\d{4})[\-\/.](\d{1,2})[\-\/.](\d{1,2})\b/.exec(t))) {
      y = +m[1]; mo = +m[2]; d = +m[3];
    } else if ((m = /\b(\d{1,2})[\-\/.](\d{1,2})[\-\/.](\d{4})\b/.exec(t))) {
      d = +m[1]; mo = +m[2]; y = +m[3];
      if (mo > 12 && d <= 12) { var swap = d; d = mo; mo = swap; }
    } else if ((m = /\b(\d{1,2})(?:st|nd|rd|th)?[\s\-\/.]+([A-Za-z]{3,9})\.?[\s\-\/.,]+(\d{4})\b/.exec(t))) {
      d = +m[1]; mo = MONTHS[m[2].slice(0, 4).toLowerCase()] || MONTHS[m[2].slice(0, 3).toLowerCase()]; y = +m[3];
    } else if ((m = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(t))) {
      mo = MONTHS[m[1].slice(0, 4).toLowerCase()] || MONTHS[m[1].slice(0, 3).toLowerCase()]; d = +m[2]; y = +m[3];
    } else {
      return "";
    }
    var date = new Date(Date.UTC(y, mo - 1, d));
    if (!mo || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || y < 1950 || y > 2100) {
      return "";
    }
    return date.toISOString().slice(0, 10);
  }

  // Does this text piece start with a label? Returns the text after the label
  // (may be empty), or null if it isn't that label.
  function matchLabel(str, labelRe) {
    var m = new RegExp(labelRe.source, labelRe.flags.replace("g", "")).exec(str);
    if (!m || m.index > 3) {
      return null; // label must be at the start of the piece, not inside a sentence
    }
    return str.slice(m.index + m[0].length);
  }

  // Is this piece of text one of the labels (so not a value)? For example in a
  // "Make | Model | Year" header row, "Model" is the next label, not the make.
  function isLabelText(str) {
    if ((RULES.OTHER_LABELS || []).some(function (re) { return re.test(str); })) {
      return true;
    }
    return Object.keys(RULES.FIELDS).some(function (key) {
      return RULES.FIELDS[key].labels.some(function (re) {
        var rest = matchLabel(str, re);
        return rest !== null && cleanValue(rest).length === 0;
      });
    });
  }

  // Pick the best value for one field from all candidates.
  function pickValue(field, candidates) {
    var cleaned = candidates.map(cleanValue).filter(function (v) {
      return v && v.length <= 40 && !isLabelText(v);
    });
    if (field.isDate) {
      for (var i = 0; i < cleaned.length; i += 1) {
        var iso = parseDate(cleaned[i]);
        if (iso) {
          return { value: iso, raw: cleaned[i], valid: true };
        }
      }
      return cleaned.length ? { value: cleaned[0], raw: cleaned[0], valid: false } : null;
    }
    for (var j = 0; j < cleaned.length; j += 1) {
      if (!field.format || field.format.test(cleaned[j])) {
        return { value: cleaned[j], raw: cleaned[j], valid: true };
      }
    }
    return cleaned.length ? { value: cleaned[0], raw: cleaned[0], valid: false } : null;
  }

  // Look next to each label (same row, to the right) and under it (next row).
  function extractFields(items) {
    var rows = toRows(items);
    var found = {};

    Object.keys(RULES.FIELDS).forEach(function (key) {
      var field = RULES.FIELDS[key];
      var candidates = [];

      rows.forEach(function (row, rowIndex) {
        row.items.forEach(function (item, itemIndex) {
          field.labels.forEach(function (labelRe) {
            var rest = matchLabel(item.str, labelRe);
            if (rest === null) {
              return;
            }
            // a) "Chassis Number: ABC123" in one piece
            if (cleanValue(rest)) {
              candidates.push(rest);
            }
            // b) the next piece on the same row
            var right = row.items[itemIndex + 1];
            if (right) {
              candidates.push(right.str);
            }
            // c) the piece under the label (for "label above value" layouts)
            var below = rows[rowIndex + 1];
            if (below && (below.y - row.y) < item.h * 3) {
              var under = below.items.filter(function (b) {
                return b.x < item.x + Math.max(item.w, 40) && b.x + b.w > item.x - 10;
              })[0];
              if (under) {
                candidates.push(under.str);
              }
            }
          });
        });
      });

      var picked = pickValue(field, candidates);
      if (picked) {
        found[key] = picked;
      }
    });

    return found;
  }

  function detectType(fullText) {
    var scores = {};
    Object.keys(RULES.TYPES).forEach(function (kind) {
      scores[kind] = RULES.TYPES[kind].keywords.filter(function (re) { return re.test(fullText); }).length;
    });
    var best = Object.keys(scores).sort(function (a, b) { return scores[b] - scores[a]; });
    if (!scores[best[0]] || scores[best[0]] === scores[best[1]]) {
      return "";
    }
    return best[0];
  }

  // ---------- Level 2: QR codes ----------
  function scanCanvas(jsQR, canvas) {
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    var data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    var code = jsQR(data.data, canvas.width, canvas.height, { inversionAttempts: "attemptBoth" });
    return code ? code.data : "";
  }

  async function qrFromPdf(doc) {
    var jsQR = await loadJsQR();
    var pages = Math.min(doc.numPages, 2);
    var scales = [2, 3];
    for (var p = 1; p <= pages; p += 1) {
      var page = await doc.getPage(p);
      for (var s = 0; s < scales.length; s += 1) {
        var viewport = page.getViewport({ scale: scales[s] });
        var canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        var ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: viewport }).promise;
        var text = scanCanvas(jsQR, canvas);
        canvas.width = canvas.height = 0; // free the memory
        if (text) {
          page.cleanup();
          return text;
        }
      }
      page.cleanup(); // drop this page's fonts/images before the next one
    }
    return "";
  }

  async function qrFromImage(file) {
    var jsQR = await loadJsQR();
    var bitmap = await createImageBitmap(file);
    var scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    var canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) { bitmap.close(); } // the full-size photo isn't needed any more
    var text = scanCanvas(jsQR, canvas);
    canvas.width = canvas.height = 0;
    return text;
  }

  // Where does the QR point, and does it mention this certificate?
  function judgeQr(text, fields) {
    var out = { text: text, isUrl: false, host: "", official: false, govJm: false, https: false, matches: [] };
    try {
      var url = new URL(text);
      if (url.protocol === "http:" || url.protocol === "https:") {
        out.isUrl = true;
        out.url = url.href;
        out.host = url.hostname.toLowerCase(); // punycode, so look-alike letters show up
        out.https = url.protocol === "https:";
        out.official = RULES.OFFICIAL_HOSTS.indexOf(out.host) !== -1;
        out.govJm = out.official || (out.host.length > RULES.OFFICIAL_SUFFIX.length &&
          out.host.slice(-RULES.OFFICIAL_SUFFIX.length) === RULES.OFFICIAL_SUFFIX);
      }
    } catch (e) {
      out.isUrl = false;
    }
    var haystack;
    try {
      haystack = normalise(decodeURIComponent(text));
    } catch (e2) {
      haystack = normalise(text);
    }
    ["certificateNumber", "referenceNumber", "chassisNumber", "mvid", "plateNumber"].forEach(function (key) {
      var v = fields[key] && normalise(fields[key].value);
      if (v && v.length >= 4 && haystack.indexOf(v) !== -1) {
        out.matches.push(key);
      }
    });
    return out;
  }

  // ---------- Active content (hidden code, attachments, actions) ----------
  // Two ways of looking, because each can miss things the other sees:
  //  1. A raw scan of the file's bytes for risky PDF names (/JavaScript, /Launch...).
  //     Names are never encrypted, but compressed "object streams" hide them.
  //  2. pdf.js, which fully reads the file (also when encrypted or compressed):
  //     document scripts, attachments, form scripts, links and page annotations.
  function isGovJmHost(host) {
    host = String(host || "").toLowerCase();
    return RULES.OFFICIAL_HOSTS.indexOf(host) !== -1 ||
      (host.length > RULES.OFFICIAL_SUFFIX.length && host.slice(-RULES.OFFICIAL_SUFFIX.length) === RULES.OFFICIAL_SUFFIX);
  }

  async function scanActiveContent(bytes, doc, meta) {
    var found = [];      // reasons the file is refused
    var badLinks = [];   // links to non-government websites (warning only)
    function note(why) {
      if (found.indexOf(why) === -1) {
        found.push(why);
      }
    }
    function checkUrl(url) {
      if (!url) {
        return;
      }
      try {
        var u = new URL(url);
        if (u.protocol !== "http:" && u.protocol !== "https:" && u.protocol !== "mailto:") {
          note("a link of an unusual type (" + u.protocol.replace(":", "") + ")");
        } else if (u.protocol !== "mailto:" && !isGovJmHost(u.hostname) && badLinks.indexOf(u.hostname) === -1) {
          badLinks.push(u.hostname);
        }
      } catch (e) {
        // Not a full web address (e.g. a link inside the file): ignore.
      }
    }

    // 1. Raw scan. "(?![A-Za-z0-9])" makes sure "/JS" doesn't match "/JSON".
    var text = window.DGBSig.bytesToLatin1(bytes);
    // PDF names may hide letters as "#xx" codes (/J#61vaScript = /JavaScript).
    // Decode them first so that trick doesn't slip past the scan.
    text = text.replace(/\/[^\s\/\[\]<>(){}%]*#[0-9A-Fa-f]{2}[^\s\/\[\]<>(){}%]*/g, function (name) {
      return name.replace(/#([0-9A-Fa-f]{2})/g, function (m, hex) {
        return String.fromCharCode(parseInt(hex, 16));
      });
    });
    RULES.RISKY_PDF_NAMES.forEach(function (item) {
      if (new RegExp("/" + item.name + "(?![A-Za-z0-9])").test(text)) {
        note(item.why);
      }
    });
    var partial = /\/ObjStm(?![A-Za-z0-9])/.test(text);

    // 2. pdf.js
    if (meta.xfa) { note("an XFA form (can contain scripts)"); }
    if (meta.collection) { note("hidden attached files (a PDF portfolio)"); }
    var fields = null;
    try { fields = await doc.getFieldObjects(); } catch (e0) { fields = null; }
    // Signature boxes whose scripts pdf.js can't list as form fields (see below).
    // Each one is looked up on its page instead, where pdf.js does show scripts.
    var sigFieldIds = [];
    try {
      var js = await doc.getJSActions();
      if (js && Object.keys(js).length) { note("JavaScript code"); }
      if (await doc.hasJSActions()) {
        // pdf.js 4.x quirk: hasJSActions() says "yes" for ANY file with a signature
        // box, because a signature field object has no "actions" entry at all
        // (undefined, not null), so normal digitally signed PDFs looked like code.
        // Only excuse that exact case; the signature boxes are still checked
        // for scripts on their pages below. Anything else still counts as code.
        sigFieldIds = signatureOnlyQuirk(fields);
        if (!sigFieldIds) { note("JavaScript code"); sigFieldIds = []; }
      }
    } catch (e1) { /* older pdf.js: skip */ }
    try {
      var attachments = await doc.getAttachments();
      if (attachments && Object.keys(attachments).length) { note("a hidden attached file"); }
    } catch (e2) { /* skip */ }
    try {
      if (fields) {
        Object.keys(fields).forEach(function (name) {
          (fields[name] || []).forEach(function (f) {
            if (f && f.actions && Object.keys(f.actions).length) { note("form scripts"); }
          });
        });
      }
    } catch (e3) { /* skip */ }
    try {
      var outline = await doc.getOutline();
      (function walk(items) {
        (items || []).forEach(function (o) {
          checkUrl(o.url || o.unsafeUrl);
          if (o.attachment) { note("a link into an attached file"); }
          walk(o.items);
        });
      })(outline);
    } catch (e4) { /* skip */ }
    for (var p = 1; p <= doc.numPages; p += 1) {
      var page = await doc.getPage(p);
      var annots = [];
      try {
        annots = await page.getAnnotations({ intent: "display" });
      } catch (e5) { annots = []; }
      annots.forEach(function (a) {
        if (RULES.RISKY_ANNOTATIONS.indexOf(a.subtype) !== -1) {
          note(a.subtype === "FileAttachment" ? "a hidden attached file" : "embedded media (" + a.subtype + ")");
        }
        if (a.actions && Object.keys(a.actions).length) { note("scripts that run on click or open"); }
        if (a.attachment) { note("a link into an attached file"); }
        checkUrl(a.url || a.unsafeUrl);
      });
      if (sigFieldIds.length) {
        // Signature boxes: look at every widget, hidden ones included ("any").
        var all = [];
        try { all = await page.getAnnotations({ intent: "any" }); } catch (e6) { all = []; }
        all.forEach(function (a) {
          var at = sigFieldIds.indexOf(a.id);
          if (at === -1) { return; }
          sigFieldIds.splice(at, 1);
          if (a.actions && Object.keys(a.actions).length) { note("JavaScript code"); }
        });
      }
    }
    // A signature box that isn't on any page couldn't be checked. If the file
    // packs objects into compressed streams, the raw scan couldn't see its
    // dictionary either, so refuse rather than guess.
    if (sigFieldIds.length && partial) { note("JavaScript code"); }
    return { found: found, badLinks: badLinks, partial: partial };
  }

  // Returns the ids of the signature fields when they are the ONLY reason
  // pdf.js's hasJSActions() said "yes" (its signature-field quirk), else null.
  function signatureOnlyQuirk(fields) {
    if (!fields) { return null; }
    var ids = [];
    var other = false;
    Object.keys(fields).forEach(function (name) {
      (fields[name] || []).forEach(function (f) {
        if (!f || f.actions === null) { return; }          // no scripts: fine
        if (f.type === "signature" && f.actions === undefined && f.id) {
          ids.push(f.id);                                  // the quirk
        } else {
          other = true;                                    // a real script
        }
      });
    });
    return other || !ids.length ? null : ids;
  }

  // Pictures: look for data hidden after the end of the image. Saving re-draws
  // the picture through a canvas, which drops anything extra (and location data).
  function trailingImageBytes(bytes, type) {
    var end = -1;
    var i;
    if (type === "image/jpeg") {
      for (i = bytes.length - 2; i > 1; i -= 1) {
        if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) { end = i + 2; break; }
      }
    } else if (type === "image/png") {
      for (i = bytes.length - 8; i > 8; i -= 1) {
        if (bytes[i] === 0x49 && bytes[i + 1] === 0x45 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x44) { end = i + 8; break; }
      }
    }
    return end === -1 ? 0 : bytes.length - end;
  }

  // Re-draw a picture through a canvas -> a clean PNG/JPEG with no extras.
  async function cleanImage(file, type) {
    var bitmap = await createImageBitmap(file);
    var scale = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
    var canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) { bitmap.close(); }
    var outType = type === "image/png" ? "image/png" : "image/jpeg";
    var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, outType, 0.92); });
    canvas.width = canvas.height = 0;
    return { blob: blob, type: outType };
  }

  // Soft check: does the file look like it came from the CGDS system?
  function cgdsFingerprint(meta, kind) {
    var fp = RULES.CGDS_FINGERPRINT;
    var problems = [];
    if (!fp.author.test(meta.author || "")) { problems.push("author"); }
    if (!fp.subject.test(meta.subject || "")) { problems.push("subject"); }
    if (!fp.producer.test(meta.producer || "")) { problems.push("producer"); }
    if (!fp.creator.test(meta.creator || "")) { problems.push("creator"); }
    if (kind && fp.title[kind] && !fp.title[kind].test(meta.title || "")) { problems.push("title"); }
    return problems;
  }

  // ---------- Dates ----------
  function daysFromToday(iso) {
    var today = new Date();
    var todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.round((Date.parse(iso + "T00:00:00Z") - todayUtc) / 86400000);
  }

  function niceDate(iso) {
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    var parts = iso.split("-");
    return (+parts[2]) + " " + months[+parts[1] - 1] + " " + parts[0];
  }

  // ---------- The whole run ----------
  // ctx = { other: record of the other certificate, same: record already saved
  //         in this slot (when replacing) }. Either may be missing.
  async function run(file, slot, ctx) {
    ctx = ctx || {};
    if (ctx.fields) {
      ctx = { other: ctx }; // older callers passed the other record directly
    }
    var otherRecord = ctx.other && !ctx.other.tampered ? ctx.other : null;
    var sameRecord = ctx.same && !ctx.same.tampered ? ctx.same : null;
    var checks = [];
    var report = {
      checks: checks,
      fields: {},
      kind: "",
      sniffedType: "",
      sha256: "",
      signature: null,
      qr: null,
      canAdd: true,
      verifyUrl: RULES.PORTAL_URLS[slot] || RULES.PORTAL_URLS.fitness,
      disclaimer: DISCLAIMER
    };
    function add(id, status, title, detail) {
      checks.push({ id: id, status: status, title: title, detail: detail || "" });
    }

    // 1. Size
    if (!file || file.size === 0) {
      add("size", "fail", "The file is empty", "Please choose the certificate file again.");
      report.canAdd = false;
      return finish(report);
    }
    if (file.size > RULES.MAX_FILE_BYTES) {
      add("size", "fail", "The file is too big",
        "It is " + (file.size / 1048576).toFixed(1) + " MB. The limit is " +
        Math.round(RULES.MAX_FILE_BYTES / 1048576) + " MB. Certificates from CGDS are usually 1-2 MB.");
      report.canAdd = false;
      return finish(report);
    }

    var bytes = new Uint8Array(await file.arrayBuffer());

    // 2. Real file type (magic bytes)
    var sniffed = sniffType(bytes);
    report.sniffedType = sniffed;
    var looksPdfByName = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
    if (!sniffed) {
      add("type", "fail", "This isn't a PDF or a photo",
        "The file's contents don't match a PDF, JPEG or PNG" +
        (looksPdfByName ? ", even though its name ends in .pdf." : ".") + " Please choose the certificate file.");
      report.canAdd = false;
      return finish(report);
    }
    var nameSaysPdf = /\.pdf$/i.test(file.name);
    if ((sniffed === "application/pdf") !== nameSaysPdf && /\.(pdf|jpe?g|png)$/i.test(file.name)) {
      add("type", "warn", "File name and contents don't match",
        "The name says one type, but the file is really a " + (sniffed === "application/pdf" ? "PDF" : "picture") + ".");
    } else {
      add("type", "pass", sniffed === "application/pdf" ? "It's a real PDF file" : "It's a real picture file",
        "Checked from the file's contents, not just its name.");
    }

    // 3. Fingerprint
    report.sha256 = await sha256Hex(bytes);
    if (otherRecord && otherRecord.sha256 === report.sha256) {
      add("duplicate", "warn", "Same file as your other document",
        "This exact file is already saved as your other certificate.");
    }
    if (sameRecord && sameRecord.sha256 === report.sha256) {
      add("same-file", "info", "You've already saved this exact file", "Saving it again changes nothing.");
    }

    // ---------- Pictures: QR only, no text reading ----------
    if (sniffed !== "application/pdf") {
      var extra = trailingImageBytes(bytes, sniffed);
      if (extra > 16) {
        add("hidden-data", "warn", "Extra data hidden after the picture",
          extra + " bytes after the end of the image. It will be removed when the picture is saved.");
      }
      add("clean-image", "info", "The picture will be re-saved cleanly",
        "We redraw it before saving, which removes location data and anything hidden inside.");
      add("text", "warn", "Only a QR code can be checked in a picture",
        "We can't read the certificate's details from photos yet. For the full set of checks, add the PDF you downloaded from CGDS.");
      report.kind = slot;
      try {
        var imageQr = await qrFromImage(file);
        report.qr = imageQr ? judgeQr(imageQr, {}) : null;
      } catch (e) {
        report.qr = null;
      }
      addQrChecks(report, add, true);
      return finish(report);
    }

    // ---------- PDFs ----------
    var pdf;
    try {
      pdf = await readPdf(bytes);
    } catch (error) {
      if (window.DGBPdf) { window.DGBPdf.release(); }
      add("open", "fail", "This PDF can't be opened",
        "It may be damaged or password-protected (" + (error && error.message ? error.message : "unknown error") + ").");
      report.canAdd = false;
      return finish(report);
    }
    report.meta = pdf.meta;

    // Hidden code / attachments / actions -> refuse the file.
    var active = await scanActiveContent(bytes, pdf.doc, pdf.meta);
    report.active = active;
    if (active.found.length) {
      add("active", "fail", "It contains hidden code or attachments",
        "Found: " + active.found.join("; ") + ". A real certificate is just a document, so this file isn't safe to keep.");
      report.canAdd = false;
      report.hiddenCode = true;
      closePdf(pdf.doc);
      return finish(report);
    }
    add("active", "pass", "No hidden code or attachments",
      "Checked for scripts, attached files, launch/submit actions, embedded media and XFA forms" +
      (active.partial ? " (parts of this file are compressed, so the PDF reader did the full check)." : "."));
    if (active.badLinks.length) {
      add("links", "warn", "Links to non-government websites", active.badLinks.join(", ") + ". Don't enter details on these sites.");
    }

    // Edited after it was issued? More saved versions than expected, or a
    // modified date that isn't the creation date.
    var eofCount = (window.DGBSig.bytesToLatin1(bytes).match(/%%EOF/g) || []).length;
    var allowedEof = pdf.meta.linearized ? 2 : 1;
    var edits = [];
    if (eofCount > allowedEof) {
      edits.push("it contains " + eofCount + " saved versions (changes were added later)");
    }
    if (pdf.meta.modified && pdf.meta.created && pdf.meta.modified !== pdf.meta.created) {
      edits.push("its 'modified' date is different from its 'created' date");
    }
    if (edits.length) {
      add("edited", "warn", "Edited after it was issued?", "This file was changed after it was made: " + edits.join("; ") + ".");
    } else {
      add("edited", "pass", "Not edited since it was made", "One saved version, and no later 'modified' date.");
    }

    var fullText = pdf.items.map(function (i) { return i.str; }).join(" ");
    if (fullText.length < 20) {
      add("text", "warn", "No readable text in this PDF",
        "It may be a scanned picture. We can't read its details, so other checks are limited.");
    }

    // 4. Which document is it?
    var kind = detectType(fullText);
    report.kind = kind || "";
    var slotTitle = RULES.TYPES[slot] ? RULES.TYPES[slot].title : "certificate";
    if (!kind) {
      add("kind", "warn", "We couldn't tell which certificate this is",
        "It doesn't mention fitness or registration the way a CGDS certificate does.");
    } else if (kind !== slot) {
      add("kind", "fail", "This looks like your " + RULES.TYPES[kind].title,
        "You're adding a " + slotTitle + ". Check you picked the right file.");
    } else {
      add("kind", "pass", "Looks like a " + RULES.TYPES[kind].title, "");
    }

    // Soft check: file details CGDS uses. Easy to fake, so amber at worst.
    var fpProblems = cgdsFingerprint(pdf.meta, kind || slot);
    report.looksCgds = fpProblems.length === 0;
    if (report.looksCgds) {
      add("made-by", "pass", "File details match the CGDS system",
        "Made by ICT Authority's CGDS certificate service. (These details are easy to fake, so this only catches obvious copies.)");
    } else {
      add("made-by", "warn", "File details don't match the CGDS system",
        "Different " + fpProblems.join(", ") + " from real CGDS files. It may have been re-saved or made elsewhere. (Easy to fake either way.)");
    }

    // 5. Fields
    var fields = extractFields(pdf.items);
    report.fields = fields;
    var required = RULES.REQUIRED[kind || slot] || [];
    var missing = required.filter(function (key) { return !fields[key]; });
    if (missing.length === required.length) {
      add("fields", "fail", "No certificate details found",
        "We couldn't find a certificate number, chassis number or expiry date in this file.");
    } else if (missing.length) {
      add("fields", "warn", "Some details are missing",
        "Not found: " + missing.map(function (k) { return RULES.FIELDS[k].label.replace(/\.$/, ""); }).join(", ") + ".");
    } else {
      add("fields", "pass", "All the main details were found",
        required.map(function (k) { return RULES.FIELDS[k].label.replace(/\.$/, ""); }).join(", ") + ".");
    }

    // 6. Formats
    var badFormat = Object.keys(fields).filter(function (k) { return !fields[k].valid; });
    if (Object.keys(fields).length) {
      if (badFormat.length) {
        add("format", "warn", "Some details look unusual",
          badFormat.map(function (k) {
            var f = RULES.FIELDS[k];
            return f.label + (f.isDate ? " isn't a date we can read" : " isn't " + (f.formatHint || "the usual format"));
          }).join("; ") + ".");
      } else {
        add("format", "pass", "Details are in the expected format", "");
      }
    }

    // 7. Dates
    var issue = fields.issueDate && fields.issueDate.valid ? fields.issueDate.value : "";
    var expiry = fields.expiryDate && fields.expiryDate.valid ? fields.expiryDate.value : "";
    if (issue && daysFromToday(issue) > 0) {
      add("issued", "warn", "Issue date is in the future", "Issued " + niceDate(issue) + ".");
    }
    if (issue && expiry && expiry <= issue) {
      add("dates", "fail", "Dates don't make sense", "It expires before it was issued.");
    }
    if (expiry) {
      var left = daysFromToday(expiry);
      if (left < 0) {
        add("expiry", "fail", "Expired on " + niceDate(expiry), "You'll need a new certificate.");
        report.expired = true;
      } else if (left <= RULES.EXPIRING_SOON_DAYS) {
        add("expiry", "warn", "Expires soon: " + niceDate(expiry), left + " day" + (left === 1 ? "" : "s") + " left.");
      } else {
        add("expiry", "pass", "In date until " + niceDate(expiry), "");
      }
    }

    // 8. Linked vehicle check: both certificates should describe one vehicle.
    var plain = {};
    Object.keys(fields).forEach(function (k) { plain[k] = fields[k].value; });
    if (otherRecord && otherRecord.fields && window.DGBVehicle) {
      var pair = slot === "fitness" ? [plain, otherRecord.fields] : [otherRecord.fields, plain];
      var cmp = window.DGBVehicle.compare(pair[0], pair[1]);
      report.vehicle = cmp;
      report.vehicleOrder = ["fitness", "registration"]; // which side is "a" / "b" in report.vehicle (display shows registration first)
      if (!cmp.compared.length) {
        add("vehicle", "warn", "Couldn't compare with your other certificate", "Neither chassis nor plate was found on both.");
      } else if (cmp.mismatches.length) {
        report.vehicleMismatch = true;
        add("vehicle", "fail", "Doesn't match your other certificate",
          "Different " + cmp.mismatches.map(function (m) { return m.label.toLowerCase().replace(/\.$/, ""); }).join(", ") +
          ". The two certificates seem to be for different vehicles.");
      } else {
        add("vehicle", "pass", "Matches your other certificate",
          "Same " + cmp.matches.map(function (m) { return m.label.toLowerCase().replace(/\.$/, ""); }).join(", ") + ".");
      }
    } else {
      add("vehicle", "info", "Not compared yet",
        "When you add your other certificate, we'll check they're for the same vehicle (chassis, plate, engine, make, year, colour).");
    }

    // Replacing a certificate of the same kind?
    if (sameRecord && sameRecord.fields && sameRecord.sha256 !== report.sha256) {
      var sameVehicle = window.DGBVehicle && plain.chassisNumber && sameRecord.fields.chassisNumber &&
        window.DGBVehicle.normalise(plain.chassisNumber) === window.DGBVehicle.normalise(sameRecord.fields.chassisNumber);
      var changedIds = RULES.CERT_IDS.filter(function (k) {
        return plain[k] && sameRecord.fields[k] &&
          window.DGBVehicle.normalise(plain[k]) !== window.DGBVehicle.normalise(sameRecord.fields[k]);
      });
      if (sameVehicle && changedIds.length) {
        add("replaced", "info", "Looks like a replacement certificate",
          "Same vehicle, but a different " + changedIds.map(function (k) { return RULES.FIELDS[k].label.replace(/\.$/, ""); }).join(", ") +
          " than the one you saved before. Saving replaces the old one.");
      } else if (sameRecord.fields.chassisNumber && plain.chassisNumber && !sameVehicle) {
        add("replaced", "warn", "This is for a different vehicle than the one you saved",
          "Saving replaces your saved certificate.");
      }
    }

    // Numbers we can only check the shape of.
    var idsFound = RULES.CERT_IDS.filter(function (k) { return fields[k]; });
    if (idsFound.length) {
      add("ids", "info", "Certificate numbers: format checked",
        idsFound.map(function (k) { return RULES.FIELDS[k].label.replace(/\.$/, ""); }).join(", ") +
        (idsFound.length > 1 ? " look" : " looks") + " right, but only ITA/TAJ can confirm " +
        (idsFound.length > 1 ? "them" : "it") + ". Use 'Verify on official site'.");
    }

    // 9. Digital signature
    try {
      report.signature = await window.DGBSig.check(bytes);
    } catch (error) {
      report.signature = { present: false, error: error.message, results: [] };
    }
    addSignatureChecks(report, add);

    // 10. QR code
    try {
      var qrText = await qrFromPdf(pdf.doc);
      report.qr = qrText ? judgeQr(qrText, fields) : null;
    } catch (error) {
      report.qr = null;
      report.qrError = error.message;
    }
    addQrChecks(report, add, false);

    closePdf(pdf.doc);
    return finish(report);
  }

  function addSignatureChecks(report, add) {
    var sig = report.signature;
    if (!sig || !sig.present) {
      if (sig && sig.emptyField) {
        add("signature", "warn", "Empty signature box", "The PDF has a signature box, but it hasn't been signed.");
      } else {
        // CGDS certificates aren't digitally signed, so this is normal (not a warning).
        add("signature", "info", "No digital signature",
          "This certificate type has no digital signature; verify on the official CGDS site.");
      }
      return;
    }
    var r = sig.results[0] || {};
    if (r.digestMatches && r.signatureValid === true) {
      report.signatureIntact = true;
      add("signature", "pass", "Digital signature intact",
        "Signed by " + (r.signerCommonName || r.signer) + ". Nothing in the signed part has changed since signing.");
    } else if (r.signatureValid !== null && !r.digestMatches) {
      add("signature", "fail", "Changed after signing",
        "The file's contents no longer match its digital signature. It may have been edited.");
    } else if (r.signatureValid === false) {
      add("signature", "fail", "Signature doesn't check out",
        "The signature doesn't match the signer's certificate.");
    } else {
      add("signature", "warn", "Signature found, but we couldn't check it", r.problem || "");
    }
    if (r.signer) {
      var trusted = RULES.TRUSTED_SIGNER_FINGERPRINTS;
      if (trusted.length && trusted.indexOf(r.signerFingerprint) !== -1) {
        add("signer", "pass", "Signer matches the known CGDS certificate", r.signer);
      } else if (trusted.length) {
        add("signer", "warn", "Signer isn't the known CGDS certificate", r.signer + " (issued by " + r.issuer + ").");
      } else {
        add("signer", "info", "Signer: " + (r.signerCommonName || r.signer),
          "Issued by " + (r.issuer || "unknown") + (r.selfSigned ? " (self-signed)" : "") +
          ". The phone can't check who owns this certificate or whether it was cancelled.");
      }
      if (r.certValidAtSigning === false) {
        add("signer-dates", "warn", "Signer's certificate wasn't valid when signed", "");
      }
    }
    if (r.digestMatches && !r.coversWholeFile) {
      add("coverage", "warn", "Something was added after signing",
        "The signature covers most of the file, but extra changes were saved after it.");
    }
  }

  function addQrChecks(report, add, isImage) {
    var qr = report.qr;
    if (!qr) {
      add("qr", "info", "No QR code", isImage
        ? "If the picture has a QR code, try a sharper or closer photo."
        : "CGDS certificates don't have a QR code; verify on the official CGDS site.");
      return;
    }
    if (!qr.isUrl) {
      add("qr", qr.matches.length ? "pass" : "warn", "QR code found (not a web link)",
        qr.matches.length ? "It contains this certificate's details." : "We can't tell what it contains.");
      return;
    }
    if (qr.official) {
      add("qr", qr.https ? "pass" : "warn", "QR code points to the official CGDS portal",
        qr.host + (qr.https ? "" : " (but not over a secure https link)"));
      report.verifyUrl = qr.url;
    } else if (qr.govJm) {
      add("qr", qr.https ? "pass" : "warn", "QR code points to a Government of Jamaica website", qr.host);
      report.verifyUrl = qr.url;
    } else {
      add("qr", "fail", "QR code points to an unofficial website",
        qr.host + " is not a Government of Jamaica website. Don't enter details there.");
      return;
    }
    if (!isImage) {
      if (qr.matches.length) {
        report.qrMatches = true;
        add("qr-data", "pass", "QR code matches this certificate",
          "It includes the " + qr.matches.map(function (k) {
            return RULES.FIELDS[k].label.toLowerCase().replace(/\.$/, "");
          }).join(" and ") + ".");
      } else {
        add("qr-data", "warn", "QR code doesn't mention this certificate's numbers", "");
      }
    }
  }

  // ---------- Overall verdict (honest wording) ----------
  function finish(report) {
    var fails = report.checks.filter(function (c) { return c.status === "fail"; });
    var warns = report.checks.filter(function (c) { return c.status === "warn"; });
    var onlyExpiry = fails.length && fails.every(function (c) { return c.id === "expiry"; });
    var mismatchOnly = fails.length && fails.every(function (c) { return c.id === "vehicle" || c.id === "expiry"; }) &&
      fails.some(function (c) { return c.id === "vehicle"; });
    // Strong evidence: a cryptographic signature that checks out, or an official
    // QR link that contains this certificate's numbers.
    var proof = [];
    if (report.signatureIntact) {
      proof.push("digital signature intact");
    }
    if (report.qrMatches && report.qr && report.qr.govJm) {
      proof.push("QR code matches an official site");
    }
    var verdict;
    if (report.hiddenCode) {
      verdict = { level: "fail", title: "Can't use this file: it contains hidden code",
        text: "It has scripts, attachments or actions that a real certificate doesn't have. It hasn't been saved." };
    } else if (!report.canAdd) {
      verdict = { level: "fail", title: "Can't use this file", text: "See the red item below." };
    } else if (mismatchOnly) {
      verdict = { level: "fail", title: "Doesn't match your other certificate",
        text: "The details look fine on their own, but they're for a different vehicle." };
    } else if (fails.length && !onlyExpiry) {
      verdict = { level: "fail", title: "Problems found", text: "Look at the red items before you rely on this document." };
    } else if (onlyExpiry) {
      verdict = { level: "fail", title: "Checks passed, but it has expired", text: "The details look fine, but the certificate is out of date." };
    } else if (warns.length) {
      verdict = { level: "warn", title: "Checks passed with warnings", text: "Nothing is clearly wrong, but have a look at the amber items." };
    } else {
      verdict = { level: "pass", title: "Checks passed", text: "Everything we can check on this phone looks right." };
    }
    if (proof.length && verdict.level !== "fail") {
      verdict.title += " \u00b7 " + proof.join(", ");
    }
    report.verdict = verdict;
    window.DGB_LAST_CHECK = report; // handy for testing in the browser console
    return report;
  }

  return { run: run, parseDate: parseDate, sniffType: sniffType, cleanImage: cleanImage, DISCLAIMER: DISCLAIMER };
})();
