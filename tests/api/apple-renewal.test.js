import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map();
vi.mock('../../server/api/_kv.js', () => ({
  getKv: async () => ({ get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } }),
}));
const { isProByEmail } = await import('../../server/api/gates.js');
const jws = (p) => `x.${Buffer.from(JSON.stringify(p)).toString('base64url')}.x`;
const HOUR = 3600e3, key = 'user:a@x.test', ago = (h) => new Date(Date.now() - h * HOUR).toISOString();
const pro = () => isProByEmail('a@x.test');

describe('App Store Pro between Apple checks', () => {
  let apple;
  beforeEach(async () => {
    store.clear();
    const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
    vi.stubEnv('ASC_KEY_ID', 'K'); vi.stubEnv('ASC_ISSUER_ID', 'I'); vi.stubEnv('ADMIN_EMAILS', ''); vi.stubEnv('EPIPHANY_REQUIRE_PRO', 'true');
    vi.stubEnv('ASC_PRIVATE_KEY', Buffer.from(await crypto.subtle.exportKey('pkcs8', privateKey)).toString('base64'));
    apple = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [{ lastTransactions: [{ originalTransactionId: '7', status: apple.says, signedTransactionInfo: jws({ expiresDate: apple.expires }) }] }] }) }));
    apple.expires = Date.now() - HOUR / 2;
    vi.stubGlobal('fetch', apple);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store.set(key, { appleOriginalTransactionId: '7', appleExpiresAt: ago(0.5), appleStatus: 1, appleCheckedAt: ago(0.7) });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("stays on through Apple's grace period, not just at the moment of the check", async () => {
    apple.says = 4;
    expect([await pro(), await pro(), await pro()]).toEqual([true, true, true]);
    expect(apple).toHaveBeenCalledTimes(1);
  });

  it('ends when Apple says expired, and stays ended', async () => {
    apple.says = 2;
    expect([await pro(), await pro()]).toEqual([false, false]);
    expect(apple).toHaveBeenCalledTimes(1);
  });

  it("an Apple outage doesn't cost a paying customer Pro, but doesn't last for ever", async () => {
    apple.mockResolvedValue({ ok: false, status: 500 });
    expect(await pro()).toBe(true);
    store.set(key, { ...store.get(key), appleExpiresAt: ago(24 * 4), appleCheckedAt: ago(24 * 5) });
    expect(await pro()).toBe(false);
  });

  it('keeps a change made to the account while Apple was answering', async () => {
    apple.says = 1; apple.expires = Date.now() + 24 * HOUR;
    apple.mockImplementationOnce(async () => {
      store.set(key, { ...store.get(key), name: 'Changed meanwhile' });
      return { ok: true, status: 200, json: async () => ({ data: [{ lastTransactions: [{ originalTransactionId: '7', status: 1, signedTransactionInfo: jws({ expiresDate: apple.expires }) }] }] }) };
    });
    expect(await pro()).toBe(true);
    expect(store.get(key)).toMatchObject({ name: 'Changed meanwhile', appleStatus: 1 });
  });
});
