import { Badge } from '@nevo/ui';

/** Short names side by side. */
export function Chips({ items }: { items: readonly string[] }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <Badge key={item}>{item}</Badge>
      ))}
    </span>
  );
}

/** Paths, patterns or addresses, one under another. */
export function Lines({ items }: { items: readonly string[] }) {
  return (
    <span className="grid gap-0.5">
      {items.map((item) => (
        <span key={item}>{item}</span>
      ))}
    </span>
  );
}
