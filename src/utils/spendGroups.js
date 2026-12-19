// Statement categories are fine-grained (starbucks, coffee, vape, etransfer_friends) because budget lines link to them.
// Nobody wants to read twenty of them, so everything on screen is rolled up into these nine groups, each with its own
// fixed colour. Display only: the saved categories never change. Mirrors SpendGroup in Shared/SpendGroups.swift.
export const SPEND_GROUPS = [
  { key: 'Food', color: '#30D158', from: ['food', 'coffee', 'starbucks'] },
  { key: 'Groceries', color: '#1E8E3E', from: ['groceries'] },
  { key: 'Housing', color: '#0071e3', from: ['housing', 'rent'] },
  { key: 'Bills', color: '#8E8E93', from: ['utilities', 'insurance', 'subscriptions', 'apps', 'services', 'laundry'] },
  { key: 'Shopping', color: '#FF6482', from: ['shopping', 'tech', 'pets'] },
  { key: 'Transport', color: '#FF9F0A', from: ['transport', 'transit', 'gas', 'auto'] },
  { key: 'Health', color: '#7CC4FF', from: ['health', 'pharmacy', 'fitness'] },
  { key: 'Fun', color: '#FF453A', from: ['entertainment', 'vape', 'vaping', 'alcohol', 'liquor', 'cannabis'] },
  { key: 'Transfers', color: '#A2845E', from: ['transfers', 'inter_account', 'etransfer_friends', 'atm_withdrawals'] },
];

const BY_CATEGORY = Object.fromEntries(SPEND_GROUPS.flatMap((g) => g.from.map((c) => [c, g.key])));
export const GROUP_COLORS = Object.fromEntries(SPEND_GROUPS.map((g) => [g.key, g.color]));

/** The group a category belongs to, or null when nobody has sorted it yet (uncategorized, other, unknown). */
export const spendGroup = (category) => BY_CATEGORY[String(category || '').toLowerCase()] ?? null;

/** One month's categories as groups, biggest first, plus what is still unsorted. Shares are of the sorted money only. */
export function groupSpending(categories = {}) {
  const sums = {};
  let unsorted = 0;
  for (const [category, amount] of Object.entries(categories)) {
    if (!(amount > 0)) continue;
    const group = spendGroup(category);
    if (group) sums[group] = (sums[group] || 0) + amount;
    else unsorted += amount;
  }
  const total = Object.values(sums).reduce((s, v) => s + v, 0);
  const rows = Object.entries(sums).sort((a, b) => b[1] - a[1])
    .map(([name, amount]) => ({ name, amount, share: amount / total, color: GROUP_COLORS[name] }));
  return { rows, unsorted };
}
