/*
 * Hand-over document viewer ("show the officer").
 *
 * One tap on a dashboard card opens the ACTUAL saved document full screen:
 *  - white background, all PDF pages drawn with pdf.js (scroll between them),
 *    pictures shown as they are; zoom with + / - or pinch;
 *  - the person's other documents are tabs in the same viewer (swipe sideways),
 *    in the shared order (doc-order.js); the tab bar sits at the BOTTOM, in
 *    thumb reach, while Close stays at the top (desktop: tabs at the top);
 *    insurance and licence are "coming soon" placeholders, never real;
 *  - a small "Unchanged since you added it" badge (the vault's fingerprint check);
 *  - extracted details only behind a small "Details" toggle;
 *  - the rest of the app is locked away while it's open (no nav bar, no
 *    settings, Back does nothing). Leaving needs the owner: the phone's lock
 *    if Device unlock is on, otherwise press-and-hold Close;
 *  - keeps the screen awake while open (where the browser allows it);
 *  - on phones it opens sideways and full screen (landscape.js): a real
 *    orientation lock on Android, or a CSS-rotated stage on iPhone. Pages are
 *    redrawn to fit whenever the stage changes size ("dgb:stagechange").
 *
 * Usage: DGBViewer.open({ start: "fitness", tabs: [ { id, label, title,
 *          kind: "real" | "missing" | "soon", detailsHtml } ] })
 * Needs: secure-store.js, pdf-loader.js; device-lock.js (optional).
 * Loaded on demand (with doc-viewer.css) by loader.js: DGBLoad.use("viewer").
 *
 * Light on memory:
 *  - each PDF page is a light "slot" with the page's shape; only slots near
 *    the screen are drawn (IntersectionObserver), far-away ones are emptied;
 *  - on phones with little memory (or data saver on), other documents are
 *    only opened when you switch to them, and the one you left is emptied;
 *  - closing frees every drawing, closes the PDFs and stops pdf.js's worker.
 */
window.DGBViewer = (function () {
  "use strict";

  var HOLD_MS = 1000;
  var MIN_ZOOM = 1;
  var MAX_ZOOM = 4;
  var MAX_CANVAS_PX = 3200; // keep canvases a sensible size on phones

  var state = null;

  function esc(text) {
    return String(text == null ? "" : text).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function reducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  function lockOn() {
    return !!(window.DGBLock && window.DGBLock.isEnabled());
  }

  // ---------- building the viewer ----------
  function build(opts) {
    var tabsHtml = "";
    var panelsHtml = "";
    opts.tabs.forEach(function (tab, i) {
      tabsHtml += '<button type="button" class="hv__tab' + (tab.kind === "soon" ? " hv__tab--soon" : "") + '" role="tab" id="hv-tab-' + tab.id + '" aria-controls="hv-panel-' + tab.id +
        '" aria-selected="false" tabindex="-1" data-index="' + i + '">' + esc(tab.label) +
        (tab.kind === "soon" ? '<span class="visually-hidden"> (coming soon)</span>' : "") + "</button>";
      panelsHtml += '<section class="hv__panel" role="tabpanel" id="hv-panel-' + tab.id + '" aria-labelledby="hv-tab-' + tab.id + '" data-index="' + i + '">' +
        '<div class="hv__status"><span class="hv__badge" role="status"></span><span class="hv__pageno" aria-live="polite"></span></div>' +
        '<div class="hv__scroll" tabindex="0" aria-label="' + esc(tab.title) + '"><div class="hv__pages"></div></div>' +
        '<div class="hv__details" id="hv-details-' + tab.id + '" hidden>' +
          '<h2 class="hv__details-title">Details read from the file</h2>' + (tab.detailsHtml || "<p>No details.</p>") +
        "</div>" +
        "</section>";
    });
    var exitHint = lockOn() ? "Close asks for your phone's lock" : "Press and hold Close to exit";
    var el = document.createElement("div");
    el.className = "hv";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Your documents");
    el.innerHTML =
      // Top: how to leave + the big Close (out of easy reach on purpose).
      '<header class="hv__bar">' +
        '<p class="hv__exit" id="hvExitHint">' + esc(exitHint) + "</p>" +
        '<button type="button" class="hv__close" aria-describedby="hvExitHint">' +
          '<span class="hv__hold" aria-hidden="true"></span><span class="hv__close-text">Close</span></button>' +
      "</header>" +
      '<div class="hv__track">' + panelsHtml + "</div>" +
      // Bottom, in thumb reach: switch between documents, then zoom / Details.
      '<nav class="hv__switch" aria-label="Choose a document">' +
        '<div class="hv__tabs" role="tablist" aria-label="Your documents">' + tabsHtml + "</div>" +
      "</nav>" +
      '<footer class="hv__tools">' +
        '<button type="button" class="hv__tool" data-zoom="out" aria-label="Zoom out">\u2212</button>' +
        '<span class="hv__zoom" aria-live="polite">100%</span>' +
        '<button type="button" class="hv__tool" data-zoom="in" aria-label="Zoom in">+</button>' +
        '<button type="button" class="hv__tool hv__tool--details" aria-expanded="false">Details</button>' +
      "</footer>";
    return el;
  }

  // ---------- drawing one document ----------
  // Width a page should be drawn at for 100% zoom: the scroller's inner
  // width, minus its side padding (layout.css widens that padding on big
  // screens so the page sits at a comfortable reading width).
  function fitWidth(panel) {
    var scroller = panel.querySelector(".hv__scroll");
    var cs = getComputedStyle(scroller);
    var inner = scroller.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return Math.max(200, inner);
  }

  // Turning the phone (or resizing the window): keep the same document in
  // view, then redraw the pages sharp at the new width. Debounced so a
  // rotation only redraws once.
  var resizeTimer = null;
  function onResize() {
    if (!state) { return; }
    state.track.scrollLeft = state.active * state.track.clientWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (!state) { return; }
      state.track.scrollLeft = state.active * state.track.clientWidth;
      state.panels.forEach(function (p) { if (p.pdf) { drawPdfPages(p); } });
    }, 200);
  }

  // True on phones with little memory, or when data saver is on.
  function lowMemory() {
    return !!(window.DGBLoad && (window.DGBLoad.lowMemory || window.DGBLoad.saveData));
  }

  // The width (CSS px) to draw pages at, for the current zoom.
  function drawWidth(p) {
    var width = Math.round(fitWidth(p.panel) * p.zoom);
    var ratio = Math.min(window.devicePixelRatio || 1, 2);
    return Math.min(width, Math.floor(MAX_CANVAS_PX / ratio));
  }

  // Make one empty slot per page, shaped like the page, so the scroll
  // length is right before anything is drawn. Then watch which slots come
  // near the screen.
  async function setupPages(p) {
    var count = p.pdf.numPages;
    p.slots = [];
    p.near = {};
    p.pages.innerHTML = "";
    for (var n = 1; n <= count; n += 1) {
      var size = await window.DGBPdf.pageSize(p.pdf, n);
      if (!state) { return; }
      var el = document.createElement("div");
      el.className = "hv__slot";
      el.style.aspectRatio = size.width + " / " + size.height;
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", "Page " + n + " of " + count + ", " + p.tab.title);
      el.setAttribute("data-page", String(n));
      p.pages.appendChild(el);
      p.slots.push({ el: el, n: n, width: 0, token: 0 });
    }
    // rootMargin "100%": start drawing a page one screen before it scrolls
    // into view; empty it once it is more than a screen away.
    p.observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var slot = p.slots[Number(entry.target.getAttribute("data-page")) - 1];
        p.near[slot.n] = entry.isIntersecting;
        // Documents opened in the background (other tabs) are only drawn once
        // you switch to them (select() calls drawPdfPages).
        if (!entry.isIntersecting) { emptySlot(slot); } else if (isActive(p)) { drawSlot(p, slot); }
      });
    }, { root: p.scroller, rootMargin: "100% 0px" });
    watchPanel(p);
    updatePageNo(p);
  }

  function isActive(p) { return !!state && state.panels[state.active] === p; }

  function watchPanel(p) {
    if (p.observer && p.slots) { p.slots.forEach(function (slot) { p.observer.observe(slot.el); }); }
  }

  // Draw one page (or redraw it sharper after a zoom). The old drawing stays
  // on screen until the new one is ready, so nothing flickers.
  async function drawSlot(p, slot) {
    var width = drawWidth(p);
    if (slot.width === width) { return; }
    var token = (slot.token += 1);
    var canvas;
    try {
      canvas = await window.DGBPdf.renderPage(p.pdf, slot.n, width);
    } catch (error) {
      return; // closed while drawing
    }
    if (token !== slot.token || !state || !p.near[slot.n]) {
      window.DGBPdf.freeCanvas(canvas);   // no longer wanted
      return;
    }
    canvas.className = "hv__page";
    canvas.style.width = "100%";
    canvas.setAttribute("aria-hidden", "true"); // the slot carries the label
    var old = slot.el.querySelector("canvas");
    if (old) { slot.el.replaceChild(canvas, old); window.DGBPdf.freeCanvas(old); } else { slot.el.appendChild(canvas); }
    slot.el.classList.add("is-drawn");
    slot.width = width;
  }

  // Give a page's pixels back (its slot keeps the shape and the label).
  function emptySlot(slot) {
    slot.token += 1; // cancels a drawing still in progress
    var canvas = slot.el.querySelector("canvas");
    if (canvas) { canvas.remove(); window.DGBPdf.freeCanvas(canvas); }
    slot.el.classList.remove("is-drawn");
    slot.width = 0;
  }

  // After a zoom, a rotation or switching tabs: redraw the pages near the
  // screen, empty the rest. Documents in other tabs are emptied; they're
  // drawn again when you switch to them.
  function drawPdfPages(p) {
    if (!p.slots) { return; }
    var active = isActive(p);
    p.slots.forEach(function (slot) {
      if (active && p.near[slot.n]) { drawSlot(p, slot); } else { emptySlot(slot); }
    });
  }

  // Low-memory phones: empty a document you swiped away from (it is drawn
  // again when you come back), and stop watching it meanwhile.
  function restPanel(p) {
    if (!p.slots) { return; }
    if (p.observer) { p.observer.disconnect(); }
    p.slots.forEach(function (slot) { p.near[slot.n] = false; emptySlot(slot); });
  }

  async function loadPanel(p) {
    if (p.loaded) { return; }
    p.loaded = true;
    var badge = p.panel.querySelector(".hv__badge");
    if (p.tab.kind === "soon") {
      badge.textContent = "";
      p.pages.innerHTML = '<div class="hv__placeholder"><p class="hv__ph-title">' + esc(p.tab.title) + "</p>" +
        "<p>Coming soon. This is a sample slot, not a real document.</p></div>";
      return;
    }
    if (p.tab.kind === "missing") {
      p.pages.innerHTML = '<div class="hv__placeholder"><p class="hv__ph-title">' + esc(p.tab.title) + "</p>" +
        "<p>Not added yet. The owner can add it from Documents.</p></div>";
      return;
    }
    badge.textContent = "Unlocking\u2026";
    var result = await window.DGBStore.openDoc(p.tab.id);
    if (!state) { return; }
    if (result.locked && window.DGBGuard) {
      window.DGBGuard.lock("1");
      return;
    }
    if (!result.ok) {
      badge.textContent = "";
      p.pages.innerHTML = '<div class="hv__alert" role="alert"><strong>Tamper warning.</strong> ' + esc(result.problem) +
        " Don't rely on this copy; add it again from the original file.</div>";
      return;
    }
    badge.innerHTML = '<span aria-hidden="true">\u2713</span> Unchanged since you added it';
    badge.classList.add("is-ok");
    if (/^image\//.test(result.mime)) {
      p.url = URL.createObjectURL(new Blob([result.bytes], { type: result.mime }));
      var img = document.createElement("img");
      img.className = "hv__page";
      img.decoding = "async";   // decode off the main thread where supported
      img.src = p.url;
      img.alt = p.tab.title + " (your saved picture)";
      p.pages.appendChild(img);
      return;
    }
    try {
      p.pdf = await window.DGBPdf.open(new Uint8Array(result.bytes));
      if (!state) { p.pdf.destroy(); p.pdf = null; return; }
      await setupPages(p);
    } catch (error) {
      p.pages.innerHTML = '<div class="hv__alert" role="alert">This document couldn\'t be drawn on this phone.</div>';
    }
  }

  function updatePageNo(p) {
    var label = p.panel.querySelector(".hv__pageno");
    var pages = p.pages.querySelectorAll(".hv__slot, img.hv__page");
    if (pages.length < 2) { label.textContent = pages.length ? "1 page" : ""; return; }
    // Positions inside the scroller (not on screen), so this also works
    // when the viewer is turned sideways with CSS.
    var top = p.scroller.scrollTop + p.scroller.clientHeight / 3;
    var current = 1;
    pages.forEach(function (c, i) { if (c.offsetTop <= top) { current = i + 1; } });
    label.textContent = "Page " + current + " of " + pages.length;
  }

  // ---------- zoom ----------
  function setZoom(p, zoom, settle) {
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    var s = p.scroller;
    var ratio = zoom / p.zoom;
    var cx = s.scrollLeft + s.clientWidth / 2;
    var cy = s.scrollTop + s.clientHeight / 2;
    p.zoom = zoom;
    p.pages.style.width = (zoom * 100) + "%";
    s.classList.toggle("is-zoomed", zoom > 1);
    s.scrollLeft = cx * ratio - s.clientWidth / 2;
    s.scrollTop = cy * ratio - s.clientHeight / 2;
    state.root.querySelector(".hv__zoom").textContent = Math.round(zoom * 100) + "%";
    if (settle && p.pdf) {
      clearTimeout(p.zoomTimer);
      p.zoomTimer = setTimeout(function () { drawPdfPages(p); }, 250); // sharper redraw
    }
  }

  function addPinch(p) {
    var start = null;
    p.scroller.addEventListener("touchstart", function (e) {
      if (e.touches.length === 2) {
        start = { d: dist(e.touches), zoom: p.zoom };
      }
    }, { passive: true });
    p.scroller.addEventListener("touchmove", function (e) {
      if (start && e.touches.length === 2) {
        e.preventDefault(); // we zoom the document, not the whole page
        setZoom(p, start.zoom * dist(e.touches) / start.d, false);
      }
    }, { passive: false });
    p.scroller.addEventListener("touchend", function (e) {
      if (start && e.touches.length < 2) {
        start = null;
        setZoom(p, p.zoom, true);
      }
    });
    function dist(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1; }
  }

  // ---------- tabs ----------
  function select(index, scroll) {
    var p = state.panels[index];
    if (!p) { return; }
    state.active = index;
    state.root.querySelectorAll(".hv__tab").forEach(function (t, i) {
      t.setAttribute("aria-selected", i === index ? "true" : "false");
      t.tabIndex = i === index ? 0 : -1;
    });
    if (scroll) {
      state.track.scrollTo({ left: index * state.track.clientWidth, behavior: reducedMotion() ? "auto" : "smooth" });
    }
    var real = p.tab.kind === "real";
    state.root.querySelectorAll("[data-zoom]").forEach(function (b) { b.disabled = !real; });
    state.root.querySelector(".hv__zoom").textContent = Math.round(p.zoom * 100) + "%";
    var detailsBtn = state.root.querySelector(".hv__tool--details");
    var details = p.panel.querySelector(".hv__details");
    detailsBtn.disabled = !real;
    detailsBtn.setAttribute("aria-controls", details.id);
    detailsBtn.setAttribute("aria-expanded", details.hidden ? "false" : "true");
    if (lowMemory()) {
      // Little memory: only the document on screen holds drawings.
      state.panels.forEach(function (o) { if (o !== p) { restPanel(o); } });
      watchPanel(p); // draws it again if it was emptied earlier
      loadPanel(p);
      return;
    }
    drawPdfPages(p); // a document prepared in the background: draw it now
    loadPanel(p).then(function () {
      // Then get the other real documents ready in the background, so
      // swiping to them is instant.
      state && state.panels.forEach(function (o) { if (!o.loaded) { loadPanel(o); } });
    });
  }

  // ---------- leaving (owner only) ----------
  function hint(text) {
    var el = state.root.querySelector(".hv__exit");
    el.textContent = text;
    el.classList.add("is-flash");
    setTimeout(function () { el && el.classList.remove("is-flash"); }, 900);
  }

  function tryLeave() {
    if (lockOn()) {
      hint("Confirm it's you to close\u2026");
      window.DGBLock.verify().then(close, function () {
        hint("Not confirmed. The documents stay open.");
      });
    } else {
      hint("Press and hold Close to exit");
    }
  }

  // The hold closes the viewer while the finger is still down; when it lifts,
  // the phone sends a "click" to whatever is now under it (a dashboard card),
  // which would open the viewer again. Ignore that one leftover click.
  function swallowNextClick() {
    function swallow(e) {
      e.stopPropagation();
      e.preventDefault();
      document.removeEventListener("click", swallow, true);
    }
    document.addEventListener("click", swallow, true);
    setTimeout(function () { document.removeEventListener("click", swallow, true); }, 800);
  }

  function setupClose(btn) {
    var timer = null;
    function start(e) {
      if (lockOn() || timer) { return; }
      if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") { return; }
      if (e.type === "keydown") { e.preventDefault(); }
      btn.classList.add("is-holding");
      timer = setTimeout(function () { timer = null; swallowNextClick(); close(); }, HOLD_MS);
    }
    function cancel() {
      btn.classList.remove("is-holding");
      if (timer) { clearTimeout(timer); timer = null; }
    }
    btn.addEventListener("pointerdown", start);
    btn.addEventListener("keydown", start);
    ["pointerup", "pointerleave", "pointercancel", "keyup", "blur"].forEach(function (ev) { btn.addEventListener(ev, cancel); });
    btn.addEventListener("click", function () { if (!timer) { tryLeave(); } });
    btn.addEventListener("contextmenu", function (e) { e.preventDefault(); }); // long-press menu on phones
  }

  // ---------- screen wake lock ----------
  async function wake() {
    try {
      if (navigator.wakeLock && document.visibilityState === "visible" && state) {
        state.wakeLock = await navigator.wakeLock.request("screen");
      }
    } catch (e) { /* not allowed (e.g. low battery): fine */ }
  }
  function onVisible() {
    if (document.visibilityState === "visible" && state) { wake(); }
  }

  // Back button: stay in the viewer.
  function onPop() {
    if (state) {
      history.pushState({ dgbViewer: true }, "");
      tryLeave();
    }
  }

  function onKey(e) {
    if (!state) { return; }
    if (e.key === "Escape") { e.preventDefault(); tryLeave(); }
    if (e.target.classList && e.target.classList.contains("hv__tab") && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      var next = (state.active + (e.key === "ArrowRight" ? 1 : -1) + state.panels.length) % state.panels.length;
      select(next, true);
      state.root.querySelectorAll(".hv__tab")[next].focus();
    }
  }

  // ---------- open / close ----------
  function open(opts) {
    if (state) { return; }
    var root = build(opts);
    // Lock the rest of the app away (no nav bar, no settings, no focus behind).
    var others = Array.prototype.filter.call(document.body.children, function (el) { return el.tagName !== "SCRIPT"; });
    others.forEach(function (el) { el.setAttribute("inert", ""); el.setAttribute("data-hv-inert", ""); });
    document.body.appendChild(root);
    document.body.classList.add("hv-open");

    state = { root: root, track: root.querySelector(".hv__track"), panels: [], active: 0, opener: document.activeElement };
    root.querySelectorAll(".hv__panel").forEach(function (panel, i) {
      var p = { tab: opts.tabs[i], panel: panel, scroller: panel.querySelector(".hv__scroll"), pages: panel.querySelector(".hv__pages"), zoom: 1 };
      p.scroller.addEventListener("scroll", function () { updatePageNo(p); }, { passive: true });
      addPinch(p);
      state.panels.push(p);
    });

    root.querySelectorAll(".hv__tab").forEach(function (t) {
      t.addEventListener("click", function () { select(Number(t.getAttribute("data-index")), true); });
    });
    var scrollTimer = null;
    state.track.addEventListener("scroll", function () {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(function () {
        if (!state) { return; }
        var i = Math.round(state.track.scrollLeft / state.track.clientWidth);
        if (i !== state.active) { select(i, false); }
      }, 120);
    }, { passive: true });
    root.querySelectorAll("[data-zoom]").forEach(function (b) {
      b.addEventListener("click", function () {
        var p = state.panels[state.active];
        setZoom(p, b.getAttribute("data-zoom") === "in" ? p.zoom * 1.25 : p.zoom / 1.25, true);
      });
    });
    root.querySelector(".hv__tool--details").addEventListener("click", function () {
      var details = state.panels[state.active].panel.querySelector(".hv__details");
      details.hidden = !details.hidden;
      this.setAttribute("aria-expanded", details.hidden ? "false" : "true");
    });
    setupClose(root.querySelector(".hv__close"));

    history.pushState({ dgbViewer: true }, "");
    window.addEventListener("popstate", onPop);
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisible);
    // Leaving asks for the phone's lock: get that code ready now, so Close
    // is instant (and the face/fingerprint prompt comes straight after the tap).
    if (lockOn()) { window.DGBLock.preload(); }
    window.addEventListener("resize", onResize);
    document.addEventListener("dgb:layoutchange", onResize);
    document.addEventListener("dgb:stagechange", onResize);
    // Phones: sideways + full screen (or the rotated stage on iPhone).
    if (window.DGBLandscape) { window.DGBLandscape.attach(root); }
    wake();

    var startIndex = Math.max(0, opts.tabs.findIndex(function (t) { return t.id === opts.start; }));
    // Jump straight to the tapped document (no animation on open).
    requestAnimationFrame(function () {
      state.track.scrollLeft = startIndex * state.track.clientWidth;
      select(startIndex, false);
      root.querySelectorAll(".hv__tab")[startIndex].focus();
    });
  }

  function close() {
    if (!state) { return; }
    var s = state;
    state = null;
    // Give all the memory back: drawings, PDFs, pictures, pdf.js's worker.
    s.panels.forEach(function (p) {
      if (p.observer) { p.observer.disconnect(); }
      if (p.slots) { p.slots.forEach(emptySlot); }
      if (p.pdf) { p.pdf.destroy(); p.pdf = null; }
      if (p.url) { URL.revokeObjectURL(p.url); }
      p.pages.querySelectorAll("img").forEach(function (img) { img.removeAttribute("src"); });
    });
    if (window.DGBPdf) { window.DGBPdf.release(); }
    if (s.wakeLock) { s.wakeLock.release().catch(function () {}); }
    window.removeEventListener("popstate", onPop);
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("resize", onResize);
    document.removeEventListener("dgb:layoutchange", onResize);
    document.removeEventListener("dgb:stagechange", onResize);
    clearTimeout(resizeTimer);
    // Back to the normal upright app: unlock, leave full screen, unrotate.
    if (window.DGBLandscape) { window.DGBLandscape.exit(); }
    s.root.remove();
    document.body.classList.remove("hv-open");
    document.querySelectorAll("[data-hv-inert]").forEach(function (el) { el.removeAttribute("inert"); el.removeAttribute("data-hv-inert"); });
    if (history.state && history.state.dgbViewer) { history.back(); }
    if (s.opener && s.opener.focus) { s.opener.focus(); }
  }

  return { open: open, close: close, isOpen: function () { return !!state; } };
})();
