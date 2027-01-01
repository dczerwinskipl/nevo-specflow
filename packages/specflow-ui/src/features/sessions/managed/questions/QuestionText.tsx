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

function blockPreview(text: string) {
  return (
    text
      .split(/\r?\n/)
      .filter((line) => !/^\s*(?:\x60{3}|~~~)/.test(line))
      .map((line) =>
        line
          .replace(/^\s*(?:[-*+>] |\d+\. )/, '')
          .replaceAll('|', ' ')
          .trim(),
      )
      .find(Boolean) ?? text
  );
}

/** Preserve a Markdown block intact when there is no separate title. */
export function questionParts(question: Question, editing: boolean) {
  const text = question.text.trim();
  const first = text.split(/\r?\n/, 1)[0]!;
  const rest = text.slice(first.length).trim();
  if (/^(?:\x60{3}|~~~|[-*+>] |\d+\. |\|)/.test(first)) {
    // The full Markdown block stays in the scrolling body outside the editor.
    const header = question.header?.trim();
    const title = editing && !header ? blockPreview(text) : header;

    return { title, description: text };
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
        {!editing && /[\x60_]|\]\(|~~|(?:^|\s)\*[^*]/.test(text) ? (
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
