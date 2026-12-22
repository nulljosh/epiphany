// Share count and trailing-twelve-month EPS over time, for the market cap and P/E chart tabs, from Yahoo's
// fundamentals-timeseries (keyless; about four fiscal years plus the latest few quarters).
// ponytail: figures are dated by period end, not filing date, and a split older than the filings Yahoo restated
// would leave the oldest years off; a paid point-in-time feed if that ever matters.
import { YAHOO_HEADERS } from './stocks-shared.js';
import { errorResponse } from './auth-helpers.js';

const BASES = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
const TYPES = ['annualDilutedEPS', 'quarterlyDilutedEPS', 'annualOrdinarySharesNumber', 'quarterlyOrdinarySharesNumber'];
const DAY = 86400;

/** { shares, eps }: [unixSeconds, value] pairs oldest first. Both empty unless the company reports in US dollars. */
export function parseMetricHistory(json) {
  const results = json?.timeseries?.result || [];
  const rows = (type) => (results.find((r) => r?.meta?.type?.[0] === type)?.[type] || [])
    .filter((r) => r?.asOfDate && typeof r.reportedValue?.raw === 'number')
    .map((r) => ({ at: Date.parse(r.asOfDate) / 1000, value: r.reportedValue.raw, currency: r.currencyCode }))
    .sort((a, b) => a.at - b.at);
  const annual = rows('annualDilutedEPS');
  const quarterly = rows('quarterlyDilutedEPS');
  // A US-dollar price over another currency's earnings is not a P/E.
  if ([...annual, ...quarterly].some((r) => r.currency !== 'USD')) return { shares: [], eps: [] };

  const eps = new Map(annual.map((r) => [r.at, r.value]));
  for (let i = 3; i < quarterly.length; i += 1) {
    const four = quarterly.slice(i - 3, i + 1);
    // Four quarters in a row end about nine months apart, first to last; more means one is missing.
    if (four[3].at - four[0].at < 300 * DAY) eps.set(four[3].at, four.reduce((sum, r) => sum + r.value, 0));
  }
  const shares = new Map([...rows('annualOrdinarySharesNumber'), ...rows('quarterlyOrdinarySharesNumber')].map((r) => [r.at, r.value]));
  const pairs = (map) => [...map].sort((a, b) => a[0] - b[0]);
  return { shares: pairs(shares), eps: pairs(eps) };
}

async function fetchTimeseries(symbol) {
  const now = Math.floor(Date.now() / 1000);
  const query = `symbol=${encodeURIComponent(symbol)}&type=${TYPES.join(',')}&period1=${now - 12 * 365 * DAY}&period2=${now}`;
  for (const base of BASES) {
    try {
      const r = await fetch(`${base}/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}?${query}`,
        { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(8000) });
      if (r.ok) return await r.json();
    } catch { /* try the other host */ }
  }
  return null;
}

export default async function handler(req, res) {
  const symbol = String(req.query?.symbol || '').toUpperCase().trim();
  if (!/^[A-Z0-9.\-^=]{1,15}$/.test(symbol)) return errorResponse(res, 400, 'symbol required');
  // US listings only (AAPL, BRK-B): elsewhere the price currency may not match the filings.
  if (!/^[A-Z]{1,5}(-[A-Z])?$/.test(symbol)) return res.status(200).json({ symbol, shares: [], eps: [] });
  const json = await fetchTimeseries(symbol);
  if (!json) return errorResponse(res, 502, 'Metric history unavailable');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.status(200).json({ symbol, ...parseMetricHistory(json) });
}
