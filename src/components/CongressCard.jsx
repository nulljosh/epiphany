// Congress trades: the latest stock trade reports from US House members, with the ones you also hold
// in blue. Read only, from /api/congress.
import { useEffect, useState } from 'react';
import { Card } from './ui';

const VERBS = { buy: 'Bought', sell: 'Sold', exchange: 'Exchanged' };
const SHOWN = 4;
const short = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export default function CongressCard({ dark, t, holdings = [] }) {
  const [filings, setFilings] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch('/api/congress').then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(d => { if (live) { setFilings(d.filings || []); setFailed(!d.filings?.length); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const mine = new Set(holdings.map(h => String(h.symbol || '').toUpperCase()));
  const accent = t.accent || t.blue;

  if (failed) return null; // a missing card beats a broken one
  return (
    <Card dark={dark} t={t} style={{ marginBottom: 16 }}>
      <div style={{ padding: '16px 20px' }}>
        <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: t.textTertiary, marginBottom: 4 }}>Congress trades</div>
        <div style={{ fontSize: 11, color: t.textTertiary }}>US House members and their families, read from their latest reports. A report can come weeks after the trade.</div>
        {!filings && <div style={{ fontSize: 13, color: t.textTertiary, padding: '10px 0' }}>Loading reports…</div>}
        {filings?.map((f, i) => (
          <div key={f.id} style={{ padding: '12px 0', borderBottom: i === filings.length - 1 ? 'none' : `1px solid ${t.border}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: t.text }}>{f.name}</div>
              <div style={{ fontSize: 11, color: t.textTertiary, flexShrink: 0 }}>{f.district} · filed {short(f.filedAt)}</div>
            </div>
            {f.trades.slice(0, SHOWN).map((x, j) => (
              <div key={j} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, padding: '4px 0', color: t.textSecondary, fontVariantNumeric: 'tabular-nums' }}>
                <span>{VERBS[x.type]} <span style={{ fontWeight: 600, color: mine.has(x.ticker) ? accent : t.text }}>{x.ticker}</span> {short(x.date)}</span>
                <span>{x.amount}</span>
              </div>
            ))}
            <div style={{ fontSize: 11, color: t.textTertiary, marginTop: 4 }}>
              {f.trades.length > SHOWN && `${f.trades.length - SHOWN} more. `}
              {!f.trades.length && 'No stock trades we could read. '}
              <a href={f.filing} target="_blank" rel="noreferrer" style={{ color: accent }}>Read the report</a>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
