import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MarkdownDocument, Typography } from '@nevo/ui';
import { useMarkdownLabels } from '../../../../i18n';
import { DisclosureToggle } from '../../../../shared/actions';
import { useClampOverflow } from '../../../../shared/text-measure/useClampOverflow';
import type { Question } from './draft';

export function preview(text: string) {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*|\x60/g, '')
    .trim();
}

/** Preserve a Markdown block intact when there is no separate title. */
export function questionParts(question: Question) {
  const text = question.text.trim();
  const first = text.split(/\r?\n/, 1)[0]!;
  const rest = text.slice(first.length).trim();
  if (/^(?:\x60{3}|~~~|[-*>] |\d+\. |\|)/.test(first)) {
    return { title: question.header, description: text };
  }

  return { title: first, description: rest };
}

export function QuestionTitle({
  text,
  editing,
  cramped,
  compact,
}: {
  text: string;
  editing: boolean;
  cramped: boolean;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const labels = useMarkdownLabels();
  const title = useRef<HTMLDivElement>(null);
  const clamped = compact && (!expanded || editing);
  const overflowing = useClampOverflow(title, text, clamped);

  return (
    <div className="shrink-0 px-3 pb-1 wrap-anywhere">
      <div
        ref={title}
        className={
          clamped
            ? editing
              ? cramped
                ? 'line-clamp-1'
                : 'line-clamp-2'
              : 'line-clamp-3'
            : 'scrollbar-subtle max-h-[16dvh] overflow-y-auto'
        }
      >
        {/[\x60_]|\]\(|~~|(?:^|\s)\*[^*]/.test(text) ? (
          <MarkdownDocument
            source={'### ' + text}
            labels={labels}
            relativeHeadings
            headingOffset={1}
            renderImage={({ alt }) => alt}
          />
        ) : (
          <Typography as="h2" variant="title-sm">
            {preview(text)}
          </Typography>
        )}
      </div>
      {compact && !editing && overflowing && (
        <DisclosureToggle expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded
            ? t('managedSession.questions.collapseDescription')
            : t('managedSession.questions.expandDescription')}
        </DisclosureToggle>
      )}
    </div>
  );
}

export function QuestionDescription({ text, compact }: { text: string; compact: boolean }) {
  const { t } = useTranslation();
  const labels = useMarkdownLabels();
  const [expanded, setExpanded] = useState(false);
  const description = useRef<HTMLDivElement>(null);
  const id = useId();
  const clamped = compact && !expanded;
  const overflowing = useClampOverflow(description, text, clamped);

  return (
    <div className="grid gap-1">
      <div
        id={id}
        ref={description}
        className={clamped ? 'max-h-[3lh] overflow-hidden text-body-sm' : undefined}
        inert={clamped && overflowing}
      >
        <MarkdownDocument
          source={text}
          headingSize="compact"
          textSize="compact"
          labels={labels}
          headingOffset={2}
          relativeHeadings
          renderImage={({ alt }) => alt}
        />
      </div>
      {compact && overflowing && (
        <DisclosureToggle
          aria-controls={id}
          expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? t('managedSession.questions.collapseDescription')
            : t('managedSession.questions.expandDescription')}
        </DisclosureToggle>
      )}
    </div>
  );
}
