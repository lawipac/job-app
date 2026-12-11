# Job hunt dashboard

A private, single-page job application tracker. It is plain HTML, CSS and JavaScript with no build step, no libraries and no outside requests.

## Files

| File | What it is |
|---|---|
| `index.html` | The page |
| `styles.css` | Styles (light and dark mode follow the visitor's system setting) |
| `app.js` | All the logic: storage, editing, grid, timeline, CSV import and export |
| `sample-data.js` | 60 made-up applications for the "Load sample" button (delete this file to remove the button's data) |

## Hosting

Upload the four files to the web root of `https://jobapplication.lawipac.com/`. Any static file server works (nginx, Apache, Caddy, S3 or Cloudflare Pages, GitHub Pages and so on). Nothing needs to run on the server.

Serve it over HTTPS. The browser keeps each visitor's data per origin, so keep the same domain and protocol, or visitors will see an empty dashboard.

Recommended response headers (nginx example):

```nginx
add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy no-referrer always;
add_header Strict-Transport-Security "max-age=31536000" always;
```

The page already sets a matching Content-Security-Policy in a `<meta>` tag. `connect-src 'none'` means the page cannot send data anywhere, even if someone tampered with it. `frame-ancestors` only works as a real header.

Don't add analytics or other third-party scripts, or the privacy promise on the page no longer holds.

## How data is kept

* Everything is stored in the visitor's own browser (`localStorage`, key `jobhunt.v1`). The server never sees it.
* Each browser and device keeps its own copy. A private or incognito window starts empty and forgets everything when closed.
* Clearing site data in the browser deletes it. Visitors should use **Export CSV** for backups.
* Several open tabs stay in step automatically.

## CSV format

Export writes these columns (UTF-8 with BOM so Excel shows non-English names correctly):

`company, role, purpose, fit, block, applied, interview, status, outcome_date, days_to_outcome, notes`

* `purpose`: P1 to P5. `fit`: F0, F0.5, F1, F2, F3, F4. If those are missing, `block` (such as `P1-F0.5`) is used instead.
* Dates: `YYYY-MM-DD` is preferred. `DD/MM/YYYY` (day first) also works.
* `status`: Waiting, Interviewing, Offer, Rejected or Withdrawn.
* `block` and `days_to_outcome` are worked out on import, so they can be left blank.
* Only `company` is required. Common alternative headers are recognised too (for example "Date applied", "Interview date", "Offer date", "Reject date", "Outcome", "Position").

Import lets you either replace your data or add to it. When adding, rows with the same company and applied date as an existing one are skipped.
