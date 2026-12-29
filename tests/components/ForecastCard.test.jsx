import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ForecastCard from '../../src/components/ForecastCard.jsx';

const horizon = (key, label, high, replay = null) => ({
  key, label, vol: 0.66, source: 'options', odds: 0.42, replay,
  points: [[154, 154, 154, 154, 154], [45, 90, 134, 200, high]],
});
const t = { text: '#000', textSecondary: '#666' };

describe('ForecastCard', () => {
  it('shows a year by default, switches length, and says when there is too little history to replay', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ price: 154, drift: 0.08, days: 26, horizons: [horizon('1m', '1 month', 212), horizon('1y', '1 year', 398)] }) }));
    render(<ForecastCard symbol="ANT" t={t} />);
    expect(await screen.findByText(/\$45.* to \$398/)).toBeTruthy();
    expect(screen.getByText(/Only 26 days of history/)).toBeTruthy();
    expect(screen.queryByText(/Replaying/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1 month' }));
    expect(screen.getByText(/\$45.* to \$212/)).toBeTruthy();
  });

  it('draws nothing when there is no forecast', async () => {
    global.fetch = vi.fn(async () => ({ ok: false }));
    const { container } = render(<ForecastCard symbol="ZZZ" t={t} />);
    await Promise.resolve();
    expect(container.innerHTML).toBe('');
  });
});
