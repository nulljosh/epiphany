# Epiphany loop handoff (2026-12-30, evening)

## What the loop is

QA of Epiphany on the live web app, signed in as Joshua in Safari, then the iOS and Mac apps. Fix what is broken, rerun the tests, and repeat until the app is A+. The loop is paused, not live. Nothing is running.

Hard limits: never place real orders, change autopilot mode, delete data, or disconnect anything. Keep usage lean and use no subagents. Version rules come from `CLAUDE.md`: a fix is a patch, a feature is a minor, and a major only on Joshua's call.

## Where things stand

- Web 6.14.0 is live at epiphany.jaybulb.com, with the new landing footer and the redrawn link preview banner.
- iPhone 6.14.0 is submitted and waiting for Apple review.
- Mac 6.13.0 is in review with both Pro subscriptions. Mac 6.14.0 waits until that review clears. Do not touch that submission.
- Nothing has been submitted to any store by the loop.
- Stage files by exact path. Never commit `.claude/skills/compose-app-icon/`.

## Next, in order

1. QA not done yet: command bar, pricing modal, Daily Brief, phone width, signed-out landing page.
2. Run the iOS and Mac apps (they have only been built).
3. Map chips for Restaurants, Gas and Groceries still spin. Groceries listed 24 places near Langley City, but Brookswood was not retested in the app.
4. Terms pages say read-only with no real trades, but the code asks brokers for trade access and autopilot has a live mode. The wording needs to match the code. Joshua decides the wording, so do not edit `public/terms.md`, `public/tos.html` or `public/privacy.html`. Report the gap instead.

## Restart prompt

```
/loop Finish QA of Epiphany (~/Documents/Code/epiphany) on the live web app signed in as Joshua in Safari, then run the iOS and Mac apps. Start with the open items in docs/LOOP-HANDOFF.md. Fix what is broken, rerun tests, repeat until A+. Never place real orders, change autopilot mode, delete data, or disconnect anything. Keep usage lean, no subagents. When A+, commit, push, deploy the web app, then run /save and stop the loop.
```
