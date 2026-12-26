# Gatidhara

Hindi news site and e-paper reader with an Express API. Use Node.js 24.12+ with npm. Run commands from the repository root.

1. Run `npm ci` on a fresh checkout.
2. Optionally run `node scripts/sample.ts` with Poppler's pdftoppm on PATH and the original six-page December 13 PDF named `New  Gatidhara 1-2.pdf` in this folder. This local fixture uses a fixed date and page count.
3. Run `npm run dev` and open http://127.0.0.1:3000. Refresh after client edits. The sample appears in development until the first upload.
4. Run `npm run build` then `npm start` to check the production bundle locally. The production server excludes the preview.

## Layout

- `client/src` contains the reader, archive, and publishing desk.
- `server` serves the frontend, /api/health and /api/issues. Only published issue rows are returned.
- `shared` contains the article and issue types and the list of categories.
- `scripts` contains local preview tooling.
- `data` stores the local SQLite database and preview images outside version control.

## Daily Maharashtra headlines

The web process checks Bhaskar Hindi, Lokmat and Mahasamvad on startup and once an hour. No extra service or credentials are needed. It automatically displays up to five source links per Indian calendar day on the homepage. It reserves the fifth slot for Tumsar or Bhandara when all four other headlines are statewide. Hindi and Marathi headline keywords select education, law and politics. Only recent items with a matching publisher host and publication date qualify. Each link opens the publisher's story.

Each headline has an original link. The collector extracts one or two relevant sentences from public RSS or JSON-LD text. For Marathi stories it sends those excerpts to MyMemory for automatic Hindi translation. Completed briefs are cached in SQLite. A missing feed body or unsuccessful translation leaves the headline and link available. Missing summaries are retried on hourly checks while the feed still contains the story.

The daily list is separate from the publishing desk. If sources fail, readers can still see the last edition until its headlines reach 48 hours old. Set `DAILY_NEWS=off` and restart to stop collecting. Run `node --test scripts/daily.test.ts` to check the selection, translation and rollover logic offline.

### Full stories on Gatidhara

In the article editor, choose **दैनिक खबर से जोड़ें** to connect your own article to a daily headline. Publishing activates **पूरी खबर पढ़ें** on the home page. The link goes to a permanent `/news/` page with the original link below the text. Withdrawing the publication removes the internal link. A saved draft does not replace the published story.

For automatic republication, configure `DAILY_FULL_TEXT_FEEDS` in the server environment only for specific feeds licensed to supply complete articles with the required credits. Use comma-separated exact feed URLs from `server/daily.ts`. The default list is empty. The next collection checks existing headlines as well. Only RSS `content:encoded` or JSON-LD `articleBody` can populate the reader. It imports plain text in its original language, skips short or visibly truncated entries, and leaves a Hindi brief above the story when available. Descriptions remain summary-only. Imported articles are managed in the publishing desk and stay available after the daily headlines rotate. To stop an import, remove its feed setting, restart the service and unpublish any previously published copies as needed.

### Automatic original Hindi reporting

The hourly collector can write and publish original Hindi reports from selected daily items. This is independent of the full-text import list. It needs no per-story approval.

1. In the VPS application's private `.env`, set `OPENAI_API_KEY` to a funded server-side project key. Never add the key to the frontend or the repository.
2. Set `DAILY_REPORT_FEEDS` to the comma-separated, exact URLs from `sources` in `server/daily.ts` that you can use for automated processing and publication of derived reporting. The list defaults to empty. This sends the headline, publication time and up to 7,000 characters of feed text to the OpenAI Responses API. Generation uses GPT-4.1 mini with storage disabled. Set an API usage alert and check your feed terms before enabling. Keep `DAILY_FULL_TEXT_FEEDS` empty for original reporting only.
3. Recreate the app with `docker compose up -d --build app`. Check `docker compose logs --tail=60 app` for `Hindi report:` entries. Clear `DAILY_REPORT_FEEDS` and recreate the container to stop new reports while keeping the headline service.

The job uses the same daily selection and local priority as the briefs. For each eligible item it extracts facts with matching evidence, sends only the fact list to the writer, then checks the proposed Hindi story against the input in a separate model request. The checks compare figures, wording and supporting passages. This checks a single publisher's record, not independent corroboration. Sparse or rejected stories keep their brief. Each attempt can use up to three paid requests. Operational failures can retry once after an hour. No model calls are made by page views.

Accepted stories are automatically visible at `/news/` with the byline **एआई से तैयार रिपोर्ट**. The original URL appears at the end. The desk can edit or withdraw them. Existing drafts, published links and withdrawn articles prevent automatic replacements. Run `node --test scripts/daily.test.ts scripts/reports.test.ts` for offline tests with simulated model responses.

## Publish an article

1. Sign in at `/admin`, choose **Manage articles**, then **नया लेख**. Enter the headline and review the generated Hindi or Latin slug. The first save fixes the URL.
2. Choose a category and author, add the text, and optionally upload a JPEG, PNG or WebP photo with alternative text. The publication time is in IST. The homepage leads with the most recent publication time.
3. For print stories, choose a published issue and check the page thumbnail. After replacing a PDF, review the page assignments for that date. The reader and article use the issue date and page number.
4. **सहेजें** saves privately, **पूर्वावलोकन** previews the draft and **प्रकाशित करें** publishes it. Saving edits keeps the previous public version until **अपडेट करें**. **अप्रकाशित करें** withdraws an article and keeps the draft.

Startup adds article tables and indexes to SQLite. Before the first deployment, take a consistent SQLite backup and retain the previous image. The existing media provider stores 480 and 1440 pixel WebP variants under `articles/`. Include this prefix in media backups. To roll back the UI, run the previous image against the same volume. Restore a database backup only if necessary, keeping a copy of newer writes.

## Publish an issue

1. Install Poppler and put both `pdfinfo` and `pdftoppm` on PATH.
2. Copy `.env.example` to `.env` and set `ADMIN_PASSWORD` to a strong password of at least 16 characters.
3. Run `npm run dev`, then open http://127.0.0.1:3000/admin.
4. Choose the publication date and upload a PDF with up to 40 pages and 64 MB.
5. Open Preview when processing finishes, review the pages, and publish the version.

Uploading a new PDF for the same date creates a separate revision. Publish it when ready to replace the existing issue. To restore an earlier version, open that revision's preview and publish it again.

The app defaults to local storage. To use Cloudflare R2, set all four R2 variables in `.env` and use a private bucket with credentials scoped to that bucket. To use Tigris, set `TIGRIS_ACCESS_KEY_ID`, `TIGRIS_SECRET_ACCESS_KEY` and `TIGRIS_BUCKET` instead, using credentials scoped to the private Tigris bucket. Configure only one provider at a time. Express streams uploads to persistent local staging and stores the original PDF and generated images in the configured storage after processing. Public pages are served through Express, which checks the active published revision. Storage settings apply to the entire database. If changing storage for existing issues, copy its objects with the same keys before switching.

Run one server instance against the persistent `DATA_DIR`. Back up its SQLite database and the configured media storage. The server listens on loopback by default. For deployment, terminate HTTPS at a reverse proxy pointing to the Express server and allow upload bodies of at least 64 MB. The production admin cookie requires HTTPS.

## Docker deployment

On the Ubuntu VPS, use a separate checkout at `/opt/gatidhara` and copy `.env.example` to `.env`. Set the admin password and, optionally, the settings for Cloudflare R2 or Tigris in that file. Docker Compose overrides the host, port and data directory, serves the app on `127.0.0.1:3001` and keeps the SQLite database, uploads and local media in the `gatidhara_data` volume.

```bash
docker compose config --quiet
docker compose up -d --build --wait
curl --fail http://127.0.0.1:3001/api/health
```

Set the production domain in a copy of `deploy/nginx/gatidhara.conf`, enable it in the host Nginx configuration, and configure HTTPS with Certbot. The GitHub Actions deployment workflow expects the checkout and `.env` to be present on the VPS and requires the repository secrets `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` and `DEPLOY_KNOWN_HOSTS`.

### Migrate existing local media to a bucket

Deploy the latest image while the app still uses local storage. Wait for any uploads and processing to finish. Keep a protected backup of `.env`, stop the app, and set the destination credentials in `.env`. During this brief maintenance period, run:

```bash
docker compose run --rm --no-deps app node scripts/migrate-local-media.ts
```

The script checks that every ready revision has all its local objects, copies the files in `DATA_DIR/media` using their original keys, and compares the SHA-256 hash of each remote object with its local copy. After the command succeeds, start the app with the new storage settings:

```bash
docker compose up -d --wait
```

Verify an existing issue and a new upload. Local media and the SQLite database remain in the persistent volume. If the migration fails before switching providers, restore the saved `.env` and start the app with local storage.
