/*
 * Loads the vendored pdf.js only when it is needed (it is about 1.8 MB).
 * Used by the document checks (doc-check.js) and the hand-over viewer.
 * This file itself is small and is loaded on demand by loader.js.
 *
 * Memory: all open documents share ONE background worker (pdf.js would
 * otherwise start a 1.4 MB worker per document). Call DGBPdf.release() when
 * you're done with every document to stop the worker and free its memory.
 */
window.DGBPdf = (function () {
  "use strict";

  // Paths are worked out from where this file lives (src/js/).
  var HERE = (document.currentScript && document.currentScript.src) || window.location.href;
  var LIB_URL = new URL("vendor/pdfjs-4.10.38/pdf.min.mjs", HERE).href;
  var WORKER_URL = new URL("vendor/pdfjs-4.10.38/pdf.worker.min.mjs", HERE).href;
  var promise = null;
  var worker = null;     // the shared pdf.js worker (started on first open)

  // Sharper pages cost memory: a canvas uses 4 bytes per pixel. Phones with
  // little memory (or data saver on) draw at up to 1.5x screen sharpness,
  // others up to 2x, which still looks crisp on 3x screens.
  var low = !!(window.DGBLoad && (window.DGBLoad.lowMemory || window.DGBLoad.saveData));
  var MAX_RATIO = low ? 1.5 : 2;
  var MAX_PIXELS = low ? 3000000 : 8000000;   // per page canvas

  function load() {
    if (!promise) {
      // import() works in normal scripts too; pdf.js 4 is an ES module.
      promise = import(LIB_URL).then(function (lib) {
        lib.GlobalWorkerOptions.workerSrc = WORKER_URL;
        return lib;
      }, function (error) {
        promise = null;   // let a later call try again (e.g. back online)
        throw error;
      });
    }
    return promise;
  }

  // Open a PDF from bytes with safe options (no eval, no XFA forms).
  // A copy is passed because pdf.js takes over the bytes it is given.
  function open(bytes) {
    return load().then(function (lib) {
      if (!worker || worker.destroyed) { worker = new lib.PDFWorker(); }
      return lib.getDocument({ data: bytes.slice(), isEvalSupported: false, enableXfa: false, worker: worker }).promise;
    });
  }

  // Size of a page at scale 1 (to reserve space before it is drawn).
  async function pageSize(doc, pageNumber) {
    var page = await doc.getPage(pageNumber);
    var v = page.getViewport({ scale: 1 });
    return { width: v.width, height: v.height };
  }

  // Draw one page into a new <canvas> that fits the given width (CSS px).
  async function renderPage(doc, pageNumber, cssWidth) {
    var page = await doc.getPage(pageNumber);
    var base = page.getViewport({ scale: 1 });
    var ratio = Math.min(window.devicePixelRatio || 1, MAX_RATIO);
    var scale = (cssWidth / base.width) * ratio;
    var pixels = base.width * base.height * scale * scale;
    if (pixels > MAX_PIXELS) { scale = scale * Math.sqrt(MAX_PIXELS / pixels); }
    var viewport = page.getViewport({ scale: scale });
    var canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = cssWidth + "px";
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: viewport }).promise;
    page.cleanup();   // drop this page's fonts/images from memory; the canvas keeps the picture
    return canvas;
  }

  // Empty a canvas so the browser can free its pixels straight away
  // (Safari in particular holds on to canvas memory otherwise).
  function freeCanvas(canvas) {
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }

  // Stop the shared worker once no documents are open.
  function release() {
    if (worker) { worker.destroy(); worker = null; }
  }

  return { load: load, open: open, pageSize: pageSize, renderPage: renderPage, freeCanvas: freeCanvas, release: release };
})();
