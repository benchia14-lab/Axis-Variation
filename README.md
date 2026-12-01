# Axis Variations

Produces a variation cover sheet as a real A4 PDF, filling most of it from the
project's setup so the person issuing it types only what is actually new.

**Where the data lives:** projects, the variation log, variation files and
agreed schedules of rates are in **Supabase**; the only thing sent to
SharePoint is the issued PDF, filed into the project's folder. Projects are set
up in the app (**+ New project** on an office's projects page), and the old
SharePoint lists can be brought across from Administrator settings. See
[docs/SUPABASE.md](docs/SUPABASE.md), which also lists which Power Automate
flows are no longer used.

Typography follows the Axis Services Group branding guidelines: Raleway for
headings, Arial for body text.

```
open index.html            # works straight off the disk
python3 -m http.server     # or serve the folder, then http://localhost:8000
```

**To hand it to someone else**, bundle it into one file first:

```
python3 build-single-file.py      # -> Variation Cover Sheet.html
```

Stylesheet, scripts, the html2pdf library and the logo all inline, so the result
is a single file that runs with no server, no install and no network. Email it,
drop it on a shared drive, double-click it. Flow URLs are per browser *and* per
file location, so everyone pastes theirs once — and a rebuilt copy saved over
the old one keeps them.

## How a variation gets issued

**1 · Pick an office.** Eight tiles, one per state and territory. The choice
decides two things: which letterhead prints, and which slice of the project
register gets pulled. Both follow immediately.

**1b · The office's projects.** Every project in the register, each with its
number of variations and their value, and the office's totals across them.
Click one for its **dashboard**: every variation with its value ex GST and
status (Draft, Submitted, Approved, Rejected), approved and pending totals,
revisions grouped under the variation they revise, **Open** to carry on with
one and **+ New variation** to start another. Status is set on the dashboard;
a variation becomes *Submitted* when its PDF is downloaded. **Builder
commentary** on each row opens a window with the variation's timestamped
thread of what the builder has said (each entry can be edited or deleted), and
the approved value and date, typed in
by hand rather than taken from the schedule. Each is saved to the log as it is
entered. Setup:
[docs/PROJECT-DASHBOARD.md](docs/PROJECT-DASHBOARD.md).

**2 · Pick a project.** The dropdown is the SharePoint project register, read
live through Power Automate: one register filtered to the state you chose, or a
register per state that the flow picks between. Either way you only ever see
your own state's projects.

Picking one fills in six fields at once — project, head contractor, recipient
address, attention, issued by, position. They then **fold away into a one-line
summary**, because they are the same on every variation for that job and only
stand between you and the fields you came to fill in. **Edit these** opens them
when a letter needs something different. The letter on the right always shows
them in full.

**3 · Type the rest.** Variation reference, site instruction, clause, Aconex
reference, drawings, description of works. These are per-variation and nothing
can pre-fill them.

**4 · Next: inclusions & exclusions.** The cover sheet no longer downloads on its
own; it is stage 1 of five, shown in the step bar along the top:

| Stage | What happens |
|---|---|
| 1 · Cover sheet | The letter, as above |
| 2 · Inclusions & exclusions | Every line on offer, none selected to start with, in two collapsible dropdowns: **Inclusions & Exclusions** — the standard inclusions and exclusions (`assets/scope-library.js`) and the schedule of rates' own exclusions and qualifications together — and **General**. Click **Include** or **Exclude** on a line (or **Add** for a general note); click again to leave it off. They print under Inclusions, Exclusions and General. Lines can be added for one variation |
| 3 · Schedule of rates | The master schedule (`assets/schedule-of-rates.js`, generated from `registers/Schedule of Rates.xlsx`). One **tab per zone or area**: **+ New schedule** adds one, each is named, and it can be duplicated or deleted. Search the rates, enter **Add** and **Ded**, add a **comment** to any line, and **type over a rate** to adjust it for this variation (the contract rate stays shown, with a reset). Diff × Rate is totalled per section. A **Prelims** dropdown at the top holds the percentage items — the design, co-ordination, modelling and as-builts allowance (usually 5%), and one overheads line covering equipment hire, labour hire, fire rating, fire treatment, siphonic design and seismic — each a percentage of the schedule's measured works: type the percentage and tick **Apply**. The overheads line is worded in `tools/sor-to-js.py` (`PRELIM_LINES`). Only measured lines print, each schedule on its own pages, with a summary of all of them first when there is more than one; GST is charged once on the total. Items not in the schedule go under *Additional items* with their own rate. The total also prints on the cover sheet as *Variation Value* |
| 4 · Documentation | Every drawing and day sheet listed on the cover sheet is asked for, each with a line to drop its file on. Or drop everything at once: files are matched to them by the number in the file name, and anything left over is assigned from a list. **A · Approval & correspondence**, **B · Drawings & markups** and **C · Day sheets**: PDFs, images, and emails saved as `.eml`. A screenshot can be pasted straight in with Ctrl+V. Each gets a title and can be reordered, or dragged into another section. Click a document (or ✎) to arrange it: turn pages, drag them into another order, take pages out; turn an image; tidy an email's subject and text. Save rewrites the document as arranged; Undo all changes goes back to the file as it was added |
| 5 · Review & download | Every page of the finished PDF, drawn in the page with pdf.js (not the browser's PDF viewer, which is blocked or blank in too many setups), with a checklist of each stage. **Download PDF** saves exactly what is shown and files it, as before |

**The PDF is kept under 3 MB** so it can go by email. Every generated page is
a picture, captured once and then compressed a step at a time until the file
fits; uploaded drawings stay exactly as uploaded unless they are what breaks
the budget, and then they are redrawn at 150 dpi (lower only if still needed).
The size is shown under **Download PDF**, with a warning if even the smallest
setting cannot get it under — which only happens when the attachments
themselves are too big. Photos are scaled to 2400 px on upload.

The PDF is one document: the letter, then the inclusions and exclusions, the
schedule of rates, and an index page per attachment section followed by the
attachments themselves. Every generated page carries the letterhead, and the
page numbers count the uploaded PDF pages too. Uploaded PDFs are bound in whole
(with pdf-lib), so a drawing keeps its vectors and its sheet size.

Stages 2 and 3 are saved to the variation log with the rest of the form, so
reopening a variation restores them. Attachments are not logged — they are
files — and have to be added again when re-issuing.

**Variation files.** Everything on all five tabs, attachments included, can be
kept as one `.json` file. **Download PDF** attaches it to the variation's row
in the SharePoint log (through the log write flow), and the review tab can
also attach it on its own or download it. Reopening from the dashboard or
**Previous variations** fetches it back, attachments and all, once the optional
*Open a variation file* flow is connected; a downloaded copy opens from this
computer with no flow at all. Setup: [docs/VARIATION-FILES.md](docs/VARIATION-FILES.md).

**Agreed rates per project.** A project whose rates were agreed separately
names its Excel file in the register's `RatesFile` column; the Schedule of
rates stage loads it through the *Get agreed rates* flow and lays its rates
over the master, line by line. A workbook can also be dropped onto the stage by
hand. Setup: [docs/AGREED-RATES.md](docs/AGREED-RATES.md).

**To update the rates**, replace `registers/Schedule of Rates.xlsx` and run

```
python3 tools/sor-to-js.py "registers/Schedule of Rates.xlsx"
```

then commit `assets/schedule-of-rates.js`. A rate is copied into a variation
when it is measured, so variations already logged keep the rates they were
issued at.

**5 · Download PDF.** The file saves to your machine *and* goes to the filing
flow, which writes it into that project's SharePoint folder. The line under the
button says which of those happened.

### Day sheet variations

**+ New variation** asks which kind: a **complete works variation** (everything
above) or a **day sheet variation**. A day sheet variation keeps the reference
details but drops the drawings and description boxes for a drop area for the
signed day sheets. Each sheet dropped in opens beside what was read off it — the
day sheet number, date, description and who approved it. A PDF with text in it
is read directly; a scan or photo is read by OCR in the browser
(`vendor/tesseract`, nothing is sent anywhere). Correct anything that is wrong
and press **Verified**: only then does it go into the day sheet table, with the
file attached on the Documentation step. Handwriting reads poorly, so each box
says whether it was found. The badge on the cover sheet switches a variation
back to complete works.

Several day sheets can go in at once — several files, or one PDF of several
pages: when its pages carry different day sheet numbers it is split into one
day sheet per page, each filed as its own one-page PDF. A date that cannot be
read is picked on a calendar. On **Schedule of rates**, a day sheet variation
gets one schedule per day sheet, opened on the labour rates. Any rate line can
be taken more than once (**+ another person** on labour lines, **+ again**
elsewhere), so each person's hours go on a line of their own with their name
in the comment.

The letter on the right is the document, not a mock-up of it — the same markup
is what gets captured into the PDF.

## Who can see what

Everyone who signs in gets a profile; the administrator gives each a level
(Administrator, Editor, View only, No access) and the offices and projects it
covers, under **Administrator settings → Permissions**. Nothing is restricted
until someone is made an Administrator. See [docs/PERMISSIONS.md](docs/PERMISSIONS.md).

## Managing projects

**Administrator settings → Projects** lists every project in every office —
with its number, variations, PDF folder and rates — to edit, hide (off the
projects pages; variations kept), move to another office (its variations go
with it), or delete (kept, and restorable from the same tab). Tick several to
do the same to all of them.

## Installing it as an app

In Chrome or Edge, the site can be installed as an app: its own window, a taskbar and Start menu
icon, and an **Open in app** button in the address bar whenever the site is opened in a tab. Click
**Install app** in the top banner (it shows while the browser is offering the install), or the
install icon at the right of the address bar, or ⋮ → Cast, save and share → Install page as app.

`manifest.webmanifest` names the app and its icons (`icon-192.png`, `icon-512.png`,
`icon-maskable-512.png`); `pwa.js` registers `sw.js` and runs the Install app button. The service
worker caches nothing, so a deploy reaches the installed app on its next reload just as it reaches
a browser tab.

## What comes from where

Everything narrows in one order — **state, then project, then variation
number** — which is the order the form asks for them and the order the log is
filtered in. Project ids are only unique within the register they came from, so
a register per state would otherwise pool two jobs' variation numbers under the
same id.

Variation numbers are allocated, not typed: the app reads the project's log and
takes the next one in sequence, copying whatever format is already in use. A
revision of an existing variation (`VAR-001.1`, `VAR-001A`) is its own entry and
does not consume a number.

Every variation is also logged. Entering a reference and saving writes a row to
a SharePoint list keyed by the project and that reference; **Previous
variations** on the form reopens any of them with every field, drawing and note
as issued.

| Section | Source |
|---|---|
| 1 · Letterhead | The state register — `assets/state-register.js`, shipped with the app |
| 2 · Project & recipient | The SharePoint project register, via Power Automate |
| 3 · Reference details | Typed |
| 4 · Drawing & day sheet reference | Typed — drawings (No., name, old/new rev) and day sheets (No., description, approved by) |
| 5 · Description of works | Typed, optionally reworded by a flow |
| 6 · Letter text | Intro and closing default per state; *Issued by* and *Position* come from the project register |

## Who can open it

Microsoft sign-in, per the Axis Internal Tool Sign-In Standard: none of the app's
code or data loads until Microsoft confirms a live Axis session; anyone else is
sent to `login.html`.
[docs/SIGN-IN.md](docs/SIGN-IN.md) covers it, including what it does **not**
protect — the check runs in the browser, so the page itself is still served to
anyone who asks for it.

## Setting it up

1. **Fill in the state register** — open `registers/State Register.xlsx`, fill
   the yellow cells for each state you trade in, and paste the values into
   `assets/state-register.js`. Or do it in the app: Settings → State register →
   Export as file. Either way, commit it so everyone gets the same letterhead.
2. **Build the SharePoint list** — upload
   `registers/Variation Project Register.xlsx` via **New → List → From Excel**,
   then fix three column types. Full detail in
   [docs/SHAREPOINT-REGISTERS.md](docs/SHAREPOINT-REGISTERS.md).
3. **Put it online** — [docs/DEPLOY-NETLIFY.md](docs/DEPLOY-NETLIFY.md). Do this
   before the flows: they need the site's address baked into a CORS header.
4. **Build the flows** — [docs/POWER-AUTOMATE-SETUP.md](docs/POWER-AUTOMATE-SETUP.md).
5. **Paste the flow URLs** — Settings → Administrator settings → Power Automate flows: the two
   boxes (File the PDF, Write professionally), then **Save endpoints**. Check it
   by downloading a PDF and seeing it land in the project's folder.
6. **Lock the administrator screen** — Settings → Administrator settings → Password →
   **Create the file**, drop
   the downloaded `settings-password.js` into `assets/`, deploy again. Optional,
   and off until you set it. [docs/SETTINGS-PASSWORD.md](docs/SETTINGS-PASSWORD.md)
   says what it does and does not protect.

Step 5 is per person per device unless the site holds the URLs for you — see
[docs/FLOW-URLS-ON-THE-SERVER.md](docs/FLOW-URLS-ON-THE-SERVER.md), which puts
them in Netlify's environment variables behind a small function so no browser
ever sees one. Either way a Power Automate trigger URL is a credential and never
goes near the repository.

## It works with the flows missing

Every connection degrades on its own rather than taking the app with it.

| Missing | What happens |
|---|---|
| The server-side function | Every flow falls back to the URL pasted in Settings, exactly as before |
| Projects flow | The dropdown is replaced by a plain text field. Everything else is unchanged |
| Filing flow | The PDF downloads as normal and says it wasn't filed |
| The CORS header on the filing flow | The file is still delivered, blind; the app says to confirm it in SharePoint rather than naming the path |
| Wording flow | "Write professionally" tidies punctuation locally, and says that's all it did |
| The variation log flows | The generator works exactly as before; nothing is recorded and nothing can be reopened |
| A state's register row | The tile is greyed out; picking it gives you an empty letterhead to type into |
| All three | A working cover sheet generator that produces the same PDF |

No flow failure is ever silent, and none of them stops you getting the PDF.

## The PDF

Built as real A4 pages rather than one long image sliced up, so the letterhead
repeats on every page, footers carry `Page n of m`, the reference table flows
between pages without splitting a row, and the drawing table repeats its column
headings when it runs on. If `html2pdf` can't run at all, the button falls back
to the browser's print dialog with the same paginated document.

## Layout of the code

```
index.html                markup for all four views
assets/app.js             form, preview, pagination, filing, settings, routing
assets/state-register.js  section 1 — the per-state letterhead rows
assets/flows.js           the Power Automate client
assets/settings-password.js  salt and hash of the Settings password, or empty
assets/settings-lock.js   checks it; the half that never changes
assets/logo.js            default letterhead mark as a data URI
assets/styles.css         styling, including the A4 page geometry
assets/flow-config.js     flow URLs built into the deployment, or blank
assets/flow-urls.js       reads them; the half that never changes
login.html, login.js, redirect.html, redirect.js, auth.js, auth-gate.css,
msal-browser.min.js, app-config.js, axis services group.jpg
                          the Sign-In Standard's files (docs/SIGN-IN.md)
boot.js                   the gate: loads the app's scripts (APP_SCRIPTS) only
                          after sign-in -- add any new script there
_headers, _redirects, robots.txt   security headers, 404s, no crawling
favicon.ico, favicon-32.png, apple-touch-icon.png   the Axis mark
netlify/functions/flow.js calls the flows server-side, so their URLs stay
                          in Netlify's environment and never reach a browser
vendor/                   html2pdf.js 0.10.1, bundled locally
registers/                fill-in workbooks and CSV seeds for both registers
docs/                     setup guides in Markdown; docs/word/ holds .docx copies
                          (ROUTING-BY-STATE.md stands alone: flow 1, one list per state)
tools/register-to-js.py   office register workbook -> assets/state-register.js
tools/add-logo.py         keys a logo's background off and stores it per office
tools/md-to-docx.js       regenerates docs/word/*.docx from the Markdown guides
                          (the only thing here with a dependency: npm install)
tools/make-deploy-folder.py      builds the folder that gets dragged onto Netlify
tools/set-settings-password.js   the same thing from a terminal, if you have Node
tools/set-flow-urls.js    builds the flow URLs in from a terminal
build-single-file.py      bundles the app into one offline .html, without the
                          sign-in -- never deploy that copy
netlify.toml              Netlify's build settings — see docs/DEPLOY-NETLIFY.md
```

Nothing here is compiled and nothing is installed to run the app. `npm install`
is needed only to regenerate the Word copies of the guides.

## Where things are stored

In the browser's local storage, per browser and per device: the flow URLs, any
state-register edits made in Settings, an uploaded logo, and the dropdown
suggestions built from what you have typed before. The Settings unlock, when a
password is set, is kept for the tab's session only. Nothing else is kept —
a variation lives in its PDF and in SharePoint, not in the app.
