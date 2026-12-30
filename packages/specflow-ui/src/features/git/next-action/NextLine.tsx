import { Icon, Skeleton, type IconGlyph, hitAreaClassName } from '@nevo/ui';
import { Link } from '@tanstack/react-router';
import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { useMessage } from '../../../i18n/message';
import type { NextLine as Line } from './nextAction';
import { useNextAction } from './useNextAction';

const lineClassName = `${hitAreaClassName} rounded-control-inline font-medium text-content-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring inline-flex w-fit max-w-full items-center gap-1`;

/** The one line of Now about what is left: neutral, as Now has a status and a primary action. */
export function NextLineText({ specId, line }: { readonly specId: string; readonly line: Line }) {
  const say = useMessage();
  const collection = useApplicationCollection();
  // The Branch page says some of them as sentences.
  const text = say(line.text).replace(/\.$/, '');
  const { to } = line;
  const linked = (glyph: IconGlyph): ReactNode => (
    <>
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
      <Icon name={glyph} size="sm" aria-hidden="true" className="shrink-0 text-content-muted" />
    </>
  );

  return (
    <p className="flex text-body-sm text-content-primary" data-next-line="">
      {to === undefined ? (
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{text}</span>
      ) : to === 'branch' ? (
        <Link
          to="/specs/$specId/repository"
          params={{ specId }}
          search={{ collection }}
          className={lineClassName}
        >
          {linked('chevron-right')}
        </Link>
      ) : 'ci' in to ? (
        <Link
          to="/specs/$specId/ci"
          params={{ specId }}
          search={{ collection, ...(to.ci === undefined ? {} : { number: to.ci }) }}
          className={lineClassName}
        >
          {linked('chevron-right')}
        </Link>
      ) : (
        <a href={to.url} target="_blank" rel="noreferrer noopener" className={lineClassName}>
          {linked(ExternalLink)}
        </a>
      )}
    </p>
  );
}

/** The line of finished work in Now; its place is held until it is known. */
export function NextLine({ specId }: { readonly specId: string }) {
  const { next } = useNextAction(specId);
  if (next.kind === 'reading') {
    return (
      <div className="flex h-[1lh] items-center text-body-sm" aria-hidden="true">
        <Skeleton className="h-3.5 w-48" />
      </div>
    );
  }

  return next.line ? <NextLineText specId={specId} line={next.line} /> : null;
}
