import { Dial } from './controls';
import { useEffect, useMemo, useState } from 'react';
import type { PlayEngine } from '../engine/play-engine';
import type { FilmMove } from '../engine/stage-camera';
import type { Plan } from '../engine/worldshop-plan';

type Props = {
  engine: PlayEngine;
  plan: Plan;
  move: FilmMove;
  seconds: number;
  strength: number;
  locked: boolean;
};

type Reading = ReturnType<PlayEngine['monitor']>;

function sameReading(a: Reading, b: Reading) {
  return (
    Math.abs(a.x - b.x) < 1e-4 &&
    Math.abs(a.z - b.z) < 1e-4 &&
    Math.abs(a.heading - b.heading) < 1e-4 &&
    Math.abs(a.cx - b.cx) < 1e-4 &&
    Math.abs(a.cz - b.cz) < 1e-4 &&
    Math.abs(a.height - b.height) < 1e-4 &&
    Math.abs(a.yaw - b.yaw) < 1e-4 &&
    Math.abs(a.halfAngle - b.halfAngle) < 1e-4 &&
    Math.abs(a.progress - b.progress) < 1e-4 &&
    a.path.length === b.path.length &&
    Math.abs(a.path[0][0] - b.path[0][0]) < 1e-4 &&
    Math.abs(a.path[a.path.length - 1][0] - b.path[b.path.length - 1][0]) < 1e-4 &&
    Math.abs(a.path[a.path.length - 1][1] - b.path[b.path.length - 1][1]) < 1e-4
  );
}

export function Monitor({ engine, plan, move, seconds, strength, locked }: Props) {
  const [view, setView] = useState(() => engine.monitor(move, strength));
  const travel = move !== 'none' && move !== 'locked';
  useEffect(() => {
    const read = () => {
      const next = engine.monitor(move, strength);
      setView((prev) => (sameReading(prev, next) ? prev : next));
    };
    read();
    const timer = window.setInterval(read, 80);
    return () => {
      clearInterval(timer);
      engine.previewFrame('none', 0, 1);
    };
  }, [engine, move, strength, locked, seconds]);
  const propRects = useMemo(
    () =>
      plan.objects.map((o) => (
        <rect
          key={o.id}
          x={-o.w / 2}
          y={-o.d / 2}
          width={o.w}
          height={o.d}
          rx={0.06}
          transform={`translate(${o.x} ${-o.y}) rotate(${-o.rot})`}
          fill="var(--text-muted)"
          opacity="0.36"
        />
      )),
    [plan.objects],
  );
  const { x, z, heading, path, cx, cz, height, yaw, halfAngle, progress } = view;
  const radius = Math.max(5, ...path.map(([a, b]) => Math.hypot(a - x, b - z)), Math.hypot(cx - x, cz - z)) * 1.24;
  const unit = radius / 74;
  const dist = Math.max(radius, Math.hypot(cx - x, cz - z) * 1.38);
  const cone = [-1, 1].map((s) => [cx - dist * Math.sin(yaw + s * halfAngle), cz - dist * Math.cos(yaw + s * halfAngle)].join(','));
  const setFrame = (v: number) => {
    engine.previewFrame(move, v, strength);
    setView(engine.monitor(move, strength));
  };
  return (
    <section className="monitor" aria-label="Director’s monitor">
      <Dial title="Orbit angle" value={Math.round((((yaw * 180) / Math.PI) % 360 + 360) % 360)}
        range={[0, 359, 1]} unit="°" change={(degrees) => {
          engine.orbitShot(degrees);
          setView(engine.monitor(move, strength));
        }} />
      <div className="line">
        <h3>Shot path</h3>
        <span>Lens height {height.toFixed(1)} m</span>
      </div>
      <svg
        role="img"
        aria-label="Overhead view of the actor, camera and planned route"
        viewBox={`${x - 1.6 * radius} ${z - radius} ${3.2 * radius} ${2 * radius}`}
      >
        <rect
          x={0}
          y={-plan.room.depth}
          width={plan.room.width}
          height={plan.room.depth}
          fill="var(--surface-muted)"
          stroke="var(--border)"
          strokeWidth={unit}
        />
        {propRects}
        <polygon points={`${cx},${cz} ${cone.join(' ')}`} fill="var(--accent)" fillOpacity=".18" stroke="var(--accent)" strokeWidth={unit} />
        <polyline
          points={path.map((p) => p.join(',')).join(' ')}
          fill="none"
          stroke="var(--foreground)"
          strokeWidth={unit * 1.6}
          strokeDasharray={unit * 3}
        />
        <g transform={`translate(${x} ${z}) rotate(${180 - (heading * 180) / Math.PI}) scale(${unit})`}>
          <path d="M0 -10 7 6 0 4 -7 6Z" fill="#ff983a" stroke="#371600" strokeWidth="1.2" />
        </g>
        <g
          transform={`translate(${cx} ${cz}) rotate(${(-yaw * 180) / Math.PI}) scale(${unit})`}
          fill="var(--accent)"
          stroke="var(--background)"
          strokeWidth="1.6"
        >
          <path d="M-5 -9H5L2 -3H-2Z" />
          <rect x="-8" y="-4" width="16" height="10" rx="2" />
        </g>
      </svg>
      {travel && (
        <>
          <label className="dial">
            Playhead
            <output>
              {(progress * seconds).toFixed(1)} / {seconds} s
            </output>
            <input
              type="range"
              aria-label="Shot playhead"
              onPointerUp={(e) => e.currentTarget.blur()}
              value={Math.round(progress * 1000)}
              min={0}
              max={1000}
              onChange={(e) => setFrame(e.currentTarget.valueAsNumber / 1000)}
            />
          </label>
          <div className="line">
            <span>{locked ? 'Live shot' : progress ? 'Preview frame' : 'Drag to check framing'}</span>
            <button className="text" disabled={!progress || locked} onClick={() => setFrame(0)}>
              Rewind
            </button>
          </div>
        </>
      )}
    </section>
  );
}
