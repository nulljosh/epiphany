import { put, del, getArrayBuffer } from './_blob.js';
import { applyCors } from './_cors.js';
import { getStatementsPayload, summarizeStatementBuffer } from './statements-data.js';
import { getKv } from './_kv.js';
import { getSessionUser, errorResponse } from './auth-helpers.js';
import { checkRateLimit } from './_ratelimit.js';
import {
  summarizeTransactions,
  SUMMARY_VERSION,
  ROWS_VERSION,
  normalizeMerchant,
  applyCategoryRules,
  summarizeCashflow,
  findInsights,
  MIN_MERCHANT_KEY_LENGTH,
  needsReview,
  statementPeriod,
} from './statements-shared.js';
import { detectRecurring } from './recurring.js';

function transactionId(txn) {
  return `${txn?.date}|${txn?.description}|${txn?.amount}`;
}

// One category per merchant key, per user. Set by edit-transaction, applied to
// every statement on upload and on re-parse, so a merchant is fixed once.
function categoryRulesKey(userId) {
  return `category-rules:${userId}`;
}

async function loadCategoryRules(kv, userId) {
  const stored = await kv.get(categoryRulesKey(userId));
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

function applyRulesToSummary(summary, rules, filename) {
  const transactions = summary?.transactions || [];
  const categorized = applyCategoryRules(transactions, rules);
  if (categorized.every((txn, i) => txn === transactions[i])) return summary;
  return { ...summary, transactions: categorized, spendingMonth: summarizeTransactions(categorized, filename) };
}

function withPeriod(statement) {
  const period = statementPeriod(statement);
  return period ? { ...statement, period } : statement;
}

function safeName(name = 'statement.pdf') {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-');
}

// ponytail: 3MB, and the ceiling is the transport, not Blob. The PDF reaches this
// handler as base64 inside a JSON body, and worker/index.js caps bodies at 8MB,
// so an oversized upload 413s before this code ever runs. Base64
// inflates by 4/3, so 3MB of PDF is the honest cap. The previous 25MB bound was
// Blob's limit, which nothing here ever gets to use.
// Upgrade path if real statements exceed this: a raw-body upload route, which
// skips the base64 inflation. That's a cross-platform client change, not a constant.
const MAX_STATEMENT_BYTES = 3 * 1024 * 1024;

// ponytail: statements live in Blob, not KV. KV rejected values over ~4MB, which
// is why both the web and native clients carried a hard 4MB guard and why a
// perfectly ordinary bank PDF could fail with a 502. Blob has no such cliff.
//
// access:'private' is NOT optional here — these are bank statements. Avatars use
// access:'public' because a public avatar URL is harmless; a public statement URL
// is a data breach. Reading one back requires the store token (see readStatementBuffer).
async function putStatementBlob(userId, recordId, buffer) {
  const blob = await put(`statements/${userId}/${recordId}.pdf`, buffer, {
    access: 'private',
    contentType: 'application/pdf',
    addRandomSuffix: false,
    // ponytail: the project's default BLOB_READ_WRITE_TOKEN still points at the
    // legacy public store (arthur-models), which can't be changed after creation.
    // EPIPHANY2_READ_WRITE_TOKEN is the new private store's token. Upgrade path:
    // once BLOB_READ_WRITE_TOKEN itself is repointed at a private store, drop this.
    token: process.env.EPIPHANY2_READ_WRITE_TOKEN,
  });
  return blob.url;
}

// Reads a stored statement back for re-parsing. Falls back to the legacy
// KV base64 copy so statements uploaded before this migration still open.
async function readStatementBuffer(kv, statement) {
  if (statement?.blobUrl) {
    // The KV blob store returns bytes, not a stream.
    const bytes = await getArrayBuffer(statement.blobUrl);
    return bytes ? Buffer.from(bytes) : null;
  }
  const storedFile = await kv.get(`statement-file:${statement.id}`);
  if (!storedFile?.contentBase64) return null;
  return Buffer.from(storedFile.contentBase64, 'base64');
}

async function refreshStoredStatements(kv, statements, rules = {}) {
  if (!Array.isArray(statements) || statements.length === 0) return [];

  const refreshed = await Promise.all(
    statements.map(async (statement) => {
      // Skip re-parsing if spendingMonth and transactions already exist AND the
      // summary was produced by the current parser. Records below ROWS_VERSION
      // carry a month derived the old way (first transaction, not dominant month),
      // so they re-parse once and self-heal. Empty records below SUMMARY_VERSION get
      // one more try; ones with rows don't, as a re-parse drops reviewed marks and edits.
      if (
        statement?.spendingMonth?.version >= (statement?.transactions?.length > 0 ? ROWS_VERSION : SUMMARY_VERSION) &&
        statement?.spendingMonth?.month &&
        statement?.spendingMonth?.total != null &&
        // A zero-row result from the current parser is final (an unknown layout, say);
        // requiring rows here made every GET re-parse it, up to 12s a time.
        Array.isArray(statement?.transactions)
      ) {
        // Same object back when nothing changed, so the KV write below is skipped.
        return applyRulesToSummary(statement, rules, statement.filename);
      }
      try {
        const buffer = await readStatementBuffer(kv, statement);
        if (!buffer) return statement;

        const parsed = await summarizeStatementBuffer(buffer, statement.filename);
        const { spendingMonth, transactions } = applyRulesToSummary(parsed, rules, statement.filename);
        return { ...statement, spendingMonth, transactions: transactions || [] };
      } catch {
        // Don't let one bad statement kill the entire list
        return statement;
      }
    })
  );

  return refreshed.map(withPeriod).sort((a, b) => String(a?.spendingMonth?.sortKey || '').localeCompare(String(b?.spendingMonth?.sortKey || '')));
}

export default async function handler(req, res) {
  applyCors(req, res);

  try {
    const session = await getSessionUser(req);
    if (!session) {
      return errorResponse(res, 401, 'Authentication required');
    }

    const kv = await getKv();
    const statementsKey = `statements:${session.userId}`;
    const action = req.query?.action || 'list';

    if (req.method === 'GET' && action === 'scan-local') {
      // scan-local reads statements off the local filesystem, so it must never
      // be reachable in production. It once tested a host-specific env var that
      // is undefined on Workers, which silently exposed the route. Default-deny on NODE_ENV instead, which wrangler.jsonc
      // pins to "production" for the deployed Worker.
      if (process.env.NODE_ENV === 'production') {
        return errorResponse(res, 404, 'Not found');
      }
      const requested = typeof req.query?.filename === 'string' ? req.query.filename : '';
      const payload = await getStatementsPayload({ filename: requested });
      return res.status(200).json(payload);
    }

    if (req.method === 'GET') {
      const statements = await kv.get(statementsKey);
      console.log(`[STATEMENTS] KV get for ${statementsKey}: type=${typeof statements}, isArray=${Array.isArray(statements)}, length=${Array.isArray(statements) ? statements.length : 'N/A'}`);
      const storedStatements = Array.isArray(statements) ? statements : [];
      const rules = await loadCategoryRules(kv, session.userId);
      const refreshed = await refreshStoredStatements(kv, storedStatements, rules);

      if (JSON.stringify(refreshed) !== JSON.stringify(storedStatements)) {
        await kv.set(statementsKey, refreshed);
      }

      const all = refreshed.flatMap((item) => item?.transactions || []);
      return res.status(200).json({
        statements: refreshed,
        recurring: detectRecurring(all),
        income: detectRecurring(all, new Date(), { income: true }),
        stopped: detectRecurring(all, new Date(), { stopped: true }),
        cashflow: summarizeCashflow(all),
        insights: findInsights(all),
      });
    }

    if (req.method === 'POST' && action === 'upload') {
      if (!(await checkRateLimit(req, { prefix: 'rl:statements', max: 20 }))) {
        return errorResponse(res, 429, 'Too many requests');
      }
      const filename = typeof req.body?.filename === 'string' ? req.body.filename : '';
      const contentBase64 = typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : '';
      const providedText = typeof req.body?.text === 'string' ? req.body.text : '';
      if (providedText.length > MAX_STATEMENT_BYTES) {
        return errorResponse(res, 400, 'Statement text too large');
      }

      if (!filename || !contentBase64) {
        return errorResponse(res, 400, 'filename and contentBase64 are required');
      }

      const buffer = Buffer.from(contentBase64, 'base64');
      if (buffer.length > MAX_STATEMENT_BYTES) {
        return errorResponse(res, 400, 'Statement too large (max 3MB)');
      }
      const rules = await loadCategoryRules(kv, session.userId);
      const summary = applyRulesToSummary(
        await summarizeStatementBuffer(buffer, filename, providedText),
        rules,
        filename
      );
      const spendingMonth = summary?.spendingMonth || summarizeTransactions([], filename);
      const transactions = summary?.transactions;
      const statements = await kv.getStrict(statementsKey); // strict: an outage read as "none" would be saved over the list
      const recordId = `${session.userId}:${Date.now()}:${safeName(filename)}`;

      let blobUrl;
      try {
        blobUrl = await putStatementBlob(session.userId, safeName(recordId), buffer);
      } catch (blobErr) {
        return errorResponse(res, 502, `Could not store statement: ${blobErr?.message || 'unknown error'}`);
      }

      const nextRecord = withPeriod({
        id: recordId,
        filename,
        uploadedAt: new Date().toISOString(),
        blobUrl,
        spendingMonth,
        transactions: transactions || [],
      });
      const nextStatements = [...(Array.isArray(statements) ? statements : [])]
        .filter((item) => item?.spendingMonth?.month !== spendingMonth?.month)
        .concat(nextRecord)
        .sort((a, b) => String(a?.spendingMonth?.sortKey || a?.spendingMonth?.month || '').localeCompare(String(b?.spendingMonth?.sortKey || b?.spendingMonth?.month || '')));

      // Only the metadata list goes to KV now — small, well under any limit.
      await kv.set(statementsKey, nextStatements);

      return res.status(200).json({ ok: true, statement: nextRecord, statements: nextStatements });
    }

    if (req.method === 'DELETE' && action === 'delete') {
      const id = typeof req.query?.id === 'string' ? req.query.id : '';
      if (!id) return errorResponse(res, 400, 'id is required');

      const statements = await kv.getStrict(statementsKey);
      const existing = (Array.isArray(statements) ? statements : []).find((item) => item?.id === id);
      const nextStatements = (Array.isArray(statements) ? statements : []).filter((item) => item?.id !== id);
      await kv.set(statementsKey, nextStatements);
      // Both paths run: new records have a blob, pre-migration ones a KV copy.
      if (existing?.blobUrl) {
        try { await del(existing.blobUrl, { token: process.env.EPIPHANY2_READ_WRITE_TOKEN }); } catch { /* orphan blob beats a failed delete */ }
      }
      await kv.del(`statement-file:${id}`);

      return res.status(200).json({ ok: true, statements: nextStatements });
    }

    // Mark all reviewed: every row still in the review queue leaves it as is.
    if (req.method === 'PATCH' && action === 'mark-reviewed') {
      const statements = await kv.getStrict(statementsKey);
      const list = Array.isArray(statements) ? statements : [];
      const nextStatements = list.map((item) => (item?.transactions || []).some(needsReview)
        ? { ...item, transactions: item.transactions.map((txn) => (needsReview(txn) ? { ...txn, reviewed: true } : txn)) }
        : item);
      await kv.set(statementsKey, nextStatements);
      return res.status(200).json({ ok: true, statements: nextStatements });
    }

    if (req.method === 'PATCH' && action === 'edit-transaction') {
      const id = typeof req.body?.id === 'string' ? req.body.id : '';
      const txnId = typeof req.body?.transactionId === 'string' ? req.body.transactionId : '';
      const category = typeof req.body?.category === 'string' ? req.body.category : '';
      if (!id || !txnId || !category) {
        return errorResponse(res, 400, 'id, transactionId and category are required');
      }

      const statements = await kv.getStrict(statementsKey);
      const list = Array.isArray(statements) ? statements : [];
      const index = list.findIndex((item) => item?.id === id);
      if (index === -1) return errorResponse(res, 404, 'Statement not found');

      // The edited row sets the rule for its merchant. Every other row with the
      // same merchant key, in this statement or any other, takes the same category.
      const edited = (list[index].transactions || []).find((txn) => transactionId(txn) === txnId);
      const merchant = normalizeMerchant(edited?.description);
      const learnRule = merchant.length >= MIN_MERCHANT_KEY_LENGTH;
      const isChosen = (item, txn) =>
        (item?.id === id && transactionId(txn) === txnId) ||
        (learnRule && normalizeMerchant(txn?.description) === merchant);

      const nextStatements = list.map((item) => {
        const transactions = item?.transactions || [];
        if (!transactions.some((txn) => isChosen(item, txn))) return item;
        const nextTransactions = transactions.map((txn) => (isChosen(item, txn) ? { ...txn, category } : txn));
        return {
          ...item,
          transactions: nextTransactions,
          spendingMonth: summarizeTransactions(nextTransactions, item.filename),
        };
      });
      await kv.set(statementsKey, nextStatements);

      if (learnRule) {
        const rules = await loadCategoryRules(kv, session.userId);
        await kv.set(categoryRulesKey(session.userId), { ...rules, [merchant]: category });
      }

      return res.status(200).json({ ok: true, statement: nextStatements[index], statements: nextStatements });
    }

    return errorResponse(res, 405, 'Method not allowed');
  } catch (err) {
    console.error('[STATEMENTS] Unhandled error:', err?.message || err);
    return res.status(500).json({ error: 'Internal server error', statements: [] });
  }
}
