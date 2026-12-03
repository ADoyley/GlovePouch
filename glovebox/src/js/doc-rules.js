/*
 * Document check RULES — the part you are most likely to tweak.
 *
 * The checker (doc-check.js) reads the text of a PDF and looks for these
 * labels, then checks the values it finds next to (or under) each label.
 *
 * These labels were tuned on real CGDS certificates (November 2026):
 *  - Certificate of Fitness: "No" (certificate number), "Ctrl:", "REG. PLATE NO.",
 *    "CHASSIS NO.", "EXPIRY DATE", "ISSUE DATE" (dates as YYYY-MM-DD),
 *    "MAKE", "MODEL/MFG TYPE", "YEAR".
 *  - Motor Vehicle Registration Certificate: "MVID:", "RCPT:", "REG. PLATE NO.",
 *    "CHASSIS NO.", "EXPIRY DATE", "DATE ISSUED".
 * The pages are landscape and laid out as a grid: label on top, value under it.
 * The more general labels (e.g. "Certificate Number") are kept as fallbacks.
 *
 * Everything here is plain data, so no programming is needed to adjust it:
 *  - "labels" are regular expressions matched against the text near a value.
 *  - "format" is the shape the value must have to count as valid.
 */
window.DGB_RULES = (function () {
  "use strict";

  return {
    // Files bigger than this are refused (real certificates are about 1-2 MB).
    MAX_FILE_BYTES: 10 * 1024 * 1024,

    // A certificate this close to its expiry date gets an "expiring soon" warning.
    EXPIRING_SOON_DAYS: 30,

    // (The QR reader and pdf.js are loaded on demand: see doc-check.js and
    // pdf-loader.js.)

    // Official sites. A QR code must point to one of these to pass.
    // Exact host names are the CGDS portal; any other *.gov.jm site is
    // accepted too but named in the result so the user can see it.
    OFFICIAL_HOSTS: ["cgds.gov.jm", "www.cgds.gov.jm"],
    OFFICIAL_SUFFIX: ".gov.jm",

    // Pages for the "Verify on official site" button when there is no QR link.
    PORTAL_URLS: {
      fitness: "https://www.cgds.gov.jm/fitness",
      registration: "https://www.cgds.gov.jm/mvrc"
    },

    // Optional: SHA-256 fingerprints (hex, lower case) of the signing
    // certificates that CGDS really uses. Leave empty until they are known.
    // When filled in, a signature from any other certificate gets a warning.
    TRUSTED_SIGNER_FINGERPRINTS: [],

    // ---------- How to tell the two documents apart ----------
    // A type "wins" when its text has more of these phrases than the other.
    TYPES: {
      fitness: {
        title: "Certificate of Fitness",
        keywords: [/certificate\s+of\s+fitness/i, /\bfitness\b/i, /island\s+traffic\s+authority/i, /\bITA\b/]
      },
      registration: {
        title: "Certificate of Registration (eMVRC)",
        keywords: [/registration\s+certificate/i, /certificate\s+of\s+registration/i, /\bMVRC\b/i,
                   /tax\s+administration/i, /\bTAJ\b/]
      }
    },

    // ---------- The fields we look for ----------
    // "required" lists which fields each document type should have.
    FIELDS: {
      certificateNumber: {
        label: "Certificate No.",
        // On the Fitness certificate the number sits after a lone "No".
        labels: [/^no\.?$/i, /certificate\s*(number|no\.?|#)/i, /cert\.?\s*(number|no\.?)/i],
        format: /^[A-Z0-9][A-Z0-9\-\/]{3,29}$/i,
        formatHint: "4-30 letters, digits or dashes"
      },
      // Fitness "Ctrl:" number, e.g. two letters + 8 digits. Format checked only.
      controlNumber: {
        label: "Control No.",
        labels: [/^ctrl\.?\s*:?/i, /control\s*(number|no\.?)/i],
        format: /^[A-Z]{0,3}[0-9]{6,12}$/i,
        formatHint: "up to 3 letters then 6-12 digits"
      },
      // MVRC "LA" number (10 digits on the samples seen). \b stops "LADEN" matching.
      laNumber: {
        label: "LA No.",
        labels: [/^la\b\.?\s*(no\.?)?\s*[:#]?/i],
        format: /^[0-9]{6,15}$/,
        formatHint: "6-15 digits"
      },
      // MVRC receipt ("RCPT") and transaction ("TXN") numbers. Format checked only.
      receiptNumber: {
        label: "Receipt No.",
        labels: [/^r?cpt\b\.?\s*:?/i, /receipt\s*(number|no\.?)/i],
        format: /^[0-9]{6,15}$/,
        formatHint: "6-15 digits"
      },
      txnNumber: {
        label: "TXN No.",
        labels: [/^txn\b\.?\s*:?/i, /transaction\s*(number|no\.?)/i],
        format: /^[0-9]{6,15}$/,
        formatHint: "6-15 digits"
      },
      engineNumber: {
        label: "Engine No.",
        labels: [/^(motor\s+or\s+)?engine\s*(number|no\.?)/i],
        format: /^[A-Z0-9][A-Z0-9\-]{3,24}$/i,
        formatHint: "4-25 letters or digits"
      },
      colour: { label: "Colour", labels: [/^colou?r$/i], format: /^[A-Z][A-Z \-\/]{1,24}$/i },
      referenceNumber: {
        label: "Reference No.",
        labels: [/reference\s*(number|no\.?|#)/i, /\bref\.?\s*(number|no\.?)/i],
        format: /^[A-Z0-9][A-Z0-9\-\/]{3,29}$/i,
        formatHint: "4-30 letters, digits or dashes"
      },
      chassisNumber: {
        label: "Chassis",
        labels: [/chassis\s*(number|no\.?|#)?/i, /\bVIN\b/i, /vehicle\s+identification\s+number/i],
        // A 17-character VIN, or a Japanese-style frame number such as ABC123-1234567.
        // VINs never use the letters I, O or Q.
        format: /^(?:[A-HJ-NPR-Z0-9]{17}|[A-Z0-9]{2,10}-?[0-9]{4,10})$/i,
        formatHint: "a 17-character VIN or a frame number like ABC123-1234567"
      },
      plateNumber: {
        label: "Plate",
        labels: [/reg\.?\s*plate\s*(number|no\.?)?/i, /(licen[cs]e|registration)?\s*plate\s*(number|no\.?)?/i,
                 /registration\s*(mark|number|no\.?)/i],
        // Jamaican plates are short: e.g. 1234 AB, AB 1234, PP 1234, CG 1234.
        format: /^[A-Z0-9]{1,4}\s?[A-Z0-9]{1,4}$/i,
        formatHint: "a short plate such as 1234 AB"
      },
      mvid: {
        label: "MVID",
        labels: [/motor\s+vehicle\s+id(entification)?(\s*(number|no\.?))?/i, /\bMVID\b/i],
        format: /^[A-Z0-9][A-Z0-9\-]{3,24}$/i,
        formatHint: "4-25 letters or digits"
      },
      issueDate: {
        label: "Issued",
        labels: [/(certificate\s+)?issue\s*date/i, /date\s+issued/i, /date\s+of\s+issue/i, /issued(\s+on)?/i],
        isDate: true
      },
      expiryDate: {
        label: "Expires",
        labels: [/(certificate\s+)?expiry\s*date/i, /expiration\s*date/i, /date\s+of\s+expiry/i,
                 /valid\s+(until|to|through)/i, /expires(\s+on)?/i],
        isDate: true
      },
      make: { label: "Make", labels: [/^make$/i, /\bmake\b/i], format: /^[A-Z][A-Z0-9 \-]{1,24}$/i },
      model: { label: "Model", labels: [/model(\s*\/\s*mfg\.?)?(\s*type)?/i], format: /^[A-Z0-9][A-Z0-9 \-]{0,24}$/i },
      year: { label: "Year", labels: [/(model\s+)?year(\s+of\s+manufacture)?/i], format: /^(19[5-9][0-9]|20[0-9]{2})$/ }
    },

    // The MVRC's own certificate number isn't labelled on the PDF, so the
    // registration check relies on the MVID (which CGDS also uses to look it up).
    REQUIRED: {
      fitness: ["certificateNumber", "chassisNumber", "plateNumber", "expiryDate"],
      registration: ["mvid", "chassisNumber", "plateNumber", "expiryDate"]
    },

    // Other labels printed on CGDS certificates that we don't read. Listing them
    // stops the checker from mistaking the label next door for a value.
    OTHER_LABELS: [/^type\s+of\s+vehicle/i, /^body\s+type/i, /^seating/i, /^fuel/i,
      /^(un)?laden\s+weight/i, /^cc\s+rating/i, /^owner'?s/i,
      /^fee\s+paid/i, /^issuing/i, /^permitted/i, /^form\s+no/i, /^mvr\s+no/i, /^permit\s+no/i,
      /^island\s+traffic\s+authority$/i, /^yyyy/i],

    // Numbers that identify one particular certificate. If the same kind of
    // certificate is added again for the same vehicle with a different number,
    // we say it was probably replaced (renewed). Format checked only.
    CERT_IDS: ["certificateNumber", "controlNumber", "laNumber", "receiptNumber", "txnNumber"],

    // Details CGDS puts in its PDF files (seen on real certificates, Nov 2026).
    // These are EASY TO FAKE, so a match is only a soft consistency check.
    CGDS_FINGERPRINT: {
      author: /^ICT Authority$/i,
      subject: /^CGDS Certificate Service$/i,
      producer: /^OpenPDF\b/i,
      creator: /^JasperReports\b/i,
      title: {
        fitness: /^Certificate of Fitness$/i,
        registration: /^Motor Vehicle Registration Certificate$/i
      }
    },

    // Real CGDS certificates have no digital signature and no QR code (Nov 2026).
    CGDS_HAS_SIGNATURE: false,
    CGDS_HAS_QR: false,

    // ---------- Active content: a certificate must be "just a document" ----------
    // Any of these PDF names means code, attachments or actions -> the file is refused.
    // (Names can't be encrypted inside a PDF, so this raw scan also works on
    // password-protected certificates, except inside compressed object streams;
    // pdf.js checks those.)
    RISKY_PDF_NAMES: [
      { name: "JavaScript", why: "JavaScript code" },
      { name: "JS", why: "JavaScript code" },
      { name: "AA", why: "automatic actions (run when the file or a page opens)" },
      { name: "Launch", why: "an action that starts another program" },
      { name: "EmbeddedFile", why: "a hidden attached file" },
      { name: "EmbeddedFiles", why: "a hidden attached file" },
      { name: "RichMedia", why: "embedded media (Flash or video)" },
      { name: "XFA", why: "an XFA form (can contain scripts)" },
      { name: "SubmitForm", why: "an action that sends data to a website" },
      { name: "ImportData", why: "an action that imports data" },
      { name: "GoToR", why: "a link that opens another file" },
      { name: "GoToE", why: "a link into an attached file" },
      { name: "3D", why: "3D content" },
      { name: "Movie", why: "an embedded movie" },
      { name: "Sound", why: "an embedded sound" },
      { name: "Rendition", why: "an embedded media player" }
    ],
    RISKY_ANNOTATIONS: ["FileAttachment", "Screen", "Movie", "Sound", "RichMedia", "3D"]
  };
})();
