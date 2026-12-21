// How well a command bar entry fits what was typed: 3 starts with it, 2 contains it, 1 has every word somewhere, 0 no.
// It used to accept the letters in order anywhere, so "apple" found "Appalachian State vs. Middle Tennessee".
export function commandMatch(query, text) {
  const q = query.trim().toLowerCase();
  const t = String(text).toLowerCase();
  if (!q) return 0;
  if (t.startsWith(q)) return 3;
  if (t.includes(q)) return 2;
  return q.split(/\s+/).every((word) => t.includes(word)) ? 1 : 0;
}
