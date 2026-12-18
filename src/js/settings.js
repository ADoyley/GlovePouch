/* Settings drawer on the dashboard.
 *
 * Needs: jQuery, storage.js (dgbGet / dgbSet / dgbClearAll) and theme.js
 * (dgbApplyTheme), all loaded before this file.
 *
 * Loaded ON DEMAND (with settings.css) the first time you open Settings, or
 * when the page is opened at dashboard.html#settings. dashboard.js has the
 * tiny bit that listens for the Settings tab and calls DGBSettings.toggle().
 * By then the page is ready, so this file runs straight away.
 *
 * Saved keys: dgb_firstName, dgb_age, dgb_accent, dgb_leather, dgb_textSize, dgb_navSide,
 * dgb_reminders, dgb_shareDuration. Everything stays on this phone.
 *
 * Animation: the drawer slides in and its front cover swings open, and each
 * section unfolds in pamphlet folds. With prefers-reduced-motion, everything
 * just shows and hides with no animation.
 */
(function () {
  var APP_VERSION = "0.1.0";
  // Same rules as profile.js: 17 is the minimum learner's permit age in Jamaica.
  var MIN_AGE = 17;
  var MAX_AGE = 120;

  var $drawer = $("#settingsDrawer");
  // The Settings tab in the bottom nav bar (built by navbar.js) opens the drawer.
  var $openBtn = $("#tab-settings");
  var $panel = $drawer.find(".drawer__panel");
  var reduceMotion = window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  $(".js-version").text(APP_VERSION);

  /* ================= Timings (ms) =================
     Keep these in step with settings.css. */
  var SLIDE_IN_MS = 540;   // drawer slides in (= --slide-in-ms in base.css)
  var SLIDE_OUT_MS = 340;  // drawer slides away, a bit quicker (= --slide-out-ms)
  var COVER_MS = 800;      // front cover swings open/shut
  var COVER_DELAY = 300;   // cover starts swinging as the slide settles
  var FOLD_MS = 500;       // one section fold turning
  var FOLD_STEP = 150;     // gap between one fold and the next
  // A 3-fold section takes FOLD_MS + 2 * FOLD_STEP = 800ms in total.

  var busy = false;        // ignore extra taps while something is animating

  /* ================= Open / close the drawer ================= */

  function openDrawer(sectionName) {
    fillForms();
    $drawer.removeAttr("hidden");
    $("body").addClass("drawer-open");
    $openBtn.attr("aria-expanded", "true");
    $("#settingsClose").trigger("focus");

    if (reduceMotion) {
      // No animation: show everything straight away.
      $drawer.addClass("is-open is-unfolded");
      if (sectionName) {
        openSection($("#section-" + sectionName));
      }
      return;
    }

    // 1. Wait one frame so the closed state is drawn, then slide in.
    window.requestAnimationFrame(function () {
      $drawer.addClass("is-open");
      // 2. Swing the front cover open like a pamphlet.
      window.setTimeout(function () {
        $drawer.addClass("is-unfolded");
      }, COVER_DELAY);
    });

    // 3. Optionally unfold a section once the cover is out of the way.
    if (sectionName) {
      window.setTimeout(function () {
        openSection($("#section-" + sectionName));
      }, COVER_DELAY + COVER_MS);
    }
  }

  function closeDrawer() {
    $("body").removeClass("drawer-open");
    $openBtn.attr("aria-expanded", "false");
    $openBtn.trigger("focus");

    if (reduceMotion) {
      $drawer.removeClass("is-open is-unfolded").attr("hidden", true);
      return;
    }

    // 1. Fold the cover shut, 2. slide away, 3. hide.
    $drawer.removeClass("is-unfolded");
    window.setTimeout(function () {
      $drawer.removeClass("is-open");
      window.setTimeout(function () {
        $drawer.attr("hidden", true);
      }, SLIDE_OUT_MS);
    }, COVER_MS - SLIDE_OUT_MS);   // start sliding away as the cover finishes shutting
  }

  function drawerIsOpen() {
    return !$drawer.is("[hidden]");
  }

  // In landscape and on desktop the menu stays visible beside the drawer
  // (layout.css), so the Settings tab works as a toggle (dashboard.js calls
  // these), and Home simply closes the drawer.
  window.DGBSettings = {
    open: openDrawer,
    close: closeDrawer,
    isOpen: drawerIsOpen,
    toggle: function () {
      if (drawerIsOpen()) {
        closeDrawer();
      } else {
        openDrawer();
      }
    }
  };
  $("#settingsClose, #drawerBackdrop").on("click", closeDrawer);

  /* ================= Pamphlet sections =================
     Each section's content holds 3 ".fold" panels. Opening sets the region's
     height from 0 to its full height while the folds swing down one by one;
     closing plays it backwards, then hides the region. One section at a time. */

  // Number every fold so the CSS can stagger them (--i) and reverse them (--n).
  $(".set-section__content").each(function () {
    var $folds = $(this).find(".fold");
    var total = FOLD_MS + (($folds.length - 1) * FOLD_STEP);
    this.style.setProperty("--fold-total", total + "ms");
    $folds.each(function (index) {
      this.style.setProperty("--i", index);
      this.style.setProperty("--n", $folds.length);
    });
  });

  function foldTime($section) {
    var count = $section.find(".fold").length || 1;
    return FOLD_MS + ((count - 1) * FOLD_STEP);
  }

  function openSection($section) {
    if (!$section.length || $section.hasClass("is-open")) {
      return;
    }
    var $content = $section.find(".set-section__content");
    var content = $content.get(0);

    $content.removeAttr("hidden");
    $section.find(".set-section__toggle").attr("aria-expanded", "true");

    if (reduceMotion) {
      $section.addClass("is-open is-unfolded");
      return;
    }

    busy = true;
    $content.css("height", "0px");
    void content.offsetHeight;                 // make the browser apply height 0 first
    $section.addClass("is-open is-unfolded");  // folds start swinging open
    $content.css("height", content.scrollHeight + "px");

    window.setTimeout(function () {
      $content.css("height", "");              // back to automatic height
      busy = false;
    }, foldTime($section));
  }

  function closeSection($section, done) {
    var $content = $section.find(".set-section__content");
    var content = $content.get(0);

    $section.find(".set-section__toggle").attr("aria-expanded", "false");

    function finish() {
      $section.removeClass("is-open is-unfolded");
      $content.attr("hidden", true).css("height", "");
      busy = false;
      if (done) {
        done();
      }
    }

    if (reduceMotion) {
      finish();
      return;
    }

    busy = true;
    $content.css("height", content.scrollHeight + "px");
    void content.offsetHeight;
    $section.removeClass("is-unfolded");       // folds swing shut, last one first
    $content.css("height", "0px");
    window.setTimeout(finish, foldTime($section));
  }

  $(".set-section__toggle").on("click", function () {
    if (busy) {
      return;
    }
    var $section = $(this).closest(".set-section");
    var $alreadyOpen = $(".set-section.is-open").not($section);

    if ($section.hasClass("is-open")) {
      closeSection($section);
    } else if ($alreadyOpen.length) {
      // Fold the open one shut first, then unfold the new one.
      closeSection($alreadyOpen, function () {
        openSection($section);
      });
    } else {
      openSection($section);
    }
  });

  // Escape closes; Tab is kept inside the drawer while it is open (focus trap).
  $(document).on("keydown", function (event) {
    if (!drawerIsOpen()) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeDrawer();
      return;
    }
    if (event.key !== "Tab") {
      return;
    }
    var $focusable = $panel
      .find("a[href], button, input, select, [tabindex]:not([tabindex='-1'])")
      .filter(":visible")
      .not(":disabled");
    if (!$focusable.length) {
      return;
    }
    var first = $focusable.get(0);
    var last = $focusable.get($focusable.length - 1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  /* ================= Fill the forms with saved values ================= */

  function fillForms() {
    $("#setFirstName").val(dgbGet("firstName") || "");
    $("#setAge").val(dgbGet("age") || "");
    $("#profileSaved").text("");

    $("input[name='accent'][value='" + (dgbGet("accent") || "gold") + "']").prop("checked", true);
    $("input[name='leather'][value='" + (dgbGet("leather") || "navy") + "']").prop("checked", true);
    $("input[name='textSize'][value='" + (dgbGet("textSize") || "normal") + "']").prop("checked", true);
    $("input[name='navSide'][value='" + (dgbGet("navSide") === "left" ? "left" : "right") + "']").prop("checked", true);

    $("#setReminders").prop("checked", dgbGet("reminders") === "on");
    $("#setShareDuration").val(dgbGet("shareDuration") || "24h");
  }

  /* ================= Profile ================= */

  function showError(inputId, message) {
    $("#" + inputId + "Error").text(message);
    $("#" + inputId).attr("aria-invalid", "true");
  }

  function clearError(inputId) {
    $("#" + inputId + "Error").text("");
    $("#" + inputId).removeAttr("aria-invalid");
  }

  $("#setFirstName").on("input", function () { clearError("setFirstName"); });
  $("#setAge").on("input", function () { clearError("setAge"); });

  $("#setProfileForm").on("submit", function (event) {
    event.preventDefault();
    var name = $.trim($("#setFirstName").val());
    var ageText = $.trim($("#setAge").val());
    var ok = true;

    $("#profileSaved").text("");

    if (!name) {
      showError("setFirstName", "Please enter your first name.");
      ok = false;
    } else if (!/[A-Za-zÀ-ÿ]/.test(name)) {
      showError("setFirstName", "Please enter a name using letters.");
      ok = false;
    }

    if (ageText === "" || !/^\d+$/.test(ageText)) {
      showError("setAge", "Please enter your age as a whole number.");
      ok = false;
    } else if (parseInt(ageText, 10) < MIN_AGE) {
      showError("setAge", "You need to be at least 17, the minimum age to drive in Jamaica.");
      ok = false;
    } else if (parseInt(ageText, 10) > MAX_AGE) {
      showError("setAge", "Please enter a realistic age.");
      ok = false;
    }

    if (!ok) {
      $panel.find("[aria-invalid='true']").first().trigger("focus");
      return;
    }

    dgbSet("firstName", name);
    dgbSet("age", ageText);
    $("#dashName").text(name); // update the greeting right away
    $("#profileSaved").text("Saved.");
  });

  /* ================= Customization ================= */

  function currentChoice(groupName, fallback) {
    return $("input[name='" + groupName + "']:checked").val() || fallback;
  }

  // Any change is saved and applied straight away through theme.js.
  $("input[name='accent'], input[name='leather'], input[name='textSize']").on("change", function () {
    var accent = currentChoice("accent", "gold");
    var leather = currentChoice("leather", "navy");
    var textSize = currentChoice("textSize", "normal");

    dgbSet("accent", accent);
    dgbSet("leather", leather);
    dgbSet("textSize", textSize);

    if (window.dgbApplyTheme) {
      window.dgbApplyTheme(accent, leather, textSize);
    }
  });

  // Navigation side (phone held sideways): applied straight away by theme.js.
  $("input[name='navSide']").on("change", function () {
    var side = currentChoice("navSide", "right");
    dgbSet("navSide", side);
    if (window.dgbApplyNavSide) {
      window.dgbApplyNavSide(side);
    }
    // Sideways: let the rail glide in on its new side (navbar.js).
    if (window.dgbNavEnter && document.documentElement.getAttribute("data-layout") === "landscape") {
      window.dgbNavEnter();
    }
  });

  /* ================= App settings ================= */

  // Stored only; real notifications and quick share come later.
  $("#setReminders").on("change", function () {
    dgbSet("reminders", this.checked ? "on" : "off");
  });

  $("#setShareDuration").on("change", function () {
    dgbSet("shareDuration", $(this).val());
  });

  // Clear all data (in About): two steps so nobody deletes everything by accident.
  $("#clearDataBtn").on("click", function () {
    $("#clearConfirm").removeAttr("hidden");
    $("#clearNo").trigger("focus");
  });

  $("#clearNo").on("click", function () {
    $("#clearConfirm").attr("hidden", true);
    $("#clearDataBtn").trigger("focus");
  });

  /* ================= Device unlock (device-lock.js) ================= */
  var $unlock = $("#setDeviceUnlock");
  var $unlockStatus = $("#deviceUnlockStatus");
  var unlockAvailable = false;

  // Device unlock is on by default: first-time setup asks for it (profile.js)
  // and existing users get one prompt (dashboard.js). It can be set up before
  // any document is saved, so the switch works whenever the phone supports it.
  function describeUnlock() {
    var cfg = window.DGBLock ? window.DGBLock.config() : null;
    var on = !!(cfg && cfg.enabled);
    $unlock.prop("checked", on);
    $("#lockNowBtn").prop("hidden", !on);
    $("#setUnlockKeyNote").text(window.DGBLock ? window.DGBLock.keyNote() : "");
    var oldKind = on && window.DGBLock.needsUpgrade();
    $("#upgradeUnlockBtn").prop("hidden", !oldKind);
    if (on && cfg.mode === "prf") {
      $unlockStatus.text("On. Your documents are locked with a key from this phone's lock, so they can't be decrypted until you unlock. Locks after 5 minutes away.");
    } else if (on) {
      $unlockStatus.text("On, as an app lock. This phone can't give the app a key, so the lock stops the app opening without this phone's lock, but the documents stay encrypted with this phone's app key (not your lock). Locks after 5 minutes away.");
    } else if (!unlockAvailable) {
      $unlock.prop("disabled", true);
      $unlockStatus.text("Not available here. It needs a phone with a screen lock, and the app opened over https. The app still covers your documents and goes back to the start screen when you leave it.");
    } else {
      $unlock.prop("disabled", false);
      $unlockStatus.text("Off. Anyone who can open this app on your phone can view your documents. We recommend turning it on.");
    }
  }

  if (window.DGBLock) {
    window.DGBLock.available().then(function (ok) {
      unlockAvailable = ok;
      describeUnlock();
      // Get the passkey code ready, so flipping the switch prompts at once.
      if (ok) { window.DGBLock.preload(); }
    });
  } else {
    describeUnlock();
  }

  $unlock.on("change", function () {
    var turnOn = $unlock.prop("checked");
    $unlock.prop("disabled", true);
    $unlockStatus.text(turnOn ? "Follow your phone's prompt\u2026" : "Confirm it's you to turn it off\u2026");
    var work = turnOn ? window.DGBLock.setup() : window.DGBLock.disable();
    work.then(function () {
      // Answered: the one-time "turn it on?" prompt won't ask again.
      dgbSet("unlockAsked", turnOn ? "done" : "off");
      $unlock.prop("disabled", false);
      describeUnlock();
    }, function (error) {
      $unlock.prop("disabled", false);
      describeUnlock();
      $unlockStatus.text(window.DGBLock.friendly(error) + " " + $unlockStatus.text());
    });
  });

  // Older Device unlock (synced passkey) -> a key on this phone, keeping the documents.
  $("#upgradeUnlockBtn").on("click", function () {
    var $btn = $(this).prop("disabled", true);
    $unlockStatus.text("Follow your phone's prompt\u2026");
    window.DGBLock.upgrade().then(function () {
      dgbSet("unlockUpgradeAsked", "done");
      $btn.prop("disabled", false);
      describeUnlock();
      $unlockStatus.text("Updated. " + $unlockStatus.text());
    }, function (error) {
      $btn.prop("disabled", false);
      describeUnlock();
      $unlockStatus.text("Not updated: " + window.DGBLock.friendly(error) + " Device unlock still works as before.");
    });
  });

  $("#lockNowBtn").on("click", function () {
    if (window.DGBGuard) {
      window.DGBGuard.lock("1");
    }
  });

  $("#clearYes").on("click", function () {
    dgbClearAll(); // also removes the Device unlock settings (dgb_lock)
    sessionStorage.removeItem("dgb_sid");
    sessionStorage.removeItem("dgb_active");
    // Also delete the encrypted vault (saved files, details and the key).
    var wipe = window.DGBStore ? window.DGBStore.wipeAll() : Promise.resolve();
    wipe.catch(function () {}).then(function () {
      window.location.href = "../../index.html";
    });
  });

  /* ================= Deep links =================
     dashboard.html#settings opens the drawer;
     dashboard.html#settings-customization also expands that section. */
  var hash = (window.location.hash || "").replace("#", "");
  if (hash === "settings") {
    openDrawer();
  } else if (hash.indexOf("settings-") === 0) {
    openDrawer(hash.replace("settings-", ""));
  }
})();
