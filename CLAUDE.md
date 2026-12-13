# Job hunt dashboard

Static single-page app (index.html, styles.css, app.js, i18n.js, theme.js, sample-data.js, plus favicon.svg, favicon.ico and apple-touch-icon.png) to be hosted at https://jobapplication.lawipac.com/. No build step, no libraries. The only network request is the update check (the footer's "Check for updates" button, and the same check run quietly once on every page load: silent unless a new version is found, and it never reloads while a dialog is open or a field has focus). It re-downloads the site's own files (same origin, nothing sent).

## Design rules
- Privacy first: all data lives in each visitor's browser (localStorage key `jobhunt.v1`; the only other things stored are the colour theme choice, under `jobhunt.theme`, and the language choice, under `jobhunt.lang`). Never add analytics, CDNs or any request that sends data out. Keep the CSP in index.html (`connect-src 'self'`, needed only by the update button; `script-src 'self'`; `style-src 'self'`), so no inline scripts or `style=` attributes. Setting `el.style.x` from JS is fine.
- Every edit in the table saves right away and updates the headline sentence, the KPI tiles, the grid and the timeline.
- Adding: the toolbar `+ Add application` button (`#btn-add`) and a round plus button under the table (`#btn-add2`, `.tbl-add`) both call `addApp`, so users with a long table need not scroll up. Its tooltip uses `data-i18n-title`.
- CSV import (replace or add, duplicates skipped by company + applied date) and export (UTF-8 BOM, guarded against formula injection).
- Notes: shown inline in the table when the table card is at least 1500px wide (`NOTES_INLINE_MIN` in app.js), otherwise each cell is a summary button that opens a popup dialog with the same editor.
- PDF: the "Save as PDF" button (and Ctrl+P) builds a separate landscape report (`buildReport` in app.js, `.print-report` in styles.css) from the current data and filter, then uses the browser print dialog. No library, nothing uploaded. Keep the report in step when the grid, tiles, chart or table change.
- Help: the link under the grid's intro (`#btn-help`, `openHelpDialog` in app.js) opens a popup explaining how to choose P1–P5 and F0–F4, with the strategy colours. All text is in i18n.js (`help.*`); keep it in step if the purposes, fits or strategy colours change.
- Fit check: each row's `Check` button (`openFitDialog`, next to the Fit select) opens a checklist of the advert's requirements (must-have / nice-to-have, score None/Partly/Fully, evidence). `computeFit` turns it into a suggested F: full marks need written evidence, must-haves weigh 3 and nice-to-haves 1, one missing must-have caps at F3, two at F4, F0 only with the "role is below my level" flag. The calibration card (`renderCalib`, `#calib-card`, a `<details>` folded by default with a result badge in its summary) compares interview rates per F level (answered = interviewed or rejected; needs `CAL_MIN` answers) and warns when better fits do not beat worse ones. It is not in the PDF report.
- Strategy popup: the "Why strategy matters" link beside the help link (`#btn-strategy`, `openStrategyDialog`) shows a staircase diagram (`strategyDiagram`, inline SVG), five published statistics with source links (fixed text in i18n.js, `str.s1`–`str.s5`; the links are plain `<a rel="noopener noreferrer">`, the page itself makes no request) and a live "your own numbers" table by purpose. Do not add statistics without a source; keep the caveat.

## Data model
One application = company, role, purpose (P1–P5), fit (F0, F0.5, F1–F4), applied, interview, status (Waiting/Interviewing/Offer/Rejected/Withdrawn), outcome_date, notes. Dates are YYYY-MM-DD. Each application may also carry `fitcheck` (`{items:[{text, kind, score, evidence}], over}`, or null); in the CSV it is the last column, as JSON, and old CSVs without it still import. Notes are a list of `{date, text}` entries (date filled in automatically when added); in the CSV the notes column holds that list as JSON. Plain-text notes (old data, hand-made CSVs) are split into one note per line, dated with the application date. Block = purpose-fit.

- Purpose: P1 Destination, P2 Gateway, P3 Stepping stone, P4 Exploratory, P5 Fallback.
- Strategy colours: all in = P1/P2; explain motivation = F0 in P1–P3; best odds = P3 with F0.5–F2; safety net = P5 with F0–F1; light touch = everything else.

## Testing
Serve locally with `python -m http.server`, since some browsers limit localStorage on file:// pages.

## Languages
English and Simplified Chinese. All interface text lives in `i18n.js` (keys with `{placeholders}`; English falls back when a Chinese key is missing); static HTML text uses `data-i18n` / `data-i18n-aria`. Keep both dictionaries in step when adding text. Stored data, status values and CSV headers stay in English. The flag buttons are inline SVG (Windows has no flag emoji).
