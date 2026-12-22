// Performance from the daily snapshots (portfolio_history rows, one per user per day). Dates are
// YYYY-MM-DD strings, so they sort and compare as text. Nothing here fakes a return: a range that
// starts before the first snapshot gives null until enough days have been saved.

// Rows to a sorted [{ date, value }], oldest first, dropping any row without a usable number.
export function toSeries(rows = [], valueKey = 'total_value', dateKey = 'snapshot_date') {
  return rows
    .map((r) => ({ date: r?.[dateKey], value: r?.[valueKey] == null ? NaN : Number(r[valueKey]) }))
    .filter((p) => p.date && Number.isFinite(p.value))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// Last point on or before `date`, or null when the series starts after it.
function pointOn(series, date) {
  let found = null;
  for (const p of series) {
    if (p.date > date) break;
    found = p;
  }
  return found;
}

// Change from the last point on or before `from` to the last point on or before `to` (default: the latest).
export function returnBetween(series, from, to) {
  const end = to ?? series.at(-1)?.date;
  const start = pointOn(series, from);
  const last = pointOn(series, end);
  if (!start || !last || start.date === last.date || start.value <= 0) return null;
  return { percent: last.value / start.value - 1, from: start.date, to: last.date };
}

// First day of each range, counted back from `today`: 1M and 3M keep the day of the month (clamped to the
// month's end), YTD starts in January.
export function rangeStarts(today = new Date().toISOString().slice(0, 10)) {
  const [y, m, d] = today.split('-').map(Number);
  const back = (n) => {
    const k = m - 1 - n;
    const last = new Date(Date.UTC(y, k + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, k, Math.min(d, last))).toISOString().slice(0, 10);
  };
  return { '1M': back(1), '3M': back(3), YTD: `${y}-01-01` };
}

// Return over 1M, 3M and YTD for the portfolio and the S&P 500 (`benchmark`, same shape), both to `today`
// (the last snapshot on or before it).
export function periodReturns(series, benchmark = [], today = new Date().toISOString().slice(0, 10)) {
  const to = today;
  return Object.fromEntries(Object.entries(rangeStarts(today)).map(([label, from]) => [label, {
    portfolio: returnBetween(series, from, to)?.percent ?? null,
    sp500: returnBetween(benchmark, from, to)?.percent ?? null,
  }]));
}

// Month-end to month-end change, oldest first. Month-end means the last snapshot in that month. A month
// with no snapshot in the month before it (a gap) has no change.
export function monthChanges(series) {
  const ends = new Map();
  for (const p of series) ends.set(p.date.slice(0, 7), p);
  const months = [...ends.keys()];
  const out = [];
  for (let i = 1; i < months.length; i++) {
    const [y, m] = months[i].split('-').map(Number);
    const before = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    const prev = ends.get(months[i - 1]);
    const cur = ends.get(months[i]);
    if (before !== months[i - 1] || !(prev.value > 0)) continue;
    out.push({ month: months[i], percent: cur.value / prev.value - 1 });
  }
  return out;
}

// Monthly returns grid: one row per year, newest year first, twelve months each (null where unknown).
export function monthlyReturns(series) {
  const grid = new Map();
  for (const { month, percent } of monthChanges(series)) {
    const [y, m] = month.split('-').map(Number);
    if (!grid.has(y)) grid.set(y, Array(12).fill(null));
    grid.get(y)[m - 1] = percent;
  }
  return [...grid].sort((a, b) => b[0] - a[0]).map(([year, months]) => ({ year, months }));
}

// Share of months that were up, or, with a `benchmark` series, that beat the benchmark's same month.
// Only months both series cover count. Null when there are none.
export function hitRate(series, benchmark = null) {
  const bench = benchmark ? new Map(monthChanges(benchmark).map((m) => [m.month, m.percent])) : null;
  const scored = monthChanges(series).filter((m) => !bench || bench.has(m.month));
  if (!scored.length) return null;
  const hits = scored.filter((m) => (bench ? m.percent > bench.get(m.month) : m.percent > 0)).length;
  return { hits, months: scored.length, rate: hits / scored.length };
}
