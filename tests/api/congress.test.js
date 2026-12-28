import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { parseIndex, parseTrades, xmlFromZip } from '../../server/api/congress.js';

const member = (last, type, date, id) => `<Member><Prefix>Hon.</Prefix><Last>${last}</Last><First>Pat</First><Suffix /><FilingType>${type}</FilingType><StateDst>CA11</StateDst><Year>2026</Year><FilingDate>${date}</FilingDate><DocID>${id}</DocID></Member>`;

function zip(name, content) {
  const data = deflateRawSync(Buffer.from(content));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([local, Buffer.from(name), data, central, Buffer.from(name), end]);
}

describe('congress', () => {
  it('reads the index out of the zip', () => {
    expect(xmlFromZip(zip('2026FD.xml', '<a>hi</a>'))).toBe('<a>hi</a>');
    expect(() => xmlFromZip(Buffer.from('<html>'))).toThrow('Not a zip');
  });

  it('keeps trade reports only, newest first', () => {
    const xml = member('Older', 'P', '1/9/2026', '20030001') + member('Annual', 'O', '5/15/2026', '10050000') + member('O&apos;Newer', 'P', '11/2/2026', '20030002');
    const list = parseIndex(xml, 2026);
    expect(list.map(r => r.name)).toEqual(["Pat O'Newer", 'Pat Older']);
    expect(list[1]).toMatchObject({ district: 'CA11', filedAt: '2026-01-09', filing: 'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/20030001.pdf' });
  });

  it('reads stock rows, with the ticker before the trade or wrapped into the amount', () => {
    const text = `SP Apple Inc. - Common Stock (AAPL) [ST] S (partial) 01/13/2026 01/14/2026 $1,001 - $15,000 F S: New
      JT Alphabet Inc. - Class A Common P 01/14/2026 01/15/2026 $250,001 - Stock (GOOGL) [ST] $500,000`;
    expect(parseTrades(text)).toEqual([
      { ticker: 'AAPL', type: 'sell', date: '2026-01-13', amount: '$1,001 - $15,000' },
      { ticker: 'GOOGL', type: 'buy', date: '2026-01-14', amount: '$250,001 - $500,000' },
    ]);
  });

  it('leaves out rows that are not stocks and never borrows a neighbour\'s ticker', () => {
    const text = `Apple Inc. (AAPL) [ST] P 01/13/2026 01/14/2026 $1,001 - $15,000
      US Treasury Note [GS] P 01/14/2026 01/15/2026 $1,001 - $15,000
      NVIDIA Corporation (NVDA) [OP] P 01/14/2026 01/15/2026 $1,001 - $15,000
      Microsoft (MSFT) [ST] S 01/14/2026 01/15/2026 $15,001 - $50,000`;
    expect(parseTrades(text).map(t => t.ticker)).toEqual(['AAPL', 'MSFT']);
    expect(parseTrades('')).toEqual([]);
  });
});
