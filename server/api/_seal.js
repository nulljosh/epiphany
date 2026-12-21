// Bank records and statements are encrypted before they reach the database, whose plan does not encrypt at rest.
// AES-256-GCM with a key derived from PLAID_TOKEN_KEY, which lives only in the Worker's secrets. Replacing that
// secret makes everything sealed with it unreadable, so re-encrypt first.
import crypto from 'node:crypto';

const key = () => crypto.createHash('sha256').update(process.env.PLAID_TOKEN_KEY).digest();

export function seal(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function unseal(sealed) {
  const raw = Buffer.from(sealed, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

const SEALED_KEYS = /^(bank|statements):[^:]+$/;

/** What to store for this key: sealed when it holds bank data and the secret is set, as is otherwise. */
export const toStored = (k, value) => (SEALED_KEYS.test(k) && value != null && process.env.PLAID_TOKEN_KEY ? { sealed: seal(JSON.stringify(value)) } : value);

/** The value back. Records saved before this read as they are and are sealed on their next save. */
export const fromStored = (k, value) => (SEALED_KEYS.test(k) && typeof value?.sealed === 'string' ? JSON.parse(unseal(value.sealed)) : value);
