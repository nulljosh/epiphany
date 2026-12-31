# Epiphany

Map, markets, portfolio and people on one screen. Web at epiphany.jaybulb.com, iOS and macOS at ASC 6779522175. Open work lives in `roadmap.md`.

## Rules
- Cover every client in the same change: web, iOS, macOS, watchOS. Say where a feature does not exist.
- xcodegen 2.49 drops the `path: .` source folder unless it has `createIntermediateGroups: false` (set in `ios/project.yml` and `macos/project.yml`). Keep it when regenerating.
- The map stays steady: no jumps on load, no flashing.
- No fake prices before real data arrives.
- Mobile first. Native apps follow system appearance through `Palette`.
- Poll with `useVisibilityPolling`, never a raw `setInterval`.
- KV through `getKv()` in `server/api/_kv.js`.

## Run
```bash
npm install && npm run dev
npm test -- --run
npm run build && npx wrangler deploy
```
A push deploys nothing. CI only runs tests. Native ships with `asc workflow run ship-ios VERSION:x.y.z` (and `ship-mac`). What's New (store text, promo line and the iPhone card) is written from the commits by `scripts/whats-new.py x.y.z`, run by `npm version` and both ship workflows. To change it, edit `metadata/version/x.y.z/en-CA.json` and `ios/WhatsNewCard.swift`; commit both, since the next release starts from that commit. Publishing a build signed with `store-sign.sh`: pass `--metadata-dir metadata`.

## Where things are
- `worker/index.js`: Worker entry and crons. `api/gateway.js` routes to `server/api/`.
- `server/api/auth.js`: sign-in. `server/api/gates.js`: paid gates (`EPIPHANY_REQUIRE_PRO=false` opens them).
- `server/api/broker/sync.js`: SnapTrade, read only.
- `server/api/bank.js`: Plaid bank link, read only, owner only. Off until its keys are set.
- `server/api/_crypto-fallback.js`: Kraken and Coinbase, used when CoinGecko refuses.
- `src/components/LiveMapBackdrop.jsx`: the map. `src/pages/LandingPage.jsx`: the landing.
- `Shared/`: Swift code shared by iOS and macOS. Each app has its own folder and `project.yml`.
- `scripts/kv-portfolio-edit.sh`: read or merge a user's portfolio in KV.
- Docs: `docs/` (API, ARCHITECTURE, LOOP-HANDOFF). Old notes: `docs/reference/`.

## Book
`book/*.md` is the human-readable guide, with `docs/API.md` and `docs/ARCHITECTURE.md` as appendices. Edit those, then `python3 tools/gen-book.py` (writes `public/book/index.html`, gitignored; `npm run build` makes it; served at /book/). Generator and styles come from plank.

## Versioning
Semver, honestly. A feature is a minor (5.1.0), a fix is a patch (5.1.1), a major only for a big change to how the app works (a redesign, a new tab, trading) and only on Joshua's call. Never one major per roadmap row and never a loop target like "to v110": loops run to the end of a list, not to a number. The 5.0.0 to 102.0.0 commits were that mistake; App Store 5.0.0 ships them together. Each major ships a Mobbin pass (a new roadmap table) and a new commercial made with the opus-ad skill.

## The loop
Handoff and restart prompt: [docs/LOOP-HANDOFF.md](docs/LOOP-HANDOFF.md).

## Money
Free, with Epiphany Pro at $1.99 a month or $14.99 a year and a 3-day trial, same on Stripe (web) and the App Store (apps). Everyone who paid $1 before keeps Pro for life: the old Stripe one-time `sub:` record (no `subscriptionId`), the `nativeApp` mark, or an App Store download from before `EPIPHANY_FREE_SINCE` (verified through `/api/iap { appTransactionId }`). `server/api/gates.js` is the one Pro check; `/api/auth?action=me` reports it as `tier: 'pro'`. Funnel counters live at `event:<name>:<day>` in KV.
