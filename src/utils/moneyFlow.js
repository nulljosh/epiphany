// One month's money as a flow: what came in on the left, where it went on the right. Pure sizes in pixels, so the
// drawing in MoneyFlow.jsx stays a drawing and the sums can be tested.
const NEUTRAL = '#8E8E93';

/** Money in for a spending month ("Nov 2026") from the cashflow rows ({ month: "2026-11", in, out }), or 0. */
export function moneyInFor(label, cashflow = []) {
  const row = cashflow.find((m) => new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) === label);
  return row?.in > 0 ? row.in : 0;
}

/**
 * Nodes and ribbons. Both sides add up to the same total: money left over is a place it went, and spending past what
 * came in has its own source, so nothing is stretched or hidden.
 */
export function moneyFlow(moneyIn, { rows = [], unsorted = 0 }, { size = 200, slot = 20 } = {}) {
  const spent = rows.reduce((s, r) => s + r.amount, 0) + unsorted;
  const total = Math.max(moneyIn, spent);
  if (!(total > 0)) return null;
  const scale = size / total;
  const left = moneyIn - spent;
  const targets = [
    ...rows.map(({ name, amount, color }) => ({ name, amount, color })),
    ...(unsorted > 0 ? [{ name: 'Not sorted yet', amount: unsorted, color: NEUTRAL }] : []),
    ...(left > 0.005 ? [{ name: 'Left over', amount: left, color: '#00B8A9' }] : []),
  ];
  let y = 0;
  let from = 0;
  for (const node of targets) {  // a small category still gets a whole line for its label
    const h = node.amount * scale;
    const room = Math.max(slot, h + 4);
    Object.assign(node, { h, y: y + (room - h) / 2, mid: y + room / 2, from });
    y += room;
    from += h;
  }
  const height = Math.max(y, size);
  const top = (height - size) / 2;
  for (const node of targets) node.from += top;
  const sources = [
    ...(moneyIn > 0 ? [{ name: 'Money in', amount: moneyIn, y: top, h: moneyIn * scale }] : []),
    ...(left < -0.005 ? [{ name: 'Over what came in', amount: -left, y: top + moneyIn * scale, h: -left * scale }] : []),
  ];
  return { sources, targets, height, total, left };
}

/** A ribbon from (0, a) to (100, b), h thick at both ends. */
export const ribbon = (a, b, h) => `M0,${a} C50,${a} 50,${b} 100,${b} L100,${b + h} C50,${b + h} 50,${a + h} 0,${a + h} Z`;
