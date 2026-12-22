import { getKv } from './_kv.js';
import { getSessionUser, errorResponse } from './auth-helpers.js';
import { isPro } from './gates.js';

// AI enrichment for an indexed person. Any OpenAI-compatible chat endpoint works.
// Default is Qwen through Alibaba DashScope's compatible mode; set PEOPLE_AI_BASE_URL,
// PEOPLE_AI_MODEL and PEOPLE_AI_API_KEY to use another provider.
const KV_PREFIX = 'people-index';
const AI_TIMEOUT = 20000;
const MAX_SOURCES = 10;
const DEFAULT_BASE_URL = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
const DEFAULT_MODEL = 'qwen-plus';

const SYSTEM_PROMPT = 'You summarise public information about a person. Reply with JSON only, using keys: '
  + 'role, company, location (strings or null), keyFacts, associates, industryTags (arrays of strings), '
  + 'sentiment (one short string or null). Use only the material provided. Leave a field empty when the material does not support it.';

function buildPrompt(person) {
  // notes are left out on purpose: they are private and not needed for a public summary
  const sources = (person.searchData?.results || []).slice(0, MAX_SOURCES)
    .map((r, i) => `${i + 1}. ${r.title} (${r.displayUrl || r.url}): ${r.snippet}`);
  return [
    `Name: ${person.name}`,
    person.bio ? `Bio: ${person.bio}` : null,
    person.tags?.length ? `Tags: ${person.tags.join(', ')}` : null,
    sources.length ? `Search results:\n${sources.join('\n')}` : 'No search results.',
  ].filter(Boolean).join('\n');
}

async function askModel(prompt) {
  const base = (process.env.PEOPLE_AI_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '');
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.PEOPLE_AI_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.PEOPLE_AI_MODEL || DEFAULT_MODEL,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(AI_TIMEOUT),
  });
  if (!res.ok) throw new Error(`AI provider returned ${res.status}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '';
}

function parseJsonReply(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const strList = (v) => (Array.isArray(v)
  ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()).slice(0, 10)
  : []);

function normalise(raw) {
  return {
    role: str(raw.role),
    company: str(raw.company),
    location: str(raw.location),
    keyFacts: strList(raw.keyFacts),
    associates: strList(raw.associates),
    industryTags: strList(raw.industryTags),
    sentiment: str(raw.sentiment),
    enrichedAt: new Date().toISOString(),
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'Method not allowed');

  const kv = await getKv();
  if (!kv) return errorResponse(res, 503, 'KV unavailable');

  const session = await getSessionUser(req);
  if (!session) return errorResponse(res, 401, 'Authentication required');
  if (!(await isPro(session, req))) return errorResponse(res, 402, 'Premium required');

  if (!process.env.PEOPLE_AI_API_KEY) return errorResponse(res, 503, 'AI enrichment not configured');

  const personId = req.body?.personId;
  if (!personId || typeof personId !== 'string') return errorResponse(res, 400, 'Missing personId');

  const kvKey = `${KV_PREFIX}:${session.userId}`;
  const data = await kv.get(kvKey);
  const person = (data?.people || []).find(p => p.id === personId);
  if (!person) return errorResponse(res, 404, 'Person not found');

  let enrichment;
  try {
    const reply = await askModel(buildPrompt(person));
    const raw = parseJsonReply(reply);
    if (!raw) return errorResponse(res, 502, 'AI reply was not JSON');
    enrichment = normalise(raw);
  } catch (err) {
    console.warn('[people-enrich] AI call failed:', err.message);
    return errorResponse(res, 502, 'AI enrichment failed');
  }

  // The AI call is slow, so the list may have changed meanwhile. Re-read it and
  // write only this person's enrichment, so other edits are not overwritten.
  const fresh = await kv.get(kvKey);
  const people = fresh?.people || [];
  const index = people.findIndex(p => p.id === personId);
  if (index < 0) return errorResponse(res, 404, 'Person not found');

  people[index] = { ...people[index], enrichment };
  await kv.set(kvKey, { ...fresh, people });
  return res.status(200).json({ ok: true, enrichment });
}
