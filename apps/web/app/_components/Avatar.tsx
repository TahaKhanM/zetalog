export function Avatar({ name, size }: { name: string; size: number }): React.JSX.Element {
  return (
    <span
      className="avatar avatar--monogram num"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
      aria-hidden="true"
    >
      {(name || '?').charAt(0).toUpperCase()}
    </span>
  );
}
