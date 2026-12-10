/*
 * Bottom navigation bar, shared by the screens after onboarding.
 *
 * How to use: give <body> a data-nav attribute naming the current page
 * ("home" on the dashboard, "terms" on the terms page), link navbar.css,
 * and load this file after jQuery. The bar's markup is built here, so the
 * pages stay tidy.
 *
 * Tabs: Home, Documents, Share (coming soon), Settings.
 *
 * The SAME markup is used in all three layouts; navbar.css moves it:
 *   phone upright   -> bar along the bottom (thumb reach)
 *   phone sideways  -> rail on the right edge (or left: Settings > Navigation side)
 *   desktop         -> bar along the top, with the app name on the left
 */
$(function () {
  "use strict";

  var $body = $("body");
  var current = $body.attr("data-nav") || "";
  var onDashboard = current === "home";

  // Simple inline icons (24x24, drawn with lines so they take the theme colour).
  var ICONS = {
    home: '<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5V20h4.5v-5.5h3V20H18V9.5"/>',
    documents: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    share: '<circle cx="6" cy="12" r="2.4"/><circle cx="18" cy="6" r="2.4"/><circle cx="18" cy="18" r="2.4"/><path d="m8.2 10.9 7.6-3.8M8.2 13.1l7.6 3.8"/>',
    settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/><circle cx="12" cy="12" r="6.4"/>'
  };

  // Each tab: a link (href) or a button (action). All pages live in src/pages.
  var TABS = [
    { id: "home", label: "Home", href: "dashboard.html" },
    { id: "documents", label: "Documents", href: "documents.html" },
    { id: "share", label: "Share", action: "share" },
    // On the dashboard this opens the drawer; elsewhere it goes to the dashboard with it open.
    onDashboard
      ? { id: "settings", label: "Settings", action: "settings" }
      : { id: "settings", label: "Settings", href: "dashboard.html#settings" }
  ];

  function icon(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + ICONS[name] + "</svg>";
  }

  // ---- Build the bar ----
  var $list = $('<ul class="tabbar__list"></ul>');

  $.each(TABS, function (_, tab) {
    var $tab;
    if (tab.href) {
      $tab = $('<a class="tabbar__link"></a>').attr("href", tab.href);
    } else {
      $tab = $('<button type="button" class="tabbar__link"></button>').attr("data-action", tab.action);
    }
    $tab.attr("id", "tab-" + tab.id)
        .html(icon(tab.id) + '<span class="tabbar__label">' + tab.label + "</span>");
    if (tab.id === current) {
      $tab.attr("aria-current", "page"); // highlights the tab for this page
    }
    $("<li class='tabbar__item'></li>").css("--i", $list.children().length).append($tab).appendTo($list);
  });

  // App name + Glove Box pouch emblem (same as the app icon): only shown in the desktop top bar (see navbar.css).
  var $brand = $('<a class="tabbar__brand" href="dashboard.html"></a>').html(
    '<svg viewBox="112 108 288 288"  aria-hidden="true" focusable="false"><defs><linearGradient id="nbL" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--gold-light)"/><stop offset=".45" style="stop-color:var(--gold)"/><stop offset="1" style="stop-color:var(--gold-deep)"/></linearGradient><linearGradient id="nbD" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--gold-deep)"/><stop offset="1" style="stop-color:var(--gold-deep)" stop-opacity=".75"/></linearGradient></defs><rect x="130" y="176" width="252" height="206" rx="28" fill="url(#nbD)"/><rect x="160" y="122" width="132" height="160" rx="8" fill="#f7f1de" transform="rotate(-7 220 200)"/><rect x="218" y="118" width="132" height="160" rx="8" fill="#fbf7ea" transform="rotate(6 290 200)"/><path d="M236 142h96M236 160h96M236 178h58" stroke="#0b1730" stroke-opacity=".35" stroke-width="7" stroke-linecap="round" transform="rotate(6 290 200)"/><path d="M118 232Q256 214 394 232V354Q394 390 358 390H154Q118 390 118 354Z" fill="url(#nbL)"/><path d="M132 246Q256 230 380 246V352Q380 376 356 376H156Q132 376 132 352Z" fill="none" style="stroke:var(--navy-dark)" stroke-opacity=".55" stroke-width="5" stroke-dasharray="12 9" stroke-linecap="round"/><path d="M222 220H290V300Q290 318 256 330Q222 318 222 300Z" fill="url(#nbD)"/><circle cx="256" cy="292" r="30" style="fill:var(--navy-dark);stroke:var(--gold-light)" stroke-width="5"/><path d="M236 298L240 287Q242 282 248 282H264Q270 282 272 287L276 298Q278 300 276 302H236Q234 300 236 298Z" style="fill:var(--gold-light)"/><circle cx="245" cy="303" r="5" style="fill:var(--gold-light)"/><circle cx="267" cy="303" r="5" style="fill:var(--gold-light)"/></svg>' +
    "<span>The Digital Glove Box</span>"
  );

  var $nav = $('<nav class="tabbar" aria-label="Main"></nav>').append($brand, $list);
  $body.addClass("has-tabbar").append($nav);

  // ---- Entrance: slide the menu in (see "MENU ENTRANCE" in navbar.css) ----
  // Played the first time the menu appears in this visit, when the phone
  // turns (portrait <-> sideways), and when the rail moves to the other side.
  // Not on every page change, so moving between tabs stays calm.
  var enterTimer = null;
  function navEnter() {
    $nav.removeClass("tabbar--enter");
    void $nav[0].offsetWidth;            // restart the animation
    $nav.addClass("tabbar--enter");
    clearTimeout(enterTimer);
    enterTimer = setTimeout(function () { $nav.removeClass("tabbar--enter"); }, 1200);
  }
  window.dgbNavEnter = navEnter;
  try {
    if (!sessionStorage.getItem("dgb_navShown")) {
      sessionStorage.setItem("dgb_navShown", "1");
      navEnter();
    }
  } catch (e) { /* storage blocked: skip the entrance */ }
  document.addEventListener("dgb:layoutchange", function (event) {
    if (event.detail && event.detail.layout !== "desktop") { navEnter(); }
  });

  // ---- Settings tab (dashboard only) ----
  // settings.js listens for clicks on this tab and opens the drawer. These
  // attributes tell screen readers that it opens a dialog, and which one.
  if (onDashboard) {
    $("#tab-settings").attr({
      "aria-haspopup": "dialog",
      "aria-controls": "settingsDrawer",
      "aria-expanded": "false"
    });
  }

  // ---- Share tab: quick share is not built yet, so say so ----
  // role="status" makes screen readers announce the message politely.
  var $toast = $('<div class="toast" id="toast" role="status" aria-live="polite"></div>').appendTo($body);
  var toastTimer = null;

  function showToast(title, text) {
    $toast.html("<strong>" + title + "</strong>" + text);
    // Wait one frame so the fade-in transition runs.
    window.requestAnimationFrame(function () {
      $toast.addClass("is-visible");
    });
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      $toast.removeClass("is-visible");
    }, 2800);
  }

  // Other scripts can show the same little message: dgbToast(title, text).
  window.dgbToast = showToast;

  $nav.on("click", '[data-action="share"]', function () {
    showToast("Coming soon", "Quick share for a traffic stop is on the way.");
  });
});
