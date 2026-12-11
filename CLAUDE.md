# Job hunt dashboard

Static single-page app (index.html, styles.css, app.js, sample-data.js) to be hosted at https://jobapplication.lawipac.com/. No build step, no libraries, no network calls.

## Design rules
- Privacy first: all data lives in each visitor's browser (localStorage key `jobhunt.v1`; the colour theme choice is the only other thing stored, under `jobhunt.theme`). Never add analytics, CDNs or any request that sends data out. Keep the CSP in index.html (`connect-src 'none'`, `script-src 'self'`, `style-src 'self'`), so no inline scripts or `style=` attributes. Setting `el.style.x` from JS is fine.
- Every edit in the table saves right away and updates the headline sentence, the KPI tiles, the grid and the timeline.
- CSV import (replace or add, duplicates skipped by company + applied date) and export (UTF-8 BOM, guarded against formula injection).

## Data model
One application = company, role, purpose (P1–P5), fit (F0, F0.5, F1–F4), applied, interview, status (Waiting/Interviewing/Offer/Rejected/Withdrawn), outcome_date, notes. Dates are YYYY-MM-DD. Block = purpose-fit.

- Purpose: P1 Destination, P2 Gateway, P3 Stepping stone, P4 Exploratory, P5 Fallback.
- Strategy colours: all in = P1/P2; explain motivation = F0 in P1–P3; best odds = P3 with F0.5–F2; safety net = P5 with F0–F1; light touch = everything else.

## Testing
Serve locally with `python -m http.server`, since some browsers limit localStorage on file:// pages.