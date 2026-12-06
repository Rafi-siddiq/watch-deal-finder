@AGENTS.md

## Hosting and usage limits (read before touching Vercel or traffic)

- This app and the sibling project `paylisted` (github.com/Rafi-siddiq/paylisted) share ONE Vercel Hobby team, so
  their usage limits are shared. On 2026-12-06 the team passed the monthly ISR Reads limit (1.2M of 1M) and Vercel
  paused every project: the site returns 402 `DEPLOYMENT_DISABLED` and the Watch_Deals MCP connector (served by
  `pages/api/mcp`) is down. 99.5% of the reads came from paylisted's ~2,800 crawlable job pages, not from this app.
- The pause lifts at the monthly reset (about 2027-01-01) or when Rafi upgrades the team to Pro. Unpausing the project
  through the API does nothing; do not redeploy or change Vercel settings for this app without asking Rafi.
- The GitHub Actions scanner (`scan-deals.yml`) does not use Vercel and keeps running. Upstash is the other limit
  (500K commands/month); the scan loop already batches writes and skips unchanged deals.
- Fix for the cause lives in paylisted branch `cut-isr-reads` (AI crawlers blocked in robots.ts, sitemap trimmed to
  the newest 300 jobs). Check whether it has merged before assuming usage is fixed.
