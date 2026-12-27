import { useId, useState, type ReactNode } from 'react';
import { Icon, cn } from '@nevo/ui';

/** One line of the CI/CD page: 36 px, 44 px on touch; a long name has room above and below. */
export const rowClassName =
  'flex min-h-9 min-w-0 items-center gap-2 py-2 text-body-md pointer-coarse:min-h-11';

/**
 * A row that opens more under it: the whole row is the button. `chevron="start"` for a row that only
 * counts what it opens, `end` for a row with a state icon of its own.
 */
export function RowDisclosure({
  row,
  chevron,
  className,
  children,
}: {
  readonly row: ReactNode;
  readonly chevron: 'start' | 'end';
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const content = useId();
  const indicator = (
    <Icon
      name={chevron === 'start' ? 'chevron-right' : 'chevron-down'}
      size="sm"
      className={cn(
        'shrink-0 text-content-secondary transition-transform motion-reduce:transition-none',
        open && (chevron === 'start' ? 'rotate-90' : 'rotate-180'),
      )}
    />
  );

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={content}
        className={cn(
          rowClassName,
          'w-full cursor-pointer rounded-control-inline text-left focus-visible:outline-2 focus-visible:outline-focus-ring',
          className,
        )}
        onClick={() => setOpen(!open)}
      >
        {chevron === 'start' ? indicator : null}
        {row}
        {chevron === 'end' ? indicator : null}
      </button>
      <div id={content} hidden={!open}>
        {open ? children : null}
      </div>
    </>
  );
}
