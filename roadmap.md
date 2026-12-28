# Roadmap

Open work only, grouped by area. Finished work, the Mobbin passes and the old ingest logs are in
[docs/reference/roadmap-history.md](docs/reference/roadmap-history.md). Versions follow CLAUDE.md: a feature is a minor, a fix is a patch.

## Needs Joshua (an account, a key or a decision)
- [ ] **Web Pro checkout and Google sign-in follow-ups** (2026-11-30): web checkout, Google sign-in and a first real subscription were verified end to end. Open: device QA of Google sign-in on iPhone and Mac (the native=1 route); the pricing copy now says the trial and renewal terms (8d03c0d); stale Stripe webhooks for the hikko, intake and bookrank hosts should be removed; Joshua to decide whether Stripe payouts switch from manual to automatic.
- [ ] **Native Pro purchase** (2026-11-30): StoreKit purchase for Pro is in the code on both apps: `Shared/ProPlans.swift` (SubscriptionStoreView, claimed through `/api/iap`), opened from iOS `ios/Views/SettingsView.swift` and macOS `macos/Views/SettingsView.swift`. No native link to web checkout remains. The App Store row below (2026-12-21) records 6.13.0 as submitted for iPhone and Mac, and 6.11.0 as live. That row also has 6.11.0 submitted on 2026-11-25 (build 202611251954), ahead of the planned 2026-11-29 date because Joshua said yes to going early. This code is dated 2026-11-30, so 6.11.0 should not contain it. Not confirmed from the repo: that the 6.13.0 builds were made from a commit that has this code, and that both subscriptions are on the iPhone submission (the roadmap notes them on the Mac one). App Store Connect, read 2026-12-22: iPhone 6.13.0 is waiting for review, Mac 6.13.0 is in review, and 6.11.0 is live on both. The two Pro subscriptions were IN_REVIEW on 2026-12-21 (they were MISSING_METADATA on 2026-11-30), so their review screenshots are done. Still open, outside the repo: the two checks above in App Store Connect and the build history, since the upload does not show which commit it was built from. Joshua's account.
- [ ] **Free app + Stripe Pro in app** (Joshua, 2026-11-25): Apple allows a Stripe link-out only on the US storefront; elsewhere Pro needs a StoreKit subscription (no subscription group existed in ASC on that date). 6.11.0 adds a Get Pro link to Stripe on the US storefront (iPhone and Mac Settings, lands on /?pro=1). The plan was to ship 6.11 from 2026-11-29; it was submitted early, on 2026-11-25. Per the App Store row below, 6.11.0 is now live, the price is $0 and EPIPHANY_FREE_SINCE is set. Still open: other storefronts show no purchase button until the native Pro purchase above ships.
- [ ] **Trading:** IBKR Canada login lost (application started 2026-09-06, approval never recorded). The 2FA SMS codes go to a phone Joshua no longer has, and he will not call support. Path: open IBKR's free trial paper account, log into IB Gateway (`~/Applications/IB Gateway 10.50`), then start the Mac runner `scripts/ibkr-live.py`, which now reports to epiphany.jaybulb.com. Then write `server/api/broker/ibkr.js` like `alpaca.js` and swap it into `morning-run.js:runLive()`. Alpaca rejects Canadians; SnapTrade and Wealthsimple stay read only.
- [ ] **Live autopilot caps:** live mode caps a trade at $50 but SSO is about $70 and BIL about $91, so Trend 2x buys nothing. Size by `allocation` % of balance, then rerun `impact-test` (local CRON_SECRET is stale).
- [ ] **App Store:** 6.13.0 for iPhone and Mac (Pro Monthly and Yearly with their subscription group in the Mac submission) was SUBMITTED 2026-12-21. The iPhone build was rejected by an automated check for a missing Terms of Use link; the link was added and it was resubmitted the same evening (WAITING_FOR_REVIEW). The Mac build and both Pro subscriptions are IN_REVIEW; the Mac description still lacks the Terms link (add it if rejected, or on the next version). 6.11.0 history: submitted for iOS and Mac on 2026-11-25 (build 202611251954, Joshua's yes past the week gate). Done 2026-12-18: 6.11.0 is live, the price is $0 and EPIPHANY_FREE_SINCE is 2026-12-19T19:53:54Z. Status on 2026-12-24 (read from App Store Connect today, confirmed by the owner): iPhone 6.13.0 is live, Mac 6.13.0 is waiting for review, and 6.11.0 is live on both. That read did not cover the Pro subscriptions. Still open: the native Pro purchase above, until then only US users can reach checkout from the app.
- [ ] **6.13.0 review** (2026-12-21): the iPhone app was rejected by an automated check for no Terms of Use link in the description. Link added, resubmitted the same evening, same build. On 2026-12-24 the iPhone 6.13.0 went live; the Mac build is still waiting for review. The Mac description still lacks it (locked while in review): add it if the Mac is rejected, or on its next version.
- [ ] **App icon:** the new mark is a map pin with rising bars. The SVGs, the `.icon` files, the splash and every PNG are done. Left: new App Store screenshots with the new icon (see the Refresh screenshots item).
- [ ] **Keys:** Brave Search or Google CSE (without one, People finds only names on Wikidata and Wikipedia), an AI provider for People summaries such as Qwen (the three `PEOPLE_AI_` settings in `docs/API.md`), FRED (macro series), a new Yelp key (Fusion went paid).
- [ ] **SnapTrade:** confirm billing in the dashboard; manual refreshes may be billed per call (sync asks at most every 3 hours per user).
- [ ] **Statements:** re-upload June 2026 and upload April 2026 from the Wealthsimple Cash account.
- [ ] **Sign in on iOS** with Google: the code is done for iPhone and Mac, and Google is the only provider in the apps (Joshua's call: no Facebook app for now). Open: test Google on a real iPhone. The web Facebook button is still commented out, and the watch signs in with email and password only.
- [ ] **Predictions** (Polymarket, Kalshi, Wealthsimple Predict): integrate or build?
- [ ] **Stale App Store links** (P1): every link in code points at id6779522175. Which page has an old one?
- [ ] **Promo video** like the Joshua Tree one, for the README and landing: which video is the model?
- [ ] **Main feature:** Markets or the map? Working answer: the map, with markets second. Web, iPhone and Mac already open on it, and the web search and share text now matches the landing (the watch has no map). Open: Joshua to confirm, and the screenshots are not yet read (notes 2026-11-23; `notes/attachments/2026-11-23/22738-*.png`, not in this repo).

## Portfolio and money
- [ ] Pilots, next: congress trades and push alerts for new filings (web v1 shipped 6.7.0: six investors' top 10 from their latest 13F, return since the quarter ended against the S&P 500, holdings you share). The iPhone and Mac card is in the code (`Shared/PilotsCard.swift`), not yet in a shipped build; the watch has none. All three mark a pilot when a newer filing appears. All three can also notify you, from a switch on the card (in the code; the iPhone and Mac one is not yet shipped). The web one checks only while Epiphany is open and is hidden on Android; the watch has none. Instant push needs an APNs key. Congress trades are not started.
- [ ] Sync statements from Wealthsimple instead of uploading PDFs. The code is in: the Plaid bank link saves one statement per month and refreshes on its own (web, iPhone and Mac; the watch has no statements). Open: Joshua to connect Wealthsimple under Settings (Bank account on the web, Bank statements in the apps) and confirm the months arrive. A month with an uploaded PDF keeps the PDF.
- [ ] Teach the statement parser the TFSA statement (contributions, withdrawals, buys, sells).
- [ ] From the daily snapshots: net worth over time, rate of return with a custom range, against the S&P 500 over 1M/3M/YTD, a monthly returns grid, hit rate. They wait on weeks of snapshots. Web: built in the Portfolio tab (`PerformancePanel`). iPhone and Mac: the same card is in the code (`Shared/Performance.swift`), not yet in a shipped build. Watch: its own page is in the code (`watchos/Views/PerformanceView.swift`), with an email and password sign-in, not yet in a shipped build.

## Markets and stocks
- [ ] Mac Markets: a Mobbin pass. (The portfolio section is gone, it lives in Portfolio; search, filter, links, refresh and back are Liquid Glass. Macro and crypto charts can be dragged to read a point, show dates, a spinner while loading and a line when there is no data (in the code, not yet shipped). An empty list or filter says so, and the page has a Refresh button when nothing loads. Open: compare the page with current apps on Mobbin.)
- [ ] Push notifications with the phone locked: price alerts, severe weather nearby, M4+ quakes, wildfires, bill reminders. The iPhone and Mac apps now do all five on the device (no web or watch), and iOS decides when the background check runs. Still open: instant server push, which needs an APNs key.
- [ ] Rerun `backtest.py watchlist`, `etfs`, `sp500` and `btc-years`, then `whitepaper`: the winner table is generated from results.json, but its numbers were copied from the saved `tradingview/results-*.txt` runs, so they are rounded.
- [ ] Ticker bar: Wall Street tape look (dotted font).
- [ ] Push notifications with the phone locked: price alerts, severe weather nearby, M4+ quakes, wildfires, bill reminders.
- [ ] Chart metric tabs, next: web, iPhone and Mac have Price, Market Cap and P/E tabs on the stock chart (Yahoo's history by quarter, with older year ends; they follow the chart's range, with anything under a year showing the past year; the watch has no chart). Open: check on live data how far back Yahoo's year ends go; a full 10 years may need another source.
- [ ] Move the last WHITEPAPER benchmark table from `backtest.py` (the Double 7s winner table: stocks, index funds, watchlist, Bitcoin) into results.json when the watchlist and Bitcoin are rerun. The S&P 500 and sp-century tables are done.

## Mobbin: stock view (2026-11-20: Robinhood, TradingView, Yahoo Finance, Apple Stocks, Webull, Public, Stock Events, moomoo)
| Gap | Apps | Size | Status |
|---|---|---|---|
| Drag the chart and the header price, change and date follow the finger | Robinhood, Apple Stocks, Public, Webull | S |done 6.10.0 |
| Change line matches the range: "+$X (Y%) past year", not always today | Public, Robinhood | S |done 6.10.0 |
| Previous close as a dotted line on intraday charts; market status line (open, at close, after hours) | Apple Stocks, Yahoo, TradingView | S | done, 6.12.0: web, iPhone and Mac (dotted line with its price on Live, 1m and 1D; a session line under the price, none for crypto); the watch has no chart |
| Who holds it: Pilots investors that own the stock, with their weight | moomoo (13F insights) | S | open |
| Sections as tabs (Overview, News, About) instead of one long scroll | TradingView, moomoo, Yahoo | M | open |

## Map
- [ ] Incidents like a local gas line fire: find a feed that carries them.
- [ ] Place sheet: what else to show beyond hours, phone, website, address and directions.
- [x] Map overlay UI from the design kit. (Layer toggles and map style are in Settings; the controls are restyled on web, iPhone and Mac, and so are the web map pop-ups, zoom buttons, map credit and error screen; the watch has no map. In the code, not yet checked on real devices.)
## Apps and settings
- [ ] Mac app: a full end-to-end test pass. Confirm Pro checkout works and shows the right price. The tests are written (`MacEndToEndTests` for the sections and the Pro screen, `ProPlansTests` for the prices and a test purchase) but CI only builds the Mac app. Open: run both on a Mac with the commands in `macos/CLAUDE.md`, then check Portfolio signed in and one sandbox purchase by hand.
- [ ] Refresh screenshots (App Store via fastlane UITEST_DEMO, README, landing) once the icon lands. The script and notes are up to date, and the script now takes the landing pictures too (`scripts/landing-shots.mjs`, not yet run). Open: run `npm run shots` on a Mac and look at the new pictures.

## QA (2026-12-07)
- [ ] Run the iPhone app (no simulator on this Mac). The Mac windows were checked from photos on 2026-12-21; the map location button now has its permission. On iPhone, `testTheLocationButtonFindsYou` in `ios/UITests/PaywallTests.swift` presses it on GitHub's simulator and keeps three pictures. On the Mac, the test of the same name in `macos/UITests-mac/MacEndToEndTests.swift` does this with the Mac's real location, and the button now says why when it has none. Open: look at the iPhone pictures, and run the Mac test with the command in `macos/CLAUDE.md` (CI only builds the Mac app).

## Ingested 2026-11-29
- [ ] UI and icon inspiration (screenshots notes/attachments/2026-11-29/23373-*.png)

## Ingested 2026-12-07
- [ ] SnapTrade billing keeps failing, fix it permanently. The November bill is now paid, and it confirms manual refreshes are billed per call ($0.05 each, 15 in November). Details in the vault, `snaptrade.md`. Refreshes are already limited in code (2026-12-17); the next bill confirms the fix, so it stays open.

## Ingested 2026-12-17
- [ ] **RBC via Plaid**: full access requested 2026-12-21, Plaid answers in 2 to 3 business days. Once approved: check RBC under Institutions, OAuth institutions in the Plaid dashboard, then Settings, Bank statements, Connect bank in the Mac app, and confirm Wealthsimple and RBC both show. The application says bank linking is on for the owner's account only and has no multi-factor step, so tell Plaid before opening it to customers.

## Ingested 2026-12-22
- [ ] (Note "Epiphany") Mac app lags badly while resizing. Should be fluid. (The map's pins, planes and rain radar, the Markets ticker and the People connections graph no longer redraw on every frame of a resize. In the code, not yet in a shipped build. `macos/Tests/ResizeTests.swift` times a resize of the map and Markets, but CI only builds the Mac app. Open: run it on a Mac with the `EpiphanyTests` command in `macos/CLAUDE.md`, then ship.)
- [ ] (Note "Epiphany") Mac: make the nav bar more native and integrated. In the screenshots it is a floating five-tab bar that covers the content behind it.
- [ ] (Note "Epiphany") Mac Settings UI needs an overhaul, "this is a mess". The screenshot shows Map Sources: a long stack of toggle cards, with the Flights checkboxes (Passenger, Cargo, Military, Private) floating centred and out of line. Local screenshot: notes/attachments/2026-12-22/24519-1.png
- [ ] (Note "Epiphany") Portfolio should have the value up top, and account information, spending etc. below. Today Accounts sits above Total Value. Local screenshot: notes/attachments/2026-12-22/24519-2.png
- [x] (Note "Epiphany") Statements: improve the UI and list them chronologically. Show the month name and year, not the file name (now October.pdf, Jan26.pdf, March_2026.pdf). Give the area some padding, and maybe its own view. Local screenshot: notes/attachments/2026-12-22/24519-4.png
- [ ] (Note "Epiphany") Get native statement syncing working. Right now it is all manual, every month. Same goal as the open Wealthsimple sync item.
- [ ] (Note "Epiphany") Icon bump. Same as the open App icon item.

## Ingested 2026-12-25
- [ ] (Note "Epiphany") App Store optimization, and refresh the banner etc. (2026-12-25: new search keywords, promotional text and a plainer "Map" heading in the description are in `metadata/version/next/en-CA.json`, not yet sent to App Store Connect. Open: the link preview banner `public/og.png` still says "Everything in your world." while the site says "Your world, on one screen.", and new screenshots. `tools/gen-og.mjs` now draws a new white banner with the site's line, but it has not been run yet: run `npm run shots` on a Mac for both, or `node tools/gen-og.mjs` for the banner alone.)
- [x] (Note "Epiphany") Refresh white paper.
