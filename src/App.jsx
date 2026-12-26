import { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react';
import { PremiumContext } from './context/PremiumContext.js';
import { usePolymarket } from './hooks/usePolymarket';
import { useLivePrices } from './hooks/useLivePrices';
import { useStocks, DEFAULT_SYMBOLS } from './hooks/useStocks';
import { applyResolvedTheme, getTheme, resolveAutoTheme } from './utils/theme';
import { defaultAssets } from './utils/assets';
import { tldr } from './utils/helpers';
import { ASSETS, SYMS } from './utils/simAssets';
import { useTradingSimulator } from './hooks/useTradingSimulator';
const PricingPage = lazy(() => import('./components/PricingPage'));
const FinancePanel = lazy(() => import('./components/FinancePanel'));
// maplibre is 1MB; the shell paints first and the map fades in behind it.
const LiveMapBackdrop = lazy(() => import('./components/LiveMapBackdrop'));
const SituationMonitor = lazy(() => import('./components/SituationMonitor'));
const MarketsPanel = lazy(() => import('./components/MarketsPanel'));
import { useSubscription } from './hooks/useSubscription';
import { useAuth } from './hooks/useAuth';
import { useWatchlist } from './hooks/useWatchlist';
import { useAlerts } from './hooks/useAlerts';
import { useFilingAlerts } from './hooks/useFilingAlerts';
import { useWebMCP } from './lib/webmcp';
import AlertsPanel from './components/AlertsPanel';
import { useWeather } from './hooks/useWeather';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import Settings from './components/Settings';
const PeoplePanel = lazy(() => import('./components/PeoplePanel'));
import CommandBar from './components/CommandBar';
import AuthPage from './pages/AuthPage';
import LandingPage from './pages/LandingPage';
import DesktopLayout from './layouts/DesktopLayout';
import MobileLayout from './layouts/MobileLayout';

// Pre-auth landing runs the real map, so every anonymous visit costs a fan-out of
// /api/* calls. Only the layers that read as "alive" at a glance are on.
const PREAUTH_LAYERS = { flights: true, incidents: true, localEvents: true, weather: true, crime: true, earthquakes: false, news: false, traffic: false, predictions: false, heatmap: false, wildfires: false, aqi: false, rain: false };

export default function App() {
  const { user, loading: authLoading, error: authError, isAuthenticated, login, register, logout, refresh, changeName, changeEmail, changePassword } = useAuth();
  const resetToken = useMemo(() => new URLSearchParams(window.location.search).get('token'), []);
  const [authView, setAuthView] = useState(resetToken ? 'reset' : 'login'); // 'login' | 'register' | 'reset'
  const [showLanding, setShowLanding] = useState(true);
  const [zooming, setZooming] = useState(false);

  const { showHelp, setShowHelp, SHORTCUTS } = useKeyboardShortcuts();
  const [dark, setDark] = useState(() => resolveAutoTheme() === 'dark');
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const onChange = (e) => setDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const [tickerVisible, setTickerVisible] = useState(() => {
    try { return localStorage.getItem('epiphany_ticker_visible') !== 'false'; } catch { return true; }
  });
  const [activeTab, setActiveTab] = useState('situation');
  const [mapLayers, setMapLayers] = useState({ flights: true, earthquakes: true, news: true, traffic: true, predictions: true, weather: true, heatmap: false, incidents: true, crime: true, localEvents: true, wildfires: true, aqi: true, rain: false });
  const mapInstanceRef = useRef(null);
  useEffect(() => { applyResolvedTheme(dark ? 'dark' : 'light'); }, [dark]);
  useEffect(() => { try { localStorage.setItem('epiphany_ticker_visible', tickerVisible); } catch {} }, [tickerVisible]);
  const t = getTheme(dark);
  const font = '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';
  const [showPricing, setShowPricing] = useState(false);
  // Deeply nested cards (e.g. TradeWorkflow's Autopilot upsell) open pricing
  // via this event instead of prop-drilling setShowPricing through panels.
  useEffect(() => {
    const open = () => setShowPricing(true);
    window.addEventListener('epiphany:show-pricing', open);
    return () => window.removeEventListener('epiphany:show-pricing', open);
  }, []);
  // Landing page's paid tier sets this before sending the visitor into
  // registration; once they're authenticated, drop them straight into
  // checkout instead of the free app.
  useEffect(() => {
    // The iPhone and Mac apps' Get Pro button (US storefront) lands on /?pro=1.
    try { if (new URLSearchParams(location.search).has('pro')) sessionStorage.setItem('epiphany_pending_plan', 'starter'); } catch { /* private mode */ }
    try { if (new URLSearchParams(location.search).get('pay') === 'now') sessionStorage.setItem('epiphany_pay_now', '1'); } catch { /* private mode */ }
    if (!isAuthenticated) return;
    if (sessionStorage.getItem('epiphany_pending_plan') !== 'starter') return;
    sessionStorage.removeItem('epiphany_pending_plan');
    window.dispatchEvent(new Event('epiphany:show-pricing'));
  }, [isAuthenticated]);
  const [mobileTabsOpen, setMobileTabsOpen] = useState(false);
  // ponytail: mobile sheet starts closed - it used to init open on <=768px, which dropped a
  // full-screen dimmed backdrop over the map the instant you logged in on a phone.
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [desktopPanelOpen, setDesktopPanelOpen] = useState(false);
  // 767.98, not 768: the stylesheet switches to the desktop grid at `min-width: 768px`, so a
  // `max-width: 768px` probe made both true at exactly 768 (iPad portrait) and laid the
  // mobile sheet + its fixed backdrop over the desktop layout.
  const [isMobileNav, setIsMobileNav] = useState(() => window.matchMedia('(max-width: 767.98px)').matches);
  const [commandBarOpen, setCommandBarOpen] = useState(false);
  const [commandBarStock, setCommandBarStock] = useState(null);
  const desktopPanelRef = useRef(null);
  const desktopNavRef = useRef(null);
  const handleMobileTabSelect = useCallback((nextTab) => {
    const isSameTab = activeTab === nextTab;
    if (!isSameTab) {
      setActiveTab(nextTab);
      setMobilePanelOpen(true);
    } else {
      setMobilePanelOpen((open) => !open);
    }
    setMobileTabsOpen(false);
  }, [activeTab]);
  const handleDesktopTabSelect = useCallback((nextTab) => {
    if (activeTab === nextTab) {
      setDesktopPanelOpen((open) => !open);
      return;
    }
    setActiveTab(nextTab);
    setDesktopPanelOpen(true);
  }, [activeTab]);
  // Global keyboard shortcuts
  useEffect(() => {
    const handler = (e) => {
      // Cmd+K / Ctrl+K -> command bar
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setCommandBarOpen(prev => !prev);
        return;
      }
      if (e.key === 'Escape') {
        if (commandBarOpen) { setCommandBarOpen(false); return; }
        setMobilePanelOpen(false);
        setMobileTabsOpen(false);
        setDesktopPanelOpen(false);
        return;
      }
      // Skip shortcuts when typing in inputs
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      // Number keys switch tabs
      const numKey = parseInt(e.key);
      if (numKey >= 1 && numKey <= 6) {
        const tabs = ['situation', 'markets', 'portfolio', 'settings'];
        const tab = tabs[numKey - 1];
        setActiveTab(tab);
        if (isMobileNav) setMobilePanelOpen(true);
        else setDesktopPanelOpen(true);
        return;
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [commandBarOpen, isMobileNav]);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767.98px)');
    const handler = (e) => {
      setIsMobileNav(e.matches);
      if (e.matches) {
        setDesktopPanelOpen(false);
      }
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  useEffect(() => {
    if (isMobileNav || !desktopPanelOpen) return;
    const handleOutside = (e) => {
      const target = e.target;
      if (desktopPanelRef.current?.contains(target) || desktopNavRef.current?.contains(target)) return;
      setDesktopPanelOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [desktopPanelOpen, isMobileNav]);
  const { isPro, isStarter, isFree, subscription, refetch: refetchSubscription } = useSubscription(user);

  // Capture session_id from Stripe checkout redirect
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    if (!sessionId) return;

    // Strip session_id from URL immediately
    const url = new URL(window.location);
    url.searchParams.delete('session_id');
    window.history.replaceState({}, '', url.pathname + url.search);

    fetch('/api/stripe?action=resolve-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ sessionId }),
    })
      .then(r => r.json())
      .then(data => {
        if (data.customerId) {
          localStorage.setItem('stripe_customer_id', data.customerId);
          refetchSubscription();
        }
      })
      .catch(err => console.error('Failed to resolve checkout session:', err));
  }, [refetchSubscription]);
  const { watchlist, addSymbol, removeSymbol, toggleSymbol } = useWatchlist(user);
  const { alerts, activeCount, addAlert, removeAlert, clearTriggered, checkAlerts } = useAlerts(user);
  useWebMCP({ watchlist, addSymbol, removeSymbol, alerts, addAlert, removeAlert });
  useFilingAlerts();
  const [showAlerts, setShowAlerts] = useState(false);
  const weather = useWeather();

  const { prices: liveAssets, lastUpdated } = useLivePrices(defaultAssets);
  const { markets, whales, loading: pmLoading, error: pmError } = usePolymarket();
  // Watchlist symbols found through search are fetched alongside the default universe.
  const stockSymbols = useMemo(() => [...new Set([...DEFAULT_SYMBOLS, ...(watchlist || [])])], [watchlist]);
  const { stocks, reliability: stocksReliability } = useStocks(stockSymbols, { realtime: isPro });
  const { simData, running, trades, pmExits, lastPmBetRef } = useTradingSimulator({ stocks, markets, textColor: t.text });

  // Check price alerts on stock updates
  useEffect(() => {
    if (stocks) checkAlerts(stocks);
  }, [stocks, checkAlerts]);

  // Memoize ticker items - use live stock data, fallback to static ASSETS when market closed / API down
  const tickerItems = useMemo(() => {
    const hasLive = stocks && Object.keys(stocks).length > 0;

    if (hasLive) {
      // Ticker shows every live symbol, not just the watchlist (matches iOS).
      return Object.keys(stocks)
        .sort((a, b) => ((stocks[b]?.changePercent || 0) - (stocks[a]?.changePercent || 0)))
        .map(sym => {
        const stock = stocks[sym];
        return {
          key: stock.symbol,
          name: stock.symbol,
          price: stock.price,
          change: stock.changePercent || 0,
        };
      });
    }

    // Fallback: show static asset prices so ticker is never empty
    return SYMS.slice(0, 30).map(sym => ({
      key: sym,
      name: sym,
      price: ASSETS[sym].price,
      change: 0,
    }));
  }, [stocks]);

  const handleMapReady = useCallback((map) => {
    mapInstanceRef.current = map;
  }, []);

  const handleTickerItemClick = useCallback((sym) => {
    setCommandBarStock(sym);
    setActiveTab('markets');
    if (isMobileNav) setMobilePanelOpen(true);
    else setDesktopPanelOpen(true);
  }, [isMobileNav]);

  // Pre-auth: the real map runs behind both the landing page and the auth card,
  // inert (pointer-events: none) until the visitor is signed in. Entering auth
  // pushes the camera in while the marketing copy dissolves.
  if (!isAuthenticated && !authLoading) {
    const enterAuth = (view) => {
      const map = mapInstanceRef.current;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const go = () => { setShowLanding(false); setAuthView(view); setZooming(false); };
      if (reduced || !map) { go(); return; }
      setZooming(true);
      map.easeTo({ zoom: (map.getZoom() ?? 11) + 2.4, duration: 1100, easing: (x) => x * (2 - x) });
      setTimeout(go, 600);
    };
    return (
      <div className={`epiphany-preauth${dark ? '' : ' light'}`}>
        <div className="preauth-map" aria-hidden="true">
          <Suspense fallback={null}><LiveMapBackdrop dark={dark} mapLayers={PREAUTH_LAYERS} autoGeo={false} chrome={false} onMapReady={handleMapReady} /></Suspense>
        </div>
        <div className="preauth-content">
          {showLanding && !resetToken ? (
            <LandingPage
              dark={dark}
              zooming={zooming}
              onRegister={() => enterAuth('register')}
              onRegisterPaid={() => {
                sessionStorage.setItem('epiphany_pending_plan', 'starter');
                enterAuth('register');
              }}
              onLogin={() => enterAuth('login')}
            />
          ) : (
            AuthPage({ authLoading, isAuthenticated, authView, setAuthView, authError, resetToken, login, register, t })
          )}
        </div>
      </div>
    );
  }

  // Auth gate (loading spinner / reset-token flow)
  const authGate = AuthPage({ authLoading, isAuthenticated, authView, setAuthView, authError, resetToken, login, register, t });
  if (authGate) return authGate;

  const pmEdges = markets.filter(m => m.probability >= 0.85 || m.probability <= 0.15);

  const TAB_PILLS = [
    { key: 'situation', label: 'Situation' },
    { key: 'markets', label: 'Markets' },
    // People is Pro-only (PeoplePanel shows a paywall for free users) -- don't
    // advertise the tab at all unless the plan actually includes it.
    ...(isPro ? [{ key: 'people', label: 'People' }] : []),
    // hidden - simulator: TradingView MCP integration planned
    { key: 'portfolio', label: 'Portfolio' },
    { key: 'settings', label: 'Settings' },
  ];

  const settingsProps = { dark, setDark, t, mapLayers, setMapLayers, tickerVisible, setTickerVisible, user, logout, subscription, changeName, changeEmail, changePassword, refreshUser: refresh };

  const glassButton = {
    background: dark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.72)',
    border: `1px solid ${dark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.85)'}`,
    backdropFilter: 'blur(18px)',
    WebkitBackdropFilter: 'blur(18px)',
    boxShadow: 'none',
  };

  // Shared panel content rendered in both desktop and mobile layouts
  const renderPanelContent = () => (
    <Suspense fallback={null}>
      {activeTab === 'situation' && (
        <SituationMonitor
          dark={dark} t={t} font={font}
          sim={simData} pmEdges={pmEdges}
          lastPmBetMap={lastPmBetRef.current}
          trades={trades} pmExits={pmExits}
          pmWhales={whales}
          mapFlyTo={(params) => mapInstanceRef.current?.flyTo(params)}
          mapLayers={mapLayers}
          isPro={isPro}
        />
      )}
      {activeTab === 'markets' && (
        <MarketsPanel
          dark={dark} t={t} stocks={stocks} liveAssets={liveAssets}
          watchlist={watchlist} toggleSymbol={toggleSymbol}
          isAuthenticated={isAuthenticated}
          initialSymbol={commandBarStock}
          onConsumeInitialSymbol={() => setCommandBarStock(null)}
        />
      )}
      {activeTab === 'portfolio' && (
        <FinancePanel dark={dark} t={t} stocks={stocks} isAuthenticated={isAuthenticated} />
      )}
      {activeTab === 'people' && isPro && (
        <PeoplePanel dark={dark} t={t} isAuthenticated={isAuthenticated} isPro={isPro} />
      )}
      {activeTab === 'settings' && (
        <Settings {...settingsProps} />
      )}
    </Suspense>
  );

  return (
    <PremiumContext.Provider value={isPro}>
    <div className="epiphany-root" style={{
      height: '100dvh',
      display: 'grid',
      gridTemplateRows: 'auto auto 1fr auto',
      gridTemplateColumns: '1fr',
      '--desktop-panel-width': desktopPanelOpen ? '420px' : '0px',
      overflow: 'hidden',
      backgroundColor: t.bg,
      backgroundImage: 'none',
      color: t.text,
      fontFamily: font,
      transition: running ? 'none' : 'background-color 220ms ease, background-image 220ms ease',
    }}>
      <style>{`
        .epiphany-ticker { display: block; }
        .epiphany-header, .epiphany-footer, .epiphany-panel { display: none; }
        .epiphany-mobile-nav { display: flex; }
        .epiphany-mobile-tabbar { display: flex; }
        .maplibregl-ctrl-bottom-left, .maplibregl-ctrl-bottom-right { bottom: calc(env(safe-area-inset-bottom, 0px) + 80px); }
        /* Mobile nav floats over the map top-left, so the map's search bar
           starts past the 44px burger and stops short of the recenter button. */
        .epiphany-map-search {
          margin-left: 54px;
        }
        .epiphany-map-search input { width: auto !important; flex: 1; }
        .epiphany-root {
          grid-template-rows: auto 1fr !important;
          grid-template-columns: 1fr !important;
          height: 100dvh !important;
          max-height: 100dvh !important;
        }
        .epiphany-map { grid-row: 2; grid-column: 1; background: var(--epiphany-bg); }
        .epiphany-mobile-panel {
          display: none;
          position: fixed;
          bottom: 0;
          left: 0;
          right: 0;
          max-height: 60vh;
          overflow-y: auto;
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
          border-radius: 16px 16px 0 0;
          padding-bottom: env(safe-area-inset-bottom, 0px);
          z-index: 10;
          transform: translateY(100%);
          transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
        }
        .epiphany-mobile-panel.open {
          display: block;
          transform: translateY(0);
        }
        @media (min-width: 768px) {
          .epiphany-ticker, .epiphany-header, .epiphany-footer { display: flex; }
          .epiphany-mobile-nav { display: none; }
          .epiphany-mobile-tabbar { display: none !important; }
          .maplibregl-ctrl-bottom-left, .maplibregl-ctrl-bottom-right { bottom: 0; }
          .epiphany-map-search { left: 14px !important; right: auto; margin-left: 0; }
          .epiphany-map-search input { width: 180px !important; flex: none; }
          .epiphany-mobile-panel { display: none !important; }
          .epiphany-root {
            grid-template-rows: auto auto 1fr auto !important;
            grid-template-columns: 1fr var(--desktop-panel-width) !important;
          }
          .epiphany-map { grid-row: 3; grid-column: 1; height: auto !important; }
          .epiphany-panel { display: block; grid-row: 3; grid-column: 2; }
          .epiphany-footer { grid-row: 4; }
        }
      `}</style>

      <DesktopLayout
        t={t} dark={dark} tickerItems={tickerItems} weather={weather}
        isMobileNav={isMobileNav} stocksReliability={stocksReliability}
        lastUpdated={lastUpdated}
        activeTab={activeTab} desktopPanelOpen={desktopPanelOpen}
        handleDesktopTabSelect={handleDesktopTabSelect}
        desktopNavRef={desktopNavRef} desktopPanelRef={desktopPanelRef}
        TAB_PILLS={TAB_PILLS} glassButton={glassButton}
        showAlerts={showAlerts} setShowAlerts={setShowAlerts}
        activeCount={activeCount}
        isFree={isFree} setShowPricing={setShowPricing} logout={logout}
        panelContent={renderPanelContent()}
        onTickerItemClick={handleTickerItemClick}
        tickerVisible={tickerVisible}
      />

      {/* Map cell */}
      <div className="epiphany-map" style={{ gridColumn: isMobileNav ? '1 / -1' : '1', height: '100%', position: 'relative', overflow: 'hidden', minHeight: 0, background: 'var(--epiphany-bg)' }}>
        <Suspense fallback={null}><LiveMapBackdrop
          dark={dark}
          mapLayers={mapLayers}
          onMapReady={handleMapReady}
        /></Suspense>
        <MobileLayout
          t={t} dark={dark} isMobileNav={isMobileNav}
          activeTab={activeTab}
          mobileTabsOpen={mobileTabsOpen} setMobileTabsOpen={setMobileTabsOpen}
          mobilePanelOpen={mobilePanelOpen} setMobilePanelOpen={setMobilePanelOpen}
          handleMobileTabSelect={handleMobileTabSelect}
          TAB_PILLS={TAB_PILLS}
          weather={weather} isFree={isFree} setShowPricing={setShowPricing} logout={logout}
          panelContent={renderPanelContent()}
        />
      </div>

      {/* Pricing Modal */}
      {showPricing && <PricingPage dark={dark} t={t} onClose={() => setShowPricing(false)} subscription={subscription} />}

      {showAlerts && (
        <AlertsPanel
          dark={dark}
          onClose={() => setShowAlerts(false)}
          alerts={alerts}
          onAdd={addAlert}
          onRemove={removeAlert}
          onClearTriggered={clearTriggered}
          watchlist={watchlist}
        />
      )}

      <CommandBar
        open={commandBarOpen}
        onClose={() => setCommandBarOpen(false)}
        stocks={stocks}
        markets={markets}
        t={t}
        font={font}
        onSelectStock={(sym) => {
          setCommandBarStock(sym);
          setActiveTab('markets');
          if (isMobileNav) setMobilePanelOpen(true);
          else setDesktopPanelOpen(true);
        }}
        onSelectCity={(city) => {
          mapInstanceRef.current?.flyTo({ center: [city.lon, city.lat], zoom: 11, duration: 1200 });
        }}
        onSelectMarket={(market) => {
          const slug = market.eventSlug || market.slug;
          if (slug) window.open(`https://polymarket.com/event/${slug}`, '_blank');
        }}
        onSelectPeople={(query) => {
          setActiveTab('people');
          if (isMobileNav) setMobilePanelOpen(true);
          else setDesktopPanelOpen(true);
        }}
        onCommand={(cmd) => {
          if (cmd.action === 'toggleDark') setDark(d => !d);
          if (cmd.action === 'toggleLayer') setMapLayers(l => ({ ...l, [cmd.layer]: !l[cmd.layer] }));
          // People is part of Pro: without it the panel would open empty.
          if (cmd.action === 'tab' && cmd.tab === 'people' && !isPro) { setShowPricing(true); return; }
          if (cmd.action === 'tab') {
            setActiveTab(cmd.tab);
            if (isMobileNav) setMobilePanelOpen(true);
            else setDesktopPanelOpen(true);
          }
        }}
      />

      {showHelp && (
        <div onClick={() => setShowHelp(false)} style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(8px)' }}>
          <div onClick={e => e.stopPropagation()} style={{ background: t.cardBg || t.bg, border: `1px solid ${t.border}`, borderRadius: 12, padding: '24px 32px', minWidth: 280, fontFamily: font, position: 'relative' }}>
            <button onClick={() => setShowHelp(false)} style={{ position: 'absolute', top: 12, right: 12, background: 'transparent', border: 'none', color: t.textSecondary, fontSize: 20, cursor: 'pointer', padding: 4, lineHeight: 1 }}>{'\u00d7'}</button>
            <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 16, color: t.text }}>Keyboard Shortcuts</div>
            {SHORTCUTS.map(s => (
              <div key={s.key} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: 13, color: t.textSecondary }}>
                <kbd style={{ background: t.border, borderRadius: 4, padding: '2px 8px', fontSize: 12, fontFamily: 'monospace', color: t.text }}>{s.key}</kbd>
                <span style={{ marginLeft: 16 }}>{s.description}</span>
              </div>
            ))}
            <div style={{ marginTop: 16, fontSize: 11, color: t.textTertiary, textAlign: 'center' }}>Press ? or click outside to close</div>
          </div>
        </div>
      )}
    </div>
    </PremiumContext.Provider>
  );
}
