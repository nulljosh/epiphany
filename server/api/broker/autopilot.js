// GET/POST /api/broker/autopilot — premium auto-trading enrollment + trade log.
// GET: settings + recent trades + pro flag (drives the UI lock state).
// POST: enable/disable, set mode + per-trade cap. Premium only. Practice trades
// only for now (owner answer, 2026-12-24): a request for mode 'live' is saved as paper.
// Execution happens in broker/morning-run.js (daily at market open).
import { getKv } from '../_kv.js';
import { getSessionUser, errorResponse } from '../auth-helpers.js';
import { isPro } from '../gates.js';

const MAX_NOTIONAL_CAP = 100000;

export default async function handler(req, res) {
  const session = await getSessionUser(req);
  if (!session) return errorResponse(res, 401, 'Authentication required');

  const kv = await getKv();
  if (!kv) return res.status(503).json({ error: 'Storage unavailable' });

  const key = `autopilot:${session.userId}`;

  if (req.method === 'GET') {
    const [settings, trades, pro] = await Promise.all([
      kv.get(key),
      kv.get(`trades:${session.userId}`),
      isPro(session, req),
    ]);
    const sanitized = settings ? {
      enabled: settings.enabled,
      mode: 'paper', // an older saved 'live' trades on paper too
      maxNotional: settings.maxNotional ?? 1,
      allocation: settings.allocation ?? 10,
      allowCrypto: settings.allowCrypto ?? false,
      allowOvernight: settings.allowOvernight ?? false,
    } : { enabled: false, mode: 'paper', maxNotional: 1, allocation: 10, allowCrypto: false, allowOvernight: false };
    return res.status(200).json({
      ok: true,
      pro,
      settings: sanitized,
      trades: trades || [],
    });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  if (!(await isPro(session, req))) return errorResponse(res, 402, 'Premium required');

  const { enabled, maxNotional, allocation, allowCrypto, allowOvernight } = req.body || {};
  const cap = Number(maxNotional);
  const alloc = Number(allocation);
  const settings = {
    enabled: Boolean(enabled),
    mode: 'paper', // practice only for now: real orders are not allowed from here
    maxNotional: Number.isFinite(cap) && cap > 0 ? Math.min(cap, MAX_NOTIONAL_CAP) : 1,
    allocation: Number.isFinite(alloc) && alloc > 0 && alloc <= 100 ? alloc : 10, // % of portfolio
    allowCrypto: Boolean(allowCrypto),
    allowOvernight: Boolean(allowOvernight),
    email: session.email, // cron has no session; it gates on this
    updatedAt: new Date().toISOString(),
  };
  await kv.set(key, settings);

  const users = (await kv.get('autopilot:users')) || [];
  const next = settings.enabled
    ? [...new Set([...users, session.userId])]
    : users.filter((u) => u !== session.userId);
  await kv.set('autopilot:users', next);

  console.log(`[AUTOPILOT] ${session.userId}: enabled=${settings.enabled} mode=${settings.mode} cap=$${settings.maxNotional}`);
  return res.status(200).json({ ok: true, settings });
}
