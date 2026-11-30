# 6. How it is built

One Cloudflare Worker serves the whole web app and its API. Every request under `/api/` goes through a single gateway that maps the path to one file in `server/api/`, so a broken route fails on its own instead of taking the rest down. Accounts, sessions and portfolios live in a key-value store; prices come from a handful of free and paid providers, cached at the edge.

The iPhone and Mac apps are native SwiftUI and talk to the same API. Sign-in with Google uses a signed ID token checked against Google, so the server holds no Google secret that can go stale. Payments on the web go through Stripe Checkout, and one function decides whether an account is Pro.

The app also exposes its own tools to AI agents running in the page, through WebMCP. Appendix A lists every route and tool; Appendix B is the map of the code.
