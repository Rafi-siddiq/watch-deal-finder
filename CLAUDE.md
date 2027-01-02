@AGENTS.md

## Hosting and usage limits (read before touching Vercel or traffic)

- This app and the sibling project `paylisted` (github.com/Rafi-siddiq/paylisted) share ONE Vercel Hobby team, so
  their usage limits are shared. On 2026-12-06 the team passed the monthly ISR Reads limit (1.2M of 1M); 99.5% of the
  reads came from paylisted's ~2,800 crawlable job pages, not from this app.
- The site has no PIN (removed 2026-12-29 at Rafi's request): `/` and `/api/deals` answer 200 to anyone. Functions run, and pushes to main deploy normally. If it ever returns 402 `DEPLOYMENT_DISABLED`, the team hit a
  Vercel limit again; that lifts at the monthly reset or on a Pro upgrade. Ask Rafi before changing Vercel settings.
- Upstash (500K commands/month on the free plan, counted per calendar month) is the limit that broke the app in
  December: the "Watch Bot" database hit the cap on 2026-12-17 at ~40K commands/day, so every Redis call fails with
  `ERR max requests limit exceeded` until the 2027-01-01 reset or a pay-as-you-go upgrade. Commits `bf75366` and
  `542a008` cut the scan loop to every 2h (full sweep every 48h) to stay under the cap.
  Check the database's Usage tab in the Upstash console before scanning more often.
- Phone alerts for eBay and Reddit (`ebay-alerts` workflow, `lib/alerts.ts`, `lib/push.ts`) look every 2-5 minutes but keep their state in memory:
  about 500 Upstash commands a month. Sellers in `FOLLOWED` (`scripts/ebay-alerts.ts`, scrambled ids only) alert on every post. Keep it that way: never read or write Redis per listing or per look.
  Reddit price drops (`lib/pricedrop.ts`) compare each post with the seller's earlier ones, kept in a GitHub Actions cache file with a
  scrambled seller id, never the username. WatchRecon's search only fills in at first: it often no longer lists a seller's earlier post.
- Japan tab (`lib/japanScan.ts`, in the 2-hour scan): reads Yahoo Japan's plain search pages (`p=` only; its robots.txt bars sorting, paging and filters),
  one at a time with a pause, and costs 2 Redis commands per check. Its terms bar copying content beyond normal use, so keep only facts
  (model, price, bids, end time): no photos, listing text or seller names. Buyee's item pages block scripts, so only link to them.
  Prices in its search results include the 10% tax that some shops add (`taxFlag` 1), but bids are entered before it: see `bidToEnter` in `lib/japan.ts`.
  Sellers often give only Seiko's case number (6L35-00E0); `SAME_WATCH` there links those to saved prices. Add one only after seeing a listing that names both.
- "What to search" on the Sold prices page (`lookups` in `lib/comps/next.ts`) covers watches on a deal or in a Japan auction: no price, under 5 sales, or due again
  after 30 days. Popular Japan watches without a price come from `wanted` in the `japan:lots` list.
- Fix for the cause lives in paylisted branch `cut-isr-reads` (AI crawlers blocked in robots.ts, sitemap trimmed to
  the newest 300 jobs). Check whether it has merged before assuming usage is fixed.

## Reddit data (checked 2026-12-29)

- Reddit reportedly ended public RSS feeds in November 2026 and takes no new Data API apps (third-party reports; every
  `.rss` address answered 404 when tested here), so nothing here can ask Reddit whether a
  post is still up. A 404 from a `.rss` address means nothing: a checker that trusted it hid every Reddit deal until
  2026-12-29. Don't bring it back, and don't use proxies or scrapers to get around the block.
- New posts still come from WatchRecon. The Arctic Shift archive (sold comments, prices missing from titles) has collected
  nothing since 2026-12-17 and answers errors; the scanner gives up after 3 failures and picks it up again if it returns.
- Whether a post is still for sale comes from Rafi: after opening one, the deal asks "Still for sale?".
