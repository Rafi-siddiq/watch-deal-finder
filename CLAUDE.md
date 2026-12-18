@AGENTS.md

## Hosting and usage limits (read before touching Vercel or traffic)

- This app and the sibling project `paylisted` (github.com/Rafi-siddiq/paylisted) share ONE Vercel Hobby team, so
  their usage limits are shared. On 2026-12-06 the team passed the monthly ISR Reads limit (1.2M of 1M); 99.5% of the
  reads came from paylisted's ~2,800 crawlable job pages, not from this app.
- As of 2026-12-18 the site is NOT paused: `/` redirects to `/login` (307), `/api/deals` answers 401 without the PIN,
  functions run, and pushes to main deploy normally. If it ever returns 402 `DEPLOYMENT_DISABLED`, the team hit a
  Vercel limit again; that lifts at the monthly reset or on a Pro upgrade. Ask Rafi before changing Vercel settings.
- Upstash (500K commands/month on the free plan, counted per calendar month) is the limit that broke the app in
  December: the "Watch Bot" database hit the cap on 2026-12-17 at ~40K commands/day, so every Redis call fails with
  `ERR max requests limit exceeded` until the 2027-01-01 reset or a pay-as-you-go upgrade. Commits `bf75366` and
  `542a008` cut the scan loop to every 2h (full sweep every 48h, Reddit sold-check every 3h) to stay under the cap.
  Check the database's Usage tab in the Upstash console before scanning more often.
- Fix for the cause lives in paylisted branch `cut-isr-reads` (AI crawlers blocked in robots.ts, sitemap trimmed to
  the newest 300 jobs). Check whether it has merged before assuming usage is fixed.
