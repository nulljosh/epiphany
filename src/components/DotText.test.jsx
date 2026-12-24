import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DotText from './DotText';

describe('DotText', () => {
  it('draws one dot per lit cell and keeps the text readable to assistive tech', () => {
    const { container } = render(<DotText text="-" />);
    expect(screen.getByRole('img', { name: '-' })).toBeTruthy();
    expect(container.querySelector('path').getAttribute('d')).toBe('M0.5 3.5h0M1.5 3.5h0M2.5 3.5h0M3.5 3.5h0M4.5 3.5h0');
  });

  it('has a glyph for everything the ticker shows', () => {
    const { container } = render(<DotText text={'ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789 $.,-+=^/&%\u25B2\u25BC'} />);
    expect(container.querySelector('svg')).toBeTruthy();
  });

  it('falls back to plain text for a character it cannot draw', () => {
    const { container } = render(<DotText text="A#" />);
    expect(container.querySelector('svg')).toBeNull();
    expect(container.textContent).toBe('A#');
  });
});
