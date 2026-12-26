import { getKv } from './_kv.js';

// Matches SESSION_TTL in auth.js.
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  return header.split(';').reduce((cookies, pair) => {
    const [key, ...rest] = pair.trim().split('=');
    if (key) cookies[key] = rest.join('=');
    return cookies;
  }, {});
}

export async function getSessionUser(req) {
  const cookies = parseCookies(req);
  const token = cookies.epiphany_session;
  if (!token) return null;
  const kv = await getKv();
  if (!kv) return null;
  const session = await kv.get(`session:${token}`);
  if (!session) return null;
  if (session.expiresAt && Date.now() > session.expiresAt) {
    await kv?.del(`session:${token}`);
    return null;
  }
  // A password change or reset ends older sessions; a re-registered address is a different account.
  const user = session.email ? await kv.get(`user:${session.email.toLowerCase()}`) : null;
  if (user) {
    const issuedAt = session.expiresAt - SESSION_TTL_MS;
    const stale = user.sessionsValidAfter && issuedAt < user.sessionsValidAfter;
    if (stale || (user.id && session.userId && user.id !== session.userId)) {
      await kv.del(`session:${token}`);
      return null;
    }
  }
  return session;
}

export function errorResponse(res, status, message) {
  return res.status(status).json({ error: message });
}
