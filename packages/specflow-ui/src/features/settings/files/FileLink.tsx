import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { cn, hitAreaClassName, type MarkdownDocumentLinkProps } from '@nevo/ui';
import { iconLinkClassName, IconLinkContent } from '../../../shared/controls/IconLink';
import { productIcons } from '../../../shared/product-icons';
import { useFileOrigin } from './fileVisit';
import { isMarkdownPath, markdownTarget } from './markdownTarget';

/**
 * A file of the project that Settings opens, as a file in a Session's messages looks. Its path when
 * it has no name of its own; a file of another type is not a link.
 */
export function FileLink({
  path,
  inText = false,
  children = path,
}: {
  path: string;
  /** Among the words of a text, where a larger target would cover the lines around it. */
  inText?: boolean;
  children?: ReactNode;
}) {
  const { search, visit } = useFileOrigin();
  if (!isMarkdownPath(path)) {
    return children;
  }

  return (
    <Link
      to="/settings/files/$"
      params={{ _splat: path }}
      search={search}
      state={{ specflowSettingsFile: visit }}
      title={path}
      className={cn(
        !inText && hitAreaClassName,
        iconLinkClassName,
        'max-w-full [overflow-wrap:anywhere]',
      )}
    >
      <IconLinkContent icon={productIcons.document.item}>{children}</IconLinkContent>
    </Link>
  );
}

/** The links of a shown Markdown file; one that leads nowhere is text with its address as a hint. */
export function markdownLinksOf(file: string) {
  return function renderLink({ children, href }: MarkdownDocumentLinkProps): ReactNode {
    const target = markdownTarget(file, href);
    switch (target.kind) {
      case 'file':
        return (
          <FileLink path={target.path} inText>
            {children}
          </FileLink>
        );
      case 'external':
        return undefined;
      case 'none':
        return <span title={href}>{children}</span>;
    }
  };
}
