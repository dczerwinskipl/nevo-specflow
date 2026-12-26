import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  AppContent,
  Collapsible,
  MarkdownDocument,
  ScrollArea,
  Typography,
  defineSecondaryStack,
  type MarkdownDocumentImageProps,
  type MarkdownDocumentLinkProps,
} from '@nevo/ui';
import type { RequestOrigin, TextPreview } from '@nevo/specflow-contracts/sessions';
import { NevoMark } from '@nevo/ui/brand';
import { TextAction } from '../../../../shared/actions';
import { translateNow } from '../../../../i18n/message';
import { useMarkdownLabels } from '../../../../i18n/useMarkdownLabels';
import type { ManagedSessionsApi } from '../api';
import { AnswerRequest } from '../artifacts/answer/AnswerRequest';
import { parseAnswerMessage } from '../artifacts/answer/answerMessage';
import { ExternalLink, MessageImage } from '../messageLinks';
import { ReadableText } from '../MessageText';
import { ToolDetailCode } from '../ToolDetailCode';
import { useCodeWrapPreference } from '../codeWrapPreference';

/** The owner's own words; what they answered in a proposal shows as they saw it there. */
function OwnerNote({ note }: { note: string }) {
  const answer = parseAnswerMessage(note);

  return answer ? (
    <AnswerRequest answer={answer} />
  ) : (
    <Typography
      as="p"
      variant="body-md"
      className="whitespace-pre-wrap text-content-primary [overflow-wrap:anywhere]"
    >
      {note}
    </Typography>
  );
}

/** One part of a brief: SpecFlow's own words, or a block it passed to the agent as data. */
export type BriefPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'data'; readonly source: string; readonly text: string };

const UNTRUSTED = /<untrusted source="([^"]*)">\r?\n?([\s\S]*?)\r?\n?<\/untrusted>/g;

/**
 * A brief split into SpecFlow's own words and the `<untrusted source="…">` blocks it gives the
 * agent as data (the step's purpose, the previous step's hand-off).
 */
export function briefParts(text: string): BriefPart[] {
  const parts: BriefPart[] = [];
  let last = 0;
  for (const match of text.matchAll(UNTRUSTED)) {
    const before = text.slice(last, match.index);
    if (before.trim() !== '') {
      parts.push({ kind: 'text', text: before });
    }

    parts.push({ kind: 'data', source: match[1] ?? '', text: match[2] ?? '' });
    last = match.index + match[0].length;
  }

  const rest = text.slice(last);
  if (rest.trim() !== '') {
    parts.push({ kind: 'text', text: rest });
  }

  return parts;
}

/** "Break the solution down · attempt 2" (with the Task, when the step is a Task's). */
export function briefSubject(t: TFunction, origin: RequestOrigin): string {
  return origin.task
    ? t('managedSession.brief.subjectTask', {
        step: origin.step.title,
        task: origin.task.title,
        attempt: origin.attempt,
      })
    : t('managedSession.brief.subject', { step: origin.step.title, attempt: origin.attempt });
}

/**
 * The texts of a brief a person reads, from the blocks the Runtime tags by source: the step's
 * purpose and instructions, the agent profile's instructions and the Task's summary. Names (the
 * step, the Task, the agent profile, the hand-off's step and result) come from the request origin's
 * own fields, never from the brief's prose; ids, revisions, documents, rules and commands stay in
 * the full text.
 */
export interface ReadableBrief {
  readonly purpose?: string;
  readonly instructions?: string;
  readonly archetypeInstructions?: string;
  readonly taskSummary?: string;
}

const READABLE_SOURCES = {
  'step.purpose': 'purpose',
  'step.instructions': 'instructions',
  'archetype.instructions': 'archetypeInstructions',
  'task.summary': 'taskSummary',
} as const satisfies Record<string, keyof ReadableBrief>;

export function readableBrief(text: string): ReadableBrief {
  const brief: { -readonly [K in keyof ReadableBrief]: ReadableBrief[K] } = {};
  for (const part of briefParts(text)) {
    if (part.kind !== 'data') {
      continue;
    }

    const key = (READABLE_SOURCES as Record<string, keyof ReadableBrief | undefined>)[part.source];
    if (key && brief[key] === undefined && part.text.trim() !== '') {
      brief[key] = part.text.trim();
    }
  }

  return brief;
}

/** One titled part of the readable brief: the section-title role, then its content. */
function BriefSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="grid min-w-0 gap-1.5">
      <Typography as="h3" variant="section-label">
        {title}
      </Typography>
      {children}
    </section>
  );
}

const renderLink = (link: MarkdownDocumentLinkProps) => <ExternalLink {...link} />;
const renderImage = (image: MarkdownDocumentImageProps) => <MessageImage {...image} />;

/** A part of the brief; it can hold an earlier agent's words, so its images follow a message's rule. */
function BriefMarkdown({ source }: { readonly source: string }) {
  const markdownLabels = useMarkdownLabels();

  return (
    <MarkdownDocument
      source={source}
      labels={markdownLabels}
      headingOffset={2}
      renderLink={renderLink}
      renderImage={renderImage}
    />
  );
}

/**
 * What the previous step handed over, from the request origin's own fields (never its JSON): the
 * step by its title in the workflow definition and the result by the transition's label, as the
 * Now block's Last hand-off names them. A brief recorded before the origin carried those names says
 * only the attempt; an id is never turned into a name.
 */
function HandoffSection({ handoff }: { readonly handoff: NonNullable<RequestOrigin['handoff']> }) {
  const { t } = useTranslation();
  const from =
    handoff.kind === 'return'
      ? t('managedSession.brief.handoff.returned')
      : handoff.from
        ? handoff.from.title
          ? t('managedSession.brief.handoff.from', {
              step: handoff.from.title,
              attempt: handoff.from.attempt,
            })
          : t('managedSession.brief.handoff.fromUnnamed', { attempt: handoff.from.attempt })
        : undefined;
  const line = [from, handoff.label].filter(Boolean).join(' · ');

  return (
    <BriefSection title={t('managedSession.brief.source.handoff')}>
      {line ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {line}
        </Typography>
      ) : null}
      {handoff.feedback ? <BriefMarkdown source={handoff.feedback} /> : null}
      {handoff.artifacts?.length ? (
        <ul className="grid gap-0.5" aria-label={t('managedSession.brief.handoff.artifacts')}>
          {handoff.artifacts.map((artifact) => (
            <li
              key={artifact}
              className="min-w-0 font-mono text-body-sm text-content-secondary [overflow-wrap:anywhere]"
            >
              {artifact}
            </li>
          ))}
        </ul>
      ) : null}
    </BriefSection>
  );
}

/**
 * A brief, readable: the step's purpose and instructions, the Task, the agent profile, the previous
 * step's hand-off and the owner's note, each under its own title once. The full text as the agent
 * received it (SpecFlow's rules, ids and data blocks) stays one disclosure away, verbatim.
 */
export function BriefDocument({
  text,
  origin,
}: {
  readonly text: string;
  readonly origin: RequestOrigin;
}) {
  const { t } = useTranslation();
  const [wrap] = useCodeWrapPreference();
  const brief = readableBrief(text);
  const raw = t('managedSession.brief.fullText');

  return (
    <div className="grid min-w-0 gap-5">
      {brief.purpose ? (
        <BriefSection title={t('managedSession.brief.source.stepPurpose')}>
          <BriefMarkdown source={brief.purpose} />
        </BriefSection>
      ) : null}
      {brief.instructions ? (
        <BriefSection title={t('managedSession.brief.source.stepInstructions')}>
          <BriefMarkdown source={brief.instructions} />
        </BriefSection>
      ) : null}
      {origin.task ? (
        <BriefSection title={t('managedSession.brief.source.task')}>
          <Typography as="p" variant="body-md" className="font-medium text-content-primary">
            {origin.task.title}
          </Typography>
          {brief.taskSummary ? <BriefMarkdown source={brief.taskSummary} /> : null}
        </BriefSection>
      ) : null}
      {origin.archetype ? (
        <BriefSection title={t('managedSession.brief.source.agentProfile')}>
          <Typography as="p" variant="body-md" className="text-content-primary">
            {origin.archetype.title}
          </Typography>
          {brief.archetypeInstructions ? (
            <BriefMarkdown source={brief.archetypeInstructions} />
          ) : null}
        </BriefSection>
      ) : null}
      {origin.handoff ? <HandoffSection handoff={origin.handoff} /> : null}
      {origin.ownerNote ? (
        <BriefSection title={t('managedSession.brief.ownerNote')}>
          <OwnerNote note={origin.ownerNote} />
        </BriefSection>
      ) : null}
      <Collapsible data-brief-full-text="">
        <Collapsible.Trigger>{raw}</Collapsible.Trigger>
        <Collapsible.Content>
          <div className="grid min-w-0 gap-1.5 pt-1">
            <Typography as="p" variant="body-sm" className="text-content-muted">
              {t('managedSession.brief.fullTextNote')}
            </Typography>
            <ToolDetailCode
              text={text}
              language="plain"
              label={raw}
              lineNumbers={false}
              wrap={wrap}
            />
          </div>
        </Collapsible.Content>
      </Collapsible>
    </div>
  );
}

const PURPOSE_FENCE = '<untrusted source="step.purpose">';

/**
 * The step's purpose, from the fenced block the Runtime writes near the top of every brief, as a
 * short instruction: its first paragraph, `undefined` when the loaded text holds none. A preview cut
 * inside the block still yields what it holds.
 */
export function briefPurpose(text: string): string | undefined {
  const start = text.indexOf(PURPOSE_FENCE);
  if (start === -1) {
    return undefined;
  }

  const body = text.slice(start + PURPOSE_FENCE.length);
  const end = body.indexOf('</untrusted>');
  const paragraph = (end === -1 ? body : body.slice(0, end)).trim().split(/\r?\n\s*\r?\n/)[0];

  const purpose = paragraph?.trim();

  return purpose === '' ? undefined : purpose;
}

/** The step a brief is for, by its own title: with the Task, and the attempt from the second on. */
function briefTitle(t: TFunction, origin: RequestOrigin): string {
  return origin.attempt > 1
    ? briefSubject(t, origin)
    : origin.task
      ? t('managedSession.brief.titleTask', { step: origin.step.title, task: origin.task.title })
      : origin.step.title;
}

/**
 * The request SpecFlow wrote for an agent's step (`origin.kind` `specflow-step-brief`), as the first
 * message of the conversation: the owner's bubble style, since it plays the part of the request,
 * labelled **Generated by SpecFlow** so it never reads as the owner's words. The step's title and its
 * purpose as a short instruction, the brief sent one action away; never the raw prompt.
 *
 * A Continue of the same attempt (`origin.continuation`) is not a new brief: it is a **Continue
 * attempt N** bubble, with its own brief one action away.
 */
export function StepBriefMessage({
  origin,
  text,
  onOpen,
}: {
  readonly origin: RequestOrigin;
  readonly text: TextPreview;
  readonly onOpen: () => void;
}) {
  const { t } = useTranslation();
  const purpose = origin.continuation ? undefined : briefPurpose(text.text);

  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid min-w-0 justify-end">
        <div className="grid max-w-content-standard min-w-0 gap-1 rounded-composite bg-surface-primary px-4 pt-3 pb-2.5">
          <Typography
            as="p"
            variant="body-sm"
            className="flex items-center gap-1.5 text-content-secondary"
          >
            <NevoMark size="sm" className="size-icon-sm" />
            {t('managedSession.brief.generated')}
          </Typography>
          {origin.continuation ? (
            <Typography as="p" variant="title-sm" className="text-content-primary">
              {t('managedSession.brief.continue', { attempt: origin.attempt })}
            </Typography>
          ) : (
            <>
              <Typography as="p" variant="title-sm" className="text-content-primary">
                {briefTitle(t, origin)}
              </Typography>
              {purpose && (
                <Typography
                  as="p"
                  variant="body-md"
                  className="line-clamp-3 text-content-primary [overflow-wrap:anywhere]"
                >
                  {purpose}
                </Typography>
              )}
            </>
          )}
          {/* A text action to the brief's own screen (chevron right: it navigates). */}
          <TextAction
            chevron="navigate"
            className="mt-1 min-h-6 w-fit text-body-sm"
            onClick={onOpen}
          >
            {origin.continuation
              ? t('managedSession.brief.openContinuation')
              : t('managedSession.brief.openFull')}
          </TextAction>
        </div>
      </div>
      {origin.ownerNote ? (
        // The owner's note sent with this brief (a Continue's note for the agent): their own words,
        // in their own message style, after SpecFlow's message.
        <div className="grid min-w-0 justify-end" data-brief-owner-note="">
          <div className="grid max-w-content-standard min-w-0 gap-1 rounded-composite bg-surface-primary px-4 py-3">
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {t('managedSession.brief.ownerNote')}
            </Typography>
            <OwnerNote note={origin.ownerNote} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface BriefRoot {
  readonly sessionId: string;
  readonly entryId: string;
  readonly origin: RequestOrigin;
  readonly text: TextPreview;
}

type BriefData = BriefRoot & { readonly api: ManagedSessionsApi };

function BriefScreen({ data }: { readonly data: BriefData }) {
  const { t } = useTranslation();

  return (
    <AppContent className="h-full w-full">
      <ScrollArea
        className="min-h-0 w-full flex-1"
        contentClassName="grid gap-5 px-4 pt-4 pb-6"
        scrollMemoryId="brief"
      >
        <div className="grid gap-1">
          <Typography as="h2" variant="title-sm" className="text-content-primary">
            {briefSubject(t, data.origin)}
          </Typography>
          <Typography as="p" variant="body-sm" className="text-content-secondary">
            {data.origin.continuation
              ? t('managedSession.brief.introContinuation')
              : t('managedSession.brief.intro')}
          </Typography>
        </div>
        <ReadableText
          api={data.api}
          sessionId={data.sessionId}
          value={data.text}
          render={(text) => <BriefDocument text={text} origin={data.origin} />}
        />
      </ScrollArea>
    </AppContent>
  );
}

/** "Show what the agent received": the brief sent on its own screen, like a Work's detail. */
export function createStepBriefStack(api: ManagedSessionsApi) {
  return defineSecondaryStack<BriefRoot, BriefData, { brief: Record<string, never> }>({
    id: 'managed-session-brief',
    initial: 'brief',
    instanceId: (root) => root.entryId,
    tabLabel: () => translateNow('managedSession.brief.title'),
    useData: (root) => ({ status: 'ready', data: { ...root, api } }),
    screens: {
      brief: {
        get title() {
          return translateNow('managedSession.brief.title');
        },
        component: BriefScreen,
      },
    },
  });
}
