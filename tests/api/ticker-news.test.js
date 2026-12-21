import { describe, it, expect } from 'vitest';
import { aboutTicker } from '../../server/api/_ticker-news.js';

describe('aboutTicker', () => {
  it("drops another company's story that only shares the word", () => {
    expect(aboutTicker('Baidu: Its Market Cap Barely Covers The Net Cash (NASDAQ:BIDU) - Seeking Alpha', 'NET')).toBe(false);
  });
  it('keeps our own, by ticker or by name', () => {
    expect(aboutTicker('Cloudflare (NET) Stock Is Up 7.6% Today', 'NET')).toBe(true);
    expect(aboutTicker('Is Cloudflare Stock a Buy After Its AI Agreement?', 'NET')).toBe(true);
    expect(aboutTicker('eBay raises its outlook', 'EBAY')).toBe(true);
    expect(aboutTicker('Anything (AMZN)', 'cloudflare')).toBe(true);
  });
});
