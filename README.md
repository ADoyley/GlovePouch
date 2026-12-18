# The Digital Glove Box

A Progressive Web App for Jamaican drivers to keep a Certificate of Fitness and a Certificate of Registration (eMVRC) organised on their phone.

This is an early build. The dashboard still uses clearly labelled sample placeholder data, and documents are not encrypted yet.

## Folder layout

```
glovebox/
  index.html              Lock screen (app start)
  manifest.json           PWA manifest
  sw.js                   Service worker (small app shell + big libraries cached on first use)
  README.md
  src/pages/              The other screens
    intro.html
    profile.html
    documents.html
    dashboard.html        Dashboard, including the slide-out Settings drawer (pamphlet folds)
    terms.html            Draft Terms & Conditions and Privacy Notice
  src/css/
    base.css              Shared colours, typography, and the gold button
    lock.css              Lock-screen wallet only
    intro.css, profile.css, documents.css, dashboard.css
    settings.css          Settings drawer; terms.css for the terms page
    navbar.css            Navigation (bottom bar / side rail / top bar) and the "Coming soon" toast
    layout.css            Phone-sideways and desktop page layouts (load last)
  src/js/
    theme.js              Applies saved accent/leather/text size on every page (load first)
    doc-order.js          The one document order used everywhere (registration, fitness, insurance, licence)
    storage.js            Helpers for the dgb_ localStorage keys (non-sensitive flags/settings)
    secure-store.js       Encrypted vault: saved files + details (IndexedDB + AES-GCM)
    loader.js             Lazy loading: DGBLoad.use("viewer") etc. fetches a part the first time it's needed
    pdf-loader.js         Loads pdf.js on demand; draws PDF pages (one shared worker, memory caps)
    vehicle-check.js      Compares the fitness and registration (same vehicle?)
    doc-viewer.js         Full-screen hand-over viewer (css: doc-viewer.css)
    landscape.js          Phones: viewer sideways + full screen (orientation lock, or CSS-rotated stage)
    device-lock.js        Device unlock: the light, everyday part (on/off, mode, messages)
    device-lock-core.js   Device unlock: the passkey (WebAuthn, PRF) code, loaded on first use
    lock-guard.js         In the <head> of every page but index: redirects when locked, auto-lock,
                          return to start when you leave the app (always on) + privacy cover
    lock-screen.js        Lock screen: Get started / Unlock / Reset glove box
    doc-rules.js, doc-sig.js, doc-check.js   Document checks (see below)
    settings.js           Settings drawer + pamphlet fold animation (loaded when Settings first opens)
    navbar.js             Builds the navigation bar (dashboard, documents and terms)
    layout.js             Tells the page which layout is showing; keeps your place on rotation
    register-sw.js        Registers sw.js (used on every page)
    profile.js, documents.js, dashboard.js
    vendor/               pdf.js and jsQR (jQuery stays on the CDN)
  src/assets/icons/       App icons: icon.svg (source) -> icon-192/512.png, icon-maskable.svg -> icon-maskable-512.png, apple-touch-icon.png, favicon.svg/.png
  src/assets/images/      Images used by the app (none yet)
  docs/previews/          Screenshot previews of each screen
```

## How to run it

The app uses `localStorage` and a service worker, so it needs to be opened over **http**, not as a `file://` page.

**VS Code Live Server**

1. Open the `glovebox` folder in VS Code (the folder that contains `index.html`).
2. Install the [Live Server](https://marketplace.visualstudio.com/items?itemName=ritwickdey.LiveServer) extension if you don't have it.
3. Right-click `index.html` and choose **Open with Live Server**.

**Python (any folder)**

From the `glovebox` folder:

```bash
python3 -m http.server 8000
```

Then visit http://127.0.0.1:8000/ in your browser.

If you start the server in a parent folder, open http://127.0.0.1:8000/glovebox/ instead so the paths in the service worker and manifest still resolve.

jQuery 3.7.1 is loaded from the official CDN (`https://code.jquery.com`), so the profile, documents, and dashboard screens need a network connection the first time they load.

## Settings animation

The Settings drawer slides in and its front cover swings open. Each section
(Profile, Customization, App settings, About) then unfolds in three pamphlet
folds (about 800ms in total; the cover swing is also 800ms), and folds shut again in reverse. Only one section is open at a time.
The drawer arrives in 540ms with a gentle glide (`cubic-bezier(.22, 1, .36, 1)`) and leaves a bit
quicker (340ms). These live as `--slide-in-ms` / `--slide-out-ms` in `base.css` and as `SLIDE_IN_MS` /
`SLIDE_OUT_MS` at the top of `src/js/settings.js`; the other timings are there and in `src/css/settings.css`.
Keep them in step. With "reduce motion" switched on in the phone's settings,
everything simply shows and hides.

After changing any cached file, bump `CACHE_NAME` in `sw.js` (now `dgb-shell-v18`).

## Navigation bar

`src/js/navbar.js` adds the navigation (Home, Documents, Share, Settings) to any page
whose `<body>` has a `data-nav` attribute and that links `navbar.css` and jQuery.
It is used on the dashboard (`data-nav="home"`), documents (`data-nav="documents"`)
and terms page (`data-nav="terms"`), not on the lock screen or onboarding screens.
Share shows a "Coming soon" message for now. There is one menu in the page; CSS
moves it depending on the layout (below), so nothing is rebuilt when you rotate.
The menu slides in from its edge (up from the bottom, or in from the side when the phone is
sideways) over 540ms, with the tabs following one after another (60ms apart). It plays the first
time the menu appears in a visit, when you rotate the phone, and when the side rail moves to the
other side; not on every tab change, and not in the desktop top bar. Reduce motion turns it off.

## Layouts (phone upright, phone sideways, desktop)

| Layout | When | Menu | Pages |
| --- | --- | --- | --- |
| Phone upright | default (no media query) | bar along the bottom | one column, as before |
| Phone sideways | `(orientation: landscape) and (max-height: 500px)` | rail down the right edge (or left) | spread out: lock screen in two halves, dashboard in two columns, intro cards two across |
| Desktop | `(min-width: 1024px) and (min-height: 501px)` | top bar: app name left, tabs right | wider pages; dashboard in three columns |

- **Tablets:** held upright (e.g. 768 x 1024) they use the phone-upright layout, with
  the bottom bar where your thumbs are; turned sideways at 1024px or wider they get
  the desktop layout. A sideways phone is caught first by the 500px height limit.
- **Navigation side:** Settings > Customization > *Navigation side* (Right hand / Left
  hand) moves the sideways rail, and the zoom tools in the hand-over viewer, to that
  edge. Saved as `dgb_navSide`; `theme.js` applies it to `<html data-nav-side>` before
  the page draws, so the rail never jumps across.
- **Settings drawer:** sideways it slides out from beside the rail (never over it), from
  the rail's side; on desktop it is a 440px panel from the right, under the top bar.
  While it is open the menu stays usable: Settings closes it, Home just closes it.
- **Desktop dashboard extras:** *Upcoming expiries* (your real certificates' dates),
  *Your glove box* (what's saved on this device) and *Recent activity* (when you added
  things). Insurance and licence remain clearly labelled samples. *Upcoming expiries*
  also shows sideways; upright phones keep the original layout.
- **Rotation:** `layout.js` sets `<html data-layout="portrait|landscape|desktop">`,
  remembers which part of the page you were looking at, scrolls back to it after the
  layout changes, and fires a `dgb:layoutchange` event. Open drawers, sections and the
  viewer stay open; the viewer keeps the same document and redraws it sharp.
- **Safe areas:** the rail, bar and pages pad for notches and rounded corners with
  `env(safe-area-inset-*)` on whichever side the phone is turned.
- All tap targets are at least 44 x 44px in every layout.

Tip while developing: the service worker serves cached files first, so after an
edit you may see the old version. In Chrome DevTools > Application > Service workers,
tick "Update on reload" (or "Bypass for network").

## Document checks (documents screen)

When a file is picked under "It's already on my phone", the app checks it on the
phone before saving anything. Nothing is uploaded.

| File | What it does |
|---|---|
| `src/js/doc-rules.js` | The labels, formats, size limit, official websites, CGDS "made by" details and the list of risky PDF features. **Edit this** to tune the checks. |
| `src/js/doc-sig.js` | Reads a PDF's digital signature (if any) and checks it with Web Crypto. |
| `src/js/doc-check.js` | Runs all the checks and builds the results checklist. |
| `src/js/vehicle-check.js` | Compares the two certificates: chassis (main check), plate, engine no., make, year, colour. |
| `src/js/vendor/` | pdf.js 4.10.38 (reads PDF text, draws pages) and jsQR 1.4.0. See its README. |

Checks, in order:

1. **File** - real type from the first bytes (PDF, JPEG, PNG), 10 MB limit, SHA-256 fingerprint, same file as already saved.
2. **Hidden code** - the file is refused ("Can't use this file: it contains hidden code") if it has
   JavaScript, open/page actions (`/AA`, `/OpenAction` scripts), launch/submit/import actions, links into other
   files (`/GoToR`, `/GoToE`), attached files, rich media/Flash/3D/movies/sounds or XFA forms. pdf.js is asked
   too (scripts, attachments, form scripts, bookmarks, annotations). Links to non-`.gov.jm` websites are a warning.
   A plain digital-signature box is *not* hidden code: pdf.js 4.x's `hasJSActions()` answers "yes" for every
   signed PDF (signature fields have no `actions` entry), so that one case is excused and each signature box is
   checked for scripts on its page instead (hidden ones too). Regression suite: `glovebox-tools/doc-check-suite.mjs`.
   Pictures are re-drawn through a canvas before saving, which strips location data and anything hidden inside.
3. **Edited after it was issued?** - amber if the PDF has more than one saved version (`%%EOF`) or a
   "modified" date different from its "created" date.
4. **Which certificate** and **"made by"** - CGDS PDFs carry Author "ICT Authority", Subject "CGDS Certificate
   Service", Producer OpenPDF, Creator JasperReports. Different values are amber. These are easy to fake, so this
   only catches obvious copies.
5. **Details** - certificate no., Ctrl no. (fitness), LA / RCPT / TXN no. (registration), MVID, chassis, plate,
   engine no., make, model, year, colour, dates. Only the **format** of the numbers is checked; only ITA/TAJ can
   confirm them (use "Verify on official site").
6. **Same vehicle** - fitness + registration are treated as one vehicle. A mismatch warns before saving
   ("Save anyway" / "Choose a different file"). A new certificate for the same vehicle with a different number
   shows "Looks like a replacement certificate".
7. **Signature / QR** - CGDS certificates currently have neither, so these show as neutral info. Signed PDFs
   and QR codes from other sources are still checked.

The signature check can't confirm the signing certificate belongs to the government
(no root/revocation check on the phone). Add a signer fingerprint to
`TRUSTED_SIGNER_FINGERPRINTS` in `doc-rules.js` if one is ever published.
Unsigned PDFs (like CGDS ones) can't prove they weren't changed byte-for-byte; the
official CGDS portal is the only place that can confirm a certificate.

## Encrypted storage

Saved documents live in `src/js/secure-store.js`:

- The **file itself** and the **details read from it** are encrypted with AES-GCM (256-bit) using Web Crypto,
  and stored in IndexedDB (`dgb-vault`). Each save uses a new random IV.
- The key is a **non-extractable** CryptoKey kept in IndexedDB: scripts can use it, but can't read it out.
- The SHA-256 of the file is stored (encrypted) and checked every time the document is opened. If it can't
  be decrypted or the fingerprint doesn't match, the dashboard shows a red tamper warning.
- localStorage only keeps flags such as "a fitness certificate was added". Older versions' details are moved
  into the vault automatically.
- The dashboard's "Vehicle check" banner and the card overlay (which draws the saved PDF or picture) read the vault.
- Settings > About > Clear all my data also deletes the vault. The app asks the browser to keep its storage (`navigator.storage.persist()`).

**Honest limits:** the documents are encrypted at rest in the browser, so they can't be found and read or
quietly edited by browsing the phone's files. Without Device unlock, **anyone who can open the app on the
phone can view them**. Encryption also doesn't stop someone deleting the app's data.

## Document order

Everywhere documents appear they follow one list, `DGB_DOCS.ORDER` in `src/js/doc-order.js`:

1. **Motor Vehicle Registration** (MVRC / eMVRC)
2. **Certificate of Fitness**
3. **Insurance** (sample for now)
4. **Driver's licence** (sample for now)

That covers the dashboard cards (one per row, full width, sliding in one after another in
that order), the
desktop panels, the Vehicle check (registration line, column and button first), the documents
page ("Which would you like to start with?" and the one-at-a-time flow), the documents page
match table, and the hand-over viewer's tabs and swipe order. "Show documents" starts on the
first document you have added. The vault's slot list (`secure-store.js`) and the guard's "is
anything saved" checks read the same list. Exception: *Upcoming expiries* stays soonest-first
(ties follow the order), because that list is about what's due next. To change the order, edit
`doc-order.js` and the order of the four sleeves in `dashboard.html` (their `--i` sets the
entrance stagger).

## Dashboard cards and status banner

**Cards:** one per row at full width, in the document order: Registration, Fitness, Insurance,
Licence. Each cream slip sits in a clear plastic sleeve on the navy leather; inside, the details
run two (or more) across. They slide in one after another (`--i` on each sleeve, 0.12 s apart;
none with Reduce motion). Phone sideways: greeting and expiries on the left, the cards stacked on
the right. Desktop keeps three columns (status + expiries | cards | at a glance), with the cards
stacked in the middle at a readable width (max 640px).

**Status banner** (the Vehicle check: "Both documents match this vehicle", "don't match",
"couldn't be unlocked", "isn't complete", "Add your certificates"):

- Shows for **30 seconds at most**, then glides away (height and fade, 0.7 s) so the cards slide
  up and only "Hello, … / Your vehicle documents" stays at the top. **Hide** closes it at once.
- The timer pauses while a finger/mouse or keyboard focus is on it, then gives at least 5 more
  seconds to finish reading.
- Shown again on the **next visit** (opening the app from the start screen, or a new tab) or when
  its **status changes** (a different result, or a certificate becoming Expiring soon / Expired).
  Drawing the same status again (Home and Documents, a reload) doesn't bring it back. Kept as
  `dgb_statusSeen` in sessionStorage; the start screen clears it.
- **Serious problems stay visible** after it has gone:
  - certificates don't match: a red chip under the greeting ("Your certificates don't match"),
    and a "Doesn't match your …" note on both cards;
  - a certificate couldn't be unlocked (it may have been changed): the chip, and the card's
    "Couldn't unlock" check and "Locked, add it again" line;
  - a certificate has expired: the chip ("Registration has expired") and the card's red Expired badge.
  Tapping the chip brings the banner back (focus moves to its Hide button).
- Reduce motion: no glide, it just disappears.

Tests: `glovebox-tools/cdp-status.mjs --expect pass` (matching documents) and `--expect fail`
(after saving `cgdslike-mvrc-other-car.pdf`); `--real-timing` also checks the real 30 s limit.

## Showing documents (hand-over viewer)

Three taps: unlock (face / fingerprint / PIN), tap a certificate tile, hand the phone over.

- Tapping a real certificate tile opens the **actual saved file** full screen (`doc-viewer.js`): every PDF page
  drawn with pdf.js on a white background, scroll between pages, zoom with + / - or pinch; pictures shown as saved.
- The other documents are tabs in the same viewer (swipe sideways), in the document order above.
  Insurance and licence are "coming soon" placeholders, never real.
- **Where things sit:** the press-and-hold hint and the big **Close** stay at the top (out of easy
  reach on purpose). The document switcher is at the **bottom**, in thumb reach:
  - phone upright: the tabs, then zoom / Details underneath, as one bottom dock above the phone's
    safe area (the app's nav bar is hidden while the viewer is open, so there's no second bar);
  - phone sideways: the tabs run under the document, and zoom / Details stay in the slim column on
    the thumb side (right, or left with Left hand);
  - desktop: the tabs move back to the top bar beside Close (more natural with a mouse) and zoom /
    Details sit along the bottom.
- A small "Unchanged since you added it" badge shows the vault's fingerprint check passed (red warning if not).
- Extracted details only behind the small "Details" toggle.
- While it's open the rest of the app is out of reach: no nav bar or settings, Back stays in the viewer.
  Leaving needs the owner: the phone's lock if Device unlock is on, otherwise **press and hold Close**.
- The screen is kept awake while viewing (Screen Wake Lock, where supported).
- Sample tiles (and certificates not added yet) still open the sample card overlay.
- **Phones: opens sideways and full screen** (v18, below).

## Viewer in landscape (v18)

"Show the officer" uses the whole phone, sideways. `src/js/landscape.js` (loaded with the dashboard, about
7 KB) does it; `doc-viewer.js` calls it when it opens and closes.

- **Android / Chrome (and the installed app):** the tap on a certificate tile is the user gesture the
  browser needs, so `dashboard.js` calls `DGBLandscape.enter()` right inside the tap. That calls
  `document.documentElement.requestFullscreen({ navigationUI: "hide" })` and then
  `screen.orientation.lock("landscape")`. Both are feature-checked and wrapped in try/catch, so a "no" never
  breaks anything. The phone turns the screen, and the viewer uses its normal phone-sideways layout:
  - Close at the top;
  - tabs under the document;
  - zoom and Details in the thumb-side column.
- **iPhone / iPad Safari, or anywhere the lock fails** (lock refused, not supported, full screen denied):
  while a phone is held upright, the viewer gets the class `hv--rotated` (`doc-viewer.css`). It turns 90
  degrees and becomes `100dvh` wide × `100vw` tall, so the document fills the screen sideways.
  - Turn the phone to the left (top of the phone to the left) to read it.
  - Inside it uses the same layout as a phone held sideways, and the safe-area insets are mapped to the
    turned edges.
  - If the person really turns the phone, the rotation comes off and the real landscape layout takes over.
    Turn it upright again and the rotated stage returns.
  - "Phone" means a touch screen whose short side is 600 px or less, so tablets are left as they are.
- **Pages redraw to fit** after every change. Rotation, resize and the stage switching on or off all fire
  `dgb:stagechange` / `resize`, and the viewer redraws at the new width. Pinch, + / − and the page number
  keep working when rotated. The page number now measures positions inside the scroller, not on screen.
- **Closing** (press and hold Close, or the phone's lock): `screen.orientation.unlock()`, `exitFullscreen()`
  if active, rotation removed, back to the normal upright app. A press-and-hold close also ignores the one
  leftover tap the phone sends when the finger lifts; before, that tap could land on the card underneath
  and open the viewer again.
- **Back gesture out of full screen** (`fullscreenchange`): landscape ends cleanly (orientation unlocked,
  no rotation). The viewer stays open, upright, because leaving it still needs the owner.
- **Never "leaving the app":** turning, full screen on/off and resizes call
  `DGBAway.expect("screen")`, and `lock-guard.js` also listens for `fullscreenchange`, `resize`,
  `orientationchange` and `screen.orientation` change itself. This flag is narrower than the file
  picker's on purpose:
  - it only excuses the brief *blur* some phones send during the change (no cover, no kick to start);
  - really switching apps (the page becomes hidden) still returns to start, even right after a rotation.
- **Desktop: no change** (no full screen, no rotation).

**Honest limits:**
- Android may show its own "Swipe down to exit full screen" hint.
- Samsung Internet is Chromium-based and should behave like Chrome, but it wasn't tested on a real phone.
  If it (or any browser, window mode or setting) refuses full screen or the lock, you get the CSS-rotated
  stage instead.
- If the phone's lock prompt (Device unlock) takes the page out of full screen while you're closing, the
  viewer just goes upright.
- On iPhone, scrolling inside the rotated stage follows the turned page, so swiping along the phone's long
  side moves between documents. Safari's own bars can still appear at the edges.
- Some browsers (in-app browsers, Firefox on Android) may do neither, which means the rotated stage.

Test: `glovebox-tools/cdp-landscape.mjs` covers:
- an Android phone where the lock works: full screen with `navigationUI: "hide"`, `lock("landscape")`,
  pages redrawn wider, layout, pinch, Back out of full screen, Close unlocks, no false kick to start;
- Android with both refused: the rotated stage;
- iPhone:
  - the rotated stage fills the screen;
  - the tabs, Close and zoom are tappable;
  - tab switching, zoom and pinch work, and the page number is right;
  - really turning the phone works;
  - Close restores the normal app;
  - really leaving still returns to start;
- desktop unchanged.

It opens its own tab and closes it at the end. Once headless Chrome has really been in full screen, it
stops sending emulated touches to that tab.

## Device unlock (this phone's own lock)

**On by default.** A passkey has to be made on the phone, so it can't simply be "on" from the start;
instead it's part of first-time setup and pre-selected:

1. **First-time setup** (`profile.html`, step 2, after name and age): "Protect your glove box".
   *Use this phone's lock* (Recommended) is already selected, so one tap on **Set up Device
   unlock** asks the phone. *Not now* turns the button into Continue.
   - **No fingerprint / face / PIN available** (no platform authenticator, or not https): that option is
     greyed out with the reason, *Not now* is selected, and the page says plainly that the app still
     covers your documents and goes back to the start screen when you leave it. Continue goes on.
   - **Cancelled or failed:** "Device unlock wasn't set up" with the phone's reason, the same
     explanation, **Try again** and **Continue without it**. Nobody is stuck on this step.
   - No PRF on the phone: it's set up as the app gate (below), and the step says so.
2. **People who set up before v16** with it off get a one-time dashboard prompt, "Protect your glove
   box", with **Turn on Device unlock** and **Not now** (Escape = Not now). Shown only if the phone can
   do it.
3. The documents page still offers "Protect it" after a document is saved, if it's off.
4. **Settings > App settings > Device unlock** (marked Recommended) can still turn it off, or on again.
   It can be turned on before any document is saved.

The answer is kept in `dgb_unlockAsked` (`done`, `declined`, `off` from the Settings switch,
`unavailable`), so nobody is asked twice; "unavailable" doesn't count, so the prompt can appear later on a
phone/page that supports it. Once on, the lock screen button becomes **Unlock**.

- Uses a **key made on this phone** by its built-in authenticator (WebAuthn, v17:
  `authenticatorAttachment: "platform"`, `residentKey: "discouraged"`, `requireResidentKey: false`,
  `userVerification: "required"`, `hints: ["client-device"]`). Unlocking asks for that one key by id
  (`allowCredentials` with `transports: ["internal"]`). The app never sees a pattern, PIN, fingerprint or face.
  Wording in setup and Settings: "Uses this phone's own lock (pattern, PIN, fingerprint or face). The key never
  leaves this phone." (See "Device unlock v17" below.)
- **Key-level lock (PRF):** if the passkey supports the WebAuthn PRF extension, its secret (released only after
  verification) is turned into a key (HKDF) that wraps the vault's data key (AES-GCM). At rest only the wrapped
  key is stored, so the documents can't be decrypted until you unlock. While unlocked, a non-extractable copy of
  the data key works only for this session and is deleted when the app locks.
- **App gate (no PRF):** the app won't open without verification, but the documents stay encrypted with the
  phone's app key. Settings says which one you have.
- **No server:** the challenge is made on the phone and the answer is checked on the phone (credential id,
  challenge, origin, RP ID hash, user-verified flag, signature with the public key saved at setup). That proves
  the person at the phone just passed the phone's lock. It isn't an online login.
- **Auto-lock:** after 5 minutes in the background or unused, and whenever the app is closed (sessionStorage).
  Private pages (dashboard, documents, profile, intro) redirect to the lock screen when locked. Once a
  document is saved, leaving the app locks straight away (below); the 5-minute timer covers first-time
  setup before a document is saved and long expected interruptions (e.g. ages in the file picker).
- **Lost the passkey?** "Can't unlock? Reset glove box" on the lock screen deletes everything. There is no
  backdoor. Turning Device unlock off needs one more verification.
- **Secure page needed:** WebAuthn only works on https or `http://localhost`. VS Code Live Server on
  `localhost` works on the computer. On a phone, use an https host (e.g. Cloudflare Pages or GitHub Pages);
  a LAN address like `http://192.168.x.x` won't offer Device unlock.
- **Support caveats:** PRF needs a recent browser and passkey provider (Chrome on Android with Google Password
  Manager; Safari on iOS/macOS 18+ with iCloud Keychain). Older iOS, some password managers, and some in-app
  browsers fall back to the app gate. iOS home-screen apps (standalone PWAs) may keep their session when
  switched away, so the 5-minute background lock still applies, and iOS may clear the site's storage if the
  app isn't used for a long time.

## Device unlock v17: a key bound to this phone

**Why:** v16 made a *discoverable passkey* (`residentKey: "preferred"`). On Android, Chrome hands those to
Credential Manager, so people saw Google Password Manager / Samsung Pass screens, and the passkey could be
synced to their account. That felt like a password manager, not the phone's lock.

**What changed (Chrome on Android, from what Chromium's code and Google's docs show):**
- A **non-discoverable** key (`residentKey: "discouraged"`) is made by Google Play Services' own FIDO
  authenticator on the phone, not by a password manager, and Google says such keys stay on the device (not
  synced). On Android 14+ Chrome sends these requests straight to Play Services, skipping the provider picker.
- Unlock passes the saved key id in `allowCredentials`, so Chrome goes straight to that key on this phone.
- `hints: ["client-device"]` (Chrome 128+) also says "use this phone, not a security key or another phone".
  Older browsers ignore it.
- The app also asks for `credProps` and saves `v: 2`, `discoverable` and `synced` (the backup-eligible flag)
  with the key.

**The balance chosen (PRF):** the app still asks for the PRF extension. Chrome passes it to Play Services, but
whether the on-device store returns a PRF secret isn't documented. So:
- If it comes back, the documents are locked with a key from the phone's lock (`prf` mode).
- If not, setup still succeeds as the app gate (`gate`), with no error, and Settings says which one you have.
Keeping the key on this phone matters more than PRF here, so a missing PRF never blocks setup.

**iPhone / iPad:** Safari keeps platform keys in iCloud Keychain whatever the options say, so the key syncs
with your Apple account. Device unlock works as before, and the wording there says so honestly ("Apple keeps
the key in your iCloud Keychain"). No update is offered there, because it would change nothing.

**Moving older setups over (migration):**
- Anyone with Device unlock from before v17 (no `v: 2`), not on Apple, gets a **quiet, one-time card** on
  the dashboard: "Update Device unlock to use this phone's lock", **Update** / **Not now**. It sits above the
  tab bar with no dimmed page and doesn't take focus. The answer is kept in `dgb_unlockUpgradeAsked`.
- Settings shows **Update to this phone's lock** for as long as the old key is in use.
- **Nobody is locked out:**
  1. Update runs while the app is already unlocked.
  2. It makes the new key first.
  3. Then it re-wraps the vault key in one IndexedDB transaction:
     - new PRF key: `enablePrfKey` from the current session key;
     - no PRF: back to the phone's app key with `disablePrfKey`.
  4. Only then does it save the new config.
  If anything fails or is cancelled, the old config and old key still work ("Device unlock still works as
  before"). The documents themselves are never re-encrypted, only the key that wraps them.
- Afterwards the app asks the browser to forget the old passkey
  (`PublicKeyCredential.signalUnknownCredential`, Chrome 132+, best effort). If the provider ignores it, the
  old entry may stay in Google Password Manager / Samsung Pass, where you can delete it. It no longer opens
  anything.

**Honest limits (what Android may still show):**
- Android may still show a Google Play Services sheet ("Verify it's you" / "Use your screen lock") around
  the fingerprint or pattern prompt. That's the system's own screen-lock check, not a password manager, but
  the web can't style or remove it.
- Samsung Internet and other browsers may still route to Samsung Pass or another provider. Chrome is the
  tested path.
- Some phones won't give PRF on this key, so you get the app gate (still the phone's lock, but the documents
  stay encrypted with the app key).

**Can a web app use the phone's real unlock directly?** No. HTML, JavaScript and jQuery can't call Android's
BiometricPrompt or the iOS LocalAuthentication API. A web page only reaches the phone's lock through
WebAuthn (passkeys), which is what this uses. A key bound to the device is the closest a web app can get.
**Future option, a native wrapper:**
- Wrap the same HTML/CSS/jQuery app with **Capacitor**, which turns it into a real Android/iOS app.
- Add a biometric plugin (BiometricPrompt / LocalAuthentication). The phone's own fingerprint, face, PIN or
  pattern sheet then appears, with no passkey screens.
- Keep the vault key in the Android Keystore / iOS Keychain, unlocked by that prompt.
- Cost: store accounts, app reviews and separate builds.

Tests: `glovebox-tools/cdp-setup.mjs` checks the exact `create()` / `get()` options (through
`webauthn-recorder.js`) and that the virtual authenticator holds a non-resident key.
`cdp-upgrade.mjs --prf` / `--no-prf` covers:
- an older discoverable setup with a saved document gets the quiet card;
- Update: a new non-resident v2 key, documents still open, unlock asks only for the new key;
- a cancelled update keeps the old key working;
- Not now is one-time;
- no card on an iPhone, and the iCloud note;
- the Settings button;
- PRF missing on the new key falls back to the app gate without losing documents.

## Leaving the app (return to start)

**Always on**; there's no switch for it. (`lock-guard.js` deletes a `dgb_returnToStart` value left by
older versions.)
`src/js/lock-guard.js` handles it on every page except index.html (terms loads it with `data-public`,
so it gets this but no unlock gate).

- **On the way out** (page hidden: another app, home, screen off, a call answered, a notification
  tapped): `html.dgb-away` hides the page and a navy cover with the pouch logo goes on top at once, so
  the app-switcher picture shows the cover, not a document. On touch phones a window `blur`
  (notification shade, call banner) covers the page too, except while a dropdown/date picker is open.
- **Coming back** (visibilitychange visible, focus, `resume`, `pageshow` from the back/forward cache, or
  the page loaded again after the phone discarded it): if you were away for 1 second or more, the app
  goes to index.html with `location.replace`. Device unlock on: locked (`?locked=left`), unlock again.
  Off: the start screen. Shorter hides (a flicker) are ignored and the cover is removed.
- **Not leaving:** the file picker/camera (any file input), links that open outside the app
  (`target="_blank"`, e.g. the official site), the face/fingerprint prompt (`device-lock.js`) and the
  share sheet (`navigator.share`) call `DGBAway.expect()` first. They're still sent back if they last
  longer than 5 minutes. Moving between pages of the app is never "leaving" (`pagehide` marks it).
- **Hand-over viewer:** always returns to start when you leave, and the document is covered the moment
  the app is hidden.
- **Before a document is saved** (first-time setup) the cover still shows but you stay on the page, so
  setup isn't lost while you look up a certificate number in your email. This holds even when Device
  unlock was just set up: there's nothing private on screen yet, and the 5-minute timer still locks
  the app if you're away longer.
- **Honest limits:** the phone decides when it takes the app-switcher picture; the cover goes on at the
  first event the browser gives, which is usually in time but can't be guaranteed on every phone
  (iPhones in particular). Pulling down the notification shade or Control Center doesn't hide the page on most
  phones; only touch phones that report `blur` cover it.

Test: `glovebox-tools/cdp-leave.mjs` (Device unlock off), the "Leaving the app" part of
`cdp-lock.mjs` (on) and `cdp-setup.mjs` (first-time setup with Device unlock on).

## Settings layout (v16)

- **App settings:** expiry reminders, quick-share length (both coming soon) and Device unlock
  (Recommended), with Lock now when it's on.
- **About:** what the app is, how your documents are protected, the disclaimer, version and terms, then
  **Clear all my data** at the end (red danger button; a second "Yes, clear everything" / Cancel step).

Device unlock tests: `glovebox-tools/cdp-setup.mjs --prf` and `--no-prf` (first-time step, one tap,
cancelled, unavailable, the one-time prompt, Settings, Clear all), plus `cdp-lock.mjs`.

## Performance (light on low-memory phones)

Each page only downloads and runs what it shows. Heavier parts arrive the first
time you use them (`src/js/loader.js`), then stay ready:

| Loaded on demand | When |
| --- | --- |
| pdf.js + its worker (1.8 MB), `pdf-loader.js` | first time a PDF is checked or shown |
| jsQR (250 KB) | first time a QR code needs reading |
| `doc-rules.js`, `doc-sig.js`, `doc-check.js`, `vehicle-check.js` | when you pick a file to check (started when you tap "It's already on my phone") |
| `vehicle-check.js` on the dashboard | only once both certificates are saved |
| `doc-viewer.js` + `doc-viewer.css` | first tap on a real certificate (started when your finger touches it) |
| `device-lock-core.js` (passkeys) + `secure-store.js` on the lock screen | when Unlock, Reset or a Device unlock switch is about to be used |
| `settings.js` + `settings.css` | first time Settings opens (or `dashboard.html#settings`) |

- **Scripts use `defer`** (jQuery from the CDN included), so the page paints before they run.
  No preconnect: jQuery's tag is in `<head>`, so the browser spots it and connects to the CDN
  straight away anyway, and after the first visit jQuery comes from the service worker.
- **Memory in the viewer:** each PDF page is a light placeholder shaped like the page; only
  pages near the screen are drawn (IntersectionObserver), far-away ones are emptied. Only the
  document on screen holds drawings. Pages are drawn at most 2x screen sharpness (1.5x on
  phones reporting `navigator.deviceMemory` of 2 GB or less, or with data saver on). One
  pdf.js worker is shared by all documents and stopped when the viewer closes; PDFs are
  destroyed, canvases emptied, object URLs revoked. The document checks free their canvases,
  pages and image bitmaps the same way.
- **Service worker:** precaches only the app's own small files (about 0.3 MB, was 2.3 MB), so
  installing is quick on slow data. pdf.js, jsQR and jQuery go into a separate runtime cache
  the first time they're used (offline from then on). As soon as a real document is saved,
  the dashboard quietly asks for the PDF reader to be kept, so a saved document can be shown
  with no signal. The runtime cache survives app updates.
- **Data saver** (`Save-Data` / `prefers-reduced-data`): no background downloads, and
  lighter page drawings. Everything still loads when you use it.

Measured in headless Chrome as a low-end phone (360 x 740, CPU slowed 4x, about 1.6 Mbps
with 150 ms latency, first visit with nothing cached; medians of 3 runs):

| Page | Code before first paint | All code | Ready to use |
| --- | --- | --- | --- |
| Lock screen | 37 KB → 26 KB | 55 KB → 39 KB | 0.67 s → 0.63 s |
| Intro | 23 KB → 24 KB | 27 KB → 27 KB | 0.61 s → 0.61 s |
| Profile | 109 KB → 23 KB | 115 KB → 115 KB | 0.81 s → 0.82 s (first paint 0.72 s → 0.50 s) |
| Documents | 126 KB → 40 KB | 248 KB → 178 KB | 1.47 s → 1.11 s |
| Dashboard | 145 KB → 42 KB | 239 KB → 189 KB | 1.50 s → 1.09 s |
| Terms | 112 KB → 27 KB | 119 KB → 120 KB | 0.82 s → 0.83 s (first paint 0.75 s → 0.53 s) |

The JavaScript heap stays around 0.6 to 1 MB per page. Showing a 2-page certificate used
7.7 MB of drawings on a 2x screen and 17 MB on a 3x screen; now 5.1 MB (3 MB on low-memory
phones). The tools that measure this live outside the project (`cdp-perf.mjs`).

