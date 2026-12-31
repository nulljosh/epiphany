import { getKv } from './_kv.js';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { parseCookies, getSessionUser, errorResponse } from './auth-helpers.js';
import { sparkRequest, sparkConfigured } from './spark.js';
import { verifyAppleIdentityToken } from './_apple-jwt.js';
import { sendEmail } from './_email.js';
import { effectiveTier, isProByEmail } from './gates.js';
import { checkRateLimit } from './_ratelimit.js';
import { forgetBank } from './bank.js';
import { cancelSubscriptions } from './_stripe-sub.js';
import { SnapTradeAdapter } from '../../src/utils/brokers/snaptrade.js';

const RATE_LIMIT_WINDOW = 5 * 60 * 1000; // 5 minutes
const RATE_LIMIT_MAX = 15;

// Every action that guesses at a credential, mints a token, or answers "does this
// account exist". Throttled together at the dispatcher rather than one guard per
// branch -- login was the only one covered before, so register and lookup were a free
// account-enumeration oracle and forgot-password was an unmetered mail cannon.
// ponytail: shared counter per IP across all of these, not per action. An attacker
// working several actions at once burns one budget, which is the behaviour we want;
// split it per action only if a legitimate flow starts tripping it.
const THROTTLED_ACTIONS = new Set([
  'login',
  'register',
  'lookup',
  'signin-apple',
  'verify-email',
  'forgot-password',
  'reset-password',
  'change-password',
  'change-email',
]);

const SESSION_TTL = 30 * 24 * 60 * 60; // 30 days

// Bundle IDs / Services IDs permitted to request an Apple identity token for this app.
const APPLE_AUDIENCES = (process.env.APPLE_AUDIENCES || 'com.heyitsmejosh.epiphany')
  .split(',')
  .map((a) => a.trim())
  .filter(Boolean);
const VERIFY_TTL = 24 * 60 * 60; // 24 hours
const RESET_TTL = 60 * 60; // 1 hour
const DEFAULT_BASE_URL = 'https://epiphany.jaybulb.com';

// Email validation: simplified RFC 5322, minus characters that only show up in injection attempts
const EMAIL_REGEX = /^[^\s@<>"'`,;()\[\]\\]+@[^\s@<>"'`,;()\[\]\\]+\.[^\s@<>"'`,;()\[\]\\]+$/;

function isValidEmail(email) {
  return EMAIL_REGEX.test(email) && email.length <= 254;
}

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function setSessionCookie(res, token, extra = []) {
  const secure = process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', [
    `epiphany_session=${token}; HttpOnly; Path=/; Max-Age=${SESSION_TTL}; SameSite=Lax${secure ? '; Secure' : ''}`,
    ...extra,
  ]);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', [
    'epiphany_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax',
  ]);
}

function getBaseUrl() {
  return process.env.SITE_URL || DEFAULT_BASE_URL;
}

// Accounts with no avatar get a Greek-god bust, the same one per email every time
// (Talli does the same). Absolute so the native apps can load it; avatarUpdatedAt 1
// gives their disk cache a stable key.
const GLYPH_FILES = ['aphrodite', 'ares', 'artemis', 'athena', 'demeter', 'dionysus', 'hera', 'hermes', 'zeus'];
export function defaultAvatarUrl(email) {
  let h = 2166136261;
  for (const ch of String(email || '')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return `https://epiphany.jaybulb.com/avatars/gods/${GLYPH_FILES[h % GLYPH_FILES.length]}-${Math.floor(h / GLYPH_FILES.length) % 12}.jpg`;
}

function publicUser(user) {
  return {
    id: user?.id,
    email: user?.email,
    name: user?.name || user?.fullName || null,
    verified: user?.verified ?? false,
    tier: effectiveTier(user?.email, user?.tier),
    // The purchase handler stores it snake_case; read both so a paid account shows as paid on any device.
    stripeCustomerId: user?.stripeCustomerId || user?.stripe_customer_id || null,
    watchlist: user?.watchlist || null,
    avatarUrl: user?.avatarUrl || defaultAvatarUrl(user?.email),
    avatarUpdatedAt: user?.avatarUrl ? (user?.avatarUpdatedAt || null) : 1,
    readOnlyApiEnabled: user?.readOnlyApiEnabled ?? false,
    readOnlyApiKey: user?.readOnlyApiEnabled ? (user?.readOnlyApiKey || null) : null,
  };
}

async function requireAuthenticatedUser(req, kv) {
  const session = await getSessionUser(req);
  if (!session) return { session: null, user: null };
  const user = await kv.get(`user:${session.email}`);
  return { session, user };
}

async function updateCurrentSession(req, kv, updater) {
  const cookies = parseCookies(req);
  const token = cookies.epiphany_session;
  if (!token) return;
  const sessionKey = `session:${token}`;
  const current = await kv.get(sessionKey);
  if (!current) return;
  const next = updater(current) || current;
  await kv.set(sessionKey, next, { ex: SESSION_TTL });
}

async function migrateAccountEmail(oldEmail, newEmail) {
  if (!sparkConfigured()) return;

  await Promise.all([
    sparkRequest(`watchlists?user_email=eq.${encodeURIComponent(oldEmail)}`, {
      method: 'PATCH',
      body: { user_email: newEmail },
    }),
    sparkRequest(`alerts?user_email=eq.${encodeURIComponent(oldEmail)}`, {
      method: 'PATCH',
      body: { user_email: newEmail },
    }),
    sparkRequest(`portfolio_history?user_email=eq.${encodeURIComponent(oldEmail)}`, {
      method: 'PATCH',
      body: { user_email: newEmail },
    }),
  ]);
}

async function deleteAccountData(email) {
  if (!sparkConfigured()) return;

  await Promise.all([
    sparkRequest(`watchlists?user_email=eq.${encodeURIComponent(email)}`, { method: 'DELETE' }),
    sparkRequest(`alerts?user_email=eq.${encodeURIComponent(email)}`, { method: 'DELETE' }),
    sparkRequest(`portfolio_history?user_email=eq.${encodeURIComponent(email)}`, { method: 'DELETE' }),
  ]);
}

// OAuth providers answer an outage with an HTML error page, and .json() on that threw
// inside the callback's try -- every failure collapsed into one nameless
// `_callback_error` redirect. Returning {} instead lets the existing
// `if (!access_token)` / `if (!user.email)` checks fire as intended, and logs which
// provider and status actually broke.
// ponytail: no retry, no backoff. The user is standing at a redirect; they can click
// sign-in again faster than any retry we could hide here.
async function providerJson(response, label) {
  if (!response.ok) {
    // Provider error codes (invalid_client, invalid_grant, redirect_uri_mismatch) name the fix; they carry no secrets.
    const body = await response.json().catch(() => ({}));
    console.error(`[oauth] ${label} responded ${response.status} ${body.error || ''} ${body.error_description || ''}`.trim());
    return {};
  }
  try {
    return await response.json();
  } catch {
    console.error(`[oauth] ${label} returned a non-JSON body`);
    return {};
  }
}

// __Host- makes the browser insist on Secure, Path=/ and this exact host, so no other subdomain can set it.
const GOOGLE_NONCE = '__Host-epiphany_gnonce';
const GITHUB_STATE = '__Host-epiphany_ghstate';
const TWITTER_STATE = '__Host-epiphany_xstate';

// A provider or a reset link just proved who owns this address. If nobody had before, whoever made the
// account may be someone else, so their password, sessions and API key all go.
async function claimAccount(user, kv) {
  if (user.verified) return;
  user.verified = true;
  user.passwordHash = null;
  user.sessionsValidAfter = Date.now();
  if (user.readOnlyApiKey) await kv.del(`readonly_api:${user.readOnlyApiKey}`);
  user.readOnlyApiKey = null;
  user.readOnlyApiEnabled = false;
}

// Provider keys hold a copy of the account from sign-in time; the user: record is the truth.
async function linkedUser(kv, key) {
  const copy = await kv.get(key);
  if (!copy?.email) return null;
  const current = await kv.get(`user:${copy.email.toLowerCase()}`);
  return current && current.id === copy.id ? current : null;
}

export default async function handler(req, res) {
  try {
    const kv = await getKv();
    if (!kv) {
      return errorResponse(res, 503, 'Database connection unavailable');
    }
    const { action } = req.query;

    if (THROTTLED_ACTIONS.has(action)) {
      const ok = await checkRateLimit(req, {
        prefix: 'ratelimit',
        window: RATE_LIMIT_WINDOW,
        max: RATE_LIMIT_MAX,
      });
      if (!ok) return errorResponse(res, 429, 'Too many attempts. Try again in a few minutes.');
    }

  // GET: GitHub OAuth redirect
  if (req.method === 'GET' && action === 'github') {
    const clientId = process.env.GITHUB_CLIENT_ID;
    if (!clientId) return errorResponse(res, 501, 'GitHub OAuth not configured');
    const base = getBaseUrl();
    const params = new URLSearchParams({ client_id: clientId, scope: 'user:email', redirect_uri: `${base}/api/auth?action=github-callback` });
    const state = generateToken();
    params.set('state', state);
    res.setHeader('Set-Cookie', [`${GITHUB_STATE}=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`]);
    res.writeHead(302, { Location: `https://github.com/login/oauth/authorize?${params}` });
    return res.end();
  }

  // GET: GitHub OAuth callback
  if (req.method === 'GET' && action === 'github-callback') {
    const { code, error: ghError } = req.query;
    const base = getBaseUrl();
    const expected = parseCookies(req)[GITHUB_STATE];
    if (ghError || !code || !expected || req.query.state !== expected) { res.writeHead(302, { Location: `${base}/?auth_error=github_denied` }); return res.end(); }
    if (!process.env.GITHUB_CLIENT_ID || !process.env.GITHUB_CLIENT_SECRET) {
      res.writeHead(302, { Location: `${base}/?auth_error=github_config` }); return res.end();
    }
    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: process.env.GITHUB_CLIENT_ID, client_secret: process.env.GITHUB_CLIENT_SECRET, code }),
      });
      const { access_token } = await providerJson(tokenRes, 'github/token');
      if (!access_token) { res.writeHead(302, { Location: `${base}/?auth_error=github_token` }); return res.end(); }

      const [ghUserRes, ghEmailRes] = await Promise.all([
        fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${access_token}`, 'User-Agent': 'Epiphany' } }),
        fetch('https://api.github.com/user/emails', { headers: { Authorization: `Bearer ${access_token}`, 'User-Agent': 'Epiphany' } }),
      ]);
      const ghUser = await providerJson(ghUserRes, 'github/user');
      const ghEmails = await providerJson(ghEmailRes, 'github/emails');
      const primaryEmail = (Array.isArray(ghEmails) ? ghEmails.find(e => e.primary && e.verified) : null)?.email || ghUser.email;
      if (!primaryEmail) { res.writeHead(302, { Location: `${base}/?auth_error=github_email` }); return res.end(); }

      const githubId = String(ghUser.id);
      const normalizedEmail = primaryEmail.toLowerCase();

      let user = await linkedUser(kv, `github:${githubId}`);
      if (!user) {
        user = await kv.get(`user:${normalizedEmail}`);
        if (user) {
          await claimAccount(user, kv);
          user.githubId = githubId;
          user.avatarUrl = user.avatarUrl || ghUser.avatar_url || null;
          await kv.set(`user:${normalizedEmail}`, user);
          await kv.set(`github:${githubId}`, user);
        }
      }
      if (!user) {
        const id = crypto.randomUUID();
        user = { id, email: normalizedEmail, passwordHash: null, verified: true, tier: 'free', githubId, avatarUrl: ghUser.avatar_url || null, name: ghUser.name || ghUser.login || null, createdAt: new Date().toISOString() };
        await kv.set(`user:${normalizedEmail}`, user);
        await kv.set(`github:${githubId}`, user);
      }

      const sessionToken = generateToken();
      await kv.set(`session:${sessionToken}`, { userId: user.id, email: user.email, tier: user.tier || 'free', expiresAt: Date.now() + SESSION_TTL * 1000 }, { ex: SESSION_TTL });
      setSessionCookie(res, sessionToken);
      res.writeHead(302, { Location: base });
      return res.end();
    } catch (err) {
      console.error('[AUTH] GitHub callback error:', err.message);
      res.writeHead(302, { Location: `${base}/?auth_error=github_error` });
      return res.end();
    }
  }

  // GET: Google sign-in redirect. OpenID Connect ID token posted back to us (form_post), so the
  // Worker needs no client secret: a secret that went stale broke every Google sign-in once (2026-11-30).
  // The nonce lives in a short cookie on this browser; the token must carry it, so a token minted for
  // someone else's browser can't be posted here to plant their account in a victim's session.
  if (req.method === 'GET' && action === 'google') {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) return errorResponse(res, 501, 'Google OAuth not configured');
    const base = getBaseUrl();
    const nonce = generateToken();
    const params = new URLSearchParams({
      client_id: clientId, response_type: 'id_token', response_mode: 'form_post', scope: 'openid email profile',
      redirect_uri: `${base}/api/auth?action=google-callback`, nonce, prompt: 'select_account',
    });
    // The iPhone and Mac apps open this in ASWebAuthenticationSession; state tells the
    // callback to hand the session back to epiphany:// instead of the web app.
    if (req.query.native === '1') params.set('state', 'native');
    // SameSite=None: Google's form_post is a cross-site POST, and Lax cookies are not sent on those.
    res.setHeader('Set-Cookie', [`${GOOGLE_NONCE}=${nonce}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=600`]);
    res.writeHead(302, { Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}` });
    return res.end();
  }

  // POST (form_post from Google): verify the ID token, then sign in or create the account.
  if (req.method === 'POST' && action === 'google-callback') {
    const { id_token: idToken, error: googleError, state } = req.body || {};
    const base = getBaseUrl();
    const native = state === 'native';
    const clearNonce = `${GOOGLE_NONCE}=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0`;
    // The apps wait for an epiphany:// address; sending them to the website left the sign-in sheet open on a web page.
    const fail = (code) => {
      res.setHeader('Set-Cookie', [clearNonce]);
      res.writeHead(302, { Location: native ? `epiphany://auth?error=${code}` : `${base}/?auth_error=${code}` });
      return res.end();
    };
    if (googleError || !idToken) return fail('google_denied');
    if (!process.env.GOOGLE_CLIENT_ID) return fail('google_config');
    try {
      // Google checks the signature and expiry; we check it was minted for us, for this browser.
      const infoRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
      const gUser = await providerJson(infoRes, 'google/tokeninfo');
      const nonce = parseCookies(req)[GOOGLE_NONCE];
      if (gUser.aud !== process.env.GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(gUser.iss)) return fail('google_token');
      if (!nonce || gUser.nonce !== nonce) return fail('google_token');
      if (!gUser.email || String(gUser.email_verified) !== 'true') return fail('google_email');
      const googleId = String(gUser.sub);
      const normalizedEmail = gUser.email.toLowerCase();

      let user = await linkedUser(kv, `google:${googleId}`);
      if (!user) {
        user = await kv.get(`user:${normalizedEmail}`);
        if (user) {
          await claimAccount(user, kv);
          user.googleId = googleId;
          user.avatarUrl = user.avatarUrl || gUser.picture || null;
          await kv.set(`user:${normalizedEmail}`, user);
          await kv.set(`google:${googleId}`, user);
        }
      }
      if (!user) {
        const id = crypto.randomUUID();
        user = { id, email: normalizedEmail, passwordHash: null, verified: true, tier: 'free', googleId, avatarUrl: gUser.picture || null, name: gUser.name || null, createdAt: new Date().toISOString() };
        await kv.set(`user:${normalizedEmail}`, user);
        await kv.set(`google:${googleId}`, user);
      }

      const sessionToken = generateToken();
      await kv.set(`session:${sessionToken}`, { userId: user.id, email: user.email, tier: user.tier || 'free', expiresAt: Date.now() + SESSION_TTL * 1000 }, { ex: SESSION_TTL });
      if (native) {
        // ponytail: token rides the custom-scheme redirect. ASWebAuthenticationSession
        // returns it only to the app that opened the session; swap for a one-time code
        // if a non-ASWeb client ever uses this path.
        res.setHeader('Set-Cookie', [clearNonce]);
        res.writeHead(302, { Location: `epiphany://auth?token=${encodeURIComponent(sessionToken)}` });
        return res.end();
      }
      setSessionCookie(res, sessionToken, [clearNonce]);
      res.writeHead(302, { Location: base });
      return res.end();
    } catch (err) {
      console.error('[AUTH] Google callback error:', err.message);
      return fail('google_error');
    }
  }

  // GET: which optional sign-ins have their keys, so the apps only show a button that works.
  if (req.method === 'GET' && action === 'providers') {
    return res.status(200).json({ facebook: Boolean(process.env.FACEBOOK_CLIENT_ID && process.env.FACEBOOK_CLIENT_SECRET) });
  }

  // GET: Facebook OAuth redirect
  if (req.method === 'GET' && action === 'facebook') {
    const clientId = process.env.FACEBOOK_CLIENT_ID;
    if (!clientId) return errorResponse(res, 501, 'Facebook OAuth not configured');
    const base = getBaseUrl();
    const params = new URLSearchParams({
      client_id: clientId, response_type: 'code', scope: 'email public_profile',
      redirect_uri: `${base}/api/auth?action=facebook-callback`,
    });
    // Same as Google: state tells the callback to hand the session back to the apps.
    if (req.query.native === '1') params.set('state', 'native');
    res.writeHead(302, { Location: `https://www.facebook.com/v19.0/dialog/oauth?${params}` });
    return res.end();
  }

  // GET: Facebook OAuth callback
  if (req.method === 'GET' && action === 'facebook-callback') {
    const { code, error: fbError, state } = req.query;
    const base = getBaseUrl();
    const native = state === 'native';
    const fail = (reason) => {
      res.writeHead(302, { Location: native ? `epiphany://auth?error=${reason}` : `${base}/?auth_error=${reason}` });
      return res.end();
    };
    if (fbError || !code) return fail('facebook_denied');
    if (!process.env.FACEBOOK_CLIENT_ID || !process.env.FACEBOOK_CLIENT_SECRET) return fail('facebook_config');
    try {
      const tokenParams = new URLSearchParams({
        client_id: process.env.FACEBOOK_CLIENT_ID, client_secret: process.env.FACEBOOK_CLIENT_SECRET,
        code, redirect_uri: `${base}/api/auth?action=facebook-callback`,
      });
      const tokenRes = await fetch(`https://graph.facebook.com/v19.0/oauth/access_token?${tokenParams}`);
      const { access_token } = await providerJson(tokenRes, 'facebook/token');
      if (!access_token) return fail('facebook_token');

      const fbRes = await fetch(`https://graph.facebook.com/v19.0/me?fields=id,name,email,picture&access_token=${access_token}`);
      const fbUser = await providerJson(fbRes, 'facebook/me');
      if (!fbUser.email) return fail('facebook_email');

      const facebookId = String(fbUser.id);
      const normalizedEmail = fbUser.email.toLowerCase();

      let user = await linkedUser(kv, `facebook:${facebookId}`);
      if (!user) {
        user = await kv.get(`user:${normalizedEmail}`);
        if (user) {
          await claimAccount(user, kv);
          user.facebookId = facebookId;
          user.avatarUrl = user.avatarUrl || fbUser.picture?.data?.url || null;
          await kv.set(`user:${normalizedEmail}`, user);
          await kv.set(`facebook:${facebookId}`, user);
        }
      }
      if (!user) {
        const id = crypto.randomUUID();
        user = { id, email: normalizedEmail, passwordHash: null, verified: true, tier: 'free', facebookId, avatarUrl: fbUser.picture?.data?.url || null, name: fbUser.name || null, createdAt: new Date().toISOString() };
        await kv.set(`user:${normalizedEmail}`, user);
        await kv.set(`facebook:${facebookId}`, user);
      }

      const sessionToken = generateToken();
      await kv.set(`session:${sessionToken}`, { userId: user.id, email: user.email, tier: user.tier || 'free', expiresAt: Date.now() + SESSION_TTL * 1000 }, { ex: SESSION_TTL });
      if (native) {
        res.writeHead(302, { Location: `epiphany://auth?token=${encodeURIComponent(sessionToken)}` });
        return res.end();
      }
      setSessionCookie(res, sessionToken);
      res.writeHead(302, { Location: base });
      return res.end();
    } catch (err) {
      console.error('[AUTH] Facebook callback error:', err.message);
      return fail('facebook_error');
    }
  }

  // GET: X (Twitter) OAuth redirect — OAuth 2.0 + PKCE
  if (req.method === 'GET' && action === 'twitter') {
    const clientId = process.env.TWITTER_CLIENT_ID;
    if (!clientId) return errorResponse(res, 501, 'X OAuth not configured');
    const base = getBaseUrl();
    const state = generateToken();
    const codeVerifier = generateToken();
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    await kv.set(`twitter_oauth:${state}`, { codeVerifier }, { ex: 600 });
    const params = new URLSearchParams({
      response_type: 'code', client_id: clientId,
      redirect_uri: `${base}/api/auth?action=twitter-callback`,
      scope: 'tweet.read users.read', state,
      code_challenge: codeChallenge, code_challenge_method: 'S256',
    });
    res.setHeader('Set-Cookie', [`${TWITTER_STATE}=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`]);
    res.writeHead(302, { Location: `https://x.com/i/oauth2/authorize?${params}` });
    return res.end();
  }

  // GET: X (Twitter) OAuth callback
  if (req.method === 'GET' && action === 'twitter-callback') {
    const { code, state, error: xError } = req.query;
    const base = getBaseUrl();
    if (xError || !code || !state || parseCookies(req)[TWITTER_STATE] !== state) { res.writeHead(302, { Location: `${base}/?auth_error=twitter_denied` }); return res.end(); }
    if (!process.env.TWITTER_CLIENT_ID || !process.env.TWITTER_CLIENT_SECRET) {
      res.writeHead(302, { Location: `${base}/?auth_error=twitter_config` }); return res.end();
    }
    const stored = await kv.get(`twitter_oauth:${state}`);
    if (!stored?.codeVerifier) { res.writeHead(302, { Location: `${base}/?auth_error=twitter_state` }); return res.end(); }
    await kv.del(`twitter_oauth:${state}`);
    try {
      const basic = Buffer.from(`${process.env.TWITTER_CLIENT_ID}:${process.env.TWITTER_CLIENT_SECRET}`).toString('base64');
      const tokenRes = await fetch('https://api.twitter.com/2/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` },
        body: new URLSearchParams({
          code, grant_type: 'authorization_code', client_id: process.env.TWITTER_CLIENT_ID,
          redirect_uri: `${base}/api/auth?action=twitter-callback`, code_verifier: stored.codeVerifier,
        }),
      });
      const { access_token } = await providerJson(tokenRes, 'twitter/token');
      if (!access_token) { res.writeHead(302, { Location: `${base}/?auth_error=twitter_token` }); return res.end(); }

      const xuRes = await fetch('https://api.twitter.com/2/users/me?user.fields=profile_image_url,name,username', {
        headers: { Authorization: `Bearer ${access_token}` },
      });
      const { data: xUser } = await providerJson(xuRes, 'twitter/users-me');
      if (!xUser?.id) { res.writeHead(302, { Location: `${base}/?auth_error=twitter_user` }); return res.end(); }

      const twitterId = String(xUser.id);
      // ponytail: X's API doesn't expose email, so we can't link to an existing
      // email account like GitHub/Google do — key solely on twitterId + a stable
      // synthesized address (same fallback pattern as Sign in with Apple).
      let user = await linkedUser(kv, `twitter:${twitterId}`);
      if (!user) {
        const id = crypto.randomUUID();
        const email = `${twitterId}@twitter.local`;
        user = { id, email, passwordHash: null, verified: true, tier: 'free', twitterId, avatarUrl: xUser.profile_image_url || null, name: xUser.name || xUser.username || null, createdAt: new Date().toISOString() };
        await kv.set(`user:${email}`, user);
        await kv.set(`twitter:${twitterId}`, user);
      }

      const sessionToken = generateToken();
      await kv.set(`session:${sessionToken}`, { userId: user.id, email: user.email, tier: user.tier || 'free', expiresAt: Date.now() + SESSION_TTL * 1000 }, { ex: SESSION_TTL });
      setSessionCookie(res, sessionToken);
      res.writeHead(302, { Location: base });
      return res.end();
    } catch (err) {
      console.error('[AUTH] X callback error:', err.message);
      res.writeHead(302, { Location: `${base}/?auth_error=twitter_error` });
      return res.end();
    }
  }

  // GET: check current session
  if (req.method === 'GET' && action === 'me') {
    try {
      const session = await getSessionUser(req);
      if (!session) {
        return res.status(200).json({ authenticated: false });
      }
      const user = await kv.get(`user:${session.email}`);
      // One answer for "is this account Pro", from the same gate the paid endpoints use.
      const pro = await isProByEmail(session.email, req);
      return res.status(200).json({
        authenticated: true,
        user: { ...publicUser(user || { email: session.email, tier: session.tier }), ...(pro ? { tier: 'pro' } : {}) },
      });
    } catch (err) {
      console.error('[AUTH] Session check failed:', err.message);
      return res.status(200).json({ authenticated: false });
    }
  }

  // GET: lookup user by email (for 2-step login — only exposes name + avatar)
  if (req.method === 'GET' && action === 'lookup') {
    const { email } = req.query;
    if (!email) return errorResponse(res, 400, 'Email is required');
    try {
      const user = await kv.get(`user:${email.toLowerCase().trim()}`);
      if (!user) return res.status(200).json({ found: false });
      return res.status(200).json({
        found: true,
        name: user.name || user.fullName || null,
        avatarUrl: user.avatarUrl || defaultAvatarUrl(user.email),
      });
    } catch {
      return res.status(200).json({ found: false });
    }
  }

  if (req.method !== 'POST') {
    return errorResponse(res, 405, 'Method not allowed');
  }

  // POST: register
  if (action === 'register') {
    const { email: rawEmail, password } = req.body || {};
    const email = typeof rawEmail === 'string' ? rawEmail.trim() : rawEmail; // autofill often adds a trailing space
    if (!email || !password) {
      return errorResponse(res, 400, 'Email and password required');
    }
    if (!isValidEmail(email)) {
      return errorResponse(res, 400, 'Invalid email format');
    }
    if (password.length < 8) {
      return errorResponse(res, 400, 'Password must be at least 8 characters');
    }

    try {
      const normalizedEmail = email.toLowerCase();
      const existing = await kv.get(`user:${normalizedEmail}`);
      if (existing) {
        return errorResponse(res, 409, 'Account already exists');
      }

      const id = crypto.randomUUID();
      const passwordHash = await bcrypt.hash(password, 10);
      const verifyToken = generateToken();

      const user = {
        id,
        email: normalizedEmail,
        passwordHash,
        verified: false,
        tier: 'free',
        stripeCustomerId: null,
        watchlist: null,
        createdAt: new Date().toISOString(),
      };

      await kv.set(`user:${normalizedEmail}`, user);
      await kv.set(`verify:${verifyToken}`, { email: normalizedEmail }, { ex: VERIFY_TTL });

      const sessionToken = generateToken();
      const session = {
        userId: id,
        email: normalizedEmail,
        tier: 'free',
        expiresAt: Date.now() + SESSION_TTL * 1000,
      };
      await kv.set(`session:${sessionToken}`, session, { ex: SESSION_TTL });
      setSessionCookie(res, sessionToken);

      const verifyUrl = `${getBaseUrl()}/api/auth?action=verify-email&token=${verifyToken}`;
      sendEmail({
        to: normalizedEmail,
        subject: 'Verify your Epiphany account',
        html: `<p>Click <a href="${verifyUrl}">here</a> to verify your email address.</p><p>Or copy this link: ${verifyUrl}</p>`,
      }).catch((err) => console.warn('[AUTH] Verification email failed:', err.message));

      return res.status(201).json({
        ok: true,
        user: publicUser(user),
      });
    } catch (err) {
      console.error('[AUTH] Register KV error:', err.message);
      return errorResponse(res, 503, 'Service temporarily unavailable');
    }
  }

  // POST: login
  if (action === 'login') {
    const { email: rawEmail, password } = req.body || {};
    const email = typeof rawEmail === 'string' ? rawEmail.trim() : rawEmail; // autofill often adds a trailing space
    if (!email || !password) {
      return errorResponse(res, 400, 'Email and password required');
    }

    try {
      const user = await kv.get(`user:${email.toLowerCase()}`);
      if (!user) {
        return errorResponse(res, 401, 'Invalid credentials');
      }

      if (!user.passwordHash) {
        return errorResponse(res, 401, 'This account has no password. Sign in with Google, GitHub or Apple, or reset your password.');
      }

      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        return errorResponse(res, 401, 'Invalid credentials');
      }

      const sessionToken = generateToken();
      const session = {
        userId: user.id,
        email: user.email,
        tier: user.tier || 'free',
        expiresAt: Date.now() + SESSION_TTL * 1000,
      };
      await kv.set(`session:${sessionToken}`, session, { ex: SESSION_TTL });
      setSessionCookie(res, sessionToken);

      return res.status(200).json({
        ok: true,
        user: publicUser(user),
      });
    } catch (err) {
      console.error('[AUTH] Login KV error:', err.message);
      return errorResponse(res, 503, 'Service temporarily unavailable');
    }
  }

  // POST: Sign in with Apple
  if (action === 'signin-apple') {
    const { identityToken, fullName, nonce } = req.body || {};
    if (!identityToken || !nonce) {
      return errorResponse(res, 400, 'Identity token and nonce required');
    }

    let payload;
    try {
      payload = await verifyAppleIdentityToken(identityToken, APPLE_AUDIENCES, kv);
    } catch (err) {
      // An unverified token is an impersonation attempt, not a server fault.
      console.warn('[AUTH] Apple token rejected:', err.message);
      return errorResponse(res, 401, 'Invalid Apple token');
    }
    // The app sends the raw nonce; Apple signed its SHA-256. A mismatch is a replayed token.
    if (payload.nonce !== crypto.createHash('sha256').update(String(nonce)).digest('hex')) {
      return errorResponse(res, 401, 'Invalid Apple token');
    }

    try {
      const appleUserId = payload.sub;
      // Only Apple's own verified claim may identify the account. A caller-supplied
      // email would let anyone link their Apple ID to someone else's account.
      const appleEmail =
        payload.email && payload.email_verified !== false && payload.email_verified !== 'false'
          ? payload.email
          : null;

      // Check if Apple ID is already linked
      let user = await linkedUser(kv, `apple:${appleUserId}`);

      if (!user && appleEmail) {
        // Check if email account exists -- link it
        const existingUser = await kv.get(`user:${appleEmail.toLowerCase()}`);
        if (existingUser) {
          await claimAccount(existingUser, kv);
          existingUser.appleId = appleUserId;
          await kv.set(`user:${appleEmail.toLowerCase()}`, existingUser);
          await kv.set(`apple:${appleUserId}`, existingUser);
          user = existingUser;
        }
      }

      if (!user) {
        // Create new account
        const newEmail = appleEmail || `${appleUserId}@privaterelay.appleid.com`;
        const id = crypto.randomUUID();
        user = {
          id,
          email: newEmail,
          passwordHash: null,
          tier: 'free',
          verified: true,
          appleId: appleUserId,
          fullName: fullName || null,
          createdAt: Date.now(),
        };
        await kv.set(`user:${newEmail.toLowerCase()}`, user);
        await kv.set(`apple:${appleUserId}`, user);
      }

      const sessionToken = generateToken();
      const session = {
        userId: user.id,
        email: user.email,
        tier: user.tier || 'free',
        expiresAt: Date.now() + SESSION_TTL * 1000,
      };
      await kv.set(`session:${sessionToken}`, session, { ex: SESSION_TTL });
      setSessionCookie(res, sessionToken);

      return res.status(200).json({
        ok: true,
        user: publicUser(user),
      });
    } catch (err) {
      console.error('[AUTH] Apple sign-in error:', err.message);
      return errorResponse(res, 500, 'Apple sign-in failed');
    }
  }

  // GET (handled via query): verify email
  if (action === 'verify-email') {
    const { token } = req.method === 'GET' ? req.query : (req.body || {});
    if (!token) {
      return errorResponse(res, 400, 'Verification token required');
    }

    const verification = await kv.get(`verify:${token}`);
    if (!verification) {
      return errorResponse(res, 400, 'Invalid or expired verification token');
    }

    const user = await kv.get(`user:${verification.email}`);
    if (user) {
      user.verified = true;
      await kv.set(`user:${verification.email}`, user);
    }
    await kv.del(`verify:${token}`);

    res.writeHead(302, { Location: `${getBaseUrl()}?verified=1` });
    return res.end();
  }

  // POST: forgot-password
  if (action === 'forgot-password') {
    const { email: rawEmail } = req.body || {};
    const email = typeof rawEmail === 'string' ? rawEmail.trim() : rawEmail;
    const genericMsg = 'If an account exists with that email, a reset link has been generated.';
    if (!email) {
      return errorResponse(res, 400, 'Email is required');
    }
    try {
      const user = await kv.get(`user:${email.toLowerCase()}`);
      if (user) {
        const resetToken = generateToken();
        await kv.set(`reset:${resetToken}`, { email: email.toLowerCase() }, { ex: RESET_TTL });
        const resetUrl = `${getBaseUrl()}/reset?token=${resetToken}`;
        sendEmail({
          to: email.toLowerCase(),
          subject: 'Reset your Epiphany password',
          html: `<p>Click <a href="${resetUrl}">here</a> to reset your password. This link expires in 1 hour.</p><p>Or copy this link: ${resetUrl}</p>`,
        }).catch((err) => console.warn('[AUTH] Reset email failed:', err.message));
      }
    } catch {
      // Always return generic message.
    }
    return res.status(200).json({ ok: true, message: genericMsg });
  }

  // POST: reset-password
  if (action === 'reset-password') {
    const { token, password } = req.body || {};
    if (!token || !password) {
      return errorResponse(res, 400, 'Token and new password are required');
    }
    if (password.length < 8) {
      return errorResponse(res, 400, 'Password must be at least 8 characters');
    }
    const resetData = await kv.get(`reset:${token}`);
    if (!resetData) {
      return errorResponse(res, 400, 'Invalid or expired reset token');
    }
    const user = await kv.get(`user:${resetData.email}`);
    if (!user) {
      return errorResponse(res, 400, 'Invalid or expired reset token');
    }
    await claimAccount(user, kv);
    user.passwordHash = await bcrypt.hash(password, 10);
    user.sessionsValidAfter = Date.now();
    await kv.set(`user:${resetData.email}`, user);
    await kv.del(`reset:${token}`);
    return res.status(200).json({ ok: true, message: 'Password has been reset successfully', name: user.name || null });
  }

  // POST: change-password
  if (action === 'change-password') {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) {
      return errorResponse(res, 400, 'Current password and new password are required');
    }
    if (newPassword.length < 8) {
      return errorResponse(res, 400, 'Password must be at least 8 characters');
    }

    const { user } = await requireAuthenticatedUser(req, kv);
    if (!user) {
      return errorResponse(res, 401, 'Authentication required');
    }

    if (!user.passwordHash) return errorResponse(res, 400, 'This account has no password yet. Use Forgot password to set one.');
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      return errorResponse(res, 401, 'Current password is incorrect');
    }

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    user.sessionsValidAfter = Date.now();
    await kv.set(`user:${user.email}`, user);
    // This device stays signed in.
    await updateCurrentSession(req, kv, (current) => ({ ...current, expiresAt: Date.now() + SESSION_TTL * 1000 }));
    return res.status(200).json({ ok: true, message: 'Password updated successfully', user: publicUser(user) });
  }

  // POST: change-email
  if (action === 'change-email') {
    const { newEmail, password } = req.body || {};
    if (!newEmail || !password) {
      return errorResponse(res, 400, 'New email and password are required');
    }

    const normalizedEmail = newEmail.toLowerCase().trim();
    if (!isValidEmail(normalizedEmail)) {
      return errorResponse(res, 400, 'Invalid email format');
    }

    const { session, user } = await requireAuthenticatedUser(req, kv);
    if (!session || !user) {
      return errorResponse(res, 401, 'Authentication required');
    }

    if (!user.passwordHash) return errorResponse(res, 400, 'This account has no password yet. Use Forgot password to set one.');
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      return errorResponse(res, 401, 'Password is incorrect');
    }
    if (normalizedEmail === user.email) {
      return errorResponse(res, 400, 'New email must be different');
    }

    const existing = await kv.get(`user:${normalizedEmail}`);
    if (existing) {
      return errorResponse(res, 409, 'Account already exists');
    }

    const previousEmail = user.email;
    user.email = normalizedEmail;
    await kv.set(`user:${normalizedEmail}`, user);
    await kv.del(`user:${previousEmail}`);
    await updateCurrentSession(req, kv, (current) => ({ ...current, email: normalizedEmail }));

    try {
      await migrateAccountEmail(previousEmail, normalizedEmail);
    } catch (err) {
      console.error('[AUTH] Email migration error:', err.message);
      user.email = previousEmail;
      await kv.set(`user:${previousEmail}`, user);
      await kv.del(`user:${normalizedEmail}`);
      await updateCurrentSession(req, kv, (current) => ({ ...current, email: previousEmail }));
      return errorResponse(res, 503, 'Failed to migrate account data');
    }

    for (const provider of ['google', 'github', 'apple', 'facebook', 'twitter']) {
      if (user[`${provider}Id`]) await kv.set(`${provider}:${user[`${provider}Id`]}`, user);
    }

    return res.status(200).json({ ok: true, message: 'Email updated successfully', user: publicUser(user) });
  }

  // POST: delete-account
  if (action === 'delete-account') {
    const { password } = req.body || {};
    const { session, user } = await requireAuthenticatedUser(req, kv);
    if (!session || !user) {
      return errorResponse(res, 401, 'Authentication required');
    }

    // Accounts made with Google, Apple, GitHub and the rest have no password; the signed-in
    // session is the proof. Before this they could never delete (App Review 5.1.1(v)).
    if (user.passwordHash) {
      if (!password) return errorResponse(res, 400, 'Password is required');
      if (!(await bcrypt.compare(password, user.passwordHash))) return errorResponse(res, 401, 'Password is incorrect');
    }

    // Billing first: with the account gone nobody could cancel, and the card would keep being charged.
    try {
      // Two spellings exist on old records; if they ever differ, both have to stop.
      for (const id of new Set([user.stripe_customer_id, user.stripeCustomerId])) await cancelSubscriptions(id);
    } catch (err) {
      console.error('[AUTH] Cancel subscription error:', err.message);
      return errorResponse(res, 503, 'We could not cancel your subscription, so your account was not deleted. Please try again.');
    }

    try {
      await forgetBank(kv, user.id);
      await deleteAccountData(user.email);
    } catch (err) {
      console.error('[AUTH] Delete account data error:', err.message);
      return errorResponse(res, 503, 'Failed to delete account data');
    }

    const cookies = parseCookies(req);
    const token = cookies.epiphany_session;
    if (token) {
      await kv.del(`session:${token}`);
    }
    // The hourly refresh walks snaptrade:user:*, so a leftover key keeps buying refreshes for nobody.
    if (SnapTradeAdapter.isConfigured() && (await kv.get(`snaptrade:user:${user.id}`))) {
      await new SnapTradeAdapter({ userId: user.id }).deleteUser(user.id)
        .catch((err) => console.error(`[AUTH] SnapTrade user ${user.id} not removed:`, err.message));
    }
    for (const prefix of ['portfolio', 'portfolio-backup', 'statements', 'snaptrade:user', 'snaptrade:refreshed', 'broker:snapshot', 'autopilot', 'paperpos', 'paperpos:crypto']) {
      await kv.del(`${prefix}:${user.id}`);
    }
    await kv.del(`watchlist-lists:${user.email}`);
    await kv.del(`user:${user.email}`);
    // Provider links too, or the next sign-in with that Google (or Apple...) account revives a stale copy.
    for (const [prefix, field] of [['google', 'googleId'], ['github', 'githubId'], ['apple', 'appleId'], ['facebook', 'facebookId'], ['twitter', 'twitterId']]) {
      if (user[field]) await kv.del(`${prefix}:${user[field]}`);
    }
    clearSessionCookie(res);
    return res.status(200).json({ ok: true, message: 'Account deleted successfully' });
  }

  // POST: change-name
  if (action === 'change-name') {
    const { name } = req.body || {};
    if (!name || !name.trim()) {
      return errorResponse(res, 400, 'Name is required');
    }

    const { user } = await requireAuthenticatedUser(req, kv);
    if (!user) {
      return errorResponse(res, 401, 'Authentication required');
    }

    user.name = name.trim();
    await kv.set(`user:${user.email}`, user);
    return res.status(200).json({ ok: true, user: publicUser(user) });
  }

  // POST: toggle-readonly-api — opt-in, default-off read-only key for external tools
  if (action === 'toggle-readonly-api') {
    const { enabled } = req.body || {};
    const { user } = await requireAuthenticatedUser(req, kv);
    if (!user) {
      return errorResponse(res, 401, 'Authentication required');
    }

    if (enabled) {
      user.readOnlyApiEnabled = true;
      if (!user.readOnlyApiKey) {
        user.readOnlyApiKey = crypto.randomUUID();
        await kv.set(`readonly_api:${user.readOnlyApiKey}`, user.id);
      }
    } else {
      user.readOnlyApiEnabled = false;
      if (user.readOnlyApiKey) {
        await kv.del(`readonly_api:${user.readOnlyApiKey}`);
        user.readOnlyApiKey = null;
      }
    }

    await kv.set(`user:${user.email}`, user);
    return res.status(200).json({ ok: true, user: publicUser(user) });
  }

  // POST: logout
  if (action === 'logout') {
    const cookies = parseCookies(req);
    const token = cookies.epiphany_session;
    if (token) {
      await kv.del(`session:${token}`);
    }
    clearSessionCookie(res);
    return res.status(200).json({ ok: true });
  }

  return errorResponse(res, 400, 'Unknown action');
  } catch (err) {
    console.error('[AUTH] Uncaught handler error:', err.message, err.stack);
    return errorResponse(res, 500, 'Internal server error');
  }
}
