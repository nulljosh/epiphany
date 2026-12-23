import { memo } from 'react';

// 5x7 dot glyphs, top row first. Each character is one row's five dots as a base-32 number.
// Same table as Shared/DotMatrixText.swift.
const GLYPHS = {
  0: 'ehjlphe', 1: '4c4444e', 2: 'eh1248v', 3: 'v2421he', 4: '26aiv22',
  5: 'vgu11he', 6: '68guhhe', 7: 'v124888', 8: 'ehhehhe', 9: 'ehhf12c',
  A: 'ehhvhhh', B: 'uhhuhhu', C: 'ehggghe', D: 'sihhhis', E: 'vgguggv',
  F: 'vgguggg', G: 'ehgnhhf', H: 'hhhvhhh', I: 'e44444e', J: '72222ic',
  K: 'hikokih', L: 'ggggggv', M: 'hrllhhh', N: 'hhpljhh', O: 'ehhhhhe',
  P: 'uhhuggg', Q: 'ehhhlid', R: 'uhhukih', S: 'fgge11u', T: 'v444444',
  U: 'hhhhhhe', V: 'hhhhha4', W: 'hhhllla', X: 'hha4ahh', Y: 'hhha444',
  Z: 'v1248gv', ' ': '0000000', $: '4fke5u4', '%': 'op248j3', '.': '00000cc',
  ',': '0000c48', '-': '000v000', '+': '044v440', '=': '00v0v00', '^': '4ah0000',
  '/': '01248g0', '&': 'cik8lid', '\u25B2': '044eevv', '\u25BC': 'vvee440',
};

// Text drawn in dots, like a Wall Street ticker tape. Anything without a glyph stays plain text.
const DotText = memo(({ text, height = 14 }) => {
  const chars = [...text.toUpperCase()];
  if (!chars.length || chars.some((c) => !GLYPHS[c])) return <span>{text}</span>;

  let dots = '';
  chars.forEach((c, i) => {
    [...GLYPHS[c]].forEach((digit, row) => {
      const bits = parseInt(digit, 32);
      for (let col = 0; col < 5; col++) {
        if (bits & (16 >> col)) dots += `M${i * 6 + col + 0.5} ${row + 0.5}h0`;
      }
    });
  });

  const columns = chars.length * 6 - 1;
  return (
    <svg
      role="img"
      aria-label={text}
      width={(columns * height) / 7}
      height={height}
      viewBox={`0 0 ${columns} 7`}
      style={{ display: 'block', flex: '0 0 auto' }}
    >
      <path d={dots} fill="none" stroke="currentColor" strokeWidth={0.85} strokeLinecap="round" />
    </svg>
  );
});

DotText.displayName = 'DotText';

export default DotText;
