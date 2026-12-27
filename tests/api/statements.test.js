import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../../server/api/_cors.js', () => ({ applyCors: vi.fn() }));
vi.mock('../../server/api/_ratelimit.js', () => ({ checkRateLimit: vi.fn().mockResolvedValue(true) }));
vi.mock('../../server/api/auth-helpers.js', () => ({
  getSessionUser: vi.fn().mockResolvedValue({ userId: 'user-1' }),
  errorResponse: (res, status, message) => res.status(status).json({ error: message }),
}));

const store = new Map();
const kvMock = {
  get: vi.fn((key) => Promise.resolve(store.get(key) ?? null)),
  set: vi.fn((key, value) => { store.set(key, value); return Promise.resolve('OK'); }),
  del: vi.fn((key) => { store.delete(key); return Promise.resolve(1); }),
};
kvMock.getStrict = kvMock.get;
vi.mock('../../server/api/_kv.js', () => ({ getKv: vi.fn().mockResolvedValue(kvMock) }));

// Statement PDFs live in the blob store, apart from the user record, which only holds the
// metadata list now. Blob is stubbed in-memory so the handler's put/get/del
// round-trip is exercised without network.
const blobStore = new Map();
vi.mock('../../server/api/_blob.js', () => ({
  put: vi.fn((pathname, buffer) => {
    const url = `https://blob.test/${pathname}`;
    blobStore.set(url, Buffer.from(buffer));
    return Promise.resolve({ url, pathname });
  }),
  del: vi.fn((url) => { blobStore.delete(url); return Promise.resolve(); }),
  get: vi.fn((url) => {
    const buffer = blobStore.get(url);
    if (!buffer) return Promise.resolve(null);
    return Promise.resolve({
      stream: (async function* stream() { yield buffer; })(),
    });
  }),
}));

vi.mock('../../server/api/statements-data.js', () => ({
  getStatementsPayload: vi.fn(),
  summarizeStatementBuffer: vi.fn().mockResolvedValue({
    spendingMonth: { month: 'Feb 2026', sortKey: '2026-02', total: 10 },
    transactions: [{ date: '2026-02-11', description: 'Test', amount: -10, category: 'food' }],
  }),
}));

const { checkRateLimit } = await import('../../server/api/_ratelimit.js');
const { summarizeStatementBuffer } = await import('../../server/api/statements-data.js');
const handler = (await import('../../server/api/statements.js')).default;

function mockRes() {
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  return res;
}

function mockReq({ method = 'GET', query = {}, body = {} } = {}) {
  return { method, query, body, headers: {}, socket: {} };
}

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue(true);
  summarizeStatementBuffer.mockResolvedValue({
    spendingMonth: { month: 'Feb 2026', sortKey: '2026-02', total: 10 },
    transactions: [{ date: '2026-02-11', description: 'Test', amount: -10, category: 'food' }],
  });
});

describe('statements upload handler', () => {
  it('uploads a new statement successfully', async () => {
    const req = mockReq({
      method: 'POST',
      query: { action: 'upload' },
      body: { filename: 'feb.pdf', contentBase64: Buffer.from('pdf-bytes').toString('base64') },
    });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.statement.filename).toBe('feb.pdf');
    expect(res.body.statements).toHaveLength(1);
  });

  // The iPhone sends the text PDFKit read along with the PDF. These are the lines
  // ios/Tests/TopSpendingTests.swift reads out of a made-up PDF; keep the two in step.
  it('saves the rows of a sample statement sent the way the iPhone sends it', async () => {
    const real = await vi.importActual('../../server/api/statements-data.js');
    summarizeStatementBuffer.mockImplementationOnce(real.summarizeStatementBuffer);
    const text = [
      'DATE POSTED DATE DESCRIPTION AMOUNT (CAD) BALANCE (CAD)',
      '2026-03-02 2026-03-02 Direct deposit from Sample Employer $1,500.00 $1,900.00',
      '2026-03-05 2026-03-06 Sample Grocery Store –$54.25 $1,845.75',
      '2026-03-09 2026-03-10 Sample Coffee Shop –$4.50 $1,841.25',
    ].join('\n');
    const res = mockRes();

    await handler(
      mockReq({
        method: 'POST',
        query: { action: 'upload' },
        body: { filename: 'sample.pdf', contentBase64: Buffer.from('pdf-bytes').toString('base64'), text },
      }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.statements).toHaveLength(1);
    const [saved] = res.body.statements;
    expect(saved.transactions.map((t) => [t.date, t.description, t.amount, t.balance, t.category])).toEqual([
      ['2026-03-02', 'Direct deposit from Sample Employer', 1500, 1900, null],
      ['2026-03-05', 'Sample Grocery Store', -54.25, 1845.75, 'groceries'],
      ['2026-03-09', 'Sample Coffee Shop', -4.5, 1841.25, 'coffee'],
    ]);
    expect(saved.spendingMonth).toMatchObject({ month: 'Mar 2026', total: 58.75, categories: { groceries: 54.25, coffee: 4.5 } });
    expect(store.get('statements:user-1')).toEqual(res.body.statements);
  });

  // The one that actually matters: these are bank statements. A public blob URL
  // is a data breach, and 'public' is the value the avatar endpoint uses, so
  // it's exactly the wrong thing to copy-paste. Fail loudly if it regresses.
  it('stores the PDF as a private blob, never public', async () => {
    const { put } = await import('../../server/api/_blob.js');
    await handler(
      mockReq({
        method: 'POST',
        query: { action: 'upload' },
        body: { filename: 'feb.pdf', contentBase64: Buffer.from('pdf-bytes').toString('base64') },
      }),
      mockRes()
    );

    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][2]).toMatchObject({ access: 'private' });
    // And the raw PDF must not have been written into KV alongside it.
    expect([...store.keys()].some((k) => k.startsWith('statement-file:'))).toBe(false);
  });

  it('replaces the existing statement for the same month (dedup)', async () => {
    const upload = (filename) => handler(
      mockReq({
        method: 'POST',
        query: { action: 'upload' },
        body: { filename, contentBase64: Buffer.from('pdf-bytes').toString('base64') },
      }),
      mockRes()
    );

    await upload('feb-v1.pdf');
    const res2 = mockRes();
    await handler(
      mockReq({
        method: 'POST',
        query: { action: 'upload' },
        body: { filename: 'feb-v2.pdf', contentBase64: Buffer.from('pdf-bytes').toString('base64') },
      }),
      res2
    );

    expect(res2.statusCode).toBe(200);
    expect(res2.body.statements).toHaveLength(1);
    expect(res2.body.statements[0].filename).toBe('feb-v2.pdf');
  });

  // Regression: an unparseable PDF made summarizeStatementBuffer return a null
  // spendingMonth, and the dedupe filter dereferenced `.month` on it -> 500. The
  // upload was lost and its blob orphaned, which is what "June/July never landed"
  // looked like from the client.
  it('still stores a statement whose PDF could not be parsed', async () => {
    summarizeStatementBuffer.mockResolvedValueOnce({ spendingMonth: null, transactions: [] });
    const req = mockReq({
      method: 'POST',
      query: { action: 'upload' },
      body: { filename: 'jun.pdf', contentBase64: Buffer.from('unreadable').toString('base64') },
    });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.statements).toHaveLength(1);
    expect(res.body.statements[0].filename).toBe('jun.pdf');
    expect(res.body.statements[0].spendingMonth).toBeTruthy();
  });

  it('rejects upload missing filename or contentBase64', async () => {
    const req = mockReq({ method: 'POST', query: { action: 'upload' }, body: { filename: '' } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/required/);
  });

  it('rejects upload when rate limited', async () => {
    checkRateLimit.mockResolvedValueOnce(false);
    const req = mockReq({
      method: 'POST',
      query: { action: 'upload' },
      body: { filename: 'feb.pdf', contentBase64: 'abc' },
    });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(429);
  });

  it('returns 401 when there is no session', async () => {
    const { getSessionUser } = await import('../../server/api/auth-helpers.js');
    getSessionUser.mockResolvedValueOnce(null);
    const req = mockReq({ method: 'GET' });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(401);
  });
});

describe('stored statements after a parser update', () => {
  it('re-parses an empty older statement once and leaves one with rows alone', async () => {
    const bank = {
      id: 'jan', filename: 'jan.pdf',
      transactions: [{ date: '2026-01-05', description: 'Mystery Shop', amount: -5, category: 'uncategorized', reviewed: true }],
      spendingMonth: { month: 'Jan 2026', sortKey: '2026-01', total: 5, categories: {}, version: 4 },
    };
    const tfsa = {
      id: 'tfsa', filename: 'tfsa.pdf', transactions: [],
      spendingMonth: { month: 'tfsa', sortKey: 'tfsa.pdf', total: 0, categories: {}, version: 4 },
    };
    store.set('statements:user-1', [bank, tfsa]);
    const contentBase64 = Buffer.from('pdf-bytes').toString('base64');
    store.set('statement-file:jan', { contentBase64 });
    store.set('statement-file:tfsa', { contentBase64 });
    const rows = [{ date: '2026-10-03', description: 'TFSA Contribution', amount: 500, category: null }];
    summarizeStatementBuffer.mockResolvedValue({
      spendingMonth: { ...tfsa.spendingMonth, version: 5 },
      transactions: rows,
    });

    await handler(mockReq(), mockRes());
    const res = mockRes();
    await handler(mockReq(), res);

    expect(res.statusCode).toBe(200);
    expect(summarizeStatementBuffer).toHaveBeenCalledTimes(1);
    expect(res.body.statements.find((s) => s.id === 'tfsa').transactions).toEqual(rows);
    expect(res.body.statements.find((s) => s.id === 'jan')).toEqual({ ...bank, period: '2026-01' });
  });
});

describe('categorization that sticks', () => {
  const txnId = (t) => `${t.date}|${t.description}|${t.amount}`;
  const tim = (date, description, amount = -6.5) => ({ date, description, amount, category: 'uncategorized' });

  beforeEach(() => {
    store.set('statements:user-1', [
      {
        id: 'jan', filename: 'jan.pdf',
        transactions: [tim('2026-01-05', 'TIM HORTONS #4412 VANCOUVER BC'), tim('2026-01-09', 'SHELL 0045', -60)],
        spendingMonth: { month: 'Jan 2026', sortKey: '2026-01', total: 66.5, categories: {}, version: 4 },
      },
      {
        id: 'feb', filename: 'feb.pdf',
        transactions: [tim('2026-02-03', 'TIM HORTONS #77 VANCOUVER BC', -4.2)],
        spendingMonth: { month: 'Feb 2026', sortKey: '2026-02', total: 4.2, categories: {}, version: 4 },
      },
    ]);
  });

  it('applies a merchant edit to every statement and stores the rule', async () => {
    const jan = store.get('statements:user-1')[0];
    const res = mockRes();
    await handler(
      mockReq({
        method: 'PATCH',
        query: { action: 'edit-transaction' },
        body: { id: 'jan', transactionId: txnId(jan.transactions[0]), category: 'dining' },
      }),
      res
    );

    expect(res.statusCode).toBe(200);
    const [janNext, febNext] = res.body.statements;
    expect(janNext.transactions[0].category).toBe('dining');
    expect(janNext.transactions[1].category).toBe('uncategorized');
    expect(febNext.transactions[0].category).toBe('dining');
    expect(febNext.spendingMonth.categories).toEqual({ dining: 4.2 });
    expect(store.get('category-rules:user-1')).toEqual({ 'tim hortons vancouver': 'dining' });
  });

  it('applies the stored rule to a statement uploaded later', async () => {
    store.set('category-rules:user-1', { 'tim hortons vancouver': 'dining' });
    summarizeStatementBuffer.mockResolvedValueOnce({
      spendingMonth: { month: 'Mar 2026', sortKey: '2026-03', total: 3, categories: {}, version: 4 },
      transactions: [tim('2026-03-12', 'TIM HORTONS #9 VANCOUVER BC', -3)],
    });
    const res = mockRes();
    await handler(
      mockReq({
        method: 'POST',
        query: { action: 'upload' },
        body: { filename: 'mar.pdf', contentBase64: Buffer.from('pdf-bytes').toString('base64') },
      }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.statement.transactions[0].category).toBe('dining');
    expect(res.body.statement.spendingMonth.categories).toEqual({ dining: 3 });
  });

  it('does not learn a rule from a description with no merchant text', async () => {
    store.set('statements:user-1', [
      {
        id: 'jan', filename: 'jan.pdf',
        transactions: [tim('2026-01-05', '#4412 01/05'), tim('2026-01-06', '#99')],
        spendingMonth: { month: 'Jan 2026', sortKey: '2026-01', total: 13, categories: {}, version: 4 },
      },
    ]);
    const jan = store.get('statements:user-1')[0];
    const res = mockRes();
    await handler(
      mockReq({
        method: 'PATCH',
        query: { action: 'edit-transaction' },
        body: { id: 'jan', transactionId: txnId(jan.transactions[0]), category: 'dining' },
      }),
      res
    );

    expect(res.body.statements[0].transactions.map((t) => t.category)).toEqual(['dining', 'uncategorized']);
    expect(store.has('category-rules:user-1')).toBe(false);
  });

  it('marks every row in the review queue reviewed and leaves categorized rows alone', async () => {
    store.get('statements:user-1')[0].transactions[1].category = 'gas';
    const res = mockRes();
    await handler(mockReq({ method: 'PATCH', query: { action: 'mark-reviewed' }, body: {} }), res);
    const [jan, feb] = res.body.statements;
    expect(jan.transactions.map((t) => !!t.reviewed)).toEqual([true, false]);
    expect(feb.transactions[0].reviewed).toBe(true);
    expect(store.get('statements:user-1')[1].transactions[0].reviewed).toBe(true);
  });
});
