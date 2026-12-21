// A ticker that is also an ordinary word brings in other companies' stories: "NET" found
// "Baidu: Its Market Cap Barely Covers The Net Cash (NASDAQ:BIDU)". Drop a title when it names another ticker
// in brackets and only uses ours as a plain word. Titles that say neither stay, so "eBay" still counts for EBAY.
export function aboutTicker(title, ticker) {
  if (!/^[A-Z]{2,5}$/.test(ticker)) return true;
  const t = String(title);
  if (new RegExp(`\\b${ticker}\\b`).test(t)) return true;
  return !/\((?:[A-Za-z]+:\s?)?[A-Z]{1,5}(?:[.-][A-Z])?\)/.test(t);
}
