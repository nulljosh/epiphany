# Epiphany API

Base URL: `https://epiphany.jaybulb.com/api`

Every route is served by one Cloudflare Worker (`worker/index.js`) which hands
`/api/*` to the gateway in `api/gateway.js`. The path after `/api/` is the route
name, so `/api/broker/positions` maps to `server/api/broker/positions.js`.

Responses are JSON. Errors are `{ "error": "message" }` with the matching HTTP
status.

## Authentication

Session auth over an HTTP-only cookie. Sign in first, then send the cookie on
subsequent calls:

```bash
curl -c jar.txt -X POST 'https://epiphany.jaybulb.com/api/auth?action=login' \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"..."}'

curl -b jar.txt https://epiphany.jaybulb.com/api/watchlist
```

From a browser on the same origin, `fetch(url, { credentials: 'include' })` is
enough. Routes marked **auth** return `401` without a valid session; everything
else is open.

Requests whose `User-Agent` looks like a crawler (`bot`, `spider`, `GPTBot`,
`ClaudeBot`, …) get `403`. Use a normal client UA, or the WebMCP tools below,
which run inside the page and are not filtered.

## User data (auth)

| Route | Methods | Notes |
|---|---|---|
| `/auth?action=` | GET, POST | `action` is a query parameter. POST: `login`, `register`, `logout`, `change-password`, `change-email`, `change-name`, `forgot-password`, `reset-password`, `verify-email`, `lookup`, `toggle-readonly-api`, `signin-apple` (native, `{identityToken, nonce}`), `delete-account` (`{password}` only when the account has one; cancels the Stripe subscription first and answers 503, deleting nothing, if Stripe can't confirm). GET: `me` (reports `tier: 'pro'` from the one Pro gate) |
| `/auth?action=google` | GET | Sign in with Google. OpenID ID token posted back to `google-callback` (form_post) with a nonce bound to this browser; no client secret on the server. `&native=1` hands the session to `epiphany://auth` |
| `/auth?action=github`, `facebook`, `twitter` | GET | OAuth sign-in; each has a matching `-callback`. `facebook` takes `&native=1` like Google |
| `/auth?action=providers` | GET | `{facebook}`: true once the Facebook keys are set. The iPhone and Mac apps show the Facebook button only then |
| `/watchlist` | GET, POST, DELETE | POST `{symbol}`; DELETE `?symbol=AAPL` |
| `/alerts` | GET, POST, DELETE | POST `{symbol, kind, target_price, direction}`; `kind` is `price` (default, needs `target_price` and `above`/`below`), `high52`, `low52` (the server pins today's 52 week high or low), `results` (the server pins the next report time; emails EPS against the estimate once reported) or `earnings` (400 when the symbol has no earnings date); DELETE `?id=`. The `/alerts-check` cron emails the owner when one hits (earnings: within a day of the report) and sets `triggered` |
| `/portfolio` | GET, POST | GET returns accounts, holdings and net worth; POST replaces manual accounts. If a save would drop hand-typed rows (debt, goals, bills, subscriptions, giving, income phases, credits, budget), the stored copy is first kept at `portfolio-backup:<userId>` |
| `/portfolio/history` | GET | Net-worth time series |
| `/ontology` | GET, POST, DELETE | Personal entity graph |
| `/people`, `/people-index`, `/people-crossref`, `/people-import` | GET, POST | Contact records |
| `/people-enrich` | POST | AI summary of an indexed person (`{ personId }`). Sends only the name and saved search results, never bio, tags or notes; 422 if there are no results. Off (503) until `PEOPLE_AI_BASE_URL`, `PEOPLE_AI_MODEL` and `PEOPLE_AI_API_KEY` are set; there is no default provider. Name the provider in the privacy policy before setting them. Button on web and macOS, shown only when the settings are set and the person has results; not on iOS or watchOS |
| `/statements` | GET, POST | Uploaded statement parsing |
| `/avatar` | POST | Generates an avatar for the signed-in user |
| `/stripe?action=` | GET, POST | Epiphany Pro on the web, $1.99 a month or $14.99 a year, 3-day trial once per account. POST `checkout` `{plan: 'monthly'\|'yearly', trial?: false}` returns a Stripe Checkout URL (`409` if already Pro); POST `portal` returns the billing portal URL; POST `resolve-session` `{sessionId}` links a finished checkout; GET `status` |
| `/billing?action=` | POST | Service key only: checkout, billing portal and cancel for the other Jaybulb apps' Pro subscriptions, called by the shared API. The `/stripe-webhook` route passes those apps' subscription changes back to it and leaves Epiphany's records alone. |
| `/iap` | POST | `{transactionId}` or `{appTransactionId}`: claim an App Store purchase for the signed-in account, verified with Apple |
| `/watchlist-lists` | GET, PUT | Named watchlists beyond the main one |
| `/history`, `/signals`, `/latest` | GET | Saved runs and signal history (full signal suite is Pro) |

## Brokerage (auth)

| Route | Methods | Notes |
|---|---|---|
| `/broker/positions` | GET | Live positions from the linked broker |
| `/broker/sync` | POST | Pull fresh holdings |
| `/broker/signal`, `/broker/ws-signal` | GET | Current trade signals |
| `/broker/morning-run` | POST | Runs the morning strategy pass (also on cron). Paper positions size as allocation % of a virtual $10,000 |
| `/broker/crypto-paper` | GET | Crypto paper trading, daily on cron including weekends (Bearer CRON_SECRET). Holds BTC while above its 100 day average. Opt in with `allowCrypto`. Never places real orders |
| `/broker/impact-test` | POST | Dry-run a strategy change |
| `/broker/autopilot` | POST | `{enabled, mode}`. **Practice only for now**: `mode` is always saved as paper. Real orders need the `EPIPHANY_ALLOW_LIVE_TRADES=true` setting, which is off |
| `/broker/disconnect` | POST | `{broker}`, unlinks the account |
| `/bank` | POST | `{action: status, connect or disconnect}`. Read-only bank link through Plaid, owner only for now. Off until `PLAID_CLIENT_ID`, `PLAID_SECRET` and `PLAID_TOKEN_KEY` are set |
| `/broker/wealthsimple-auth`, `/broker/alpaca` | POST | Account linking |

## Market data (open)

| Route | Query | Cache |
|---|---|---|
| `/stocks-free` | `?symbols=AAPL,MSFT` | 60s |
| `/stocks` | `?symbols=` (richer, keyed provider) |, |
| `/prices` | `?symbols=` | 60s |
| `/markets` |, indices, breadth | 60s |
| `/macro` |, rates, CPI, unemployment | 1h |
| `/commodities` |, | 5m |
| `/crypto` | `?symbols=BTC,ETH` | 60s |
| `/fear-greed` |, | 5m |
| `/sp500` |, constituents |, |
| `/polymarket-whales` |, prediction-market flow |, |
| `/search` | `?q=shopify`, ticker and company search |, |
| `/earnings-history` | `?symbol=`, last four quarters, price target, insider trades, market cap and P/E by quarter, by day for the past year, and by year before Yahoo's history (from SEC filings) |, |
| `/forecast` | `?symbol=`, price ranges for 1 month, 1 year and 5 years: lognormal with option-implied volatility, and a replay of past days. Assumes 8% a year | 1h |
| `/fomc` |, Fed decision days |, |
| `/pilots` |, famous investors' top 13F holdings; `newFiling` from when a newer 13F first appears until the next one |, |

`/crypto` and `/prices` try CoinGecko first, then Kraken, then Coinbase when CoinGecko refuses. Cloudflare Workers share IP addresses, and CoinGecko rate-limits by IP.

## News and world data (open)

| Route | Query | Cache |
|---|---|---|
| `/news` | `?category=` | 5m |
| `/daily-brief` |, |, |
| `/reddit` | `?sub=` | 5m |
| `/weather` | `?lat=&lon=` | 5m |
| `/weather-alerts` | `?lat=&lon=` | 5m |
| `/aqi` | `?lat=&lon=` |, |
| `/earthquakes`, `/wildfires`, `/flights`, `/traffic`, `/crime`, `/incidents`, `/emergency`, `/dispatch` | `?lat=&lon=&radius=` | 2–60m |
| `/events`, `/local-events` | `?lat=&lon=` | 10m |
| `/venue-details` | `?id=`, Yelp detail | 24h |
| `/defuddle`, `/validate-link` | `?url=`, readable article text |, |
| `/storms` |, active tropical storms with track and cone (NHC) |, |
| `/flight-route` | `?callsign=`, origin and destination |, |
| `/places` | `?lat=&lon=`, named OpenStreetMap places around the map |, |
| `/event` | POST `{name}`, anonymous funnel counter |, |

## Webhooks

`/webhook`, `/broker/webhook` and `/stripe-webhook` are signature-verified
inbound endpoints. Not for client use. TradingView alerts cannot send headers, so
`/broker/webhook` also takes `WEBHOOK_SECRET` in the alert message:
`{"secret": "...", "ticker": "{{ticker}}", "action": "buy", "qty": 1}`. The Stripe webhook takes
`checkout.session.completed` and `customer.subscription.updated`/`deleted`, then reads the customer's
subscriptions from Stripe and writes the `sub:<customerId>` record the Pro gate reads (`_stripe-sub.js`), so a late
or repeated event can't save an old status. `/cron`, `/earnings-digest` and
`/portfolio-snapshot` are cron jobs (Bearer `CRON_SECRET`), not for clients, as is `/broker/refresh`, the hourly brokerage and bank sync (it never buys a SnapTrade refresh; only an open app does, at most every two days per connection). `/broker/ibkr-report` is the Mac IBKR runner's
line into the app: POST appends its fills to the owner's trade log, GET returns the
Autopilot switch as its kill switch. Secret-gated, and closed until `IBKR_REPORT_USER_ID` is set.

## WebMCP

When the app is open in a browser with WebMCP support, it registers its own
tools on `document.modelContext`, so an in-page agent can act without handling
cookies itself. Source: `src/lib/webmcp.js`.

Read-only: `get_watchlist`, `get_quote`, `get_market_summary`, `get_portfolio`,
`get_news`, `list_alerts`.

Reversible writes: `add_to_watchlist`, `remove_from_watchlist`,
`create_price_alert`, `delete_price_alert`.

Requires human confirmation: `set_broker_autopilot`, `disconnect_broker`.

## Rate limits

Per-IP, applied in `server/api/_ratelimit.js`. Exceeding it returns `429` with a
`Retry-After` header. Cache the open market-data routes on your side; the TTLs
above are what the edge already serves.
