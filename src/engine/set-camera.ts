import * as THREE from 'three';
import type { Plan, SceneObject } from './worldshop-plan';

export type SetAngle = 'top' | 'orbit';
type Room = Plan['room'];
const { clamp, degToRad } = THREE.MathUtils;
const background = new THREE.Color('#343942');
const savedViewport = new THREE.Vector4();
const savedFloorScale = new THREE.Vector3();

// The film gate is the largest centred rectangle of the chosen aspect in
// the viewport. Save it in world units, independent of screen size or DPR.
export class SetShot {
  readonly lens: THREE.OrthographicCamera;
  readonly target: THREE.Vector3;
  readonly angle: SetAngle;
  readonly room: Room;
  readonly height: number;
  readonly yaw: number;
  readonly pitch: number;

  constructor(view: SetCamera, aspect: number) {
    this.angle = view.angle;
    this.room = view.room;
    this.target = view.target.clone();
    this.lens = view.lens.clone();
    this.yaw = view.lens.rotation.y;
    this.pitch = -view.lens.rotation.x;
    this.height = 2 * Math.min(this.lens.top, this.lens.right / aspect);
    this.setAspect(aspect);
  }

  setAspect(aspect: number) {
    this.lens.top = this.height / 2;
    this.lens.bottom = -this.lens.top;
    this.lens.right = this.lens.top * aspect;
    this.lens.left = -this.lens.right;
    this.lens.updateProjectionMatrix();
    this.lens.updateMatrixWorld();
  }

  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, group: THREE.Object3D) {
    drawSet(renderer, scene, group, this.room, this.lens);
  }
}

// A separate orthographic lens for blocking. One unit in the plan is one metre,
// with the entrance along +Z. The shot lens and its collision system stay intact.
export class SetCamera {
  readonly lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  readonly target = new THREE.Vector3();
  readonly grid: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  panTool = false;
  private preview: HTMLElement | null = null;

  tools(grid: boolean, pan: boolean, preview: HTMLElement | null) {
    this.grid.visible = grid;
    this.panTool = pan;
    this.preview = preview;
  }

  get showsShot() {
    return !!this.preview;
  }
  private aspect = 1;
  private yaw = 0;
  private tilt = 0;
  private span = 0;
  private framing: 'set' | 'manual' | SetShot | { diameter: number; height: number } = 'set';

  constructor(
    public angle: SetAngle,
    readonly room: Room,
  ) {
    const { width: w, depth: d } = room;
    const lines: number[] = [];
    for (let x = 0; x < w; x++) lines.push(x, 0, 0, x, 0, -d);
    for (let z = 0; z < d; z++) lines.push(0, 0, -z, w, 0, -z);
    lines.push(w, 0, 0, w, 0, -d, 0, 0, -d, w, 0, -d);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    this.grid = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({
        color: '#34475e',
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }),
    );
    this.grid.position.y = 0.012;
    this.setAngle(angle);
  }

  setAngle(angle: SetAngle) {
    this.angle = angle;
    this.yaw = angle === 'top' ? 0 : degToRad(35);
    this.tilt = angle === 'top' ? Math.PI / 2 : degToRad(42);
    this.update();
  }

  restore(shot: SetShot) {
    this.angle = shot.angle;
    this.target.copy(shot.target);
    this.yaw = shot.yaw;
    this.tilt = shot.pitch;
    this.framing = shot;
    this.update();
  }

  resize(aspect: number) {
    if (aspect > 0 && Number.isFinite(aspect)) this.aspect = aspect;
    this.update();
  }

  private extent(w: number, d: number, h: number) {
    const s = Math.abs(Math.sin(this.yaw)),
      c = Math.abs(Math.cos(this.yaw));
    return Math.max((c * w + s * d) / this.aspect, (s * w + c * d) * Math.sin(this.tilt) + h * Math.cos(this.tilt));
  }

  private update() {
    const { width, depth, height } = this.room;
    if (this.framing === 'set') {
      this.target.set(width / 2, height / 2, -depth / 2);
      this.span = 1.09 * this.extent(width, depth, height);
    } else if (this.framing instanceof SetShot) {
      this.span = Math.max(this.framing.height, 2 * this.framing.lens.right / this.aspect);
    } else if (this.framing !== 'manual') {
      const { diameter, height } = this.framing;
      this.span = Math.max(3, 1.65 * this.extent(diameter, diameter, height));
    }
    const lens = this.lens;
    lens.top = this.span / 2;
    lens.bottom = -lens.top;
    lens.right = lens.top * this.aspect;
    lens.left = -lens.right;
    // Explicit rotation keeps screen-up stable even when looking straight down.
    lens.rotation.set(-this.tilt, this.yaw, 0, 'YXZ');
    lens.position.set(0, 0, 150).applyQuaternion(lens.quaternion).add(this.target);
    lens.updateProjectionMatrix();
    lens.updateMatrixWorld();
  }

  fit() {
    this.framing = 'set';
    this.update();
  }

  frame(o: SceneObject) {
    this.framing = { diameter: Math.hypot(o.w, o.d), height: o.h };
    this.target.set(o.x, o.z + o.h / 2, -o.y);
    this.update();
  }

  frameActor(position: THREE.Vector3, height: number, aspect: number) {
    this.target.copy(position);
    this.target.y += height / 2;
    this.framing = 'manual';
    // Leave room for a few strides even in a portrait recording.
    this.span = Math.max(3, height * 3.5) * Math.max(1, aspect / this.aspect);
    this.update();
  }

  rotate(horizontal: number, vertical = 0) {
    if (this.framing === 'set' && this.angle === 'orbit') this.framing = 'manual';
    this.yaw += horizontal;
    if (this.angle === 'orbit') this.tilt = clamp(this.tilt + vertical, degToRad(15), degToRad(87));
    this.update();
  }

  // Intersect the centre ray with a horizontal plane through a new
  // prop's midpoint, even if the current pivot is high above the floor.
  placement(height: number) {
    const distance = (Math.min(height, this.room.height) / 2 - this.target.y) / Math.tan(this.tilt);
    return {
      x: this.target.x + distance * Math.sin(this.yaw),
      y: -this.target.z - distance * Math.cos(this.yaw),
    };
  }

  // Pan parallel to the floor. At shallow angles, a vertical screen pixel
  // covers more ground. The target stays inside the editable footprint.
  pan(dx: number, dy: number, height: number) {
    const scale = this.span / Math.max(1, height);
    const s = Math.sin(this.yaw),
      c = Math.cos(this.yaw);
    const dz = dy / Math.sin(this.tilt);
    this.framing = 'manual';
    this.target.x = clamp(this.target.x - (dx * c + dz * s) * scale, 0, this.room.width);
    this.target.z = clamp(this.target.z + (dx * s - dz * c) * scale, -this.room.depth, 0);
    this.update();
  }

  // x and y are the cursor's offset from centre in units of viewport height.
  zoom(factor: number, x = 0, y = 0) {
    const old = this.span;
    this.span = clamp(old * factor, 1.2, Math.max(100, 2 * this.extent(this.room.width, this.room.depth, this.room.height)));
    const delta = 1 - old / this.span;
    this.pan(x * delta, y * delta, 1);
  }

  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, group: THREE.Object3D) {
    drawSet(renderer, scene, group, this.room, this.lens, this.grid);
  }

  // Use a scissored region of the same WebGL drawing buffer. There is no
  // second context, screen readback or image URL, and this never runs in Shot.
  drawShot(renderer: THREE.WebGLRenderer, draw: (aspect: number) => void) {
    const el = this.preview;
    if (!el || !el.offsetWidth || !el.offsetHeight) return;
    const width = el.offsetWidth,
      height = el.offsetHeight;
    const x = el.offsetLeft,
      y = renderer.domElement.clientHeight - el.offsetTop - height;
    const viewport = renderer.getViewport(savedViewport);
    try {
      renderer.setViewport(x, y, width, height);
      renderer.setScissor(x, y, width, height);
      renderer.setScissorTest(true);
      draw(width / height);
    } finally {
      renderer.setScissorTest(false);
      renderer.setViewport(viewport);
    }
  }

  dispose() {
    this.grid.geometry.dispose();
    this.grid.material.dispose();
  }
}

// Hide the room shell and distant scenery only for this draw. Props and
// their raycast geometry are the same objects used for the finished shot.
function drawSet(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  group: THREE.Object3D,
  room: Room,
  lens: THREE.OrthographicCamera,
  grid?: THREE.LineSegments,
) {
  const hidden: THREE.Object3D[] = [];
  const floor = group.children.find((o) => o.name === 'floor');
  const hadFloorScale = Boolean(floor);
  if (floor) savedFloorScale.copy(floor.scale);
  const fog = scene.fog,
    sky = scene.background;
  for (const child of group.children) {
    if (
      child === floor ||
      !child.visible ||
      child.userData.planId ||
      child instanceof THREE.Light ||
      child.name.startsWith('prop:')
    )
      continue;
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      hidden.push(child);
      child.visible = false;
    }
  }
  if (floor instanceof THREE.Mesh && floor.geometry instanceof THREE.PlaneGeometry) {
    const { width, height } = floor.geometry.parameters;
    floor.scale.set(room.width / width, room.depth / height, 1);
  }
  if (grid) scene.add(grid);
  scene.fog = null;
  scene.background = background;
  try {
    renderer.render(scene, lens);
  } finally {
    if (grid) scene.remove(grid);
    scene.background = sky;
    scene.fog = fog;
    if (hadFloorScale) floor?.scale.copy(savedFloorScale);
    for (const child of hidden) child.visible = true;
  }
}
