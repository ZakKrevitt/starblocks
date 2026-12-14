import { useRef, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function Pick<T extends string>({
  title,
  value,
  change,
  items,
  small = false,
  icon,
}: {
  title: string;
  value: T;
  change: (v: T) => void;
  items: readonly (readonly [T, string])[];
  small?: boolean;
  icon?: ReactNode;
}) {
  const pointer = useRef(false);
  return (
    <label className={small ? 'pick compact' : 'pick'}>
      {!small && title}
      <span>
        {icon}
        <select
          aria-label={title}
          value={value}
          onPointerDown={() => {
            pointer.current = true;
          }}
          onKeyDown={() => {
            pointer.current = false;
          }}
          onChange={(e) => {
            change(e.target.value as T);
            if (pointer.current && !e.currentTarget.closest('dialog')) e.currentTarget.blur();
            pointer.current = false;
          }}
        >
          {items.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </span>
    </label>
  );
}
export function Dial({
  title,
  value,
  range,
  change,
  unit = '',
}: {
  title: string;
  value: number;
  range: [number, number, number];
  change: (v: number) => void;
  unit?: string;
}) {
  return (
    <label className="dial">
      {title}
      <output>
        {value}
        {unit}
      </output>
      <input
        type="range"
        value={value}
        min={range[0]}
        max={range[1]}
        step={range[2]}
        onPointerUp={(e) => e.currentTarget.blur()}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  );
}
export function Tool({
  label,
  children,
  disabled,
  onClick,
  active,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button className="tool" aria-label={label} title={label} onClick={onClick} disabled={disabled} aria-pressed={active}>
      {children}
    </button>
  );
}
