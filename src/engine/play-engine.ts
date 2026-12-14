import { DEFAULT_CONTROLS, sampleMove, type StageControls, type FilmMove } from './stage-camera';
import * as THREE from 'three';
import type { SetCamera, SetShot } from './set-camera';
import { HumanoidMotion, humanoidPose, type UpperBody } from './stage-humanoid';
import { robotPose } from './stage-robot';
import { pose, poseHeight, poseRadius, type Rig, type Slot } from './rig';
import type { CodeWorld } from './code-world';
import { drawCodeWorld } from './plan-world';
import {
  RUN_STRIDE,
  PITCH,
  blendPrims,
  cameraDistance,
  clampPitch,
  gaitSpeeds,
  keysToStick,
  motionFor,
  moveFromInput,
  orbitOffset,
  targetSpeed,
  turnToward,
  type Speeds,
} from './play';
import {
  capsuleFor,
  codeWorldCollider,
  dropPoint,
  newBody,
  pickStart,
  rayHit,
  stepBody,
  type Body,
  type Capsule,
  type Collider,
} from './play-physics';
import { geometryFor, placePrimitive, unitGeometries } from './rig-meshes';

// StarBlocks 3D stage engine: a Three.js loop that renders a procedural set, drops a
// character rig into it, and hands over camera and movement controls using kinematic
// capsule physics in play-physics.ts. Plain TypeScript with no React dependency.

/** Optional image reference card for a planned object. */
export type StageProp = { object: string; image: string };

export type PlayWorld = {
  kind: 'plan';
  scene: CodeWorld;
  start: [number, number] | null;
  props?: StageProp[];
  key: string;
};

export type PlayCharacter =
  | { kind: 'robot'; model?: 'robot' | 'humanoid'; plain?: boolean; rig: Rig; colours: boolean; scale: number; key: string }
  | { kind: 'sprite'; url: string; key: string };

export type Stick = { x: number; y: number; run: boolean };
export type EngineStatus = { loading: string | null; error: string | null; speed: number; gait: string };

const CLAY = '#9a9a96';
const up = new THREE.Vector3(0, 1, 0);
const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.getAttribute('role') === 'combobox');

/** What the loop needs from a character: draw it at a pose, its capsule and its speeds. */
type Pilot = {
  group: THREE.Object3D;
  capsule: Capsule;
  speeds: Speeds;
  humanMotion?: HumanoidMotion;
  /** Called every frame with the ground speed, time step and contact state. */
  update: (speed: number, dt: number, grounded: boolean) => string;
  dispose: () => void;
};

type Built = {
  group: THREE.Object3D;
  collider: Collider;
  start: THREE.Vector3 | null;
  spots?: [number, number][];
  heading: number;
  background: THREE.Color | null;
  fog: THREE.Fog | THREE.FogExp2 | null;
  dispose: () => void;
  update?: (camera: THREE.Camera, dt: number) => void;
};

function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      for (const v of Object.values(x)) if (v instanceof THREE.Texture) v.dispose();
      x.dispose();
    }
  });
}

/** Fades a character (every standard material under it) so a camera close to it can see past it. */
function fadeTree(root: THREE.Object3D, opacity: number) {
  const solid = opacity >= 0.999;
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      if (m instanceof THREE.ShaderMaterial) continue;
      if (m.userData.playOpaque === undefined) m.userData.playOpaque = !m.transparent;
      m.opacity = solid ? 1 : opacity;
      const transparent = !solid || !m.userData.playOpaque;
      // Only switching transparency needs a new shader; the opacity itself is a uniform.
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.depthWrite = !transparent;
        m.needsUpdate = true;
      }
    }
  });
}

// ---- Worlds ---------------------------------------------------------------------------------------

async function buildWorld(w: PlayWorld): Promise<Built> {
  const drawn = drawCodeWorld(THREE, w.scene);
  const collider = codeWorldCollider(w.scene);
  const { width: W, depth: D } = w.scene.room;
  // Candidate spots over the floor, nearer the entrance first; pickStart keeps the roomiest.
  const spots: [number, number][] = w.start ? [w.start] : [];
  for (const fz of [0.35, 0.45, 0.25, 0.55, 0.65]) for (const fx of [0.5, 0.35, 0.65, 0.2, 0.8]) spots.push([W * fx, -D * fz]);
  const cards = await placeProps(drawn, w.scene, w.props ?? []);
  const rain = w.scene.rain ? makeRain(w.scene) : null;
  if (rain) drawn.group.add(rain.lines);
  return {
    group: drawn.group,
    collider,
    start: new THREE.Vector3(W / 2, 0.02, -D * 0.3),
    spots,
    // Into the room, away from the entrance.
    heading: Math.PI,
    background: new THREE.Color(w.scene.sky),
    fog: drawn.group.userData.fog ?? null,
    dispose: () => disposeTree(drawn.group),
    // Cut-out cards turn to face the camera about the vertical.
    update: (camera, dt) => {
      for (const c of cards) c.rotation.y = Math.atan2(camera.position.x - c.position.x, camera.position.z - c.position.z);
      rain?.fall(dt);
    },
  };
}

/** Rain over the open air of a code world: thin falling streaks, wrapped back to the top. */
function makeRain(scene: CodeWorld) {
  const { width: W, depth: D, height: H } = scene.room;
  const pad = scene.outdoor ? Math.max(W, D) * 0.5 : 0;
  const drops = scene.outdoor ? 2600 : 900;
  const top = Math.max(H + 1, 4);
  const pts = new Float32Array(drops * 6);
  for (let i = 0; i < drops; i++) {
    const x = -pad + Math.random() * (W + pad * 2);
    // Indoors it rains outside the entrance; outdoors, everywhere.
    const z = scene.outdoor ? pad - Math.random() * (D + pad * 2) : 0.2 + Math.random() * 2.5;
    const y = Math.random() * top;
    pts.set([x, y, z, x, y - 0.14, z], i * 6);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#aab8c8', transparent: true, opacity: 0.35 }));
  return {
    lines,
    fall(dt: number) {
      const a = geo.getAttribute('position') as THREE.BufferAttribute;
      const arr = a.array as Float32Array;
      for (let i = 0; i < arr.length; i += 6) {
        arr[i + 1] -= dt * 9;
        arr[i + 4] -= dt * 9;
        if (arr[i + 4] < 0) {
          arr[i + 1] += top;
          arr[i + 4] += top;
        }
      }
      a.needsUpdate = true;
    },
  };
}

/**
 * WorldShop's prop references in the code world, each at its object's planned spot and size: a
 * free cut-out card that faces the camera, or the prop's 3D model once one is made (scaled to fit
 * the planned box, standing on its base). The object's grey box is hidden but stays solid. A prop
 * that fails to load leaves its box showing. Returns the cards, for turning toward the camera.
 */
async function placeProps(drawn: ReturnType<typeof drawCodeWorld>, scene: CodeWorld, props: StageProp[]) {
  const cards: THREE.Object3D[] = [];
  let placed = 0;
  await Promise.all(
    props.map(async (p) => {
      const box = scene.objects.find((o) => o.id === p.object);
      const mesh = drawn.objects.get(p.object) as THREE.Mesh | undefined;
      if (!box || !mesh || box.size[1] < 0.12) return;
      const base = box.c[1] - box.size[1] / 2;
      try {
        const { material, aspect } = await cutout(p.image);
        const h = box.size[1];
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(h * aspect, h), material);
        plane.position.y = h / 2;
        const card = new THREE.Group();
        card.add(plane);
        card.position.set(box.c[0], base, box.c[2]);
        card.name = `prop:${p.object}`;
        drawn.group.add(card);
        cards.push(card);
        mesh.visible = false;
        placed++;
      } catch {
        // The grey box stays.
      }
    }),
  );
  drawn.group.userData.placed = placed;
  return cards;
}

// ---- Characters -----------------------------------------------------------------------------------

function robotPilot(c: Extract<PlayCharacter, { kind: 'robot' }>): Pilot {
  const { scale } = c;
  const human = c.model === 'humanoid';
  const humanMotion = human ? new HumanoidMotion() : undefined;
  const rig = human ? { ...c.rig, stride: c.rig.metres * 0.46, colours: { ...c.rig.colours, light: '#c98961', dark: '#2a2330' } } : c.rig;
  const runRig: Rig = { ...rig, stride: rig.stride * RUN_STRIDE };
  const animate = (body: Rig, input: Parameters<typeof pose>[1], upper?: UpperBody) => {
    if (human) return humanoidPose(body, input, c.plain, upper);
    if (c.model === 'robot') return robotPose(body, input, c.plain);
    return pose(body, input);
  };
  const rest = animate(rig, { gait: 'stand', t: 0, sliders: {} });
  const height = poseHeight(rest) * scale;
  const capsule = capsuleFor(height, poseRadius(rest) * scale);
  const speeds = gaitSpeeds(rig, scale);
  const unit = unitGeometries();
  const mats = new Map<Slot, THREE.MeshStandardMaterial>();
  const matFor = (slot: Slot) => {
    let m = mats.get(slot);
    if (!m) {
      const paint = c.plain ? (slot === 'dark' && !human ? '#3a4451' : rig.colours.primary) : rig.colours[slot];
      m = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.05, color: c.colours ? paint : slot === 'dark' ? '#6f6f6c' : CLAY });
      mats.set(slot, m);
    }
    return m;
  };
  const outer = new THREE.Group();
  const inner = new THREE.Group();
  inner.scale.setScalar(scale);
  outer.add(inner);
  let pool: THREE.Mesh[] = [];
  let key = '';
  let clock = 0;
  return {
    group: outer,
    capsule,
    speeds,
    humanMotion,
    update(speed, dt, grounded) {
      const pace = grounded ? speed : Math.max(speed, speeds.walk * 0.4);
      const gait = motionFor(rig, speeds, pace);
      if (!humanMotion || gait.label !== 'idle') clock += dt * gait.rate;
      const poseSpeed = humanMotion?.settle(pace, dt) ?? pace;
      const m = poseSpeed === pace ? gait : motionFor(rig, speeds, poseSpeed);
      const upper = humanMotion?.upperBody(clock, speed / speeds.walk, dt);
      const at = (g: typeof m.a) => animate(g.run ? runRig : rig, { gait: g.gait, t: clock, sliders: {} }, upper);
      const prims = blendPrims(at(m.a), at(m.b), m.mix);
      const k = `${prims.length}:${prims.map((p) => p.kind[0]).join('')}`;
      if (k !== key) {
        pool.forEach((p) => inner.remove(p));
        pool = prims.map((p) => {
          const mesh = new THREE.Mesh(geometryFor(unit, p), matFor(p.slot));
          mesh.castShadow = true;
          inner.add(mesh);
          return mesh;
        });
        key = k;
      }
      prims.forEach((p, i) => {
        pool[i].material = matFor(p.slot);
        placePrimitive(pool[i], p);
      });
      return gait.label;
    },
    dispose() {
      Object.values(unit).forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}

/**
 * A billboard cutout sprite standing in the world, turned to face the camera.
 * A plain background is keyed out by the colour of its four corners.
 */
export async function cutout(url: string) {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The picture could not be loaded'));
    img.src = url;
  });
  const probe = document.createElement('canvas');
  probe.width = probe.height = 8;
  const ctx = probe.getContext('2d')!;
  ctx.drawImage(image, 0, 0, 8, 8);
  const px = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data;
  const corners = [px(0, 0), px(7, 0), px(0, 7), px(7, 7)];
  const key = new THREE.Color(...[0, 1, 2].map((i) => corners.reduce((n, c) => n + c[i], 0) / 4 / 255));
  const spread = Math.max(...corners.map((c) => Math.hypot(c[0] / 255 - key.r, c[1] / 255 - key.g, c[2] / 255 - key.b)));
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  const material = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    uniforms: { map: { value: texture }, keyColour: { value: key }, keyOn: { value: spread < 0.12 ? 1 : 0 }, flip: { value: 0 } },
    vertexShader: 'varying vec2 vUv;uniform float flip;void main(){vUv=vec2(flip>0.5?1.0-uv.x:uv.x,uv.y);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader:
      'uniform sampler2D map;uniform vec3 keyColour;uniform float keyOn;varying vec2 vUv;void main(){vec4 c=texture2D(map,vUv);float d=distance(c.rgb,keyColour);float a=keyOn>0.5?smoothstep(0.08,0.2,d):1.0;if(c.a*a<0.05)discard;gl_FragColor=vec4(c.rgb,c.a*a);\n#include <colorspace_fragment>\n}',
  });
  material.toneMapped = false;
  return { material, texture, aspect: image.naturalWidth / Math.max(1, image.naturalHeight) };
}

async function spritePilot(url: string, camera: THREE.Camera): Promise<Pilot> {
  const { material, texture, aspect } = await cutout(url);
  const height = 1.7;
  const width = height * aspect;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  plane.position.y = height / 2;
  const blob = new THREE.Mesh(
    new THREE.CircleGeometry(Math.min(width, height) * 0.32, 32),
    new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.22, depthWrite: false }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.01;
  const outer = new THREE.Group();
  const billboard = new THREE.Group();
  billboard.add(plane);
  outer.add(billboard, blob);
  const speeds: Speeds = { walk: 1.4, trot: 2.6, run: 4.2 };
  let hop = 0;
  let last = new THREE.Vector3();
  return {
    group: outer,
    capsule: capsuleFor(height, Math.min(0.35, width * 0.3)),
    speeds,
    update(speed, dt, grounded) {
      // Face the camera about the vertical only, undoing the parent's heading.
      const p = outer.getWorldPosition(new THREE.Vector3());
      const toCam = new THREE.Vector3().subVectors(camera.position, p);
      billboard.rotation.y = Math.atan2(toCam.x, toCam.z) - outer.rotation.y;
      // Mirror it when it walks toward the camera's left.
      const moved = p.clone().sub(last);
      last = p;
      const right = new THREE.Vector3().crossVectors(up, toCam).normalize();
      const side = moved.dot(right);
      if (Math.abs(side) > 1e-4) material.uniforms.flip.value = side < 0 ? 0 : 1;
      hop += dt * (2 + speed * 2.4);
      plane.position.y = height / 2 + (grounded && speed > 0.1 ? Math.abs(Math.sin(hop * Math.PI)) * Math.min(0.12, speed * 0.04) : 0);
      return speed < 0.05 ? 'idle' : speed > speeds.trot ? 'run' : 'walk';
    },
    dispose() {
      texture.dispose();
      material.dispose();
      plane.geometry.dispose();
      blob.geometry.dispose();
      (blob.material as THREE.Material).dispose();
    },
  };
}

// ---- The engine -----------------------------------------------------------------------------------

export class PlayEngine {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.05, 800);
  private world: Built | null = null;
  private pilot: Pilot | null = null;
  private body: Body = newBody(0, 0, 0);
  private heading = Math.PI;
  private targetHeading = Math.PI;
  private steering = 0;
  private direction = 0;
  private tap: Stick | null = null;
  private respawn = new THREE.Vector3();
  private yaw = 0;
  private viewYaw = 0;
  private pitch = 0.32;
  /** Extra pitch while the space behind the character is blocked. */
  private lift = 0;
  private zoom = 1;
  private camDist = 4;
  private keys = new Set<string>();
  private jumpQueued = false;
  /** Set by the on-screen joystick. */
  private touch: Stick = { x: 0, y: 0, run: false };
  setStick(stick: Stick) {
    this.touch = stick;
    if (stick.x || stick.y) this.tap = stick;
  }
  private layout: SetCamera | null = null;
  private fixedShot: SetShot | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: { pan: boolean; id: number; x: number; y: number; downX: number; downY: number } | null = null;
  private raf = 0;
  private disposed = false;
  private pilotOpacity = 1;
  private readonly camTarget = new THREE.Vector3();
  private readonly camDir = new THREE.Vector3();
  private readonly camProbe = new THREE.Vector3();
  private last = performance.now();
  private frames = 0;
  private since = performance.now();
  private ratio: number;
  private maxRatio: number;
  private worldKey = '';
  private pilotKey = '';
  private loads = 0;
  private pilotLoads = 0;
  private loadState: Record<'world' | 'character', 'empty' | 'loading' | 'ready' | 'error'> = { world: 'empty', character: 'empty' };
  private failures: Partial<Record<'world' | 'character', string>> = {};
  private controls = DEFAULT_CONTROLS;
  private maxTilt: number = PITCH.max;
  onFrameChange: ((delta: Partial<StageControls>) => void) | null = null;
  onMove: ((id: string, x: number, y: number) => void) | null = null;
  private moving: { object: THREE.Object3D; plane: THREE.Plane; offset: THREE.Vector3; start: THREE.Vector3; id: string } | null = null;
  snap = false;

  bindEditor(snap: boolean,change: PlayEngine['onFrameChange'],select: PlayEngine['onSelect'],move: PlayEngine['onMove']){
    this.maxTilt = Math.PI / 2;
    this.snap=snap;
    this.onFrameChange=change;
    this.onSelect=select;
    this.onMove=move;
  }
  configure(next: StageControls) {
    if (next.distance !== this.controls.distance) this.zoom = next.distance;
    if (next.tilt !== this.controls.tilt) this.pitch = (next.tilt * Math.PI) / 180;
    this.camera.fov = next.fov;
    this.controls = next;
  }
  focus() {
    this.host.focus({ preventScroll: true });
  }
  setLayout(view: SetCamera | null) {
    if (this.layout === view) return;
    this.clearInput();
    this.scrub = null;
    this.layout = view;
    view?.resize(this.camera.aspect);
    this.select(this.selected);
  }

  frameActor(aspect: number) {
    if (this.pilot) this.layout?.frameActor(this.body.position, this.pilot.capsule.height, aspect);
  }

  // Editing pauses simulation. A fixed shot only changes the filming lens.
  setFixedShot(shot: SetShot | null) {
    if (this.fixedShot === shot) return;
    this.clearInput();
    this.fixedShot = shot;
    this.setCameraMove('none');
  }

  orbitShot(degrees: number) {
    if (this.layout || this.fixedShot || this.move || this.recording) return;
    this.scrub = null;
    this.viewYaw = this.yaw = THREE.MathUtils.degToRad(degrees);
    this.lift = 0;
    this.camDist = this.baseDistance();
  }

  // Drop new props ahead of the character in the direction the operator is looking.
  placement(height = 0) {
    if (this.layout) return this.layout.placement(height);
    return { x: this.body.position.x - Math.sin(this.yaw) * 3, y: -this.body.position.z + Math.cos(this.yaw) * 3 };
  }
  get ready() {
    return this.loadState.world === 'ready' && this.loadState.character === 'ready';
  }
  private progress(which: 'world' | 'character', state: 'loading' | 'ready' | 'error', error?: string) {
    this.loadState[which] = state;
    this.failures[which] = error;
    this.report({
      loading: this.loadState.world === 'loading' ? 'Loading the world' : this.loadState.character === 'loading' ? 'Loading the character' : null,
      error: this.failures.world ?? this.failures.character ?? null,
    });
  }
  private status: EngineStatus = { loading: null, error: null, speed: 0, gait: 'idle' };
  private observer: ResizeObserver;
  private cleanup: (() => void)[] = [];
  private still = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(
    private host: HTMLElement,
    private onStatus: (s: EngineStatus) => void,
    label: string,
  ) {
    // preserveDrawingBuffer stays off: recording reads frames from the canvas stream.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.maxRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.ratio = Math.min(this.maxRatio, 1.5);
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', label);
    this.canvas.style.touchAction = 'none';
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    host.appendChild(this.canvas);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.listen();
    this.tick();
  }

  setLabel(label: string) {
    this.canvas.setAttribute('aria-label', label);
  }

  private report(patch: Partial<EngineStatus>) {
    const next = { ...this.status, ...patch };
    if (next.loading !== this.status.loading || next.error !== this.status.error || next.gait !== this.status.gait) {
      this.status = next;
      this.onStatus(next);
    } else this.status = next;
  }

  async setWorld(w: PlayWorld | null) {
    if (!w || w.key === this.worldKey) return;
    const base = (k: string) => k.split(':').slice(0, 2).join(':');
    const sameWorld = Boolean(this.world) && base(w.key) === base(this.worldKey);
    this.worldKey = w.key;
    const ticket = ++this.loads;
    this.moving = null;
    this.progress('world', 'loading');
    try {
      const built = await buildWorld(w);
      if (ticket !== this.loads || w.key !== this.worldKey) return built.dispose();
      if (this.world) {
        this.scene.remove(this.world.group);
        this.world.dispose();
      }
      this.world = built;
      this.scene.add(built.group);
      // How many props stand in the world, for checks.
      this.canvas.dataset.props = String(built.group.userData.placed ?? 0);
      this.scene.background = built.background;
      this.scene.fog = built.fog;
      // An edit to the same world keeps the character and camera where they are; a new world starts over.
      if (sameWorld && this.pilot) {
        const p = this.body.position;
        const spot = dropPoint(built.collider, p.x, p.z, this.pilot.capsule.height);
        if (spot && spot.y <= p.y + this.pilot.capsule.height * 0.5) this.body.position.copy(spot);
      } else this.placeAtStart();
      this.select(this.selected);
      this.progress('world', 'ready');
    } catch (e) {
      if (ticket === this.loads) this.progress('world', 'error', e instanceof Error && e.message ? `The world could not be loaded: ${e.message}` : 'The world could not be loaded');
    }
  }

  async setCharacter(c: PlayCharacter | null) {
    if (!c || c.key === this.pilotKey) return;
    this.pilotKey = c.key;
    const ticket = ++this.pilotLoads;
    this.progress('character', 'loading');
    try {
      const next = c.kind === 'robot' ? robotPilot(c) : await spritePilot(c.url, this.camera);
      if (ticket !== this.pilotLoads) return next.dispose();
      // A cast, paint or guide change should keep the mark if the new actor fits.
      const {x, z} = this.body.position;
      const mark = this.pilot && this.world && c.kind === 'robot' && c.plain !== undefined
        ? pickStart(this.world.collider, next.capsule, [[x,z]], this.heading) : null;
      if (this.pilot) {
        this.scene.remove(this.pilot.group);
        this.pilot.dispose();
      }
      this.pilot = next;
      this.pilotOpacity = -1;
      this.scene.add(next.group);
      this.camDist = this.baseDistance();
      if (mark) this.body.position.copy(mark);
      else if (this.world) this.placeAtStart();
      this.progress('character', 'ready');
    } catch (e) {
      if (ticket === this.pilotLoads)
        this.progress('character', 'error', e instanceof Error && e.message ? `The character could not be loaded: ${e.message}` : 'The character could not be loaded');
    }
  }

  /** Back to where the world starts, facing in, with the camera behind. */
  placeAtStart() {
    const w = this.world;
    if (!w) return;
    const cap = this.pilot?.capsule ?? capsuleFor(1.7, 0.3);
    const s = w.start ?? new THREE.Vector3();
    const spot =
      (w.spots && pickStart(w.collider, cap, w.spots, w.heading)) ?? dropPoint(w.collider, s.x, s.z, cap.height) ?? new THREE.Vector3(s.x, w.collider.bounds.max.y + 0.5, s.z);
    this.respawn.copy(spot);
    this.body = newBody(spot.x, spot.y, spot.z);
    this.clearInput();
    this.pilot?.humanMotion?.reset();
    this.heading = this.targetHeading = w.heading;
    this.resetView();
  }

  /** Positive steps rotate clockwise viewed from above. */
  turn(steps: -1 | 1) {
    if (this.paused || this.layout || !this.ready) return;
    this.targetHeading -= steps * Math.PI / 4;
    if (this.direction || this.tap) this.steering += steps * Math.PI / 4;
  }

  resetView() {
    this.scrub = null;
    this.viewYaw = this.yaw = this.targetHeading + Math.PI;
    this.pitch = (this.controls.tilt * Math.PI) / 180;
    this.zoom = this.controls.distance;
    this.lift = 0;
    this.camDist = this.baseDistance();
  }

  private baseDistance(zoom = this.zoom) {
    const c = this.pilot?.capsule ?? { height: 1.7, radius: 0.3 };
    // Far enough back to see the whole character and some of the world ahead of it.
    return Math.min(40, Math.max(1.8, c.height * 2.4, c.radius * 7)) * zoom;
  }

  private listen() {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => el.removeEventListener(type, fn as EventListener, opts));
    };
    const keys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyQ', 'KeyE']);
    // Plain editor buttons leave directions available. Space still activates a
    // focused button, and fields, menus and dialogs keep all their native keys.
    on(window, 'keydown', (e) => {
      if (this.paused || this.layout || !keys.has(e.code) || e.defaultPrevented || isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!this.host.isConnected || this.host.getBoundingClientRect().height === 0) return;
      if (e.target instanceof HTMLElement && e.target !== this.host && e.target !== document.body) {
        const toolbar = e.target.closest('[data-starblocks] button:not([role])');
        if (!toolbar || e.code === 'Space' || e.target.closest('dialog, [role=menu], [role=listbox]')) return;
      }
      e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'KeyQ' || e.code === 'KeyE') return this.turn(e.code === 'KeyE' ? 1 : -1);
      if (e.code === 'Space') this.jumpQueued = true;
      this.keys.add(e.code);
      // A press and release can both land between two frames on a busy device.
      if (!e.code.startsWith('Shift') && e.code !== 'Space') this.tap = keysToStick(this.keys);
    });
    on(window, 'keyup', (e) => this.keys.delete(e.code));
    on(window, 'blur', () => this.clearInput());
    on(c, 'contextmenu', (e) => {
      if (this.layout) e.preventDefault();
    });
    on(c, 'pointerdown', (e) => {
      this.host.focus({ preventScroll: true });
      if (this.layout) {
        if (this.pointers.size >= 2) return;
        c.setPointerCapture(e.pointerId);
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pointers.size === 2) {
          // A second finger turns the whole gesture into navigation. Don't
          // commit any prop movement from the first finger.
          this.cancelDrag();
          return;
        }
      } else {
        if (this.fixedShot || this.drag) return;
        c.setPointerCapture(e.pointerId);
      }
      const pan = !!this.layout && (e.button !== 0 || e.shiftKey || this.layout.panTool);
      this.drag = { pan, id: e.pointerId, x: e.clientX, y: e.clientY, downX: e.clientX, downY: e.clientY };
      if (!pan && (this.layout || this.selected) && this.onMove && !this.recording && this.world) {
        const ray = this.pointerRay(e.clientX, e.clientY);
        const target = this.hitObject(ray);
        if (target && (this.layout || target.id === this.selected)) {
          if (this.layout && target.id !== this.selected) this.onSelect?.(target.id);
          const object = target.object;
          const plane = new THREE.Plane(up, -target.point.y);
          this.moving = { object, id: target.id, plane, offset: object.position.clone().sub(target.point), start: object.position.clone() };
        }
      }
    });
    on(c, 'pointermove', (e) => {
      const layout = this.layout;
      if (layout) {
        const prev = this.pointers.get(e.pointerId);
        if (!prev) return;
        const other = [...this.pointers.values()].find((p) => p !== prev);
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (other) {
          const r = c.getBoundingClientRect();
          const before = Math.hypot(prev.x - other.x, prev.y - other.y);
          const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
          if (before > 3 && after > 3) {
            layout.zoom(before / after, ((prev.x + other.x - r.width) / 2 - r.left) / r.height, ((prev.y + other.y - r.height) / 2 - r.top) / r.height);
          }
          layout.pan((e.clientX - prev.x) / 2, (e.clientY - prev.y) / 2, r.height);
          return;
        }
      }
      if (!this.drag || e.pointerId !== this.drag.id) return;
      if (this.moving) {
        const m = this.moving;
        const point = this.pointerRay(e.clientX, e.clientY).ray.intersectPlane(m.plane, new THREE.Vector3());
        if (point) {
          point.add(m.offset);
          if (this.snap) {
            point.x = Math.round(point.x * 4) / 4;
            point.z = Math.round(point.z * 4) / 4;
          }
          m.object.position.copy(point);
          this.outline?.update();
        }
        return;
      }
      if (layout) {
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
        if (this.drag.pan || layout.angle === 'top') layout.pan(dx, dy, c.clientHeight);
        else layout.rotate(-dx * 0.008, dy * 0.008);
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
        return;
      }
      if (this.move || this.scrub) return;
      const k = (e.pointerType === 'touch' ? 0.008 : 0.005) * this.controls.sensitivity;
      this.yaw -= (e.clientX - this.drag.x) * k;
      this.pitch = this.manualPitch(this.pitch + (e.clientY - this.drag.y) * k);
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
    });
    const release = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.drag?.id !== e.pointerId) return;
      const click = Math.hypot(e.clientX - this.drag.downX, e.clientY - this.drag.downY) < 5;
      if (this.moving) {
        const m = this.moving;
        const { x, z } = m.object.position;
        m.object.position.copy(m.start);
        this.outline?.update();
        this.moving = null;
        if (!click && e.type === 'pointerup' && !this.recording) this.onMove?.(m.id, x, -z);
      } else if (this.layout) {
        if (click && !this.drag.pan && e.type === 'pointerup') this.onSelect?.(null);
      } else if (!this.recording && !this.move && !this.scrub) {
        if (click && e.type === 'pointerup') this.onSelect?.(this.hitObject(this.pointerRay(e.clientX, e.clientY))?.id ?? null);
        else this.onFrameChange?.({ tilt: Math.round((this.pitch * 180) / Math.PI) });
      }
      this.drag = null;
    };
    on(c, 'pointerup', release);
    on(c, 'pointercancel', release);
    on(c, 'lostpointercapture', release);
    on(
      c,
      'wheel',
      (e) => {
        if (this.layout) {
          e.preventDefault();
          if (this.moving) return;
          const r = c.getBoundingClientRect();
          const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
          this.layout.zoom(Math.exp(THREE.MathUtils.clamp(delta * (e.ctrlKey ? 0.012 : 0.0018), -1, 1)),
            (e.clientX - r.left - r.width / 2) / r.height, (e.clientY - r.top - r.height / 2) / r.height);
          return;
        }
        if (this.fixedShot || this.move || this.scrub || e.ctrlKey) return;
        e.preventDefault();
        this.zoom = Math.min(3, Math.max(0.35, this.zoom * Math.exp(e.deltaY * 0.0012)));
        this.camDist = this.baseDistance();
        this.onFrameChange?.({ distance: Math.round(this.zoom * 100) / 100 });
      },
      { passive: false },
    );
  }

  private manualPitch(pitch: number) {
    return THREE.MathUtils.clamp(pitch, PITCH.min, this.maxTilt);
  }

  /** Called with a planned object's id when it is clicked, or null when empty space is. */
  onSelect: ((id: string | null) => void) | null = null;
  private selected: string | null = null;
  private outline: THREE.BoxHelper | null = null;

  private pointerRay(clientX: number, clientY: number) {
    const r = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2), this.layout?.lens ?? this.camera);
    return ray;
  }
  private hitObject(ray: THREE.Raycaster) {
    if (!this.world) return null;
    for (const hit of ray.intersectObject(this.world.group, true)) {
      if ((hit.object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material?.visible === false) continue;
      for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
        if (!o.visible) break;
        const id = o.userData.planId ?? (o.name.startsWith('prop:') ? o.name.slice(5) : null);
        if (typeof id === 'string') return { id, object: o, point: hit.point };
      }
    }
    return null;
  }

  /** Outlines the selected object (its box, card or model), or clears the outline. */
  select(id: string | null) {
    this.selected = id;
    if (this.outline) {
      this.scene.remove(this.outline);
      this.outline.geometry.dispose();
      (this.outline.material as THREE.Material).dispose();
      this.outline = null;
    }
    if (!id || !this.world || this.recording || this.move || (this.fixedShot && !this.layout)) return;
    let target: THREE.Object3D | null = null;
    this.world.group.traverse((o) => {
      if (!target && o.visible && (o.userData.planId === id || o.name === `prop:${id}`)) target = o;
    });
    if (!target) return;
    this.outline = new THREE.BoxHelper(target, '#4f8cff');
    if (this.layout) {
      this.outline.material.depthTest = false;
      this.outline.renderOrder = 2;
    }
    this.scene.add(this.outline);
  }

  /** A jump from the on-screen button. */
  jump() {
    this.jumpQueued = true;
  }

  private gamepad(): { stick: Stick; look: [number, number]; jump: boolean } | null {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = [...pads].find((p) => p && p.connected);
    if (!pad) return null;
    const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);
    const down = (button: number) => Number(pad.mapping === 'standard' && !!pad.buttons[button]?.pressed);
    const x = (down(15) - down(14)) || dz(pad.axes[0] ?? 0);
    const y = (down(12) - down(13)) || -dz(pad.axes[1] ?? 0);
    const run = Boolean(pad.buttons[10]?.pressed || pad.buttons[7]?.pressed || pad.buttons[5]?.pressed);
    return { stick: { x, y, run }, look: [dz(pad.axes[2] ?? 0), dz(pad.axes[3] ?? 0)], jump: Boolean(pad.buttons[0]?.pressed) };
  }
  private padJumpHeld = false;

  private resize() {
    const w = this.recordSize?.width ?? Math.max(1, this.host.clientWidth);
    const h = this.recordSize?.height ?? Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.layout?.resize(this.camera.aspect);
    this.camera.updateProjectionMatrix();
  }

  private paused = false;
  pause(on: boolean) {
    if (this.paused === on) return;
    this.paused = on;
    this.clearInput();
    if (on) {
      if (this.raf) {
        cancelAnimationFrame(this.raf);
        this.raf = 0;
      }
    } else if (!this.disposed && !this.raf) {
      this.last = performance.now();
      this.since = this.last;
      this.frames = 0;
      this.tick();
    }
  }
  private setPilotOpacity(pilot: Pilot, opacity: number) {
    if (Math.abs(opacity - this.pilotOpacity) < 0.002) return;
    this.pilotOpacity = opacity;
    fadeTree(pilot.group, opacity);
  }
  private cancelDrag() {
    this.drag = null;
    if (this.moving) {
      this.moving.object.position.copy(this.moving.start);
      this.outline?.update();
      this.moving = null;
    }
  }
  private clearInput() {
    this.pointers.clear();
    this.cancelDrag();
    this.tap = null;
    this.steering = this.direction = 0;
    this.keys.clear();
    this.jumpQueued = false;
    this.touch = { x: 0, y: 0, run: false };
  }
  private tick = () => {
    if (this.paused || this.disposed) {
      this.raf = 0;
      return;
    }
    this.raf = requestAnimationFrame(this.tick);
    if (!this.host.clientWidth) return;
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 1 / 20);
    this.last = now;
    const world = this.world;
    const pilot = this.pilot;
    if (this.layout && world && pilot) {
      pilot.group.position.copy(this.body.position);
      pilot.group.rotation.y = this.heading;
      this.setPilotOpacity(pilot, 1);
      this.layout.draw(this.renderer, this.scene, world.group);
      if (this.layout.showsShot) {
        this.updateCamera(world, pilot, dt);
        if (this.outline) this.outline.visible = false;
        this.layout.drawShot(this.renderer, (aspect) => this.renderShot(world, aspect));
        if (this.outline) this.outline.visible = true;
      }
    } else {
      if (world && pilot) this.step(world, pilot, dt);
      this.renderShot(world);
    }
    this.measure(now);
  };

  private renderShot(world: Built | null, insetAspect?: number) {
    if (this.fixedShot && world) {
      this.fixedShot.draw(this.renderer, this.scene, world.group);
      return;
    }
    if (!insetAspect) return this.renderer.render(this.scene, this.camera);
    const aspect = this.camera.aspect;
    try {
      this.camera.aspect = insetAspect;
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera);
    } finally {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
  }

  private step(world: Built, pilot: Pilot, dt: number) {
    // Input: keys, then the on-screen stick, then a gamepad, whichever is pushed.
    const keys = keysToStick(this.keys);
    const pad = this.gamepad();
    let stick: Stick = keys;
    if (!keys.x && !keys.y && (this.touch.x || this.touch.y)) stick = this.touch;
    if (!stick.x && !stick.y && this.tap) stick = this.tap;
    this.tap = null;
    if (!stick.x && !stick.y && pad && (pad.stick.x || pad.stick.y)) stick = pad.stick;
    if (pad) {
      if (!this.fixedShot && !this.move && !this.scrub) {
        this.yaw -= pad.look[0] * dt * 2.6 * this.controls.sensitivity;
        this.pitch = this.manualPitch(this.pitch + pad.look[1] * dt * 1.8 * this.controls.sensitivity);
      }
      if (pad.jump && !this.padJumpHeld) this.jumpQueued = true;
      this.padJumpHeld = pad.jump;
    }
    // A manual turn bends a held course. A new direction always starts
    // relative to the picture, including when two keys briefly overlap.
    const direction = stick.x || stick.y ? Math.round(Math.atan2(stick.x, stick.y) * 4 / Math.PI) + 5 : 0;
    if (!direction || (this.direction && direction !== this.direction)) this.steering = 0;
    this.direction = direction;
    const move = moveFromInput(stick.x, stick.y, (this.fixedShot?.yaw ?? this.viewYaw) - this.steering);
    const speed = this.controls.pace * targetSpeed(move.amount, this.controls.alwaysRun || stick.run || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'), pilot.speeds);
    const vx = move.amount ? (move.dx / move.amount) * speed : 0;
    const vz = move.amount ? (move.dz / move.amount) * speed : 0;
    stepBody(this.body, pilot.capsule, world.collider, { vx, vz, jump: this.jumpQueued, jumpHeight: this.controls.jump }, dt, this.respawn);
    this.jumpQueued = false;
    const ground = Math.hypot(this.body.vx, this.body.vz);
    if (move.amount) this.targetHeading = move.heading;
    this.heading = pilot.humanMotion
      ? pilot.humanMotion.turn(this.heading, this.targetHeading, dt, this.controls.turn)
      : turnToward(this.heading, this.targetHeading, dt * 9 * this.controls.turn);
    pilot.group.position.copy(this.body.position);
    pilot.group.rotation.y = this.heading;
    const gait = pilot.update(ground, this.still ? 0 : dt, this.body.grounded);
    if (gait !== this.status.gait) this.report({ gait, speed: ground });

    this.updateCamera(world, pilot, dt);
  }

  private updateCamera(world: Built, pilot: Pilot, dt: number) {
    if (this.fixedShot) {
      this.setPilotOpacity(pilot, 1);
      world.update?.(this.fixedShot.lens, dt);
      return;
    }
    // Camera: orbit the character, pulled in front of anything in the way.
    const h = pilot.capsule.height;
    const target = this.camTarget.copy(this.body.position);
    target.y += (h * this.controls.aim) / 100;
    // A filming move steers the camera smoothly (ease in and out) over its length.
    if (this.move) {
      const m = this.move;
      if (m.kind === 'locked') {
        this.setPilotOpacity(pilot, 1);
        world.update?.(this.camera, dt);
        return;
      }
      const pose = sampleMove(m.kind, m.from, (performance.now() - m.started) / (1000 * m.seconds), m.strength);
      this.yaw = pose.yaw;
      this.pitch = pose.pitch;
      this.zoom = pose.zoom;
    }
    // Preview poses are derived from the live view, never written back to it.
    const live = { yaw: this.yaw, pitch: this.pitch, zoom: this.zoom };
    const view = this.scrub ? sampleMove(this.scrub.kind, live, this.scrub.progress, this.scrub.strength) : live;
    this.viewYaw = view.yaw;
    const [ox, oy, oz] = orbitOffset(view.yaw, view.pitch, 1);
    const dir = this.camDir.set(ox, oy, oz);
    const wanted = this.baseDistance(view.zoom);
    // Blocked close behind (a wall, a low ceiling): rise over the character instead, as far as the
    // space allows, and ease back down once there is room.
    let hit = rayHit(world.collider, target, dir, wanted);
    let lift = 0;
    if (view.pitch < PITCH.max && hit !== null && hit < wanted * 0.6) {
      let best = hit;
      for (const extra of [0.2, 0.4]) {
        const p = clampPitch(view.pitch + extra);
        const [lx, ly, lz] = orbitOffset(view.yaw, p, 1);
        const d = this.camProbe.set(lx, ly, lz);
        const h2 = rayHit(world.collider, target, d, wanted);
        if ((h2 ?? wanted) > best + 0.2) {
          best = h2 ?? wanted;
          lift = p - view.pitch;
          if (best >= wanted * 0.75) break;
        }
      }
    }
    if (!this.scrub) {
      this.lift += (lift - this.lift) * Math.min(1, dt * (lift > this.lift ? 6 : 2));
      lift = this.lift;
    }
    if (view.pitch < PITCH.max && lift > 0.01) {
      const [lx, ly, lz] = orbitOffset(view.yaw, clampPitch(view.pitch + lift), 1);
      dir.set(lx, ly, lz);
      hit = rayHit(world.collider, target, dir, wanted);
    }
    const distance = cameraDistance(wanted, hit, this.scrub ? wanted : this.camDist, dt, Math.max(0.25, pilot.capsule.radius));
    if (!this.scrub) this.camDist = distance;
    // A camera closer than the character's own size would see from inside it: fade it instead.
    const r = Math.max(pilot.capsule.radius, pilot.capsule.height * 0.5);
    this.setPilotOpacity(pilot, Math.min(1, Math.max(0.2, (distance - r * 0.9) / (r * 1.2))));
    this.camera.position.copy(target).addScaledVector(dir, distance);
    // At the pole, lookAt loses its horizontal reference. Keep yaw as
    // the orientation of the top edge of the picture.
    if (view.pitch >= PITCH.max) this.camera.rotation.set(-view.pitch, view.yaw, 0, 'YXZ');
    else this.camera.lookAt(target);
    this.camera.near = Math.max(0.02, Math.min(0.1, h * 0.03));
    this.camera.updateProjectionMatrix();
    world.update?.(this.camera, dt);
  }

  /** While recording, full resolution is held so the clip is sharp, whatever the frame rate. */
  /**
   * Recording: the canvas draws at the clip's own size (1280 x 720, 720 x 1280 or 960 x 960 by its
   * shape), shown letterboxed in the stage, so the clip has exactly that frame whatever the window.
   * Without a size it keeps the stage's shape at full resolution. Off restores the stage.
   */
  setRecording(on: boolean, size?: { width: number; height: number }) {
    if (on) this.setLayout(null);
    this.recording = on;
    if (on) {
      this.focus();
      if (this.moving) this.moving.object.position.copy(this.moving.start);
      this.moving = null;
    }
    this.select(this.selected);
    this.recordSize = on && size ? size : null;
    if (on && !size && this.ratio < this.maxRatio) {
      this.ratio = Math.max(1, this.maxRatio);
      this.renderer.setPixelRatio(this.ratio);
    }
    if (this.recordSize) this.renderer.setPixelRatio(1);
    else this.renderer.setPixelRatio(this.ratio);
    this.canvas.style.objectFit = this.recordSize ? 'contain' : '';
    this.resize();
  }
  /** World heading stays independent of camera orbits. No scene data leaves the tab. */
  shotMark() {
    const speed = Math.hypot(this.body.vx, this.body.vz);
    const walk = (this.pilot?.speeds.walk ?? 1) * this.controls.pace;
    return {
      heading: this.heading, yaw: this.fixedShot?.yaw ?? this.viewYaw, pitch: this.fixedShot?.pitch ?? this.pitch,
      speed, running: speed > walk * 1.45,
      grounded: this.body.grounded, vy: this.body.vy,
    };
  }

  private recording = false;
  private recordSize: { width: number; height: number } | null = null;

  private scrub: { kind: FilmMove; progress: number; strength: number } | null = null;
  previewFrame(kind: FilmMove, progress: number, strength: number) {
    if (this.scrub && !progress) this.viewYaw = this.yaw;
    this.scrub = progress > 0 && !this.fixedShot && !this.recording && !this.move ? { kind, progress, strength } : null;
  }

  // Floor coordinates use the same X/Z plane as the live camera. The route
  // shows the planned move. The marker follows the actual collision-safe lens.
  monitor(kind: FilmMove, strength: number) {
    const from = this.move?.from ?? { yaw: this.yaw, pitch: this.pitch, zoom: this.zoom };
    const { x, z } = this.body.position;
    const path = Array.from({ length: 33 }, (_, i) => {
      const p = sampleMove(kind, from, i / 32, strength);
      const [dx, , dz] = orbitOffset(p.yaw, p.pitch, this.baseDistance(p.zoom));
      return [x + dx, z + dz] as const;
    });
    const eye = this.camera.position;
    const halfAngle = Math.atan(Math.tan(this.camera.fov * Math.PI / 360) * this.camera.aspect);
    const progress = this.move ? Math.min(1, (performance.now() - this.move.started) / (1000 * this.move.seconds)) : this.scrub?.progress ?? 0;
    return { x, z, heading:this.heading, path, cx: eye.x, cz: eye.z, height: eye.y - this.body.position.y, yaw:this.viewYaw, halfAngle, progress };
  }

  setCameraMove(kind: FilmMove, seconds = 8, strength = 1) {
    this.scrub = null;
    if (this.move) {
      const { yaw, pitch, zoom } = this.move.from;
      this.yaw = yaw;
      this.pitch = pitch;
      this.zoom = zoom;
      this.camDist = this.baseDistance();
    }
    this.viewYaw = this.yaw;
    this.move = kind === 'none' ? null : { kind, from: { yaw: this.yaw, pitch: this.pitch, zoom: this.zoom }, seconds, started: performance.now(), strength };
    this.select(this.selected);
  }
  private move: { kind: FilmMove; from: { yaw: number; pitch: number; zoom: number }; seconds: number; started: number; strength: number } | null = null;

  /** Holds 60 frames a second by trading resolution: lower when slow, back up when there is room. */
  private measure(now: number) {
    this.frames++;
    if (now - this.since < 1000) return;
    const fps = (this.frames * 1000) / (now - this.since);
    this.canvas.dataset.fps = String(Math.round(fps));
    this.frames = 0;
    this.since = now;
    let next = this.ratio;
    if (this.recording) return;
    const minimum = this.host.clientWidth < 600 ? 1 : 0.85;
    if (fps < 52 && this.ratio > minimum) next = Math.max(minimum, this.ratio * 0.85);
    else if (fps > 58.5 && this.ratio < this.maxRatio) next = Math.min(this.maxRatio, this.ratio * 1.08);
    if (Math.abs(next - this.ratio) > 0.01) {
      this.ratio = next;
      this.renderer.setPixelRatio(next);
      this.resize();
    }
    this.canvas.dataset.ratio = this.ratio.toFixed(2);
  }

  dispose() {
    this.disposed = true;
    ++this.loads;
    ++this.pilotLoads;
    this.select(null);
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.observer.disconnect();
    this.cleanup.forEach((f) => f());
    if (this.world) {
      this.scene.remove(this.world.group);
      this.world.dispose();
    }
    this.pilot?.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
