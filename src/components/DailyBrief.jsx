import { useEffect, useState } from 'react';
import { briefSpeech } from '../utils/brief';

export default function DailyBrief({ t, font, dark, isPro }) {
  const [brief, setBrief] = useState(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(true);
  const [locked, setLocked] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

  // Stop talking when the brief goes away.
  useEffect(() => () => { if (canSpeak) window.speechSynthesis.cancel(); }, [canSpeak]);

  const toggleSpeech = () => {
    if (speaking) { window.speechSynthesis.cancel(); setSpeaking(false); return; }
    const u = new SpeechSynthesisUtterance(briefSpeech(brief));
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(u);
    setSpeaking(true);
  };

  useEffect(() => {
    if (!isPro) { setLoading(false); setLocked(true); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/daily-brief', { credentials: 'include' });
        if (res.status === 402) { if (!cancelled) setLocked(true); return; }
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setBrief(data);
      } catch { /* ignore */ } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isPro]);

  if (loading) return null;

  if (locked) {
    return (
      <div style={{
        background: dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
        border: `1px solid ${t.border}`,
        borderRadius: 10,
        padding: '10px 12px',
        marginBottom: 12,
        fontFamily: font,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
      }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: t.textSecondary }}>Daily Brief is part of Pro</span>
        <button
          onClick={() => window.dispatchEvent(new Event('epiphany:show-pricing'))}
          style={{ background: 'none', border: `1px solid ${t.border}`, borderRadius: 6, color: t.textSecondary, cursor: 'pointer', fontSize: 13, padding: '5px 12px', fontFamily: font }}
        >
          Upgrade
        </button>
      </div>
    );
  }

  if (!brief) return null;

  const ts = brief.generatedAt ? new Date(brief.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <div style={{
      background: dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
      border: `1px solid ${t.border}`,
      borderRadius: 10,
      padding: '10px 12px',
      marginBottom: 12,
      fontFamily: font,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: expanded ? 8 : 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: t.textSecondary }}>Daily Brief</span>
          {ts && <span style={{ fontSize: 12, color: t.textSecondary }}>{ts}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {canSpeak && brief.points?.length > 0 && (
          <button onClick={toggleSpeech} aria-label={speaking ? 'Stop reading the brief' : 'Read the brief aloud'}
            style={{ background: 'none', border: `1px solid ${t.border}`, borderRadius: 6, color: t.textSecondary, cursor: 'pointer', fontSize: 13, padding: '5px 12px', fontFamily: font }}>
            {speaking ? 'Stop' : 'Listen'}
          </button>
        )}
        <button
          onClick={() => setExpanded(v => !v)}
          aria-expanded={expanded}
          aria-label={expanded ? 'Hide the brief' : 'Show the brief'}
          style={{ background: 'none', border: 'none', color: t.textSecondary, cursor: 'pointer', fontSize: 12, padding: '6px 8px', fontFamily: font }}
        >
          {expanded ? '▲' : '▼'}
        </button>
        </div>
      </div>


      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {brief.points?.length > 0 ? brief.points.map((pt, i) => (
            <div key={i} style={{ display: 'flex', gap: 6, fontSize: 13, color: t.text, lineHeight: 1.45 }}>
              <span style={{ color: t.textTertiary, flex: '0 0 auto' }}>·</span>
              <span>{pt}</span>
            </div>
          )) : (
            <div style={{ fontSize: 13, color: t.textSecondary }}>Nothing to report yet</div>
          )}
          {(brief.gainers?.length > 0 || brief.losers?.length > 0) && (
            <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
              {brief.gainers?.slice(0, 3).map(g => (
                <span key={g.symbol} style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, background: 'rgba(52,199,89,0.15)', color: dark ? '#4ade80' : '#1a7f37' }}>
                  {g.symbol} +{Math.abs(g.change).toFixed(1)}%
                </span>
              ))}
              {brief.losers?.slice(0, 3).map(l => (
                <span key={l.symbol} style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, background: 'rgba(255,59,48,0.12)', color: dark ? '#f87171' : '#c62828' }}>
                  {l.symbol} -{Math.abs(l.change).toFixed(1)}%
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
