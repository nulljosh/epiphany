import { useEffect, useState } from 'react';
import { formatCurrency } from '../utils/formatting';

const W = 300, H = 120;
const pct = (n) => `${Math.round(n * 100)}%`;

// Where the price could be, from /api/forecast, drawn as a fan: the band where 9 in 10 outcomes end, the middle
// half inside it, and the middle line. Shared/Forecast.swift says the same things in the apps.
export default function ForecastCard({ symbol, t, style }) {
  const [data, setData] = useState(null);
  const [key, setKey] = useState('1y');
  useEffect(() => {
    let gone = false;
    fetch(`/api/forecast?symbol=${encodeURIComponent(symbol)}`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!gone && d?.horizons) setData(d); }).catch(() => {});
    return () => { gone = true; };
  }, [symbol]);

  const h = data?.horizons.find((x) => x.key === key);
  if (!h) return null;
  const [low, , mid, , high] = h.points[h.points.length - 1];
  // A log scale, so a double and a halving are the same height.
  const all = h.points.flat().map(Math.log);
  const min = Math.min(...all), span = Math.max(...all) - min || 1;
  const xy = (p, i, q) => `${(i / (h.points.length - 1)) * W},${H - 4 - ((Math.log(p[q]) - min) / span) * (H - 8)}`;
  const line = (q) => h.points.map((p, i) => xy(p, i, q));
  const band = (lo, hi) => [...line(hi), ...line(lo).reverse()].join(' ');
  const today = xy(h.points[0], 0, 2).split(',')[1];
  const summary = `In ${h.label}, 9 in 10 outcomes end between ${formatCurrency(low)} and ${formatCurrency(high)}`;

  return (
    <div style={style}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: t.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Forecast</div>
        <div role="group" aria-label="Forecast length" style={{ display: 'flex', gap: 4 }}>
          {data.horizons.map((x) => (
            <button key={x.key} type="button" aria-pressed={x.key === key} aria-label={x.label} onClick={() => setKey(x.key)}
              style={{ border: 'none', borderRadius: 8, padding: '6px 12px', minHeight: 36, minWidth: 44, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                background: x.key === key ? '#0A84FF' : 'transparent', color: x.key === key ? '#fff' : t.textSecondary }}>
              {x.key.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="img" aria-label={summary}>
        <polygon points={band(0, 4)} fill="#0A84FF" fillOpacity="0.14" />
        <polygon points={band(1, 3)} fill="#0A84FF" fillOpacity="0.24" />
        <line x1="0" x2={W} y1={today} y2={today} stroke={t.textSecondary} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        <polyline points={line(2).join(' ')} fill="none" stroke="#0A84FF" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: t.textSecondary, marginBottom: 8 }}>
        <span>Today {formatCurrency(data.price)}</span><span>In {h.label}</span>
      </div>
      <div style={{ fontSize: 15, fontWeight: 600, color: t.text }}>{formatCurrency(low)} to {formatCurrency(high)}</div>
      <div style={{ fontSize: 12, color: t.textSecondary, marginTop: 2 }}>
        9 in 10 outcomes end there. Middle {formatCurrency(mid)}, {pct(h.odds)} chance it is higher than today.
      </div>
      {h.replay && (
        <div style={{ fontSize: 12, color: t.textSecondary, marginTop: 4 }}>
          Replaying its own past days: {formatCurrency(h.replay.low)} to {formatCurrency(h.replay.high)}, {pct(h.replay.odds)} higher.
        </div>
      )}
      <div style={{ fontSize: 11, color: t.textSecondary, marginTop: 8 }}>
        Swings of {pct(h.vol)} a year, {h.source === 'options' ? 'priced by options' : 'from its past year'}. Assumes stocks average {pct(data.drift)} a year.
        {h.replay ? '' : ` Only ${data.days} days of history, so there is no replay.`} A model, not advice.
      </div>
    </div>
  );
}
