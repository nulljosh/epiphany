import { useEffect, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { Card } from './ui';
import { formatCurrency, compactCurrency } from '../utils/formatting';

// Value against cost basis and amount invested, from the daily snapshots (server/api/portfolio-snapshot.js).
export default function GainChart({ dark, t, labelStyle }) {
  const [points, setPoints] = useState([]);
  const [shown, setShown] = useState({ market: true, cost: true, invested: true });

  useEffect(() => {
    let cancelled = false;
    fetch('/api/portfolio/history?limit=365', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows) => {
        if (cancelled || !Array.isArray(rows)) return;
        // Newest first from the server; days saved before cost was recorded have no point.
        setPoints(rows.flatMap((row) => {
          const gain = typeof row.holdings === 'string' ? JSON.parse(row.holdings) : row.holdings;
          return gain?.cost > 0 ? [{ date: row.snapshot_date, market: gain.market, cost: gain.cost, invested: gain.invested }] : [];
        }).reverse());
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // One day is not a line.
  if (points.length < 2) return null;

  // Only linked brokers report deposits, so the third line appears once two days have it.
  const hasInvested = points.filter((p) => p.invested > 0).length >= 2;
  const series = [
    { key: 'market', name: 'Value', color: t.green },
    { key: 'cost', name: 'Cost basis', color: t.textSecondary },
    ...(hasInvested ? [{ key: 'invested', name: 'Amount invested', color: t.blue }] : []),
  ];

  return (
    <Card dark={dark} t={t} style={{ marginBottom: 16, padding: 20 }}>
      <div style={labelStyle}>Gain</div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        {series.map((s) => (
          <button
            key={s.key}
            type="button"
            aria-pressed={shown[s.key]}
            onClick={() => setShown((now) => ({ ...now, [s.key]: !now[s.key] }))}
            style={{
              padding: '4px 12px', borderRadius: 999, border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer',
              background: shown[s.key] ? t.text : t.border, color: shown[s.key] ? t.bg : t.text,
            }}
          >
            {s.name}
          </button>
        ))}
      </div>
      <ResponsiveContainer width="100%" height={180}>
        <LineChart data={points}>
          <XAxis dataKey="date" tick={{ fontSize: 10, fill: t.textTertiary }} tickLine={false} axisLine={false} minTickGap={40} />
          <YAxis tick={{ fontSize: 10, fill: t.textTertiary }} tickLine={false} axisLine={false} width={52} domain={['auto', 'auto']} tickFormatter={compactCurrency} />
          <Tooltip formatter={(value) => formatCurrency(value, 'CAD')} contentStyle={{ background: t.bg, border: `1px solid ${t.border}`, fontSize: 12 }} />
          {series.filter((s) => shown[s.key]).map((s) => (
            <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
      <div style={{ fontSize: 11, color: t.textTertiary, marginTop: 8 }}>Holdings with a cost basis, in CAD, once a day.{hasInvested && ' Amount invested is deposits less withdrawals your broker reports.'}</div>
    </Card>
  );
}
