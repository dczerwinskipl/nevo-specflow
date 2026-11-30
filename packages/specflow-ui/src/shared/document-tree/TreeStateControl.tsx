import {
  Button,
  Icon,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
  hitAreaClassName,
} from '@nevo/ui';
import type { TreeRowState } from './TreeRows';

/** Inspectable row state: its own target, independent of opening the file or its actions. */
export function TreeStateControl({ name, state }: { name: string; state: TreeRowState }) {
  const disclosure = state.disclosure;
  if (!disclosure) {
    return null;
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`${name}: ${state.text}`}
          className={cn(
            hitAreaClassName,
            'mr-2 shrink-0 min-w-control-height-compact @max-md/tree-row:w-control-height-compact @max-md/tree-row:px-0',
          )}
        >
          <span
            className={cn(
              'flex items-center gap-1 text-body-sm font-normal',
              state.tone === 'attention'
                ? 'text-status-attention'
                : state.tone === 'secondary'
                  ? 'text-content-secondary'
                  : 'text-content-muted',
            )}
          >
            <Icon
              name={disclosure.icon}
              size="sm"
              className={state.tone === 'attention' ? undefined : '@md/tree-row:hidden'}
            />
            <span className="@max-md/tree-row:sr-only">{state.text}</span>
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3 text-body-sm text-content-secondary">
        <p className="text-title-sm text-content-primary">{disclosure.title}</p>
        {disclosure.details.map((line, index) => (
          <p key={`${index}:${line}`} className="mt-2">
            {line}
          </p>
        ))}
      </PopoverContent>
    </Popover>
  );
}
