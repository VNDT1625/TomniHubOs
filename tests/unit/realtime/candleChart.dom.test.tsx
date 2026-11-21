import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RealtimeCandleChart } from '../../../packages/desktop/src/renderer/pages/realtime/focus/RealtimeCandleChart';

describe('Provider-only OHLCV chart', () => {
  it('draws only real candles and exposes an accessible chart title', () => {
    const { container } = render(
      <RealtimeCandleChart
        title='Bitcoin OHLC'
        candles={[
          { time: '2026-10-15T00:00:00Z', open: 100, high: 105, low: 98, close: 104, volume: 500 },
          { time: '2026-10-16T00:00:00Z', open: 104, high: 108, low: 102, close: 103, volume: 600 },
        ]}
      />
    );
    expect(screen.getByRole('img', { name: 'Bitcoin OHLC' })).toBeTruthy();
    expect(container.querySelectorAll('svg rect')).toHaveLength(2);
  });
  it('does not fabricate a chart when the provider has insufficient or invalid candles', () => {
    const { container } = render(
      <RealtimeCandleChart
        title='No provider history'
        candles={[{ time: '2026-10-15T00:00:00Z', open: 100, high: 90, low: 110, close: 103 }]}
      />
    );
    expect(container.querySelector('svg')).toBeNull();
  });
});
