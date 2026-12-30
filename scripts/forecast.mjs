// Run the forecast on real data: node scripts/forecast.mjs NVDA ANT
// Then check it against the past: how often did the 90% range, made from the year before, hold the real price?
import handler, { quantiles, yearlyVol } from '../server/api/forecast.js';

const symbols = process.argv.slice(2).length ? process.argv.slice(2) : ['ANT', 'NVDA', 'MSFT', 'GOOGL', 'AMZN', 'META', 'AAPL', 'TSM', 'AVGO', 'AMD', 'TSLA', 'SPY'];
const pct = (n) => `${Math.round(n * 100)}%`;
const usd = (n) => n.toFixed(0);

async function held(symbol, days, years) {
  const r = await (await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } })).json();
  const all = r.chart.result[0].indicators.adjclose[0].adjclose.filter((c) => c > 0);
  let inside = 0, total = 0;
  for (let t = 252; t + days < all.length; t += 21) {
    const year = all.slice(t - 252, t + 1);
    const band = quantiles(all[t], yearlyVol(year.slice(1).map((c, i) => Math.log(c / year[i])), 252), years);
    total += 1;
    if (all[t + days] >= band[0] && all[t + days] <= band[4]) inside += 1;
  }
  return total ? pct(inside / total) : 'n/a';
}

for (const symbol of symbols) {
  let body;
  const res = { setHeader() { return this; }, status() { return this; }, json(b) { body = b; return this; } };
  await handler({ query: { symbol } }, res);
  if (!body?.horizons) { console.log(symbol, body?.error || 'failed'); continue; }
  console.log(`\n${symbol} ${body.price} (${body.days} days of history)`);
  for (const h of body.horizons) {
    const [low, , mid, , high] = h.points[h.points.length - 1];
    const past = h.replay ? ` | replay ${usd(h.replay.low)} / ${usd(h.replay.mid)} / ${usd(h.replay.high)}, up ${pct(h.replay.odds)}` : '';
    console.log(`  ${h.key} vol ${pct(h.vol)} ${h.source}: ${usd(low)} / ${usd(mid)} / ${usd(high)}, up ${pct(h.odds)}${past}`);
  }
  console.log(`  past 90% ranges that held: 1 month ${await held(symbol, 21, 1 / 12)}, 1 year ${await held(symbol, 252, 1)}`);
}
process.exit(0);
