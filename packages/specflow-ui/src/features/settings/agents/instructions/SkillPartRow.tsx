import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Collapsible, MarkdownDocument, cn } from '@nevo/ui';
import { useMarkdownLabels } from '../../../../i18n/useMarkdownLabels';
import { markdownLinksOf } from '../../files/FileLink';

/** The columns of a {@link SettingRow}, so names and values start on the same lines down the page. */
export const partColumnsClassName =
  '@min-[36rem]/settings:grid @min-[36rem]/settings:grid-cols-[13rem_minmax(0,1fr)] @min-[36rem]/settings:gap-x-4';

/** One function for every render: a new one would build the text, and the focused link in it, again. */
const noImage = () => null;

/** One part of a skill: closed it says what it is about and when it applies, open its text. */
export function SkillPartRow({
  title,
  when,
  source,
  text,
  file,
  isOpen,
  onOpenChange,
}: {
  title: string;
  /** When it applies; absent in a file that does not say. */
  when?: ReactNode;
  /** Where the text is kept and who else uses it. */
  source?: ReactNode;
  /** In Markdown; absent when Settings does not show it. */
  text?: string;
  /** The file of the text: its links lead from there. */
  file: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useMarkdownLabels();
  const renderLink = useMemo(() => markdownLinksOf(file), [file]);
  const conditional = when !== undefined;

  return (
    // The dividers stay on the edges of the section; only the hover surface reaches past them.
    <div>
      <Collapsible isExpanded={isOpen} onExpandedChange={onOpenChange} className="-mx-2">
        <Collapsible.Trigger className="items-start py-2.5 text-content-primary [&>svg]:mt-0.5">
          <span className={cn('block', conditional && ['-ml-6', partColumnsClassName])}>
            <span
              className={cn(
                'block min-w-0 text-body-md text-content-primary [overflow-wrap:anywhere]',
                conditional && 'pl-6',
              )}
            >
              {title}
            </span>
            {conditional ? (
              <span className="block max-w-[44rem] min-w-0 pl-6 text-body-sm text-content-secondary [overflow-wrap:anywhere] @min-[36rem]/settings:pl-0 @min-[36rem]/settings:text-body-md">
                {when}
              </span>
            ) : null}
          </span>
        </Collapsible.Trigger>
        <Collapsible.Content>
          <div className="grid gap-3 pr-2 pb-3">
            {source}
            {text ? (
              <MarkdownDocument
                source={text}
                labels={labels}
                headingOffset={2}
                relativeHeadings
                headingSize="compact"
                renderLink={renderLink}
                renderImage={noImage}
                className="max-w-content-form"
              />
            ) : (
              <p className="m-0 text-body-sm text-content-secondary">
                {t(
                  text === undefined
                    ? 'settings.roles.parts.textNotShown'
                    : 'settings.roles.parts.noText',
                )}
              </p>
            )}
          </div>
        </Collapsible.Content>
      </Collapsible>
    </div>
  );
}
