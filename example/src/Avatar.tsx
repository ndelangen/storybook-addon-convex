export function Avatar({ name, color }: { name: string; color: string }) {
  return (
    <span className="avatar" style={{ background: color }} title={name} aria-label={name}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
