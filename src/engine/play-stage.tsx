'use client';

import { useEffect, useRef, useState } from 'react';
import { Gamepad2, X } from 'lucide-react';
import { Button } from '../ui/button/button';
import { joystick } from './play';
import { PlayEngine, type EngineStatus, type PlayCharacter, type PlayWorld } from './play-engine';
import styles from './play.module.css';

// StarBlocks stage view: the engine's canvas, a loading or error line over it, and on touch screens a
// joystick (left thumb) and a jump button (right thumb). Dragging anywhere else turns the camera.

/** The controls, said once for keys and once for touch. The engine also reads a connected gamepad. */
export const CONTROLS = {
  keys: 'W A S D or the arrow keys to move, drag to look, Shift to run, Space to jump. A gamepad works too.',
  touch: 'The stick moves, drag to look, Jump jumps. A gamepad works too.',
} as const;
export const IN_CONTROL = "You're in control. Walk around, then press Record to film.";
const HINT_KEY = 'starblocks.hint-dismissed';

export type PlayStageProps = {
  world: PlayWorld | null;
  character: PlayCharacter | null;
  label: string;
  /** The engine, once it exists: for Back to start and recording the canvas. */
  onEngine?: (engine: PlayEngine | null) => void;
  /** What is on the stage, by name, for people (the label) and for checks (data attributes). */
  names?: { world: string; character: string };
  /** Open on a Play button and the controls, then a one-time hint (StarBlocks; not shared links). */
  guide?: boolean;
  playing?: boolean;
  paused?: boolean;
  editing?: boolean;
  onReady?: (ready: boolean) => void;
};

export function PlayStage({ world, character, label, onEngine, names, guide = false, playing = false, paused = false, editing = false, onReady }: PlayStageProps) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<PlayEngine | null>(null);
  const [status, setStatus] = useState<EngineStatus>({ loading: null, error: null, speed: 0, gait: 'idle' });
  const [knob, setKnob] = useState<{ x: number; y: number; amount: number } | null>(null);
  const [touch, setTouch] = useState(false);
  const [started, setStarted] = useState(!guide);
  const [hint, setHint] = useState(false);
  const play = () => {
    setStarted(true);
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(HINT_KEY) === '1';
    } catch {}
    setHint(!dismissed);
    host.current?.focus({ preventScroll: true });
  };
  const dismissHint = () => {
    setHint(false);
    try {
      window.localStorage.setItem(HINT_KEY, '1');
    } catch {}
    host.current?.focus({ preventScroll: true });
  };
  const onEngine$ = useRef(onEngine);
  useEffect(() => {
    onEngine$.current = onEngine;
  });

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const e = new PlayEngine(el, setStatus, label);
    engine.current = e;
    onEngine$.current?.(e);
    const coarse = window.matchMedia('(pointer: coarse)');
    const sync = () => setTouch(coarse.matches);
    sync();
    coarse.addEventListener('change', sync);
    return () => {
      coarse.removeEventListener('change', sync);
      onEngine$.current?.(null);
      e.dispose();
      engine.current = null;
    };
    // The engine lives as long as the view; worlds, characters and labels are passed in below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => void engine.current?.setWorld(world), [world]);
  useEffect(() => void engine.current?.setCharacter(character), [character]);
  useEffect(() => engine.current?.setLabel(label), [label]);

  useEffect(() => {
    const e = engine.current;
    onReady?.(Boolean(e?.ready));
  }, [onReady, status, world?.key, character?.key]);
  useEffect(() => {
    engine.current?.pause(paused);
  }, [paused]);
  // The joystick: its centre is fixed; the knob follows the thumb within the ring.
  const stick = useRef<{ id: number; cx: number; cy: number; radius: number } | null>(null);
  useEffect(() => {
    const reset = () => {
      stick.current = null;
      setKnob(null);
    };
    if (paused || editing) reset();
    window.addEventListener('blur', reset);
    return () => window.removeEventListener('blur', reset);
  }, [paused, editing]);
  const moveKnob = (e: React.PointerEvent) => {
    const s = stick.current;
    if (!s || s.id !== e.pointerId || !engine.current) return;
    const dx = e.clientX - s.cx;
    const dy = e.clientY - s.cy;
    engine.current.setStick(joystick(dx, dy, s.radius));
    const len = Math.hypot(dx, dy);
    const k = len > s.radius ? s.radius / len : 1;
    setKnob({ x: dx * k, y: dy * k, amount: Math.round(Math.min(1, len / s.radius) * 100) });
  };
  const endKnob = (e: React.PointerEvent) => {
    if (stick.current?.id !== e.pointerId) return;
    stick.current = null;
    if (engine.current) engine.current.setStick({ x: 0, y: 0, run: false });
    setKnob(null);
  };

  return (
    <div
      ref={host}
      className={styles.stage}
      tabIndex={0}
      data-world={names?.world}
      data-character={names?.character}
      data-state={status.error ? 'error' : status.loading ? 'loading' : 'ready'}
      aria-label={editing ? label + '. Drag props to move them. Scroll or pinch to zoom.' : `${label}. ${CONTROLS.keys}`}
    >
      {(status.loading || status.error) && (
        <p className={status.error ? styles.error : styles.status} role="status">
          {status.error ?? status.loading}
        </p>
      )}
      {!started && !playing && !status.error && (
        <div className={styles.start}>
          <Button variant="primary" onClick={play}>
            <Gamepad2 size={16} aria-hidden="true" /> Play
          </Button>
          <p className={styles.controlsGuide}>{touch ? CONTROLS.touch : CONTROLS.keys}</p>
        </div>
      )}
      {started && !playing && hint && !status.loading && !status.error && (
        <div className={styles.inControl} role="status">
          <span>{IN_CONTROL}</span>
          <button type="button" className={styles.hintClose} onClick={dismissHint} aria-label="Dismiss the hint">
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      {!editing && (started || playing) && touch && (
        <>
          <div
            className={styles.stick}
            role="slider"
            aria-label="Move"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={knob?.amount ?? 0}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (stick.current) return;
              const r = e.currentTarget.getBoundingClientRect();
              stick.current = { id: e.pointerId, cx: r.left + r.width / 2, cy: r.top + r.height / 2, radius: r.width / 2 };
              e.currentTarget.setPointerCapture(e.pointerId);
              moveKnob(e);
            }}
            onPointerMove={moveKnob}
            onPointerUp={endKnob}
            onPointerCancel={endKnob}
            onLostPointerCapture={endKnob}
          >
            <span className={styles.knob} style={{ transform: `translate(${knob?.x ?? 0}px, ${knob?.y ?? 0}px)` }} />
          </div>
          <button
            type="button"
            className={styles.jump}
            onPointerDown={(e) => {
              e.stopPropagation();
              engine.current?.jump();
            }}
          >
            Jump
          </button>
        </>
      )}
    </div>
  );
}
