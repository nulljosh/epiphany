import { useState, useEffect, useRef, useCallback } from 'react';
import { ASSETS, SYMS } from '../utils/simAssets';
import { useElapsedTime } from './useElapsedTime';
import { useRunHistory } from './useRunHistory';
import { useTradeShortcuts } from './useTradeShortcuts';
import { usePredictionMarketTrading } from './usePredictionMarketTrading';

// The paper-trading simulator: state, price ticks, entries/exits and its keyboard shortcuts.
export function useTradingSimulator({ stocks, markets, textColor }) {
  // Fibonacci levels from $1 to $10T
  const FIB_LEVELS = [
    1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000,
    10000, 20000, 50000, 100000, 200000, 500000, 1000000,
    2000000, 5000000, 10000000, 20000000, 50000000,
    100000000, 200000000, 500000000, 1000000000,
    // $1B to $10T
    2000000000, 5000000000, 10000000000, 20000000000, 50000000000,
    100000000000, 200000000000, 500000000000, 1000000000000,
    2000000000000, 5000000000000, 10000000000000
  ];

  // Trading Simulator State
  const [balance, setBalance] = useState(1);
  const [position, setPosition] = useState(null);
  const [prices, setPrices] = useState(() => Object.fromEntries(SYMS.map(s => [s, [ASSETS[s].price]])));
  const [trades, setTrades] = useState([]);
  const [running, setRunning] = useState(false);
  const [tick, setTick] = useState(0);
  const [lastTraded, setLastTraded] = useState(null);
  const [perfMode, setPerfMode] = useState(true);
  const targetTrillion = true;
  const trends = useRef(Object.fromEntries(SYMS.map(s => [s, 0])));
  const [tradeStats, setTradeStats] = useState({ wins: {}, losses: {} });
  const cooldownSyms = useRef({});  // sym -> tick when cooldown expires
  const [apiCostPerDay] = useState(2.89);

  // Broker state
  const DEFAULT_BROKER_CONFIG = { broker: 'ctrader', clientId: '', clientSecret: '', refreshToken: '', accountId: '', webhookUrl: '', accessToken: '' };
  const [brokerConfig, setBrokerConfig] = useState(() => {
    try { return JSON.parse(localStorage.getItem('epiphany_broker_config')) || DEFAULT_BROKER_CONFIG; }
    catch { return DEFAULT_BROKER_CONFIG; }
  });
  const [brokerConnected, setBrokerConnected] = useState(false);
  const [signalLog, setSignalLog] = useState([]);
  const [autoSend, setAutoSend] = useState(() => {
    try { return JSON.parse(localStorage.getItem('epiphany_broker_autosend')) || false; }
    catch { return false; }
  });
  const brokerRef = useRef(null);

  // Milestone state management
  const [currentMilestone, setCurrentMilestone] = useState(1e9); // Start at $1B
  const [nextMilestone, setNextMilestone] = useState(null);

  // Animation refs for smooth 60fps rendering
  const animationRef = useRef(null);
  const lastFrameTime = useRef(0);
  const pricesRef = useRef(prices);
  const tickRef = useRef(0);
  const liveStocksRef = useRef({});

  const { elapsedTime, resetElapsedTime } = useElapsedTime(running);
  const { runStats } = useRunHistory({ running, balance, tick, trades, elapsedTime, targetTrillion });
  const { pmExits, lastPmBetRef, resetPM } = usePredictionMarketTrading({ markets, running, balance, setBalance, setTrades });

  // Sync live stock prices into ref for simulator access
  useEffect(() => {
    if (stocks) liveStocksRef.current = stocks;
  }, [stocks]);

  // Trading Simulator Logic - requestAnimationFrame for smooth 60fps
  useEffect(() => {
    const target = targetTrillion ? 1000000000000 : 1000000000;
    if (!running || balance <= 0.5 || balance >= target) return;

    // Sync ref with current state on start
    pricesRef.current = prices;
    tickRef.current = tick;
    lastFrameTime.current = performance.now();

    // Simulation ticks per visual frame (higher = faster simulation)
    const ticksPerFrame = perfMode ? 50 : 100;

    const animate = (currentTime) => {
      // Run multiple simulation ticks per frame for speed
      for (let t = 0; t < ticksPerFrame; t++) {
        const next = {};
        SYMS.forEach(sym => {
          try {
            if (Math.random() < 0.05) trends.current[sym] = (Math.random() - 0.45) * 0.006;
            const drift = 0.0001;
            const move = drift + trends.current[sym] + (Math.random() - 0.5) * 0.008;
            const prev = pricesRef.current[sym];
            const last = prev[prev.length - 1];
            // Use live Yahoo Finance price as base when available, fallback to static
            const liveStock = liveStocksRef.current[sym];
            const base = (liveStock && typeof liveStock.price === 'number') ? liveStock.price : ASSETS[sym].price;

            if (typeof last !== 'number' || isNaN(last)) {
              next[sym] = [base];
              return;
            }

            const newPrice = Math.max(base * 0.7, Math.min(base * 1.5, last * (1 + move)));
            const priceHistory = prev.length >= 30 ? prev.slice(-29) : prev;
            next[sym] = [...priceHistory, newPrice];
          } catch (err) {
            next[sym] = pricesRef.current[sym] || [ASSETS[sym].price];
          }
        });
        pricesRef.current = next;
        tickRef.current += 1;
      }

      // Batch state update once per frame for React rendering
      setPrices(pricesRef.current);
      setTick(tickRef.current);
      lastFrameTime.current = currentTime;

      animationRef.current = requestAnimationFrame(animate);
    };

    animationRef.current = requestAnimationFrame(animate);

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [running, balance, perfMode, targetTrillion]);

  useEffect(() => {
    if (!position || !running) return;

    const p = prices[position.sym];
    if (!p || p.length === 0) return;

    const current = p[p.length - 1];
    const pnl = (current - position.entry) * position.size;
    const pnlPct = (current - position.entry) / position.entry;

    if (current <= position.stop) {
      setBalance(b => Math.max(0.5, b + pnl));
      setTrades(t => {
        const updated = [...t, { type: 'STOP', sym: position.sym, pnl: pnl.toFixed(2) }];
        return updated.length > 100 ? updated.slice(-100) : updated;
      });
      setTradeStats(s => ({ ...s, losses: { ...s.losses, [position.sym]: (s.losses[position.sym] || 0) + pnl } }));
      // Cooldown: avoid re-entering same symbol for 50 ticks after stop-loss
      cooldownSyms.current[position.sym] = tickRef.current + 50;
      setPosition(null);
      return;
    }

    if (current >= position.target) {
      const newBalance = balance + pnl;

      // Don't cap balance anymore - let it run past milestones
      setBalance(newBalance);
      setTrades(t => {
        const updated = [...t, { type: 'WIN', sym: position.sym, pnl: pnl.toFixed(2) }];
        return updated.length > 100 ? updated.slice(-100) : updated;
      });
      setTradeStats(s => ({ ...s, wins: { ...s.wins, [position.sym]: (s.wins[position.sym] || 0) + pnl } }));
      setPosition(null);

      // Update milestone tracker as balance grows
      if (newBalance >= currentMilestone) {
        const nextMile = FIB_LEVELS.find(level => level > newBalance);
        if (nextMile) setCurrentMilestone(nextMile);
      }
      return;
    }

    if (pnlPct > 0.02) {
      setPosition(pos => ({ ...pos, stop: Math.max(pos.stop, current * 0.97) }));
    }
  }, [tick]);

  useEffect(() => {
    // Stop opening new positions if paused at milestone
    if (!running || position || balance <= 0.5) return;

    // Update next milestone tracker
    const nextMile = FIB_LEVELS.find(level => level > balance);
    if (nextMile && nextMile !== nextMilestone) {
      setNextMilestone(nextMile);
    }

    let best = null;
    SYMS.forEach(sym => {
      if (sym === lastTraded) return;
      // Skip symbols in cooldown after stop-loss
      if (cooldownSyms.current[sym] && tickRef.current < cooldownSyms.current[sym]) return;

      const p = prices[sym];
      if (p.length < 10) return;

      const current = p[p.length - 1];

      const sizePercent = balance < 2 ? 0.70 : balance < 5 ? 0.50 : balance < 10 ? 0.30 : 0.15;
      const positionSize = balance * sizePercent;

      // Allow fractional shares at low balance - skip minShares check entirely at <$2
      // At higher balance, require at least 0.01 shares (prevent dust trades)
      if (balance >= 2 && positionSize / current < 0.01) return;

      // Volatility filter: skip assets with erratic price movement
      const recent = p.slice(-10);
      const avg = recent.reduce((a, b) => a + b, 0) / 10;
      const variance = recent.reduce((a, b) => a + Math.pow((b - avg) / avg, 2), 0) / 10;
      const stddev = Math.sqrt(variance);
      // Skip if stddev > 2.5% (extremely choppy) - relaxed to keep more candidates
      if (stddev > 0.025) return;

      const strength = (current - avg) / avg;

      const minStrength = balance < 2 ? 0.008 : balance < 10 ? 0.009 : balance < 100 ? 0.010 : 0.012;

      // Trend consistency: require at least 7/10 recent bars above their local avg
      // This filters false breakouts and spikes that reverse immediately
      const risingBars = recent.filter((price, i) => {
        if (i === 0) return false;
        return price > recent[i - 1];
      }).length;
      if (risingBars < 5) return; // Need at least 5 up-bars in last 10

      // Dual MA confirmation: current must also be above 20-bar avg (if available)
      if (p.length >= 20) {
        const longAvg = p.slice(-20).reduce((a, b) => a + b, 0) / 20;
        if (current <= longAvg) return; // Short-term momentum must align with longer trend
      }

      // Momentum continuity: previous bar must also show positive strength (no spike entries)
      const prevStrength = (p[p.length - 2] - avg) / avg;
      if (prevStrength <= 0) return;

      if (strength > minStrength && (!best || strength > best.strength)) {
        best = { sym, price: current, strength };
      }
    });

    if (best) {
      // Aggressive reduction at high balances to protect gains
      // With shares-based sizing, PnL scales correctly - can stay aggressive
      // $1T mode: Hyper-aggressive at fibonacci milestones beyond $1B
      let sizePercent;
      if (targetTrillion && balance >= 1e9) {
        // Fibonacci scaling for $1B → $10T journey
        if (balance >= 5e12) sizePercent = 0.35; // $5T+
        else if (balance >= 2e12) sizePercent = 0.38; // $2T-$5T
        else if (balance >= 1e12) sizePercent = 0.40; // $1T-$2T
        else if (balance >= 500e9) sizePercent = 0.45; // $500B-$1T: aggressive final push
        else if (balance >= 200e9) sizePercent = 0.40; // $200B+
        else if (balance >= 100e9) sizePercent = 0.38; // $100B+
        else if (balance >= 50e9) sizePercent = 0.35; // $50B+
        else if (balance >= 20e9) sizePercent = 0.33; // $20B+
        else if (balance >= 10e9) sizePercent = 0.32; // $10B+
        else if (balance >= 5e9) sizePercent = 0.30; // $5B+
        else if (balance >= 2e9) sizePercent = 0.28; // $2B+
        else sizePercent = 0.25; // $1B-$2B: cautious start
      } else {
        // Standard scaling for $1B target or <$1B with $1T enabled
        sizePercent = balance < 100 ? 0.80 :
                      balance < 10000 ? 0.65 :
                      balance < 1000000 ? 0.50 :
                      balance < 100000000 ? 0.35 :
                      0.25;
      }

      // More careful near milestones (reduce position size, tighter stop loss)
      let distanceToMilestone = 1;
      let nearMilestone = false;
      if (nextMilestone && nextMilestone >= 1e9) {
        distanceToMilestone = (nextMilestone - balance) / nextMilestone;
        nearMilestone = distanceToMilestone < 0.05; // Within 5% of milestone
        if (nearMilestone) {
          sizePercent *= 0.7; // 30% reduction
        }
      }

      const size = balance * sizePercent;

      // Convert dollars to shares (fixes PnL scaling across price ranges)
      const shares = size / best.price;

      // Minimum position check
      if (shares < 0.0000001) return;

      // Safety check: don't open position if win would exceed target
      const target = targetTrillion ? 1000000000000 : 1000000000;
      const maxWin = shares * best.price * 0.05; // 5% max gain in dollars
      if (balance + maxWin > target * 1.1) {
        const safeShares = (target - balance) / (best.price * 0.05) * 0.8;
        if (safeShares < shares * 0.5) return;
      }

      // Scale take-profit higher at fibonacci milestones for $1T mode
      let takeProfitMultiplier = 1.05; // Default 5%
      if (targetTrillion && balance >= 1e9) {
        if (balance >= 100e9) takeProfitMultiplier = 1.08; // $100B+: 8% TP
        else if (balance >= 10e9) takeProfitMultiplier = 1.07; // $10B+: 7% TP
        else if (balance >= 5e9) takeProfitMultiplier = 1.06; // $5B+: 6% TP
        else takeProfitMultiplier = 1.055; // $1B-$5B: 5.5% TP
      }

      try {
        // Tighter stop loss near milestones
        const stopLossPercent = nearMilestone ? 0.985 : 0.983; // 1.5% vs 1.7%

        const newPos = {
          sym: best.sym,
          entry: best.price,
          size: shares, // NOW IN SHARES, not dollars
          stop: best.price * stopLossPercent,
          target: best.price * takeProfitMultiplier,
        };
        setPosition(newPos);
        setLastTraded(best.sym);
        setTrades(t => {
          const updated = [...t, { type: 'BUY', sym: best.sym, price: best.price.toFixed(2) }];
          return updated.length > 100 ? updated.slice(-100) : updated;
        });

        // Emit broker signal
        const signal = { action: 'buy', sym: best.sym, entry: best.price, stop: newPos.stop, target: newPos.target, size: shares, ts: Date.now(), sent: false };
        setSignalLog(prev => [...prev.slice(-49), signal]);
        if (autoSend && brokerRef.current?.connected) {
          brokerRef.current.placeOrder(signal).then(() => {
            setSignalLog(prev => prev.map(s => s.ts === signal.ts ? { ...s, sent: true } : s));
          }).catch(err => console.warn('[BROKER] signal send failed:', err.message));
        }
      } catch (err) {
        console.error('Position creation failed:', err);
      }
    }
  }, [tick, running, position, balance, lastTraded, prices]);

  // Get best available price for a symbol (live > static fallback)
  const getLivePrice = useCallback((sym) => {
    const live = liveStocksRef.current[sym];
    return (live && typeof live.price === 'number') ? live.price : ASSETS[sym].price;
  }, []);

  const reset = useCallback(() => {
    setBalance(1);
    setPosition(null);
    setPrices(Object.fromEntries(SYMS.map(s => [s, [getLivePrice(s)]])));
    setTrades([]);
    setRunning(false);
    setTick(0);
    setLastTraded(null);
    setTradeStats({ wins: {}, losses: {} });
    resetElapsedTime();
    resetPM();
    setCurrentMilestone(1e9);
    setNextMilestone(null);
    trends.current = Object.fromEntries(SYMS.map(s => [s, 0]));
    cooldownSyms.current = {};
  }, []);

  const pnl = balance - 1;
  const currentPrice = position ? prices[position.sym][prices[position.sym].length - 1] : 0;
  const unrealized = position ? (currentPrice - position.entry) * position.size : 0;
  const equity = balance + unrealized;
  const busted = balance <= 0.5;
  const target = targetTrillion ? 1000000000000 : 1000000000;
  const won = balance >= target;
  const runway = balance / apiCostPerDay;

  // Calculate biggest winner/loser
  const biggestWinner = Object.entries(tradeStats.wins).sort((a, b) => b[1] - a[1])[0];
  const biggestLoser = Object.entries(tradeStats.losses).sort((a, b) => a[1] - b[1])[0];
  const exits = trades.filter(t => t.pnl);
  const wins = exits.filter(t => parseFloat(t.pnl) > 0);
  const winRate = exits.length ? (wins.length / exits.length * 100) : 0;

  const formatNumber = (num) => {
    if (num >= 1e12) return `$${(num / 1e12).toFixed(2)}T`;
    if (num >= 1e9) return `$${(num / 1e9).toFixed(2)}B`;
    if (num >= 1e6) return `$${(num / 1e6).toFixed(2)}M`;
    if (num >= 1e3) return `$${(num / 1e3).toFixed(2)}K`;
    return `$${num.toFixed(2)}`;
  };

  const formatTime = (ms) => {
    const secs = Math.floor(ms / 1000);
    const mins = Math.floor(secs / 60);
    const hours = Math.floor(mins / 60);
    if (hours > 0) return `${hours}h ${mins % 60}m`;
    if (mins > 0) return `${mins}m ${secs % 60}s`;
    return `${secs}s`;
  };

  useTradeShortcuts({ busted, won, reset, setRunning });

  const simData = running || tick > 0 ? {
    equity: formatNumber(equity),
    pnl: `${pnl >= 0 ? '+' : ''}${formatNumber(Math.abs(pnl))}`,
    pnlPositive: pnl >= 0,
    winRate: `${winRate.toFixed(0)}%`,
    trades: `${exits.length}`,
    runtime: formatTime(elapsedTime),
    allTime: runStats?.bestTime ? formatTime(runStats.bestTime) : null,
    position: position ? {
      sym: position.sym,
      color: ASSETS[position.sym]?.color || textColor,
      entry: position.entry.toFixed(2),
      unrealized: `${unrealized >= 0 ? '+' : ''}${formatNumber(Math.abs(unrealized))}`,
    } : null,
  } : null;

  return { simData, running, trades, pmExits, lastPmBetRef };
}
