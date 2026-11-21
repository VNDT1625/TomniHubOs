import React from 'react';
import type { RealtimeCandle } from '@/common/types/platform/realtimeContent';

type Props = { candles: readonly RealtimeCandle[]; title: string };

/** Draw only complete, finite OHLC candles supplied by the Main-owned market provider. */
export const RealtimeCandleChart: React.FC<Props> = ({ candles, title }) => {
  const valid = candles
    .filter(
      (item) =>
        [item.open, item.high, item.low, item.close].every(Number.isFinite) &&
        item.high >= Math.max(item.open, item.close, item.low) &&
        item.low <= Math.min(item.open, item.close, item.high)
    )
    .slice(-100);
  if (valid.length < 2) return null;
  const floor = Math.min(...valid.map((item) => item.low));
  const ceiling = Math.max(...valid.map((item) => item.high));
  const span = ceiling - floor || 1;
  const step = 592 / valid.length;
  const width = Math.max(1, Math.min(step * 0.65, 9));
  const y = (value: number): number => 176 - ((value - floor) / span) * 150;
  return (
    <div className='realtime-history-chart realtime-candle-chart'>
      <svg viewBox='0 0 640 200' preserveAspectRatio='xMidYMid meet' role='img' aria-label={title}>
        <line x1='24' y1='176' x2='616' y2='176' stroke='currentColor' strokeOpacity='0.2' />
        {valid.map((candle, i) => {
          const x = 24 + (i + 0.5) * step;
          const rising = candle.close >= candle.open;
          const color = rising ? '#2c9e78' : '#d96868';
          const top = Math.min(y(candle.open), y(candle.close));
          const height = Math.max(1.4, Math.abs(y(candle.open) - y(candle.close)));
          return (
            <g key={`${candle.time}-${i}`}>
              <line x1={x} x2={x} y1={y(candle.high)} y2={y(candle.low)} stroke={color} strokeWidth='1.5' />
              <rect x={x - width / 2} y={top} width={width} height={height} fill={color} />
            </g>
          );
        })}
      </svg>
      <div className='realtime-history-legend'>
        <span>{new Date(valid[0]!.time).toLocaleDateString()}</span>
        <span>
          {floor.toLocaleString()} – {ceiling.toLocaleString()}
        </span>
        <span>{new Date(valid[valid.length - 1]!.time).toLocaleDateString()}</span>
      </div>
    </div>
  );
};
