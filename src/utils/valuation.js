// Market cap and P/E bars under the stock chart's range.
// Same as ValuationHistory.points in Shared/EarningsHistory.swift.
const YEARS = { '2y': 2, '5y': 5, '10y': 10, max: 10 };
// Days back for the ranges under a year. Within a day it's the last two trading days.
const DAYS = { live: 0, '1m': 0, '1d': 0, '15m': 7, '5d': 7, '1mo': 31, '3mo': 92, '6mo': 183 };
const MAX_DAILY_BARS = 8;

/** Whether the range is under a year, so its bars are days. */
export const isDailyRange = (range) => range === 'ytd' || range in DAYS;

const iso = (date) => date.toISOString().slice(0, 10);

/**
 * The bars to draw for `metric` ("marketCap" or "pe"), at least two. Under a year they are days, evenly spaced, up to
 * eight so they fit a phone. From a year up they are the reported quarters, and past two years one bar a year, the
 * year's latest. Without daily figures, a range under a year shows the past year's quarters.
 */
export function valuationBars(valuation, metric, range, now = new Date()) {
  const daily = valuation.daily?.[metric] || [];
  if (isDailyRange(range) && daily.length > 1) {
    const from = range === 'ytd' ? `${now.getUTCFullYear()}-01-01` : iso(new Date(now.getTime() - DAYS[range] * 86400000));
    const shown = daily.filter((p) => p.date >= from);
    if (shown.length < 2) return daily.slice(-2);
    if (shown.length <= MAX_DAILY_BARS) return shown;
    return Array.from({ length: MAX_DAILY_BARS }, (_, i) => shown[Math.round(i * (shown.length - 1) / (MAX_DAILY_BARS - 1))]);
  }
  // `older` is the year ends from before Yahoo's history.
  const points = [...(valuation.older?.[metric] || []), ...valuation[metric]];
  const years = YEARS[range] || 1;
  const from = new Date(now);
  from.setUTCFullYear(from.getUTCFullYear() - years);
  const shown = points.filter((p) => p.date >= iso(from));
  const yearly = shown.filter((p, i) => p.date.slice(0, 4) !== shown[i + 1]?.date.slice(0, 4));
  if (years > 2 && yearly.length > 1) return yearly;
  return shown.length > 1 ? shown : points.slice(-2);
}
