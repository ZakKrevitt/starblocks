'use client';

import { useState } from 'react';
import { Copy, Plus, RotateCcw, RotateCw, Trash2, ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { Button } from '../ui/button/button';
import { Select } from '../ui/select/select';
import { Switch } from '../ui/switch/switch';
import { Input } from '../ui/input/input';
import { ASSETS, ASSET_KEYS, type Asset } from './stage-assets';
import { MAX_OBJECTS, type Plan, type SceneObject } from './worldshop-plan';
import type { EditOp } from './stage-edit';
import styles from './play.module.css';

type Props = {
  shelf?: boolean;
  plan: Plan;
  object: SceneObject | null;
  select: (id: string | null) => void;
  insert: (item: Asset | SceneObject) => void;
  apply: (ops: EditOp[]) => void;
  snap: boolean;
  setSnap: (flag: boolean) => void;
};

// Commit on blur or Enter. Typing 12.5 should never write 1 and 12 as separate saves.
function Measure({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <Input
      key={value}
      type="number"
      label={label}
      step="any"
      defaultValue={value}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = String(value);
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
      onBlur={(e) => {
        const field = e.currentTarget;
        const n = field.valueAsNumber;
        field.value = String(value);
        if (Number.isFinite(n) && n !== value) onChange(n);
      }}
    />
  );
}

export function PropTools({ shelf, plan, object, select, insert, apply, snap, setSnap }: Props) {
  const [step, setStep] = useState(0.25);
  const [asset, setAsset] = useState<Asset>('bench');
  const full = plan.objects.length >= MAX_OBJECTS;
  const visible = plan.objects.filter((o) => o.category !== 'decal');
  const move = (dx: number, dy: number) => object && apply([{ op: 'move', id: object.id, x: object.x + dx * step, y: object.y + dy * step }]);
  const grow = (k: number) => object && apply([{ op: 'resize', id: object.id, w: object.w * k, d: object.d * k, h: object.h * k }]);
  return (
    <>
      {!shelf && (
        <div className={styles.addRow}>
          <Select
            label="Add a prop"
            value={asset}
            onValueChange={(v) => setAsset(v as Asset)}
            options={ASSET_KEYS.map((k) => ({ label: ASSETS[k].label, value: k })).sort((a, b) => a.label.localeCompare(b.label))}
          />
          <Button variant="primary" disabled={full} onClick={() => insert(asset)}>
            <Plus size={16} aria-hidden />
            Add
          </Button>
        </div>
      )}
      {full && <p className="muted small">This set has {MAX_OBJECTS} objects. Remove one to add another.</p>}
      {visible.length > 0 && (
        <Select
          label={`Objects (${visible.length})`}
          placeholder="Select in the scene or here"
          value={object?.id ?? ''}
          onValueChange={select}
          options={visible.map((o, i) => ({ label: `${i + 1}. ${o.label}`, value: o.id }))}
        />
      )}
      <Switch label="Snap drags to 25 cm" checked={snap} onCheckedChange={setSnap} />
      {object && (
        <div key={object.id} className={styles.edit}>
          <div className={styles.selectedHead}>
            <h3>{object.label}</h3>
            <Button size="sm" variant="ghost" onClick={() => select(null)}>
              Done
            </Button>
          </div>
          <p className="muted small">Drag the selected prop in the scene or floor plan.</p>
          <div className={styles.measures}>
            {(
              [
                ['x', 'Across (m)'],
                ['y', 'Into set (m)'],
                ['z', 'Lift (m)'],
                ['w', 'Width (m)'],
                ['d', 'Depth (m)'],
                ['h', 'Height (m)'],
                ['rot', 'Turn (°)'],
              ] as const
            ).map(([key, label]) => (
              <Measure key={key} label={label} value={object[key]} onChange={(n) => apply([{ op: 'wdh'.includes(key) ? 'resize' : 'move', id: object.id, [key]: n }])} />
            ))}
            <Select
              label="Nudge"
              value={String(step)}
              onValueChange={(v) => setStep(Number(v))}
              options={[0.05, 0.1, 0.25, 0.5, 1].map((n) => ({ value: String(n), label: n + ' m' }))}
            />
          </div>
          <div className={styles.nudges}>
            {(
              [
                [ArrowLeft, -1, 0, 'Move left'],
                [ArrowRight, 1, 0, 'Move right'],
                [ArrowUp, 0, 1, 'Move back'],
                [ArrowDown, 0, -1, 'Move toward the entrance'],
              ] as const
            ).map(([Icon, x, y, name]) => (
              <Button key={name} variant="secondary" aria-label={name} title={name} onClick={() => move(x, y)}>
                <Icon size={16} />
              </Button>
            ))}
            <Button variant="secondary" aria-label="Turn prop left" title="Turn prop left 15°" onClick={() => apply([{ op: 'move', id: object.id, rot: object.rot + 15 }])}>
              <RotateCcw size={16} />
            </Button>
            <Button variant="secondary" aria-label="Turn prop right" title="Turn prop right 15°" onClick={() => apply([{ op: 'move', id: object.id, rot: object.rot - 15 }])}>
              <RotateCw size={16} />
            </Button>
          </div>
          <div className={styles.filmRow}>
            <Button variant="secondary" onClick={() => grow(1 / 1.15)}>
              Smaller
            </Button>
            <Button variant="secondary" onClick={() => grow(1.15)}>
              Bigger
            </Button>
            <Button variant="secondary" disabled={full} onClick={() => insert(object)}>
              <Copy size={15} />
              Duplicate
            </Button>
            <Button variant="danger" aria-label={'Delete ' + object.label} onClick={() => apply([{ op: 'remove', id: object.id }])}>
              <Trash2 size={15} />
              Remove
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

// A second, orthographic view. Pointer moves only update the ghost, one drop is one undo.
export function FloorPlan({
  plan,
  selected,
  select,
  move,
  snap,
}: {
  plan: Plan;
  selected: string | null;
  select: Props['select'];
  move: (id: string, x: number, y: number) => void;
  snap: boolean;
}) {
  const { width, depth } = plan.room;
  const [drag, setDrag] = useState<{ id: string; pointer: number; x: number; y: number; dx: number; dy: number } | null>(null);
  const point = (e: React.PointerEvent<SVGSVGElement>) => new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
  return (
    <svg
      className={styles.map}
      viewBox={`-1 -1 ${width + 2} ${depth + 2}`}
      aria-label="Floor plan in metres. Drag objects to move them."
      role="img"
      onPointerDown={(e) => {
        if (drag) return;
        const id = (e.target as Element).getAttribute('data-object');
        const obj = plan.objects.find((o) => o.id === id);
        select(obj?.id ?? null);
        if (!obj) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = point(e);
        setDrag({ id: obj.id, pointer: e.pointerId, x: obj.x, y: obj.y, dx: obj.x - p.x, dy: obj.y - depth + p.y });
      }}
      onPointerMove={(e) => {
        if (!drag || drag.pointer !== e.pointerId) return;
        const p = point(e);
        const grid = snap ? 4 : 100;
        setDrag({ ...drag, x: Math.round((p.x + drag.dx) * grid) / grid, y: Math.round((depth - p.y + drag.dy) * grid) / grid });
      }}
      onPointerUp={(e) => {
        if (drag?.pointer === e.pointerId) {
          const o = plan.objects.find((o) => o.id === drag.id);
          if (o && (o.x !== drag.x || o.y !== drag.y)) move(drag.id, drag.x, drag.y);
          setDrag(null);
        }
      }}
      onPointerCancel={() => setDrag(null)}
    >
      <rect width={width} height={depth} fill="var(--surface)" stroke="var(--border-strong)" strokeWidth={0.06} />
      {Array.from({ length: Math.min(100, Math.ceil(Math.max(width, depth))) }, (_, i) => (
        <path key={i} d={`M0 ${i < depth ? i : 0}h${width} M${i < width ? i : 0} 0v${depth}`} stroke="var(--border)" strokeWidth={0.025} />
      ))}
      {plan.objects
        .filter((o) => o.category !== 'decal')
        .map((o) => {
          const pos = drag?.id === o.id ? drag : o;
          return (
            <rect
              key={o.id}
              data-object={o.id}
              x={-o.w / 2}
              y={-o.d / 2}
              width={o.w}
              height={o.d}
              transform={`translate(${pos.x} ${depth - pos.y}) rotate(${-o.rot})`}
              fill={selected === o.id ? 'var(--accent)' : 'var(--text-muted)'}
              stroke="var(--text)"
              strokeWidth={0.035}
              rx={0.06}
            >
              <title>{o.label}</title>
            </rect>
          );
        })}
    </svg>
  );
}
