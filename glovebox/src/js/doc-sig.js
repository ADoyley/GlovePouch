/*
 * PDF digital signature checks, done entirely on the phone.
 *
 * How a signed PDF works (simplified):
 *  - The PDF has a signature dictionary with /ByteRange [a b c d] and /Contents <hex>.
 *  - ByteRange lists the two parts of the file that were signed: bytes a..a+b
 *    and c..c+d. The gap between them holds /Contents, the signature itself.
 *  - /Contents is a CMS (PKCS#7) "SignedData" blob. It contains the signer's
 *    certificate and a "messageDigest": the SHA-256 (or similar) of the signed bytes.
 *
 * What this file checks:
 *  1. Is there a signature at all?
 *  2. Does the hash of the signed bytes equal the messageDigest inside the
 *     signature? (If one byte of the signed part changes, this fails.)
 *  3. Is the signature value itself valid for the signer certificate's public key?
 *     (Checked with the browser's Web Crypto.)
 *  4. Does the signature cover the whole file? (If not, something was added after signing.)
 *
 * What it does NOT check: whether the signer certificate chains up to a trusted
 * Government of Jamaica root, or whether it has been revoked. That needs the
 * official root certificates and online revocation lookups, which a phone app
 * can't do reliably on its own. So a passing result means "intact and signed
 * by the certificate named", not "proven official".
 */
window.DGBSig = (function () {
  "use strict";

  // ---------- Small helpers ----------

  // Bytes -> a "binary string" (one character per byte) so we can search text.
  function bytesToLatin1(bytes) {
    var out = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return out;
  }

  function toHex(bytes) {
    return Array.prototype.map.call(bytes, function (b) {
      return ("0" + b.toString(16)).slice(-2);
    }).join("");
  }

  function hexToBytes(hex) {
    var clean = hex.replace(/[^0-9a-f]/gi, "");
    var out = new Uint8Array(clean.length / 2);
    for (var i = 0; i < out.length; i += 1) {
      out[i] = parseInt(clean.substr(i * 2, 2), 16);
    }
    return out;
  }

  function sameBytes(a, b) {
    if (!a || !b || a.length !== b.length) {
      return false;
    }
    for (var i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) {
        return false;
      }
    }
    return true;
  }

  // ---------- A tiny DER (ASN.1) reader ----------
  // Every DER item is: tag byte, length, then the content.
  function readNode(bytes, offset) {
    var tag = bytes[offset];
    var lenByte = bytes[offset + 1];
    var length = 0;
    var header = 2;
    if (lenByte < 0x80) {
      length = lenByte;
    } else {
      var count = lenByte & 0x7f;
      if (count === 0 || count > 4) {
        throw new Error("Unsupported DER length");
      }
      for (var i = 0; i < count; i += 1) {
        length = (length * 256) + bytes[offset + 2 + i];
      }
      header += count;
    }
    var start = offset + header;
    var end = start + length;
    if (end > bytes.length) {
      throw new Error("DER item runs past the end");
    }
    return { tag: tag, start: start, end: end, offset: offset, bytes: bytes };
  }

  // The items inside a SEQUENCE / SET / [n] container.
  function children(node) {
    var list = [];
    var pos = node.start;
    while (pos < node.end) {
      var child = readNode(node.bytes, pos);
      list.push(child);
      pos = child.end;
    }
    return list;
  }

  function content(node) {
    return node.bytes.subarray(node.start, node.end);
  }

  function whole(node) {
    return node.bytes.subarray(node.offset, node.end);
  }

  // OBJECT IDENTIFIER bytes -> "1.2.840.113549.1.7.2"
  function oid(node) {
    var b = content(node);
    var parts = [Math.floor(b[0] / 40), b[0] % 40];
    var value = 0;
    for (var i = 1; i < b.length; i += 1) {
      value = (value * 128) + (b[i] & 0x7f);
      if (!(b[i] & 0x80)) {
        parts.push(value);
        value = 0;
      }
    }
    return parts.join(".");
  }

  function asText(node) {
    var b = content(node);
    if (node.tag === 0x1e) { // BMPString (UTF-16)
      var s = "";
      for (var i = 0; i + 1 < b.length; i += 2) {
        s += String.fromCharCode((b[i] << 8) | b[i + 1]);
      }
      return s;
    }
    try {
      return new TextDecoder("utf-8").decode(b);
    } catch (e) {
      return bytesToLatin1(b);
    }
  }

  // UTCTime / GeneralizedTime -> Date
  function asDate(node) {
    var t = asText(node);
    var year;
    var rest;
    if (node.tag === 0x17) { // UTCTime YYMMDDhhmmssZ
      year = parseInt(t.substr(0, 2), 10);
      year += year < 50 ? 2000 : 1900;
      rest = t.substr(2);
    } else {
      year = parseInt(t.substr(0, 4), 10);
      rest = t.substr(4);
    }
    return new Date(Date.UTC(year, parseInt(rest.substr(0, 2), 10) - 1, parseInt(rest.substr(2, 2), 10),
      parseInt(rest.substr(4, 2), 10) || 0, parseInt(rest.substr(6, 2), 10) || 0, parseInt(rest.substr(8, 2), 10) || 0));
  }

  // X.500 name -> { CN: "...", O: "...", C: "..." }
  var NAME_OIDS = { "2.5.4.3": "CN", "2.5.4.10": "O", "2.5.4.11": "OU", "2.5.4.6": "C", "2.5.4.7": "L" };
  function asName(node) {
    var out = {};
    children(node).forEach(function (set) {
      children(set).forEach(function (pair) {
        var kids = children(pair);
        var key = NAME_OIDS[oid(kids[0])];
        if (key && !out[key]) {
          out[key] = asText(kids[1]);
        }
      });
    });
    return out;
  }

  function nameToString(name) {
    return [name.CN, name.OU, name.O, name.C].filter(Boolean).join(", ");
  }

  // ---------- Algorithm names ----------
  var HASHES = {
    "1.3.14.3.2.26": "SHA-1",
    "2.16.840.1.101.3.4.2.1": "SHA-256",
    "2.16.840.1.101.3.4.2.2": "SHA-384",
    "2.16.840.1.101.3.4.2.3": "SHA-512"
  };
  var RSA_WITH = {
    "1.2.840.113549.1.1.5": "SHA-1",
    "1.2.840.113549.1.1.11": "SHA-256",
    "1.2.840.113549.1.1.12": "SHA-384",
    "1.2.840.113549.1.1.13": "SHA-512"
  };
  var ECDSA_WITH = {
    "1.2.840.10045.4.1": "SHA-1",
    "1.2.840.10045.4.3.2": "SHA-256",
    "1.2.840.10045.4.3.3": "SHA-384",
    "1.2.840.10045.4.3.4": "SHA-512"
  };
  var CURVES = {
    "1.2.840.10045.3.1.7": { name: "P-256", size: 32 },
    "1.3.132.0.34": { name: "P-384", size: 48 },
    "1.3.132.0.35": { name: "P-521", size: 66 }
  };
  var OID_RSA = "1.2.840.113549.1.1.1";
  var OID_RSA_PSS = "1.2.840.113549.1.1.10";
  var OID_EC = "1.2.840.10045.2.1";
  var OID_SIGNED_DATA = "1.2.840.113549.1.7.2";
  var OID_MESSAGE_DIGEST = "1.2.840.113549.1.9.4";
  var OID_SIGNING_TIME = "1.2.840.113549.1.9.5";

  // ---------- Find signatures in the PDF bytes ----------
  function findSignatures(bytes) {
    var text = bytesToLatin1(bytes);
    var found = [];
    var re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
    var match;
    while ((match = re.exec(text)) !== null) {
      var range = [match[1], match[2], match[3], match[4]].map(Number);
      // Look at the dictionary around the ByteRange for /SubFilter and /Name.
      var around = text.substring(Math.max(0, match.index - 2000), Math.min(text.length, match.index + 2000));
      var sub = /\/SubFilter\s*\/([A-Za-z0-9.\-_]+)/.exec(around);
      var signerName = /\/Name\s*\(([^)]{1,200})\)/.exec(around);
      found.push({
        byteRange: range,
        subFilter: sub ? sub[1] : "",
        nameInPdf: signerName ? signerName[1] : ""
      });
    }
    return {
      signatures: found,
      // Other hints that a signature field exists, even if it is empty.
      hasSigDict: /\/Type\s*\/Sig\b/.test(text),
      hasSigFlags: /\/SigFlags\s+\d/.test(text)
    };
  }

  // ---------- Read the CMS SignedData ----------
  function parseCms(der) {
    var top = readNode(der, 0);
    var topKids = children(top);
    if (oid(topKids[0]) !== OID_SIGNED_DATA) {
      throw new Error("Not a CMS SignedData signature");
    }
    var signedData = children(topKids[1])[0];
    var sdKids = children(signedData);
    // version, digestAlgorithms, encapContentInfo, [0] certificates?, [1] crls?, signerInfos
    var certs = [];
    var signerInfos = null;
    sdKids.slice(3).forEach(function (node) {
      if (node.tag === 0xa0) {
        certs = children(node).filter(function (c) { return c.tag === 0x30; });
      } else if (node.tag === 0x31) {
        signerInfos = node;
      }
    });
    if (!signerInfos) {
      throw new Error("No signer information");
    }
    var si = children(signerInfos)[0];
    var siKids = children(si);
    var idx = 1;
    var sid = siKids[idx++];
    var digestAlg = HASHES[oid(children(siKids[idx++])[0])];
    var signedAttrs = null;
    if (siKids[idx].tag === 0xa0) {
      signedAttrs = siKids[idx++];
    }
    var sigAlgNode = siKids[idx++];
    var sigAlg = oid(children(sigAlgNode)[0]);
    var signature = content(siKids[idx++]);

    var messageDigest = null;
    var signingTime = null;
    if (signedAttrs) {
      children(signedAttrs).forEach(function (attr) {
        var kids = children(attr);
        var type = oid(kids[0]);
        var value = children(kids[1])[0];
        if (type === OID_MESSAGE_DIGEST) {
          messageDigest = content(value);
        } else if (type === OID_SIGNING_TIME) {
          signingTime = asDate(value);
        }
      });
    }

    // Find the signer's certificate by serial number (issuerAndSerialNumber).
    var signerCert = null;
    if (sid.tag === 0x30) {
      var serial = content(children(sid)[1]);
      certs.forEach(function (cert) {
        if (!signerCert && sameBytes(content(parseCert(cert).serialNode), serial)) {
          signerCert = cert;
        }
      });
    }
    if (!signerCert && certs.length) {
      signerCert = certs[0];
    }

    return {
      digestAlg: digestAlg,
      signedAttrs: signedAttrs,
      sigAlg: sigAlg,
      signature: signature,
      messageDigest: messageDigest,
      signingTime: signingTime,
      signerCert: signerCert,
      certCount: certs.length
    };
  }

  function parseCert(certNode) {
    var tbs = children(certNode)[0];
    var kids = children(tbs);
    var i = 0;
    if (kids[0].tag === 0xa0) {
      i = 1; // optional version
    }
    var validity = children(kids[i + 3]);
    var spki = kids[i + 5];
    var spkiAlg = children(children(spki)[0]);
    return {
      serialNode: kids[i],
      issuer: asName(kids[i + 2]),
      issuerDer: whole(kids[i + 2]),
      notBefore: asDate(validity[0]),
      notAfter: asDate(validity[1]),
      subject: asName(kids[i + 4]),
      subjectDer: whole(kids[i + 4]),
      spki: whole(spki),
      keyType: oid(spkiAlg[0]),
      curve: spkiAlg[1] && spkiAlg[1].tag === 0x06 ? oid(spkiAlg[1]) : ""
    };
  }

  // ECDSA signatures in CMS are DER SEQUENCE { r, s }; Web Crypto wants r||s.
  function ecdsaDerToRaw(der, size) {
    var parts = children(readNode(der, 0)).map(content);
    var out = new Uint8Array(size * 2);
    parts.forEach(function (num, n) {
      var trimmed = num;
      while (trimmed.length > size && trimmed[0] === 0) {
        trimmed = trimmed.subarray(1);
      }
      out.set(trimmed, (n + 1) * size - trimmed.length);
    });
    return out;
  }

  // ---------- The full check for one signature ----------
  // Returns a plain object the UI turns into checklist rows.
  async function verifyOne(bytes, sig) {
    var r = sig.byteRange;
    var result = {
      subFilter: sig.subFilter,
      coversWholeFile: (r[0] === 0 && r[2] + r[3] === bytes.length),
      digestMatches: false,
      signatureValid: null, // null = could not check
      signer: "",
      issuer: "",
      selfSigned: false,
      certValidAtSigning: null,
      signingTime: null,
      signerFingerprint: "",
      problem: ""
    };

    if (r[0] + r[1] > r[2] || r[2] + r[3] > bytes.length) {
      result.problem = "The signature's byte range doesn't fit this file.";
      return result;
    }

    // The signed bytes are the two ranges joined together.
    var signed = new Uint8Array(r[1] + r[3]);
    signed.set(bytes.subarray(r[0], r[0] + r[1]), 0);
    signed.set(bytes.subarray(r[2], r[2] + r[3]), r[1]);

    // The gap holds "<hex...>" (padded with zeros at the end).
    var gap = bytesToLatin1(bytes.subarray(r[0] + r[1], r[2]));
    var hexMatch = /<([0-9a-fA-F\s]+)>/.exec(gap);
    if (!hexMatch) {
      result.problem = "The signature contents couldn't be read.";
      return result;
    }
    var der = hexToBytes(hexMatch[1]);
    // Cut off the zero padding: the first DER item says how long it really is.
    der = der.subarray(0, readNode(der, 0).end);

    var cms;
    try {
      cms = parseCms(der);
    } catch (error) {
      result.problem = "The signature is in a format this app can't read (" + error.message + ").";
      return result;
    }

    if (!cms.digestAlg) {
      result.problem = "The signature uses a hash this app doesn't know.";
      return result;
    }

    // Check 2: hash of the signed bytes vs messageDigest.
    var digest = new Uint8Array(await crypto.subtle.digest(cms.digestAlg, signed));
    result.digestAlg = cms.digestAlg;
    result.digestMatches = cms.messageDigest ? sameBytes(digest, cms.messageDigest) : false;
    result.signingTime = cms.signingTime ? cms.signingTime.toISOString() : null;

    if (!cms.signerCert) {
      result.problem = "The signature has no signer certificate inside it.";
      return result;
    }

    var cert = parseCert(cms.signerCert);
    result.signer = nameToString(cert.subject) || "(no name)";
    result.signerCommonName = cert.subject.CN || cert.subject.O || "";
    result.issuer = nameToString(cert.issuer);
    result.selfSigned = sameBytes(cert.issuerDer, cert.subjectDer);
    result.certNotBefore = cert.notBefore.toISOString();
    result.certNotAfter = cert.notAfter.toISOString();
    result.signerFingerprint = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", whole(cms.signerCert))));
    var when = cms.signingTime || new Date();
    result.certValidAtSigning = when >= cert.notBefore && when <= cert.notAfter;

    // Check 3: the signature value. With signed attributes, the signature is over
    // the attributes (re-tagged as a SET); without them, over the content itself.
    var dataToVerify;
    if (cms.signedAttrs) {
      dataToVerify = new Uint8Array(whole(cms.signedAttrs));
      dataToVerify[0] = 0x31;
    } else {
      dataToVerify = signed;
      result.digestMatches = true; // nothing separate to compare; the signature covers it
    }

    try {
      if (cert.keyType === OID_RSA && cms.sigAlg !== OID_RSA_PSS) {
        var rsaHash = RSA_WITH[cms.sigAlg] || cms.digestAlg;
        var rsaKey = await crypto.subtle.importKey("spki", cert.spki,
          { name: "RSASSA-PKCS1-v1_5", hash: rsaHash }, false, ["verify"]);
        result.signatureValid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", rsaKey, cms.signature, dataToVerify);
      } else if (cert.keyType === OID_EC && CURVES[cert.curve]) {
        var curve = CURVES[cert.curve];
        var ecKey = await crypto.subtle.importKey("spki", cert.spki,
          { name: "ECDSA", namedCurve: curve.name }, false, ["verify"]);
        result.signatureValid = await crypto.subtle.verify(
          { name: "ECDSA", hash: ECDSA_WITH[cms.sigAlg] || cms.digestAlg }, ecKey,
          ecdsaDerToRaw(cms.signature, curve.size), dataToVerify);
      } else {
        result.problem = "The signature uses a key type this app can't check (RSA-PSS or similar).";
      }
    } catch (error) {
      result.signatureValid = null;
      result.problem = "The signature couldn't be checked on this device (" + error.message + ").";
    }

    return result;
  }

  async function check(bytes) {
    var scan = findSignatures(bytes);
    var results = [];
    for (var i = 0; i < scan.signatures.length; i += 1) {
      try {
        results.push(await verifyOne(bytes, scan.signatures[i]));
      } catch (error) {
        results.push({ problem: "The signature couldn't be read (" + error.message + ").", digestMatches: false, signatureValid: null });
      }
    }
    return {
      present: scan.signatures.length > 0,
      emptyField: scan.signatures.length === 0 && (scan.hasSigDict || scan.hasSigFlags),
      results: results
    };
  }

  return { check: check, toHex: toHex, bytesToLatin1: bytesToLatin1 };
})();
