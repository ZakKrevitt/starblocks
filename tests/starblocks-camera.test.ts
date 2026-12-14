import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SetCamera, SetShot } from '../src/engine/set-camera';
import { SETS } from '../src/engine/stage-sets';
import { sampleMove } from '../src/engine/stage-camera';
import { describeShot } from '../src/editor/shot';
import { buildCodeWorld } from '../src/engine/code-world';
import { drawCodeWorld } from '../src/engine/plan-world';

const room = { width: 22, height: 8, depth: 32 };
const project = (view: SetCamera, x: number, y: number, z: number) => new THREE.Vector3(x, y, z).project(view.lens);

describe('StarBlocks placement cameras', () => {
  it('looks vertically down, with the entrance at the bottom and no parallax', () => {
    const v = new SetCamera('top', room);
    v.resize(16 / 9);
    const a = project(v, 21, 0, -3);
    const b = project(v, 21, 7, -3);
    expect(a.x).toBeGreaterThan(0);
    expect(a.y).toBeLessThan(0);
    expect(a.x).toBeCloseTo(b.x);
    expect(a.y).toBeCloseTo(b.y);
    v.dispose();
  });

  it('fits every room corner on phones, widescreen and square canvases from either angle', () => {
    const v = new SetCamera('orbit', room);
    for (const aspect of [0.75, 1, 2.3]) {
      v.resize(aspect);
      for (const angle of ['orbit', 'top'] as const) {
        v.setAngle(angle);
        for (let i = 0; i < 8; i++) {
          for (const x of [0, room.width])
            for (const z of [0, -room.depth])
              for (const y of [0, room.height]) {
                const p = project(v, x, y, z);
                expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(1);
              }
          v.rotate(Math.PI / 4);
        }
      }
    }
    v.dispose();
  });

  it('keeps the ground under the cursor fixed when zooming, and pans in screen axes after rotation', () => {
    const v = new SetCamera('orbit', room);
    v.resize(1.6);
    v.rotate(0.67, -0.09);
    const a = project(v, 9, 0, -16);
    v.zoom(0.6, a.x * 0.8, -a.y / 2);
    const b = project(v, 9, 0, -16);
    expect(b.x).toBeCloseTo(a.x);
    expect(b.y).toBeCloseTo(a.y);
    v.pan(64, -32, 400);
    const c = project(v, 9, 0, -16);
    expect(c.x - b.x).toBeCloseTo((2 * 64) / 640);
    expect(c.y - b.y).toBeCloseTo((2 * 32) / 400);
    v.dispose();
  });

  it('centres a prop through a view switch and keeps all rays above the working plane', () => {
    const v = new SetCamera('top', room);
    const prop = SETS[0].plan.plan.objects[0];
    v.frame(prop);
    v.setAngle('orbit');
    v.rotate(-0.5, -20);
    const p = project(v, prop.x, prop.z + prop.h / 2, -prop.y);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(0);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(), v.lens);
    expect(ray.ray.direction.y).toBeLessThan(-0.2);
    v.fit();
    expect(v.target.x).toBe(room.width / 2);
    v.dispose();
  });

  it('places a new prop in the middle of a deeply zoomed orbit, accounting for height', () => {
    const v = new SetCamera('orbit', room);
    v.resize(2);
    v.zoom(0.08);
    for (const height of [0.25, 1, 3.2, 7]) {
      const { x, y } = v.placement(height);
      const centre = project(v, x, height / 2, -y);
      expect(centre.x).toBeCloseTo(0);
      expect(centre.y).toBeCloseTo(0);
    }
    v.dispose();
  });

  it('reframes a tall selected prop when a flat view switches to orbit and resizes', () => {
    const v = new SetCamera('top', room);
    const o = { ...SETS[0].plan.plan.objects[0], w: 0.6, d: 0.6, h: 8, z: 0 };
    v.frame(o);
    v.setAngle('orbit');
    v.resize(0.65);
    expect(project(v, o.x, o.h, -o.y).y).toBeLessThan(1);
    expect(project(v, o.x, 0, -o.y).y).toBeGreaterThan(-1);
    v.dispose();
  });

  it('locks the exact recording gate, independent of edits, resizing or the previous camera', () => {
    for (const aspect of [9 / 16, 1, 16 / 9]) {
      for (const angle of ['orbit', 'top'] as const) {
        const view = new SetCamera(angle, room);
        view.resize(0.89);
        view.rotate(0.43, 0.12);
        view.frameActor(new THREE.Vector3(10, 0, -11), 1.85, aspect);
        view.pan(32, -8, 427);
        view.zoom(0.85);
        const mark = new THREE.Vector3(10, 0.9, -11);
        const inView = mark.clone().project(view.lens);
        const shot = new SetShot(view, aspect);
        const recorded = mark.clone().project(shot.lens);
        expect(recorded.x).toBeCloseTo(inView.x * Math.max(1, 0.89 / aspect));
        expect(recorded.y).toBeCloseTo(inView.y * Math.max(1, aspect / 0.89));
        expect(shot.yaw).toBeCloseTo(view.lens.rotation.y);
        expect(shot.pitch).toBeCloseTo(-view.lens.rotation.x);
        if (angle === 'top') expect(shot.pitch).toBeCloseTo(Math.PI / 2);
        view.fit();
        view.setAngle('orbit');
        view.rotate(1);
        expect(mark.clone().project(shot.lens)).toEqual(recorded);
        view.restore(shot);
        view.resize(2.1);
        const reframed = mark.clone().project(new SetShot(view, aspect).lens);
        expect(reframed.distanceTo(recorded)).toBeLessThan(1e-8);
        shot.setAspect(2);
        expect(mark.clone().project(shot.lens).y).toBeCloseTo(recorded.y);
        view.dispose();
      }
    }
  });

  it('temporarily takes off the roof and restores the real set, lights and weather', () => {
    const scene = new THREE.Scene();
    const set = SETS.find((s) => s.name === 'Living room')!;
    const plan = set.plan.plan;
    const { group, objects } = drawCodeWorld(THREE, buildCodeWorld(plan, set.spec));
    scene.add(group);
    const sky = new THREE.Color('orange');
    const fog = new THREE.Fog('grey', 2, 40);
    scene.fog = fog;
    scene.background = sky;
    const v = new SetCamera('orbit', plan.room);
    v.draw(
      {
        render: () => {
          expect(group.getObjectByName('ceiling').visible).toBe(false);
          expect(objects.get(plan.objects[0].id).visible).toBe(true);
          expect(scene.fog).toBeNull();
          expect(scene.children).toContain(v.grid);
        },
      } as unknown as THREE.WebGLRenderer,
      scene,
      group,
    );
    const shot = new SetShot(v, 1);
    v.rotate(1);
    shot.draw({
      render: (_scene: THREE.Scene, lens: THREE.Camera) => {
        expect(lens).toBe(shot.lens);
        expect(group.getObjectByName('ceiling').visible).toBe(false);
        expect(scene.children).not.toContain(v.grid);
      },
    } as unknown as THREE.WebGLRenderer, scene, group);
    expect(scene.fog).toBe(fog);
    expect(scene.background).toBe(sky);
    expect(scene.children).not.toContain(v.grid);
    expect(group.getObjectByName('ceiling').visible).toBe(true);
    v.dispose();
  });

  it('remains vertical at the start of a crane move and describes a top-down take to the model', () => {
    const pose = { yaw: 0.1, pitch: Math.PI / 2, zoom: 1 };
    expect(sampleMove('down', pose, 0, 1)).toEqual(pose);
    expect(sampleMove('down', pose, 0.1, 1).pitch).toBeGreaterThan(1.5);
    const marks = [0, 1].map((time) => ({
      time,
      heading: 0,
      yaw: 0,
      pitch: pose.pitch,
      speed: 0,
      running: false,
      grounded: true,
      vy: 0,
    }));
    const shot = describeShot(marks, 'locked', 'biped');
    expect(shot.direction).toContain('straight down');
    expect(shot.direction).not.toContain('facing the subject');
  });
});
