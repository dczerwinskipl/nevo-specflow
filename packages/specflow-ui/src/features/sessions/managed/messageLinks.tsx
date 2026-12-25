import { createContext, useContext } from 'react';
import {
  Icon,
  Link,
  type MarkdownDocumentImageProps,
  type MarkdownDocumentLinkProps,
} from '@nevo/ui';

/** Whether the Markdown being rendered is already inside a link. */
export const InsideLink = createContext(false);

/** A link of an agent's Markdown that leaves SpecFlow: it opens in a new tab. */
export function ExternalLink({ children, href, title }: MarkdownDocumentLinkProps) {
  return (
    <Link href={href} rel="noreferrer noopener" target="_blank" title={title}>
      <InsideLink.Provider value>{children}</InsideLink.Provider>
    </Link>
  );
}

export const isForeignAddress = (src: string) => /^(?:https?:|\/\/)/i.test(src);

/** An image at a foreign address: the owner opens it; showing the text never requests it. */
function ForeignImageLink({ alt, src, title }: MarkdownDocumentImageProps) {
  const insideLink = useContext(InsideLink);
  const name = (
    <>
      {/* The no-break space keeps the icon on the line of the first word. */}
      <span className="whitespace-nowrap">
        <Icon name="image" size="sm" className="inline align-[-2px]" />
        {'\u00a0'}
      </span>
      {alt && alt.length > 0 ? alt : src}
    </>
  );

  return insideLink ? (
    name
  ) : (
    <ExternalLink href={src} title={title}>
      {name}
    </ExternalLink>
  );
}

/** An image in an agent's Markdown: a foreign one is a link, any other is shown. */
export function MessageImage({ alt, src, title }: MarkdownDocumentImageProps) {
  if (!src) {
    return alt ? <span>{alt}</span> : null;
  }

  return isForeignAddress(src) ? (
    <ForeignImageLink alt={alt} src={src} title={title} />
  ) : (
    <img alt={alt ?? ''} className="my-3 h-auto max-w-full" src={src} title={title} />
  );
}
