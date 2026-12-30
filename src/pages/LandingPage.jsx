import { useEffect } from 'react';
import './landing.css';

// Landing, laid out like Hermes: a centred nav, one big line over the live map,
// three feature rows, three cards, pricing, then the footer. The map behind the
// hero is the real one (App.jsx renders it), not a picture of it.

const APP_STORE = 'https://apps.apple.com/app/id6779522175';
const REPO = 'https://github.com/nulljosh/epiphany';

const ROWS = [
  { label: 'Map', title: 'What is happening near you', body: 'Flights, incidents, weather, fires and events on one live map. Filter by type and time.' },
  { label: 'Markets', title: 'Every price, one glance', body: 'Stocks, crypto and commodities with index cards, top movers and full-screen charts.' },
  { label: 'Money', title: 'Where it went, what is due', body: 'Drop in a statement. See bills due in 30 days, money in against spending, and what changed.' },
];

const CELLS = [
  { label: 'Alerts', title: 'Price alerts', body: 'Set a price and get told, even with the app closed.' },
  { label: 'Autopilot', title: 'A written trading rule', body: 'It starts on practice money. It smooths the ride; it does not beat buying and holding.' },
  { label: 'People', title: 'Search anyone', body: 'Public profiles, links and news mentions in one place.' },
];

const PLANS = [
  { tier: 'Free', price: '$0', note: 'on the web and in the app', body: 'The live map, news, markets and one portfolio.', cta: 'Start free', action: 'register' },
  { tier: 'Pro', price: '$1.99', note: 'a month, or $14.99 a year', body: 'Adds live prices, full stock signals, price alerts, the Daily Brief, the People tracker, brokerage sync and Autopilot.', cta: 'Try Pro free for 3 days', action: 'paid', solid: true },
  { tier: 'The app', price: 'Free', note: 'on the App Store', body: 'iPhone, Mac and Apple Watch, with widgets. Pro inside at the same price.', cta: 'Get the app', href: APP_STORE },
];

export default function LandingPage({ onRegister, onRegisterPaid, onLogin, zooming = false, dark = true }) {
  // Reveal once on intersect, with a safety net so nothing stays hidden.
  useEffect(() => {
    const els = document.querySelectorAll('.lp .reveal');
    const showAll = () => els.forEach((el) => el.classList.add('in'));
    if (!('IntersectionObserver' in window)) { showAll(); return undefined; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -10% 0px' });
    els.forEach((el) => io.observe(el));
    const safety = setTimeout(showAll, 2500);
    return () => { io.disconnect(); clearTimeout(safety); };
  }, []);

  // Parallax: the live map stays pinned, the hero copy lifts at 0.2 and fades. Off under reduced motion.
  useEffect(() => {
    const hero = document.querySelector('.lp .hero');
    if (!hero || matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    // The landing scrolls inside the app's wrapper div, not the window, so listen in the capture phase.
    let t = 0, y = 0;
    const on = (e) => {
      y = e.target === document ? window.scrollY : e.target.scrollTop || 0;
      if (t) return;
      t = requestAnimationFrame(() => {
        t = 0;
        const h = window.innerHeight;
        if (y > h * 1.2) return;
        hero.style.transform = `translate3d(0, ${y * 0.2}px, 0)`;
        hero.style.opacity = String(Math.max(0, 1 - y / (h * 0.7)));
      });
    };
    document.addEventListener('scroll', on, { passive: true, capture: true });
    return () => { document.removeEventListener('scroll', on, { capture: true }); cancelAnimationFrame(t); };
  }, []);

  // Footer scene (public/footer-band.js): a globe in dots you can spin. Loaded once the footer exists.
  useEffect(() => {
    const s = document.createElement('script');
    s.src = '/footer-band.js'; s.defer = true; document.body.appendChild(s);
    return () => s.remove();
  }, []);

  const act = (action) => (e) => {
    e.preventDefault();
    if (action === 'paid') onRegisterPaid(); else if (action === 'login') onLogin(); else onRegister();
  };

  return (
    <div id="top" className={`lp${dark ? '' : ' light'}${zooming ? ' zooming' : ''}`}>
      <header className="nav" aria-label="Site">
        <nav className="nav-links" aria-label="Main">
          <a href="#features">Features</a>
          <a href="#pricing">Pricing</a>
        </nav>
        <a className="nav-brand" href="#top"><img src="/epiphany-icon.svg" alt="" width="28" height="28" /><span>Epiphany</span></a>
        <div className="nav-end">
          <button className="nav-login" type="button" onClick={act('login')}>Log in</button>
          <button className="btn btn-solid" type="button" onClick={act('register')}>Get Epiphany</button>
        </div>
      </header>

      <main>
        <section className="hero">
          <h1>Your world,<br />on one screen.</h1>
          <p className="lead">What is happening near you, what the markets are doing, and where your money went.</p>
          <div className="cta">
            <button className="btn btn-solid" type="button" onClick={act('register')}>Open the web app</button>
            <a className="btn btn-ghost" href={APP_STORE}>Get it on the App Store</a>
          </div>
          <p className="fine">Web, iPhone, Mac and Apple Watch. Free on the web. Pro from $1.99 a month, first 3 days free.</p>
          <p className="hint">The map behind this is live.</p>
        </section>

        <section className="band" id="features">
          <div className="band-head reveal">
            {/* Joshua (2026-11-20): no Greek gods. The three things the screen holds, as glyphs: map, market, money. */}
            <svg className="band-art band-glyphs" viewBox="0 0 200 200" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M62 30c-14 0-25 11-25 25 0 19 25 43 25 43s25-24 25-43c0-14-11-25-25-25z" />
              <circle cx="62" cy="55" r="9" />
              <path d="M112 40v56M112 52h-8v30h8M112 52h8v30h-8" />
              <path d="M142 34v40M142 44h-8v20h8M142 44h8v20h-8" />
              <path d="M172 48v44M172 60h-8v22h8M172 60h8v22h-8" />
              <rect x="40" y="124" width="120" height="50" rx="12" />
              <path d="M40 140h120" />
              <circle cx="138" cy="157" r="6" fill="currentColor" stroke="none" />
            </svg>
            <div>
              <p className="label">Map, markets, money</p>
              <h2>One screen for all of it</h2>
              <p>Most apps do one of these. Epiphany puts the map, the markets and your money side by side.</p>
            </div>
          </div>
          <figure className="stage reveal">
            {/* The screenshot matches the page: dark page, dark app. */}
            <img src={`/landing/web-${dark ? 'dark' : 'light'}.jpg`} width="1600" height="1000" loading="lazy" alt="Epiphany on the web: the live map of Maple Ridge beside the market indexes and a watchlist." />
            <figcaption>The web app, on live prices.</figcaption>
          </figure>
          <figure className="stage reveal">
            {/* The match-cut trailer (/matchcut). Click to play: no autoplay, it has sound. */}
            <video src="/trailer.mp4" poster="/trailer.jpg" controls playsInline preload="none" width="1920" height="1080" aria-label="The Epiphany trailer" />
            <figcaption>The trailer. Art from the Cleveland Museum of Art, public domain.</figcaption>
          </figure>
          <div className="frows">
            {ROWS.map((r) => (
              <article className="frow reveal" key={r.label}>
                <p className="label">{r.label}</p><h3>{r.title}</h3><p>{r.body}</p>
              </article>
            ))}
          </div>
          <div className="cells">
            {CELLS.map((c) => (
              <article className="cell reveal" key={c.label}>
                <p className="label">{c.label}</p><h3>{c.title}</h3><p>{c.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="sec" id="pricing">
          <p className="label reveal">Pricing</p>
          <h2 className="reveal">Free to start. Pro when you want more.</h2>
          <p className="body reveal">3 days free, then $1.99 a month. Cancel any time. No ads.</p>
          <div className="plans">
            {PLANS.map((p) => (
              <div className={`plan reveal${p.solid ? ' plan-hi' : ''}`} key={p.tier}>
                <small>{p.tier}</small>
                <b>{p.price}<span> {p.note}</span></b>
                <p>{p.body}</p>
                {p.href
                  ? <a className="btn btn-ghost" href={p.href}>{p.cta}</a>
                  : <button className={`btn ${p.solid ? 'btn-solid' : 'btn-ghost'}`} type="button" onClick={act(p.action)}>{p.cta}</button>}
              </div>
            ))}
          </div>
          <p className="fine reveal">Paid $1 before? Pro stays yours. Autopilot uses practice money only for now.</p>
        </section>
      </main>

      <footer className="foot">
        <div className="foot-story">
          <img src="/epiphany-icon.svg" alt="" width="72" height="72" />
          <div>
            <h2>Your world, one screen.</h2>
            <p>A live map, the markets and your money, side by side. Free, open source, on the web, iPhone, Mac and Apple Watch.</p>
          </div>
        </div>
        <nav className="foot-cols" aria-label="Footer">
          <div><p className="label">Use it</p><a href={APP_STORE}>App Store</a><a href="#features">Features</a><a href="#pricing">Pricing</a></div>
          <div><p className="label">Developers</p><a href={REPO}>Source</a><a href={`${REPO}/blob/main/docs/API.md`}>API</a><a href="/book/">Read the book</a><a href={`${REPO}/blob/main/WHITEPAPER.md`}>Whitepaper</a></div>
          <div><p className="label">Project</p><a href={`${REPO}/blob/main/roadmap.md`}>Roadmap</a><a href={`${REPO}/issues`}>Report a bug</a><a href="/privacy.html">Privacy</a><a href="/terms.md">Terms</a><a href={`${REPO}/blob/main/SECURITY.md`}>Security</a><a href="https://jaybulb.com">More apps</a></div>
        </nav>
        <div className="foot-bar">
          <p className="legal">Epiphany{typeof __APP_VERSION__ !== 'undefined' ? ` v${__APP_VERSION__}` : ''} · Apache License 2.0 · © 2026 Joshua Trommel · Made with ♥ in Vancouver, BC</p>
          <p className="legal note">Epiphany provides educational and informational tools only and does not provide investment advice. Past performance does not guarantee future results. Bank links are read only. Brokerage links place trades only if you turn on live autopilot.</p>
        </div>
        <div className="foot-globe" aria-hidden="true"><canvas /></div>
      </footer>
    </div>
  );
}
