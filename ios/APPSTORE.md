# App Store Submission — Epiphany iOS

Target: $2.99 paid app (no IAP code), TestFlight first. Status as of 2026-06-14.

## Approved 2026-06-23
v1.0 passed App Store review, live within 24h: https://apps.apple.com/app/epiphany/id6779522175
**SnapTrade phantom holdings/bad math bug was NOT fixed before this ship** — still needs a post-launch fix since real users will hit it.

## Ready
- Bundle `com.heyitsmejosh.epiphany`, team `QMM486NPYC`, v2.0.5, automatic signing
- Icons (light/dark/tinted 1024), launch screen, all privacy usage strings, no ATS exceptions
- Privacy policy live at https://epiphany.jaybulb.com/privacy
- Web-upgrade links removed from iOS Settings (guideline 3.1.1)

## One-time (App Store Connect → Business)
1. Accept the **Paid Applications agreement**
2. Fill in **banking + tax** info (required before a paid app can ship)

## Per-release
1. My Apps → "+" → New App: iOS, name "Epiphany" (fallback: "Epiphany Intelligence"),
   bundle `com.heyitsmejosh.epiphany`, SKU `epiphany-ios`, price **$2.99 (Tier 3)**
2. Xcode: Any iOS Device (arm64) → Product → Archive → Distribute → App Store Connect
3. TestFlight: install via internal testing, smoke-test login/map/markets/portfolio
4. Listing: screenshots from `npm run shots` (see App Store Screenshots below), description below,
   keywords, support URL https://epiphany.jaybulb.com,
   privacy URL https://epiphany.jaybulb.com/privacy.html
5. App Privacy questionnaire — declare, all "linked to you", none used for tracking:
   - Contact Info → Email Address (account)
   - Location → Coarse Location (map features)
   - Financial Info → Other Financial Info (portfolio, brokerage holdings)
   - User Content → Photos (avatar, optional)
6. App Review Information: **demo account email+password** (login is required),
   note: "Brokerage linking is optional; trading executes only in the user's own
   linked brokerage via SnapTrade, read-only without explicit enrollment.
   Location is used only to center the live map."
7. Submit. Expect 24–48h.

## Listing copy (no performance/return claims — guideline 2.3.1, securities rules)

**Subtitle**: Markets, maps, and money in one view

**Description draft**:
Epiphany is a personal intelligence dashboard. One app for the state of your world:
live markets, your portfolio, and what's happening around you.

- SITUATION — A live map of your area: earthquakes, flights overhead, traffic,
  weather alerts, wildfires, air quality, local events and places.
- MARKETS — Stocks, crypto, and commodities with pro-grade charts (Heikin Ashi,
  candles, baselines), technical indicators, and related news.
- PORTFOLIO — Net worth, holdings, budget, debt payoff, and goals. Link your own
  brokerage (read-only by default) to sync holdings automatically.
- AUTOPILOT — Optional automated trading through your own linked brokerage using
  technical signals. You set the cap; you can turn it off anytime.

**Keywords**: stocks,portfolio,markets,finance,budget,net worth,charts,crypto,map,tracker

## Review risk + fallback
Guideline 3.2.1 (financial trading) may trigger questions since trades execute via
SnapTrade. If rejected on this: resubmit with the Autopilot card in display-only
mode on iOS (enrollment stays on web) — small change in AutopilotSection.swift.

## Deferred
- StoreKit 2 subscription ($1.99/mo) replacing the paid-app price — needs App Store
  Server API receipt validation endpoint mapping transactions to `isPro`.

## App Store Screenshots

Run `npm run shots` on a Mac. It takes five 1320×2868 screenshots on the iPhone 17 Pro Max simulator with sample data
(`UITEST_DEMO`, so no real account is shown), copies them to `ios/screenshots/appstore/` and `public/screenshots/`,
remakes the book art and the link preview banner (`public/og.png`, or run `node tools/gen-og.mjs` alone), retakes the two
landing page pictures from the live site with a sample user (`scripts/landing-shots.mjs`, needs
`npx playwright install chromium` once), tries the App Store Connect upload (with copies resized to 1284×2778 for the
6.5 inch slot), then commits and pushes.

1. **Map**: the live map with search, filters and nearby places.
2. **Markets**: stocks, crypto and commodities.
3. **Stock detail**: one stock's chart and key figures.
4. **Portfolio**: the sample user's accounts, holdings and budget.
5. **Settings**: the sample user's profile and app settings.

