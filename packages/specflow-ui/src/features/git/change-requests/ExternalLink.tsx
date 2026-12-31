import { Icon, Link, Typography, buttonVariants, cn } from '@nevo/ui';
import { ExternalLink as ExternalLinkGlyph } from 'lucide-react';
import { textActionClassName } from '../../../shared/actions';

/** A page of the host or of the service that reports a check, in a new tab. */
export function ExternalLink({
  href,
  about,
  className,
  children,
}: {
  readonly href: string;
  /** What it opens, for a reader who does not see the row: several links have the same text. */
  readonly about?: string;
  /** The size of the text actions that it stands with. */
  readonly className?: string;
  readonly children: string;
}) {
  return (
    <Link
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      // The size of a text action: only its hit area reaches the touch target.
      className={cn(textActionClassName, 'shrink-0 text-body-sm whitespace-nowrap', className)}
      {...(about === undefined ? {} : { 'aria-label': `${children}, ${about}` })}
    >
      <span className="inline-flex items-center gap-1">
        {children}
        <Icon name={ExternalLinkGlyph} size="sm" className="size-3" />
      </span>
    </Link>
  );
}

/** The same where it is the one thing to do: it looks as the compact buttons it stands with. */
export const ExternalButton = ({
  href,
  about,
  children,
}: {
  readonly href: string;
  /** The whole name for a reader who does not see the page; it begins with the visible text. */
  readonly about: string;
  readonly children: string;
}) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer noopener"
    aria-label={about}
    className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'whitespace-nowrap')}
  >
    <Typography variant="label-sm" className="block text-current">
      {children}
    </Typography>
    <Icon name={ExternalLinkGlyph} size="sm" className="size-3" />
  </a>
);
