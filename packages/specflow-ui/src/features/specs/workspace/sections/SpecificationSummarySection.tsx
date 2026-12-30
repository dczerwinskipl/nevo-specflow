import { Icon, Typography } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { DocumentContent, DocumentDescription } from '../../../documents';
import { productIcons } from '../../../../shared/product-icons';

export interface SpecificationSummarySectionProps {
  readonly title: string;
  /** The Specification's key (`nevo-2`); without one the line under the title names only the type. */
  readonly specificationKey?: string;
  /** A status under the title: its documents and Tasks look the same as before. */
  readonly isClosed?: boolean;
  readonly intro?: string;
  readonly overviewDocumentId?: string;
  readonly specId?: string;
  /** The overview holds only its initial content (a template): there is nothing to show yet. */
  readonly overviewInitialOnly?: boolean;
  /** Render only the identity header (title + kind/key), when description lives in Main. */
  readonly omitDescription?: boolean;
}

export interface SpecificationDescriptionProps {
  readonly title: string;
  readonly intro?: string;
  readonly overviewDocumentId?: string;
  readonly specId?: string;
  readonly overviewInitialOnly?: boolean;
}

/**
 * The Specification's intro and expandable overview document preview, placed at the top of Main so
 * expanding it never shifts Secondary.
 */
export function SpecificationDescription({
  title,
  intro,
  overviewDocumentId,
  specId,
  overviewInitialOnly = false,
}: SpecificationDescriptionProps) {
  const description = intro && intro.trim() !== title.trim() ? intro.trim() : undefined;
  // "Show more" continues a description the Runtime cut (it ends the cut text with `…`), or shows
  // the overview when there is no description; a whole one-paragraph description has nothing more.
  // Without a description an overview that is still its initial content (the template's headings)
  // is no description either: no "Show description" for it.
  const clamped = description === undefined ? !overviewInitialOnly : description.endsWith('…');

  return (
    <DocumentDescription
      key={`${specId}:${overviewDocumentId}`}
      // `summary` is already plain text bounded by the Runtime (320 graphemes): shown as is,
      // never parsed as Markdown again. A summary equal to the title adds nothing.
      intro={description}
      hasMore={Boolean(overviewDocumentId && specId) && clamped}
      renderDocument={
        overviewDocumentId && specId
          ? () => (
              <DocumentContent specId={specId} documentId={overviewDocumentId} omitTitle={title} />
            )
          : undefined
      }
    />
  );
}

/**
 * The title, the line that says what the page is (the Specification icon, "Specification" and its
 * key) and, unless omitted, the description and the main document preview.
 */
export function SpecificationSummarySection({
  title,
  specificationKey,
  isClosed = false,
  intro,
  overviewDocumentId,
  specId,
  overviewInitialOnly = false,
  omitDescription = false,
}: SpecificationSummarySectionProps) {
  const { t } = useTranslation();

  return (
    <div>
      <div className="grid gap-1">
        <Typography
          as="h1"
          tabIndex={-1}
          data-page-title
          variant="title-lg"
          className="font-semibold text-content-primary outline-none [overflow-wrap:anywhere]"
        >
          {title}
        </Typography>
        <Typography
          variant="body-sm"
          className="flex min-w-0 items-center gap-1.5 text-content-muted"
          data-page-kind=""
        >
          <Icon
            name={productIcons.specification.item}
            size="sm"
            className="text-content-secondary"
          />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-medium text-content-secondary">{t('specification.title')}</span>
            {specificationKey ? ` · ${specificationKey}` : null}
            {isClosed ? (
              <>
                {' · '}
                <span className="inline-flex items-center gap-1 align-bottom font-medium text-status-success">
                  <Icon name="circle-check" size="sm" />
                  {t('specifications.closed')}
                </span>
              </>
            ) : null}
          </span>
        </Typography>
      </div>
      {omitDescription ? null : (
        <SpecificationDescription
          title={title}
          {...(intro !== undefined ? { intro } : {})}
          {...(overviewDocumentId !== undefined ? { overviewDocumentId } : {})}
          {...(specId !== undefined ? { specId } : {})}
          overviewInitialOnly={overviewInitialOnly}
        />
      )}
    </div>
  );
}
