export const SUMMARY_VERSION = 5;
// Version 5 only taught the parser a new layout (TFSA), so rows read by version 4 still stand.
export const ROWS_VERSION = 4;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONEY_RE = /^[–-]?\$?[\d,]+\.\d{2}$/;
// Columns arrive mashed together from pdf-parse and space-separated from unpdf
// and PDFKit, so every gap is optional whitespace.
const INLINE_RE = /^(\d{4}-\d{2}-\d{2})\s*(\d{4}-\d{2}-\d{2})\s*(.+?)\s*([–−-]?\$?[\d,]+\.\d{2})\s*(\$?[–−-]?[\d,]+\.\d{2})$/;

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const MONTH_NAMES = Object.keys(MONTHS).join('|');
const STATEMENT_YEAR_RE = /STATEMENT\s+(?:FROM|PERIOD)\s+\w+\.?\s+\d{1,2},?\s+(?:TO\s+)?\w+\.?\s+\d{1,2},?\s+(\d{4})/i;
const STATEMENT_YEAR_RE2 = /(?:STATEMENT|PERIOD)\s+.*?(\d{4})/i;
// TFSA activity by description. The "TFSA" prefix (parseTfsa adds it) is required, so a bank
// line like "Withdrawal" or a shop like "Buy-Low Foods" is never mistaken for it.
const TFSA_ACTIVITY_RE = /^tfsa\s+(contributions?|withdrawals?|buys?|sells?)\b/i;
// One TFSA statement row: date, activity code, description, charged, credit, balance.
// Long descriptions wrap, so this runs over the joined lines and stops at the next dated row.
const TFSA_MONEY = '([–−-]?\\$?[\\d,]+\\.\\d{2})';
const TFSA_ROW_RE = new RegExp(
  `(\\d{4}-\\d{2}-\\d{2})\\s*(cont(?:ribution)?|withdrawal|wd|buy|sell)\\b((?:(?!\\d{4}-\\d{2}-\\d{2}\\s*[a-z]{2}).)*?)\\s*${TFSA_MONEY}\\s*${TFSA_MONEY}\\s*${TFSA_MONEY}(?!\\d)`,
  'gi'
);
const TFSA_KINDS = { c: 'Contribution', w: 'Withdrawal', b: 'Buy', s: 'Sell' };
const CC_LINE_RE = new RegExp(
  `^(${MONTH_NAMES})\\.?\\s+(\\d{1,2})\\s+(${MONTH_NAMES})\\.?\\s+(\\d{1,2})\\s+(.+?)\\s+(-?\\$?[\\d,]+\\.\\d{2})$`,
  'i'
);

function parseMoney(raw) {
  if (typeof raw !== 'string') return null;
  const normalized = raw.replace(/[–−]/g, '-').replace(/\$/g, '').replace(/,/g, '').trim();
  const value = Number.parseFloat(normalized);
  return Number.isFinite(value) ? value : null;
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

function monthLabelFromDate(dateString) {
  const date = new Date(`${dateString}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? dateString
    : date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function monthDayToISO(monthAbbr, day, year) {
  const m = MONTHS[monthAbbr.toLowerCase().slice(0, 3)];
  if (m === undefined) return null;
  return `${year}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Picks the YYYY-MM the statement really belongs to: the month holding the most
// transactions. Returns a representative date string in that month, or '' if the
// list has no usable dates. Ties go to the later month.
function dominantMonthDate(transactions = []) {
  const counts = new Map();

  for (const txn of transactions) {
    const date = txn?.date;
    if (typeof date !== 'string' || !DATE_RE.test(date)) continue;
    const key = date.slice(0, 7);
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { count: 1, date });
  }

  let best = null;
  for (const [key, entry] of counts) {
    if (!best || entry.count > best.count || (entry.count === best.count && key > best.key)) {
      best = { key, count: entry.count, date: entry.date };
    }
  }

  return best?.date || '';
}

const GENERIC = [
  [/\b(restaurant|sushi|grill|bistro|diner|kitchen|bakery|ramen|pho|taco|burger|bbq|donair|shawarma|noodle|pub|eatery|deli)s?\b/, 'food'],
  [/\b(grocery|groceries|supermarket|produce|butcher)\b/, 'groceries'],
  [/\b(dental|dentist|clinic|medical|physio|optometry|optical|chiropractic)\b/, 'health'],
  [/\binsurance\b/, 'insurance'],
  [/\b(parking|taxi|uber|lyft|translink|bc ferries|bc transit)\b/, 'transit'],
  [/\b(cinema|cineplex|theatre|theater|steam|playstation|nintendo|xbox)\b/, 'entertainment'],
  [/\b(hardware|home depot|ikea|winners|value village|thrift|books?|bookstore|clothing|shoes|amazon|amzn)\b/, 'shopping'],
];

export function categorizeTransaction(description = '') {
  const lower = description.toLowerCase();

  if (
    lower.includes('direct deposit') ||
    lower.includes('transfer in') ||
    lower.includes('interest earned') ||
    lower.includes('cash back') ||
    lower.includes('cashback')
  ) {
    return null;
  }

  if (lower.includes('payment') && (lower.includes('thank you') || lower.includes('merci') || lower.includes('paiement'))) return null;

  // TFSA activity: contributions, withdrawals, buys and sells move money between
  // the account and its holdings. Not spending, so no category and no review.
  if (TFSA_ACTIVITY_RE.test(description)) return null;
  if (lower.includes('e-transfer') || lower.includes('interac e-transfer')) return 'etransfer_friends';
  if (lower.includes('abm withdrawal') || lower.includes('atm withdrawal') || lower.includes('cash withdrawal')) return 'atm_withdrawals';
  // Internal account-to-account moves (e.g. funding the prepaid card) are not
  // spending — the card's purchases already appear as their own transactions.
  if (lower.includes('transfer out')) return null;
  if (lower.includes('transfer')) return 'inter_account';
  if (lower.includes('starbucks')) return 'starbucks';
  if (lower.includes('telus') || lower.includes('rogers') || lower.includes('bell mobility') || lower.includes('fido') || lower.includes('koodo') || lower.includes('freedom mobile') || lower.includes('shaw') || lower.includes('bc hydro') || lower.includes('fortis')) return 'utilities';
  if (lower.includes('glentel') || lower.includes('wirelesswave') || lower.includes('best buy') || lower.includes('memory express')) return 'tech';
  if (/\blrs\b/.test(lower) || lower.includes('bcl ') || lower.includes('bc liquor')) return 'liquor';
  if (lower.includes('subway') || lower.includes('wendy') || lower.includes('dominos') || lower.includes('pizza') || lower.includes("mcdonald") || lower.includes("triple o") || lower.includes("tripple o") || lower.includes("a&w") || lower.includes("chachi") || lower.includes('chipotle') || lower.includes('firehouse') || lower.includes('dairy queen') || lower.includes('freshslice') || lower.includes("moreno")) return 'food';
  if (lower.includes('apple.com') || lower.includes('mac mini') || lower.includes('macbook') || lower.includes('apple computer')) return 'tech';
  // ponytail: groceries, pharmacy and coffee used to fall into the generic
  // 'shopping'/'food' buckets, which is why the pie chart read as vague — the
  // largest recurring lines were invisible inside a catch-all wedge. These three
  // must stay ABOVE the 'shopping' and generic-food checks or they'd be swallowed.
  if (lower.includes('costco') || lower.includes('walmart') || lower.includes('wal-mart') || lower.includes('save on') || lower.includes('save-on') || lower.includes('nofrills') || lower.includes('no frills') || lower.includes('real cdn') || lower.includes('superstore') || lower.includes('safeway') || lower.includes('t&t') || lower.includes('freshco') || lower.includes('iga ') || lower.includes('produce')) return 'groceries';
  if (lower.includes('shoppers') || lower.includes('london drugs') || lower.includes('pharmacy') || lower.includes('rexall') || lower.includes('pharmasave')) return 'pharmacy';
  if (lower.includes('tim horton') || lower.includes('blenz') || lower.includes('jj bean') || lower.includes('waves coffee') || lower.includes('coffee') || lower.includes('cafe') || lower.includes('espresso')) return 'coffee';
  if (lower.includes('netflix') || lower.includes('spotify') || lower.includes('icloud') || lower.includes('youtube premium') || lower.includes('disney') || lower.includes('crave') || lower.includes('patreon') || lower.includes('prime video')) return 'subscriptions';
  if (lower.includes('apple store') || lower.includes('dollarama') || lower.includes('marshalls') || lower.includes('homesense') || lower.includes('langley toy') || lower.includes('super fantastic') || lower.includes('mcfrugal')) return 'shopping';
  if (lower.includes('vapory') || lower.includes('vape street')) return 'vape';
  if (lower.includes('liquor') || lower.includes('shooter')) return 'liquor';
  if (lower.includes('cannabis') || lower.includes('420')) return 'cannabis';
  if (lower.includes('snaptrade') || lower.includes('claude') || lower.includes('anthropic') || lower.includes('openai') || lower.includes('chatgpt') || lower.includes('twilio') || lower.includes('codex')) return 'apps';
  if (lower.includes('compass') || lower.includes('chv')) return 'transit';
  if (lower.includes('chevron') || lower.includes('super save gas') || lower.includes('petro') || lower.includes('esso') || lower.includes('shell')) return 'gas';
  if (lower.includes('homes alive') || lower.includes('pet')) return 'pets';
  if (lower.includes('coin laundry') || lower.includes("kim's coin")) return 'laundry';
  if (lower.includes('club')) return 'fitness';
  if (lower.includes('bclc')) return 'entertainment';
  if (lower.includes('lordco') || lower.includes('auto')) return 'auto';
  if (lower.includes('accounting') || lower.includes('trinity')) return 'services';
  // Last resort, for shops nobody listed: the plain word in the name usually says what it is.
  for (const [re, category] of GENERIC) if (re.test(lower)) return category;
  return 'uncategorized';
}

function parseWealthsimple(lines) {
  const transactions = [];

  for (const line of lines) {
    const m = INLINE_RE.exec(line);
    if (!m) continue;
    const amount = parseMoney(m[4]);
    const balance = parseMoney(m[5]);
    if (amount === null || balance === null) continue;
    const description = m[3].trim();
    transactions.push({
      date: m[1],
      postedDate: m[2],
      description,
      amount,
      balance,
      category: categorizeTransaction(description),
    });
  }

  if (transactions.length > 0) return transactions;

  for (let i = 0; i < lines.length - 4; i += 1) {
    if (!DATE_RE.test(lines[i]) || !DATE_RE.test(lines[i + 1])) continue;
    if (!MONEY_RE.test(lines[i + 3]) || !MONEY_RE.test(lines[i + 4])) continue;

    const amount = parseMoney(lines[i + 3]);
    const balance = parseMoney(lines[i + 4]);

    if (amount === null || balance === null) continue;

    transactions.push({
      date: lines[i],
      postedDate: lines[i + 1],
      description: lines[i + 2],
      amount,
      balance,
      category: categorizeTransaction(lines[i + 2]),
    });

    i += 4;
  }

  return transactions;
}

function parseTfsa(lines) {
  const text = lines.join(' ');
  if (!/\bTFSA\b|tax-free savings account/i.test(text)) return [];

  return [...text.matchAll(TFSA_ROW_RE)].map((m) => {
    const detail = m[3].replace(/\(executed at[^)]*\)/i, '').replace(/^\s*(contribution|withdrawal)\b/i, '').trim();
    const description = `TFSA ${TFSA_KINDS[m[2][0].toLowerCase()]} ${detail}`.trim();
    return {
      date: m[1],
      postedDate: m[1],
      description,
      amount: roundMoney(Math.abs(parseMoney(m[5])) - Math.abs(parseMoney(m[4]))),
      balance: parseMoney(m[6]),
      category: categorizeTransaction(description),
    };
  });
}

function parseCreditCard(lines, fullText) {
  let year = null;
  const yearMatch = STATEMENT_YEAR_RE.exec(fullText) || STATEMENT_YEAR_RE2.exec(fullText);
  if (yearMatch) year = parseInt(yearMatch[1], 10);
  if (!year) year = new Date().getFullYear();

  const transactions = [];

  for (const line of lines) {
    const m = CC_LINE_RE.exec(line);
    if (!m) continue;

    const date = monthDayToISO(m[1], parseInt(m[2], 10), year);
    const postedDate = monthDayToISO(m[3], parseInt(m[4], 10), year);
    if (!date || !postedDate) continue;

    const description = m[5].trim();
    const rawAmount = m[6];
    const amount = parseMoney(rawAmount);
    if (amount === null) continue;

    // Credit card: positive amounts are charges, negative are payments/credits
    // Normalize to negative = spending for consistency with bank statements
    const normalizedAmount = rawAmount.startsWith('-') ? amount : -amount;

    transactions.push({
      date,
      postedDate,
      description,
      amount: normalizedAmount,
      balance: null,
      category: categorizeTransaction(description),
    });
  }

  return transactions;
}

export function parseStatementText(text = '') {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/^page \d+ of \d+$/i.test(line))
    .filter((line) => !line.startsWith('Wealthsimple Payments Inc.'))
    .filter((line) => line !== 'DATE' && line !== 'POSTED DATE' && line !== 'DESCRIPTION' && line !== 'AMOUNT (CAD)' && line !== 'BALANCE (CAD)')
    .filter((line) => !line.startsWith('DATEPOSTED DATE'));

  const wealthsimple = parseWealthsimple(lines);
  if (wealthsimple.length > 0) return wealthsimple;

  const tfsa = parseTfsa(lines);
  if (tfsa.length > 0) return tfsa;

  const creditCard = parseCreditCard(lines, text);
  if (creditCard.length > 0) return creditCard;

  return [];
}

// Merchant key for "fix it once": store numbers, dates and a trailing province or
// city code are dropped, so TIM HORTONS #1234 VANCOUVER BC and TIM HORTONS #77 match.
export const MIN_MERCHANT_KEY_LENGTH = 3;

export function normalizeMerchant(description = '') {
  const tokens = String(description)
    .toUpperCase()
    .replace(/\d{1,4}[/.-]\d{1,2}(?:[/.-]\d{1,4})?/g, ' ')
    .replace(/#/g, ' ')
    .replace(/[^A-Z&' ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  while (tokens.length > 1 && /^[A-Z]{2}$/.test(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(' ').toLowerCase();
}

// rules maps a merchant key to the category the user chose for it. Returns the
// same transaction objects when nothing changes, so callers can detect a no-op.
// The review queue: rows nothing could categorize that the person hasn't waved through yet.
// A null category means "not spending" (deposits, card payments, transfers, cash back), so it never needs review;
// only 'uncategorized', or a legacy row with no category at all, does.
export const needsReview = (txn) => (txn?.category === undefined || txn?.category === 'uncategorized') && !txn?.reviewed;

export function applyCategoryRules(transactions = [], rules = {}) {
  if (!rules || typeof rules !== 'object') return transactions;
  return transactions.map((txn) => {
    // Rows saved before the keyword list grew get another look, so the review queue shrinks on its own.
    const auto = txn?.category === 'uncategorized' && !txn?.reviewed ? categorizeTransaction(txn.description) : txn?.category;
    const key = normalizeMerchant(txn?.description);
    const next = key.length >= MIN_MERCHANT_KEY_LENGTH && Object.hasOwn(rules, key) ? rules[key] : auto;
    return next === txn?.category ? txn : { ...txn, category: next };
  });
}

// Charges that repeat. Within a merchant key, charges are split into amount bands
// (within 15%), so two plans at one gym are two rows and a price change starts a
// new band. A band counts when it spans 2+ months, about once per month, with a gap
// near a month or a year. Coffee shops fail the once-a-month test.
// The month a statement is listed under, as YYYY-MM, or '' if nothing says. spendingMonth.month is
// the upload dedupe key and falls back to the file name, so lists use this instead.
export function statementPeriod(statement) {
  const sortKey = statement?.spendingMonth?.sortKey;
  if (/^\d{4}-\d{2}$/.test(sortKey || '')) return sortKey;
  const dated = dominantMonthDate(statement?.transactions || []);
  if (dated) return dated.slice(0, 7);

  // No dated rows: read the file name (October.pdf, Jan26.pdf, March_2026.pdf).
  const named = /(?<![a-z])(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])(?:[\s_.-]*(20\d{2}|\d{2})(?!\d))?/i.exec(statement?.filename || '');
  if (!named) return '';
  const month = MONTHS[named[1].toLowerCase().slice(0, 3)] + 1;
  let year = named[2] ? Number(named[2].length === 2 ? `20${named[2]}` : named[2]) : 0;
  if (!year) {
    // A name with no year means the latest such month before the upload.
    const uploaded = new Date(statement?.uploadedAt || '');
    if (Number.isNaN(uploaded.getTime())) return '';
    year = uploaded.getUTCFullYear() - (month > uploaded.getUTCMonth() + 1 ? 1 : 0);
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function summarizeTransactions(transactions = [], filename = '') {
  const filtered = transactions.filter((txn) => typeof txn?.amount === 'number' && txn.category && txn.amount < 0);
  const categories = {};

  for (const txn of filtered) {
    const delta = roundMoney(-txn.amount);
    categories[txn.category] = roundMoney((categories[txn.category] || 0) + delta);
  }

  const cleanCategories = Object.fromEntries(
    Object.entries(categories).filter(([, amount]) => Math.abs(amount) >= 0.01)
  );

  // ponytail: the statement's month is the month MOST of its transactions fall in,
  // not the first one's. A credit-card cycle runs mid-month to mid-month (e.g.
  // Jun 25 - Jul 24), so keying off `filtered[0].date` labelled the July statement
  // "Jun" — and since the upload handler dedupes by this month string, uploading
  // July then silently deleted June and replaced it. That is the "June was fine,
  // July no luck" bug. Ties break to the later month (statements are named for the
  // month they close in).
  // TFSA rows don't name a month: the upload dedupe would then replace that month's
  // bank statement with the TFSA one. A TFSA statement keeps its filename instead.
  const periodDate = dominantMonthDate(
    (filtered.length > 0 ? filtered : transactions).filter((txn) => !TFSA_ACTIVITY_RE.test(txn?.description || ''))
  );
  const sortKey = periodDate ? periodDate.slice(0, 7) : filename;
  const month = periodDate ? monthLabelFromDate(periodDate) : filename.replace(/\.pdf$/i, '');
  const total = roundMoney(Object.values(cleanCategories).reduce((sum, amount) => sum + amount, 0));

  return {
    month,
    sortKey,
    total,
    categories: cleanCategories,
    source: filename,
    // Bumped to 4 when the month became the dominant month rather than the first
    // transaction's, and to 5 when TFSA statements became readable. refreshStoredStatements
    // re-parses anything below ROWS_VERSION, and empty statements below this.
    version: SUMMARY_VERSION,
    importedAt: new Date().toISOString(),
  };
}

// Money that came in: anything positive except card payments and moves between
// your own accounts. ponytail: description heuristic; a refund counts as money in
// until statements carry an account tag.
// TFSA contributions, withdrawals and sell proceeds are moves between your own accounts or holdings, not income.
const NOT_INCOME = /payment|paiement|transfer (in|from)|internal/i;
export function isMoneyIn(txn) {
  if (TFSA_ACTIVITY_RE.test(txn.description || '')) return false;
  return txn.amount > 0 && (/e-?transfer/i.test(txn.description) || !NOT_INCOME.test(txn.description || ''));
}

// Money in vs spending per calendar month, oldest first, last `months` months with data.
export function summarizeCashflow(transactions = [], months = 6) {
  const byMonth = {};
  for (const txn of transactions) {
    if (typeof txn?.amount !== 'number' || !DATE_RE.test(txn?.date || '')) continue;
    const key = txn.date.slice(0, 7);
    const row = (byMonth[key] ||= { month: key, in: 0, out: 0 });
    if (txn.amount < 0 && txn.category) row.out = roundMoney(row.out - txn.amount);
    else if (isMoneyIn(txn)) row.in = roundMoney(row.in + txn.amount);
  }
  return Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month)).slice(-months);
}

// The saved names that read badly on a card. Same words as SpendGroup.label in the apps.
const CATEGORY_NAMES = { etransfer_friends: 'E-transfers', atm_withdrawals: 'Cash', inter_account: 'Own accounts' };

// Up to three plain lines about the latest month: where the money went, what moved most, the overall change.
export function findInsights(transactions = []) {
  const spend = transactions.filter((t) => typeof t?.amount === 'number' && t.amount < 0 && t.category && DATE_RE.test(t.date || ''));
  const monthsSeen = [...new Set(spend.map((t) => t.date.slice(0, 7)))].sort();
  const latest = monthsSeen.at(-1);
  if (!latest) return [];
  const prev = monthsSeen.at(-2);
  const label = (m) => monthLabelFromDate(`${m}-01`).split(' ')[0];
  const sumBy = (month, keyFn) => {
    const out = {};
    for (const t of spend) if (t.date.startsWith(month)) out[keyFn(t)] = roundMoney((out[keyFn(t)] || 0) - t.amount);
    return out;
  };
  const insights = [];

  const merchants = Object.entries(sumBy(latest, (t) => normalizeMerchant(t.description))).sort((a, b) => b[1] - a[1]);
  const titleCase = (text) => text.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  if (merchants[0]?.[0]) insights.push({ kind: 'top_merchant', title: `Most went to ${titleCase(merchants[0][0])}`, amount: merchants[0][1], month: latest, detail: `in ${label(latest)}` });

  if (prev) {
    const now = sumBy(latest, (t) => t.category);
    const before = sumBy(prev, (t) => t.category);
    // Uncategorized moving says nothing about your habits, so it never makes a card.
    const moves = [...new Set([...Object.keys(now), ...Object.keys(before)])].filter((c) => c !== 'uncategorized')
      .map((c) => [c, roundMoney((now[c] || 0) - (before[c] || 0))])
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    const [cat, delta] = moves[0] || [];
    if (cat && Math.abs(delta) >= 20) {
      insights.push({ kind: 'category_move', title: `${CATEGORY_NAMES[cat] || cat.replace(/_/g, ' ')} ${delta > 0 ? 'up' : 'down'}`, amount: Math.abs(delta), month: latest, detail: `vs ${label(prev)}` });
    }
    const total = (o) => Object.values(o).reduce((s, v) => s + v, 0);
    const t0 = total(before), t1 = total(now);
    if (t0 > 0) {
      const pct = Math.round(((t1 - t0) / t0) * 100);
      if (pct !== 0) insights.push({ kind: 'total_change', title: `Spending ${pct > 0 ? 'up' : 'down'} ${Math.abs(pct)}%`, amount: roundMoney(t1), month: latest, detail: `${label(latest)} vs ${label(prev)}` });
    }
  }
  return insights;
}
