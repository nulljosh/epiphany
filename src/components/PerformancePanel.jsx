import { useEffect, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { Card } from './ui';
import { formatCurrency, compactCurrency } from '../utils/formatting';
import { toSeries, returnBetween, periodReturns, monthlyReturns, hitRate } from '../utils/performance';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// A signed percent, or a dash where there is not enough history yet.
const pct = (v) => (v == null ? '-' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);

// Net worth, returns against the S&P 500, a custom range, a monthly grid and hit rate, all from the daily
// snapshots (server/api/portfolio-snapshot.js). The S&P 500 is Yahoo's ^GSPC, read through /api/history.
export default function PerformancePanel({ dark, t, labelStyle }) {
  const [series, setSeries] = useState([]);
  const [bench, setBench] = useState([]);
  const [range, setRange] = useState({ from: '', to: '' });

  useEffect(() => {
    let cancelled = false;
    const history = fetch('/api/portfolio/history?limit=365', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : []))
      .catch(() => []);
    const spx = fetch('/api/history?symbol=Us500&range=2y&interval=1d')
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null);
    Promise.all([history, spx]).then(([rows, hist]) => {
      if (cancelled) return;
      setSeries(toSeries(Array.isArray(rows) ? rows : [], 'total_value', 'snapshot_date'));
      setBench(toSeries(Array.isArray(hist?.history) ? hist.history : [], 'close', 'date'));
    });
    return () => { cancelled = true; };
  }, []);

  // One saved day is not a line, so nothing is shown until there are two.
  if (series.length < 2) return null;

  const today = series.at(-1).date;
  const first = series[0].date;
  // The custom range starts and ends on the saved history unless the user picks other dates.
  const from = range.from || first;
  const to = range.to || today;
  const ordered = from < to;
  const periods = periodReturns(series, bench, today);
  const custom = ordered
    ? { portfolio: returnBetween(series, from, to)?.percent ?? null, sp500: returnBetween(bench, from, to)?.percent ?? null }
    : null;
  const grid = monthlyReturns(series);
  const up = hitRate(series);
  const beat = bench.length ? hitRate(series, bench) : null;

  const tone = (v) => (v == null ? t.textTertiary : v >= 0 ? t.green : t.red);
  const cell = { padding: '6px 4px', textAlign: 'right', fontSize: 12, fontVariantNumeric: 'tabular-nums' };
  const heading = { ...labelStyle, marginTop: 16 };

  return (
    <Card dark={dark} t={t} style={{ marginBottom: 16, padding: 20 }}>
      <div style={labelStyle}>Net worth</div>
      <ResponsiveContainer width="100%" height={180}>
        <LineChart data={series}>
          <XAxis dataKey="date" tick={{ fontSize: 10, fill: t.textTertiary }} tickLine={false} axisLine={false} minTickGap={40} />
          <YAxis tick={{ fontSize: 10, fill: t.textTertiary }} tickLine={false} axisLine={false} width={52} domain={['auto', 'auto']} tickFormatter={compactCurrency} />
          <Tooltip formatter={(value) => formatCurrency(value, 'CAD')} contentStyle={{ background: t.bg, border: `1px solid ${t.border}`, fontSize: 12 }} />
          <Line type="monotone" dataKey="value" name="Net worth" stroke={t.green} strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>

      <div style={heading}>Return against the S&P 500</div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ fontSize: 11, color: t.textTertiary }}>
            <th style={{ ...cell, textAlign: 'left' }} />
            <th style={cell}>You</th>
            <th style={cell}>S&P 500</th>
          </tr>
        </thead>
        <tbody>
          {['1M', '3M', 'YTD'].map((label) => (
            <tr key={label}>
              <td style={{ ...cell, textAlign: 'left', color: t.text }}>{label}</td>
              <td style={{ ...cell, color: tone(periods[label].portfolio) }}>{pct(periods[label].portfolio)}</td>
              <td style={{ ...cell, color: tone(periods[label].sp500) }}>{pct(periods[label].sp500)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={heading}>Custom range</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, color: t.text }}>
        <input
          type="date"
          aria-label="Start date"
          value={from}
          min={first}
          max={today}
          onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
        />
        <span>to</span>
        <input
          type="date"
          aria-label="End date"
          value={to}
          min={first}
          max={today}
          onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
        />
      </div>
      {custom ? (
        <div style={{ fontSize: 12, color: t.text, marginTop: 8 }}>
          You {pct(custom.portfolio)}, S&P 500 {pct(custom.sp500)}
        </div>
      ) : (
        <div style={{ fontSize: 11, color: t.textTertiary, marginTop: 8 }}>The start date must be before the end date.</div>
      )}

      {grid.length > 0 && (
        <>
          <div style={heading}>Monthly returns</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ fontSize: 10, color: t.textTertiary }}>
                  <th style={{ ...cell, textAlign: 'left' }} />
                  {MONTHS.map((m) => <th key={m} style={{ ...cell, fontSize: 10, padding: '6px 2px' }}>{m}</th>)}
                </tr>
              </thead>
              <tbody>
                {grid.map(({ year, months }) => (
                  <tr key={year}>
                    <td style={{ ...cell, textAlign: 'left', color: t.text }}>{year}</td>
                    {months.map((v, i) => (
                      <td key={MONTHS[i]} style={{ ...cell, fontSize: 10, padding: '6px 2px', color: tone(v) }}>{v == null ? '' : pct(v)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {(up || beat) && (
        <>
          <div style={heading}>Hit rate</div>
          <div style={{ fontSize: 12, color: t.text, display: 'grid', gap: 4 }}>
            {up && <div>Up months: {up.hits} of {up.months} ({Math.round(up.rate * 100)}%)</div>}
            {beat && <div>Months that beat the S&P 500: {beat.hits} of {beat.months} ({Math.round(beat.rate * 100)}%)</div>}
          </div>
        </>
      )}

      <div style={{ fontSize: 11, color: t.textTertiary, marginTop: 12 }}>
        Based on your saved daily snapshots. Money you add or take out counts as a change too. A month counts from its last saved day, so gaps leave months blank.
      </div>
    </Card>
  );
}
