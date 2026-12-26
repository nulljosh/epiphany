import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../server/api/_email.js', () => ({ sendEmail: vi.fn(async () => ({})) }));

let handler;
beforeAll(async () => {
  process.env.EPIPHANY_LOCAL_KV = '1';
  process.env.GOOGLE_CLIENT_ID = 'cid';
  process.env.GITHUB_CLIENT_ID = 'gh';
  handler = (await import('../../server/api/auth.js')).default;
});

async function call(method, query, body, cookie = '') {
  const out = { status: 200, headers: {}, body: null };
  const res = {
    setHeader: (k, v) => { out.headers[k] = v; },
    getHeader: (k) => out.headers[k],
    status(c) { out.status = c; return res; },
    json(b) { out.body = b; return res; },
    writeHead(c, h = {}) { out.status = c; Object.assign(out.headers, h); return res; },
    end() { return res; },
  };
  await handler({ method, query, body, headers: { cookie }, socket: {} }, res);
  return out;
}
const sessionOf = (out) => [].concat(out.headers['Set-Cookie']).find((c) => c.startsWith('epiphany_session=')).split(';')[0];

describe('pre-registered account', () => {
  it('loses the squatter when the owner signs in with Google', async () => {
    const creds = { email: 'owner@example.com', password: 'squatter-password' };
    const squatter = sessionOf(await call('POST', { action: 'register' }, creds));
    await new Promise((r) => setTimeout(r, 5));

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ aud: 'cid', iss: 'accounts.google.com', nonce: 'n', email: creds.email, email_verified: 'true', sub: '1' }) })));
    const owner = sessionOf(await call('POST', { action: 'google-callback' }, { id_token: 't' }, '__Host-epiphany_gnonce=n'));
    vi.unstubAllGlobals();

    expect((await call('GET', { action: 'me' }, undefined, squatter)).body.authenticated).toBe(false);
    expect((await call('GET', { action: 'me' }, undefined, owner)).body.authenticated).toBe(true);
    expect((await call('POST', { action: 'login' }, creds)).status).toBe(401);
  });

  it('refuses a GitHub callback this browser did not start', async () => {
    const out = await call('GET', { action: 'github-callback', code: 'x', state: 'abc' });
    expect(out.headers.Location).toContain('auth_error=github_denied');
  });
});
