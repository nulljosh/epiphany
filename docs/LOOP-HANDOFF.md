# Epiphany loop handoff (2026-12-07, 23:29)

## What the loop is

QA of Epiphany on the live web app, signed in as Joshua in Safari, then the iOS and Mac apps. Fix what is broken, rerun the tests, and repeat until the app is A+. The loop is paused, not live. Nothing is running.

Hard limits: never place real orders, change autopilot mode, delete data, or disconnect anything. Keep usage lean and use no subagents. Version rules come from `CLAUDE.md`. A fix is a patch, and the version stays at 6.11.1 until Joshua says otherwise.

## Where things stand

- Repo at 6.11.1, tests at 728 passing and 2 skipped. Web is live at epiphany.jaybulb.com.
- Fixed and live on the web this session: a save could replace a real portfolio with a blank one (the server now keeps a backup copy at `portfolio-backup:<userId>`), a false "stopped syncing" message, the plan badge showing Free for Pro, the wrong version in About, dead air quality and crypto feeds, missing company names, chart times in UTC, a price alert box that could not be seen, and repeat takeouts counted as subscriptions.
- Air quality now comes from Open-Meteo. Crypto falls back from CoinGecko to Kraken to Coinbase.
- Bank link through Plaid is live, owner only. RBC is not linked: Plaid does not support RBC's phone approval check. Two tries failed.
- iOS and Mac Xcode projects were broken by xcodegen 2.49 and build again. They were only built. No app build was uploaded or submitted to Apple.
- Stage files by exact path. Never commit `.claude/skills/compose-app-icon/`.

## Next, in order

1. People search for "Elon Musk" shows "No results found" on the live web app. Find the cause.
2. QA not done yet: command bar, pricing modal, Daily Brief, phone width, signed-out landing page.
3. Run the iOS and Mac apps (they have only been built).
4. Map chips for Restaurants, Gas and Groceries still spin. Groceries listed 24 places near Langley City, but Brookswood was not retested in the app.
5. Terms pages say read-only with no real trades, but the code asks brokers for trade access and autopilot has a live mode. The wording needs to match the code. Joshua decides the wording, so do not edit `public/terms.md`, `public/tos.html` or `public/privacy.html`. Report the gap instead.
6. `server/api/broker/trade.js` is dead code (wrong import path, no route, no UI). Remove it once confirmed unused.

## Restart prompt

```
/loop Finish QA of Epiphany (~/Documents/Code/epiphany) on the live web app signed in as Joshua in Safari, then run the iOS and Mac apps. Start with the open items in docs/LOOP-HANDOFF.md. Fix what is broken, rerun tests, repeat until A+. Never place real orders, change autopilot mode, delete data, or disconnect anything. Keep usage lean, no subagents. When A+, commit, push, deploy the web app, then run /save and stop the loop.
```
