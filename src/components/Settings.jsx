import { useState, useEffect, useRef, useCallback } from 'react';
import { SYSTEM_FONT as font } from '../utils/formatting';
import { version } from '../../package.json';
import { fileToBase64 } from '../utils/helpers';
import { usePremium, showPricing } from '../context/PremiumContext.js';

const BASE_NAV = [
  { id: 'account', label: 'Account' },
  { id: 'security', label: 'Security' },
  { id: 'brokerage', label: 'Brokerage' },
  { id: 'map', label: 'Map Layers' },
  { id: 'about', label: 'About' },
];

const MAP_LAYERS = [['incidents', 'Incidents'], ['crime', 'Crime'], ['traffic', 'Traffic'], ['flights', 'Flights'], ['weather', 'Weather'], ['earthquakes', 'Earthquakes'], ['wildfires', 'Wildfires'], ['aqi', 'Air quality'], ['storms', 'Storms'], ['rain', 'Rain radar'], ['localEvents', 'Local events']];
// Sub-filters under Flights, stored in mapLayers as flights_<kind>.
const FLIGHT_KINDS = [['passenger', 'Passenger'], ['cargo', 'Cargo'], ['military', 'Military'], ['private', 'Private']].map(([kind, text]) => [`flights_${kind}`, `${text} flights`]);
const DEV_LAYERS = [['news', 'News'], ['predictions', 'Predictions'], ['heatmap', 'Heatmap']];

function Row({ label, children, t }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderBottom: `1px solid ${t.border}` }}>
      <span style={{ fontSize: 13, color: t.text, fontFamily: font }}>{label}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{children}</div>
    </div>
  );
}

export default function Settings({ dark, setDark, t, mapLayers, setMapLayers, tickerVisible, setTickerVisible, user, logout, changeName, changeEmail, changePassword, refreshUser }) {
  const [section, setSection] = useState('account');
  const devMode = typeof localStorage !== 'undefined' && !!localStorage.getItem('epiphany_dev');
  const layerRows = [...MAP_LAYERS, ...(mapLayers?.flights === false ? [] : FLIGHT_KINDS), ...(devMode ? DEV_LAYERS : [])];

  const [name, setName] = useState(user?.name || '');
  useEffect(() => { setName(user?.name || ''); }, [user?.name]);
  const [nameSaving, setNameSaving] = useState(false);
  const [nameMsg, setNameMsg] = useState(null);

  const [showEmailForm, setShowEmailForm] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailMsg, setEmailMsg] = useState(null);

  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState(null);

  useEffect(() => {
    if (refreshUser) refreshUser();
  }, []);

  // Read-only brokerage sync via SnapTrade. One button: registers the user, opens the
  // hosted connection portal if nothing is linked, otherwise pulls holdings + cash.
  const isPro = usePremium();
  const [brokerSyncing, setBrokerSyncing] = useState(false);
  const [brokerSnapshot, setBrokerSnapshot] = useState(null);
  const [brokerMsg, setBrokerMsg] = useState(null);

  const [brokerDisconnecting, setBrokerDisconnecting] = useState(false);
  const handleBrokerDisconnect = async (connectionId) => {
    if (!window.confirm('Disconnect this brokerage? Holdings will stop syncing.')) return;
    setBrokerDisconnecting(true); setBrokerMsg(null);
    try {
      const res = await fetch('/api/broker/disconnect', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connectionId }) });
      const d = await res.json();
      if (d.ok) { setBrokerSnapshot(null); setBrokerMsg({ error: false, text: 'Brokerage disconnected' }); }
      else setBrokerMsg({ error: true, text: d.error || 'Disconnect failed' });
    } catch { setBrokerMsg({ error: true, text: 'Network error' }); }
    setBrokerDisconnecting(false);
  };

  const handleBrokerSync = async ({ auto = false, force = false, action = null } = {}) => {
    // Free keeps one portfolio; linking another is Premium.
    if (action === 'connect-additional' && !isPro) { setBrokerMsg({ error: false, text: 'Connecting another brokerage is part of Pro. Free for 3 days, then $1.99 a month.' }); showPricing(); return; }
    setBrokerSyncing(true); if (!auto) setBrokerMsg(null);
    try {
      const res = await fetch('/api/broker/sync', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force, ...(action ? { action } : {}) }) });
      const d = await res.json();
      if (d.upgradeRequired) {
        setBrokerMsg({ error: false, text: 'Connecting another brokerage is a Premium feature. Upgrade in Settings → Subscription.' });
      } else if (d.skipped) { if (!auto) setBrokerMsg({ error: false, text: 'Brokerage sync not configured yet' }); }
      else if (d.linkUrl) {
        // Auto-check on tab open must not pop the connection portal uninvited.
        if (!auto) {
          window.open(d.linkUrl, '_blank', 'noopener');
          setBrokerMsg({ error: false, text: 'Finish linking in the popup, then press Sync again' });
        }
      } else if (d.linked) {
        setBrokerSnapshot(d);
        setBrokerMsg({ error: false, text: `Synced ${new Date(d.syncedAt).toLocaleTimeString()}` });
      } else if (!auto) { setBrokerMsg({ error: true, text: d.error || 'Sync failed' }); }
    } catch { if (!auto) setBrokerMsg({ error: true, text: 'Network error' }); }
    setBrokerSyncing(false);
  };

  // Bank link through Plaid's hosted sign-in. The section stays hidden until the server has Plaid keys.
  const [bank, setBank] = useState(null);
  const [bankBusy, setBankBusy] = useState(false);
  const [bankMsg, setBankMsg] = useState(null);
  const callBank = async (body) => {
    setBankBusy(true); setBankMsg(null);
    try {
      const res = await fetch('/api/bank', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json();
      if (d.linkUrl) { window.location.assign(d.linkUrl); return; }
      else if (!d.ok) setBankMsg(d.error || 'Bank link failed');
      else if (body.action === 'disconnect') setBank(b => ({ ...b, banks: b.banks.filter(x => x.itemId !== body.itemId) }));
      else setBank(d);
    } catch { setBankMsg('Network error'); }
    setBankBusy(false);
  };
  useEffect(() => {
    if (section === 'brokerage' && !bank) callBank({ action: 'status' });
  }, [section]);

  // "One and done": opening the Brokerage tab pulls status from the 25min KV
  // cache so connection state + holdings render without a click.
  useEffect(() => {
    if (section === 'brokerage' && !brokerSnapshot) handleBrokerSync({ auto: true });
  }, [section]);

  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarMsg, setAvatarMsg] = useState(null);
  const avatarMsgTimerRef = useRef(null);
  const [avatarVersion, setAvatarVersion] = useState(null);
  const [localAvatarUrl, setLocalAvatarUrl] = useState(null);
  const [imgError, setImgError] = useState(false);
  const baseAvatarUrl = localAvatarUrl || user?.avatarUrl;
  // Data URLs carry their own bytes, so a cache-buster would only corrupt the base64.
  const avatarUrl = !baseAvatarUrl ? null
    : baseAvatarUrl.startsWith('data:') ? baseAvatarUrl
    : `${baseAvatarUrl}?v=${avatarVersion || user?.avatarUpdatedAt || '1'}`;
  useEffect(() => { setImgError(false); }, [avatarUrl]);

  // 18 Wall Street still lifes made with Higgsfield (scripts/avatars.sh). /avatars/gods stays for older app builds.
  const randomGlyphAvatar = () => `/avatars/street/${Math.floor(Math.random() * 18)}.jpg`;

  const showAvatarMsg = useCallback((msg) => {
    if (avatarMsgTimerRef.current) clearTimeout(avatarMsgTimerRef.current);
    setAvatarMsg(msg);
    avatarMsgTimerRef.current = setTimeout(() => setAvatarMsg(null), 3000);
  }, []);

  const handleGenerateAvatar = async () => {
    const path = randomGlyphAvatar();
    setLocalAvatarUrl(path);
    setAvatarUploading(true);
    try {
      const bytes = new Uint8Array(await (await fetch(path)).arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      const res = await fetch('/api/avatar', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: btoa(binary), format: 'jpeg' }) });
      const data = await res.json();
      if (data.ok && data.avatarUrl) { setLocalAvatarUrl(data.avatarUrl); setAvatarVersion(Date.now()); showAvatarMsg({ text: 'Saved', error: false }); }
      else showAvatarMsg({ text: data.error || 'Failed', error: true });
    } catch { showAvatarMsg({ text: 'Failed', error: true }); }
    finally { setAvatarUploading(false); }
  };

  const handleNameSave = async () => {
    if (!name.trim() || name === user?.name) return;
    setNameSaving(true); setNameMsg(null);
    const result = await changeName(name.trim());
    setNameSaving(false);
    setNameMsg(result.ok ? { text: 'Saved', error: false } : { text: result.error, error: true });
  };

  const handleEmailChange = async () => {
    if (!newEmail.trim() || !emailPassword) return;
    setEmailSaving(true); setEmailMsg(null);
    const result = await changeEmail(newEmail.trim(), emailPassword);
    setEmailSaving(false);
    if (result.ok) { setEmailMsg({ text: 'Email updated', error: false }); setShowEmailForm(false); setNewEmail(''); setEmailPassword(''); }
    else setEmailMsg({ text: result.error, error: true });
  };

  const handlePasswordChange = async () => {
    if (!currentPw || !newPw) return;
    if (newPw !== confirmPw) { setPwMsg({ text: 'Passwords do not match', error: true }); return; }
    setPwSaving(true); setPwMsg(null);
    const result = await changePassword(currentPw, newPw);
    setPwSaving(false);
    if (result.ok) { setPwMsg({ text: 'Password updated', error: false }); setShowPasswordForm(false); setCurrentPw(''); setNewPw(''); setConfirmPw(''); }
    else setPwMsg({ text: result.error, error: true });
  };

  const tierLabel = isPro ? 'Pro' : 'Free';
  const tierColor = isPro ? '#C2A878' : t.textTertiary;

  const inputStyle = { width: '100%', padding: '7px 10px', fontSize: 12, fontFamily: font, background: t.glass, border: `1px solid ${t.border}`, borderRadius: 6, color: t.text, outline: 'none', boxSizing: 'border-box' };
  const btnStyle = (primary) => ({ padding: '6px 12px', fontSize: 11, fontWeight: 600, fontFamily: font, background: primary ? t.text : 'transparent', color: primary ? t.bg : t.textSecondary, border: `1px solid ${primary ? 'transparent' : t.border}`, borderRadius: 6, cursor: 'pointer', transition: 'all 0.15s' });
  const msgStyle = (isError) => ({ fontSize: 11, color: isError ? '#ef4444' : t.green, marginTop: 4 });

  const navStyle = (active) => ({
    display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', fontSize: 13, fontFamily: font,
    fontWeight: active ? 600 : 400, color: active ? t.text : t.textSecondary,
    background: active ? (dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)') : 'transparent',
    border: 'none', borderRadius: 6, cursor: 'pointer', transition: 'all 0.15s',
  });

  return (
    <div className="settings-shell" style={{ display: 'flex', height: '100%', minHeight: 0 }}>
      {/* Phones: the side list becomes a row of tabs on top so the form gets the full width. */}
      <style>{`@media (max-width: 640px) {
        .settings-shell { flex-direction: column !important; }
        .settings-side { width: auto !important; display: flex; gap: 4px; overflow-x: auto; padding: 8px 12px !important; border-right: none !important; border-bottom: 1px solid ${t.border}; }
        .settings-side .settings-side-title { display: none; }
        .settings-side button { width: auto !important; white-space: nowrap; flex-shrink: 0; }
      }`}</style>
      {/* Sidebar */}
      <div className="settings-side" style={{ width: 140, flexShrink: 0, padding: '16px 8px', borderRight: `1px solid ${t.border}` }}>
        <div className="settings-side-title" style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: t.textTertiary, padding: '0 12px', marginBottom: 8 }}>Settings</div>
        {BASE_NAV.map(item => (
          <button key={item.id} style={navStyle(section === item.id)} onClick={() => setSection(item.id)}>
            {item.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div style={{ flex: 1, padding: '16px 20px', overflowY: 'auto' }}>

        {section === 'account' && user && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
              <div onClick={handleGenerateAvatar} style={{ width: 48, height: 48, borderRadius: '50%', overflow: 'hidden', background: t.glass, border: `2px solid ${t.border}`, cursor: avatarUploading ? 'wait' : 'pointer', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: avatarUploading ? 0.6 : 1 }} title="Click to generate new avatar">
                {avatarUrl && !imgError ? <img key={avatarVersion} src={avatarUrl} alt="Profile" style={{ width: '78%', height: '78%', objectFit: 'contain' }} onError={() => setImgError(true)} /> : null}
                {(!avatarUrl || imgError) ? <span style={{ fontSize: 20, color: t.textTertiary }}>{(user.name || user.email)?.[0]?.toUpperCase() || '?'}</span> : null}
              </div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 600, color: t.text, fontFamily: font }}>{user.name || user.email}</div>
                <div style={{ fontSize: 11, color: avatarMsg ? (avatarMsg.error ? '#ef4444' : t.green) : t.textTertiary, marginTop: 2 }}>
                  {avatarUploading ? 'Uploading...' : avatarMsg ? avatarMsg.text : 'Click to generate avatar'}
                </div>
              </div>
              <span style={{ marginLeft: 'auto', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: tierColor, background: `${tierColor}18`, padding: '2px 8px', borderRadius: 999 }}>{tierLabel}</span>
            </div>

            <Row label="Display name" t={t}>
              <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" style={{ ...inputStyle, width: 140 }} onKeyDown={e => e.key === 'Enter' && handleNameSave()} />
              <button onClick={handleNameSave} disabled={nameSaving} style={btnStyle(true)}>{nameSaving ? '...' : 'Save'}</button>
            </Row>
            {nameMsg && <div style={msgStyle(nameMsg.error)}>{nameMsg.text}</div>}

            <div style={{ marginTop: 24 }}>
              <button onClick={logout} style={{ ...btnStyle(false), color: '#ef4444', borderColor: '#ef444433' }}>Sign Out</button>
            </div>
          </>
        )}

        {section === 'security' && user && (
          <>
            <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: t.textTertiary, marginBottom: 12 }}>Account Security</div>

            <Row label="Email" t={t}>
              <span style={{ fontSize: 12, color: t.textSecondary, fontFamily: font }}>{user.email}</span>
              <button style={btnStyle(false)} onClick={() => setShowEmailForm(!showEmailForm)}>Change</button>
            </Row>
            {showEmailForm && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 0' }}>
                <input type="email" value={newEmail} onChange={e => setNewEmail(e.target.value)} placeholder="New email" style={inputStyle} />
                <input type="password" value={emailPassword} onChange={e => setEmailPassword(e.target.value)} placeholder="Current password" style={inputStyle} />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={handleEmailChange} disabled={emailSaving} style={btnStyle(true)}>{emailSaving ? '...' : 'Update'}</button>
                  <button onClick={() => { setShowEmailForm(false); setEmailMsg(null); }} style={btnStyle(false)}>Cancel</button>
                </div>
                {emailMsg && <div style={msgStyle(emailMsg.error)}>{emailMsg.text}</div>}
              </div>
            )}

            <Row label="Password" t={t}>
              <button style={btnStyle(false)} onClick={() => setShowPasswordForm(!showPasswordForm)}>Change</button>
            </Row>
            {showPasswordForm && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 0' }}>
                <input type="password" value={currentPw} onChange={e => setCurrentPw(e.target.value)} placeholder="Current password" style={inputStyle} />
                <input type="password" value={newPw} onChange={e => setNewPw(e.target.value)} placeholder="New password" style={inputStyle} />
                <input type="password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} placeholder="Confirm new password" style={inputStyle} />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={handlePasswordChange} disabled={pwSaving} style={btnStyle(true)}>{pwSaving ? '...' : 'Update'}</button>
                  <button onClick={() => { setShowPasswordForm(false); setPwMsg(null); }} style={btnStyle(false)}>Cancel</button>
                </div>
                {pwMsg && <div style={msgStyle(pwMsg.error)}>{pwMsg.text}</div>}
              </div>
            )}

            {/* Read-only API toggle hidden from Settings -- the endpoint still
                honours user.readOnlyApiEnabled, it's just not user-facing. */}
          </>
        )}

        {section === 'brokerage' && (
          <>
            <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: t.textTertiary, marginBottom: 12 }}>Read-only sync</div>
            <p style={{ fontSize: 12, color: t.textSecondary, margin: '0 0 12px' }}>Link a brokerage through SnapTrade. You pick which one (Wealthsimple, Questrade, Interactive Brokers, and more) in the connection portal. Holdings auto-refresh every few minutes while the app is open. RBC is not on SnapTrade: connect it under Bank account below.</p>
            {/* No manual "Sync now": the tab auto-syncs on open and FinancePanel
                polls every 5 min while visible. Only the connect action is manual. */}
            {!brokerSnapshot?.linked && (
              <button onClick={() => handleBrokerSync()} disabled={brokerSyncing} style={btnStyle(true)}>{brokerSyncing ? '...' : 'Connect brokerage'}</button>
            )}
            {brokerMsg && <div style={msgStyle(brokerMsg.error)}>{brokerMsg.text}</div>}
            {brokerSnapshot?.linked && (
              <div style={{ marginTop: 16 }}>
                {/* Every login gets its own row, two at the same broker included, numbered so each can be told apart and disconnected. */}
                {(brokerSnapshot.connections ?? []).map((c, i, all) => ({ ...c, brokerName: all.slice(0, i).some(o => o.brokerName === c.brokerName) ? `${c.brokerName} ${all.slice(0, i + 1).filter(o => o.brokerName === c.brokerName).length}` : c.brokerName })).map(c => {
                  // SnapTrade often keeps a dead Wealthsimple login marked live; two days without new data counts as stopped.
                  const stuck = c.disabled || (brokerSnapshot.dataAsOf && Date.now() - Date.parse(brokerSnapshot.dataAsOf) > 48 * 3600 * 1000);
                  return (
                  <Row key={c.id} label={stuck ? `${c.brokerName} stopped syncing, numbers are old` : `Connected: ${c.brokerName}`} t={t}>
                    {stuck && <button onClick={() => handleBrokerSync({ action: 'reconnect' })} disabled={brokerSyncing} style={{ ...btnStyle(true), marginRight: 8 }}>{brokerSyncing ? '...' : 'Reconnect'}</button>}
                    <button onClick={() => handleBrokerDisconnect(c.id)} disabled={brokerDisconnecting} style={{ ...btnStyle(false), color: '#ef4444', borderColor: '#ef444433' }}>{brokerDisconnecting ? '...' : 'Disconnect'}</button>
                  </Row>
                  );
                })}
                <button onClick={() => handleBrokerSync({ action: 'connect-additional' })} disabled={brokerSyncing} style={{ ...btnStyle(false), marginTop: 8 }}>
                  {brokerSyncing ? '...' : 'Connect another brokerage'}
                </button>
                {/* Holdings live in Portfolio, not Settings. Connection state only here. */}
                <Row label="Broker data from" t={t}>
                  <span style={{ fontSize: 12, color: t.textSecondary, fontFamily: font }}>{(brokerSnapshot.dataAsOf || brokerSnapshot.syncedAt) ? new Date(brokerSnapshot.dataAsOf || brokerSnapshot.syncedAt).toLocaleString() : '—'}</span>
                </Row>
                <Row label="Dividends, last 12 months" t={t}>
                  <span style={{ fontSize: 12, color: t.textSecondary, fontFamily: font }}>{(brokerSnapshot.dividends12m ?? 0).toLocaleString(undefined, { style: 'currency', currency: 'CAD' })}</span>
                </Row>
                {(brokerSnapshot.activities ?? []).length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: t.textTertiary, marginBottom: 6 }}>Recent activity</div>
                    {brokerSnapshot.activities.slice(0, 10).map((a, i) => (
                      <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: t.textSecondary, padding: '4px 0', borderBottom: `1px solid ${t.border}` }}>
                        <span>{a.date?.slice(0, 10)} {a.type.toLowerCase()} {a.symbol ?? ''}{a.units ? ` ×${Math.abs(a.units)}` : ''}</span>
                        <span>{Math.abs(a.amount).toLocaleString(undefined, { style: 'currency', currency: a.currency || 'CAD' })}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {section === 'brokerage' && bank?.configured && (
          <div style={{ marginTop: 24 }}>
            <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: t.textTertiary, marginBottom: 12 }}>Bank account</div>
            <p style={{ fontSize: 12, color: t.textSecondary, margin: '0 0 12px' }}>Link chequing, savings and investment accounts at Wealthsimple, RBC (Direct Investing too) and other Canadian banks. Each month becomes a statement on its own, with no PDF to upload. Link as many as you like; they sync beside your brokerages. You sign in with Plaid, so Epiphany never sees your password. Read only.</p>
            {bank.banks.map(b => (
              <Row key={b.itemId} label={b.stopped ? `${b.name} stopped syncing, numbers are old` : `Connected: ${b.name}`} t={t}>
                {b.stopped && <button onClick={() => callBank({ action: 'connect' })} disabled={bankBusy} style={btnStyle(true)}>Reconnect</button>}
                <button onClick={() => window.confirm(`Disconnect ${b.name}? Its balance will go away.`) && callBank({ action: 'disconnect', itemId: b.itemId })} disabled={bankBusy} style={{ ...btnStyle(false), color: '#ef4444', borderColor: '#ef444433' }}>Disconnect</button>
              </Row>
            ))}
            <button onClick={() => callBank({ action: 'connect' })} disabled={bankBusy} style={{ ...btnStyle(!bank.banks.length), marginTop: 8 }}>{bankBusy ? '...' : bank.banks.length ? 'Connect another bank' : 'Connect bank'}</button>
            {bankMsg && <div style={msgStyle(true)}>{bankMsg}</div>}
          </div>
        )}

        {section === 'map' && (
          <>
            <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: t.textTertiary, marginBottom: 12 }}>Visible layers</div>
            {layerRows.map(([key, text]) => {
              // A key that was never set counts as on, same as the map reads it.
              const enabled = mapLayers[key] !== false;
              return (
                <Row key={key} label={text} t={t}>
                  <button
                    aria-label={text}
                    aria-pressed={enabled}
                    onClick={() => setMapLayers(prev => ({ ...prev, [key]: prev[key] === false }))}
                    style={{ width: 36, height: 20, borderRadius: 10, border: 'none', cursor: 'pointer', background: enabled ? '#0071e3' : t.border, position: 'relative', transition: 'background 0.2s', flexShrink: 0 }}
                  >
                    <span style={{ position: 'absolute', top: 2, left: enabled ? 18 : 2, width: 16, height: 16, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', display: 'block' }} />
                  </button>
                </Row>
              );
            })}
          </>
        )}

        {section === 'about' && (
          <>
            <Row label="Version" t={t}><span style={{ fontSize: 12, color: t.textSecondary, fontFamily: font }}>v{version}</span></Row>
            <Row label="Name" t={t}><span style={{ fontSize: 12, color: t.textSecondary, fontFamily: font }}>Epiphany</span></Row>
          </>
        )}
      </div>
    </div>
  );
}
