// GET /api/congress: the latest stock trade reports from members of the US House, read only.
// The House Clerk publishes a zip per year that indexes every disclosure, and one PDF per report. A
// report whose PDF has no readable trades (a scan, or only funds and options) keeps its link and an
// empty list. Rows the parser can't pair with certainty are left out, never guessed.
// ponytail: House only. The Senate's site needs a session that accepts its terms first.
import { inflateRawSync } from 'node:zlib';
import { getKv } from './_kv.js';
import { parsePdfBuffer } from './statements-data.js';

const BASE = 'https://disclosures-clerk.house.gov/public_disc';
const KV_KEY = 'congress:v1';
const TTL_SEC = 6 * 3600;
const COUNT = 10;

// The first .xml file in a zip, as text. Sizes come from the central directory, which is always filled in.
export function xmlFromZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('Not a zip');
  let at = buf.readUInt32LE(eocd + 16);
  for (let i = buf.readUInt16LE(eocd + 10); i > 0; i--) {
    const nameLen = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    if (/\.xml$/i.test(name)) {
      const local = buf.readUInt32LE(at + 42);
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + buf.readUInt32LE(at + 20));
      return (buf.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data)).toString('utf8');
    }
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  throw new Error('No XML in the zip');
}

const iso = (us) => {
  const [m, d, y] = us.split('/');
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
};

// Periodic transaction reports (type P) in a year's index, newest first.
export function parseIndex(xml, year) {
  const field = (block, tag) => (block.match(new RegExp(`<${tag}>([^<]*)</`)) || [])[1]?.trim().replace(/&apos;/g, "'").replace(/&amp;/g, '&') || '';
  const out = [];
  for (const [, block] of xml.matchAll(/<Member>([\s\S]*?)<\/Member>/g)) {
    const id = field(block, 'DocID'), filed = field(block, 'FilingDate');
    if (field(block, 'FilingType') !== 'P' || !/^\d+$/.test(id) || !/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(filed)) continue;
    out.push({
      id,
      name: [field(block, 'First'), field(block, 'Last'), field(block, 'Suffix')].filter(Boolean).join(' '),
      district: field(block, 'StateDst'),
      filedAt: iso(filed),
      filing: `${BASE}/ptr-pdfs/${year}/${id}.pdf`,
    });
  }
  return out.sort((a, b) => b.filedAt.localeCompare(a.filedAt) || Number(b.id) - Number(a.id));
}

// Stock trades in a report's text. A row reads "Apple Inc. (AAPL) [ST] P 01/14/2026 01/15/2026
// $1,001 - $15,000". A long name can wrap so its ticker lands between the two amounts instead.
const TICKER = String.raw`\(([A-Z][A-Z0-9.\-]{0,6})\)\s*\[ST\]`;
const ROW = new RegExp(String.raw`(?:${TICKER}\s*)?(?<![A-Za-z0-9])([PSE])(?:\s*\(partial\))?\s+(\d{2}/\d{2}/\d{4})\s+\d{2}/\d{2}/\d{4}\s+(\$[\d,]+)\s*-\s*(?:([^$]{0,120}?)${TICKER}\s*)?(\$[\d,]+)`, 'g');
const TYPES = { P: 'buy', S: 'sell', E: 'exchange' };

export function parseTrades(text) {
  const out = [];
  for (const [, before, type, date, low, , inside, high] of text.matchAll(ROW)) {
    // Neither place: not a stock, or a layout we don't know. Both: no telling which one it is.
    if (Boolean(before) === Boolean(inside)) continue;
    out.push({ ticker: (before || inside).replace('.', '-'), type: TYPES[type], date: iso(date), amount: `${low} - ${high}` });
  }
  return out;
}

async function bytes(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Epiphany' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

const yearIndex = async (year) => parseIndex(xmlFromZip(await bytes(`${BASE}/financial-pdfs/${year}FD.zip`)), year);

async function build() {
  const now = new Date(), year = now.getUTCFullYear();
  // In January this year's index can be missing or short, so last year's follows it. The rest of the
  // year a failed index is an error, not a reason to show old reports as the latest.
  const reports = now.getUTCMonth() === 0
    ? [...await yearIndex(year).catch(() => []), ...await yearIndex(year - 1)]
    : await yearIndex(year);
  let complete = true;
  const filings = [];
  // One at a time: pdf.js on ten files at once is a lot of memory for a Worker.
  for (const r of reports.slice(0, COUNT)) {
    const text = await bytes(r.filing).then(parsePdfBuffer).catch(() => { complete = false; return ''; });
    filings.push({ ...r, trades: parseTrades(text) });
  }
  return { data: { filings, builtAt: new Date().toISOString() }, complete };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const kv = await getKv();
  const cached = kv ? await kv.get(KV_KEY).catch(() => null) : null;
  if (cached?.filings?.length) return res.status(200).json(cached);
  try {
    const { data, complete } = await build();
    // A build with an unread PDF is kept for 10 minutes, not 6 hours.
    if (kv && data.filings.length) await kv.set(KV_KEY, data, { ex: complete ? TTL_SEC : 600 }).catch(() => {});
    return res.status(200).json(data);
  } catch (err) {
    console.error('[CONGRESS]', err?.message || err);
    return res.status(502).json({ error: 'Trade reports temporarily unavailable' });
  }
}
