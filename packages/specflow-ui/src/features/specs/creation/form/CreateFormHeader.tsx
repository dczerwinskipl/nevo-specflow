import type { ReactNode, Ref } from 'react';
import { Typography } from '@nevo/ui';

/**
 * The top of a Create form, shared by both flows: what leads in (the location line or the way back
 * to the method choice), then the page heading that takes focus once the form is shown, without repeating the workspace title visually.
 */
export function CreateFormHeader({
  lead,
  heading,
  headingRef,
}: {
  lead: ReactNode;
  heading: string;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="grid gap-2">
      {lead}
      <header className="grid gap-2">
        <Typography
          as="h1"
          variant="title-lg"
          ref={headingRef}
          tabIndex={-1}
          className="sr-only outline-none"
        >
          {heading}
        </Typography>
      </header>
    </div>
  );
}
