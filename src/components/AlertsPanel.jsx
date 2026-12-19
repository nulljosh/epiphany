import { useState, useMemo } from 'react';
import { usePremium, showPricing } from '../context/PremiumContext.js';

// The panel reads these variables with dark fallbacks; in light mode the overlay sets the light ones.
const LIGHT_VARS = {
  '--bg-secondary': '#ffffff', '--bg': '#f2f2f7', '--border': '#e5e5ea', '--border-muted': 'rgba(0,0,0,0.05)',
  '--text-primary': '#1d1d1f', '--text-secondary': '#6e6e73', '--text-tertiary': '#8e8e93', '--overlay': 'rgba(0,0,0,0.25)',
};

const styles = {
  overlay: {
    position: 'fixed', inset: 0, background: 'var(--overlay, rgba(0,0,0,0.5))',
    zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  panel: {
    background: 'var(--bg-secondary, #18181b)', border: '1px solid var(--border, #27272a)',
    borderRadius: 12, width: '100%', maxWidth: 420, maxHeight: '80vh',
    overflow: 'auto', padding: 24, position: 'relative',
  },
  header: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20,
  },
  title: {
    fontSize: 18, fontWeight: 600, color: 'var(--text-primary, #f4f4f5)', margin: 0,
  },
  close: {
    background: 'none', border: 'none', color: 'var(--text-secondary, #a1a1aa)',
    fontSize: 20, cursor: 'pointer', padding: '4px 8px', lineHeight: 1,
  },
  form: {
    display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap',
  },
  input: {
    flex: 1, minWidth: 80, padding: '8px 12px', fontSize: 14,
    background: 'var(--bg, #09090b)', border: '1px solid var(--border, #27272a)',
    borderRadius: 6, color: 'var(--text-primary, #f4f4f5)', outline: 'none',
    fontFamily: 'inherit',
  },
  dirBtn: (active) => ({
    padding: '8px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer',
    border: '1px solid var(--border, #27272a)', borderRadius: 6,
    background: active ? 'var(--accent, #3B82F6)' : 'transparent',
    color: active ? '#fff' : 'var(--text-secondary, #a1a1aa)',
    fontFamily: 'inherit', transition: 'all 0.15s',
  }),
  addBtn: {
    padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
    background: 'var(--accent, #3B82F6)', color: '#fff', border: 'none',
    borderRadius: 6, fontFamily: 'inherit',
  },
  section: { marginBottom: 16 },
  sectionLabel: {
    fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em',
    color: 'var(--text-tertiary, #71717a)', marginBottom: 8,
  },
  alertRow: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '10px 0', borderBottom: '1px solid var(--border-muted, rgba(255,255,255,0.03))',
  },
  alertInfo: { flex: 1 },
  symbol: { fontWeight: 600, color: 'var(--text-primary, #f4f4f5)', fontSize: 14 },
  detail: { color: 'var(--text-secondary, #a1a1aa)', fontSize: 12 },
  deleteBtn: {
    background: 'none', border: 'none', color: 'var(--danger, #ef4444)',
    cursor: 'pointer', fontSize: 16, padding: '4px 8px',
  },
  triggered: {
    color: 'var(--success, #30d158)', fontSize: 12, fontWeight: 500,
  },
  empty: {
    color: 'var(--text-tertiary, #71717a)', fontSize: 13, padding: '12px 0',
  },
  clearBtn: {
    background: 'none', border: '1px solid var(--border, #27272a)',
    color: 'var(--text-secondary, #a1a1aa)', padding: '6px 12px',
    borderRadius: 6, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
  },
  suggestions: {
    position: 'absolute', background: 'var(--bg-secondary, #18181b)',
    border: '1px solid var(--border, #27272a)', borderRadius: 6,
    maxHeight: 120, overflowY: 'auto', zIndex: 10, width: 'calc(100% - 48px)',
    marginTop: 2,
  },
  suggestionItem: {
    padding: '6px 12px', fontSize: 13, cursor: 'pointer',
    color: 'var(--text-primary, #f4f4f5)',
  },
};

const KINDS = [['price', 'Price'], ['move', 'Moves %'], ['high52', '52W high'], ['low52', '52W low'], ['earnings', 'Earnings'], ['results', 'Results'], ['digest', 'Weekly']];

function describeAlert(a) {
  const target = `$${Number(a.targetPrice ?? a.target_price).toFixed(2)}`;
  if (a.kind === 'earnings') return 'earnings day';
  if (a.kind === 'results') return 'earnings results';
  if (a.kind === 'move') return `moves ${Number(a.targetPrice ?? a.target_price)}% in a day`;
  if (a.kind === 'digest') return 'Sunday email: what reports this week';
  if (a.kind === 'high52') return `new 52 week high, past ${target}`;
  if (a.kind === 'low52') return `new 52 week low, under ${target}`;
  return `${a.direction} ${target}`;
}

export default function AlertsPanel({ onClose, alerts, onAdd, onRemove, onClearTriggered, watchlist = [], dark = true }) {
  const [symbol, setSymbol] = useState('');
  const [price, setPrice] = useState('');
  const [direction, setDirection] = useState('above');
  const [kind, setKind] = useState('price');
  const [error, setError] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);

  const activeAlerts = useMemo(() => alerts.filter(a => !a.triggered), [alerts]);
  const triggeredAlerts = useMemo(() => alerts.filter(a => a.triggered), [alerts]);

  const filtered = useMemo(() => {
    if (!symbol.trim()) return [];
    const q = symbol.toUpperCase();
    return watchlist.filter(s => s.includes(q) && s !== q).slice(0, 6);
  }, [symbol, watchlist]);

  const isPro = usePremium();
  const handleAdd = async () => {
    if (!isPro) { showPricing(); return; } // price alerts are Premium
    const sym = symbol.trim().toUpperCase();
    const p = parseFloat(price);
    if ((!sym && kind !== 'digest') || ((kind === 'price' || kind === 'move') && (isNaN(p) || p <= 0))) return;
    const made = await onAdd(sym, kind === 'price' || kind === 'move' ? p : null, direction, kind);
    if (made?.error) { setError(made.error); return; }
    setError('');
    setSymbol('');
    setPrice('');
  };

  return (
    <div style={{ ...styles.overlay, ...(dark ? {} : LIGHT_VARS) }} onClick={onClose}>
      <div style={styles.panel} onClick={e => e.stopPropagation()}>
        <div style={styles.header}>
          <h3 style={styles.title}>Price Alerts</h3>
          <button style={styles.close} onClick={onClose}>&times;</button>
        </div>

        {!isPro && <div style={{ ...styles.empty, paddingTop: 0 }}>Price alerts are part of Pro. Free for 3 days, then $1.99 a month.</div>}

        <div style={{ ...styles.form, marginBottom: 8 }}>
          {KINDS.map(([k, label]) => (
            <button key={k} style={styles.dirBtn(kind === k)} onClick={() => setKind(k)}>{label}</button>
          ))}
        </div>
        <div style={styles.form}>
          {kind === 'digest' && <div style={{ ...styles.detail, flex: 1, alignSelf: 'center' }}>Every stock on your watchlists</div>}
          {kind !== 'digest' && <div style={{ position: 'relative', flex: 1, minWidth: 80 }}>
            <input
              style={{ ...styles.input, width: '100%', boxSizing: 'border-box' }}
              placeholder="Symbol"
              value={symbol}
              onChange={e => { setSymbol(e.target.value); setShowSuggestions(true); }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              onKeyDown={e => e.key === 'Enter' && handleAdd()}
            />
            {showSuggestions && filtered.length > 0 && (
              <div style={styles.suggestions}>
                {filtered.map(s => (
                  <div key={s} style={styles.suggestionItem}
                    onMouseDown={() => { setSymbol(s); setShowSuggestions(false); }}>
                    {s}
                  </div>
                ))}
              </div>
            )}
          </div>}
          {kind === 'move' && (
            <input style={{ ...styles.input, maxWidth: 100 }} placeholder="Percent" aria-label="Move in a day, percent" type="number" step="0.5"
              value={price} onChange={e => setPrice(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleAdd()} />
          )}
          {kind === 'price' && <>
          <input
            style={{ ...styles.input, maxWidth: 100 }}
            placeholder="Price"
            type="number"
            step="0.01"
            value={price}
            onChange={e => setPrice(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleAdd()}
          />
          <button style={styles.dirBtn(direction === 'above')} onClick={() => setDirection('above')}>Above</button>
          <button style={styles.dirBtn(direction === 'below')} onClick={() => setDirection('below')}>Below</button>
          </>}
          <button style={styles.addBtn} onClick={handleAdd}>{isPro ? 'Add' : 'Unlock'}</button>
        </div>
        {error && <div style={{ ...styles.detail, color: 'var(--danger, #ef4444)', marginBottom: 8 }}>{error}</div>}
        <div style={{ ...styles.detail, marginBottom: 16 }}>{kind === 'digest' ? 'One email each Sunday with what reports that week.' : 'We email you when it hits, even with Epiphany closed.'}</div>

        <div style={styles.section}>
          <div style={styles.sectionLabel}>Active ({activeAlerts.length})</div>
          {activeAlerts.length === 0 && <div style={styles.empty}>No active alerts</div>}
          {activeAlerts.map(a => (
            <div key={a.id} style={styles.alertRow}>
              <div style={styles.alertInfo}>
                <span style={styles.symbol}>{a.kind === 'digest' ? 'Watchlist' : a.symbol}</span>{' '}
                <span style={styles.detail}>{describeAlert(a)}</span>
              </div>
              <button style={styles.deleteBtn} onClick={() => onRemove(a.id)}>&times;</button>
            </div>
          ))}
        </div>

        {triggeredAlerts.length > 0 && (
          <div style={styles.section}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <div style={styles.sectionLabel}>Triggered ({triggeredAlerts.length})</div>
              <button style={styles.clearBtn} onClick={onClearTriggered}>Clear All</button>
            </div>
            {triggeredAlerts.map(a => (
              <div key={a.id} style={styles.alertRow}>
                <div style={styles.alertInfo}>
                  <span style={styles.symbol}>{a.symbol}</span>{' '}
                  <span style={styles.triggered}>
                    {a.triggeredPrice ? `Hit $${a.triggeredPrice.toFixed(2)} ` : 'Hit '}({describeAlert(a)})
                  </span>
                </div>
                <button style={styles.deleteBtn} onClick={() => onRemove(a.id)}>&times;</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
