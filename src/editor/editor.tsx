'use client';

import '../ui/foundation.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Box,
  Boxes,
  Check,
  Clapperboard,
  Grid3X3,
  Maximize,
  Minimize,
  MousePointer2,
  RotateCcw,
  RotateCw,
  MapPin,
  Bot,
  Undo2,
  Redo2,
  Square,
  Play,
  PersonStanding,
  Camera,
  LockKeyhole,
  LockKeyholeOpen,
  Map,
  Orbit,
  Scan,
  Hand,
  Focus,
  ZoomIn,
  ZoomOut,
  Scaling,
  PictureInPicture2,
  Keyboard,
  Sun,
  Moon,
  X,
  ChevronRight,
  ChevronLeft,
  Ratio,
  Timer,
  Download,
  Mouse,
  LayoutGrid,
} from 'lucide-react';
import { SetCamera, SetShot, type SetAngle } from '../engine/set-camera';
import { PlayStage } from '../engine/play-stage';
import type { PlayEngine, PlayWorld } from '../engine/play-engine';
import { PERSON_SPEC, robotCharacter } from '../engine/play-setup';
import { PropTools, FloorPlan } from '../engine/prop-tools';
import { useCapture } from '../engine/use-capture';
import { ASSETS, ASSET_KEYS, type Asset } from '../engine/stage-assets';
import { SETS, insertProp } from '../engine/stage-sets';
import { FRAME, draftAppearance, takeFileName } from '../engine/stage-take';
import { applyEdits, undo, redo, startHistory, pushHistory, type EditOp, type StageLook } from '../engine/stage-edit';
import { MOVES, DEFAULT_CONTROLS, CAMERAS, type FilmMove, type StageControls } from '../engine/stage-camera';
import { BODY_PLANS, PAINTS, applyPlan, DEFAULT_SPEC, type Paint } from '../engine/machineshop';
import { MAX_OBJECTS, type SceneObject } from '../engine/worldshop-plan';
import { buildCodeWorld } from '../engine/code-world';
import { TIMES, WEATHERS } from '../engine/worldshop';
import { describeShot, type Mark } from './shot';
import { motionFor } from './motion';
import { Mini } from './mini';
import { Dial, Pick, Tool } from './controls';
import { Monitor } from './monitor';
import { Render } from './render';
import './style.css';

const tabs = [
  ['Scene', LayoutGrid],
  ['Actor', PersonStanding],
  ['Camera', Camera],
  ['Props', Box],
] as const;
const views = [
  ['stage', 'Shot', Camera],
  ['orbit', 'Orbit', Orbit],
  ['top', 'Top down', Scan],
  ['plan', 'Floor plan', Map],
] as const;
type View = (typeof views)[number][0];
const angles = [...CAMERAS, { label: 'Top-down shot', distance: 1.85, tilt: 90, aim: 50, fov: 60 }];
const cameraDefaults = { tilt: 4, aim: 77, distance: 1.08, fov: 52, sensitivity: DEFAULT_CONTROLS.sensitivity };
const start = { ...DEFAULT_CONTROLS, ...cameraDefaults, pace: 1.25 };
const lengths = [3, 4, 5, 6, 7, 8, 9, 10, 12, 15].map((s) => [String(s), s + ' s'] as const);
const shapes = Object.keys(FRAME) as (keyof typeof FRAME)[];
const moves = Object.entries(MOVES) as [FilmMove, string][];
const actors = [
  ['humanoid', 'Humanoid'] as const,
  ['figure', 'Person'] as const,
  ...BODY_PLANS.map((a) => [a.id, a.id === 'biped' ? 'Robot' : a.name] as const),
];
type Actor = (typeof actors)[number][0];
type Tab = (typeof tabs)[number][0];
function initial(index: number) {
  const set = SETS[index];
  const look: StageLook = { time: set.spec.time, weather: set.spec.weather };
  return { index, plan: set.plan.plan, look };
}
function DefaultBrand() {
  return (
    <div className="brand">
      <svg width="35" height="38" viewBox="0 0 36 38" aria-hidden>
        <path fill="#96d3ff" d="m18 1 16 9-16 9L2 10Z" />
        <path d="M2 12v16l15 9V21Z" fill="#387cf6" />
        <path d="M19 21v16l15-9V12Z" fill="#629aff" />
        <path d="M23 23v8l7-8Z" fill="#0d2757" />
      </svg>
      <h1>StarBlocks</h1>
    </div>
  );
}

export type StarBlocksClip = {
  blob: Blob;
  url: string;
  seconds: number;
  ext: string;
};

export type StarBlocksEditorProps = {
  /** Base path for the StarBlocks backend API, e.g. "/api/starblocks". Defaults to "" (root). Pass null for 3D-only mode without AI rendering. */
  apiBase?: string | null;
  /** Initial color theme. Defaults to "dark". */
  defaultTheme?: 'dark' | 'light';
  /** Sync theme changes to document.documentElement.dataset.theme. Useful in standalone mode; false by default when embedded. */
  syncDocumentTheme?: boolean;
  /** Optional custom brand content in the top-left header. */
  brand?: ReactNode;
  /** Optional extra controls rendered in the top-right header toolbar. */
  headerActions?: ReactNode;
  /** Optional class name on the outer StarBlocks container. */
  className?: string;
  /** Optional inline styles on the outer StarBlocks container. */
  style?: CSSProperties;
  /** Called whenever a 3D take finishes recording. */
  onClipReady?: (clip: StarBlocksClip) => void;
  /** Called whenever an AI video render finishes. */
  onRenderComplete?: (result: { url: string; id: string }) => void;
};

export function StarBlocksEditor({
  apiBase = '',
  defaultTheme = 'dark',
  syncDocumentTheme = false,
  brand,
  headerActions,
  className,
  style,
  onClipReady,
  onRenderComplete,
}: StarBlocksEditorProps = {}) {
  const [log, setLog] = useState(() => startHistory(initial(0)));
  const { index, plan, look } = log.present;
  const [panel, setPanel] = useState<Tab>('Scene');
  const [selected, setSelected] = useState<string | null>(null);
  const [actor, setActor] = useState<Actor>('biped');
  const [plain, setPlain] = useState(true);
  const [paint, setPaint] = useState<Paint>('orange');
  const [scale, setScale] = useState(1);
  const [snap, setSnap] = useState(true);
  const [frame, setFrame] = useState<keyof typeof FRAME>('16:9');
  const [seconds, setSeconds] = useState(5);
  const [cameraMove, setMove] = useState<FilmMove>('none');
  const { width, height, depth } = plan.room;
  const setKey = [index, width, height, depth].join('/');
  const [pin, setPin] = useState<{ setKey: string; shot: SetShot } | null>(null);
  // Undo and redo can change sets too. Discard the old lens before the new set renders.
  const fixedShot = pin && pin.setKey === setKey ? pin.shot : null;
  if (pin && pin.setKey !== setKey) setPin(null);
  const move = fixedShot ? 'locked' : cameraMove;
  const cameraName = fixedShot?.angle === 'top' ? 'Top down' : 'Orbit';
  const [fw, fh] = frame.split(':').map(Number);
  const aspect = fw / fh;
  const filmFrame = { aspectRatio: aspect, width: 'min(100cqw, ' + 100 * aspect + 'cqh)' };
  const [strength, setStrength] = useState(1);
  const [controls, setControls] = useState<StageControls>(start);
  const [engine, setEngine] = useState<PlayEngine | null>(null);
  const [ready, setReady] = useState(false);
  const [focus, setFocus] = useState(false);
  const [mode, setMode] = useState<View | 'rehearsal'>('stage');
  const angle: SetAngle | null = mode === 'top' || mode === 'orbit' ? mode : null;
  const arranging = !!angle || mode === 'plan';
  const [pan, setPan] = useState(false);
  const [metres, setMetres] = useState(true);
  const [inset, setInset] = useState(() => (typeof window !== 'undefined' ? window.matchMedia('(min-width: 941px)').matches : true));
  const preview = useRef<HTMLButtonElement>(null);
  const layout = useMemo(() => new SetCamera('top', { width, height, depth }), [width, height, depth]);
  useEffect(() => () => layout.dispose(), [layout]);
  useLayoutEffect(() => {
    layout.fit();
  }, [layout, index]);
  useLayoutEffect(() => {
    fixedShot?.setAspect(aspect);
    engine?.setFixedShot(fixedShot);
  }, [engine, fixedShot, aspect]);
  useLayoutEffect(() => {
    if (!engine || !angle) return;
    if (layout.angle !== angle) layout.setAngle(angle);
    engine.setLayout(layout);
    return () => engine.setLayout(null);
  }, [engine, layout, angle]);
  useLayoutEffect(() => {
    layout.tools(metres, pan, inset ? preview.current : null);
  }, [layout, metres, pan, inset, angle]);
  const view = (next: View) => {
    setPan(false);
    if (next === 'top' || next === 'orbit') {
      if (fixedShot?.angle === next) layout.restore(fixedShot);
      else layout.setAngle(next);
    }
    setMode(next);
  };
  const lockShot = () => {
    setPin({ setKey, shot: new SetShot(layout, aspect) });
    view('stage');
    engine?.focus();
  };
  const unlockShot = () => {
    setPin(null);
    engine?.focus();
  };
  const [grid, setGrid] = useState(false);
  const [dark, setDark] = useState(defaultTheme === 'dark');
  const [dialog, setDialog] = useState<'help' | 'take' | null>(null);
  const [take, setTake] = useState({ fixed: false, prompt: '', shape: frame, seconds: 5, motion: motionFor(actor), shot: describeShot([], move, motionFor(actor)) });
  const sampling = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  useEffect(() => () => clearInterval(sampling.current), []);
  const [rendering, setRendering] = useState(false);
  const shelf = useRef<HTMLDivElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const selectedObject = plan.objects.find((o) => o.id === selected) ?? null;
  const name = actors.find((a) => a[0] === actor)![1];
  const world = useMemo<PlayWorld>(
    () => ({
      kind: 'plan',
      scene: buildCodeWorld(plan, { ...look, setting: plan.setting }, plain),
      start: [plan.room.width / 2, -plan.room.depth * 0.26],
      key: 'starter:' + index + ':' + JSON.stringify([plan, look, plain]),
    }),
    [plan, look, index, plain],
  );
  const character = useMemo(() => {
    const base = actor === 'figure' || actor === 'humanoid' ? PERSON_SPEC : applyPlan(DEFAULT_SPEC, actor);
    const spec = { ...base, scale: 'human', scheme: 'custom', colours: { primary: paint, secondary: 'graphite', accent: 'white' } };
    const c = robotCharacter(spec, { colours: true, room: plan.room, fit: true, key: actor + scale + plain });
    return {
      ...c,
      plain,
      scale: c.scale * scale,
      model: actor === 'biped' ? ('robot' as const) : actor === 'humanoid' ? ('humanoid' as const) : undefined,
    };
  }, [actor, paint, plan.room, scale, plain]);
  // The recorder keeps its start callback until stop, even if the inspector changes.
  const marks = useRef<Mark[]>([]);
  const capture = useCapture(
    () => engine?.canvas ?? null,
    (on) => {
      clearInterval(sampling.current);
      if (!on && marks.current.length) {
        const shot = describeShot(marks.current, move, motionFor(actor));
        marks.current = [];
        setTake((t) => ({ ...t, shot }));
      }
      engine?.setRecording(on, FRAME[frame]);
      engine?.setCameraMove(on ? move : 'none', seconds, strength);
      if (on && engine) {
        const started = performance.now();
        marks.current = [];
        const sample = () => marks.current.push({ ...engine.shotMark(), time: (performance.now() - started) / 1000 });
        sample();
        sampling.current = setInterval(sample, 80);
      }
      if (!on) setFocus(false);
    },
    () => setDialog('take'),
  );
  const recording = capture.state === 'recording',
    rehearsing = mode === 'rehearsal',
    map = mode === 'plan';
  const locked = recording || rehearsing;
  const edit = (ops: EditOp[]) =>
    setLog((h) => {
      const { plan, look } = applyEdits(h.present.plan, h.present.look, ops);
      return pushHistory(h, { ...h.present, plan, look });
    });
  const choose = (id: string | null) => {
    setSelected(id);
    if (id) {
      setPanel('Props');
      if (!arranging) setFocus(false);
    }
  };
  const frameProp = () => {
    if (!selectedObject) return;
    if (!angle) view('orbit');
    setPan(false);
    layout.frame(selectedObject);
  };
  const add = (source: Asset | SceneObject) => {
    if (plan.objects.length >= MAX_OBJECTS) return;
    setPan(false);
    // Open the saved angle for placement so new props appear inside the shot
    // and can be dragged immediately. The filming lens remains fixed.
    const fromShot = fixedShot && !arranging;
    if (fromShot) view(fixedShot.angle);
    const pos = typeof source === 'string'
      ? (fromShot ? layout : engine)?.placement(ASSETS[source].h)
      : { x: source.x + source.w + 0.3, y: source.y + 0.2 };
    const next = insertProp(plan, look, source, pos?.x ?? plan.room.width / 2, pos?.y ?? plan.room.depth / 2);
    setLog((h) => pushHistory(h, { ...h.present, plan: next }));
    choose(next.objects.at(-1)!.id);
  };
  const shift = (id: string, x: number, y: number) => edit([{ op: 'move', id, x, y }]);
  const change = (patch: Partial<StageControls>) => setControls((c) => ({ ...c, ...patch }));
  const callbacksRef = useRef({ change, choose, shift });
  useEffect(() => {
    callbacksRef.current = { change, choose, shift };
  });
  useEffect(() => {
    engine?.configure(controls);
  }, [engine, controls]);
  useEffect(() => {
    if (!engine) return;
    engine.bindEditor(
      snap,
      (patch) => callbacksRef.current.change(patch),
      locked ? null : (id) => callbacksRef.current.choose(id),
      locked ? null : (id, x, y) => callbacksRef.current.shift(id, x, y),
    );
  }, [engine, snap, locked]);
  useEffect(() => engine?.select(selectedObject?.id ?? null), [engine, selectedObject]);
  useEffect(() => {
    if (!engine || !rehearsing) return;
    engine.setCameraMove(move, seconds, strength);
    engine.focus();
    const timer = setTimeout(() => setMode('stage'), seconds * 1000);
    return () => {
      clearTimeout(timer);
      engine.setCameraMove('none');
    };
  }, [engine, rehearsing, move, seconds, strength]);
  useEffect(() => {
    if (syncDocumentTheme) document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark, syncDocumentTheme]);
  useEffect(() => {
    if (dialog) modal.current?.showModal();
    else modal.current?.close();
  }, [dialog]);
  const record = () => {
    if (!engine?.ready || locked || arranging || rendering) return;
    setTake({
      fixed: !!fixedShot,
      prompt: plain
        ? `A cinematic shot set in ${plan.name.toLowerCase()}, featuring ${actor === 'humanoid' || actor === 'figure' ? 'a person' : 'a ' + name.toLowerCase()}. Replace the blockout with a richly detailed character and environment.`
        : draftAppearance(
            { ...plan, time_of_day: look.time },
            name === 'Robot'
              ? 'a little ' + paint + ' robot'
              : actor === 'humanoid'
                ? 'a person in a ' + paint + ' jacket and dark trousers'
                : name,
            fixedShot ? 'as framed in the guide' : undefined,
          ),
      motion: motionFor(actor),
      shot: describeShot([], move, motionFor(actor)),
      shape: frame,
      seconds,
    });
    capture.start(seconds);
  };
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keyHandlerRef.current = (e: KeyboardEvent) => {
      if (dialog || e.repeat || (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[role=combobox],[role=option]')))
        return;
      if (e.key === 'Escape') {
        if (recording) capture.stop();
        else if (rehearsing || arranging) view('stage');
        else if (focus) setFocus(false);
        else choose(null);
      }
      if (locked) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setLog((h) => (e.shiftKey ? redo(h) : undo(h)));
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const shortcut = views[Number(e.key) - 1];
      if (shortcut) view(shortcut[0]);
      if (e.code === 'KeyF') setFocus((v) => !v);
      if (e.code === 'KeyR' && capture.supported) record();
      if (e.key === '?') setDialog('help');
    };
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const stageNames = useMemo(() => ({ world: plan.name, character: name }), [plan.name, name]);
  const dial = (key: Exclude<keyof StageControls, 'alwaysRun'>, title: string, min: number, max: number, step = 0.05, unit = '×') => (
    <Dial title={title} value={controls[key]} range={[min, max, step]} unit={unit} change={(v) => change({ [key]: v })} />
  );
  const framePicker = <Pick small title="Frame" icon={<Ratio size={17} />} value={frame} items={shapes.map((f) => [f, f])} change={setFrame} />;
  const video = capture.clip;
  const onClipReadyRef = useRef(onClipReady);
  useEffect(() => {
    onClipReadyRef.current = onClipReady;
  }, [onClipReady]);
  useEffect(() => {
    if (video) onClipReadyRef.current?.(video);
  }, [video]);
  const canRecord = ready && capture.supported && !arranging && !rehearsing && !rendering;
  const icon = 18;
  const title = dialog === 'help' ? 'How to play' : 'Your take';
  return (
    <main
      data-starblocks=""
      data-theme={dark ? 'dark' : 'light'}
      data-accent="blue"
      style={style}
      onClick={(e) => {
        // Pointer-operated buttons return Space to the actor. Keyboard activation
        // retains native focus for tabbing and repeated button presses.
        if (e.detail && e.target instanceof Element && e.target.closest('button:not([role])') && !e.target.closest('dialog') && !map && !dialog)
          engine?.focus();
      }}
      className={['starblocks-root', focus ? 'focused' : '', className].filter(Boolean).join(' ')}
    >
      <header>
        {brand ?? <DefaultBrand />}
        <div className="detail" role="group" aria-label="Guide detail">
          <button disabled={locked} aria-pressed={plain} onClick={() => setPlain(true)}>
            Blockout
          </button>
          <button disabled={locked} aria-pressed={!plain} onClick={() => setPlain(false)}>
            Detailed
          </button>
        </div>
        <div className="tools">
          <Tool label="Undo set change" disabled={locked || !log.past.length} onClick={() => setLog(undo)}>
            <Undo2 size={icon} />
          </Tool>
          <Tool label="Redo set change" disabled={locked || !log.future.length} onClick={() => setLog(redo)}>
            <Redo2 size={icon} />
          </Tool>
          <span className="divide" />
          <Tool label={dark ? 'Use light theme' : 'Use dark theme'} onClick={() => setDark(!dark)}>
            {dark ? <Sun size={icon} /> : <Moon size={icon} />}
          </Tool>
          {headerActions}
          <button className="action help" aria-label="How to play" onClick={() => setDialog('help')} disabled={locked}>
            <Keyboard size={icon} />
            <span>How to play</span>
          </button>
        </div>
      </header>
      <section className="studio">
        <aside inert={locked || undefined}>
          <nav aria-label="Stage controls">
            {tabs.map(([t, Icon]) => (
              <button key={t} aria-pressed={panel === t} onClick={() => setPanel(t)}>
                <Icon size={19} />
                {t}
              </button>
            ))}
          </nav>
          <div className="inspector" key={panel}>
            {panel === 'Scene' && (
              <>
                <div className="line">
                  <h2>Choose a set</h2>
                  <button
                    className="text"
                    onClick={() => {
                      setLog((h) => pushHistory(h, initial(index)));
                      choose(null);
                      engine?.placeAtStart();
                    }}
                  >
                    Reset set
                  </button>
                </div>
                <div className="sets">
                  {SETS.map((s, i) => (
                    <button
                      key={s.id}
                      aria-pressed={index === i}
                      onClick={() => {
                        if (index !== i) {
                          setLog((h) => pushHistory(h, initial(i)));
                          choose(null);
                        }
                        engine?.focus();
                      }}
                    >
                      <span>
                        <Mini index={i} />
                        {index === i && <Check size={16} />}
                      </span>
                      {s.name}
                    </button>
                  ))}
                </div>
                <div className="pair">
                  <Pick
                    title="Lighting"
                    value={look.time}
                    items={TIMES.map((t) => [t.id, t.name])}
                    change={(time) => edit([{ op: 'look', time }])}
                  />
                  <Pick
                    title="Weather"
                    value={look.weather}
                    items={WEATHERS.filter((w) => w.id !== 'snow').map((t) => [t.id, t.name])}
                    change={(weather) => edit([{ op: 'look', weather }])}
                  />
                </div>
                <details>
                  <summary>Set dimensions</summary>
                  {(['width', 'depth', 'height'] as const).map((k) => (
                    <Dial
                      key={k}
                      title={k.charAt(0).toUpperCase() + k.slice(1)}
                      unit=" m"
                      value={plan.room[k]}
                      range={[2, k === 'height' ? 20 : 60, 1]}
                      change={(n) => edit([{ op: 'room', [k]: n }])}
                    />
                  ))}
                </details>
              </>
            )}
            {panel === 'Actor' && (
              <>
                <div className="line">
                  <h2>Character</h2>
                  <button
                    className="text"
                    onClick={() => {
                      setScale(1);
                      setPaint('orange');
                      setActor('biped');
                      change({ turn: 1, pace: start.pace, jump: 1, alwaysRun: false });
                    }}
                  >
                    Reset actor
                  </button>
                </div>
                <div className="pair cast">
                  <button className="action" aria-pressed={actor === 'biped'} onClick={() => setActor('biped')}>
                    <Bot size={18} /> Robot
                  </button>
                  <button className="action" aria-pressed={actor === 'humanoid'} onClick={() => setActor('humanoid')}>
                    <PersonStanding size={18} /> Humanoid
                  </button>
                </div>
                <Pick title="Body" value={actor} change={setActor} items={actors} />
                <div className="paints">
                  {PAINTS.map((p) => (
                    <button
                      key={p.id}
                      aria-label={p.name}
                      title={p.name}
                      style={{ background: p.hex }}
                      aria-pressed={p.id === paint}
                      onClick={() => setPaint(p.id)}
                    />
                  ))}
                </div>
                <Dial title="Size" value={scale} range={[0.4, 1.65, 0.05]} change={setScale} unit="×" />
                {dial('pace', 'Speed', 0.25, 2.5)}
                {dial('turn', 'Turn speed', 0.25, 3)}
                {dial('jump', 'Jump height', 0.2, 2.5)}
                <label className="toggle">
                  <input type="checkbox" checked={controls.alwaysRun} onChange={(e) => change({ alwaysRun: e.target.checked })} />
                  Always run
                </label>
              </>
            )}
            {panel === 'Camera' && arranging && (
              <>
                <h2>Shot camera</h2>
                <p>{angle
                  ? 'The bright area is the recording frame. Lock this angle to move the actor through it.'
                  : 'Choose Orbit or Top down to frame a fixed shot.'}</p>
                <button className="action" onClick={() => view('stage')}><Camera size={17} /> Show shot camera</button>
              </>
            )}
            {panel === 'Camera' && !arranging && fixedShot && (
              <>
                <h2>{cameraName} locked</h2>
                <p>The camera stays still as you move. You can walk out of frame.</p>
                <button className="action" onClick={() => view(fixedShot.angle)}><Orbit size={17} /> Adjust angle</button>
                <button className="action" onClick={unlockShot}><LockKeyholeOpen size={17} /> Return to follow camera</button>
              </>
            )}
            {panel === 'Camera' && !arranging && !fixedShot && (
              <>
                <div className="line">
                  <h2>Camera</h2>
                  <button
                    className="text"
                    onClick={() => {
                      change(cameraDefaults);
                      setMove('none');
                      setStrength(1);
                      engine?.resetView();
                    }}
                  >
                    Reset camera
                  </button>
                </div>
                <div className="angles">
                  {angles.map((c) => (
                    <button className="action" key={c.label} onClick={() => { engine?.previewFrame('none', 0, 1); change(c); }}>
                      {c.label.replace('Auto · ', '')}
                    </button>
                  ))}
                </div>
                <Pick title="Camera move" items={moves} value={move} change={setMove} />
                {engine && !map && <Monitor engine={engine} plan={plan} move={move} seconds={seconds} strength={strength} locked={locked} />}
                {move !== 'none' && move !== 'locked' && (
                  <Dial title="Movement" value={strength} range={[0.1, 1.5, 0.05]} unit="×" change={setStrength} />
                )}
                {dial('distance', 'Distance', 0.35, 3)}
                {dial('tilt', 'Tilt', -20, 90, 1, '°')}
                {dial('aim', 'Aim height', 10, 120, 1, '%')}
                {dial('fov', 'Field of view', 25, 94, 1, '°')}
                {dial('sensitivity', 'Look sensitivity', 0.25, 2.5)}
              </>
            )}
            {panel === 'Props' && (
              <>
                <div className="line">
                  <h2>Edit props</h2>
                  {selectedObject && !angle && <button className="text" onClick={frameProp}>Frame prop</button>}
                </div>
                {!selectedObject && <p>{fixedShot && !arranging
                  ? 'Open Orbit or Top down to reposition props while keeping your shot locked.'
                  : 'Pick a prop on the set or add one from the shelf. Drag a selected prop to move it.'}</p>}
                <PropTools shelf plan={plan} object={selectedObject} select={choose} insert={add} apply={edit} snap={snap} setSnap={setSnap} />
              </>
            )}
          </div>
        </aside>{' '}
        <section className="viewer">
          <div className="topline">
            <h2>{plan.name}</h2>
            <div className="views" role="group" aria-label="Viewport">
              {views.map(([id, label, Icon], i) => (
                <button key={id} disabled={locked} aria-pressed={(rehearsing ? 'stage' : mode) === id}
                  aria-keyshortcuts={String(i + 1)} title={label + ' (' + (i + 1) + ')'} onClick={() => view(id)}>
                  <Icon size={16} />{label}
                </button>
              ))}
            </div>
            <div className="tools">
              {angle && (
                <>
                  <Tool label="Rotate view left 45°" onClick={() => layout.rotate(-Math.PI / 4)}><RotateCcw size={icon} /></Tool>
                  <Tool label="Rotate view right 45°" onClick={() => layout.rotate(Math.PI / 4)}><RotateCw size={icon} /></Tool>
                  <Tool label="Pan view" active={pan} onClick={() => setPan(!pan)}><Hand size={icon} /></Tool>
                  <Tool label="Shot preview" active={inset} onClick={() => setInset(!inset)}><PictureInPicture2 size={icon} /></Tool>
                  <Tool label="Metre grid" active={metres} onClick={() => setMetres(!metres)}><Grid3X3 size={icon} /></Tool>
                </>
              )}
              {!arranging && (
                <div className="steer" role="group" aria-label="Turn actor">
                  <button
                    className="tool"
                    aria-label="Turn left"
                    title="Turn left 45° (Q)"
                    aria-keyshortcuts="Q"
                    disabled={!ready}
                    onClick={() => engine?.turn(-1)}
                  >
                    <RotateCcw size={icon} />
                    <span>Left</span>
                  </button>
                  <button
                    className="tool"
                    aria-label="Turn right"
                    title="Turn right 45° (E)"
                    aria-keyshortcuts="E"
                    disabled={!ready}
                    onClick={() => engine?.turn(1)}
                  >
                    <RotateCw size={icon} />
                    <span>Right</span>
                  </button>
                </div>
              )}
              {!arranging && (
                <>
                  <Tool label="Back to start" disabled={locked} onClick={() => { engine?.placeAtStart(); engine?.focus(); }}>
                    <MapPin size={icon} />
                  </Tool>
                  <Tool label="Framing grid" active={grid} onClick={() => setGrid(!grid)}>
                    <Grid3X3 size={icon} />
                  </Tool>
                </>
              )}
              <Tool label={focus ? 'Exit expanded view' : 'Expand view'} onClick={() => setFocus(!focus)}>
                {focus ? <Minimize size={icon} /> : <Maximize size={icon} />}
              </Tool>
            </div>
          </div>
          <div className="well" data-frame={frame} data-arrange={arranging || undefined}>
            <div className="picture" data-layout={angle ?? undefined} data-pan={pan || undefined} style={angle ? {
              '--preview-width': 'min(24cqw, ' + 35 * aspect + 'cqh)',
              '--preview-height': 'min(' + 24 / aspect + 'cqw, 35cqh)',
            } as CSSProperties : filmFrame} hidden={map}>
              <PlayStage
                world={world}
                character={character}
                label={name + ' in ' + plan.name}
                names={stageNames}
                paused={map || !!dialog}
                editing={!!angle}
                onReady={setReady}
                onEngine={setEngine}
              />
              {angle && (
                <div className="frame-mask" aria-hidden>
                  <div className="film-frame" style={filmFrame} />
                </div>
              )}
              {angle && inset && (
                <button className="shot-inset" ref={preview} aria-label="Return to shot" title="Return to shot"
                  onClick={() => view('stage')}>
                  <span>{fixedShot ? <LockKeyhole size={14} /> : <Camera size={14} />} Shot preview</span>
                </button>
              )}
              {grid && !angle && (
                <svg className="guides" width="100%" height="100%" viewBox="0 0 300 300" preserveAspectRatio="none">
                  <path d="M100 0v300M200 0v300M0 100h300M0 200h300" vectorEffect="non-scaling-stroke" />
                </svg>
              )}
              {locked && (
                <span className="timer">
                  {recording ? 'Recording · ' + capture.seconds + ' / ' + seconds + ' s' : 'Preview · ' + MOVES[move]}
                </span>
              )}
            </div>
            {map && <FloorPlan plan={plan} selected={selectedObject?.id ?? null} move={shift} select={choose} snap={snap} />}
          </div>
          {angle ? (
            <div className="bar layout-bar">
              <div className="tools">
                <Tool label="Zoom out" onClick={() => layout.zoom(1.3)}><ZoomOut size={icon} /></Tool>
                <Tool label="Zoom in" onClick={() => layout.zoom(1 / 1.3)}><ZoomIn size={icon} /></Tool>
              </div>
              <button className="action" aria-label="Fit set" title="Fit set" onClick={() => layout.fit()}><Scaling size={17} /><span>Fit set</span></button>
              <button className="action" aria-label="Frame actor" title="Frame actor" disabled={!ready} onClick={() => engine?.frameActor(aspect)}>
                <PersonStanding size={18} /><span>Frame actor</span>
              </button>
              <button className="action" aria-label="Frame prop" title="Frame prop" disabled={!selectedObject} onClick={frameProp}>
                <Focus size={17} /><span>Frame prop</span>
              </button>
              <span className="grow" />
              {framePicker}
              <button className="main" disabled={!ready} onClick={lockShot}>
                <LockKeyhole size={17} /> {fixedShot ? 'Update shot' : 'Lock as shot'}
              </button>
            </div>
          ) : map ? (
            <div className="bar plan-bar">
              <span>
                {plan.room.width} × {plan.room.depth} m
              </span>
              <span>Drag a prop to move it</span>
              <button className="main" onClick={() => setMode('stage')}>
                Back to shot
              </button>
            </div>
          ) : (
            <div className="bar">
              {!locked ? (
                <>
                  {framePicker}
                  <Pick
                    small
                    icon={<Timer size={17} />}
                    title="Duration"
                    value={String(seconds)}
                    items={lengths}
                    change={(s) => setSeconds(Number(s))}
                  />
                  {fixedShot ? (
                    <div className="shot-lock">
                      <button onClick={() => view(fixedShot.angle)} title="Adjust angle">
                        <LockKeyhole size={16} /> {cameraName} locked
                      </button>
                      <button onClick={unlockShot} aria-label="Unlock camera">Unlock</button>
                    </div>
                  ) : <Pick small icon={<Camera size={17} />} title="Shot movement" value={move} items={moves} change={setMove} />}
                  <span className="grow" />
                  {video && (
                    <button className="action review" aria-label="Review last take" onClick={() => setDialog('take')}>
                      <Clapperboard size={18} />
                      <span>Last take</span>
                    </button>
                  )}
                  <Tool label="Preview shot" disabled={!ready} onClick={() => setMode('rehearsal')}>
                    <Play size={19} />
                  </Tool>
                  <button className="main" disabled={!canRecord} title="Record a take (R)" onClick={record}>
                    <span className="dot" />
                    Record
                  </button>
                </>
              ) : (
                <>
                  <span>
                    {rehearsing ? 'Preview' : capture.seconds + ' s'} · {MOVES[move]}
                  </span>
                  <button className="main" onClick={() => (recording ? capture.stop() : setMode('stage'))}>
                    <Square size={15} fill="currentColor" /> Stop
                  </button>
                </>
              )}
            </div>
          )}
          {(capture.error || !capture.supported) && <p role="alert">{capture.error || 'Use Chrome or Safari to record the 3D stage.'}</p>}
          <div className="hints">
            {angle ? (
              <>
                <Mouse size={16} /> {pan ? 'Drag to pan' : angle === 'top' ? 'Drag empty space to pan' : 'Drag empty space to orbit'}
                {!pan && angle === 'orbit' && <><kbd>Shift</kbd> Drag to pan</>}
                <span>Scroll to zoom</span>
                {!pan && <span>Drag props to move</span>}
              </>
            ) : map ? (
              <>
                <MousePointer2 size={15} /> Select a prop to adjust its height, size or rotation
              </>
            ) : (
              <>
                <kbd>W A S D</kbd> Move <kbd>Q E</kbd> Turn <kbd>Shift</kbd> Run <kbd>Space</kbd> Jump
                {!fixedShot && <><Mouse size={16} /> Drag to orbit <span>Scroll to zoom</span></>}
              </>
            )}
          </div>
        </section>
      </section>
      <section className="shelf" inert={locked || undefined}>
        <div className="line">
          <h2>
            <Boxes size={19} /> Props <span>{ASSET_KEYS.length}</span>
          </h2>
          <div className="tools">
            <Tool label="Previous props" onClick={() => shelf.current?.scrollBy({ left: -shelf.current.clientWidth * 0.8 })}>
              <ChevronLeft size={18} />
            </Tool>
            <Tool label="More props" onClick={() => shelf.current?.scrollBy({ left: shelf.current.clientWidth * 0.8 })}>
              <ChevronRight size={18} />
            </Tool>
          </div>
        </div>
        <div className="rail" ref={shelf}>
          {ASSET_KEYS.map((a) => (
            <button
              key={a}
              title={'Add ' + ASSETS[a].label}
              aria-label={'Add ' + ASSETS[a].label}
              disabled={plan.objects.length >= MAX_OBJECTS}
              onClick={() => add(a)}
            >
              <Mini asset={a} />
              {ASSETS[a].label}
            </button>
          ))}
        </div>
      </section>
      <dialog
        className={dialog === 'take' ? 'review-dialog' : undefined}
        ref={modal}
        aria-label={dialog === 'take' ? 'Review take' : title}
        onCancel={(e) => {
          e.preventDefault();
          setDialog(null);
        }}
      >
        <div className="line">
          <h2>{title}</h2>
          <Tool label="Close" onClick={() => setDialog(null)}>
            <X size={20} />
          </Tool>
        </div>
        {dialog === 'help' ? (
          <div className="helpbody">
            <h3>Build the set</h3>
            <p>
              Blockout keeps the guide simple. Detailed adds colors, clothing and scenery to the recorded take. Pick a scene, then tap a prop on the shelf.
              In Shot, props appear ahead of you. In Orbit and Top down, they appear at the centre of the view.
            </p>
            <h3>Arrange props</h3>
            <p>
              Choose Orbit (2) or Top down (3). Drag a prop to move it. Drag empty space to orbit or pan. Use the hand to pan
              anywhere, scroll or pinch to zoom, and choose Frame prop to work up close. Shot preview shows what your camera sees as you move props. Floor plan (4) shows the footprints.
              Shot (1) returns to your filming angle. To film from Orbit or Top down, choose Frame actor, adjust the view
              and select Lock as shot. Move and record inside the fixed frame. Return to the same view to adjust it, then
              choose Update shot. Unlock restores your previous camera.
            </p>
            <h3>Direct the action</h3>
            <p>
              Move with WASD or the arrows. Turn 45° with Q or E, or use the two curved arrows above the stage. Hold Shift to run and press Space
              to jump. Drag to orbit the actor and scroll to zoom. Choose Camera, then Top-down shot to film from directly above. On touchscreens, use the stick and drag with your other thumb.
            </p>
            <h3>Film a take</h3>
            <p>
              Choose a camera move, frame and duration. In Camera, drag the playhead to check the framing before recording. Press F for a bigger
              view, R to record and Esc to stop. A new recording replaces your last take.
            </p>
            <p>
              Download anything you want to keep before closing the tab. When connected to an OpenRouter key, Cinematic shares three stills and your notes,
              Full guide shares the clip and prompt, and Nano Banana Pro generates a 2K reference image from your opening frame and optional uploads.
            </p>
          </div>
        ) : null}
        {video && (
          <section hidden={dialog !== 'take'}>
            <Render key={video.url} clip={video} take={take} busy={setRendering} apiBase={apiBase} onRenderComplete={onRenderComplete}>
              <p>
                {video.seconds.toFixed(1)} s · {take.shape}
                {video.seconds < take.seconds - 0.75 ? ' · Short take. Review the timing before rendering.' : ''}
              </p>
              {dialog === 'take' && <video muted playsInline autoPlay controls loop src={video.url} />}
              <div className="line">
                <a href={video.url} download={takeFileName(new Date(), video.ext)} className="action">
                  <Download size={16} /> Download take
                </a>
                <button className="text" onClick={() => setDialog(null)}>
                  Back to set
                </button>
              </div>
            </Render>
          </section>
        )}
      </dialog>
    </main>
  );
}
