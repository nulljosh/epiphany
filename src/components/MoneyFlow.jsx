import { formatCurrency } from '../utils/formatting';
import { moneyFlow, ribbon } from '../utils/moneyFlow';

const clip = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

// Where a month's money went, drawn from what came in. The shapes stretch with the card; the words never do.
export default function MoneyFlow({ moneyIn, grouped, t }) {
  const flow = moneyFlow(moneyIn, grouped);
  if (!flow) return null;
  const { sources, targets, height } = flow;
  return (
    <div role="img" aria-label={`${formatCurrency(moneyIn)} in. ${targets.map((n) => `${n.name} ${formatCurrency(n.amount)}`).join(', ')}.`}
      style={{ display: 'flex', gap: 8, marginTop: 12, height, fontSize: 12 }}>
      <div style={{ position: 'relative', width: 82, flexShrink: 0 }}>
        {sources.map((n) => (
          <div key={n.name} style={{ position: 'absolute', top: n.y + n.h / 2, transform: 'translateY(-50%)', right: 0, left: 0, textAlign: 'right', lineHeight: 1.25 }}>
            <div style={{ color: t.textSecondary }}>{n.name}</div>
            <div style={{ color: t.text, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(n.amount)}</div>
          </div>
        ))}
      </div>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true" style={{ flex: 1, minWidth: 0, height, display: 'block' }}>
        {targets.map((n) => <path key={n.name} d={ribbon(n.from, n.y, Math.max(n.h, 1))} fill={n.color} fillOpacity="0.55" />)}
      </svg>
      <div style={{ position: 'relative', width: 168, flexShrink: 0 }}>
        {targets.map((n) => (
          <div key={n.name} style={{ position: 'absolute', top: n.mid, transform: 'translateY(-50%)', left: 0, right: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: n.color, flexShrink: 0 }} />
            <span style={{ ...clip, color: t.text }}>{n.name}</span>
            <span style={{ marginLeft: 'auto', color: t.textSecondary, fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(n.amount)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
