import { InformationList, Typography, cn, useOptionalInformationListContext } from '@nevo/ui';
import type {
  CompactFactItem,
  OperationalRowProps,
  SemanticSupporting,
} from './OperationalRow.types';
import { SemanticSupportingLine } from './SemanticSupportingLine';
function isSemanticSupporting(value: unknown): value is SemanticSupporting {
  return (
    typeof value === 'object' &&
    value !== null &&
    'text' in value &&
    typeof (value as SemanticSupporting).text === 'string'
  );
}

export const operationalPrimaryLinkClassName =
  'pointer-events-auto static cursor-pointer whitespace-normal [overflow-wrap:anywhere] @min-[40rem]/info-row:truncate outline-none after:absolute after:inset-0 after:rounded-control focus-visible:after:outline-2 focus-visible:after:outline-focus-ring hover:text-content-link';
export function OperationalRow({
  primary,
  primaryHref,
  primaryLink,
  onPrimaryClick,
  primaryAriaLabel,
  compactFacts = [],
  factsLayout = 'tracked',
  supporting,
  metadata,
  details,
  trailing,
  leading,
  interactive = false,
  selected = false,
  titleAs = 'span',
  className,
  dataAttributes = {},
}: OperationalRowProps) {
  const list = useOptionalInformationListContext();
  const inline = factsLayout === 'inline' || factsLayout === 'columns';
  const columns = factsLayout === 'columns';
  const isRowInteractive =
    interactive || Boolean(primaryLink) || Boolean(primaryHref) || Boolean(onPrimaryClick);
  const fallbackPrimary = primaryHref ? (
    <a
      href={primaryHref}
      data-focus-ring="delegated"
      className={operationalPrimaryLinkClassName}
      aria-label={primaryAriaLabel}
      onClick={onPrimaryClick}
    >
      {primary}
    </a>
  ) : onPrimaryClick ? (
    <button
      type="button"
      data-focus-ring="delegated"
      className="pointer-events-auto static block w-full whitespace-normal [overflow-wrap:anywhere] @min-[40rem]/info-row:truncate text-left cursor-pointer outline-none after:absolute after:inset-0 after:rounded-control focus-visible:after:outline-2 focus-visible:after:outline-focus-ring hover:text-content-link"
      aria-label={primaryAriaLabel}
      onClick={onPrimaryClick}
    >
      {primary}
    </button>
  ) : (
    <span className="min-w-0 [overflow-wrap:anywhere] @min-[40rem]/info-row:truncate">
      {primary}
    </span>
  );
  const primaryContent = primaryLink ?? fallbackPrimary;
  let supportingContent: React.ReactNode = null;
  if (supporting) {
    if (isSemanticSupporting(supporting)) {
      supportingContent = <SemanticSupportingLine line={supporting} />;
    } else {
      supportingContent = (
        <div className="[overflow-wrap:anywhere] text-content-secondary">{supporting}</div>
      );
    }
  }

  const facts = compactFacts;
  const populatedFacts = facts.filter(
    (fact) => (typeof fact === 'string' ? fact : fact.text).length > 0,
  );
  const secondaryGridClass =
    facts.length === 0
      ? 'min-w-0'
      : facts.length === 2
        ? 'grid min-w-0 grid-cols-1 gap-y-0.5 @min-[40rem]/info-row:grid-cols-[calc(var(--spacing)*18)_calc(var(--spacing)*24)_minmax(0,1fr)] @min-[40rem]/info-row:items-baseline @min-[40rem]/info-row:gap-x-2'
        : // One fact: short facts keep the shared 18-unit column (the fact's min width), a longer
          // one (a relative time) grows it up to 40 units instead of wrapping inside it.
          'grid min-w-0 grid-cols-1 gap-y-0.5 @min-[40rem]/info-row:grid-cols-[fit-content(calc(var(--spacing)*40))_minmax(0,1fr)] @min-[40rem]/info-row:items-baseline @min-[40rem]/info-row:gap-x-2';
  const renderFact = (fact: (typeof compactFacts)[number] | undefined) => {
    if (fact === undefined) {
      return null;
    }

    const text = typeof fact === 'string' ? fact : fact.text;
    const isMono = typeof fact === 'object' && fact.mono;
    const attrs = typeof fact === 'object' ? fact.dataAttributes : undefined;
    const accessibleText = typeof fact === 'object' ? fact.accessibleText : undefined;

    return (
      <span
        className={cn(
          'min-w-0 text-content-muted [overflow-wrap:anywhere]',
          facts.length === 1 && '@min-[40rem]/info-row:min-w-18',
          isMono && 'font-mono',
        )}
        {...attrs}
      >
        {accessibleText ? (
          <>
            <span aria-hidden="true">{text}</span>
            <span className="sr-only">{accessibleText}</span>
          </>
        ) : (
          text
        )}
      </span>
    );
  };

  const renderInlineFact = (fact: CompactFactItem) => {
    const text = typeof fact === 'string' ? fact : fact.text;
    const factDetails = typeof fact === 'object' ? fact : undefined;

    return (
      <span
        className={cn(
          'min-w-0 text-content-muted',
          // A capped fact truncates; any other fact never breaks inside itself.
          factDetails?.maxWidth ? 'truncate' : 'whitespace-nowrap',
          factDetails?.mono && 'font-mono',
        )}
        style={
          factDetails?.maxWidth ? { maxWidth: `min(${factDetails.maxWidth}, 100%)` } : undefined
        }
        {...factDetails?.dataAttributes}
      >
        {factDetails?.accessibleText ? (
          <>
            <span aria-hidden="true">{text}</span>
            <span className="sr-only">{factDetails.accessibleText}</span>
          </>
        ) : (
          text
        )}
      </span>
    );
  };

  // Every inline item opens with its separator (a 1.5-unit box and a 1.5-unit gap). The line is
  // shifted left by both and clipped, so the separator that opens any line, wrapped or not, is
  // hidden: a line never starts with `·`.
  const separator = (
    <span
      aria-hidden="true"
      className={cn('w-1.5 shrink-0 text-center', columns && '@min-[62rem]/app-content:hidden')}
      data-inline-separator
    >
      ·
    </span>
  );
  const columnPlacement = (index: number, total: number) => {
    if (!columns) {
      return undefined;
    }

    if (total >= 3) {
      if (index === 0) {
        return '@min-[62rem]/app-content:col-start-1 @min-[62rem]/app-content:row-start-2';
      }

      if (index === 1) {
        return '@min-[62rem]/app-content:col-start-2 @min-[62rem]/app-content:row-start-1 @min-[62rem]/app-content:row-span-2 @min-[62rem]/app-content:self-center';
      }

      if (index === 2) {
        return '@min-[62rem]/app-content:col-start-4 @min-[62rem]/app-content:row-start-1 @min-[62rem]/app-content:row-span-2 @min-[62rem]/app-content:self-center @min-[62rem]/app-content:justify-self-end @min-[62rem]/app-content:tabular-nums';
      }
    }

    if (total === 2) {
      if (index === 0) {
        return '@min-[62rem]/app-content:col-start-2 @min-[62rem]/app-content:row-start-1 @min-[62rem]/app-content:self-center';
      }

      if (index === 1) {
        return '@min-[62rem]/app-content:col-start-4 @min-[62rem]/app-content:row-start-1 @min-[62rem]/app-content:self-center @min-[62rem]/app-content:justify-self-end @min-[62rem]/app-content:tabular-nums';
      }
    }

    if (total === 1 && index === 0) {
      return '@min-[62rem]/app-content:col-start-4 @min-[62rem]/app-content:row-start-1 @min-[62rem]/app-content:self-center @min-[62rem]/app-content:justify-self-end @min-[62rem]/app-content:tabular-nums';
    }

    return undefined;
  };

  const inlineSecondary =
    populatedFacts.length > 0 || supportingContent ? (
      <Typography
        as="div"
        variant="body-sm"
        className={cn(
          'min-w-0 overflow-hidden text-content-muted',
          columns && '@min-[62rem]/app-content:contents',
        )}
        data-spec-secondary="true"
        data-facts-layout={factsLayout}
      >
        <div
          className={cn(
            '-ml-3 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5',
            columns && '@min-[62rem]/app-content:contents',
          )}
        >
          {populatedFacts.map((fact, index) => (
            <span
              key={index}
              className={cn(
                'flex min-w-0 max-w-full items-center gap-1.5',
                columnPlacement(index, populatedFacts.length),
              )}
              data-inline-fact
            >
              {separator}
              {renderInlineFact(fact)}
            </span>
          ))}
          {supportingContent ? (
            // Narrow: the status takes its own line; Wide: the last inline item (or column 3 in columns layout).
            <span
              className={cn(
                'flex min-w-0 max-w-full basis-full items-center gap-1.5 @min-[40rem]/info-row:basis-auto',
                columns &&
                  '@min-[62rem]/app-content:col-start-3 @min-[62rem]/app-content:row-start-1 @min-[62rem]/app-content:row-span-2 @min-[62rem]/app-content:self-center',
              )}
              data-inline-status
            >
              {separator}
              {supportingContent}
            </span>
          ) : null}
        </div>
      </Typography>
    ) : null;

  const leadingSlot =
    (leading != null && leading !== false) || list?.selectable ? (
      <InformationList.Leading
        // Inline: a short row (the title and one line of facts) with its mark centred on it.
        align={inline ? 'center' : 'top'}
        className={cn(
          // Outside a selectable list a click on the mark falls through to the primary action.
          inline && !list?.selectable && 'pointer-events-none',
        )}
      >
        {leading}
      </InformationList.Leading>
    ) : null;

  return (
    <InformationList.Item
      interactive={isRowInteractive}
      selected={selected}
      className={className}
      {...dataAttributes}
    >
      {leadingSlot}
      <InformationList.Content>
        <div
          className={cn(
            'pointer-events-none grid min-w-0 gap-x-4 gap-y-1',
            columns &&
              '@min-[62rem]/app-content:grid-cols-[minmax(0,1fr)_minmax(9rem,12.5rem)_minmax(6.5rem,9rem)_6rem] @min-[62rem]/app-content:items-center @min-[62rem]/app-content:gap-x-3',
            metadata &&
              '@3xl/info-row:grid-cols-[minmax(0,1fr)_fit-content(18rem)] @3xl/info-row:items-center',
          )}
        >
          <div className={cn('min-w-0 flex-1', columns && '@min-[62rem]/app-content:contents')}>
            {/* Primary title follows the available row width. */}
            <Typography
              as={titleAs}
              variant="title-sm"
              className={cn(
                'flex min-w-0 text-content-primary',
                columns &&
                  '@min-[62rem]/app-content:col-start-1 @min-[62rem]/app-content:row-start-1',
              )}
              data-spec-title="true"
            >
              {primaryContent}
            </Typography>
            {/* Line 2: Compact facts + supporting */}
            {inline ? (
              inlineSecondary
            ) : populatedFacts.length > 0 || supportingContent ? (
              <Typography
                as="div"
                variant="body-sm"
                className={cn(secondaryGridClass, 'text-content-muted')}
                data-spec-secondary="true"
              >
                {facts.length > 0 ? (
                  <div
                    className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 @min-[40rem]/info-row:contents"
                    data-compact-facts
                  >
                    {facts.map((fact, index) => (
                      <div
                        key={index}
                        className={cn(
                          'flex min-w-0 max-w-full items-baseline gap-1.5 @min-[40rem]/info-row:contents',
                          !(typeof fact === 'string' ? fact : fact.text) && 'hidden',
                        )}
                      >
                        {facts
                          .slice(0, index)
                          .some(
                            (previous) =>
                              (typeof previous === 'string' ? previous : previous.text).length > 0,
                          ) ? (
                          <span aria-hidden="true" className="@min-[40rem]/info-row:hidden">
                            ·
                          </span>
                        ) : null}
                        {renderFact(fact)}
                      </div>
                    ))}
                  </div>
                ) : null}
                {supportingContent && (
                  <div className="min-w-0 [overflow-wrap:anywhere]">{supportingContent}</div>
                )}
              </Typography>
            ) : null}
            {details ? (
              // Under the row's lines at every width, and clickable (the row's content is not).
              <div
                className={cn(
                  'pointer-events-auto mt-1 min-w-0',
                  columns && '@min-[62rem]/app-content:col-span-full',
                )}
                data-row-details="true"
              >
                {details}
              </div>
            ) : null}
          </div>
          {metadata ? (
            <div
              className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-body-sm text-content-muted [overflow-wrap:anywhere]"
              data-spec-metadata="true"
            >
              {metadata}
            </div>
          ) : null}
        </div>
      </InformationList.Content>
      {trailing ? <InformationList.Trailing>{trailing}</InformationList.Trailing> : null}
    </InformationList.Item>
  );
}
