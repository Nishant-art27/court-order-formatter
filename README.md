# Order Formatter — ADJ/DJ Court

Upload a daily **cause list** (`.docx` / `.odt`) and instantly generate the
compiled **order sheets** — one page per case — as a downloadable `.docx` or
`.odt`, with the classic judge stamp, live preview, and all formatting
controls. Everything runs locally in the browser; the cause list never leaves
the computer.

## Run it

```bash
npm start          # serves on http://localhost:8420
```

Then open <http://localhost:8420>. Try it with `samples/sample-cause-list.docx`.

## Tests

```bash
npm test           # pipeline tests (Node, no dependencies to install)
```

## What it does

1. **Upload** — drag & drop or browse for a `.docx`/`.odt` cause list. The
   parser reads the court header, judge, list date (`CAUSE LIST DATED
   13-08-2026`), declared total, stage headers (`Misc. cases`, `Final
   Arguments`, …) and every numbered entry — including titles that wrap onto
   the next line and entries with old + new case numbers
   (`LC 413/2014 1555/16`). Party names are converted from ALL CAPS to proper
   case (`ROSHAN LAL Vs. M/S SABDA EXPORTS` → `Roshan Lal Vs. M/S Sabda
   Exports`). Parse problems are reported as notes, never hidden — the parsed
   count is checked against the declared total.
   Optionally, upload a **CNR lookup table** (`cnr.docx` / `cnr.odt` — the
   case-status table export with 16-character CNR numbers like
   `DLCT130007092015`). Cases are matched by case number — `L I R/651/2016`
   in the table matches `L I R ID342/2015 651/16` and `L I R 651/16` alike —
   and a bold `CNR No: …` line is printed under the title on every matched
   sheet.
2. **Details** — ADJ/DJ Court, Classic Stamp. Judge name / designation /
   court name default to *Neeraj Gaur, Presiding Officer Labour Court-01,
   RADC* and are fully editable; **Save Judge Details** stores extra profiles
   in the browser (load with one click, delete with ✕). Controls: right-align
   case details, stamp location (New Delhi / Delhi / Haryana / Punjab), bold
   case details / date / stamp, appearance & body line spacing (1.0/1.5/2.0),
   stamp alignment (**Perfect Right** or **Offset Right 12/4/2/2** trailing
   spaces), steno initials appended to the stamp date, cause list date
   (auto-filled from the file, shown in the `dd.mm.yyyy` target format), and
   include case indices.
3. **Generate** — download the compiled sheets as `.docx` or `.odt`
   (Times New Roman 14pt, A4, 4 cm left/right and 2.5 cm top/bottom margins,
   page break between cases). The three steps sit in the left column; the
   right-hand "desk" shows every sheet true to scale (a whole A4 page fits the
   screen). Before a list is loaded, the desk shows a sample sheet that
   follows the current settings; a file dragged anywhere onto the window is
   read as the cause list (a "Reading…" state appears only if that takes a
   moment). After reading, a **result card** beside the sheets summarises what
   was read (date, declared vs. read count, court, judge, CNR matches), shows
   a stage breakdown whose legend jumps to that stage's sheets, lists any notes
   to check, and has a sheet navigator that follows the scroll. The **Cases**
   tab is a searchable register grouped by stage; clicking a case opens its
   sheet. Hovering or focusing any control highlights the lines of the sheet
   it changes. Downloads sit in the bar above the desk and confirm with
   "Downloaded". The **Split PDF** companion tool is linked in the top bar.

## Design

Two themes, **light** and **dark**, switched with the sun/moon toggle in the
top bar (and on the lock screen). **Light is the default** for everyone, even
when the computer itself is in dark mode; dark is used only after someone
switches to it, and that choice is remembered in their browser
(`localStorage` key `of.theme`). A tiny script in `<head>` applies it before
first paint, so there is no flash. Light is cool porcelain with fountain-pen
blue for actions; dark is layered indigo-navy (not black) with periwinkle.
Both use an amber "highlighter" for the linked highlights on the sheet. Every
colour is a token in `css/styles.css` (`:root` / `:root[data-theme="dark"]`),
so components never hard-code a colour. Stage colours are the validated
categorical palette from the dataviz method, stepped per theme. The UI typeface is
Atkinson Hyperlegible Next, self-hosted in `fonts/` (SIL OFL), chosen because
it tells `I`/`l`/`1` and `0`/`O` apart in case numbers and CNRs. The sheets
themselves are always Times New Roman, like the generated files. No UI
libraries or build step: plain HTML, CSS and ES modules.

## UI stress test

`node tests/make-ui-fixtures.mjs` writes worst-case cause lists to
`samples/fixtures/` (long names and stages, a short declared total, notes,
one case, no stages, 400 cases, a partial CNR table). On localhost, open
`http://localhost:8420/?data=worst` for a switch at the bottom of the page that
loads each one through the normal upload path. It never loads on a deployed
site.

Each generated sheet looks like:

```
L I R 2365/21
Roshan Lal Vs. M/S Sabda Exports
CNR No: DLCT130047922021   ← only when the CNR lookup is uploaded

13.08.2026

Present  :   ← tab stop where the appearance is typed

            [ blank space for the order text ]

                                        (Neeraj Gaur)
                                        Presiding Officer Labour Court-01
                                        RADC, New Delhi
                                        13.08.2026
```

## Access lock

The site is gated behind a passkey (default: `courtsplit`). The gate is
implemented entirely in the browser — [js/lock.js](js/lock.js) shows the lock
screen, compares a salted SHA-256 hash of what was typed against the stored
hash, and only then imports `js/main.js`. A correct passkey is remembered in
`localStorage` for that browser, so it is asked once per device; the **Lock**
button in the top bar forgets it and re-locks the page. After 5 wrong attempts
the form pauses for 30 seconds.

There is no backend, so treat this as a deterrent rather than real security:
anyone who can read the JavaScript can bypass it. Do not put anything secret
behind it.

To change the passkey, compute the new hash and paste it into `PASSKEY_HASH`
in [js/lock.js](js/lock.js):

```bash
node -e "const c=require('crypto');console.log(c.createHash('sha256').update('court-order-formatter/v1:'+process.argv[1]).digest('hex'))" 'new-passkey-here'
```

Changing the hash automatically re-locks every browser that had unlocked the
old passkey. The gate needs `crypto.subtle`, which is available on `https://`
and on `localhost` (both Vercel and `npm start` qualify).

## Configuration

- **Access passkey**: `PASSKEY_HASH` in [js/lock.js](js/lock.js) — see *Access lock* above.
- **PDF splitter link**: set `PDF_SPLITTER_URL` in [js/config.js](js/config.js).
- Defaults (judge profile, stamp locations, blank-line counts, page metrics)
  are also in [js/config.js](js/config.js).

## Architecture

```
js/lock.js                     ← passkey gate; imports main.js after unlock
js/theme.js                    ← light/dark toggle (loaded by lock.js)
UI (index.html + js/main.js)   ← upload, options, profiles, preview, downloads
        │
js/docread.js     .docx/.odt (zip+XML) → plain-text paragraphs
js/causelist.js   paragraphs → header info + structured case entries
js/sheets.js      cases + options → per-case sheet model (shared by all outputs)
js/docxgen.js     sheet models → .docx bytes (hand-built OOXML)
js/odtgen.js      sheet models → .odt bytes (hand-built ODF)
js/format.js      title-casing, date formats, XML escaping
js/config.js      defaults & constants
js/vendor/fflate.js   zip read/write (vendored, MIT)
js/devdata.js     dev-only fixture switch (localhost + ?data=…)
```

The pipeline modules have no DOM dependencies and run identically in Node —
`tests/run-tests.mjs` builds a real fixture cause list (39 cases mirroring an
actual Labour Court list), parses it, and verifies both generated documents,
including a round-trip back through the app's own reader.
