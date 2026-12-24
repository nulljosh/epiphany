# Epiphany whitepaper

Epiphany puts the map, the markets and your money on one screen. It runs at [epiphany.jaybulb.com](https://epiphany.jaybulb.com) and on iPhone, Mac and Apple Watch.

This is the short version. The long one, with every test and every idea that failed, is [docs/reference/whitepaper-full.md](docs/reference/whitepaper-full.md).

## Why a map

Tools that show world events and markets together are usually built for governments and funds. A map can hold very different things at once, like earthquakes, flights, prices and news, without forcing them into one shape. Epiphany adds your own money to that picture, plus one trading rule that has to earn its place before it touches real cash.

## The one trading rule

Once a day, look at the S&P 500. If it closed above its average price over the last 200 days, hold SSO, a fund that moves twice as much as the S&P. If it closed below, hold BIL, which is close to cash. Trade only when the side flips. Nothing else decides a trade.

The idea is simple. Markets tend to keep going the way they are going. Doubling up in good times pays, and stepping aside in bad times skips most of a crash.

## Does it work?

We tried 148 versions of about 84 ideas. Each one was tuned on old years, then graded on years it had never seen, with fees and a one-day delay on every trade. To pass, an idea had to beat just holding the S&P, lose less in its worst drop, and win in most of the decades it had not seen. Two passed, and this rule is the better one.

| Since 1976 | Return a year | Worst drop |
|---|---|---|
| The trend rule | 14.4% | 44% |
| Just holding the S&P | 12.1% | 55% |

With the real SSO and BIL funds since 2008, it made 16.1% a year against 12.0%, and beat holding in about 7 of every 10 five-year stretches.

The honest part: test enough ideas and a few will look good by luck. This one beats holding by about 3 points a year and cuts the worst crash by a fifth, but the math can't yet rule out that it got lucky. Treat it as the best lead we have, not a sure thing. That is why it runs on practice money first.

## Where it runs

- **In the app (Pro).** Every weekday morning the server checks the rule and moves each signed-up user toward SSO or BIL. It uses practice money unless you turn real trading on yourself, and real trades are capped at $50 each and 20 in total.
- **Bitcoin practice.** Hold Bitcoin while it is above its 100-day average, cash when it is below. Practice only.
- **On the Mac.** A small program runs the same rule on a $100,000 Interactive Brokers practice account, 15 minutes before the market closes. It refuses to touch a real account.

Practice money always comes first, and real money is a separate choice you make. Every trade has a hard size limit, one switch turns everything off, and every trade is logged with its time, side, size and price. Nothing goes real until it beats the market on practice money going forward, not just in old data.

Your Wealthsimple, Questrade or US brokerage accounts sync read-only, so the app shows your real balance. Interactive Brokers is the way to place real trades from Canada, since Alpaca does not take Canadians.

## Case: Anthropic vs Nvidia, late 2026

Anthropic (ANT) went public on Nov 18 at $83 a share. It opened at $111.50, closed the first day at $97.17, and fell back to $83 the next day. The trend rule can't judge it yet, because it needs 200 days of prices. So it got two simple rules: sell after two closes in a row under $83, and buy back on a close above $97.17 on heavy trading.

Epiphany has a small Mac script, [scripts/close-alert.py](scripts/close-alert.py), that can check both rules after each market close and send a notification when one fires. It counts trading as heavy when more shares change hands than on the average day before it. It never places an order.

Anthropic closed at $81.91 on Nov 24 and $82.79 on Nov 25, so the sell rule fired and we sold. Then it jumped 28% in two days to $106.45. That cleared $97.17, but on lighter trading than usual, so the buy-back rule has not fired. The next level to watch is $115, its first-day high.

Nvidia (NVDA) earns $9.31 a share and trades at 16 times that, cheap for Nvidia. Anthropic still loses money, and its early investors can start selling in May. Both are bets on AI, so owning both is the same bet twice.

**Dec 1: hold Nvidia, stay out of Anthropic until its rule says otherwise.** Nvidia's chart is weak, 25% under its 200-day average, but its profits are real and haven't changed. The lesson from November is that we sold at the bottom because we rewrote the plan every day. From now on the plan changes only when a rule fires.

**Dec 5: no change.** Holding Anthropic through its first week cost only $40. In week two we swapped it for Nvidia, and by the end of that week Nvidia was the biggest loser and Anthropic the biggest winner. Chasing it now would repeat November's mistake. Hold Nvidia, and buy Anthropic back only on a close above $97.17 on heavy trading. Not financial advice.

## Data and build

Earthquakes come from USGS, flights from adsb.lol, incidents from OpenStreetMap, city open data and GDELT, weather from MET Norway, air quality from Open-Meteo, wildfires and alerts from NWS, Environment Canada and NASA, news from GDELT and publishers, stock prices from Yahoo Finance, crypto from CoinGecko (Kraken and Coinbase as backups), and SEC filings, and the economy from BLS and FRED. Each feed loads on its own, so one broken feed leaves one empty layer, not a blank map, and nothing is faked while data loads.

The website is React with a MapLibre map, hosted on Cloudflare. The iPhone, Mac and Watch apps are SwiftUI on the same server. The rule's code starts at `trend2x()` in `src/utils/indicators.js`. Epiphany is free, with Pro at $1.99 a month or $14.99 a year.

Apache 2.0, 2026, Joshua Trommel.
