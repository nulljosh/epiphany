import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { createChart, ColorType, LineType, LineStyle, CrosshairMode, TickMarkType, CandlestickSeries, BarSeries, LineSeries, AreaSeries, BaselineSeries, HistogramSeries } from 'lightweight-charts';
import { formatCurrency, formatVolume, formatMarketCap, relativeTime, compactCurrency } from '../utils/formatting';
import { signal as computeSignal } from '../utils/indicators';
import { position, valuationLine, isCrypto } from '../utils/allocation';
import { storedHoldings } from '../hooks/usePortfolio';
import { usePremium, showPricing, PREMIUM_INDICATORS } from '../context/PremiumContext.js';
import { marketStatus } from '../utils/marketStatus.js';
import { visitStock, newsSince } from '../utils/stockSeen.js';

// Unix seconds from Yahoo, as 'Oct 28'.
function formatEventDate(ts) {
  return ts ? new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '--';
}

const EMPTY = {};
const CHART_TYPES = [
  { key: 'heikinAshi', label: 'Heikin Ashi' },
  { key: 'candles', label: 'Candles' },
  { key: 'hollowCandles', label: 'Hollow' },
  { key: 'bars', label: 'Bars' },
  { key: 'line', label: 'Line' },
  { key: 'stepLine', label: 'Step' },
  { key: 'area', label: 'Area' },
  { key: 'baseline', label: 'Baseline' },
  { key: 'columns', label: 'Columns' },
];

function computeHeikinAshi(data) {
  const ha = [];
  for (let i = 0; i < data.length; i++) {
    const d = data[i];
    const haClose = (d.open + d.high + d.low + d.close) / 4;
    const haOpen = i === 0
      ? (d.open + d.close) / 2
      : (ha[i - 1].open + ha[i - 1].close) / 2;
    ha.push({
      time: d.time,
      open: haOpen,
      high: Math.max(d.high, haOpen, haClose),
      low: Math.min(d.low, haOpen, haClose),
      close: haClose,
    });
  }
  return ha;
}

// --- Indicator Library ---
const INDICATOR_LIBRARY = [
  { key: 'sma', label: 'SMA', category: 'overlay', defaults: { period: 20, color: '#2196F3', source: 'close' } },
  { key: 'ema', label: 'EMA', category: 'overlay', defaults: { period: 50, color: '#FF9800', source: 'close' } },
  { key: 'wma', label: 'WMA', category: 'overlay', defaults: { period: 20, color: '#78909C', source: 'close' } },
  { key: 'vwap', label: 'VWAP', category: 'overlay', defaults: { color: '#C2A878' } },
  { key: 'bb', label: 'Bollinger Bands', category: 'overlay', defaults: { period: 20, stdDev: 2, color: '#B4BEC8' } },
  { key: 'rsi', label: 'RSI', category: 'oscillator', defaults: { period: 14, color: '#E91E63', overbought: 70, oversold: 30 } },
  { key: 'macd', label: 'MACD', category: 'oscillator', defaults: { fast: 12, slow: 26, signal: 9, color: '#2196F3' } },
  { key: 'stoch', label: 'Stochastic', category: 'oscillator', defaults: { kPeriod: 14, dPeriod: 3, color: '#FF5722' } },
  { key: 'atr', label: 'ATR', category: 'oscillator', defaults: { period: 14, color: '#795548' } },
];

function computeSMA(data, period, source = 'close') {
  const result = [];
  for (let i = 0; i < data.length; i++) {
    if (i < period - 1) continue;
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += data[j][source];
    result.push({ time: data[i].time, value: sum / period });
  }
  return result;
}

function computeEMA(data, period, source = 'close') {
  const k = 2 / (period + 1);
  const result = [];
  let ema = null;
  for (let i = 0; i < data.length; i++) {
    const val = data[i][source];
    if (ema === null) {
      if (i < period - 1) continue;
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += data[j][source];
      ema = sum / period;
    } else {
      ema = val * k + ema * (1 - k);
    }
    result.push({ time: data[i].time, value: ema });
  }
  return result;
}

function computeWMA(data, period, source = 'close') {
  const result = [];
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < data.length; i++) {
    let sum = 0;
    for (let j = 0; j < period; j++) sum += data[i - period + 1 + j][source] * (j + 1);
    result.push({ time: data[i].time, value: sum / denom });
  }
  return result;
}

function computeVWAP(data) {
  const result = [];
  let cumVol = 0, cumTP = 0;
  for (const d of data) {
    const tp = (d.high + d.low + d.close) / 3;
    const vol = d.volume || 1;
    cumTP += tp * vol;
    cumVol += vol;
    result.push({ time: d.time, value: cumTP / cumVol });
  }
  return result;
}

function computeBB(data, period, stdDev, source = 'close') {
  const upper = [], lower = [], middle = [];
  for (let i = period - 1; i < data.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += data[j][source];
    const mean = sum / period;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j++) sqSum += (data[j][source] - mean) ** 2;
    const std = Math.sqrt(sqSum / period);
    middle.push({ time: data[i].time, value: mean });
    upper.push({ time: data[i].time, value: mean + stdDev * std });
    lower.push({ time: data[i].time, value: mean - stdDev * std });
  }
  return { upper, middle, lower };
}

function computeRSI(data, period, source = 'close') {
  const result = [];
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i < data.length; i++) {
    const diff = data[i][source] - data[i - 1][source];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    if (i <= period) {
      avgGain += gain;
      avgLoss += loss;
      if (i === period) {
        avgGain /= period;
        avgLoss /= period;
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        result.push({ time: data[i].time, value: 100 - 100 / (1 + rs) });
      }
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      result.push({ time: data[i].time, value: 100 - 100 / (1 + rs) });
    }
  }
  return result;
}

function computeMACD(data, fast, slow, signal, source = 'close') {
  const emaFast = computeEMA(data, fast, source);
  const emaSlow = computeEMA(data, slow, source);
  const macdLine = [];
  const slowMap = new Map(emaSlow.map(d => [d.time, d.value]));
  for (const d of emaFast) {
    const s = slowMap.get(d.time);
    if (s != null) macdLine.push({ time: d.time, value: d.value - s });
  }
  const signalLine = [];
  const k = 2 / (signal + 1);
  let ema = null;
  for (let i = 0; i < macdLine.length; i++) {
    if (ema === null) {
      if (i < signal - 1) continue;
      let sum = 0;
      for (let j = i - signal + 1; j <= i; j++) sum += macdLine[j].value;
      ema = sum / signal;
    } else {
      ema = macdLine[i].value * k + ema * (1 - k);
    }
    signalLine.push({ time: macdLine[i].time, value: ema });
  }
  const histogram = [];
  const sigMap = new Map(signalLine.map(d => [d.time, d.value]));
  for (const d of macdLine) {
    const s = sigMap.get(d.time);
    if (s != null) histogram.push({ time: d.time, value: d.value - s, color: d.value - s >= 0 ? 'rgba(48,209,88,0.5)' : 'rgba(255,69,58,0.5)' });
  }
  return { macdLine, signalLine, histogram };
}

function computeStochastic(data, kPeriod, dPeriod) {
  const kLine = [];
  for (let i = kPeriod - 1; i < data.length; i++) {
    let high = -Infinity, low = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      high = Math.max(high, data[j].high);
      low = Math.min(low, data[j].low);
    }
    const k = high === low ? 50 : ((data[i].close - low) / (high - low)) * 100;
    kLine.push({ time: data[i].time, value: k });
  }
  const dLine = [];
  for (let i = dPeriod - 1; i < kLine.length; i++) {
    let sum = 0;
    for (let j = i - dPeriod + 1; j <= i; j++) sum += kLine[j].value;
    dLine.push({ time: kLine[i].time, value: sum / dPeriod });
  }
  return { kLine, dLine };
}

function computeATR(data, period) {
  const trueRanges = [];
  for (let i = 0; i < data.length; i++) {
    if (i === 0) {
      trueRanges.push(data[i].high - data[i].low);
    } else {
      const tr = Math.max(
        data[i].high - data[i].low,
        Math.abs(data[i].high - data[i - 1].close),
        Math.abs(data[i].low - data[i - 1].close)
      );
      trueRanges.push(tr);
    }
  }
  const result = [];
  let atr = null;
  for (let i = 0; i < trueRanges.length; i++) {
    if (i < period - 1) continue;
    if (atr === null) {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += trueRanges[j];
      atr = sum / period;
    } else {
      atr = (atr * (period - 1) + trueRanges[i]) / period;
    }
    result.push({ time: data[i].time, value: atr });
  }
  return result;
}

// Math rationale for each "Why buy/sell/hold?" reason, per WHITEPAPER.md's
// Algorithms section -- gives the underlying indicator definition, not just
// the verdict.
function explainReason(reason) {
  if (reason.startsWith('RSI')) {
    return "Relative Strength Index (14, Wilder's smoothing) measures momentum on a 0-100 scale from average gains vs. losses. Above 55 reads as strength, below 45 as weakness; >70 / <30 flag overbought / oversold.";
  }
  if (reason.startsWith('MACD')) {
    return 'MACD (12/26/9): the gap between fast and slow EMAs. Histogram above zero is bullish momentum, below zero bearish.';
  }
  if (reason.endsWith('(MA)')) {
    return "Moving-average trend: the 50-period average vs. the 200-period (or longest available). 50 above 200 signals an uptrend, below signals a downtrend.";
  }
  return null;
}

const STORAGE_KEY = 'epiphany-indicators';

function loadIndicators() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : [];
  } catch { return []; }
}

function saveIndicators(indicators) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(indicators)); } catch {}
}

const LIVE_MS = 5000;
const RANGES = [
  // Live: today's minutes, then the quote every LIVE_MS, so the last candle moves while you watch.
  { key: 'live', label: 'Live', range: '1d', interval: '1m' },
  { key: '1m',  label: '1m',  range: '1d',  interval: '1m'  },
  { key: '15m', label: '15m', range: '5d',  interval: '15m' },
  { key: '1d',  label: '1D',  range: '1d',  interval: '5m'  },
  { key: '5d',  label: '1W',  range: '5d',  interval: '30m' },
  { key: '1mo', label: '1M',  range: '1mo', interval: '1d'  },
  { key: '3mo', label: '3M',  range: '3mo', interval: '1d'  },
  { key: '6mo', label: '6M',  range: '6mo', interval: '1d'  },
  { key: 'ytd', label: 'YTD', range: 'ytd', interval: '1d'  },
  { key: '1y',  label: '1Y',  range: '1y',  interval: '1d'  },
  { key: '2y',  label: '2Y',  range: '2y',  interval: '1wk' },
  { key: '5y',  label: '5Y',  range: '5y',  interval: '1wk' },
  { key: '10y', label: '10Y', range: '10y', interval: '1mo' },
  { key: 'max', label: 'ALL', range: 'max', interval: '1mo' },
];

// Market cap and P/E under the chart's range. The figures are quarterly, so anything under a year shows the past year,
// and there are always at least two bars. Past two years it's one bar a year, the year's latest, so ten years fit a phone.
// Same as ValuationHistory.points in Shared/EarningsHistory.swift.
const VALUATION_YEARS = { '2y': 2, '5y': 5, '10y': 10, max: 10 };
const inRange = (points, range) => {
  const years = VALUATION_YEARS[range] || 1;
  const from = new Date();
  from.setUTCFullYear(from.getUTCFullYear() - years);
  const shown = points.filter((p) => p.date >= from.toISOString().slice(0, 10));
  const yearly = shown.filter((p, i) => p.date.slice(0, 4) !== shown[i + 1]?.date.slice(0, 4));
  if (years > 2 && yearly.length > 1) return yearly;
  return shown.length > 1 ? shown : points.slice(-2);
};

const earningsSoon = (ts) => {
  if (!ts) return false;
  const ms = ts > 1e12 ? ts : ts * 1000;
  const days = (ms - Date.now()) / 86400000;
  return days > -1 && days <= 14;
};

export default function StockDetail({ stock, onClose, dark, t, onNavigate, currentIndex, totalCount, marketPE }) {
  // Opens on Live (Joshua, 2026-11-20): today's minutes with the price ticking.
  const [range, setRange] = useState('live');
  // Candles by default like TradingView: Heikin Ashi plots averaged prices, not the real ones.
  const [chartType, setChartTypeState] = useState(() => {
    try { return localStorage.getItem('epiphany-chart-type') || 'candles'; } catch { return 'candles'; }
  });
  const setChartType = (k) => { setChartTypeState(k); try { localStorage.setItem('epiphany-chart-type', k); } catch { /* private mode */ } };
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const chartContainerRef = useRef(null);
  const chartRef = useRef(null);
  const [detail, setDetail] = useState(null);
  const pcRaw = detail?.prevClose ?? stock?.prevClose;
  const prevClose = typeof pcRaw === 'number' && pcRaw > 0 ? pcRaw : null;   // yesterday's close, for the intraday line
  const [news, setNews] = useState([]);
  const [newsLoading, setNewsLoading] = useState(false);
  const [hoveredDate, setHoveredDate] = useState(null);
  const [hoverBar, setHoverBar] = useState(null); // the bar under the crosshair; the header follows it
  const newsRef = useRef(null);
  const [lastSeen, setLastSeen] = useState(0); // when this stock was last opened, 0 the first time
  const [showSignalWhy, setShowSignalWhy] = useState(false);
  const [fullChart, setFullChart] = useState(false);
  // The chart's tabs: the price, or market cap and P/E over the chart's range in its place.
  const [valuation, setValuation] = useState(null);
  const [metric, setMetric] = useState('price');
  const metricTabs = [['price', 'Price'], ['marketCap', 'Market Cap'], ['pe', 'P/E']].filter(([key]) => key === 'price' || valuation?.[key]?.length > 1);
  const metricPoints = metric !== 'price' && metricTabs.some(([key]) => key === metric) ? inRange(valuation[metric], range) : null;
  const showsPrice = !metricPoints;
  const [activeIndicators, setActiveIndicators] = useState(() => loadIndicators());
  const [showIndicatorPanel, setShowIndicatorPanel] = useState(false);
  const [editingIndicator, setEditingIndicator] = useState(null);
  // Default to fullscreen on mobile — a short bottom sheet overflows and lets the
  // underlying watchlist/quote panels bleed through. Full screen + opaque bg fixes it.
  // Joshua (2026-11-20): the stock view uses the whole screen on desktop too; ⤡ still shrinks it.
  const [fullscreen, setFullscreen] = useState(true);
  const oscillatorContainerRef = useRef(null);
  const oscillatorChartRef = useRef(null);
  const scrollRef = useRef(null);
  const font = '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';

  const symbol = stock?.symbol;

  // Persist indicators to localStorage
  useEffect(() => { saveIndicators(activeIndicators); }, [activeIndicators]);
  // Scroll to top on mount (panel open) and on symbol change so the header is always visible
  useEffect(() => { scrollRef.current?.scrollTo(0, 0); }, []);
  useEffect(() => { scrollRef.current?.scrollTo(0, 0); }, [symbol]);

  const isPro = usePremium();
  const addIndicator = useCallback((key) => {
    const lib = INDICATOR_LIBRARY.find(i => i.key === key);
    if (!lib) return;
    // ponytail: saved indicators from before the paywall stay; only adding new Premium ones is blocked.
    if (!isPro && PREMIUM_INDICATORS.has(key)) { showPricing(); return; }
    const id = `${key}_${Date.now()}`;
    setActiveIndicators(prev => [...prev, { id, key, params: { ...lib.defaults } }]);
  }, [isPro]);

  const removeIndicator = useCallback((id) => {
    setActiveIndicators(prev => prev.filter(i => i.id !== id));
  }, []);

  const updateIndicatorParams = useCallback((id, params) => {
    setActiveIndicators(prev => prev.map(i => i.id === id ? { ...i, params: { ...i.params, ...params } } : i));
    setEditingIndicator(null);
  }, []);

  // Fetch full stock detail (open, prevClose, marketCap, etc.)
  const fetchDetail = useCallback(async (signal) => {
    if (!symbol) return;
    try {
      const res = await fetch(`/api/stocks-free?symbols=${encodeURIComponent(symbol)}`, { signal });
      if (!res.ok) return;
      const data = await res.json();
      const arr = Array.isArray(data) ? data : (data?.quoteResponse?.result ?? []);
      if (arr.length > 0) setDetail(arr[0]);
    } catch (err) { if (err.name !== 'AbortError') console.warn('fetchDetail:', err.message); }
  }, [symbol]);

  // Fetch price history
  const fetchHistory = useCallback(async (signal) => {
    if (!symbol) return;
    setHistoryLoading(true);
    const rangeConfig = RANGES.find(r => r.key === range) || RANGES[2];
    try {
      const res = await fetch(
        `/api/history?symbol=${encodeURIComponent(symbol)}&range=${rangeConfig.range ?? rangeConfig.key}&interval=${rangeConfig.interval}`,
        { signal }
      );
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      if (data.history && Array.isArray(data.history)) {
        const seen = new Set();
        setHistory(data.history
          .filter(p => p.time != null && p.close != null)
          .filter(p => { const k = String(p.time); if (seen.has(k)) return false; seen.add(k); return true; })
          .map(p => ({
            time: p.time,
            open: p.open ?? p.close,
            high: p.high ?? p.close,
            low: p.low ?? p.close,
            close: p.close,
            volume: p.volume ?? 0, // the volume bars read this; it was dropped here, so 6.5.0 drew none
          })));
      }
    } catch (err) { if (err.name !== 'AbortError') setHistory([]); }
    finally { setHistoryLoading(false); }
  }, [symbol, range]);

  // Fetch news — no retry; server has fallbacks (GDELT → Google → stale cache → empty)
  const fetchNews = useCallback(async (signal) => {
    if (!symbol) return;
    setNewsLoading(true);
    try {
      const res = await fetch(`/api/news?q=${encodeURIComponent(symbol)}`, { signal });
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      setNews(data.articles || []);
    } catch (err) {
      if (err.name !== 'AbortError') setNews([]);
    } finally {
      setNewsLoading(false);
    }
  }, [symbol]);

  useEffect(() => {
    const controller = new AbortController();
    fetchDetail(controller.signal);
    fetchHistory(controller.signal);
    return () => controller.abort();
  }, [symbol]);

  // Lazy-load news only once the Related News section scrolls near the viewport. A stock you have opened before loads
  // it right away, to say how many stories came out since.
  // Client-side timeout: 12s (server allows ~8s for GDELT/Google, plus network overhead)
  useEffect(() => {
    setNews([]);
    const last = visitStock(symbol);
    setLastSeen(last);
    const el = newsRef.current;
    if (!el) return;
    const controller = new AbortController();
    let timeout;
    if (last > 0) {
      timeout = setTimeout(() => controller.abort(), 12000);
      fetchNews(controller.signal).finally(() => clearTimeout(timeout));
      return () => { controller.abort(); clearTimeout(timeout); };
    }
    const obs = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) {
        obs.disconnect();
        timeout = setTimeout(() => controller.abort(), 12000);
        fetchNews(controller.signal).finally(() => clearTimeout(timeout));
      }
    }, { rootMargin: '200px' });
    obs.observe(el);
    return () => { obs.disconnect(); controller.abort(); clearTimeout(timeout); };
  }, [symbol, fetchNews]);

  useEffect(() => { fetchHistory(); }, [range]);

  // Live mode: poll the quote and fold it into the current minute's candle, or open the next one.
  // ponytail: polling, 5s; a websocket feed if the quote source ever offers one for free.
  useEffect(() => {
    if (range !== 'live' || !symbol) return undefined;
    const tick = async () => {
      try {
        const res = await fetch(`/api/stocks-free?symbols=${encodeURIComponent(symbol)}`);
        const price = res.ok ? (await res.json())?.[0]?.price : null;
        if (typeof price !== 'number' || !isFinite(price)) return;
        const minute = Math.floor(Date.now() / 60000) * 60;
        setHistory(h => {
          const last = h[h.length - 1];
          if (last && last.time === minute) return [...h.slice(0, -1), { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) }];
          if (last && last.time > minute) return h;
          return [...h, { time: minute, open: last?.close ?? price, high: price, low: price, close: price }];
        });
      } catch { /* the next tick tries again */ }
    };
    const id = setInterval(tick, LIVE_MS);
    return () => clearInterval(id);
  }, [range, symbol]);

  // Keyboard navigation: Escape to close, ArrowLeft/Right to cycle stocks
  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape') {
        // In full screen, Esc only leaves full screen: stop App's handler from closing the panel too.
        if (fullChart) { e.stopPropagation(); setFullChart(false); } else onClose();
        return;
      }
      if (e.key === 'ArrowLeft' && onNavigate && currentIndex > 0) onNavigate(currentIndex - 1);
      if (e.key === 'ArrowRight' && onNavigate && currentIndex < totalCount - 1) onNavigate(currentIndex + 1);
    };
    // Capture phase on window runs before App's document listener, so stopPropagation reaches it.
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [onClose, onNavigate, currentIndex, totalCount, fullChart]);

  // Render lightweight-charts
  useEffect(() => {
    if (!chartContainerRef.current || history.length === 0) return;

    const container = chartContainerRef.current;
    const isDark = dark !== false;

    let chart;
    try {
    chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight || 180,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: isDark ? '#8e8e93' : '#6e6e73',
        fontFamily: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' },
        horzLines: { color: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' },
      },
      crosshair: { mode: CrosshairMode.Magnet },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.05, bottom: history.some(d => d.volume > 0) ? 0.22 : 0.05 },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: range === '1d' || range === '5d' || range === 'live' || range === '1m',
        secondsVisible: false,
        // The library labels times in UTC; show the viewer's clock, as the header does. null keeps its own date labels.
        tickMarkFormatter: (time, type) => (typeof time === 'number' && type >= TickMarkType.Time
          ? new Date(time * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null),
      },
      localization: {
        timeFormatter: (time) => (typeof time === 'number'
          ? new Date(time * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : String(time)),
      },
      handleScroll: { vertTouchDrag: false },
    });

    chartRef.current = chart;

    const upColor = '#30D158';
    const downColor = '#FF453A';

    let main = null;
    const intraday = range === 'live' || range === '1m' || range === '1d';
    if (chartType === 'heikinAshi' || chartType === 'candles' || chartType === 'hollowCandles') {
      const seriesData = chartType === 'heikinAshi' ? computeHeikinAshi(history) : history;
      const isHollow = chartType === 'hollowCandles';
      const series = main = chart.addSeries(CandlestickSeries, {
        upColor: isHollow ? 'transparent' : upColor,
        downColor: downColor,
        borderUpColor: upColor,
        borderDownColor: downColor,
        wickUpColor: upColor,
        wickDownColor: downColor,
      });
      series.setData(seriesData.map(d => ({
        time: d.time,
        open: d.open,
        high: d.high,
        low: d.low,
        close: d.close,
      })));
    } else if (chartType === 'bars') {
      const series = main = chart.addSeries(BarSeries, {
        upColor,
        downColor,
      });
      series.setData(history.map(d => ({
        time: d.time,
        open: d.open,
        high: d.high,
        low: d.low,
        close: d.close,
      })));
    } else if (chartType === 'line' || chartType === 'stepLine') {
      const series = main = chart.addSeries(LineSeries, {
        color: upColor,
        lineWidth: 2,
        ...(chartType === 'stepLine' ? { lineType: LineType.WithSteps } : {}),
      });
      series.setData(history.map(d => ({ time: d.time, value: d.close })));
    } else if (chartType === 'area') {
      const series = main = chart.addSeries(AreaSeries, {
        lineColor: upColor,
        topColor: 'rgba(48,209,88,0.3)',
        bottomColor: 'rgba(48,209,88,0.02)',
        lineWidth: 2,
      });
      series.setData(history.map(d => ({ time: d.time, value: d.close })));
    } else if (chartType === 'baseline') {
      const baseValue = (intraday && Number.isFinite(prevClose)) ? prevClose : (history[0]?.close ?? 0);
      const series = main = chart.addSeries(BaselineSeries, {
        baseValue: { type: 'price', price: baseValue },
        topLineColor: upColor,
        topFillColor1: 'rgba(48,209,88,0.2)',
        topFillColor2: 'rgba(48,209,88,0.02)',
        bottomLineColor: downColor,
        bottomFillColor1: 'rgba(255,69,58,0.02)',
        bottomFillColor2: 'rgba(255,69,58,0.2)',
        lineWidth: 2,
      });
      series.setData(history.map(d => ({ time: d.time, value: d.close })));
    } else if (chartType === 'columns') {
      const series = main = chart.addSeries(HistogramSeries, {
        color: upColor,
      });
      series.setData(history.map((d, i) => ({
        time: d.time,
        value: d.close,
        color: i > 0 && d.close < history[i - 1].close ? downColor : upColor,
      })));
    }

    // Intraday: yesterday's close as a dotted line with its price on the axis (Apple Stocks, Yahoo, TradingView).
    if (main && intraday && Number.isFinite(prevClose)) {
      // Keep the line on screen even when today never reached it.
      main.applyOptions({ autoscaleInfoProvider: (base) => {
        const r = base();
        if (!r?.priceRange) return r;
        return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, prevClose), maxValue: Math.max(r.priceRange.maxValue, prevClose) } };
      } });
      main.createPriceLine({ price: prevClose, color: isDark ? 'rgba(235,235,245,0.45)' : 'rgba(60,60,67,0.45)', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: 'Prev close' });
    }

    // --- Volume: bars along the bottom of the price pane, green on up bars, red on down (TradingView) ---
    if (history.some(d => d.volume > 0)) {
      const vol = chart.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false });
      chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false });
      vol.setData(history.filter(d => d.volume > 0).map(d => ({
        time: d.time,
        value: d.volume,
        color: d.close >= d.open ? 'rgba(48,209,88,0.35)' : 'rgba(255,69,58,0.35)',
      })));
    }

    // --- Overlay indicators ---
    const overlays = activeIndicators.filter(ind => {
      const lib = INDICATOR_LIBRARY.find(l => l.key === ind.key);
      return lib && lib.category === 'overlay';
    });

    for (const ind of overlays) {
      try {
        const p = ind.params;
        if (ind.key === 'sma') {
          const d = computeSMA(history, p.period, p.source);
          const s = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false });
          s.setData(d);
        } else if (ind.key === 'ema') {
          const d = computeEMA(history, p.period, p.source);
          const s = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false });
          s.setData(d);
        } else if (ind.key === 'wma') {
          const d = computeWMA(history, p.period, p.source);
          const s = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false });
          s.setData(d);
        } else if (ind.key === 'vwap') {
          const d = computeVWAP(history);
          const s = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1.5, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
          s.setData(d);
        } else if (ind.key === 'bb') {
          const { upper, middle, lower } = computeBB(history, p.period, p.stdDev, p.source || 'close');
          const sM = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
          sM.setData(middle);
          const sU = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
          sU.setData(upper);
          const sL = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
          sL.setData(lower);
        }
      } catch (err) { console.warn('Indicator error:', ind.key, err.message); }
    }

    chart.timeScale().fitContent();

    // Crosshair scrub -- filter Related News to the hovered period
    const barAt = new Map(history.map(b => [b.time, b]));
    chart.subscribeCrosshairMove((param) => {
      if (!param || param.time == null) {
        setHoveredDate(null);
        setHoverBar(null);
        return;
      }
      setHoverBar(barAt.get(param.time) || null);
      setHoveredDate(typeof param.time === 'number' ? new Date(param.time * 1000) : new Date(param.time));
    });

    const ro = new ResizeObserver(() => {
      if (chartContainerRef.current) {
        chart.applyOptions({ width: chartContainerRef.current.clientWidth, height: chartContainerRef.current.clientHeight || 180 });
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      setHoveredDate(null);
    };
    } catch (err) {
      console.warn('Chart render error:', err.message);
      return undefined;
    }
  }, [history, chartType, dark, range, activeIndicators, fullChart, prevClose, showsPrice]);

  // --- Oscillator sub-chart ---
  const oscillators = activeIndicators.filter(ind => {
    const lib = INDICATOR_LIBRARY.find(l => l.key === ind.key);
    return lib && lib.category === 'oscillator';
  });

  useEffect(() => {
    if (!oscillatorContainerRef.current || history.length === 0 || oscillators.length === 0) return;

    const container = oscillatorContainerRef.current;
    const isDark = dark !== false;

    let chart;
    try {
      chart = createChart(container, {
        width: container.clientWidth,
        height: 80,
        layout: {
          background: { type: ColorType.Solid, color: 'transparent' },
          textColor: isDark ? '#8e8e93' : '#6e6e73',
          fontFamily: font,
          fontSize: 9,
        },
        grid: {
          vertLines: { color: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)' },
          horzLines: { color: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)' },
        },
        rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.1 } },
        timeScale: { borderVisible: false, visible: false },
        handleScroll: { vertTouchDrag: false },
        crosshair: { mode: CrosshairMode.Magnet },
      });

      oscillatorChartRef.current = chart;

      for (const ind of oscillators) {
        const p = ind.params;
        try {
          if (ind.key === 'rsi') {
            const d = computeRSI(history, p.period, p.source || 'close');
            const s = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: true });
            s.setData(d);
          } else if (ind.key === 'macd') {
            const { macdLine, signalLine, histogram } = computeMACD(history, p.fast, p.slow, p.signal);
            const hSeries = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false });
            hSeries.setData(histogram);
            const mSeries = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false });
            mSeries.setData(macdLine);
            const sSeries = chart.addSeries(LineSeries, { color: '#FF9800', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
            sSeries.setData(signalLine);
          } else if (ind.key === 'stoch') {
            const { kLine, dLine } = computeStochastic(history, p.kPeriod, p.dPeriod);
            const kS = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false });
            kS.setData(kLine);
            const dS = chart.addSeries(LineSeries, { color: '#78909C', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
            dS.setData(dLine);
          } else if (ind.key === 'atr') {
            const d = computeATR(history, p.period);
            const s = chart.addSeries(LineSeries, { color: p.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: true });
            s.setData(d);
          }
        } catch (err) { console.warn('Oscillator error:', ind.key, err.message); }
      }

      chart.timeScale().fitContent();

      const ro = new ResizeObserver(() => {
        if (oscillatorContainerRef.current) {
          chart.applyOptions({ width: oscillatorContainerRef.current.clientWidth });
        }
      });
      ro.observe(container);

      return () => {
        ro.disconnect();
        chart.remove();
        oscillatorChartRef.current = null;
      };
    } catch (err) {
      console.warn('Oscillator chart error:', err.message);
      return undefined;
    }
  }, [history, dark, activeIndicators, showsPrice]);

  const d = detail || EMPTY;
  const tradeSignal = useMemo(() => {
    if (!Array.isArray(history) || history.length < 35) return null;
    return computeSignal(history.map(h => h.close).filter(Number.isFinite));
  }, [history]);

  const price = d.price ?? stock?.price;
  const change = d.change ?? (stock?.changePercent != null ? (price * stock.changePercent / 100) : 0);
  const changePercent = d.changePercent ?? stock?.changePercent ?? 0;
  const positive = changePercent >= 0;

  // Header follows the finger and the range (Robinhood, Apple Stocks): drag the chart and the price,
  // change and date are that bar's; pick 1Y and the change is over the year, not today.
  const intradayRange = ['live', '1m', '1d'].includes(range);
  const RANGE_WORDS = { '15m': 'past 5 days', '5d': 'past week', '1mo': 'past month', '3mo': 'past 3 months', '6mo': 'past 6 months', ytd: 'this year', '1y': 'past year', '2y': 'past 2 years', '5y': 'past 5 years', '10y': 'past 10 years', max: 'all time' };
  const shownPrice = hoverBar?.close ?? price;
  const rangeBase = intradayRange ? (price != null ? price - change : null) : (history[0]?.close ?? null);
  const shownChange = rangeBase ? shownPrice - rangeBase : change;
  const shownPct = rangeBase ? (shownPrice / rangeBase - 1) * 100 : changePercent;
  const shownUp = shownPct >= 0;
  const shownWhen = hoverBar
    ? new Date(typeof hoverBar.time === 'number' ? hoverBar.time * 1000 : hoverBar.time).toLocaleString(undefined, intradayRange || range === '5d' || range === '15m' ? { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', year: 'numeric' })
    : (intradayRange ? 'today' : RANGE_WORDS[range]);
  const pos = useMemo(() => position(storedHoldings(), stock?.symbol, price, changePercent), [stock?.symbol, price, changePercent]);
  const [earnings, setEarnings] = useState([]);
  const [analysts, setAnalysts] = useState(null);
  const [insiders, setInsiders] = useState(null);
  const [ownership, setOwnership] = useState(null);
  useEffect(() => {
    if (!stock?.symbol) return undefined;
    let gone = false;
    setEarnings([]);
    setAnalysts(null);
    setInsiders(null);
    setOwnership(null);
    setValuation(null);
    setMetric('price');
    fetch(`/api/earnings-history?symbol=${encodeURIComponent(stock.symbol)}`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (gone || !d) return; if (Array.isArray(d.quarters)) setEarnings(d.quarters); setAnalysts(d.analysts || null); setInsiders(d.insiders || null); setOwnership(d.ownership || null); setValuation(d.valuation || null); }).catch(() => {});
    return () => { gone = true; };
  }, [stock?.symbol]);
  const signed = (n) => `${n >= 0 ? '+' : '-'}${formatCurrency(Math.abs(n))}`;
  const gainColor = (n) => (n >= 0 ? '#30D158' : '#FF453A');

  // Apple Stocks order, same as KeyStats.rows in Shared/KeyStats.swift.
  const stats = useMemo(() => [
    { label: 'Open', value: d.open ? formatCurrency(d.open) : '--' },
    { label: 'High', value: (d.high ?? stock?.dayHigh ?? stock?.high24h) ? formatCurrency(d.high ?? stock?.dayHigh ?? stock?.high24h) : '--' },
    { label: 'Low', value: (d.low ?? stock?.dayLow ?? stock?.low24h) ? formatCurrency(d.low ?? stock?.dayLow ?? stock?.low24h) : '--' },
    { label: 'Prev Close', value: (d.prevClose ?? stock?.prevClose) ? formatCurrency(d.prevClose ?? stock?.prevClose) : '--' },
    { label: 'Volume', value: formatVolume(d.volume ?? stock?.volume) },
    { label: 'Avg Vol', value: formatVolume(d.avgVolume) },
    { label: 'P/E', value: d.peRatio != null ? d.peRatio.toFixed(2) : '--' },
    { label: 'Mkt Cap', value: formatMarketCap(d.marketCap ?? stock?.marketCap) },
    { label: '52W H', value: (d.fiftyTwoWeekHigh ?? stock?.high52) ? formatCurrency(d.fiftyTwoWeekHigh ?? stock?.high52) : '--' },
    { label: '52W L', value: (d.fiftyTwoWeekLow ?? stock?.low52) ? formatCurrency(d.fiftyTwoWeekLow ?? stock?.low52) : '--' },
    { label: 'EPS', value: d.eps != null ? `$${d.eps.toFixed(2)}` : '--' },
    { label: 'Yield', value: d.yield != null ? `${d.yield.toFixed(2)}%` : '--' },
    { label: 'Beta', value: d.beta != null ? d.beta.toFixed(2) : '--' },
    { label: 'Bid', value: d.bid != null ? formatCurrency(d.bid) : '--' },
    { label: 'Ask', value: d.ask != null ? formatCurrency(d.ask) : '--' },
    { label: 'Exchange', value: d.exchange ?? '--' },
    // Earnings only when the report is within two weeks; further out it is noise.
    ...(earningsSoon(d.nextEarnings) ? [{ label: 'Earnings', value: formatEventDate(d.nextEarnings) }] : []),
    { label: 'Dividend', value: formatEventDate(d.dividendDate) },
  ], [d, stock]);

  // Crosshair scrub: filter Related News to articles near the hovered date.
  // Intraday ranges (1m/15m/1d/5d) use a 1-day window; daily+ ranges use 3 days
  // so sparse news still surfaces a result.
  const displayedNews = useMemo(() => {
    if (!hoveredDate || news.length === 0) return news;
    const windowMs = (range === 'live' || range === '1m' || range === '15m' || range === '1d' || range === '5d')
      ? 24 * 60 * 60 * 1000
      : 3 * 24 * 60 * 60 * 1000;
    const filtered = news.filter(a => {
      if (!a.publishedAt) return false;
      const t = new Date(a.publishedAt).getTime();
      return Number.isFinite(t) && Math.abs(t - hoveredDate.getTime()) <= windowMs;
    });
    return filtered.length > 0 ? filtered : news;
  }, [news, hoveredDate, range]);

  const fresh = useMemo(() => new Set(newsSince(news, lastSeen)), [news, lastSeen]);

  if (!stock) return null;

  const glass = {
    background: t.glass,
    backdropFilter: 'blur(20px) saturate(150%)',
    WebkitBackdropFilter: 'blur(20px) saturate(150%)',
    border: `1px solid ${t.cardBorder || t.border}`,
    borderRadius: 12,
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        background: 'rgba(0,0,0,0.5)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex', alignItems: fullscreen ? 'stretch' : 'flex-end', justifyContent: 'center',
        fontFamily: font,
        animation: 'fadeIn 0.2s ease',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        ref={scrollRef}
        style={{
          width: '100%', maxWidth: fullscreen ? '100vw' : 'min(520px, 100vw)',
          maxHeight: fullscreen ? '100dvh' : '92dvh', height: fullscreen ? '100dvh' : 'auto', overflow: 'auto',
          background: fullscreen ? (dark ? '#1c1c1e' : '#ffffff') : (dark ? 'rgba(28,28,30,0.95)' : 'rgba(255,255,255,0.95)'),
          backdropFilter: 'blur(40px) saturate(180%)',
          WebkitBackdropFilter: 'blur(40px) saturate(180%)',
          borderRadius: fullscreen ? 0 : '16px 16px 0 0',
          padding: 20,
          // FIX: use safe-area-inset-top so header is never hidden behind browser chrome on mobile
          paddingTop: 'max(44px, calc(env(safe-area-inset-top) + 16px))',
          animation: fullscreen ? 'fadeIn 0.2s ease' : 'slideUp 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)',
        }}
      >
        {/* Fullscreen toggle */}
        <button
          onClick={() => setFullscreen(f => !f)}
          aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          style={{
            position: 'absolute', top: 12, right: 52,
            background: dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
            border: 'none', borderRadius: '50%',
            width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', color: t.textSecondary, fontSize: 13,
            transition: 'transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)',
          }}
          onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.1)'}
          onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
        >
          {fullscreen ? '⤡' : '⤢'}
        </button>
        {/* Close button */}
        <button
          onClick={onClose}
          aria-label="Close"
          style={{
            position: 'absolute', top: 12, right: 16,
            background: dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
            border: 'none', borderRadius: '50%',
            width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', color: t.textSecondary, fontSize: 16, fontWeight: 600,
            transition: 'transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)',
          }}
          onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.1)'}
          onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
        >
          {'\u00d7'}
        </button>

        {/* Navigation + Header */}
        {onNavigate && totalCount > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <button
              onClick={() => currentIndex > 0 && onNavigate(currentIndex - 1)}
              disabled={currentIndex <= 0}
              style={{ background: 'none', border: 'none', color: currentIndex > 0 ? t.text : t.textSecondary, cursor: currentIndex > 0 ? 'pointer' : 'default', fontSize: 16, padding: '2px 6px', opacity: currentIndex > 0 ? 1 : 0.3 }}
            >{'\u2190'}</button>
            <span style={{ fontSize: 11, color: t.textSecondary, fontVariantNumeric: 'tabular-nums' }}>{currentIndex + 1} / {totalCount}</span>
            <button
              onClick={() => currentIndex < totalCount - 1 && onNavigate(currentIndex + 1)}
              disabled={currentIndex >= totalCount - 1}
              style={{ background: 'none', border: 'none', color: currentIndex < totalCount - 1 ? t.text : t.textSecondary, cursor: currentIndex < totalCount - 1 ? 'pointer' : 'default', fontSize: 16, padding: '2px 6px', opacity: currentIndex < totalCount - 1 ? 1 : 0.3 }}
            >{'\u2192'}</button>
          </div>
        )}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: t.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            {symbol}
          </div>
          <div style={{ fontSize: 13, color: t.textSecondary, marginBottom: 4 }}>
            {d.shortName || d.longName || d.name || stock.name}
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
            <span style={{ fontSize: 28, fontWeight: 700, color: t.text }}>
              {formatCurrency(shownPrice)}
            </span>
            <span style={{
              display: 'inline-block', padding: '3px 10px', borderRadius: 100,
              fontSize: 13, fontWeight: 600, fontVariantNumeric: 'tabular-nums',
              background: shownUp ? 'rgba(48,209,88,0.15)' : 'rgba(255,69,58,0.15)',
              color: shownUp ? '#30D158' : '#FF453A',
            }}>
              {shownUp ? '+' : ''}{shownChange.toFixed(2)} ({shownUp ? '+' : ''}{shownPct.toFixed(2)}%)
            </span>
            {shownWhen && <span style={{ fontSize: 12, color: t.textTertiary }}>{shownWhen}</span>}
            {tradeSignal && (
              <button
                onClick={() => setShowSignalWhy(v => !v)}
                title="Why this signal?"
                style={{
                  display: 'inline-block', padding: '3px 10px', borderRadius: 100, border: 'none', cursor: 'pointer',
                  fontSize: 13, fontWeight: 700, letterSpacing: '0.03em', fontFamily: 'inherit',
                  background: tradeSignal.label === 'Long' ? 'rgba(48,209,88,0.18)' : tradeSignal.label === 'Short' ? 'rgba(255,69,58,0.18)' : 'rgba(142,142,147,0.18)',
                  color: tradeSignal.label === 'Long' ? '#30d158' : tradeSignal.label === 'Short' ? '#ff453a' : t.textSecondary,
                }}
              >
                {tradeSignal.label.toUpperCase()} {showSignalWhy ? '▾' : '▸'}
              </button>
            )}
          </div>
          {/* Session line under the price, like Apple Stocks and Yahoo. Crypto trades all day, so it has none. */}
          {!isCrypto(symbol) && (() => {
            const m = marketStatus();
            return (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 12, color: t.textSecondary }}>
                <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: m.color }} />
                {m.line}
              </div>
            );
          })()}
          {fresh.size > 0 && (
            <button type="button" onClick={() => newsRef.current?.scrollIntoView({ behavior: 'smooth' })}
              style={{ marginTop: 8, padding: '5px 12px', borderRadius: 100, border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, background: dark ? 'rgba(10,132,255,0.2)' : 'rgba(0,113,227,0.1)', color: dark ? '#4da3ff' : '#0066cc' }}>
              {fresh.size === 1 ? '1 new story' : `${fresh.size} new stories`} since you last looked ({relativeTime(new Date(lastSeen).toISOString())})
            </button>
          )}
        </div>

        {tradeSignal && showSignalWhy && (
          <div style={{ ...glass, padding: '10px 14px', marginBottom: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: t.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
              Why {tradeSignal.label.toLowerCase()}?
            </div>
            {(tradeSignal.reasons?.length ? tradeSignal.reasons : ['No strong technical signals either way. Momentum and trend indicators are neutral.']).map((r, i) => {
              const explainer = tradeSignal.reasons?.length ? explainReason(r) : null;
              return (
                <div key={i} style={{ padding: '3px 0' }}>
                  <div style={{ fontSize: 12, color: t.text, display: 'flex', gap: 6 }}>
                    <span style={{ color: t.textTertiary }}>•</span><span>{r}</span>
                  </div>
                  {explainer && (
                    <div style={{ fontSize: 11, color: t.textTertiary, marginLeft: 16, marginTop: 2, lineHeight: 1.4 }}>
                      {explainer}
                    </div>
                  )}
                </div>
              );
            })}
            <div style={{ fontSize: 10, color: t.textTertiary, marginTop: 6 }}>
              Technical analysis of recent price history. Not financial advice.
            </div>
          </div>
        )}

        {/* What the chart shows. No tabs when only the price has history (funds, crypto). */}
        {metricTabs.length > 1 && (
          <div role="tablist" aria-label="Chart metric" style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            {metricTabs.map(([k, label]) => {
              const on = k === (showsPrice ? 'price' : metric);
              return (
                <button key={k} type="button" role="tab" aria-selected={on} onClick={() => setMetric(k)}
                  style={{ padding: '5px 10px', borderRadius: 7, border: 'none', cursor: 'pointer', fontFamily: font, fontSize: 12, fontWeight: 600, background: on ? (dark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.08)') : 'transparent', color: on ? t.text : t.textSecondary }}>
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {/* Range + chart type in one row: six main ranges as a segmented bar, the other ranges and the
            chart types in two menus (Joshua, 2026-11-20: too many buttons). Every option is still there.
            The range applies to every tab; chart types are for the price only. */}
        {(() => {
          const MAIN = ['live', '1d', '5d', '1mo', '1y', 'max'];
          const more = RANGES.filter(r => !MAIN.includes(r.key));
          const inMore = more.some(r => r.key === range);
          const seg = (on) => ({
            flex: '1 0 auto', padding: '5px 10px', borderRadius: 7, border: 'none', whiteSpace: 'nowrap',
            background: on ? (dark ? 'rgba(255,255,255,0.16)' : '#fff') : 'transparent',
            boxShadow: on && !dark ? '0 1px 2px rgba(0,0,0,0.12)' : 'none',
            color: on ? t.text : t.textSecondary, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: font,
            display: 'inline-flex', alignItems: 'center', gap: 5,
          });
          const menu = { padding: '6px 8px', borderRadius: 8, border: `1px solid ${t.border}`, background: 'transparent', color: t.text, fontSize: 12, fontWeight: 600, fontFamily: font, cursor: 'pointer' };
          return (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
              <div role="tablist" aria-label="Chart range" style={{ display: 'flex', gap: 2, padding: 3, borderRadius: 10, flex: '1 1 260px', background: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' }}>
                {RANGES.filter(r => MAIN.includes(r.key)).map(r => (
                  <button key={r.key} role="tab" aria-selected={range === r.key} onClick={() => setRange(r.key)} style={seg(range === r.key)}>
                    {r.key === 'live' && <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 3, background: '#FF453A' }} />}
                    {r.label}
                  </button>
                ))}
              </div>
              <select aria-label="More ranges" value={inMore ? range : ''} onChange={e => e.target.value && setRange(e.target.value)} style={{ ...menu, color: inMore ? t.text : t.textSecondary }}>
                <option value="">More</option>
                {more.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
              {showsPrice && (
                <select aria-label="Chart type" value={chartType} onChange={e => setChartType(e.target.value)} style={menu}>
                  {CHART_TYPES.map(ct => <option key={ct.key} value={ct.key}>{ct.label}</option>)}
                </select>
              )}
            </div>
          );
        })()}

        {/* Indicators Button + Active Tags */}
        <div style={{ display: showsPrice ? 'flex' : 'none', alignItems: 'center', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
          <button
            onClick={() => setShowIndicatorPanel(!showIndicatorPanel)}
            style={{
              padding: '5px 10px', borderRadius: 8, border: `1px solid ${dark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.1)'}`,
              background: showIndicatorPanel ? (t.accent || '#0071e3') : (dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'),
              color: showIndicatorPanel ? '#fff' : t.textSecondary,
              fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: font,
              transition: 'transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)',
            }}
            onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.05)'}
            onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
          >
            + Indicators
          </button>
          {activeIndicators.map(ind => {
            const lib = INDICATOR_LIBRARY.find(l => l.key === ind.key);
            const label = lib ? lib.label : ind.key;
            const paramStr = ind.key === 'bb' ? `${ind.params.period}, ${ind.params.stdDev}`
              : ind.key === 'macd' ? `${ind.params.fast},${ind.params.slow},${ind.params.signal}`
              : ind.key === 'stoch' ? `${ind.params.kPeriod},${ind.params.dPeriod}`
              : ind.key === 'vwap' ? ''
              : ind.params.period ? String(ind.params.period) : '';
            return (
              <div
                key={ind.id}
                style={{
                  display: 'flex', alignItems: 'center', gap: 4,
                  padding: '3px 8px', borderRadius: 6,
                  background: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                  fontSize: 10, fontWeight: 600, color: ind.params.color || t.text,
                }}
              >
                <span
                  onClick={() => setEditingIndicator(editingIndicator === ind.id ? null : ind.id)}
                  style={{ cursor: 'pointer' }}
                >
                  {label}{paramStr ? ` (${paramStr})` : ''}
                </span>
                <span
                  onClick={() => removeIndicator(ind.id)}
                  style={{ cursor: 'pointer', color: t.textTertiary, marginLeft: 2, fontSize: 12, lineHeight: 1 }}
                >
                  {'\u00d7'}
                </span>
              </div>
            );
          })}
        </div>

        {/* Indicator Library Panel */}
        {showsPrice && showIndicatorPanel && (
          <div style={{
            ...glass, padding: 12, marginBottom: 10,
            display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6,
          }}>
            <div style={{ gridColumn: '1 / -1', fontSize: 10, fontWeight: 600, color: t.textTertiary, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 2 }}>
              Overlays
            </div>
            {INDICATOR_LIBRARY.filter(i => i.category === 'overlay').map(ind => (
              <button
                key={ind.key}
                onClick={() => { addIndicator(ind.key); setShowIndicatorPanel(false); }}
                style={{
                  padding: '6px 8px', borderRadius: 8, border: 'none',
                  background: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                  color: t.text, fontSize: 11, fontWeight: 500, cursor: 'pointer', fontFamily: font,
                  transition: 'transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)',
                }}
                onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.05)'; e.currentTarget.style.background = dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'; }}
                onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)'; e.currentTarget.style.background = dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'; }}
              >
                {ind.label}{!isPro && PREMIUM_INDICATORS.has(ind.key) ? ' (Premium)' : ''}
              </button>
            ))}
            <div style={{ gridColumn: '1 / -1', fontSize: 10, fontWeight: 600, color: t.textTertiary, textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: 6, marginBottom: 2 }}>
              Oscillators
            </div>
            {INDICATOR_LIBRARY.filter(i => i.category === 'oscillator').map(ind => (
              <button
                key={ind.key}
                onClick={() => { addIndicator(ind.key); setShowIndicatorPanel(false); }}
                style={{
                  padding: '6px 8px', borderRadius: 8, border: 'none',
                  background: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                  color: t.text, fontSize: 11, fontWeight: 500, cursor: 'pointer', fontFamily: font,
                  transition: 'transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)',
                }}
                onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.05)'; e.currentTarget.style.background = dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'; }}
                onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)'; e.currentTarget.style.background = dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'; }}
              >
                {ind.label}{!isPro && PREMIUM_INDICATORS.has(ind.key) ? ' (Premium)' : ''}
              </button>
            ))}
          </div>
        )}

        {/* Indicator Settings Editor */}
        {showsPrice && editingIndicator && (() => {
          const ind = activeIndicators.find(i => i.id === editingIndicator);
          if (!ind) return null;
          const lib = INDICATOR_LIBRARY.find(l => l.key === ind.key);
          if (!lib) return null;
          const fields = [];
          if ('period' in lib.defaults) fields.push({ key: 'period', label: 'Period', type: 'number' });
          if ('fast' in lib.defaults) fields.push({ key: 'fast', label: 'Fast', type: 'number' });
          if ('slow' in lib.defaults) fields.push({ key: 'slow', label: 'Slow', type: 'number' });
          if ('signal' in lib.defaults) fields.push({ key: 'signal', label: 'Signal', type: 'number' });
          if ('kPeriod' in lib.defaults) fields.push({ key: 'kPeriod', label: 'K Period', type: 'number' });
          if ('dPeriod' in lib.defaults) fields.push({ key: 'dPeriod', label: 'D Period', type: 'number' });
          if ('stdDev' in lib.defaults) fields.push({ key: 'stdDev', label: 'Std Dev', type: 'number' });
          if ('overbought' in lib.defaults) fields.push({ key: 'overbought', label: 'Overbought', type: 'number' });
          if ('oversold' in lib.defaults) fields.push({ key: 'oversold', label: 'Oversold', type: 'number' });
          fields.push({ key: 'color', label: 'Color', type: 'color' });

          return (
            <div style={{ ...glass, padding: 12, marginBottom: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: t.text, marginBottom: 8 }}>{lib.label} Settings</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                {fields.map(f => (
                  <label key={f.key} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: t.textSecondary }}>
                    {f.label}:
                    {f.type === 'color' ? (
                      <input
                        type="color"
                        value={ind.params[f.key] || '#ffffff'}
                        onChange={e => updateIndicatorParams(ind.id, { [f.key]: e.target.value })}
                        style={{ width: 24, height: 20, border: 'none', background: 'none', cursor: 'pointer', padding: 0 }}
                      />
                    ) : (
                      <input
                        type="number"
                        value={ind.params[f.key] || ''}
                        onChange={e => updateIndicatorParams(ind.id, { [f.key]: parseFloat(e.target.value) || 0 })}
                        style={{
                          width: 48, padding: '3px 6px', borderRadius: 6, border: `1px solid ${dark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.1)'}`,
                          background: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.03)',
                          color: t.text, fontSize: 11, fontFamily: font, textAlign: 'center',
                        }}
                      />
                    )}
                  </label>
                ))}
              </div>
            </div>
          );
        })()}

        {/* Chart */}
        {/* Full screen renders into body: the modal's backdrop blur would trap a fixed box inside it. */}
        {(box => fullChart ? createPortal(box, document.body) : box)(<div
          onClick={e => e.stopPropagation()}
          style={fullChart
            ? { position: 'fixed', inset: 0, zIndex: 10000, background: t.bg, padding: '56px 12px 24px' }
            : { ...glass, position: 'relative', padding: '12px 8px 8px', marginBottom: showsPrice && oscillators.length > 0 ? 4 : 12, height: fullscreen ? 'clamp(280px, 58dvh, 760px)' : 260 }}
        >
          {showsPrice && history.length > 0 && (
            <button
              type="button"
              onClick={() => setFullChart(f => !f)}
              aria-label={fullChart ? 'Close full screen chart' : 'Full screen chart'}
              title={fullChart ? 'Close (Esc)' : 'Full screen'}
              style={{
                position: 'absolute', top: fullChart ? 12 : 8, left: fullChart ? 12 : 8, zIndex: 2,
                width: 32, height: 32, borderRadius: 16, border: 'none', cursor: 'pointer',
                background: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)', color: t.textSecondary,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                {fullChart
                  ? <path d="M5 1v4H1M9 1v4h4M5 13V9H1M9 13V9h4" />
                  : <path d="M1 5V1h4M13 5V1H9M1 9v4h4M13 9v4H9" />}
              </svg>
            </button>
          )}
          {metricPoints ? (
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${metricPoints.length}, 1fr)`, gap: 6, height: '100%' }}>
              {metricPoints.map((p) => (
                <div key={p.date} style={{ display: 'flex', flexDirection: 'column', textAlign: 'center', minHeight: 0 }}>
                  <div style={{ flex: 1, minHeight: 0, display: 'flex', justifyContent: 'center', alignItems: 'flex-end' }}>
                    <div style={{ width: '50%', maxWidth: 48, height: `${Math.abs(p.value) / Math.max(...metricPoints.map((q) => Math.abs(q.value)), 0.01) * 100}%`, background: '#0A84FF', borderRadius: 4 }} />
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: t.text, marginTop: 4 }}>{metric === 'pe' ? p.value.toFixed(1) : formatMarketCap(p.value)}</div>
                  <div style={{ fontSize: 10, color: t.textTertiary || t.textSecondary }}>{new Date(p.date).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' })}</div>
                </div>
              ))}
            </div>
          ) : historyLoading ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: t.textTertiary, fontSize: 12 }}>
              Loading chart...
            </div>
          ) : history.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: t.textTertiary, fontSize: 12 }}>
              No chart data available
            </div>
          ) : (
            // Own stacking layer, so the chart's canvases can't sit over the expand button.
            <div ref={chartContainerRef} style={{ width: '100%', height: '100%', position: 'relative', zIndex: 0 }} />
          )}
        </div>)}

        {/* Oscillator Sub-Chart */}
        {showsPrice && oscillators.length > 0 && (
          <div style={{ ...glass, padding: '8px 8px 4px', marginBottom: 12, height: 100 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, paddingLeft: 4 }}>
              {oscillators.map(ind => {
                const lib = INDICATOR_LIBRARY.find(l => l.key === ind.key);
                return (
                  <span key={ind.id} style={{ fontSize: 9, fontWeight: 600, color: ind.params.color || t.textTertiary, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                    {lib ? lib.label : ind.key}
                  </span>
                );
              })}
            </div>
            {history.length > 0 ? (
              <div ref={oscillatorContainerRef} style={{ width: '100%', height: 80 }} />
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 80, color: t.textTertiary, fontSize: 11 }}>
                No data
              </div>
            )}
          </div>
        )}

        {/* Your position, when you hold it */}
        {pos && (
          <div style={{ ...glass, padding: 14, marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: t.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 10 }}>Your Position</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px 12px' }}>
              {[
                { label: 'Shares', value: pos.shares.toLocaleString(undefined, { maximumFractionDigits: 6 }) },
                { label: 'Value', value: formatCurrency(pos.value) },
                { label: 'Avg Cost', value: pos.avgCost != null ? formatCurrency(pos.avgCost) : '--' },
                { label: 'Today', value: signed(pos.today), color: gainColor(pos.today) },
                { label: 'Total Gain', value: pos.gain != null ? signed(pos.gain) : '--', color: pos.gain != null ? gainColor(pos.gain) : undefined },
                { label: 'Return', value: pos.gainPercent != null ? `${pos.gainPercent >= 0 ? '+' : ''}${pos.gainPercent.toFixed(2)}%` : '--', color: pos.gainPercent != null ? gainColor(pos.gainPercent) : undefined },
                // Your yearly dividend at today's trailing yield.
                ...((d.yield ?? stock?.yield) > 0 ? [{ label: 'Dividend / yr', value: `about ${formatCurrency(pos.value * (d.yield ?? stock.yield) / 100)}` }] : []),
              ].map(s => (
                <div key={s.label}>
                  <div style={{ fontSize: 11, color: t.textTertiary || t.textSecondary, marginBottom: 2 }}>{s.label}</div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: s.color || t.text }}>{s.value}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Stats Grid */}
        <div style={{
          ...glass, padding: 14, marginBottom: 12,
          display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)',
          gap: '10px 12px',
        }}>
          {stats.map(s => (
            <div key={s.label}>
              <div style={{ fontSize: 11, color: t.textTertiary || t.textSecondary, marginBottom: 2 }}>{s.label}</div>
              <div style={{ fontSize: 13, fontWeight: 600, color: t.text }}>{s.value}</div>
            </div>
          ))}
        </div>

        {/* Analysts: consensus and mean price target against today's price */}
        {analysts && price > 0 && (
          <div style={{ ...glass, padding: 14, marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: t.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>Analysts</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: t.text }}>
              {analysts.consensus ? `${analysts.consensus.replace(/\b\w/g, (c) => c.toUpperCase())} · ` : ''}target {formatCurrency(analysts.mean)}
              <span style={{ color: analysts.mean >= price ? '#30D158' : '#FF453A' }}> ({analysts.mean >= price ? '+' : ''}{((analysts.mean / price - 1) * 100).toFixed(1)}%)</span>
            </div>
            <div style={{ fontSize: 12, color: t.textSecondary, marginTop: 2 }}>
              {analysts.count} analysts{analysts.low != null && analysts.high != null ? `, from ${formatCurrency(analysts.low)} to ${formatCurrency(analysts.high)}` : ''}. Their view, not advice.
            </div>
          </div>
        )}

        {/* Insiders: open-market buys and sells by officers and directors, last 90 days */}
        {insiders && (
          <div style={{ ...glass, padding: 14, marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: t.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>Insiders, last 90 days</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: t.text }}>
              <span style={{ color: '#30D158' }}>{insiders.buys} {insiders.buys === 1 ? 'buy' : 'buys'}{insiders.bought ? ` (${compactCurrency(insiders.bought)})` : ''}</span>
              {' · '}
              <span style={{ color: '#FF453A' }}>{insiders.sells} {insiders.sells === 1 ? 'sell' : 'sells'}{insiders.sold ? ` (${compactCurrency(insiders.sold)})` : ''}</span>
            </div>
            {insiders.recent.map((r, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: t.textSecondary, marginTop: 6 }}>
                <span>{r.name}{r.role ? ` · ${r.role}` : ''}</span>
                <span style={{ whiteSpace: 'nowrap' }}>{r.side === 'buy' ? 'Bought' : 'Sold'} {r.value ? compactCurrency(r.value) : `${r.shares} shares`} · {r.date}</span>
              </div>
            ))}
          </div>
        )}

        {/* Who owns it: institutions, insiders and the rest as one bar, then the five biggest holders */}
        {ownership && (
          <div style={{ ...glass, padding: 14, marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: t.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>Who owns it</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: t.text }}>
              Institutions {(ownership.institutions * 100).toFixed(1)}%{ownership.insiders != null ? ` · insiders ${(ownership.insiders * 100).toFixed(1)}%` : ''}
            </div>
            <div style={{ display: 'flex', height: 6, borderRadius: 3, overflow: 'hidden', background: t.border, margin: '8px 0' }} aria-hidden="true">
              <div style={{ width: `${Math.min(ownership.institutions, 1) * 100}%`, background: '#0A84FF' }} />
              <div style={{ width: `${Math.min(ownership.insiders || 0, 1) * 100}%`, background: '#FF9F0A' }} />
            </div>
            {ownership.top.map((o) => (
              <div key={o.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: t.textSecondary, marginTop: 6 }}>
                <span>{o.name}</span>
                <span style={{ whiteSpace: 'nowrap' }}>
                  {o.pct != null ? `${(o.pct * 100).toFixed(2)}%` : ''}
                  {o.change != null && <span style={{ color: o.change >= 0 ? '#30D158' : '#FF453A' }}> {o.change >= 0 ? '+' : ''}{(o.change * 100).toFixed(1)}%</span>}
                </span>
              </div>
            ))}
            {ownership.count != null && <div style={{ fontSize: 11, color: t.textSecondary, marginTop: 8 }}>{ownership.count.toLocaleString()} institutions in the latest filings. Change is since their last quarter.</div>}
          </div>
        )}

        {/* Earnings history: EPS actual against the estimate, last four quarters */}
        {earnings.length > 0 && (() => {
          const top = Math.max(...earnings.flatMap((q) => [q.actual, q.estimate]).map(Math.abs), 0.01);
          return (
            <div style={{ ...glass, padding: 14, marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: t.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 10 }}>Earnings</div>
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${earnings.length}, 1fr)`, gap: 8, alignItems: 'end' }}>
                {earnings.map((q) => {
                  const beat = q.actual >= q.estimate;
                  return (
                    <div key={q.quarter} style={{ textAlign: 'center' }} title={`Actual ${q.actual.toFixed(2)}, estimate ${q.estimate.toFixed(2)}`}>
                      <div style={{ display: 'flex', gap: 3, justifyContent: 'center', alignItems: 'flex-end', height: 56 }}>
                        <div style={{ width: 10, height: `${Math.abs(q.estimate) / top * 100}%`, background: t.textTertiary || t.textSecondary, opacity: 0.4, borderRadius: 2 }} />
                        <div style={{ width: 10, height: `${Math.abs(q.actual) / top * 100}%`, background: beat ? '#30D158' : '#FF453A', borderRadius: 2 }} />
                      </div>
                      <div style={{ fontSize: 11, fontWeight: 600, color: beat ? '#30D158' : '#FF453A', marginTop: 4 }}>
                        {q.surprise != null ? `${beat ? 'Beat' : 'Missed'} ${Math.abs(q.surprise).toFixed(1)}%` : beat ? 'Beat' : 'Missed'}
                      </div>
                      <div style={{ fontSize: 10, color: t.textTertiary || t.textSecondary }}>{q.quarter}</div>
                    </div>
                  );
                })}
              </div>
              <div style={{ fontSize: 10, color: t.textTertiary || t.textSecondary, marginTop: 8 }}>EPS: grey is the estimate, colour is what it reported.</div>
            </div>
          );
        })()}

        {stock?.symbol !== 'SPY' && valuationLine(d.peRatio, marketPE) && (
          <div style={{ fontSize: 13, color: t.textSecondary, margin: '-4px 2px 16px' }}>{valuationLine(d.peRatio, marketPE)}</div>
        )}

        {/* News -- Apple Stocks style */}
        <div ref={newsRef} style={{ marginTop: 4 }}>
          <div style={{
            fontSize: 11, fontWeight: 600, color: t.textSecondary,
            textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 10, paddingLeft: 2,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          }}>
            <span>Related News</span>
            {hoveredDate && displayedNews !== news && (
              <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, color: t.textTertiary }}>
                near {hoveredDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
              </span>
            )}
          </div>
          {newsLoading ? (
            <div style={{ ...glass, padding: '20px 0', color: t.textTertiary, fontSize: 12, textAlign: 'center' }}>
              Loading news...
            </div>
          ) : news.length === 0 ? (
            <div style={{ ...glass, padding: '20px 0', color: t.textTertiary, fontSize: 12, textAlign: 'center' }}>
              No news available
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {displayedNews.slice(0, 6).map((article, i) => {
                const isHero = i === 0 && article.image;
                return (
                  <a
                    key={i}
                    href={article.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'block', textDecoration: 'none', color: 'inherit',
                      borderRadius: 12, overflow: 'hidden',
                      background: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                      border: `1px solid ${t.cardBorder || t.border}`,
                      transition: 'transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)',
                    }}
                    onMouseEnter={e => e.currentTarget.style.transform = 'translateY(-2px)'}
                    onMouseLeave={e => e.currentTarget.style.transform = 'translateY(0)'}
                  >
                    {article.image && (
                      <div style={{ position: 'relative', width: '100%', paddingTop: isHero ? '50%' : '40%', overflow: 'hidden' }}>
                        <img
                          src={article.image}
                          alt=""
                          style={{
                            position: 'absolute', inset: 0, width: '100%', height: '100%',
                            objectFit: 'cover',
                          }}
                          onError={e => { e.target.style.display = 'none'; }}
                        />
                        {article.source && (
                          <div style={{
                            position: 'absolute', top: 8, left: 8,
                            padding: '3px 8px', borderRadius: 6,
                            background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(8px)',
                            fontSize: 10, fontWeight: 600, color: '#fff',
                            textTransform: 'uppercase', letterSpacing: '0.03em',
                          }}>
                            {article.source}
                          </div>
                        )}
                      </div>
                    )}
                    <div style={{ padding: article.image ? '10px 12px 12px' : '12px' }}>
                      {!article.image && article.source && (
                        <div style={{
                          fontSize: 10, fontWeight: 600, color: t.textTertiary,
                          textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: 4,
                        }}>
                          {article.source}
                        </div>
                      )}
                      <div style={{
                        fontSize: isHero ? 15 : 13, fontWeight: 600, color: t.text,
                        lineHeight: 1.35, marginBottom: 6,
                        overflow: 'hidden', textOverflow: 'ellipsis',
                        display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical',
                      }}>
                        {article.title}
                      </div>
                      <div style={{ fontSize: 10, color: t.textTertiary || t.textSecondary }}>
                        {fresh.has(article) && <span style={{ color: '#0071e3', fontWeight: 700 }}>New · </span>}
                        {article.publishedAt ? `${relativeTime(article.publishedAt)} · ${new Date(article.publishedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}
                      </div>
                    </div>
                  </a>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes slideUp {
          from { transform: translateY(100%); }
          to { transform: translateY(0); }
        }
      `}</style>
    </div>
  );
}
