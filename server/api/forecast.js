// GET /api/forecast?symbol=NVDA: where the price could be in a month, a year and five years, as ranges.
// Two methods. The range is the Black-Scholes (lognormal) one, fed the volatility option prices imply, or the past
// year's when there are no options. The replay is a Monte Carlo over blocks of the stock's own past days, so its
// crashes and jumps stay in. The web card and both apps draw what this returns and do no math of their own.
import { discardBody, getYahooCrumb, YAHOO_HEADERS } from './stocks-shared.js';
import { errorResponse } from './auth-helpers.js';
import { SYMBOL_MAP } from './history.js';
import { nCDF } from '../../src/utils/math.js';

// Expected return a year, the same for every stock, since a stock's own past return says little about its next.
// This is the knob: every range here moves with it.
export const DRIFT = 0.08;
const Z = [-1.6449, -0.6745, 0, 0.6745, 1.6449]; // the 5th, 25th, 50th, 75th and 95th percentiles
const HORIZONS = [['1m', '1 month', 1 / 12], ['1y', '1 year', 1], ['5y', '5 years', 5]];
const YEAR = 365 * 86400;

/** Annual volatility of daily log returns. */
export function yearlyVol(returns, perYear) {
  const mean = returns.reduce((a, r) => a + r, 0) / returns.length;
  return Math.sqrt((returns.reduce((a, r) => a + (r - mean) ** 2, 0) / (returns.length - 1)) * perYear);
}

export const quantiles = (price, vol, years) =>
  Z.map((z) => price * Math.exp((DRIFT - (vol * vol) / 2) * years + z * vol * Math.sqrt(years)));

/** Chance of ending above today's price. */
export const oddsUp = (vol, years) => nCDF(((DRIFT - (vol * vol) / 2) * Math.sqrt(years)) / vol);

/** An at-the-money call and put together cost about 0.8 x price x volatility x sqrt(years). */
export const straddleVol = (call, put, price, years) => (call + put) / (Math.sqrt(2 / Math.PI) * price * Math.sqrt(years));

/** Monte Carlo from runs of `block` past days picked at random. The average is swapped for DRIFT, the shape is kept. */
export function replay(price, returns, days, { perYear = 252, paths = 2000, block = 10, seed = 12345 } = {}) {
  const mean = returns.reduce((a, r) => a + r, 0) / returns.length;
  const sum = [0];
  for (const r of returns) sum.push(sum[sum.length - 1] + r - mean);
  const daily = (DRIFT - yearlyVol(returns, perYear) ** 2 / 2) / perYear;
  let s = seed; // seeded, so the same day's data always draws the same answer
  const rand = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const ends = Array.from({ length: paths }, () => {
    let move = daily * days;
    for (let left = days; left > 0; left -= block) {
      const len = Math.min(block, left);
      const i = Math.floor(rand() * (returns.length - len + 1));
      move += sum[i + len] - sum[i];
    }
    return price * Math.exp(move);
  }).sort((a, b) => a - b);
  const at = (p) => ends[Math.floor(p * (paths - 1))];
  return { low: at(0.05), mid: at(0.5), high: at(0.95), odds: ends.filter((x) => x > price).length / paths };
}

/** Volatility priced by the at-the-money call and put of Yahoo's option chain, or null without a usable pair. */
export function chainVol(json, price, now = Date.now()) {
  const chain = json?.optionChain?.result?.[0]?.options?.[0];
  const puts = new Map((chain?.puts || []).map((p) => [p.strike, p]));
  const call = (chain?.calls || []).filter((c) => puts.has(c.strike))
    .sort((a, b) => Math.abs(a.strike - price) - Math.abs(b.strike - price))[0];
  if (!call || Math.abs(call.strike / price - 1) > 0.1) return null;
  // The mid price in market hours. After hours Yahoo sends no bid or ask, so the last trade if it is recent.
  // (Its own impliedVolatility field reads near zero then, which is why this works it out.)
  const worth = (q) => (q.bid > 0 && q.ask > 0 ? (q.bid + q.ask) / 2 : now / 1000 - q.lastTradeDate < 5 * 86400 ? q.lastPrice : NaN);
  const vol = straddleVol(worth(call), worth(puts.get(call.strike)), price, (chain.expirationDate - now / 1000) / YEAR);
  return vol > 0.05 && vol < 3 ? vol : null;
}

async function yahoo(path) {
  let session = await getYahooCrumb();
  for (const base of ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com']) {
    try {
      const crumb = session.crumb ? `${path.includes('?') ? '&' : '?'}crumb=${encodeURIComponent(session.crumb)}` : '';
      const r = await fetch(`${base}${path}${crumb}`, {
        headers: session.cookie ? { ...YAHOO_HEADERS, Cookie: session.cookie } : YAHOO_HEADERS,
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) return await r.json();
      discardBody(r);
      if (r.status === 401) session = await getYahooCrumb({ force: true });
    } catch { /* the other host */ }
  }
  return null;
}

export default async function handler(req, res) {
  const asked = String(req.query?.symbol || '').trim();
  const symbol = SYMBOL_MAP[asked] || asked.toUpperCase();
  if (!/^[A-Z0-9.\-^=]{1,15}$/.test(symbol)) return errorResponse(res, 400, 'symbol required');
  const path = encodeURIComponent(symbol);

  const result = (await yahoo(`/v8/finance/chart/${path}?range=5y&interval=1d`))?.chart?.result?.[0];
  if (!result) return errorResponse(res, 502, 'Forecast unavailable');
  const closes = result.indicators?.adjclose?.[0]?.adjclose || result.indicators?.quote?.[0]?.close || [];
  const rows = (result.timestamp || []).map((t, i) => [t, closes[i]]).filter(([, c]) => c > 0);
  if (rows.length < 20) return errorResponse(res, 404, 'Not enough price history to forecast');

  const price = result.meta?.regularMarketPrice || rows[rows.length - 1][1];
  const returns = rows.slice(1).map(([, c], i) => Math.log(c / rows[i][1]));
  const end = rows[rows.length - 1][0];
  // Trading days in a year: about 252 for a stock, 365 for crypto.
  const perYear = end - rows[0][0] > YEAR ? rows.filter(([t]) => t > end - YEAR).length : 252;
  const past = yearlyVol(returns.slice(-perYear), perYear);
  if (!(past > 0)) return errorResponse(res, 404, 'Not enough price history to forecast');

  const expiries = (await yahoo(`/v7/finance/options/${path}`))?.optionChain?.result?.[0]?.expirationDates || [];
  const now = Date.now();
  const implied = async (years) => {
    if (!expiries.length) return null;
    const want = now / 1000 + years * YEAR;
    const date = expiries.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
    return chainVol(await yahoo(`/v7/finance/options/${path}?date=${date}`), price, now);
  };
  const [month, year] = await Promise.all([implied(1 / 12), implied(1)]);

  const horizons = HORIZONS.map(([key, label, years]) => {
    const priced = key === '1m' ? month ?? year : year ?? month;
    const vol = priced ?? past;
    return {
      key, label, vol, source: priced ? 'options' : 'history', odds: oddsUp(vol, years),
      points: Array.from({ length: 25 }, (_, i) => quantiles(price, vol, (years * i) / 24)),
      // A replay needs a year of days to pick from.
      replay: returns.length >= 250 ? replay(price, returns, Math.round(years * perYear), { perYear }) : null,
    };
  });
  return res.status(200).json({ symbol: asked.toUpperCase(), price, currency: result.meta?.currency || 'USD', drift: DRIFT, days: rows.length, horizons });
}
