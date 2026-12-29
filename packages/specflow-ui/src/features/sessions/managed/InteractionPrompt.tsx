import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  ChoiceList,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  Icon,
  TextArea,
  Typography,
} from '@nevo/ui';
import type { Interaction } from '@nevo/specflow-contracts/sessions';
import { EMPTY_INTERACTION_DRAFT, type InteractionDraft, type RespondAnswer } from './feed';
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
  onCancelTurn,
  cancelBusy = false,
}: {
  interaction: Interaction;
  busy: boolean;
  onRespond: (response: RespondAnswer) => void;
  draft?: InteractionDraft;
  onDraftChange?: (draft: InteractionDraft) => void;
  sendError?: boolean;
  presentation?: 'desktop' | 'mobile';
  onCancelTurn?: () => void;
  cancelBusy?: boolean;
}) {
  const { t } = useTranslation();
  const presentation = useInteractionPresentation(presentationOverride);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState<InteractionDraft>(
    () => initialDraft ?? EMPTY_INTERACTION_DRAFT,
  );
  const promptId = useId();
  const answerId = useId();

  const updateDraft = (next: InteractionDraft) => {
    setDraft(next);
    onDraftChange?.(next);
  };

  const submitQuestion = () => {
    if (interaction.kind !== 'question') {
      return;
    }

    const options = interaction.options ?? [];
    const selectedSet = new Set(draft.optionIds);
    const orderedIds =
      options.length > 0
        ? options.filter((option) => selectedSet.has(option.id)).map((option) => option.id)
        : [...draft.optionIds];
    const trimmed = interaction.allowText ? draft.text.trim() : '';
    onRespond({
      kind: 'question',
      answer: {
        optionIds: orderedIds,
        ...(trimmed ? { text: trimmed } : {}),
      },
    });
  };

  const canSendQuestion =
    interaction.kind === 'question' &&
    !busy &&
    (draft.optionIds.length > 0 || (interaction.allowText && draft.text.trim().length > 0));

  const errorBanner = sendError ? (
    <Alert tone="danger" title={t('managedSession.sendErrorDraftKept')} />
  ) : null;

  const bodyContent =
    interaction.kind === 'permission' ? (
      <PermissionBody interaction={interaction} promptId={promptId} errorBanner={errorBanner} />
    ) : (
      <QuestionBody
        interaction={interaction}
        promptId={promptId}
        answerId={answerId}
        draft={draft}
        busy={busy}
        onDraftChange={updateDraft}
        errorBanner={errorBanner}
      />
    );

  const questionFooter = (
    <div className="flex items-center justify-between gap-2">
      <div>
        {onCancelTurn ? (
          <Button size="sm" variant="secondary" disabled={cancelBusy} onClick={onCancelTurn}>
            {t('managedSession.cancel')}
          </Button>
        ) : null}
      </div>
      <Button disabled={!canSendQuestion} onClick={submitQuestion}>
        {t('managedSession.respond')}
      </Button>
    </div>
  );

  const footerActions =
    interaction.kind === 'permission' ? (
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy}
          onClick={() => onRespond({ kind: 'permission', decision: 'allow' })}
        >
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
    ) : (
      <div className="flex justify-end">
        <Button disabled={!canSendQuestion} onClick={submitQuestion}>
          {t('managedSession.respond')}
        </Button>
      </div>
    );

  if (interaction.kind === 'question') {
    return (
      <>
        <InteractionCard
          title={t('managedSession.agentQuestion')}
          className="rounded-surface bg-surface-raised shadow-lg"
          headerAction={
            <Button size="sm" variant="ghost" onClick={() => setSheetOpen(true)}>
              {t('managedSession.expandQuestion')}
            </Button>
          }
          footer={questionFooter}
        >
          {bodyContent}
        </InteractionCard>

        <Drawer open={sheetOpen} onOpenChange={setSheetOpen}>
          <DrawerContent
            side="bottom"
            closeLabel={t('common.close')}
            onOpenAutoFocus={(event) => {
              // Keep the on-screen keyboard closed until the user explicitly focuses the text area.
              event.preventDefault();
            }}
          >
            <DrawerHeader>
              <DrawerTitle>{t('managedSession.agentQuestion')}</DrawerTitle>
            </DrawerHeader>
            <DrawerBody className="grid gap-4">{bodyContent}</DrawerBody>
            <DrawerFooter>{footerActions}</DrawerFooter>
          </DrawerContent>
        </Drawer>
      </>
    );
  }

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
            <DrawerBody className="grid gap-4">{bodyContent}</DrawerBody>
            <DrawerFooter>{footerActions}</DrawerFooter>
          </DrawerContent>
        </Drawer>
      </>
    );
  }

  return <InteractionCard footer={footerActions}>{bodyContent}</InteractionCard>;
}

function PermissionBody({
  interaction,
  promptId,
  errorBanner,
}: {
  interaction: Permission;
  promptId: string;
  errorBanner: React.ReactNode;
}) {
  const { t } = useTranslation();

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

function QuestionBody({
  interaction,
  promptId,
  answerId,
  draft,
  busy,
  onDraftChange,
  errorBanner,
}: {
  interaction: Question;
  promptId: string;
  answerId: string;
  draft: InteractionDraft;
  busy: boolean;
  onDraftChange: (next: InteractionDraft) => void;
  errorBanner: React.ReactNode;
}) {
  const { t } = useTranslation();
  const options = interaction.options ?? [];
  const max = interaction.maxSelections ?? 1;
  const isMulti = max > 1;
  const selected = new Set(draft.optionIds);
  const countId = useId();
  const full = selected.size >= max;

  return (
    <>
      <p id={promptId} className="whitespace-pre-wrap break-words text-body-sm">
        {interaction.prompt}
      </p>
      {isMulti ? (
        <>
          <ChoiceList
            mode="multiple"
            aria-labelledby={promptId}
            aria-describedby={countId}
            disabled={busy}
            value={draft.optionIds}
            onValueChange={(nextIds) => onDraftChange({ ...draft, optionIds: nextIds })}
            options={options.map((option) => {
              const checked = selected.has(option.id);

              return {
                value: option.id,
                label: option.label,
                ...(option.description ? { description: option.description } : {}),
                ariaDisabled: full && !checked,
              };
            })}
          />
          <p id={countId} aria-live="polite" className="text-body-sm text-content-muted">
            {t('managedSession.selectionCount', { count: selected.size, max })}
          </p>
        </>
      ) : options.length > 0 ? (
        <ChoiceList
          mode="single"
          aria-labelledby={promptId}
          disabled={busy}
          value={draft.optionIds[0]}
          onValueChange={(id) => onDraftChange({ ...draft, optionIds: [id] })}
          options={options.map((option) => ({
            value: option.id,
            label: option.label,
            ...(option.description ? { description: option.description } : {}),
          }))}
        />
      ) : null}
      {interaction.allowText && (
        <div className="grid gap-1.5">
          <label htmlFor={answerId} className="text-body-sm text-content-secondary">
            {options.length > 0
              ? t('managedSession.customAnswerOptional')
              : t('managedSession.answer')}
          </label>
          <TextArea
            id={answerId}
            autoGrow
            minRows={options.length > 0 ? 1 : 2}
            maxRows={6}
            placeholder={
              options.length > 0
                ? t('managedSession.addCommentPlaceholder')
                : t('managedSession.answerPlaceholder')
            }
            spellCheck={false}
            value={draft.text}
            onChange={(event) => onDraftChange({ ...draft, text: event.target.value })}
          />
        </div>
      )}
      {errorBanner}
    </>
  );
}
