// Drawing the code world (src/lib/code-world.ts, the plan as data, shared with the 3D playground)
// in three.js, for the Export dialog's blockout and the walkable world's share page.
//
// `drawCodeWorld` must stay self-contained: it takes three.js and the data as arguments and uses
// nothing from outside its body, because the share page inlines it with Function.prototype.toString
// so the app and the standalone page draw the very same world.
import type { CodeWorld } from './code-world';
import type { Plan } from './worldshop-plan';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type DrawnWorld = {
  group: any;
  /** Each object's mesh by plan id (`userData.planId`), for picking and nudging. */
  objects: Map<string, any>;
  eye: any;
  target: any;
  fov: number;
  /** The walkable floor inside the walls, in three.js x and z. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
};

export function drawCodeWorld(THREE: any, world: CodeWorld): DrawnWorld {
  const group = new THREE.Group();
  group.name = 'code-world';
  const { width: W, depth: D, height: H } = world.room;
  // Colours are softened toward clay so the blockout reads as a model of the place, not a render.
  const clay = new THREE.Color('#d6d1c8');
  const mat = (color: string, emissive?: string) =>
    new THREE.MeshStandardMaterial({ color: new THREE.Color(color).lerp(clay, world.market ? 0.035 : 0.35), roughness: 0.9, metalness: 0, emissive: new THREE.Color(emissive || '#000000'), emissiveIntensity: emissive ? 0.6 : 0 });
  const span = world.outdoor ? 3 : 1;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W * span, D * span), mat(world.grass ? '#5d6b48' : world.floor));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(W / 2, 0, -D / 2);
  floor.receiveShadow = true;
  floor.name = 'floor';
  group.add(floor);
  if (!world.outdoor) {
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, D), mat('#d8d4cc'));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(W / 2, H, -D / 2);
    ceiling.name = 'ceiling';
    group.add(ceiling);
  }
  const box = (b: CodeWorld['objects'][number]) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.size[0], b.size[1], b.size[2]), mat(b.color, b.emissive));
    mesh.position.set(b.c[0], b.c[1], b.c[2]);
    mesh.rotation.y = b.yaw;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = b.label || b.id;
    return mesh;
  };
  for (const w of world.walls) group.add(box(w));
  const objects = new Map<string, any>();
  for (const o of world.objects) {
    const mesh = box(o);
    mesh.userData.planId = o.id;
    if (o.parts) {
      // Keep the parent box for the WorldShop plan picker's non-recursive raycast.
      mesh.material.visible = false;
      mesh.castShadow = mesh.receiveShadow = false;
      for (const [x,y,z,w,h,d,colour] of o.parts) {
        const part = box({ ...o, size:[w,h,d], c:[x,y,z], color:colour === '#eb482a' && o.label==='Market stall' && o.c[2] < -10 ? (o.c[2] < -14 ? '#239495' : '#ffb021') : colour ?? o.color, yaw:0 });
        mesh.add(part);
      }
    }
    objects.set(o.id, mesh);
    group.add(mesh);
  }
  if (world.market && !world.plain) {
    // Scenery beyond the walkable area and painted paving, never part of picking or collisions.
    const dressing=(color:string,c:number[],size:number[])=>{
      const plane=new THREE.Mesh(new THREE.BoxGeometry(...size),mat(color));
      plane.position.set(...c);
      plane.receiveShadow=true;
      group.add(plane);
    };
    for (let i=0;i<13;i++){
      const h=5+4*Math.cos(i*1.12);
      dressing(i%2?'#80ad9f':'#6c9c97',[(i-6)*6+W/2,h/2,-D*2-5],[6,h,8]);
      if(i%3===0) {
        dressing('#fff7f3',[(i-6)*6+W/2,10+i%4,-D*2-4],[10,1.35,3]);
        dressing('#fff7f3',[(i-6)*6+W/2+1,11+i%4,-D*2-4],[4,1.1,3]);
      }
    }
    for(const side of [-1,1]) {
      dressing('#e8ba81',[W/2+side*2.45,0,-D/2],[0.72,0.014,D]);
      dressing('#fff3c7',[W/2+side*2,0,-D/2],[0.09,0.012,D]);
    }
    for(let i=0;i<D;i++)dressing('#a7957c',[W/2,0,-i],[5.6,0.018,0.016]);
  }
  const day = Math.max(0.05, world.daylight);
  group.add(new THREE.HemisphereLight(0xf2f4f8, world.market ? 0x908078 : 0x4a4540, (world.market ? 0.95 : world.outdoor ? 0.5 : 1.1) + day));
  const sun = new THREE.DirectionalLight(0xfff2e0, 2.2 * day);
  sun.position.set(world.market ? -14 : W * 0.2, H * 3 + 6, world.market ? 0 : D * 0.6);
  sun.shadow.normalBias=0.025;
  sun.target.position.set(W / 2, 0, -D / 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const reach = Math.max(W, D) * (world.market ? 0.72 : world.outdoor ? 1.5 : 0.8);
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.5, far: H * 6 + 40 });
  group.add(sun, sun.target);
  for (const l of world.lights) {
    const point = new THREE.PointLight(new THREE.Color(l.color), l.intensity, l.range, 2);
    point.position.set(l.c[0], l.c[1], l.c[2]);
    group.add(point);
  }
  if (world.fog) group.userData.fog = new THREE.FogExp2(new THREE.Color(world.fog.color), world.fog.density);
  const eye = new THREE.Vector3(world.camera.position[0], world.camera.position[1], world.camera.position[2]);
  const target = new THREE.Vector3(world.camera.target[0], world.camera.target[1], world.camera.target[2]);
  const m = 0.25;
  const bounds = world.outdoor ? { minX: -W, maxX: 2 * W, minZ: -2 * D, maxZ: D } : { minX: m, maxX: W - m, minZ: -D + m, maxZ: -m };
  return { group, objects, eye, target, fov: world.camera.fov, bounds };
}

/** A plan object's new place after the user drags its block (three.js x and z back to plan x and y). */
export function planPosition(room: { width: number; depth: number }, x: number, z: number) {
  const round = (n: number) => Math.round(n * 100) / 100;
  return { x: round(Math.min(room.width, Math.max(0, x))), y: round(Math.min(room.depth, Math.max(0, -z))) };
}

/**
 * Text description of the scene's geometry, surfaces, and layout for prompt drafting.
 */
export function planPrompt(
  plan: Plan,
  { backdrop = false } = {},
) {
  const where = plan.setting === 'interior' ? 'an interior' : plan.setting === 'semi_outdoor' ? 'a half-open space' : 'an outdoor place';
  const things = plan.objects
    .filter((o) => o.category !== 'decal')
    .slice(0, 24)
    .map((o) => (o.material ? `${o.label} (${o.material})` : o.label))
    .join(', ');
  const parts = [
    backdrop
      ? `A full 360 degree view of the surroundings of ${where}: ${plan.summary ?? plan.name ?? ''}`
      : `${plan.summary ?? plan.name ?? 'A place'}, ${where} rendered in a realistic style`,
    plan.time_of_day ? `Time of day: ${plan.time_of_day}.` : '',
    plan.mood?.length ? `Mood: ${plan.mood.join(', ')}.` : '',
    !backdrop && things ? `It holds ${things}.` : '',
    'The 360 scene is faultless, with no people, text or logos.',
  ];
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 3500);
}
