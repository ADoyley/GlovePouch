/* Profile screen: save a first name and age on this phone, then go to documents. */
$(function () {
  // 17 is the minimum age for a learner's permit in Jamaica (Road Traffic Act 2018, s.23).
  var MIN_AGE = 17;
  var MAX_AGE = 120;
  var PREFIX = "dgb_";

  var $form = $("#profileForm");
  var $name = $("#firstName");
  var $age = $("#age");

  // If the person has been here before, fill the fields in for them.
  var savedName = localStorage.getItem(PREFIX + "firstName");
  var savedAge = localStorage.getItem(PREFIX + "age");
  if (savedName) {
    $name.val(savedName);
  }
  if (savedAge) {
    $age.val(savedAge);
  }

  function showError($input, errorId, message) {
    $("#" + errorId).text(message);
    $input.attr("aria-invalid", "true");
  }

  function clearError($input, errorId) {
    $("#" + errorId).text("");
    $input.removeAttr("aria-invalid");
  }

  // Clear an error as soon as the person starts typing again.
  $name.on("input", function () {
    clearError($name, "firstNameError");
  });
  $age.on("input", function () {
    clearError($age, "ageError");
  });

  $form.on("submit", function (event) {
    event.preventDefault();

    var name = $.trim($name.val());
    var ageText = $.trim($age.val());
    var isValid = true;
    var $firstBad = null;

    if (!name) {
      showError($name, "firstNameError", "Please enter your first name so we know what to call you.");
      isValid = false;
      $firstBad = $name;
    } else if (!/[A-Za-zÀ-ÿ]/.test(name)) {
      showError($name, "firstNameError", "Please enter a name using letters.");
      isValid = false;
      $firstBad = $name;
    }

    // Age must be digits only (no decimals or letters), then at least 17.
    if (ageText === "" || !/^\d+$/.test(ageText)) {
      showError($age, "ageError", "Please enter your age as a whole number.");
      isValid = false;
      if (!$firstBad) {
        $firstBad = $age;
      }
    } else {
      var age = parseInt(ageText, 10);
      if (age < MIN_AGE) {
        showError($age, "ageError", "You need to be at least 17, the minimum age to drive in Jamaica.");
        isValid = false;
        if (!$firstBad) {
          $firstBad = $age;
        }
      } else if (age > MAX_AGE) {
        showError($age, "ageError", "Please enter a realistic age.");
        isValid = false;
        if (!$firstBad) {
          $firstBad = $age;
        }
      }
    }

    if (!isValid) {
      $firstBad.focus();
      return;
    }

    // These keys stay on the device. Nothing is sent to a server.
    localStorage.setItem(PREFIX + "firstName", name);
    localStorage.setItem(PREFIX + "age", ageText);
    // Next: protect the glove box (unless Device unlock is already on).
    if (window.DGBLock && window.DGBLock.isEnabled()) {
      window.location.href = "documents.html";
    } else {
      showUnlockStep();
    }
  });

  /* ---------- Step 2: Device unlock (on by default) ----------
   * "Use this phone's lock" is already selected, so one tap on
   * "Set up Device unlock" asks the phone (WebAuthn passkey, device-lock.js).
   * If the phone can't do it, or setup fails or is cancelled, we say so
   * plainly and the person carries on without it (never stuck here).
   * dgb_unlockAsked remembers the answer, so the dashboard's one-time
   * "turn it on?" prompt (for people who set up before v16) doesn't ask again.
   */
  var $step = $("#unlockStep");
  var $go = $("#unlockGo");
  var $skip = $("#unlockSkip");
  var $msg = $("#unlockMsg");
  var $fallback = $("#unlockFallback");
  var canUnlock = false;
  var busy = false;

  function choice() {
    return $("input[name='unlockChoice']:checked").val();
  }

  function updateButton() {
    $go.text(choice() === "on" ? "Set up Device unlock" : "Continue");
  }

  function showFallback(title, text) {
    $("#unlockFallbackTitle").text(title);
    $("#unlockFallbackText").text(text);
    $fallback.removeAttr("hidden");
  }

  function finish(answer) {
    localStorage.setItem(PREFIX + "unlockAsked", answer);
    window.location.href = "documents.html";
  }

  function showUnlockStep() {
    $form.attr("hidden", "hidden");
    $(".profile-panel > .profile__header").attr("hidden", "hidden");
    $step.removeAttr("hidden");
    $("#unlockStepTitle").trigger("focus");
    updateButton();
    if (!window.DGBLock) {
      noUnlock();
      return;
    }
    $go.prop("disabled", true);
    window.DGBLock.available().then(function (ok) {
      canUnlock = ok;
      $go.prop("disabled", false);
      if (ok) {
        $("#unlockKeyNote").text(window.DGBLock.keyNote()); // iPhone: says iCloud Keychain
        // Fetch the passkey code now, so the phone's prompt appears straight after the tap.
        window.DGBLock.preload();
      } else {
        noUnlock();
      }
    });
  }

  // No fingerprint/face/PIN available to the app here: say so, pick "Not now".
  function noUnlock() {
    canUnlock = false;
    $("#unlockOptOn input").prop({ disabled: true, checked: false });
    $("#unlockOptOff input").prop("checked", true);
    $("#unlockOnText").text("Not available on this phone or browser. It needs a screen lock (pattern, PIN, fingerprint or face), and the app opened over https.");
    showFallback("Device unlock isn't available here", "This phone or browser can't let the app use its lock.");
    updateButton();
  }

  $("input[name='unlockChoice']").on("change", function () {
    $msg.text("");
    updateButton();
  });

  $go.on("click", function () {
    if (busy) { return; }
    if (choice() !== "on" || !canUnlock) {
      finish(canUnlock ? "declined" : "unavailable");
      return;
    }
    busy = true;
    $go.prop("disabled", true).attr("aria-busy", "true");
    $fallback.attr("hidden", "hidden");
    $msg.text("Follow your phone's prompt\u2026");
    window.DGBLock.setup().then(function (cfg) {
      $msg.text(cfg && cfg.mode === "prf"
        ? "Device unlock is on. Your documents will be locked with your phone's lock."
        : "Device unlock is on, as an app lock (this phone can't give the app a key).");
      setTimeout(function () { finish("done"); }, 900);
    }, function (error) {
      busy = false;
      $go.prop("disabled", false).removeAttr("aria-busy").text("Try again");
      $msg.text("");
      showFallback("Device unlock wasn't set up", window.DGBLock.friendly(error));
      $skip.removeAttr("hidden");
      $skip.trigger("focus");
    });
  });

  $skip.on("click", function () {
    finish("declined");
  });
});
