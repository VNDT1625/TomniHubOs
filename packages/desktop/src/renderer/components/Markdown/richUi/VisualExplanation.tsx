/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useMemo, useState } from 'react';
import type { RichUiDiagram, RichUiMicrosim } from './richUiSpec';

const tone = (value: 'neutral' | 'info' | 'success' | 'warning' | undefined): string => value ?? 'neutral';

/** Host-drawn architecture/process diagram. Model data only selects nodes and links. */
export const VisualDiagram: React.FC<{ diagram: RichUiDiagram }> = ({ diagram }) => (
  <section className='tomni-visual-diagram' data-testid='visual-diagram' aria-label={diagram.title}>
    <svg viewBox='0 0 1000 560' role='img' aria-label={diagram.title}>
      <defs>
        <marker id='tomni-visual-arrow' markerWidth='10' markerHeight='10' refX='8' refY='3' orient='auto'>
          <path d='M0,0 L0,6 L9,3 z' className='tomni-visual-diagram-arrow' />
        </marker>
      </defs>
      {diagram.edges.map((edge) => {
        const from = diagram.nodes.find((node) => node.id === edge.from)!;
        const to = diagram.nodes.find((node) => node.id === edge.to)!;
        return <line key={`${edge.from}-${edge.to}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} markerEnd='url(#tomni-visual-arrow)' className='tomni-visual-diagram-edge' />;
      })}
      {diagram.nodes.map((node) => (
        <g key={node.id} transform={`translate(${node.x - 90} ${node.y - 34})`} className={`tomni-visual-diagram-node tone-${tone(node.tone)}`}>
          <rect width='180' height='68' rx='12' />
          <text x='90' y='30' textAnchor='middle'>{node.label}</text>
          {node.description && <text x='90' y='49' textAnchor='middle' className='tomni-visual-diagram-detail'>{node.description}</text>}
        </g>
      ))}
    </svg>
    {diagram.legend.length > 0 && <ul className='tomni-visual-legend'>{diagram.legend.map((item) => <li key={item}>{item}</li>)}</ul>}
  </section>
);

const trajectory = (speed: number, angleDeg: number, gravity: number): string => {
  const angle = angleDeg * Math.PI / 180;
  const vx = speed * Math.cos(angle);
  const vy = speed * Math.sin(angle);
  const time = (2 * vy) / gravity;
  const points = Array.from({ length: 41 }, (_, index) => {
    const t = time * index / 40;
    const x = vx * t;
    const y = Math.max(0, vy * t - gravity * t * t / 2);
    return [80 + x * 22, 410 - y * 22] as const;
  });
  return points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
};

/** Bounded projectile microsim with visible assumptions and parameter-to-view binding. */
export const ProjectileMicrosim: React.FC<{ simulation: RichUiMicrosim }> = ({ simulation }) => {
  const [speed, setSpeed] = useState(simulation.speed);
  const [angle, setAngle] = useState(simulation.angleDeg);
  const path = useMemo(() => trajectory(speed, angle, simulation.gravity), [speed, angle, simulation.gravity]);
  const angleRad = angle * Math.PI / 180;
  const flight = 2 * speed * Math.sin(angleRad) / simulation.gravity;
  const range = speed * Math.cos(angleRad) * flight;
  const height = speed * speed * Math.sin(angleRad) ** 2 / (2 * simulation.gravity);
  return <section className='tomni-microsim' data-testid='projectile-microsim' aria-label={simulation.title}>
    <header><strong>{simulation.title}</strong><p>{simulation.prompt}</p></header>
    <svg viewBox='0 0 640 460' role='img' aria-label='Projectile trajectory changes with launch speed and angle'>
      <line x1='55' y1='410' x2='600' y2='410' className='tomni-microsim-axis' />
      <line x1='80' y1='430' x2='80' y2='45' className='tomni-microsim-axis' />
      <path d={path} className='tomni-microsim-path' />
      <circle cx='80' cy='410' r='10' className='tomni-microsim-object' />
    </svg>
    <div className='tomni-microsim-controls'>
      <label>Speed: <output>{speed} m/s</output><input aria-label='Launch speed' type='range' min='4' max='20' value={speed} onChange={(event) => setSpeed(Number(event.target.value))} /></label>
      <label>Angle: <output>{angle}°</output><input aria-label='Launch angle' type='range' min='10' max='80' value={angle} onChange={(event) => setAngle(Number(event.target.value))} /></label>
    </div>
    <dl className='tomni-microsim-observables'><div><dt>Range</dt><dd>{range.toFixed(1)} m</dd></div><div><dt>Peak height</dt><dd>{height.toFixed(1)} m</dd></div><div><dt>Flight time</dt><dd>{flight.toFixed(2)} s</dd></div></dl>
    <p className='tomni-microsim-assumption'>Assumptions: {simulation.assumptions.join('; ')}.</p>
  </section>;
};