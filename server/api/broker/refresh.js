// Scheduled sync of every linked brokerage and bank, so a deposit shows up without an app open.
// Read only, never places orders. Reads what SnapTrade already has, which is free; it never buys a refresh.
// ponytail: one user after another inside one cron invocation; batch across ticks if the
// Workers subrequest cap starts to bite.
import { getKv } from '../_kv.js';
import { verifyCronSecret } from '../_shared-secret.js';
import { SnapTradeAdapter } from '../../../src/utils/brokers/snaptrade.js';
import { refreshBank } from '../bank.js';
import { pullSnapshot } from './sync.js';

export default async function handler(req, res) {
  const auth = verifyCronSecret(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  const kv = await getKv();
  if (!kv) return res.status(503).json({ error: 'Storage unavailable' });

  let brokers = 0;
  if (SnapTradeAdapter.isConfigured()) {
    for (const key of (await kv.keys('snaptrade:user:*')) || []) {
      const userId = key.slice('snaptrade:user:'.length);
      try {
        const secret = await kv.get(key);
        if (!secret?.userSecret) continue;
        const adapter = new SnapTradeAdapter({ userId });
        adapter.userSecret = secret.userSecret;
        // Nothing linked: leave the last snapshot alone.
        if (!(await adapter.listAccounts())?.length) continue;
        await pullSnapshot(adapter, kv, userId);
        brokers += 1;
      } catch (err) {
        console.warn(`[BROKER/REFRESH] ${userId} failed:`, err?.message || err);
      }
    }
  }

  // refreshBank only calls Plaid when a record is due, and never throws on a Plaid failure.
  let banks = 0;
  for (const key of (await kv.keys('bank:*')) || []) {
    if (key.startsWith('bank:lock:')) continue;
    await refreshBank(kv, key.slice('bank:'.length));
    banks += 1;
  }

  return res.status(200).json({ brokers, banks });
}
