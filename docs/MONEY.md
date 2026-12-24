# Epiphany Money

How Epiphany makes money. The company plan is `REVENUE.md` in the Code root; the ledger is `GTM.md`.

## Price and rail

The download is free. Epiphany Pro is $1.99 a month or $14.99 a year with a 3-day trial (once per account), the one subscription in the fleet because it pays for live market data. On the web it runs through Stripe Checkout (`server/api/stripe.js`); the webhook writes `sub:<customerId>` and `server/api/gates.js` is the one Pro check. Everyone who paid $1 before keeps Pro for life. On iPhone and Mac the two App Store subscriptions are sold through StoreKit (`com.heyitsmejosh.epiphany.pro.monthly` and `.yearly`) and the server checks each purchase with Apple (`server/api/iap.js`).

## What is actually sold

Pro: live prices, the full signal suite, price alerts, the Daily Brief, the People tracker, read-only brokerage sync and Autopilot on paper money, on top of a free map, news and one portfolio. The brokerage and market data come from outside services, read only through SnapTrade. The risk is those providers' terms and their prices, not copyright.

## Who pays and why

Someone who wants one screen for money, markets and the people in their life, and will pay a little each month for live data and the extra views. The free tier is the funnel. The dollar covers the parts that cost real money to run.

## Cost to serve

This is the one hero app with real recurring cost. SnapTrade is a paid third-party API, called read only, and skipped when it is not configured. The Worker runs one cron every 15 minutes for the brief and broker snapshots, inside the Workers Free cap of five triggers. The code sets no dollar cap. SnapTrade bills by its own plan.

## Where we are

- 2026-11-30: first real Stripe subscription went through end to end (Google sign-in, Checkout with Apple Pay, webhook, account turned Pro). Web checkout had been refusing every signed-in user until that day (wrong cookie name).
- App Store subscriptions were MISSING_METADATA on 2026-11-30. StoreKit purchase is now in both apps (`Shared/ProPlans.swift`, opened from the iOS and macOS Settings). On 2026-12-21 both subscriptions were IN_REVIEW, so their screenshots are done. Still open, outside the repo: confirm the 6.13.0 builds (waiting and in review) were made from a commit with this code. The live 6.11.0 predates it.
- Stripe payouts are on a manual schedule.

## Role in the company plan

Hero candidate. GTM.md names it as one of the three hero apps. It serves Stage 0 of REVENUE.md because it is the one hero with a web checkout and a store unlock, so the first thousand dollars can show up in both places. Stage 1 needs it on the store charts.

## Next

Confirm the StoreKit Premium unlock works on the App Store build, because Stripe cannot unlock in-app features under review.

## Million, billion, trillion

**A million.** Epiphany is the money screen people open every morning, and one dollar opens the parts that matter.

**A billion.** Epiphany is the household money view on every Jaybulb device, with brokerage links kept read only.

**A trillion.** Epiphany shows a person their whole financial life in one place, and it still sells no one's data.

## Change it

iOS Premium is an in-app purchase, so its price is set with `asc iap pricing`, not the app price. The app itself stays free to download. Web: the Stripe price ID in the server config. Only with Joshua's yes in chat.

Anyone who got Epiphany while it was free keeps it free.

*ASC 6779522175. Verified 2026-11-02.*
