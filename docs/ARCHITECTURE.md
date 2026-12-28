# Architecture

Epiphany is a personal intelligence dashboard for your money, location, and markets. The web app runs on Cloudflare Workers. The native apps (iOS, macOS, watchOS) talk to the same backend API. Everything is real-time where possible and cached where it needs to be.

## How it runs

**Web**: A visitor lands on epiphany.jaybulb.com and loads a Vite React app that the Cloudflare Worker serves as static assets. The React code lives in `/src` and talks to the API via `/api`. Unauthenticated visitors see the landing page. Authenticated users get a tabbed dashboard with a live map, markets list, portfolio view, and settings.

**iOS/macOS**: A native SwiftUI app in `/ios` and `/Shared` (cross-platform Swift models). At launch, it authenticates with the backend API, then preloads stock prices, portfolio data, and market indicators. The app stores session cookies and credentials in the system keychain. All rendering is SwiftUI; no WebView except for SVG avatar rasterization.

**Backend**: The Worker entry is `worker/index.js`, which hands `/api/*` to the gateway at `api/gateway.js`. The gateway statically imports the critical routes (auth, stocks-free, markets, latest). Everything else lazy-loads, so one bad endpoint doesn't take the whole API down. Data lives in Upstash KV (through `getKv()` in `server/api/_kv.js`) and in the spark-api Worker's D1 database for watchlists, alerts and portfolio history.

## API gateway

| File | What it owns |
|---|---|
| `api/gateway.js` | Single entry point, routes all `/api/*` requests. Critical routes statically imported (auth, stocks-free, markets, latest). Non-critical routes lazy-loaded. Blocks bot user agents with a 403 |

## Authentication and users

| File | What it owns |
|---|---|
| `server/api/auth.js` + `server/api/auth-helpers.js` | Email/password login and registration, plus social sign-in. Sessions live in KV under `session:<token>` for 30 days, and login sets a session cookie. Email verification tokens last 24 hours |
| `server/api/iap.js` | Validates Apple in-app purchase receipts. Premium tier is Stripe on web, undefined on native (Guideline 3.1.1 exposure). Gate logic lives in `server/api/gates.js` |

## Core market data

| File | What it owns |
|---|---|
| `server/api/stocks-free.js` | Yahoo Finance quotes, free tier, no key needed. Cached 60s. Used by web and watchOS |
| `server/api/stocks.js` | Yahoo Finance with premium features (FMP override if `FMP_API_KEY` is set). iOS/macOS use this. Returns quotes, market cap, P/E ratio, 52-week highs/lows |
| `server/api/prices.js` | Historical price data for a symbol (date range + OHLCV). Cached 60s |
| `server/api/markets.js` | Index snapshot: S&P 500, Nasdaq, Dow Jones, crypto, commodities. Cached 60s. Built from live price calls + manual calculation |
| `server/api/commodities.js` | Gold, silver, crude oil spot prices via Alpha Vantage and other sources. Cached 300s |
| `server/api/crypto.js` | BTC, ETH, major alts via a public API. Cached 60s |
| `server/api/fear-greed.js` | CNN's fear and greed index. Cached 300s |

## Portfolio and brokerage

| File | What it owns |
|---|---|
| `server/api/portfolio.js` | Get/PUT user portfolio (holdings, accounts, budget, debt, goals). Stored in Upstash KV under `portfolio:<userId>`. Web and mobile both call this |
| `server/api/portfolio-history.js` | Daily portfolio snapshots for charting net worth over time. Stored in the spark-api D1 database (`portfolio_history`) |
| `server/api/statements.js` | Bank statements parsing. User uploads CSV files; the backend normalizes them into a standard format. Stored in KV (`statement-file:<id>`, `category-rules:<userId>`) |
| `server/api/watchlist.js` | GET, POST and DELETE favorite stock symbols per user. Stored in the spark-api D1 database. Symbols are 1 to 5 characters: letters, digits or dots |
| `server/api/alerts.js` | Price alerts: a symbol, a target price and a direction (`above` or `below`). Stored in the spark-api D1 database |
| `server/api/broker/` | SnapTrade multi-broker sync (read-only). POST /api/broker/sync pulls holdings + balances from connected Wealthsimple/Alpaca/IBKR, stores snapshot in KV (holdings and cash carry currency; snapshot adds CAD totals, netWorthCad and an fxMissing flag). GET returns the latest snapshot. Wealthsimple OAuth, Alpaca API key, IBKR coming. Paper trading via Alpaca (`/api/broker/signal`). Morning run (`/api/broker/morning-run.js`) is a cron job running weekday opens: one Trend 2x signal from SPY against its 200 day average moves each user to SSO or BIL (`trend2x()` in `src/utils/indicators.js`), with the live caps unchanged. `autopilot.js` stores per-user Autopilot settings (Premium) |
| `server/api/broker/morning-run.js` | Weekday cron (Bearer CRON_SECRET) that runs Trend 2x for every enrolled Autopilot user: SPY's price against its 200 day average picks SSO (above) or BIL (below), sells the other side and buys the target. Paper mode books the switch in KV; live mode is off unless `EPIPHANY_ALLOW_LIVE_TRADES=true` (`broker/_live.js`, which also gates `ws-signal`), and if on keeps the $50 per trade and 20 fill caps and reverts to paper at the cap. Tests in `tests/api/morning-run.test.js` |
| `server/api/broker/ibkr-report.js` | Bridge from the Mac IBKR runner: POST appends its fills to the owner's `trades:` log (deduped on ts, symbol, side) so the Autopilot screen shows them, GET returns the Autopilot `enabled` flag as the runner's kill switch. Secret gated, one owner from `IBKR_REPORT_USER_ID`, closed when unset. Tests in `tests/api/ibkr-report.test.js` |
| `server/api/alerts-check.js` | Cron every 15 minutes (Bearer CRON_SECRET). Checks every untriggered price alert against live quotes, flips the crossed ones first, then emails each owner once through Resend. Tests in `tests/api/alerts-check.test.js` |
| `server/api/broker/crypto-paper.js` | Daily cron (12:00 UTC, every day, so weekends too). BTC against its 100 day average: above holds BTC, below sits in cash. Paper only, sized at allocation % of a virtual $10,000, for users with Autopilot on and `allowCrypto`. Fills go to the same `trades:` log |

## People, ontology, events

| File | What it owns |
|---|---|
| `server/api/people.js` + `server/api/people-index.js` + `server/api/people-crossref.js` | People search: Brave or Google when a key is set, otherwise Wikidata (people, photo, social accounts) and Wikipedia, which need no key. Index stores recent searches. Crossref pulls social links (Twitter, LinkedIn, etc). Stored in KV under `people-index:<userId>` and `people-crossref:<userId>:<personId>` |
| `server/api/people-import.js` | Import contacts from iOS Contacts app (web only via file upload, native via native API). Normalizes and stores |
| `server/api/ontology.js` | Personal knowledge graph. Typed objects (asset, person, event, place, account, transaction, note, alert, decision) with relationships (owns, located_at, mentions, related_to, caused_by, part_of). CRUD via API. Stored in KV under `ont:<userId>`. Types live in `src/lib/ontology.js` |

## Live situation data

| File | What it owns |
|---|---|
| `server/api/earthquakes.js` | USGS real-time earthquake data. Cached 300s |
| `server/api/weather.js` | MET Norway forecast (free, global, no key, paid apps allowed). Cached 300s |
| `server/api/weather-alerts.js` | NOAA active alerts (US), Environment Canada (CA), MET Norway severe weather (global). Cached 300s |
| `server/api/flights.js` | Flight tracking via third-party API. Real IATA codes and route. Cached 120s |
| `server/api/incidents.js` | Police incidents, fire calls, traffic events. Sourced from various public APIs. Cached 600s |
| `server/api/events.js` | Concerts, sports, festivals. Cached 600s |
| `server/api/local-events.js` | Nearby venues and events (restaurants, gas, parks). Uses Yelp API (free tier, photo/review only). Cached 600s |
| `server/api/crime.js` | Crime incidents near a coordinate. Cached 3600s |
| `server/api/traffic.js` | Estimated congestion (time-based heuristic) plus DriveBC active road events. Cached 300s |
| `server/api/wildfires.js` | Active wildfires via EONET/NASA. Cached 1800s |
| `server/api/places.js` | Geocoding and reverse geocoding via Nominatim. Cached 600s |
| `server/api/venue-details.js` | Yelp venue photos, reviews, hours. Cached 86400s |

## News and macro

| File | What it owns |
|---|---|
| `server/api/news.js` | News feed. Google News RSS + GDELT as fallback. Cached 300s. iOS/web both use this |
| `server/api/daily-brief.js` | AI-generated market summary (gainers, losers, summary text). Uses an LLM API. Cached not stored; fresh per request but same format as iOS native brief |
| `server/api/macro.js` | Macro economic indicators (unemployment, inflation, Fed rate, etc). Cached 3600s |
| `server/api/reddit.js` | Trending Reddit posts (finance subreddits). Cached 300s |
| `server/api/sp500.js` | S&P 500 constituents + performance. Cached 3600s |

## Web client (React)

| File | What it owns |
|---|---|
| `src/App.jsx` | Main entry point. Renders login or dashboard based on `useAuth()` state. Handles all tab navigation, data preload on launch. Imports all major hooks and panels |
| `src/pages/LandingPage.jsx` | Unauthenticated landing page. Device frame mockups, feature summary. Not interactive, just marketing |
| `src/pages/AuthPage.jsx` | Login/register/reset-password flow. Links to auth page components |
| `src/components/LoginPage.jsx` | Email/password form. Local form state validated client-side. On submit, calls `useAuth().login()` |
| `src/components/FinancePanel.jsx` | Net worth, debt, goals, budget editor. Biggest component (~1600L). Tabs for each section. Calls `usePortfolio()` for state |
| `src/components/MarketsPanel.jsx` | Stock/commodity/crypto list with search, sort, filters. Inline portfolio box. News drawer with peek/expand. Calls `useStocks()` and `useNews()` |
| `src/components/SituationMonitor.jsx` | Map event timeline (earthquakes, flights, incidents, weather, crime, traffic). Calls `useSituation()` which polls all those endpoints |
| `src/components/LiveMapBackdrop.jsx` | MapLibre GL JS map, 8 toggleable layers (flights, earthquakes, incidents, crime, events, weather, traffic, wildfires). Manages map state and clustering. ~1400L. Yelp venue search integration |
| `src/components/MarketsPanel.jsx` + `src/components/StockDetail.jsx` | Stock detail sheet with charts (line, area, candlestick, Heikin Ashi). Technical indicators (SMA, EMA, RSI, MACD). Trading signals |
| `src/components/` | 26 additional components: AlertsPanel, CommandBar, DailyBrief, EpiphanyFinance, PeoplePanel, Settings, NewsWidget, WeatherWidget, Ticker, Statements, etc. Each is a self-contained panel or overlay |
| `src/hooks/` | 22 custom hooks. Each owns one data domain: `useStocks()`, `usePortfolio()`, `useAlerts()`, `usePolymarket()`, `useSituation()`, `useLivePrices()`, `useOntology()`, `usePeopleIndex()`, `useAuth()`, `useWatchlist()`. All use `useVisibilityPolling()` instead of raw `setInterval` |
| `src/utils/` | Shared logic: `formatting.js` (currency, relative time), `math.js` (Monte Carlo, technical analysis), `broker.js` (trade adapter for cTrader/TradingView alerts), `recommendations.js` (allocation suggestions), `financeData.js` (normalization) |
| `src/layouts/DesktopLayout.jsx` + `src/layouts/MobileLayout.jsx` | Responsive desktop vs mobile layout wrapper. Desktop has sidebar nav + panels. Mobile has tab bar + drawer |

## iOS/macOS native

| File | What it owns |
|---|---|
| `ios/EpiphanyApp.swift` | App entry point. Sets up AppState, shows splash, restores auth on launch, manages onboarding |
| `ios/ContentView.swift` | Tab navigation container (Situation/Markets/Portfolio/Settings). Preloads all market data in parallel at launch |
| `ios/Views/SituationView.swift` | MapKit map with 8 toggleable layers. Venue search. Hardcoded map layers per user setting |
| `ios/Views/MarketsView.swift` | Markets list + inline portfolio summary. Stock detail sheets. News drawer. TickerBarView (horizontal scrolling ticker) |
| `ios/Views/PortfolioView.swift` | Spending forecast chart, holdings, budget breakdown, debt/goals calendar, statements import |
| `ios/Views/SettingsView.swift` | Account profile, avatar, subscription tier, Tally integration, logout. Brokerage connection for sync |
| `ios/Views/AlertsView.swift` | Price alerts list and create sheet |
| `ios/API/EpiphanyAPI.swift` | All HTTP calls. Session cookies (shared cookie storage). Methods for every endpoint (stocks, portfolio, sync, auth). Error handling with user-facing messages. Implements retry logic for transient failures. ~1000L |
| `ios/Models/AppState.swift` | @Observable shared state object. User, portfolio, watchlist, alerts, UI state flags. Avatar persistence to disk. Keychain integration for credentials. ~680L. Core store for the entire app |
| `ios/Models/` | 8 Swift model files for Codable types: Stock, User, Portfolio (FinanceData), SituationData (earthquakes, flights, incidents, etc). All match the API response JSON |
| `ios/Services/TallyService.swift` | Tally (BNPL) API client. Stores credentials in Keychain. Fetches next payment date + amount |
| `ios/Helpers/` | SVGRasterizer (WKWebView-based SVG-to-UIImage), helpers (formatting, colors, palette), device-frame script for screenshots |
| `Shared/` | Swift files shared between iOS and macOS. watchOS takes only `Performance.swift` (the sums for its performance page): it computes no signals and shows what `watchos/Models/WatchAPI.swift` reads from the server. Data models: FinanceData, Portfolio, Holding, SituationData, NewsArticle, etc. Indicator calculations (SMA, EMA, RSI, MACD, Heikin Ashi). Shared UI components where applicable |
| `Shared/PaperAutopilotCard.swift` | Display-only Autopilot status card on iOS (Settings) and macOS (Portfolio): running or off, paper or live, what runs when, last trade. No manual orders, no live switch, no enrollment, which stays on the web (App Review fallback, Guideline 3.2.1). The full `AutopilotSection` stays hidden. watchOS has no Autopilot screen |
| `Shared/PilotsCard.swift` | Pilots card in Portfolio on iOS and macOS, read only from `/api/pilots`, mirrors `src/components/PilotsCard.jsx`. Hidden when the filings can't load. Its switch (off by default) turns on a notification for each new filing, posted on the device by `Shared/AlertWatcher.swift`; the web's own switch checks only while Epiphany is open. watchOS has no Pilots |
| `Shared/CongressCard.swift` | Congress trades card under Pilots on iOS and macOS, read only from `/api/congress` (US House only), mirrors `src/components/CongressCard.jsx`. Hidden when the reports can't load. watchOS has none |

## Android, Windows and Linux

`kmp/` is one Kotlin app for all three, and it does not match the web. It has email sign-in, holdings and account balances (read only), brokerage connect and disconnect, the Fear & Greed score and the S&P 500 list. Pressing a company in that list shows its past year as a line chart with the web's Long, Hold or Short signal (`Indicators.kt`, which mirrors `signal()` in `src/utils/indicators.js`). It has no map, live prices, other chart types or ranges, alerts, people, Autopilot or Pro purchase. The "native release" workflow builds it, on demand or on a `native-v*` tag.

## CLI

| File | What it owns |
|---|---|
| `cli/epiphany-tui.mjs` | Terminal dashboard. Node.js. Reads portfolio from Upstash KV via the API. Renders an ANSI dashboard with net worth, holdings, balances. Single email argument or EPIPHANY_EMAIL env var |

## Testing

| File | What it owns |
|---|---|
| `src/App.test.jsx` | Trading simulator unit tests (position sizing, P&L, Kelly criterion). No API mocking; pure math |
| `src/hooks/useStocks.test.js` | Mock fetch, test symbol batching and retry logic |
| `src/hooks/usePolymarket.test.js` | Mock fetch, test market validation and link parsing |
| `src/hooks/useSituation.test.js` | Mock API responses, test geolocation caching |
| `src/components/Ticker.test.jsx` | Ticker animation state machine |
| `src/utils/math.test.js` | Option pricing, Fibonacci targets |
| `src/lib/ontology.test.js` | Object/relationship creation and validation |
| `ios/Tests/` | 5 XCTest suites for iOS models and calculations (Heikin Ashi, indicators, watchlist, app state) |
| `ios/UITests/` | Screenshot capture for App Store via `PreviewScreenshot.swift` |

## Configuration and deployment

| File | What it owns |
|---|---|
| `vite.config.js` | Vite bundler config. PWA plugin, compression, environment variable loader for statements preview payload |
| `wrangler.jsonc` | Cloudflare Worker config. Entry `worker/index.js`, custom domains, the `ASSETS` and `BLOB` bindings, one cron trigger, `*/15 * * * *` (the account is at the Workers Free cap of 5). `worker/schedule.js` picks jobs by the scheduled time: 08:00 UTC weekdays `/api/cron`, 14:30 UTC weekdays (9:30am ET) `/api/broker/morning-run`, 12:00 UTC daily `/api/broker/crypto-paper`, and every tick `/api/alerts-check` |
| `vitest.config.js` | Vitest test runner config |
| `eslint.config.js` | Eslint rules for the web codebase |
| `stripe.config.js` | Stripe price ID mapping (starter/pro tiers) |
| `src/config/` | Feature flags and user-specific data. `features.js` maps feature names to tiers. `userProfile.js` holds demo data |

## Gotchas

**Brokerage trading is paper-only on the public demo.** The morning-run cron places orders on Alpaca paper, not live. Wealthsimple and IBKR are read-only sync only; no write path.

**Performance: live prices poll every 60 seconds** (market hours only, via `useVisibilityPolling`). If a tab is hidden, polling pauses and resumes on visibility. Never use raw `setInterval`.

**iOS Keychain holds stored credentials, such as the Tally login.** Biometric gating lives in `Shared/BiometricAuthService.swift`.

**Map layers are many.** SituationMonitor/LiveMapBackdrop fetch from 8+ endpoints in parallel. If one 503s, the map stays responsive and that layer shows stale data from the last successful fetch.

**Statements parsing is lossy.** CSV upload normalizes bank/brokerage exports into a common format (date, description, amount, category). Human review is expected; the system can mis-categorize transactions.

**SVG avatars on web** are converted to PNG on iOS because SwiftUI can't render SVG natively. WKWebView rasterizes at 512x512 and caches the result.

## macOS native

| File | What it owns |
|---|---|
| `macos/OnboardingView.swift` + `macos/OnboardingSlides.swift` | Shared onboarding UX with iOS. Same three-screen flow (accounts, holdings, spending overview) |
| `macos/UITests-mac/MacScreenshot.swift` | Screenshot capture for App Store macOS submission |
| `macos/scripts/screenshot.sh` | Helper to automate screenshot collection |

## watchOS

| File | What it owns |
|---|---|
| `watchos/EpiphanyWatchApp.swift` | Watch app entry point. Single complication: current portfolio value. Fetches live data every 15 minutes or on screen wake |
| `watchos/Views/PerformanceView.swift` | Net worth and performance page from `/api/portfolio/history`, with the watch's email and password sign-in. The other pages need no account |

## Widgets

| File | What it owns |
|---|---|
| `widgets-ios/MonicaWidgets.swift` | iOS lock screen and home screen widgets (iOS 17+). Small lock screen widget shows portfolio value. Medium/large show markets list |
| `widgets-ios/Providers/` | Data providers for each widget. MarketsProvider fetches live quotes for the widget display |
| `widgets-macos/EpiphanyMacWidgets.swift` | macOS widget (menu bar or Notification Center). Shows portfolio snapshot |

## Public web assets

| File | What it owns |
|---|---|
| `index.html` | Root HTML entry point for the Vite app. Loads React into a div, meta tags for PWA |
| `public/onboarding.js` | Legacy onboarding logic, not used in current version |
| `public/privacy.html` + `public/tos.html` | Privacy policy and terms of service pages |

## Test suites

| File | What it owns |
|---|---|
| `tests/` | Integration tests: debt payoff calculations, Heikin Ashi charting, indicator accuracy, worker request handling |

## Utility scripts

| File | What it owns |
|---|---|
| `scripts/check-no-teal-purple.py` | Linter: scans CSS/JS for hardcoded teal/purple colors (design system violation). Part of pre-commit check |
| `scripts/e2e-upgrade.mjs` | End-to-end test: simulates user upgrading from free to paid tier |
| `scripts/landing-shots.mjs` | Retakes the light and dark landing page pictures from the live site with a sample user. `npm run shots` runs it |
| `scripts/kv-portfolio-edit.sh` | Manual KV editing for admin. Fetch, edit, push portfolio JSON |
| `scripts/rotate-keys.sh` | Walks through rotating the Stripe, spark-api and Upstash secrets. Not automated; manual run only |
| `scripts/sync-version-badges.js` + `scripts/sync-version.sh` | Keep README version badge, package.json, and CLAUDE.md in sync |
| `scripts/tv-signal-agent.js` | TradingView webhook agent. Receives alerts and places Alpaca paper orders |
| `scripts/ibkr-run.py` | Double 7s on 16 index and sector ETFs through local IB Gateway (port 4002). Prints the plan; `--go` sends DAY market orders, 10% of `--sleeve` each, max 10 positions. Refuses non-demo accounts unless `--live`. Writes `tradingview/ibkr-state.json` |
| `scripts/ibkr-live.py` | Long-running runner: polls the account every 60s, macOS notifications on moves, runs `ibkr-run.py --go` once a day at 3:45pm New York and `ibkr-trend.py --go` once a day in the 3:45 to 4pm window, logs to `~/Library/Logs/EpiphanyIBKR.log` |
| `scripts/ibkr-trend.py` | Trend 2x as its own $100k sleeve next to Double 7s: hold SSO (2x S&P 500) while SPY's price is above its 200 day average, BIL (T-bills) otherwise, and trade only when the side changes. Prints the plan; `--go` sends DAY market orders. Sells only shares its own state file says it owns. Own clientId 25, writes `tradingview/ibkr-trend.json`. `ibkr-live.py` runs it once a day from 3:45 to 4pm New York |
| `tradingview/bootstrap.py` | Monte Carlo on the real SSO, BIL and SPY prices: paired stationary bootstrap of Trend 2x against SPY over 1 day to 5 years, `--stress` adds fee, late signal and band checks, prints the table in `tradingview/results-bootstrap.txt` that the whitepaper quotes |
| `tradingview/pbo.py` | Probability of backtest overfitting on 18 variants of Trend 2x (average length and band) over the real SSO, BIL and SPY prices: 12,870 splits, prints PBO and how many variants beat SPY, output in `tradingview/results-pbo.txt` |
| `scripts/ibkr-quality.py` | Quality as its own $50k paper sleeve: buy QUAL (iShares MSCI USA Quality Factor, nearest fund to French's most profitable tenth) once, whole shares, one DAY market order, then hold. No rebalance, never sells. Prints the plan; `--go` sends the order. Refuses non-D accounts unless `--live`. Own clientId 26, writes `tradingview/ibkr-quality.json` (start date, SPY close, shares, orders); a state file with a start means nothing to do. Not scheduled: the luck audit (`results-audit.txt`) judged Quality likely luck, so it only runs by hand |
| `scripts/ibkr-order.py` + `scripts/ibkr-watch.py` | One manual paper order; one-shot account watch. Debug helpers for the Gateway connection |
| `scripts/menubar.py` | Epiphany Live menu bar app (rumps + AppKit). Title is the holdings' return plus, while Gateway is up, the whole account's P&L today, repainted every second from IB's `reqPnL` feed (own read-only connection, clientId 24). The icon tints green, yellow or red against the S&P 500. The menu says one thing: beating, matching or trailing the market, with a line on why (holdings vs the S&P 500, the best or worst position) and one on what Trend 2x holds now. Then the phone watchlist, Pause/Resume, Open Log, Quit. Starts and supervises `ibkr-live.py`, hides the Gateway window, single instance via `tradingview/menubar.lock`. Tests: `tests/py/test_menubar.py` |
| `scripts/ibkr-live.py` | The runner the menu bar starts. Alerts, then the daily paper trades at 3:45pm New York. Reports fills to `/api/broker/ibkr-report` and treats the app's Autopilot switch as its kill switch (only an explicit off stops it). IB Gateway never opens at login: the menu bar starts it 3:30 to 4:15pm New York on weekdays, or on request |
| `scripts/edge-search.py` | Random strategy search, backtests only. `--crypto` runs a BTC/ETH/LTC basket with its own state and log. The menu bar runs both |
| `scripts/build-menubar-app.sh` | Builds `~/Applications/Epiphany Live.app`, a no-Dock launcher that restarts `menubar.py` if it dies |
| `scripts/com.heyitsmejosh.epiphany-live.plist` | launchd job that runs `ibkr-live.py` without the menu bar app |
| `tradingview/backtest.py` | Strategy research: replays rules on daily prices (watchlist, S&P 500 stocks, 16 ETFs, S&P since 1928, BTC, portfolio mode), next-day fills, 0.1% fee per side, tuned 2012-2019 and graded blind 2020-now. Results in `tradingview/results-*.txt` |
| `tradingview/edge.py` | Cross-sectional momentum with a market trend filter on S&P 500 stocks; `--stress` runs blind periods, fee levels and holding counts |
| `tradingview/intraday.py` | 5-minute dip-buy simulation on the 16 ETFs; shows fees eat it |

## External services

- **spark-api (Cloudflare D1)**: Watchlists, price alerts, portfolio history. Reached at `api.jaybulb.com` unless `SPARK_API_URL` says otherwise
- **Upstash**: KV store for portfolios, sessions, broker snapshots, cache
- **Stripe**: Premium tier billing (web only, not native)
- **SnapTrade**: Multi-broker account sync (Wealthsimple, Alpaca, IBKR)
- **Yahoo Finance**: Stock quotes and historical data
- **Alpha Vantage**: Commodity prices (fallback)
- **MET Norway**: Weather forecast (free, global, no key, CC BY 4.0)
- **NOAA / Environment Canada**: Weather alerts
- **USGS**: Earthquake data
- **EONET / NASA**: Wildfire tracking
- **Polymarket**: Prediction-market odds and whale trades, read only through its public Gamma and CLOB APIs (no key). The only prediction market integrated so far. Kalshi and Wealthsimple Predict are not integrated (see roadmap.md)
- **Yelp**: Venue details (photos, reviews, hours)
- **Nominatim**: Geocoding
- **Google News / GDELT**: News feed
- **CNN**: Fear & Greed Index

## Storage schema

**spark-api (Cloudflare D1):** watchlists, price alerts, `portfolio_history`.

**Upstash KV keys:**
- `user:<email>` - Account record
- `session:<token>` - Login session, 30 days
- `verify:<token>` - Email verification, 24 hours
- `portfolio:<userId>` - Holdings, accounts, budget, debt, goals
- `broker:snapshot:<userId>` - Last brokerage sync
- `snaptrade:user:<userId>` - SnapTrade credentials
- `trades:<userId>`, `autopilot:<userId>` - Trade log and Autopilot settings
- `ont:<userId>` - Ontology objects and relationships
- `people-index:<userId>`, `people-crossref:<userId>:<personId>` - People search
- `statement-file:<id>`, `category-rules:<userId>` - Statements
