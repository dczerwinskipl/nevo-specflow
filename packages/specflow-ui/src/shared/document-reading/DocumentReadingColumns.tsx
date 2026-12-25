import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@nevo/ui';
import { outlineColumnWidth } from './markdownOutline';

/**
 * The one content edge of a rendered document (the Documents preview, the documentation article):
 * the scroll panel's padding. Lines outside the reading column (a source editor's type line, a way
 * back to a Session) take the same inline gutter, so the document's first characters line up.
 */
export const documentPanelPaddingClassName = 'p-6';
export const documentGutterClassName = 'px-6';

/** The gap before each column beside the text (px). */
const columnGap = 32;

/**
 * The reading arrangement of a rendered document inside its padded scroll panel, one geometry for
 * every reading surface:
 * - with a column (`aside`, `extraColumn`), the text keeps its readable measure and the columns
 *   stay in view beside it, each `outlineColumnWidth(panelWidth)` wide after a 32 px gap; the group
 *   is centred, so a wider panel gets two equal outer gutters instead of one empty band;
 * - without one, the text alone at its readable measure, centred.
 * The text keeps its place in the tree in both, so a change of width (a turned phone) keeps its
 * state: the zoom and the open full screen of a diagram, the focus.
 * `lead` is the first line of the content (a note), in the flow above the text. A heading reached
 * with a pointer drops its focus ring (`useHeadingNavigation`).
 */
export function DocumentReadingColumns({
  panelWidth = 0,
  lead,
  text,
  aside,
  extraColumn,
}: {
  /** Measured scroll panel width, used when there are columns beside the text. */
  panelWidth?: number;
  lead?: ReactNode;
  text: ReactNode;
  /** The sticky column beside the text (Properties and Contents); none on a narrow panel. */
  aside?: ReactNode;
  /** A further column after it, as wide as the first (it sizes and positions itself). */
  extraColumn?: ReactNode;
}) {
  const { t } = useTranslation();
  const columnWidth = outlineColumnWidth(panelWidth);
  const leadBlock = lead ? <div className="mb-4">{lead}</div> : null;
  const quietFocus = '[&_[data-quiet-focus=pointer]]:outline-none';
  const columns = Boolean(aside) || Boolean(extraColumn);
  const besideWidth =
    (aside ? columnWidth + columnGap : 0) + (extraColumn ? columnWidth + columnGap : 0);

  // With columns the lead sits above the row, over the text's own measure, so the columns start at
  // the text's first line (the Properties row beside the first heading).
  return (
    <div
      className={cn('mx-auto', quietFocus)}
      style={{ maxWidth: `calc(var(--spacing-content-narrow) + ${besideWidth}px)` }}
    >
      {leadBlock ? <div className="max-w-content-narrow">{leadBlock}</div> : null}
      <div className={columns ? 'flex items-start gap-8' : undefined}>
        <div className={columns ? 'min-w-0 max-w-content-narrow flex-1' : undefined}>{text}</div>
        {aside && (
          <aside
            aria-label={t('documentReading.outline.columnLabel')}
            className="sticky top-0 grid shrink-0 grid-cols-1 gap-4"
            style={{ width: columnWidth }}
          >
            {aside}
          </aside>
        )}
        {extraColumn}
      </div>
    </div>
  );
}
