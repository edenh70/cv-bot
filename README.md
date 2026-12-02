# CV Bot — Bilingual Data Analyst Job Hunter PWA

Mobile-first Next.js (App Router, TypeScript, Tailwind CSS) PWA deployed on Vercel, connected to Supabase Postgres, Google Sheets, Google Docs, Google Gemini, and ConvertAPI.

## Key Capabilities

1. **Automatic Bilingual Language Matching (`en` / `he`)**
   - Scraped job descriptions are automatically classified as Hebrew (`he`) or English (`en`) via `lib/language.ts` (Israeli tech JDs written in Hebrew prose with English tech terms like `SQL`, `Python`, `Power BI`, `BigQuery` are classified as `he`).
   - English jobs route to the **English (`en`) Master CV**, and Hebrew jobs route to the **Hebrew (`he`) Master CV**.
   - In-place XML patching (`lib/docx-template.ts`) preserves Hebrew `<w:bidi/>` RTL paragraphs, `<w:rtl/>` Hebrew runs, and LTR runs for embedded English technical keywords, while enforcing a strict 1-page PDF (`lib/cv-validator.ts`).

2. **Dual Master CV Templates (`.docx` Upload OR Live Google Docs Sync)**
   - Manage both `English (EN)` and `Hebrew (HE)` templates in **Add & Sources**.
   - **Option A:** Upload a `.docx` file (stored in Supabase `public.master_cv_profile`).
   - **Option B:** Link a Google Doc URL/ID. During tailoring, re-tailoring, or clicking **Sync Now**, `lib/google-docs.ts` pulls the latest `.docx` export from Google Docs (using a fast SHA-256 content-hash check when unchanged).
     - Works immediately when the Doc is shared as **"Anyone with the link" (Viewer)**, or privately if `GOOGLE_SERVICE_ACCOUNT_JSON` (or `GOOGLE_SERVICE_ACCOUNT_EMAIL` + `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`) is configured and the Doc is shared with that Service Account email.

3. **Re-Tailor & Open Jobs Liveness Reset**
   - **Re-tailor** (`POST /api/jobs/[id]/retailor`) pulls the latest template for the job's language (auto-syncing linked Google Docs), re-runs surgical tailoring, converts to a 1-page PDF, overwrites stored artifacts, and updates `updated_at` for cache busting.
   - **Check & Rebuild All** (`POST /api/jobs/reset-open` or `npx tsx scripts/reset-open-jobs.ts [--dry-run]`) processes open jobs in safe Vercel-friendly batches:
     - Marks closed/expired/404/410/redirected postings as `archived` (`archive_reason: "Job closed/expired"`).
     - Wipes stale CV artifacts on live jobs and rebuilds fresh `.docx` + 1-page `.pdf` files using the bilingual pipeline.

4. **Cover Letter & Personal Note Generator (PDF + Copy)**
   - Available on every job card (Daily Feed, manually added jobs, and Applied History) via `POST /api/jobs/[id]/cover-letter` and `GET /api/jobs/[id]/cover-letter/pdf?type=cover_letter|personal_note`.
   - Matches the job's language (`en` or masculine first-person `he`) with strict anti-AI-slop filtering (`lib/letter-pdf.ts`) and clean RTL/LTR 1-page PDF export.

5. **Manual Job Input (URL OR Raw Job Text) & Unified Persistence**
   - In **Add & Sources**, toggle between `Paste URL` and `Paste Job Text` (with optional Company & Role Title hints).
   - Both flows run through the same bilingual tailoring pipeline, persist to `public.jobs` (`input_type: 'url' | 'text'`, nullable `url`), and render a full job card with Applied tracking.

## Database Migrations

Run [20261202_cover_letter_and_raw_job_text.sql](supabase/migrations/20261202_cover_letter_and_raw_job_text.sql) in the Supabase SQL Editor if your database does not yet have `input_type`, nullable `url`, or the `cover_letter_*` / `personal_note_*` columns.

## Verification Commands

```bash
npm test
npm run typecheck
npm run build
```

