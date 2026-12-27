import { describe, expect, it } from 'vitest';
import { parseStatementText, categorizeTransaction, summarizeTransactions, statementPeriod } from '../../server/api/statements-shared.js';

describe('statementPeriod', () => {
  const uploadedAt = '2026-11-03T00:00:00Z';

  it('uses the summary month, then the rows, then the file name', () => {
    expect(statementPeriod({ filename: 'Jan26.pdf', spendingMonth: { sortKey: '2026-02' } })).toBe('2026-02');
    expect(statementPeriod({ filename: 'tfsa.pdf', transactions: [{ date: '2026-10-03' }] })).toBe('2026-10');
    expect(statementPeriod({ filename: 'Jan26.pdf' })).toBe('2026-01');
    expect(statementPeriod({ filename: 'March_2026.pdf' })).toBe('2026-03');
    expect(statementPeriod({ filename: 'October.pdf', uploadedAt })).toBe('2026-10');
    expect(statementPeriod({ filename: 'December.pdf', uploadedAt })).toBe('2025-12');
  });

  it('gives nothing when no month is named', () => {
    expect(statementPeriod({ filename: 'statement.pdf', uploadedAt })).toBe('');
    expect(statementPeriod({ filename: 'market.pdf', uploadedAt })).toBe('');
  });
});

describe('categorizeTransaction', () => {
  it('returns null for income/deposits', () => {
    expect(categorizeTransaction('DIRECT DEPOSIT - PAYROLL')).toBeNull();
    expect(categorizeTransaction('Transfer In from Savings')).toBeNull();
    expect(categorizeTransaction('Interest Earned')).toBeNull();
  });

  it('returns null for credit card payments', () => {
    expect(categorizeTransaction('PAYMENT - THANK YOU / PAIEMENT - MERCI')).toBeNull();
    expect(categorizeTransaction('PAYMENT - THANK YOU')).toBeNull();
  });

  it('returns null for TFSA contributions, withdrawals, buys and sells', () => {
    expect(categorizeTransaction('TFSA Contribution')).toBeNull();
    expect(categorizeTransaction('TFSA Withdrawal')).toBeNull();
    expect(categorizeTransaction('TFSA Buy VFV ETF')).toBeNull();
    expect(categorizeTransaction('TFSA Sell XEQT')).toBeNull();
    // Without the TFSA prefix it is an ordinary bank line, and stays in spending.
    expect(categorizeTransaction('Withdrawal')).toBe('uncategorized');
    expect(categorizeTransaction('WITHDRAWAL BRANCH 0123')).toBe('uncategorized');
    expect(categorizeTransaction('BUY BUY BABY')).toBe('uncategorized');
    expect(categorizeTransaction('SHELL GAS LANGLEY BC')).toBe('gas');
    expect(categorizeTransaction('Best Buy')).toBe('tech');
    expect(categorizeTransaction('BUY-LOW FOODS #42 LANGLEY')).not.toBeNull();
    expect(categorizeTransaction('Buy Low Foods')).not.toBeNull();
    expect(categorizeTransaction('ABM WITHDRAWAL 1234')).toBe('atm_withdrawals');
  });

  it('categorizes food', () => {
    expect(categorizeTransaction('SUBWAY 23104 LANGLEY BC')).toBe('food');
    expect(categorizeTransaction("WENDY'S RESTAURANTS LANGLEY BC")).toBe('food');
    expect(categorizeTransaction('STARBUCKS #1234')).toBe('starbucks');
    expect(categorizeTransaction('CHIPOTLE #2899 LANGLEY BC')).toBe('food');
    expect(categorizeTransaction('FRESHSLICE-200ST MARKHAM ON')).toBe('food');
    expect(categorizeTransaction('DAIRY QUEEN #27304 OLO LANGLEY BC')).toBe('food');
  });

  it('categorizes shopping', () => {
    expect(categorizeTransaction('DOLLARAMA #1053 LANGLEY BC')).toBe('shopping');
    expect(categorizeTransaction('MARSHALLS #482 SURREY BC')).toBe('shopping');
    expect(categorizeTransaction('APPLE STORE R123 BURNABY BC')).toBe('shopping');
  });

  // Split out of the old catch-all 'shopping'/'food' buckets so the spending pie
  // shows the actual recurring lines instead of one vague wedge.
  it('splits groceries, pharmacy and coffee out of the generic buckets', () => {
    expect(categorizeTransaction('COSTCO WHOLESALE W259 LANGLEY BC')).toBe('groceries');
    expect(categorizeTransaction('WALMART.CA MISSISSAUGA ON')).toBe('groceries');
    expect(categorizeTransaction('WAL-MART #5853 SURREY BC')).toBe('groceries');
    expect(categorizeTransaction('REAL CDN SUPERSTORE #1 LANGLEY BC')).toBe('groceries');
    expect(categorizeTransaction('SAVE ON FOODS #992 LANGLEY BC')).toBe('groceries');
    expect(categorizeTransaction('SHOPPERS DRUG MART #28 LANGLEY BC')).toBe('pharmacy');
    expect(categorizeTransaction('LONDON DRUGS #43 LANGLEY BC')).toBe('pharmacy');
    expect(categorizeTransaction('TIM HORTONS #4821 SURREY BC')).toBe('coffee');
    expect(categorizeTransaction('JJ BEAN COFFEE ROASTERS VANCOUVER BC')).toBe('coffee');
    expect(categorizeTransaction('NETFLIX.COM')).toBe('subscriptions');
    expect(categorizeTransaction('SPOTIFY P0A1B2C3')).toBe('subscriptions');
    // Starbucks keeps its own dedicated bucket, not folded into coffee.
    expect(categorizeTransaction('STARBUCKS #1234')).toBe('starbucks');
  });

  it('categorizes alcohol', () => {
    expect(categorizeTransaction('RIDERS LIQUOR STORE LANGLEY BC')).toBe('liquor');
    expect(categorizeTransaction('SHOOTERS LIQUOR STORE SURREY BC')).toBe('liquor');
  });

  it('categorizes transit', () => {
    expect(categorizeTransaction('CHV40172 LANGLEY -208 LANGLEY BC')).toBe('transit');
  });

  it('categorizes cannabis', () => {
    expect(categorizeTransaction('420 CANNABIS - LANGLEY LANGLEY BC')).toBe('cannabis');
  });

  it('categorizes gas', () => {
    expect(categorizeTransaction('CHEVRON 43376 SURREY BC')).toBe('gas');
    expect(categorizeTransaction('SUPER SAVE GAS #87 LANGLEY BC')).toBe('gas');
  });

  it('categorizes pets', () => {
    expect(categorizeTransaction('HOMES ALIVE PET CENTRE EDMONTON AB')).toBe('pets');
  });

  it('categorizes vape', () => {
    expect(categorizeTransaction('THE VAPORY LANGLEY LANGLEY BC')).toBe('vape');
    expect(categorizeTransaction('VAPE STREET LANGLEY BC')).toBe('vape');
  });

  it('falls back to the plain word in a shop name', () => {
    expect(categorizeTransaction('HANA SUSHI #12')).toBe('food');
    expect(categorizeTransaction('WILLOWBROOK DENTAL')).toBe('health');
    expect(categorizeTransaction('PHOTON SUPPLY')).toBe('uncategorized'); // whole words only
  });

  it('returns uncategorized for unknown', () => {
    expect(categorizeTransaction('RANDOM STORE XYZ')).toBe('uncategorized');
  });
});

describe('parseStatementText - Wealthsimple format', () => {
  it('parses inline YYYY-MM-DD format', () => {
    const text = '2026-01-152026-01-15Coffee Shop-$4.50$995.50\n2026-01-162026-01-16Grocery Store-$55.00$940.50';
    const result = parseStatementText(text);
    expect(result).toHaveLength(2);
    expect(result[0].date).toBe('2026-01-15');
    expect(result[0].description).toBe('Coffee Shop');
    expect(result[0].amount).toBe(-4.5);
    expect(result[0].balance).toBe(995.5);
  });

  it('parses multi-line YYYY-MM-DD format', () => {
    const text = '2026-01-15\n2026-01-15\nCoffee Shop\n-$4.50\n$995.50';
    const result = parseStatementText(text);
    expect(result).toHaveLength(1);
    expect(result[0].description).toBe('Coffee Shop');
  });

  it('returns empty for unparseable text', () => {
    const result = parseStatementText('This is not a statement');
    expect(result).toEqual([]);
  });
});

describe('parseStatementText - TFSA statement', () => {
  const rows = [
    'Date Transaction Description Charged ($) Credit ($) Balance ($)',
    '2026-10-03 CONT Contribution (executed at 2026-10-03) $0.00 $500.00 $500.00',
    '2026-10-05 BUY VFV - Vanguard S&P 500 Index ETF: Bought 3.0000 shares',
    '(executed at 2026-10-04) $480.00 $0.00 $20.00',
    '2026-10-20 SELL XEQT - iShares Core Equity ETF: Sold 4.0000 shares (executed at 2026-10-19) $0.00 $1,120.00 $1,140.00',
    '2026-10-25 WITHDRAWAL Withdrawal (executed at 2026-10-25) $60.00 $0.00 $1,080.00',
  ];
  const text = ['Tax-Free Savings Account', ...rows].join('\n');

  it('reads contributions, buys, sells and withdrawals, wrapped rows included', () => {
    const result = parseStatementText(text);
    expect(result.map((t) => [t.date, t.description, t.amount, t.balance, t.category])).toEqual([
      ['2026-10-03', 'TFSA Contribution', 500, 500, null],
      ['2026-10-05', 'TFSA Buy VFV - Vanguard S&P 500 Index ETF: Bought 3.0000 shares', -480, 20, null],
      ['2026-10-20', 'TFSA Sell XEQT - iShares Core Equity ETF: Sold 4.0000 shares', 1120, 1140, null],
      ['2026-10-25', 'TFSA Withdrawal', -60, 1080, null],
    ]);
    expect(summarizeCashflow(result)).toEqual([{ month: '2026-10', in: 0, out: 0 }]);
  });

  it('reads the same rows with one column per line', () => {
    expect(parseStatementText(text.replace(/ (?=\$\d)/g, '\n'))).toEqual(parseStatementText(text));
  });

  it('keeps the filename as its month, so it never replaces a bank statement', () => {
    expect(summarizeTransactions(parseStatementText(text), 'tfsa-oct.pdf')).toMatchObject({ month: 'tfsa-oct', total: 0 });
  });

  it('ignores the layout when the statement is not a TFSA', () => {
    expect(parseStatementText(rows.join('\n'))).toEqual([]);
  });
});

describe('parseStatementText - Credit card format (RBC/TD/CIBC)', () => {
  it('parses MMM DD transaction lines with year from header', () => {
    const text = [
      'STATEMENT FROM FEB 12 TO MAR 11, 2026',
      'FEB 11 FEB 12 WALMART.CA MISSISSAUGA ON $130.24',
      'FEB 11 FEB 12 FRESHSLICE-200ST MARKHAM ON $10.50',
      'FEB 19 FEB 20 PAYMENT - THANK YOU / PAIEMENT - MERCI -$1,100.00',
    ].join('\n');

    const result = parseStatementText(text);
    expect(result.length).toBeGreaterThanOrEqual(2);

    const walmart = result.find(t => t.description.includes('WALMART'));
    expect(walmart).toBeDefined();
    expect(walmart.date).toBe('2026-02-11');
    expect(walmart.postedDate).toBe('2026-02-12');
    expect(walmart.amount).toBe(-130.24);
    expect(walmart.category).toBe('groceries');

    const freshslice = result.find(t => t.description.includes('FRESHSLICE'));
    expect(freshslice).toBeDefined();
    expect(freshslice.amount).toBe(-10.50);
    expect(freshslice.category).toBe('food');
  });

  it('excludes payment lines from categories', () => {
    const text = [
      'STATEMENT FROM FEB 12 TO MAR 11, 2026',
      'FEB 19 FEB 20 PAYMENT - THANK YOU / PAIEMENT - MERCI -$1,100.00',
    ].join('\n');

    const result = parseStatementText(text);
    const payment = result.find(t => t.description.includes('PAYMENT'));
    if (payment) {
      expect(payment.category).toBeNull();
    }
  });

  it('handles statement period year extraction variants', () => {
    const text1 = 'STATEMENT FROM JAN 01 TO JAN 31, 2025\nJAN 05 JAN 06 TEST STORE $10.00';
    const r1 = parseStatementText(text1);
    expect(r1.length).toBeGreaterThan(0);
    expect(r1[0].date).toBe('2025-01-05');

    const text2 = 'STATEMENT PERIOD JAN 1 TO FEB 1 2025\nJAN 15 JAN 16 TEST STORE $5.00';
    const r2 = parseStatementText(text2);
    if (r2.length > 0) {
      expect(r2[0].date).toMatch(/^2025-/);
    }
  });
});

describe('summarizeTransactions', () => {
  it('sums negative amounts by category', () => {
    const transactions = [
      { date: '2026-02-11', amount: -130.24, category: 'shopping' },
      { date: '2026-02-11', amount: -10.50, category: 'food' },
      { date: '2026-02-12', amount: -42.41, category: 'alcohol' },
      { date: '2026-02-13', amount: -125.98, category: 'shopping' },
    ];
    const summary = summarizeTransactions(transactions, 'test.pdf');
    expect(summary.total).toBe(309.13);
    expect(summary.categories.shopping).toBe(256.22);
    expect(summary.categories.food).toBe(10.50);
    expect(summary.categories.alcohol).toBe(42.41);
    expect(summary.month).toBe('Feb 2026');
    expect(summary.sortKey).toBe('2026-02');
  });

  it('ignores positive amounts and null categories', () => {
    const transactions = [
      { date: '2026-02-11', amount: 1100, category: null },
      { date: '2026-02-11', amount: -10.50, category: 'food' },
    ];
    const summary = summarizeTransactions(transactions, 'test.pdf');
    expect(summary.total).toBe(10.50);
    expect(summary.categories.food).toBe(10.50);
  });

  it('handles empty transactions', () => {
    const summary = summarizeTransactions([], 'empty.pdf');
    expect(summary.total).toBe(0);
    expect(summary.categories).toEqual({});
    expect(summary.month).toBe('empty');
  });

  // Regression: a credit-card cycle spanning two months (Jun 25 - Jul 24) was
  // labelled by its FIRST transaction, so the July statement came back as "Jun"
  // and the upload handler's month-keyed dedupe deleted the real June statement.
  it('names the statement after the month holding most transactions, not the first', () => {
    const julyCycle = [
      { date: '2026-06-26', amount: -12.00, category: 'food' },
      { date: '2026-06-28', amount: -20.00, category: 'food' },
      { date: '2026-07-02', amount: -30.00, category: 'shopping' },
      { date: '2026-07-09', amount: -15.00, category: 'food' },
      { date: '2026-07-18', amount: -25.00, category: 'gas' },
    ];
    const summary = summarizeTransactions(julyCycle, 'july.pdf');
    expect(summary.month).toBe('Jul 2026');
    expect(summary.sortKey).toBe('2026-07');
  });

  it('does not collide with the previous month when cycles overlap', () => {
    const june = summarizeTransactions([
      { date: '2026-05-27', amount: -10.00, category: 'food' },
      { date: '2026-06-05', amount: -10.00, category: 'food' },
      { date: '2026-06-19', amount: -10.00, category: 'food' },
    ], 'june.pdf');
    const july = summarizeTransactions([
      { date: '2026-06-26', amount: -10.00, category: 'food' },
      { date: '2026-07-05', amount: -10.00, category: 'food' },
      { date: '2026-07-19', amount: -10.00, category: 'food' },
    ], 'july.pdf');
    expect(june.month).toBe('Jun 2026');
    expect(july.month).toBe('Jul 2026');
    expect(june.month).not.toBe(july.month);
  });
});

describe('parseStatementText column layouts', () => {
  // pdf-parse mashed the columns together; unpdf and PDFKit put spaces between
  // them. One August 2026 upload parsed to zero rows until the regex allowed both.
  const mashed = ['DATEPOSTED DATEDESCRIPTIONAMOUNT (CAD)BALANCE (CAD)', '2026-08-012026-08-01Interest earned$0.11$1,234.67', '2026-07-312026-08-01Compass Web–$6.10$1,228.57'].join('\n');
  const spaced = ['DATE POSTED DATE DESCRIPTION AMOUNT (CAD) BALANCE (CAD)', '2026-08-01 2026-08-01 Interest earned $0.11 $1,234.67', '2026-07-31 2026-08-01 Compass Web –$6.10 $1,228.57'].join('\n');

  it('reads the same rows from both layouts', () => {
    const a = parseStatementText(mashed);
    const b = parseStatementText(spaced);
    expect(a).toHaveLength(2);
    expect(b).toEqual(a);
    expect(b[1]).toMatchObject({ date: '2026-07-31', postedDate: '2026-08-01', description: 'Compass Web', amount: -6.1, balance: 1228.57, category: 'transit' });
  });
});

import { summarizeCashflow, findInsights } from '../../server/api/statements-shared.js';

describe('summarizeCashflow', () => {
  const txns = [
    { date: '2026-08-02', description: 'DIRECT DEPOSIT PAYROLL', amount: 2000, category: null },
    { date: '2026-08-05', description: 'COSTCO #123', amount: -150, category: 'groceries' },
    { date: '2026-08-20', description: 'PAYMENT - THANK YOU', amount: 500, category: null },
    { date: '2026-09-02', description: 'INTERAC E-TRANSFER FROM SAM', amount: 40, category: null },
    { date: '2026-09-06', description: 'COSTCO #123', amount: -300, category: 'groceries' },
    { date: '2026-09-07', description: 'Transfer In from Savings', amount: 900, category: null },
  ];

  it('counts deposits and e-transfers in, skips card payments and own transfers', () => {
    expect(summarizeCashflow(txns)).toEqual([
      { month: '2026-08', in: 2000, out: 150 },
      { month: '2026-09', in: 40, out: 300 },
    ]);
  });

  it('keeps only the last N months', () => {
    expect(summarizeCashflow(txns, 1).map((r) => r.month)).toEqual(['2026-09']);
  });

  it('does not count TFSA contributions or sell proceeds as money in', () => {
    const tfsa = [
      { date: '2026-10-03', description: 'TFSA Contribution', amount: 500, category: null },
      { date: '2026-10-04', description: 'TFSA Buy VFV ETF', amount: -480, category: null },
      { date: '2026-10-20', description: 'TFSA Sell XEQT', amount: 120, category: null },
      { date: '2026-10-25', description: 'TFSA Withdrawal', amount: 60, category: null },
    ];
    expect(summarizeCashflow(tfsa)).toEqual([{ month: '2026-10', in: 0, out: 0 }]);
  });
});

describe('findInsights', () => {
  it('names the top merchant, the biggest category move and the total change', () => {
    const out = findInsights([
      { date: '2026-08-05', description: 'COSTCO #123', amount: -100, category: 'groceries' },
      { date: '2026-09-06', description: 'COSTCO #123', amount: -250, category: 'groceries' },
      { date: '2026-09-08', description: 'STARBUCKS 44', amount: -10, category: 'starbucks' },
    ]);
    expect(out.map((i) => i.kind)).toEqual(['top_merchant', 'category_move', 'total_change']);
    expect(out[0].title).toBe('Most went to Costco');
    expect(out[1]).toMatchObject({ title: 'groceries up', amount: 150 });
    expect(out[2].title).toBe('Spending up 160%');
  });

  it('returns nothing without spending', () => {
    expect(findInsights([])).toEqual([]);
  });
});

describe('review queue', async () => {
  const { needsReview, applyCategoryRules } = await import('../../server/api/statements-shared.js');

  it('leaves non-spending rows (null) out of review', () => {
    expect(needsReview({ category: null })).toBe(false);
    expect(needsReview({ category: 'uncategorized' })).toBe(true);
    expect(needsReview({ category: 'uncategorized', reviewed: true })).toBe(false);
    expect(needsReview({})).toBe(true);
  });

  it('re-categorizes stored uncategorized rows, rules still win', () => {
    const rows = [
      { description: 'Cash back - Prepaid card', category: 'uncategorized' },
      { description: 'GLENTEL WIRELESSWAVE LA', category: 'uncategorized' },
      { description: 'Berezan Lrs Willoughby', category: 'uncategorized' },
      { description: 'Mystery Shop 42', category: 'uncategorized', reviewed: true },
      { description: 'Telus Mobility', category: 'uncategorized' },
    ];
    const out = applyCategoryRules(rows, { 'telus mobility': 'phone' });
    expect(out.map((t) => t.category)).toEqual([null, 'tech', 'liquor', 'uncategorized', 'phone']);
    expect(out[3]).toBe(rows[3]);
  });
});
