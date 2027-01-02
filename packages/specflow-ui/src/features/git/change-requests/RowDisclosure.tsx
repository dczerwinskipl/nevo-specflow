import { useId, useState, type ReactNode } from 'react';
import { Icon, cn } from '@nevo/ui';

/** A row that opens more under it: the whole row is the button. */
export function RowDisclosure({
  row,
  className,
  children,
}: {
  readonly row: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const content = useId();

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={content}
        className={cn(
          'flex min-h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-control-inline py-2 text-body-md pointer-coarse:min-h-11 text-left focus-visible:outline-2 focus-visible:outline-focus-ring',
          className,
        )}
        onClick={() => setOpen(!open)}
      >
        <Icon
          name="chevron-right"
          size="sm"
          className={cn(
            'shrink-0 text-content-secondary transition-transform motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
        {row}
      </button>
      <div id={content} hidden={!open}>
        {open ? children : null}
      </div>
    </>
  );
}
