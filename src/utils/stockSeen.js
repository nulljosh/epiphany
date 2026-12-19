// When you last opened each stock, so its page can say how much news came out since. Kept in this browser only.
const KEY = 'epiphany-stock-seen';
const KEEP = 200;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };

/** Notes this visit and returns the time of the one before, or 0 for a stock you have never opened. */
export function visitStock(symbol, now = Date.now()) {
  if (!symbol) return 0;
  const seen = read();
  const last = seen[symbol] || 0;
  const next = Object.entries({ ...seen, [symbol]: now }).sort((a, b) => b[1] - a[1]).slice(0, KEEP);
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(next))); } catch { /* private mode */ }
  return last;
}

/** Stories published after `since`. None on a first visit: everything would be new, which says nothing. */
export const newsSince = (articles = [], since = 0) => (since > 0 ? articles.filter((a) => Date.parse(a.publishedAt) > since) : []);
