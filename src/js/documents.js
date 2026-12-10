/* Documents screen: add a Certificate of Fitness and/or a Certificate of Registration.
 *
 * Storage: after the checks in doc-check.js, the FILE and the details we read
 * (certificate numbers, chassis, plate, dates...) are saved ENCRYPTED in the
 * vault (secure-store.js: IndexedDB + AES-GCM). localStorage keeps only flags
 * such as "a fitness certificate was added". Owner names and addresses are
 * never saved. Pictures are re-drawn before saving to strip hidden extras.
 *
 * Official download portal: https://www.cgds.gov.jm/home
 * (Certificate Generation and Distribution System). Both e-Fitness and eMVRC
 * can be generated and downloaded there. A PWA cannot embed that site in an
 * iframe (it sends X-Frame-Options: SAMEORIGIN), so we open it in a new tab
 * and the user comes back to pick the file.
 */
$(function () {
  var PREFIX = "dgb_";
  var officialUrl = "https://www.cgds.gov.jm/home";

  // Registration first, then fitness (DGB_DOCS.ORDER in doc-order.js).
  var docs = {
    registration: {
      key: PREFIX + "registration",
      title: "Certificate of Registration",
      prompt: "Do you have your Certificate of Registration?"
    },
    fitness: {
      key: PREFIX + "fitness",
      title: "Certificate of Fitness",
      prompt: "Do you have your Certificate of Fitness?"
    }
  };

  var currentKey = null;   // "registration" or "fitness"
  var selectedFile = null; // the File object the user just picked
  var previewUrl = null;   // object URL for an image thumbnail
  var lastReport = null;   // results of the checks on selectedFile
  var checkRun = 0;        // counts check runs, so an old run can't overwrite a newer one

  var firstName = localStorage.getItem(PREFIX + "firstName");

  // This step comes after the profile screen, so send people back if needed.
  if (!firstName) {
    window.location.href = "profile.html";
    return;
  }

  $("#chooseName").text(firstName);

  function showView(id) {
    $(".view").attr("hidden", true);
    $("#" + id).removeAttr("hidden");
  }

  // Only the flag ("added?") lives in localStorage; details are in the vault.
  function readDoc(key) {
    return window.DGBStore.getFlag(key);
  }

  function otherKey(key) {
    return key === "fitness" ? "registration" : "fitness";
  }

  function resetAddPanels() {
    selectedFile = null;
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    $("#fileInput").val("");
    $("#filePreview").attr("hidden", true);
    $("#fileThumb").attr("src", "").removeClass("is-visible").attr("alt", "");
    $("#fileName").text("");
    $("#fileType").text("");
    $("#fileError").text("");
    $("#confirmFile").attr("hidden", true).text("Add this document");
    $("#checkStatus").attr("hidden", true).text("");
    $("#checkCard").attr("hidden", true).empty();
    lastReport = null;
    checkRun += 1;
    $("#phonePanel, #webPanel").attr("hidden", true);
    $("#optPhone, #optWeb").removeClass("is-open").attr("aria-expanded", "false");
  }

  function openAddView(key) {
    currentKey = key;
    $("#addTitle").text(docs[key].title);
    resetAddPanels();
    showView("viewAdd");
  }

  // --- Choose which document to start with ---
  $("[data-start]").on("click", function () {
    openAddView($(this).data("start"));
  });

  // --- "Already on my phone" opens the file picker panel ---
  $("#optPhone").on("click", function () {
    // About to pick a file: start fetching the checks in the background.
    window.DGBLoad.preload("checks");
    var willOpen = $("#phonePanel").is("[hidden]");
    $("#phonePanel").prop("hidden", !willOpen);
    $("#webPanel").attr("hidden", true);
    $("#optWeb").removeClass("is-open").attr("aria-expanded", "false");
    $("#optPhone").toggleClass("is-open", willOpen).attr("aria-expanded", willOpen ? "true" : "false");
  });

  // --- "Get it from the website" shows instructions and a new-tab link ---
  $("#optWeb").on("click", function () {
    var willOpen = $("#webPanel").is("[hidden]");
    $("#webPanel").prop("hidden", !willOpen);
    $("#phonePanel").attr("hidden", true);
    $("#optPhone").removeClass("is-open").attr("aria-expanded", "false");
    $("#optWeb").toggleClass("is-open", willOpen).attr("aria-expanded", willOpen ? "true" : "false");
  });

  $("#openOfficialSite").attr("href", officialUrl);

  // --- File picker: run the document checks, then show the results ---
  $("#fileInput").on("change", function () {
    var file = this.files && this.files[0];
    $("#fileError").text("");
    $("#confirmFile").attr("hidden", true);
    $("#checkCard").attr("hidden", true).empty();
    lastReport = null;

    if (!file) {
      return;
    }

    selectedFile = file;
    $("#fileName").text(file.name);
    $("#fileType").text(file.type === "application/pdf" || /\.pdf$/i.test(file.name) ? "PDF document" : (file.type || "File"));
    $("#filePreview").removeAttr("hidden");

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    $("#fileThumb").attr("src", "").attr("alt", "").removeClass("is-visible");

    // Check the file. Several picks in a row: only the latest result counts.
    checkRun += 1;
    var thisRun = checkRun;
    $("#checkStatus").removeAttr("hidden").text("Checking your document\u2026");

    // Load the saved certificates (decrypted on this phone) for the cross-checks.
    Promise.all([
      window.DGBStore.getRecord(otherKey(currentKey)).catch(function () { return null; }),
      window.DGBStore.getRecord(currentKey).catch(function () { return null; })
    ])
      .then(function (saved) {
        // The checks (and pdf.js / the QR reader inside them) are loaded the
        // first time a file is checked, not when this page opens.
        return window.DGBLoad.use("checks").then(function () {
          return window.DGBCheck.run(file, currentKey, { other: saved[0], same: saved[1] });
        });
      })
      .then(function (report) {
        if (thisRun !== checkRun) {
          return;
        }
        lastReport = report;
        $("#checkStatus").text(report.verdict.title).attr("hidden", true);
        // Show a thumbnail only for real pictures (checked from the file's contents).
        if (/^image\//.test(report.sniffedType)) {
          previewUrl = URL.createObjectURL(file);
          $("#fileThumb").attr("src", previewUrl).attr("alt", "Preview of " + file.name).addClass("is-visible");
          $("#fileType").text("Picture");
        } else if (report.sniffedType === "application/pdf") {
          $("#fileType").text("PDF document");
        }
        renderReport(report);
      })
      .catch(function (error) {
        if (thisRun !== checkRun) {
          return;
        }
        $("#checkStatus").attr("hidden", true);
        $("#fileError").text("Sorry, the checks couldn't run on this file (" + error.message + ").");
      });
  });

  // ---------- Results checklist ----------
  var ICONS = { pass: "\u2713", warn: "!", fail: "\u2715", info: "i" };
  var SPOKEN = { pass: "Passed", warn: "Warning", fail: "Problem", info: "Note" };

  // Labels for the details we show (and save). Owner name/address are left out on purpose.
  var SHOW_FIELDS = [
    ["certificateNumber", "Certificate no."],
    ["controlNumber", "Control no. (Ctrl)"],
    ["laNumber", "LA no."],
    ["receiptNumber", "Receipt no. (RCPT)"],
    ["txnNumber", "TXN no."],
    ["referenceNumber", "Reference no."],
    ["mvid", "Motor vehicle ID"],
    ["chassisNumber", "Chassis no."],
    ["engineNumber", "Engine no."],
    ["plateNumber", "Plate"],
    ["make", "Make"],
    ["model", "Model"],
    ["year", "Year"],
    ["colour", "Colour"],
    ["issueDate", "Issued"],
    ["expiryDate", "Expires"]
  ];

  function renderReport(report) {
    var v = report.verdict;
    var html = "";
    html += '<header class="check-card__head check-card__head--' + v.level + '">';
    html += '<span class="check-icon check-icon--' + v.level + '" aria-hidden="true">' + ICONS[v.level] + "</span>";
    html += '<div><h2 id="checkVerdictTitle" class="check-card__title">' + escapeHtml(v.title) + "</h2>";
    html += '<p class="check-card__text">' + escapeHtml(v.text) + "</p></div>";
    html += "</header>";

    html += '<ul class="check-list">';
    report.checks.forEach(function (c) {
      html += '<li class="check check--' + c.status + '">';
      html += '<span class="check-icon check-icon--' + c.status + '" aria-hidden="true">' + ICONS[c.status] + "</span>";
      html += '<span class="check__body"><span class="visually-hidden">' + SPOKEN[c.status] + ": </span>";
      html += '<span class="check__title">' + escapeHtml(c.title) + "</span>";
      if (c.detail) {
        html += '<span class="check__detail">' + escapeHtml(c.detail) + "</span>";
      }
      html += "</span></li>";
    });
    html += "</ul>";

    var rows = SHOW_FIELDS.filter(function (f) { return report.fields[f[0]]; });
    if (rows.length) {
      html += '<h3 class="check-card__sub">Details we read</h3><dl class="check-fields">';
      rows.forEach(function (f) {
        html += "<div><dt>" + f[1] + "</dt><dd>" + escapeHtml(report.fields[f[0]].value) + "</dd></div>";
      });
      html += "</dl>";
    }

    if (report.sha256) {
      html += '<p class="check-card__hash">Fingerprint (SHA-256): <code title="' + report.sha256 + '">' +
        report.sha256.slice(0, 16) + "\u2026</code></p>";
    }

    if (report.canAdd) {
      // Opens in a new tab. We never fetch the official site from the app.
      html += '<a class="set-like-btn" id="verifyOfficial" href="' + escapeHtml(report.verifyUrl) +
        '" target="_blank" rel="noopener noreferrer">Verify on official site</a>';
      html += '<p class="check-card__hint">Opens the government CGDS portal in a new tab. You\'ll need the certificate number and the chassis number' +
        (currentKey === "registration" ? " or motor vehicle ID" : "") + ".</p>";
    }

    // Linked vehicle check, side by side (sensitive values show the last 4 only).
    if (report.vehicle && report.vehicle.compared.length) {
      html += '<h3 class="check-card__sub">Same vehicle?</h3>';
      // Registration column first ("b" in DGBVehicle.compare(fitness, registration)).
      html += '<table class="compare"><thead><tr><th scope="col"></th><th scope="col">Registration</th><th scope="col">Fitness</th></tr></thead><tbody>';
      report.vehicle.compared.forEach(function (row) {
        var bad = report.vehicle.mismatches.indexOf(row) !== -1;
        html += '<tr class="' + (bad ? "is-bad" : "is-ok") + '"><th scope="row">' +
          '<span class="visually-hidden">' + (bad ? "Different: " : "Same: ") + "</span>" + escapeHtml(row.label) + "</th>" +
          "<td>" + escapeHtml(window.DGBVehicle.show(row, "b")) + "</td><td>" + escapeHtml(window.DGBVehicle.show(row, "a")) + "</td></tr>";
      });
      html += "</tbody></table>";
    }

    html += '<p class="check-card__disclaimer">' + escapeHtml(report.disclaimer) + "</p>";

    // Warn BEFORE saving when the two certificates don't match.
    if (report.canAdd && report.vehicleMismatch) {
      html += '<div class="mismatch-warn" role="alert">' +
        "<p><strong>These certificates don't match the same vehicle.</strong> Check you picked the right file.</p>" +
        '<button type="button" class="text-link" id="chooseOther">Choose a different file</button></div>';
    }

    $("#checkCard").html(html).removeAttr("hidden");

    if (report.canAdd) {
      $("#confirmFile").removeAttr("hidden")
        .text(report.vehicleMismatch ? "Save anyway" : (v.level === "fail" ? "Add anyway" : "Add this document"));
    } else {
      $("#confirmFile").attr("hidden", true);
    }
  }

  // "Choose a different file" reopens the file picker.
  $(document).on("click", "#chooseOther", function () {
    $("#fileInput").val("").trigger("click");
  });

  $("#confirmFile").on("click", async function () {
    if (!selectedFile || !currentKey || !lastReport || !lastReport.canAdd) {
      return;
    }
    var $btn = $(this).prop("disabled", true).text("Saving securely\u2026");
    var report = lastReport;
    var file = selectedFile;
    var key = currentKey;

    try {
      // The details we read (owner name/address are never read or saved).
      var fields = {};
      SHOW_FIELDS.forEach(function (f) {
        if (report.fields[f[0]]) {
          fields[f[0]] = report.fields[f[0]].value;
        }
      });
      var sig = report.signature && report.signature.results && report.signature.results[0];
      var qr = report.qr;
      var record = {
        name: file.name,
        type: report.sniffedType,
        addedAt: new Date().toISOString(),
        sha256: report.sha256, // fingerprint of the file as picked
        kind: report.kind || key,
        fields: fields,
        verdict: { level: report.verdict.level, title: report.verdict.title },
        looksCgds: !!report.looksCgds,
        signature: {
          present: !!(report.signature && report.signature.present),
          intact: !!report.signatureIntact,
          signer: sig && sig.signerCommonName ? sig.signerCommonName : ""
        },
        qr: { found: !!qr, official: !!(qr && qr.govJm), host: qr && qr.host ? qr.host : "" },
        verifyUrl: report.verifyUrl
      };

      // PDFs are kept exactly as picked (they passed the hidden-code scan).
      // Pictures are re-drawn first, which strips hidden extras and location data.
      var bytes;
      var mime = report.sniffedType;
      if (/^image\//.test(report.sniffedType)) {
        var clean = await window.DGBCheck.cleanImage(file, report.sniffedType);
        bytes = await clean.blob.arrayBuffer();
        mime = clean.type;
        record.cleanedImage = true;
      } else {
        bytes = await file.arrayBuffer();
      }

      await window.DGBStore.saveDoc(key, bytes, mime, record);
      window.DGBStore.requestPersist();

      $("#successDetail").text(docs[key].title + " has been added and saved securely on this phone.");
      resetAddPanels();
      showView("viewSuccess");
      offerProtection();
    } catch (error) {
      $("#fileError").text("Sorry, the document couldn't be saved (" + error.message + ").");
    } finally {
      $btn.prop("disabled", false);
    }
  });

  $("#skipDoc").on("click", function () {
    goAfterCurrent();
  });

  $("#successContinue").on("click", function () {
    goAfterCurrent();
  });

  function goAfterCurrent() {
    var next = otherKey(currentKey);
    if (!readDoc(next)) {
      $("#promptTitle").text(docs[next].prompt);
      currentKey = next;
      showView("viewPrompt");
    } else {
      showDone();
    }
  }

  $("#promptYes").on("click", function () {
    openAddView(currentKey);
  });

  $("#promptSkip").on("click", function () {
    showDone();
  });

  function showDone() {
    Promise.all([
      window.DGBStore.getRecord("fitness").catch(function () { return null; }),
      window.DGBStore.getRecord("registration").catch(function () { return null; })
    ]).then(function (recs) {
      var html = "";
      [["Certificate of Fitness", recs[0]], ["Certificate of Registration", recs[1]]].forEach(function (pair) {
        var rec = pair[1];
        html += "<li" + (rec ? "" : ' class="is-missing"') + ">";
        html += '<span class="summary__label">' + pair[0] + "</span>";
        html += '<span class="summary__value">' + (rec ? escapeHtml(rec.name || "Saved") + " (encrypted)" : "Not added yet") + "</span>";
        html += "</li>";
      });
      $("#summary").html(html);
      showView("viewDone");
    });
  }

  // After saving: offer Device unlock (face / fingerprint / phone PIN), a
  // gentle second chance for anyone who chose "Not now" in first-time setup.
  function offerProtection() {
    $("#protectOffer").attr("hidden", true);
    if (!window.DGBLock || window.DGBLock.isEnabled()) {
      return;
    }
    window.DGBLock.available().then(function (ok) {
      if (ok) {
        window.DGBLock.preload(); // ready before "Protect it" is tapped
        $("#protectMsg").text("");
        $("#protectYes").prop("disabled", false).removeAttr("hidden");
        $("#protectOffer").removeAttr("hidden");
      }
    });
  }

  $("#protectYes").on("click", function () {
    var $btn = $(this).prop("disabled", true);
    $("#protectMsg").text("Follow your phone's prompt\u2026");
    window.DGBLock.setup().then(function (cfg) {
      localStorage.setItem("dgb_unlockAsked", "done"); // the dashboard won't ask again
      $btn.attr("hidden", true);
      $("#protectMsg").text(cfg.mode === "prf"
        ? "Done. Your documents are now locked with your phone's lock."
        : "Done. The app now asks for your phone's lock (on this phone it's an app lock; see Settings).");
    }, function (error) {
      $btn.prop("disabled", false);
      $("#protectMsg").text(window.DGBLock.friendly(error));
    });
  });

  // Deep link from the dashboard: documents.html?add=registration or ?add=fitness
  var wanted = new URLSearchParams(window.location.search).get("add");
  if (docs[wanted]) {
    openAddView(wanted);
  }

  // Move any details an older version saved in plain localStorage into the vault.
  window.DGBStore.migrateLegacy().catch(function () {});

  // Keep user-supplied file names from being treated as HTML.
  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
});
