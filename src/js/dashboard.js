/* Digital Glove Box dashboard — the open "full foldout" wallet.
 *
 * All document values in SAMPLE_DATA are fake PLACEHOLDER / SAMPLE data.
 * They are not real certificates, policies, people, or company records.
 *
 * Fitness and registration: when the user has added a checked certificate
 * (see documents.js / doc-check.js), its details are loaded from the encrypted
 * vault (secure-store.js) and replace the sample values on that card. Opening the
 * card unlocks the saved file, checks its fingerprint and shows it.
 * The "Vehicle check" card compares the two certificates (vehicle-check.js).
 * It is a status banner: it shows for up to 30 seconds, then slides away so
 * only the greeting stays at the top. A serious problem (don't match, couldn't
 * unlock, expired) stays visible on the card itself and as a small chip.
 */
$(function () {
  var PREFIX = "dgb_";
  // Shared document order: registration, fitness, insurance, licence (doc-order.js).
  var D = window.DGB_DOCS;

  // ----- PLACEHOLDER / SAMPLE data only -----
  // Dates are set relative to today so the demo badges stay meaningful:
  // insurance is Valid, fitness is Expiring soon, registration is Expired.
  // (Key order here doesn't matter: cards are drawn in DGB_DOCS.ORDER.)
  var SAMPLE_DATA = {
    insurance: {
      id: "insurance",
      title: "Cover Note",
      issuer: "Sample Insurance",
      fields: [
        { label: "Cover Note / Policy No.", value: "SAMPLE-000123" },
        { label: "Chassis", value: "SAMPLE-CHS-0001" },
        { label: "Vehicle", value: "Sample Motor Car" }
      ],
      expiresInDays: 180,
      showShield: true
    },
    fitness: {
      id: "fitness",
      title: "Certificate of Fitness",
      storageKey: PREFIX + "fitness",
      fields: [
        { label: "Certificate No.", value: "SAMPLE-FIT-4582" },
        { label: "Chassis", value: "SAMPLE-CHS-0001" }
      ],
      expiresInDays: 18
    },
    registration: {
      id: "registration",
      title: "Certificate of Registration",
      storageKey: PREFIX + "registration",
      fields: [
        { label: "eMVRC No.", value: "SAMPLE-REG-7791" },
        { label: "Chassis", value: "SAMPLE-CHS-0001" },
        { label: "Plate", value: "SAMPLE 1" }
      ],
      expiresInDays: -12
    },
    licence: {
      id: "licence",
      title: "Driver's Licence",
      isLicence: true,
      fields: [
        { label: "Licence No.", value: "SAMPLE-DL-001" },
        { label: "Class", value: "Sample Private" }
      ],
      expiresInDays: 400
    }
  };

  // A fixed decorative grid (7x7). This is not a real QR code and will not scan.
  var QR_PATTERN = [
    1, 1, 0, 1, 0, 1, 1,
    1, 0, 1, 0, 1, 0, 1,
    0, 1, 1, 0, 1, 1, 0,
    1, 0, 0, 1, 0, 0, 1,
    0, 1, 1, 0, 1, 1, 0,
    1, 0, 1, 0, 1, 0, 1,
    1, 1, 0, 1, 0, 1, 1
  ];

  var firstName = localStorage.getItem(PREFIX + "firstName") || "Driver";
  $("#dashName").text(firstName);

  function expiryDate(daysFromToday) {
    var date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + daysFromToday);
    return date;
  }

  function formatDate(date) {
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return date.getDate() + " " + months[date.getMonth()] + " " + date.getFullYear();
  }

  // Compare the expiry date with today to decide Valid / Expiring soon / Expired.
  function statusFor(date) {
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var expiry = new Date(date);
    expiry.setHours(0, 0, 0, 0);
    var days = Math.round((expiry - today) / 86400000);
    if (days < 0) {
      return "expired";
    }
    if (days <= 30) {
      return "expiring";
    }
    return "valid";
  }

  function statusLabel(status) {
    if (status === "expired") {
      return "Expired";
    }
    if (status === "expiring") {
      return "Expiring soon";
    }
    return "Valid";
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function uploadedName(doc) {
    return doc && doc.fileName ? String(doc.fileName) : "";
  }

  // ----- Real details saved by the documents screen (if any) -----
  var REAL_LABELS = [
    ["certificateNumber", "Certificate No."],
    ["mvid", "Motor Vehicle ID"],
    ["chassisNumber", "Chassis"],
    ["plateNumber", "Plate"]
  ];

  // Returns the card to show: the user's real details (from the vault), or the sample.
  function docFor(key, record) {
    var sample = SAMPLE_DATA[key];
    if (!record) {
      return sample;
    }
    if (record.tampered) {
      return {
        id: sample.id, title: sample.title, fields: [], isReal: true, expiresOn: null, tampered: true,
        verdict: { level: "fail", title: "Saved details couldn't be unlocked" }, verifyUrl: ""
      };
    }
    var fields = [];
    REAL_LABELS.forEach(function (pair) {
      if (record.fields && record.fields[pair[0]]) {
        fields.push({ label: pair[1], value: record.fields[pair[0]] });
      }
    });
    return {
      id: sample.id,
      title: sample.title,
      fields: fields,
      isReal: true,
      fileName: record.name || "",
      // "YYYY-MM-DD" from the file; null when no expiry date was found
      expiresOn: record.fields && record.fields.expiryDate ? new Date(record.fields.expiryDate + "T00:00:00") : null,
      verdict: record.verdict,
      verifyUrl: record.verifyUrl || ""
    };
  }

  // A small "checks" note shown instead of the sample QR on real cards.
  function checkNoteHtml(doc, full) {
    var level = doc.verdict ? doc.verdict.level : "warn";
    // Small cards get a short word; the open card shows the full result.
    var SHORT = { pass: "Checks passed", warn: "Passed with warnings", fail: doc.tampered ? "Couldn't unlock" : "Problems found" };
    var text = doc.verdict ? (full ? doc.verdict.title : SHORT[level]) : "Not checked";
    var html = '<div class="check-note check-note--' + level + '">' +
      '<span class="check-note__label">Checks</span>' +
      '<span class="check-note__text">' + escapeHtml(text) + "</span></div>";
    if (full && doc.verifyUrl) {
      html += '<a class="verify-link" href="' + escapeHtml(doc.verifyUrl) +
        '" target="_blank" rel="noopener noreferrer">Verify on official site</a>';
    }
    return html;
  }

  function qrHtml() {
    var cells = "";
    var i;
    for (i = 0; i < QR_PATTERN.length; i += 1) {
      cells += '<span' + (QR_PATTERN[i] ? ' class="on"' : "") + "></span>";
    }
    return '<div class="qr-block">' +
      '<div class="qr-placeholder" aria-hidden="true">' + cells + "</div>" +
      '<span class="qr-caption">Sample QR</span>' +
      "</div>";
  }

  function shieldHtml() {
    return '<div class="card__brand">' +
      '<span class="card__shield" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v5c0 5-3.5 8.5-8 10C7.5 19.5 4 16 4 11V6z"/></svg>' +
      "</span>" +
      '<span class="card__issuer">Sample Insurance</span>' +
      "</div>";
  }

  function photoHtml() {
    return '<div class="licence__photo" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5"/><path d="M5 19c1.5-3.5 4-5 7-5s5.5 1.5 7 5"/></svg>' +
      "</div>";
  }

  function cardHtml(doc, options) {
    var full = options && options.full;
    // Real cards use the date read from the file; sample cards a made-up one.
    var expires = doc.isReal ? doc.expiresOn : expiryDate(doc.expiresInDays);
    var status = expires ? statusFor(expires) : "";
    var html = "";
    var i;

    if (!doc.isReal) {
      html += '<span class="ribbon">Sample</span>';
    }

    if (doc.showShield) {
      html += shieldHtml();
    }

    if (doc.isLicence) {
      html += '<div class="licence__top">';
      html += photoHtml();
      html += '<div>';
      html += '<p class="card__title">' + escapeHtml(doc.title) + "</p>";
      html += '<div class="fields">';
      html += '<div><span class="field__label">Name</span>';
      html += '<span class="field__value">' + escapeHtml(firstName) + " SAMPLE</span></div>";
      html += "</div>";
      html += '<span class="badge badge--' + status + '">' + statusLabel(status) + "</span>";
      html += "</div></div>";
      if (full) {
        html += '<div class="fields" style="margin-top:10px">';
        for (i = 0; i < doc.fields.length; i += 1) {
          html += "<div><span class=\"field__label\">" + escapeHtml(doc.fields[i].label) + "</span>";
          html += '<span class="field__value">' + escapeHtml(doc.fields[i].value) + "</span></div>";
        }
        html += "<div><span class=\"field__label\">Expires</span>";
        html += '<span class="field__value">' + formatDate(expires) + "</span></div>";
        html += "</div>";
        html += '<div class="card__bottom">' + qrHtml() + "</div>";
      }
      return html;
    }

    html += '<p class="card__title">' + escapeHtml(doc.title) + "</p>";
    if (status) {
      html += '<span class="badge badge--' + status + '">' + statusLabel(status) + "</span>";
    }
    html += '<div class="fields">';
    for (i = 0; i < doc.fields.length; i += 1) {
      html += "<div><span class=\"field__label\">" + escapeHtml(doc.fields[i].label) + "</span>";
      html += '<span class="field__value">' + escapeHtml(doc.fields[i].value) + "</span></div>";
    }
    html += "<div><span class=\"field__label\">Expires</span>";
    html += '<span class="field__value">' + (expires ? formatDate(expires) : (doc.tampered ? "Locked \u2014 add it again" : "Not found in file")) + "</span></div>";
    html += "</div>";

    var fileName = uploadedName(doc);
    if (fileName) {
      html += '<p class="uploaded">Uploaded: ' + escapeHtml(fileName) + "</p>";
    }

    html += '<div class="card__bottom">' + (doc.isReal ? checkNoteHtml(doc, full) : qrHtml()) + "</div>";
    if (doc.isReal && !full) {
      html += '<span class="card__open" aria-hidden="true">Tap to show document \u203a</span>';
    }
    return html;
  }

  // The cards to draw. Samples first; real details replace them once the
  // encrypted vault has been read (see loadVault below).
  var DOCS = {};
  var RECORDS = { registration: null, fitness: null };
  D.ORDER.forEach(function (key) {
    if (SAMPLE_DATA[key]) { DOCS[key] = docFor(key, null); }
  });

  // Problems that belong to one card (set by the vehicle check), e.g.
  // { registration: "Doesn't match your Certificate of Fitness" }.
  var CARD_FLAGS = {};

  function applyCardFlags() {
    $(".doc-card .card-flag").remove();
    $.each(CARD_FLAGS, function (key, text) {
      var $card = $("#card-" + key);
      var $after = $card.find(".badge").first();
      var flag = '<span class="card-flag">' + escapeHtml(text) + "</span>";
      if ($after.length) { $after.after(flag); } else { $card.find(".card__title").first().after(flag); }
    });
  }

  function drawCards() {
    $.each(DOCS, function (key, doc) {
      var $card = $("#card-" + key).html(cardHtml(doc, { full: false }));
      if (doc.isReal) {
        $card.attr("aria-label", "Show your " + doc.title.toLowerCase() + " full screen");
      }
    });
    applyCardFlags();
    // Keep the note under the wallet honest about which cards are samples.
    var realCount = $.grep(Object.keys(DOCS), function (key) { return DOCS[key].isReal; }).length;
    if (realCount) {
      $(".dash__note").text("Insurance and licence cards are sample placeholders. " +
        "Your certificate" + (realCount > 1 ? "s show" : " shows") + " details read from the file you added.");
    }
  }
  drawCards();

  // ---------- Vehicle check (fitness + registration = one vehicle) ----------
  function expiryLine(label, record) {
    if (!record || record.tampered || !record.fields || !record.fields.expiryDate) {
      return "";
    }
    var date = new Date(record.fields.expiryDate + "T00:00:00");
    var status = statusFor(date);
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var days = Math.round((date - today) / 86400000);
    var text = status === "expired" ? "expired on " + formatDate(date)
      : status === "expiring" ? "expires in " + days + " day" + (days === 1 ? "" : "s") + " (" + formatDate(date) + ")"
      : "valid until " + formatDate(date);
    return '<li class="vc-exp vc-exp--' + status + '"><span>' + label + ":</span> " + text + "</li>";
  }

  function renderVehicleCheck() {
    var fit = RECORDS.fitness;
    var reg = RECORDS.registration;
    var level;
    var title;
    var body = "";
    var actions = "";
    var chip = "";        // short text for the status chip (serious problems only)
    CARD_FLAGS = {};

    if (!fit && !reg) {
      level = "info";
      title = "Add your certificates";
      body = "<p>Add your Registration and Certificate of Fitness to check they match your vehicle.</p>";
      actions = '<a class="vc-btn" href="documents.html">Add documents</a>';
    } else if ((fit && fit.tampered) || (reg && reg.tampered)) {
      level = "fail";
      title = "A saved certificate couldn't be unlocked";
      chip = (reg && reg.tampered ? "Registration" : "Fitness") + " couldn't be unlocked";
      body = "<p>It may have been changed. Add it again from the original file.</p>";
      actions = '<a class="vc-btn" href="documents.html?add=' + (reg && reg.tampered ? "registration" : "fitness") + '">Add it again</a>';
    } else if (!fit || !reg) {
      var missing = !reg ? "registration" : "fitness";   // registration first
      level = "warn";
      title = "Your glove box isn't complete";
      body = "<p>Missing: " + (missing === "fitness" ? "Certificate of Fitness" : "Registration (MVRC)") + ".</p>";
      actions = '<a class="vc-btn" href="documents.html?add=' + missing + '">Add ' + (missing === "fitness" ? "fitness" : "registration") + "</a>";
    } else if (!window.DGBVehicle) {
      // The comparer (vehicle-check.js) is only needed once both
      // certificates are saved, so it is fetched now, then we draw again.
      window.DGBLoad.use("vehicle").then(renderVehicleCheck, function () {});
      return;
    } else {
      var cmp = window.DGBVehicle.compare(fit.fields, reg.fields);
      if (!cmp.compared.length) {
        level = "warn";
        title = "Couldn't compare your certificates";
        body = "<p>We couldn't find the chassis or plate on both.</p>";
      } else if (cmp.mismatches.length) {
        level = "fail";
        title = "Your certificates don't match";
        chip = "Your certificates don't match";
        CARD_FLAGS = {
          registration: "Doesn't match your Certificate of Fitness",
          fitness: "Doesn't match your Registration"
        };
        body = "<p>They seem to be for different vehicles:</p>" +
          '<table class="vc-table"><thead><tr><th scope="col"></th><th scope="col">Registration</th><th scope="col">Fitness</th></tr></thead><tbody>';
        // compare(fitness, registration): "b" is the registration column, shown first.
        cmp.mismatches.forEach(function (row) {
          body += '<tr><th scope="row">' + escapeHtml(row.label) + "</th><td>" + escapeHtml(window.DGBVehicle.show(row, "b")) +
            "</td><td>" + escapeHtml(window.DGBVehicle.show(row, "a")) + "</td></tr>";
        });
        body += "</tbody></table>";
        actions = '<a class="vc-btn" href="documents.html?add=registration">Replace registration</a>' +
          '<a class="vc-btn" href="documents.html?add=fitness">Replace fitness</a>';
      } else {
        level = "pass";
        title = "Both documents match this vehicle";
        body = "<p>Same " + cmp.matches.map(function (m) { return m.label.toLowerCase().replace(/\.$/, ""); }).join(", ") +
          (cmp.primaryMatch ? " (chassis is the main check)." : ".") + "</p>";
      }
    }

    var exp = expiryLine("Registration", reg) + expiryLine("Fitness", fit);
    // An expired certificate is serious too: keep it in the chip (the card
    // itself already shows a red "Expired" badge).
    var expired = [];
    if (isExpired(reg)) { expired.push("Registration"); }
    if (isExpired(fit)) { expired.push("Fitness"); }
    if (!chip && expired.length) {
      chip = expired.join(" and ") + (expired.length > 1 ? " have" : " has") + " expired";
    }
    var icon = { pass: "\u2713", warn: "!", fail: "\u2715", info: "i" }[level];
    var html = '<button type="button" class="vc-dismiss" aria-label="Hide this message">Hide</button>' +
      '<div class="vc-head"><span class="vc-icon" aria-hidden="true">' + icon + "</span>" +
        '<h2 class="vc-title">' + escapeHtml(title) + "</h2></div>" +
        '<div class="vc-body">' + body + (exp ? '<ul class="vc-exps">' + exp + "</ul>" : "") + "</div>" +
        (actions ? '<div class="vc-actions">' + actions + "</div>" : "");
    applyCardFlags();
    // What the banner is about. Expiry status words only (not day counts),
    // so the banner comes back when something changes, not every day.
    var signature = [level, title, expiryState(reg), expiryState(fit)].join("|");
    StatusBanner.update({ level: level, html: html, chip: chip, signature: signature });
  }

  function expiryState(record) {
    if (!record) { return "none"; }
    if (record.tampered) { return "locked"; }
    if (!record.fields || !record.fields.expiryDate) { return "nodate"; }
    return statusFor(new Date(record.fields.expiryDate + "T00:00:00"));
  }

  function isExpired(record) {
    return expiryState(record) === "expired";
  }

  // ---------- Status banner (the vehicle check above the cards) ----------
  // Shows for up to 30 seconds, then glides away (height + fade) so the cards
  // slide up and only "Hello, … / Your vehicle documents" stays at the top.
  //  - Shown again on the next visit (opening the app from the start screen,
  //    or a new tab) or when its status changes; drawing the same status
  //    again (e.g. Home <-> Documents) doesn't bring it back.
  //  - The timer pauses while a finger/mouse or keyboard focus is on it.
  //  - Serious problems leave a small chip under the greeting; tapping it
  //    brings the banner back. "Hide" closes it straight away.
  //  - Reduce motion: no glide, it just goes.
  var StatusBanner = (function () {
    var SHOW_MS = window.DGB_STATUS_MS || 30000; // tests can shorten this
    var SEEN_KEY = "dgb_statusSeen";            // sessionStorage; the start screen clears it
    var $box = $("#vehicleCheck");
    var $chip = $("#statusChip");
    var current = null;   // what's being shown: { signature, chip, ... }
    var isOpen = false;
    var timer = null;
    var endsAt = 0;
    var left = SHOW_MS;
    var paused = false;

    function reducedMotion() {
      return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    function seen() {
      try { return sessionStorage.getItem(SEEN_KEY); } catch (e) { return null; }
    }
    function markSeen(sig) {
      try { sessionStorage.setItem(SEEN_KEY, sig); } catch (e) { /* private mode: fine */ }
    }

    function startTimer(ms) {
      clearTimeout(timer);
      left = ms;
      endsAt = Date.now() + ms;
      timer = setTimeout(function () { close(true); }, ms);
    }

    function showChip() {
      if (current && current.chip && !isOpen) {
        $chip.html('<span class="status-chip__icon" aria-hidden="true">!</span>' +
          "<span>" + escapeHtml(current.chip) + '</span><span class="status-chip__more" aria-hidden="true">\u203a</span>')
          .attr("aria-label", current.chip + ". Show details")
          .attr("aria-expanded", "false")
          .removeAttr("hidden");
      } else {
        $chip.attr("hidden", "hidden");
      }
    }

    function open() {
      var el = $box[0];
      el.classList.remove("is-leaving");
      el.style.height = "";
      $box.removeAttr("hidden");
      isOpen = true;
      $chip.attr("hidden", "hidden");
      startTimer(SHOW_MS);
    }

    // animate: glide away (true) or go at once (false, or Reduce motion)
    function close(animate) {
      clearTimeout(timer);
      if (!isOpen) { return; }
      isOpen = false;
      var el = $box[0];
      var hadFocus = el.contains(document.activeElement);
      function done() {
        el.removeEventListener("transitionend", onEnd);
        el.classList.remove("is-leaving");
        el.style.height = "";
        if (!isOpen) { $box.attr("hidden", "hidden"); }
        showChip();
        // Don't strand keyboard focus on something that has gone
        if (hadFocus) { ($chip.is("[hidden]") ? $("#card-registration") : $chip).trigger("focus"); }
      }
      function onEnd(e) { if (e.target === el && e.propertyName === "height") { done(); } }
      if (!animate || reducedMotion()) { done(); return; }
      el.style.height = el.offsetHeight + "px";
      void el.offsetHeight;                    // let the browser take note of the start height
      el.addEventListener("transitionend", onEnd);
      el.classList.add("is-leaving");
      el.style.height = "0px";
      setTimeout(function () { if (!isOpen && el.classList.contains("is-leaving")) { done(); } }, 900); // safety net
    }

    function update(next) {
      $box.attr("class", "vehicle-check vehicle-check--" + next.level + ($box.hasClass("is-leaving") ? " is-leaving" : "")).html(next.html);
      var changed = !current || current.signature !== next.signature;
      current = next;
      if (!changed) {
        // Same status drawn again: keep whatever is showing (and its timer).
        if (!isOpen) { showChip(); }
        return;
      }
      if (seen() === next.signature) {
        // Already shown during this visit: stay tucked away.
        isOpen = true;
        close(false);
        return;
      }
      markSeen(next.signature);
      open();
    }

    // Pause while someone is reading or using it; carry on afterwards.
    function pause() {
      if (!isOpen || paused) { return; }
      paused = true;
      clearTimeout(timer);
      left = Math.max(endsAt - Date.now(), 0);
    }
    function resume() {
      if (!isOpen || !paused) { return; }
      paused = false;
      startTimer(Math.max(left, 5000));   // at least 5 s to finish reading
    }
    $box.on("pointerenter focusin", pause);
    $box.on("pointerleave", resume);
    $box.on("focusout", function () {
      setTimeout(function () { if (!$box[0].contains(document.activeElement)) { resume(); } }, 0);
    });
    $box.on("click", ".vc-dismiss", function () { paused = false; close(true); });
    $chip.on("click", function () {
      open();
      $box.find(".vc-dismiss").trigger("focus");
    });

    return { update: update, isOpen: function () { return isOpen; } };
  })();

  // ---------- Desktop panels (hidden on phones by layout.css) ----------
  // Only data this device already has: saved certificates, their flags, the
  // profile name and the Device unlock setting. Samples are labelled.
  function formatStamp(iso) {
    var d = new Date(iso);
    if (isNaN(d)) { return ""; }
    return formatDate(d) + ", " + d.toLocaleTimeString("en-JM", { hour: "numeric", minute: "2-digit" });
  }

  function renderPanels() {
    var names = D.TITLE;

    // Upcoming expiries
    var rows = [];
    D.REAL.forEach(function (key) {
      var rec = RECORDS[key];
      if (rec && !rec.tampered && rec.fields && rec.fields.expiryDate) {
        rows.push({ key: key, date: new Date(rec.fields.expiryDate + "T00:00:00") });
      }
    });
    // Soonest first (that's what this list is for); same day: document order.
    rows.sort(function (a, b) { return (a.date - b.date) || (D.ORDER.indexOf(a.key) - D.ORDER.indexOf(b.key)); });
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var html = "";
    if (rows.length) {
      html += '<ul class="dash-list">';
      rows.forEach(function (r) {
        var status = statusFor(r.date);
        var days = Math.round((r.date - today) / 86400000);
        var when = status === "expired" ? "Expired" : days + " day" + (days === 1 ? "" : "s") + " left";
        html += '<li><span class="dash-list__main">' + names[r.key] + '</span><span class="dash-list__meta">' +
          formatDate(r.date) + ' &middot; <span class="badge badge--' + status + '">' + when + "</span></span></li>";
      });
      html += "</ul>";
    } else {
      html += '<p class="dash-panel__empty">Add your certificates to see their expiry dates here.</p>';
    }
    html += '<p class="dash-panel__note">Insurance and licence are sample placeholders and aren\'t tracked yet. Expiry reminders (notifications) are coming soon.</p>';
    $("#panelExpiryBody").html(html);

    // Your glove box
    var added = D.REAL.filter(function (k) { return RECORDS[k] && !RECORDS[k].tampered; }).length;
    var lockCfg = window.DGBLock ? window.DGBLock.config() : null;
    var lockText = lockCfg && lockCfg.enabled
      ? (lockCfg.mode === "prf" ? "On: documents locked with your phone's lock" : "On: app lock with your phone's lock")
      : "Off";
    html = '<dl class="dash-facts">' +
      "<div><dt>Owner</dt><dd>" + escapeHtml(firstName) + "</dd></div>" +
      "<div><dt>Certificates</dt><dd>" + added + " of 2 added</dd></div>" +
      "<div><dt>Device unlock</dt><dd>" + lockText + "</dd></div>" +
      "<div><dt>Storage</dt><dd>Encrypted on this device</dd></div>" +
      "</dl>" +
      '<div class="dash-actions">' +
        '<a class="vc-btn" href="documents.html">Add or replace documents</a>' +
        (added ? '<button type="button" class="vc-btn" id="panelShow">Show documents</button>' : "") +
        '<button type="button" class="vc-btn" id="panelSettings">Settings</button>' +
      "</div>";
    $("#panelBoxBody").html(html);

    // Recent activity (from the "added" flags and Device unlock setup time)
    var events = [];
    D.REAL.forEach(function (k) {
      var flag = window.DGBStore ? window.DGBStore.getFlag(k) : null;
      if (flag && flag.addedAt) { events.push({ at: flag.addedAt, text: names[k] + " added" }); }
    });
    if (lockCfg && lockCfg.createdAt) { events.push({ at: lockCfg.createdAt, text: "Device unlock turned on" }); }
    events.sort(function (a, b) { return a.at < b.at ? 1 : -1; });
    html = events.length
      ? '<ul class="dash-list">' + events.slice(0, 6).map(function (e) {
          return '<li><span class="dash-list__main">' + escapeHtml(e.text) + '</span><span class="dash-list__meta">' + formatStamp(e.at) + "</span></li>";
        }).join("") + "</ul>"
      : '<p class="dash-panel__empty">Nothing yet. Things you add on this device show up here.</p>';
    $("#panelActivityBody").html(html);
  }

  $(document).on("click", "#panelShow", function () {
    // Start on the most important document that has been added.
    openViewer(D.REAL.filter(function (k) { return DOCS[k] && DOCS[k].isReal; })[0] || D.REAL[0]);
  });
  $(document).on("click", "#panelSettings", function () {
    $("#tab-settings").trigger("click");
  });

  // Read the encrypted vault every time the dashboard opens.
  function loadVault() {
    if (!window.DGBStore) {
      renderVehicleCheck();
      renderPanels();
      return;
    }
    window.DGBStore.migrateLegacy()
      .catch(function () {})
      .then(function () {
        return Promise.all([
          window.DGBStore.getRecord("fitness").catch(function () { return null; }),
          window.DGBStore.getRecord("registration").catch(function () { return null; })
        ]);
      })
      .then(function (recs) {
        RECORDS.fitness = recs[0];
        RECORDS.registration = recs[1];
        DOCS.fitness = docFor("fitness", recs[0]);
        DOCS.registration = docFor("registration", recs[1]);
        drawCards();
        renderVehicleCheck();
        renderPanels();
        window.DGB_VAULT_READY = true; // used by tests
        // A real document is saved: quietly keep the PDF reader on this
        // phone, so the document can be shown even with no signal.
        if ((recs[0] && !recs[0].tampered) || (recs[1] && !recs[1].tampered)) {
          window.DGBLoad.keepOffline([
            "js/pdf-loader.js", "js/doc-viewer.js", "css/doc-viewer.css",
            "js/vendor/pdfjs-4.10.38/pdf.min.mjs", "js/vendor/pdfjs-4.10.38/pdf.worker.min.mjs"
          ]);
        }
      });
  }
  loadVault();

  // ---------- One-time "turn on Device unlock?" (people from before v16) ----------
  // Device unlock is on by default: new people set it up in first-time setup
  // (profile.js). Anyone who has it off and was never asked sees this once,
  // if their phone can do it. Turning it on, "Not now" or Escape all count as
  // an answer (dgb_unlockAsked), so it never nags.
  var $prompt = $("#unlockPrompt");
  var promptBusy = false;
  var ANSWERED = { done: true, declined: true, off: true };

  function promptAnswered(answer) {
    try { localStorage.setItem(PREFIX + "unlockAsked", answer); } catch (e) { /* storage blocked */ }
  }
  function closePrompt() {
    $prompt.attr("hidden", "hidden");
    $(document).off("keydown.unlockPrompt");
  }
  // v17: quiet one-time "update" for Device unlock set up before v17 (a synced
  // passkey in Google Password Manager / Samsung Pass) -> a key on this phone.
  var upgradeMode = false;
  var UPGRADE_KEY = PREFIX + "unlockUpgradeAsked";
  function maybeOfferUpgrade() {
    if (!window.DGBLock || !window.DGBLock.needsUpgrade() || localStorage.getItem(UPGRADE_KEY)) { return; }
    window.DGBLock.available().then(function (ok) {
      if (!ok || document.body.classList.contains("hv-open")) { return; }
      upgradeMode = true;
      window.DGBLock.preload();
      $("#unlockPromptTitle").text("Update Device unlock to use this phone's lock");
      $("#unlockPromptText").text("Device unlock can now use this phone's own lock (pattern, PIN, fingerprint or face) instead of a saved passkey. The key never leaves this phone. Your documents stay as they are.");
      $("#unlockPromptOn").text("Update");
      // Quiet: a card at the bottom, no dimmed page, doesn't take the focus.
      $prompt.addClass("unlock-prompt--quiet").attr({ role: "region", "aria-modal": null, "aria-label": "Update Device unlock" })
        .removeAttr("aria-modal").removeAttr("hidden");
      $(document).on("keydown.unlockPrompt", function (event) {
        if (event.key === "Escape" && !promptBusy) { $("#unlockPromptLater").trigger("click"); }
      });
    });
  }

  function maybeAskForUnlock() {
    if (window.DGBLock && window.DGBLock.isEnabled()) { maybeOfferUpgrade(); return; }
    if (!window.DGBLock || ANSWERED[localStorage.getItem(PREFIX + "unlockAsked")]) { return; }
    window.DGBLock.available().then(function (ok) {
      if (!ok || document.body.classList.contains("hv-open") || window.DGBLock.isEnabled()) { return; }
      window.DGBLock.preload(); // so the phone's prompt appears right after the tap
      $prompt.removeAttr("hidden");
      $("#unlockPromptOn").trigger("focus");
      // Keep the keyboard inside the dialog; Escape = Not now.
      $(document).on("keydown.unlockPrompt", function (event) {
        if (event.key === "Escape" && !promptBusy) { $("#unlockPromptLater").trigger("click"); }
        if (event.key === "Tab") {
          var $btns = $prompt.find("button:not(:disabled)");
          var first = $btns.first()[0], last = $btns.last()[0];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      });
    });
  }
  $("#unlockPromptOn").on("click", function () {
    if (promptBusy) { return; }
    promptBusy = true;
    var $btn = $(this).prop("disabled", true);
    $("#unlockPromptMsg").text("Follow your phone's prompt\u2026");
    if (upgradeMode) {
      window.DGBLock.upgrade().then(function () {
        localStorage.setItem(UPGRADE_KEY, "done");
        $("#unlockPromptMsg").text("Updated. Device unlock now uses this phone's own lock.");
        setTimeout(closePrompt, 1400);
      }, function (error) {
        $("#unlockPromptMsg").text(window.DGBLock.friendly(error) + " Device unlock still works as before.");
        $btn.prop("disabled", false).text("Try again");
      }).then(function () { promptBusy = false; });
      return;
    }
    window.DGBLock.setup().then(function (cfg) {
      promptAnswered("done");
      $("#unlockPromptMsg").text(cfg && cfg.mode === "prf"
        ? "Device unlock is on. Your documents are now locked with your phone's lock."
        : "Device unlock is on, as an app lock (this phone can't give the app a key).");
      renderPanels(); // "Device unlock: On" on desktop
      setTimeout(closePrompt, 1400);
    }, function (error) {
      $("#unlockPromptMsg").text(window.DGBLock.friendly(error) + " You can also turn it on later in Settings.");
      $btn.prop("disabled", false).text("Try again");
    }).then(function () { promptBusy = false; });
  });
  $("#unlockPromptLater").on("click", function () {
    if (promptBusy) { return; }
    if (upgradeMode) {
      localStorage.setItem(UPGRADE_KEY, "declined"); // Settings keeps an "Update" button
      closePrompt();
      return;
    }
    promptAnswered("declined");
    closePrompt();
  });
  // Ask a moment after the dashboard has settled.
  setTimeout(maybeAskForUnlock, 1200);

  // ---------- Showing the saved documents (hand-over viewer) ----------
  // One tap on a real card opens the actual document full screen
  // (doc-viewer.js), with the other documents as tabs in the same viewer.
  function detailsHtml(doc) {
    var html = '<dl class="hv-fields">';
    doc.fields.forEach(function (f) {
      html += "<div><dt>" + escapeHtml(f.label) + "</dt><dd>" + escapeHtml(f.value) + "</dd></div>";
    });
    html += "<div><dt>Expires</dt><dd>" + (doc.expiresOn ? formatDate(doc.expiresOn) : "Not found in file") + "</dd></div>";
    html += "</dl>";
    if (doc.verdict) {
      html += '<p class="hv-note">Checks: ' + escapeHtml(doc.verdict.title) + ". Numbers were format-checked only; the official CGDS site can confirm them.</p>";
    }
    return html;
  }

  function openViewer(start) {
    // Tabs (and the swipe order) follow the shared document order.
    var tabs = D.ORDER.map(function (id) {
      return { id: id, label: D.SHORT[id], title: D.TITLE[id], kind: D.REAL.indexOf(id) === -1 ? "soon" : "" };
    });
    tabs.forEach(function (tab) {
      if (tab.kind === "soon") { return; }
      var doc = DOCS[tab.id];
      tab.kind = doc && doc.isReal ? "real" : "missing";
      tab.detailsHtml = doc && doc.isReal ? detailsHtml(doc) : "";
    });
    // Phones: full screen + landscape. Must run now, inside the tap
    // (browsers only allow full screen straight after a tap). See landscape.js.
    if (window.DGBLandscape) { window.DGBLandscape.enter(); }
    // The viewer (and pdf.js) are loaded the first time they're needed.
    window.DGBLoad.use("viewer").then(function () {
      window.DGBViewer.open({ start: start, tabs: tabs });
    }, function (error) {
      if (window.DGBLandscape) { window.DGBLandscape.exit(); }
      if (window.dgbToast) { window.dgbToast("Couldn't open the viewer", " " + error.message); }
    });
  }

  // A finger on a real card: start fetching the viewer already, so it is
  // ready by the time the tap finishes.
  $(document).on("pointerdown", ".doc-card[data-card]", function () {
    var key = $(this).data("card");
    if (DOCS[key] && DOCS[key].isReal) { window.DGBLoad.preload("viewer"); }
  });

  var $overlay = $("#overlay");
  var $overlayBody = $("#overlayBody");
  var $overlayTitle = $("#overlayTitle");
  var lastCard = null;

  function openOverlay(key) {
    var doc = DOCS[key];
    if (!doc) {
      return;
    }
    lastCard = $("#card-" + key);
    $overlayTitle.text(doc.title + (doc.isReal ? "" : " (sample)"));
    $overlayBody.html(
      '<article class="doc-card" data-card="' + key + '">' +
        cardHtml(doc, { full: true }) +
      "</article>"
    );
    $overlay.removeAttr("hidden");
    $("#overlayClose").focus();
  }

  function closeOverlay() {
    $overlay.attr("hidden", true);
    $overlayBody.empty();
    if (lastCard && lastCard.length) {
      lastCard.focus();
    }
  }

  $(document).on("click", ".doc-card[data-card]", function () {
    // Cards inside the overlay are for display only.
    if ($(this).closest("#overlay").length) {
      return;
    }
    var key = $(this).data("card");
    // Real certificate saved: show the actual document straight away.
    if (DOCS[key] && DOCS[key].isReal) {
      openViewer(key);
      return;
    }
    openOverlay(key);
  });

  $("#overlayClose, .overlay__backdrop").on("click", function () {
    closeOverlay();
  });

  $(document).on("keydown", function (event) {
    if (event.key === "Escape" && !$overlay.is("[hidden]")) {
      closeOverlay();
    }
  });

  // ---------- Settings drawer (loaded on first use) ----------
  // settings.js and settings.css arrive the first time Settings is opened.
  function withSettings(fn) {
    window.DGBLoad.use("settings").then(function () {
      if (fn) { fn(window.DGBSettings); }
    }, function (error) {
      if (window.dgbToast) { window.dgbToast("Couldn't open Settings", " " + error.message); }
    });
  }
  // (navbar.js builds the tabs after this file runs, so listen on the document.)
  $(document).on("pointerdown", "#tab-settings", function () { window.DGBLoad.preload("settings"); });
  $(document).on("click", "#tab-settings", function () {
    withSettings(function (settings) { settings.toggle(); });
  });
  // With the drawer open beside the menu, Home just closes it.
  $(document).on("click", "#tab-home", function (event) {
    if (window.DGBSettings && window.DGBSettings.isOpen()) {
      event.preventDefault();
      window.DGBSettings.close();
    }
  });

  // Optional deep link, for example dashboard.html#insurance
  var hash = (window.location.hash || "").replace("#", "");
  if (hash.indexOf("settings") === 0) {
    withSettings(); // settings.js opens the drawer (and section) itself
  }
  if (DOCS[hash]) {
    openOverlay(hash);
  }
});
