import type { ReactNode } from 'react';
import { Collapsible } from '@nevo/ui';

/**
 * What a status or a dialog says on request: files, an explanation, what Git printed. Closed at
 * first, a quiet line of text; `details` of an `InlineNote`, or a line of its own.
 */
export function Details({
  label,
  children,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <Collapsible density="inline" className="text-body-sm text-content-secondary">
        {/* Over the touch area of the action in the line above, without moving the lines apart. */}
        <Collapsible.Trigger className="relative pointer-coarse:-my-2 pointer-coarse:py-2">
          {label}
        </Collapsible.Trigger>
        <Collapsible.Content>{children}</Collapsible.Content>
      </Collapsible>
    </div>
  );
}
