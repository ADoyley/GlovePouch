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
    window.location.href = "documents.html";
  });
});
