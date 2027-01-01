import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  Icon,
  Typography,
} from '@nevo/ui';
import type { Interaction } from '@nevo/specflow-contracts/sessions';
import { EMPTY_INTERACTION_DRAFT, type InteractionDraft, type RespondAnswer } from './feed';
import { QuestionPanel } from './questions/QuestionPanel';
import type { Draft, Question as PanelQuestion } from './questions/draft';
import { InteractionCard } from './InteractionCard';

type Question = Extract<Interaction, { kind: 'question' }>;
type Permission = Extract<Interaction, { kind: 'permission' }>;

const COMPACT_MEDIA_QUERY = '(max-width: 767px)';

function useInteractionPresentation(override?: 'desktop' | 'mobile'): 'desktop' | 'mobile' {
  const [compact, setCompact] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(COMPACT_MEDIA_QUERY).matches
      : false,
  );

  useEffect(() => {
    if (override || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const media = window.matchMedia(COMPACT_MEDIA_QUERY);
    setCompact(media.matches);
    const onChange = (event: MediaQueryListEvent) => setCompact(event.matches);
    media.addEventListener('change', onChange);

    return () => media.removeEventListener('change', onChange);
  }, [override]);

  return override ?? (compact ? 'mobile' : 'desktop');
}

/** The pending question or permission of a Session, answered from the Composer's overlay. */
export function InteractionPrompt({
  interaction,
  busy,
  onRespond,
  draft: initialDraft,
  onDraftChange,
  sendError = false,
  presentation: presentationOverride,
}: {
  interaction: Interaction;
  busy: boolean;
  onRespond: (response: RespondAnswer) => void;
  draft?: InteractionDraft;
  onDraftChange?: (draft: InteractionDraft) => void;
  sendError?: boolean;
  presentation?: 'desktop' | 'mobile';
}) {
  const { t } = useTranslation();
  const presentation = useInteractionPresentation(presentationOverride);
  const [sheetOpen, setSheetOpen] = useState(false);

  if (interaction.kind === 'question') {
    return (
      <QuestionInteraction
        key={interaction.interactionId}
        interaction={interaction}
        busy={busy}
        initialDraft={initialDraft ?? EMPTY_INTERACTION_DRAFT}
        onDraftChange={onDraftChange}
        sendError={sendError}
        presentation={presentation}
        onRespond={onRespond}
      />
    );
  }

  const errorBanner = sendError ? (
    <Alert tone="danger" title={t('managedSession.sendErrorDraftKept')} />
  ) : null;

  const renderBody = () => <PermissionBody interaction={interaction} errorBanner={errorBanner} />;
  const footerActions = (
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy} onClick={() => onRespond({ kind: 'permission', decision: 'allow' })}>
        {t('managedSession.allow')}
      </Button>
      <Button
        disabled={busy}
        variant="secondary"
        onClick={() => onRespond({ kind: 'permission', decision: 'deny' })}
      >
        {t('managedSession.deny')}
      </Button>
    </div>
  );

  if (presentation === 'mobile') {
    const previewText = interaction.action?.command ?? interaction.actionSummary;

    return (
      <>
        <section
          aria-label={t('managedSession.responseRequired')}
          data-interaction-banner="true"
          className="flex items-center justify-between gap-3 rounded-[inherit] border border-status-attention/60 bg-surface-elevated px-3.5 py-2.5"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <Icon
              name="triangle-alert"
              size="sm"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-status-attention"
            />
            <div className="min-w-0 flex-1">
              <Typography as="h2" variant="label-sm" className="text-content-primary">
                {t('managedSession.responseRequired')}
              </Typography>
              <p className="line-clamp-2 text-body-sm text-content-secondary">{previewText}</p>
            </div>
          </div>
          <Button
            size="sm"
            variant="primary"
            className="shrink-0"
            onClick={() => setSheetOpen(true)}
          >
            {t('managedSession.reviewPermission')}
          </Button>
        </section>

        <Drawer open={sheetOpen} onOpenChange={setSheetOpen}>
          <DrawerContent
            side="bottom"
            closeLabel={t('common.close')}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
            }}
          >
            <DrawerHeader>
              <DrawerTitle>{t('managedSession.responseRequired')}</DrawerTitle>
            </DrawerHeader>
            <DrawerBody className="grid gap-4">{renderBody()}</DrawerBody>
            <DrawerFooter>{footerActions}</DrawerFooter>
          </DrawerContent>
        </Drawer>
      </>
    );
  }

  return <InteractionCard footer={footerActions}>{renderBody()}</InteractionCard>;
}

function PermissionBody({
  interaction,
  errorBanner,
}: {
  interaction: Permission;
  errorBanner: React.ReactNode;
}) {
  const { t } = useTranslation();
  const promptId = useId();

  return (
    <>
      <p id={promptId} className="whitespace-pre-wrap break-words text-body-sm">
        {interaction.prompt}
      </p>
      {interaction.action ? (
        <>
          <p className="whitespace-pre-wrap break-words text-body-sm text-content-secondary">
            {t('managedSession.commandDirectory', { cwd: interaction.action.cwd })}
          </p>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-control border border-border-subtle bg-surface-recessed p-2.5 text-body-sm">
            {interaction.action.command}
          </pre>
          <p className="text-body-sm text-content-secondary">
            {t(
              interaction.action.authority === 'host-execution'
                ? 'managedSession.hostExecutionScope'
                : 'managedSession.workspaceExecutionScope',
            )}
          </p>
        </>
      ) : (
        <p className="whitespace-pre-wrap break-words text-body-sm">{interaction.actionSummary}</p>
      )}
      {errorBanner}
    </>
  );
}

function QuestionInteraction({
  interaction,
  busy,
  initialDraft,
  onDraftChange,
  sendError,
  presentation,
  onRespond,
}: {
  interaction: Question;
  busy: boolean;
  initialDraft: InteractionDraft;
  onDraftChange: ((draft: InteractionDraft) => void) | undefined;
  sendError: boolean;
  presentation: 'desktop' | 'mobile';
  onRespond: (response: RespondAnswer) => void;
}) {
  const questions: PanelQuestion[] = [interaction, ...(interaction.additionalQuestions ?? [])].map(
    ({ prompt, ...item }, index) => ({ ...item, id: String(index), text: prompt }),
  );
  const [draft, setDraft] = useState<Draft>(() => {
    const saved = [initialDraft, ...(initialDraft.additionalAnswers ?? [])];

    return {
      index: Math.min(initialDraft.activeIndex ?? 0, questions.length - 1),
      answers: questions.map((question, index) => ({
        optionIds: (question.options ?? [])
          .filter((option) => saved[index]?.optionIds.includes(option.id))
          .slice(0, question.maxSelections ?? 1)
          .map((option) => option.id),
        text: question.allowText ? (saved[index]?.text ?? '') : '',
      })),
    };
  });
  function update(next: Draft) {
    setDraft(next);
    const [first, ...rest] = next.answers;
    onDraftChange?.({
      ...first!,
      ...(rest.length ? { activeIndex: next.index, additionalAnswers: rest } : {}),
    });
  }

  function submit() {
    const [first, ...rest] = draft.answers.map(({ optionIds, text }, index) => {
      const trimmed = questions[index]!.allowText ? text.trim() : '';

      return {
        optionIds: (questions[index]!.options ?? [])
          .filter((option) => optionIds.includes(option.id))
          .map((option) => option.id),
        ...(trimmed ? { text: trimmed } : {}),
      };
    });
    onRespond({
      kind: 'question',
      answer: first!,
      ...(rest.length ? { additionalAnswers: rest } : {}),
    });
  }

  return (
    <QuestionPanel
      questions={questions}
      draft={draft}
      busy={busy}
      sendError={sendError}
      presentation={presentation}
      onDraftChange={update}
      onSubmit={submit}
    />
  );
}
