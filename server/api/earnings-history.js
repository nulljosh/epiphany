// A stock's last four quarters of earnings (EPS actual against the estimate) and the analysts' price target,
// plus insider buys and sells, from Yahoo's quoteSummary earningsHistory, financialData, insiderTransactions, institutionOwnership and majorHoldersBreakdown modules (same cookie and crumb session as the fundamentals).
import { discardBody, getYahooCrumb, YAHOO_HEADERS } from './stocks-shared.js';
import { errorResponse } from './auth-helpers.js';

const BASES = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

/** Quarters oldest first: { quarter: "Q2 2026", actual, estimate, surprise } with surprise in percent. */
export function parseEarningsHistory(json) {
  const rows = json?.quoteSummary?.result?.[0]?.earningsHistory?.history || [];
  return rows
    .filter((r) => typeof r?.epsActual?.raw === 'number' && typeof r?.epsEstimate?.raw === 'number')
    .map((r) => {
      const d = new Date((r.quarter?.raw || 0) * 1000);
      return {
        quarter: `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`,
        actual: r.epsActual.raw,
        estimate: r.epsEstimate.raw,
        surprise: typeof r.surprisePercent?.raw === 'number' ? r.surprisePercent.raw * 100 : null,
      };
    })
    .slice(-4);
}

/** Analysts' mean target, range, count and consensus ("buy", "hold"...), or null when there's no coverage. */
export function parseAnalysts(json) {
  const f = json?.quoteSummary?.result?.[0]?.financialData;
  const mean = f?.targetMeanPrice?.raw;
  if (typeof mean !== 'number' || !(f?.numberOfAnalystOpinions?.raw > 0)) return null;
  return {
    mean, high: f.targetHighPrice?.raw ?? null, low: f.targetLowPrice?.raw ?? null,
    count: f.numberOfAnalystOpinions.raw,
    consensus: typeof f.recommendationKey === 'string' && f.recommendationKey !== 'none' ? f.recommendationKey.replace(/_/g, ' ') : null,
  };
}

// "NEWSTEAD JENNIFER" -> "Jennifer Newstead". SEC filer names come last name first.
// ponytail: moves the first word to the end; a two-word last name ("DE LA CRUZ") reads a little off.
const filerName = (n = '') => {
  const words = n.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).split(/\s+/).filter(Boolean);
  return words.length > 1 ? [...words.slice(1), words[0]].join(' ') : words.join('');
};

/** Open-market insider buys and sells in the last 90 days: counts, dollar totals and the three newest. Awards, gifts and option exercises are left out. */
export function parseInsiders(json, now = Date.now()) {
  const since = now / 1000 - 90 * 86400;
  const rows = (json?.quoteSummary?.result?.[0]?.insiderTransactions?.transactions || [])
    .map((t) => ({ side: /^sale\b/i.test(t.transactionText || '') ? 'sell' : /^purchase\b|^buy\b/i.test(t.transactionText || '') ? 'buy' : null, t }))
    .filter(({ side, t }) => side && (t.startDate?.raw || 0) >= since)
    .map(({ side, t }) => ({ name: filerName(t.filerName), role: t.filerRelation || null, side, shares: t.shares?.raw ?? null, value: t.value?.raw ?? null, date: t.startDate?.fmt || null }));
  if (!rows.length) return null;
  const total = (side) => rows.filter((r) => r.side === side).reduce((sum, r) => sum + (r.value || 0), 0);
  return {
    buys: rows.filter((r) => r.side === 'buy').length, sells: rows.filter((r) => r.side === 'sell').length,
    bought: total('buy'), sold: total('sell'), recent: rows.slice(0, 3),
  };
}

/** Who owns the stock: institution and insider shares of it, fund count, and the five biggest holders with their last quarterly change. */
export function parseOwnership(json) {
  const r = json?.quoteSummary?.result?.[0];
  const m = r?.majorHoldersBreakdown;
  if (typeof m?.institutionsPercentHeld?.raw !== 'number') return null;
  return {
    institutions: m.institutionsPercentHeld.raw,
    insiders: m.insidersPercentHeld?.raw ?? null,
    count: m.institutionsCount?.raw ?? null,
    top: (r.institutionOwnership?.ownershipList || []).slice(0, 5).map((o) => ({
      name: o.organization, pct: o.pctHeld?.raw ?? null, change: o.pctChange?.raw ?? null, date: o.reportDate?.fmt || null,
    })),
  };
}

/** The reported quarter behind the report due at `reportTs` (Unix seconds), or null while Yahoo doesn't have it yet. */
export function resultFor(json, reportTs) {
  // A quarter ends under 90 days before its report; the one before it ends further back than that.
  const history = (json?.quoteSummary?.result?.[0]?.earningsHistory?.history || []).filter((r) => r?.quarter?.raw >= reportTs - 90 * 86400);
  return parseEarningsHistory({ quoteSummary: { result: [{ earningsHistory: { history } }] } }).at(-1) ?? null;
}

/** Yahoo's quoteSummary JSON for the modules above, or null when neither host answers. */
export async function fetchSummary(symbol) {
  for (const base of BASES) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const session = await getYahooCrumb({ force: attempt > 0 });
      const crumb = session.crumb ? `&crumb=${encodeURIComponent(session.crumb)}` : '';
      try {
        const r = await fetch(`${base}/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=earningsHistory,financialData,insiderTransactions,institutionOwnership,majorHoldersBreakdown${crumb}`,
          { headers: session.cookie ? { ...YAHOO_HEADERS, Cookie: session.cookie } : YAHOO_HEADERS, signal: AbortSignal.timeout(8000) });
        if (r.status === 401 && attempt === 0) continue;
        if (!r.ok) break;
        return await r.json();
      } catch {
        break;
      }
    }
  }
  return null;
}

/** Market cap and P/E over time, oldest first: { marketCap: [{ date, value }], pe: [...] }. Older year ends, quarter ends, then today's trailing value. */
export function parseValuation(json) {
  const rows = json?.timeseries?.result || [];
  const series = (name) => {
    const byDate = new Map();
    for (const type of [`annual${name}`, `quarterly${name}`, `trailing${name}`]) {
      for (const p of rows.find((r) => r?.meta?.type?.[0] === type)?.[type] || []) {
        if (p?.asOfDate && typeof p.reportedValue?.raw === 'number') byDate.set(p.asOfDate, p.reportedValue.raw);
      }
    }
    return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, value }));
  };
  return { marketCap: series('MarketCap'), pe: series('PeRatio') };
}

// Yahoo works these out from the share count and EPS of each quarter, so the line is not the price rescaled.
async function fetchValuation(symbol, now = Date.now()) {
  const end = Math.floor(now / 1000);
  const session = await getYahooCrumb();
  const crumb = session.crumb ? `&crumb=${encodeURIComponent(session.crumb)}` : '';
  for (const base of BASES) {
    try {
      const r = await fetch(`${base}/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}?type=annualMarketCap,quarterlyMarketCap,trailingMarketCap,annualPeRatio,quarterlyPeRatio,trailingPeRatio&period1=${end - 10 * 365 * 86400}&period2=${end}${crumb}`,
        { headers: session.cookie ? { ...YAHOO_HEADERS, Cookie: session.cookie } : YAHOO_HEADERS, signal: AbortSignal.timeout(8000) });
      if (r.ok) return await r.json();
    } catch { /* the other host */ }
  }
  return null;
}

/** Daily closes from Yahoo's chart JSON, oldest first: { date, close }, dated on the exchange's own calendar. */
export function parseCloses(json) {
  const r = json?.chart?.result?.[0];
  const closes = r?.indicators?.quote?.[0]?.close || [];
  const byDate = new Map();
  (r?.timestamp || []).forEach((ts, i) => {
    if (closes[i] > 0) byDate.set(new Date((ts + (r.meta?.gmtoffset || 0)) * 1000).toISOString().slice(0, 10), closes[i]);
  });
  return [...byDate].map(([date, close]) => ({ date, close }));
}

/**
 * The past year of market cap or P/E by day, for the ranges under a year. Each day takes the latest reported point
 * and moves it by the price since then, so the share count and EPS are that quarter's.
 * A point over 100 days old is not carried on: Yahoo leaves P/E out for a loss, and an old one would hide that.
 */
export function dailyValuation(points, closes) {
  return closes.flatMap(({ date, close }) => {
    const point = points.findLast((p) => p.date <= date);
    if (!point || Date.parse(date) - Date.parse(point.date) > 100 * 86400000) return [];
    const base = closes.findLast((c) => c.date <= point.date)?.close;
    return base ? [{ date, value: point.value * close / base }] : [];
  }).slice(-260);
}

/**
 * Year ends from before Yahoo's first one, worked out from SEC 10-K filings: { marketCap: [...], pe: [...] }.
 * Closes are split-adjusted, so each share count and EPS is adjusted by the splits after it was stated.
 * A loss has no P/E. A company with share classes has no share count here, so no market cap.
 */
export function olderValuation(facts, closes, splits, valuation) {
  const rows = (space, name, unit) => facts?.facts?.[space]?.[name]?.units?.[unit] || [];
  // Full fiscal years only. A later 10-K restates a year, so the latest filing wins.
  const years = new Map();
  for (const f of rows('us-gaap', 'EarningsPerShareDiluted', 'USD/shares')) {
    const length = (Date.parse(f.end) - Date.parse(f.start)) / 86400000;
    if (!f.form?.startsWith('10-K') || !(length > 350 && length < 380)) continue;
    if (!years.has(f.end) || years.get(f.end).filed < f.filed) years.set(f.end, f);
  }
  const counts = rows('dei', 'EntityCommonStockSharesOutstanding', 'shares').filter((f) => f.form?.startsWith('10-K'));
  const splitsAfter = (date) => splits.reduce((factor, s) => (s.date > date ? factor * s.ratio : factor), 1);
  const out = { marketCap: [], pe: [] };
  for (const [end, eps] of [...years].sort(([a], [b]) => a.localeCompare(b))) {
    const close = closes.findLast((c) => c.date <= end);
    if (!close || Date.parse(end) - Date.parse(close.date) > 10 * 86400000) continue;
    const before = (metric) => !valuation[metric].length || end.slice(0, 4) < valuation[metric][0].date.slice(0, 4);
    // The count on a 10-K's cover is dated a few weeks after the year end.
    const count = counts.find((c) => c.end >= end && Date.parse(c.end) - Date.parse(end) < 120 * 86400000);
    if (count && before('marketCap')) out.marketCap.push({ date: end, value: count.val * splitsAfter(count.end) * close.close });
    if (eps.val > 0 && before('pe')) out.pe.push({ date: end, value: close.close * splitsAfter(eps.filed) / eps.val });
  }
  return out;
}

/** Splits from Yahoo's chart JSON: { date, ratio }, ratio 4 for a 4 for 1. */
export function parseSplits(json) {
  return Object.values(json?.chart?.result?.[0]?.events?.splits || {})
    .filter((s) => s?.numerator > 0 && s.denominator > 0)
    .map((s) => ({ date: new Date(s.date * 1000).toISOString().slice(0, 10), ratio: s.numerator / s.denominator }));
}

const SEC_UA = { 'User-Agent': 'Epiphany info@jaybulb.com', Accept: 'application/json' };
let tickers = null;

/** The company's SEC filing figures, or null for a symbol that doesn't file there or when SEC doesn't answer. */
async function fetchFacts(symbol) {
  const get = async (url) => {
    const r = await fetch(url, { headers: SEC_UA, signal: AbortSignal.timeout(8000) });
    if (r.ok) return r.json();
    discardBody(r);
    return null;
  };
  try {
    tickers ||= await get('https://www.sec.gov/files/company_tickers.json');
    const cik = Object.values(tickers || {}).find((c) => c.ticker === symbol)?.cik_str;
    return cik ? await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, '0')}.json`) : null;
  } catch {
    return null;
  }
}

// Ten years, for the year ends worked out from SEC filings.
async function fetchCloses(symbol) {
  for (const base of BASES) {
    try {
      const r = await fetch(`${base}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=10y&events=split`,
        { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(8000) });
      if (r.ok) return await r.json();
      discardBody(r);
    } catch { /* the other host */ }
  }
  return null;
}

export default async function handler(req, res) {
  const symbol = String(req.query?.symbol || '').toUpperCase().trim();
  if (!/^[A-Z0-9.\-^=]{1,15}$/.test(symbol)) return errorResponse(res, 400, 'symbol required');
  const json = await fetchSummary(symbol);
  if (!json) return errorResponse(res, 502, 'Earnings history unavailable');
  // After the summary, so it gets a crumb that the summary has already refreshed if it had gone stale.
  const [timeseries, chart] = await Promise.all([fetchValuation(symbol), fetchCloses(symbol)]);
  const valuation = parseValuation(timeseries);
  const closes = parseCloses(chart);
  // Its own field: apps already out draw every point in marketCap and pe.
  valuation.daily = { marketCap: dailyValuation(valuation.marketCap, closes), pe: dailyValuation(valuation.pe, closes) };
  // Also its own field, for the same reason. Funds and crypto have nothing to add to.
  if (valuation.marketCap.length || valuation.pe.length) {
    valuation.older = olderValuation(await fetchFacts(symbol), closes, parseSplits(chart), valuation);
  }
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.status(200).json({ symbol, quarters: parseEarningsHistory(json), analysts: parseAnalysts(json), insiders: parseInsiders(json), ownership: parseOwnership(json), valuation });
}
