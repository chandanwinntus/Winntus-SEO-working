# Winntus SEO Monitor

A small local app that combines public website checks with optional third party SEO estimates. It does not claim access to Winntus's private analytics.

## Start it on Windows

1. Install Node.js 20 or newer.
2. Open PowerShell in this folder.
3. Run `npm start`.
4. Open `http://127.0.0.1:4173` in your browser.

The runtime server uses Node.js built-ins only. The server listens only on your own computer and only fetches the fixed public site `https://www.winntus.com/`. Development checks use npm packages listed in `devDependencies`.

## Development checks

Install the development tools once with `npm install`, then use:

- `npm test` to run automated checks for robots.txt rules, metadata parsing, crawl limits, and provider failures.
- `npm run lint` to run ESLint.
- `npm run format` to format project files with Prettier.
- `npm run format:check` to check formatting without changing files.

The server is split into `crawler.mjs`, `providers/`, and `routes.mjs`. `server.mjs` loads configuration and wires those modules together.

## What works without a website account

- **Public crawl:** starts automatically on first open. It reads robots.txt and sitemap where available, crawls up to 100 public pages, and checks title and description lengths, H1 structure, canonical tags, image alt attributes, duplicate titles, HTTP errors and internal links. It does not modify the site. Blocked URLs in robots.txt are skipped. Results are cached locally for 12 hours; use **Re-crawl 100 pages** to update sooner.
- **PageSpeed Insights:** runs a mobile Lighthouse lab test for the homepage when you refresh public data. This is a synthetic test, not actual visitor experience. Google’s shared no-key quota was exceeded during setup, so add a personal key for fresh results: create a key in Google Cloud, enable PageSpeed Insights API, then set `PAGESPEED_API_KEY` in `.env` and restart the app.
- **DataForSEO:** optional paid API estimates for organic monthly traffic, keyword rankings/search volume, backlinks and referring domains. Refresh is manual, results are cached locally for 12 hours, and the app asks before making an API refresh when credentials are present. API costs depend on the provider/account and should be checked before use.

The dashboard includes a **dated snapshot captured on Dec 1, 2026** from the public DataForSEO-based audit already run for Winntus. It is visible even when no API credentials are configured. Treat its numbers as an estimate snapshot, not a live feed; the app replaces them after a successful DataForSEO refresh.

## Add DataForSEO (optional)

1. Create a DataForSEO account and generate API credentials at [app.dataforseo.com/api-access](https://app.dataforseo.com/api-access).
2. Copy `.env.example` to `.env` in this folder.
3. Add your API login and password to `.env`, save, and restart `npm start`.
4. In the app, choose **Refresh public data** and accept the billable refresh prompt.

Do not put API credentials in `app.js`, `index.html`, screenshots, Git, or chat. `.env` is excluded from Git. The API requests use the India / English dataset; traffic and ranking positions are estimates from a third party index, updated on that provider's schedule.

## What needs the website owner

No tool can reveal exact visits or private search metrics from a public URL alone. The owner or an authorized administrator must grant property access for:

- **Google Search Console:** measured Google clicks, impressions, queries, page performance, indexing and Search Console Core Web Vitals.
- **Google Analytics 4:** measured sessions, acquisition channels, engagement and enquiry conversions, if those events have been configured.

This starter app does not implement Google OAuth or save Google credentials. Adding those private integrations requires the owner's authorization and a secure Google OAuth setup. If you do not manage Winntus, ask its owner or marketing/IT administrator to grant read access; there is no public workaround for that data.

## Data source notes

- DataForSEO endpoints: `dataforseo_labs/google/domain_rank_overview/live`, `dataforseo_labs/google/ranked_keywords/live`, and `backlinks/summary/live`.
- Google PageSpeed Insights API: `pagespeedonline/v5/runPagespeed`.
- No Google clicks, impressions, conversions or actual visitor counts are invented. The only ranking/traffic estimate shown before API setup is the attributed, dated snapshot in `snapshot.json`.
