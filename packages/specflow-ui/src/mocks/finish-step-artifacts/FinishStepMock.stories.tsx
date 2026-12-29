import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import {
  Badge,
  Button,
  Combobox,
  ComboboxItem,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Icon,
  IconButton,
  InlineNote,
  RadioGroup,
  RadioGroupOption,
  TextArea,
  Typography,
  cn,
} from '@nevo/ui';
import { TASK_STATUS_REASON_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import { StoryLocalization } from '../../i18n/StoryLocalization';
import { TextAction } from '../../shared/actions';

type Locale = 'en' | 'pl';
type Theme = 'light' | 'dark';

interface MockArtifact {
  readonly value: string;
  readonly label: string;
  readonly badge?: 'imported' | 'draft' | 'uncommitted';
}

interface MockScenarioProps {
  readonly locale?: Locale;
  readonly theme?: Theme;
  readonly scenario?:
    | 'default'
    | 'attached-and-long'
    | 'feedback-over-limit'
    | 'feedback-saved-as-artifact'
    | 'errors-preserved';
  readonly mobileKeyboard?: boolean;
}

const COPY = {
  en: {
    title: 'Finish step: Architecture review',
    description: 'Attempt 2 · Choose the result, add feedback and attach supporting artifacts.',
    resultLabel: 'Result',
    approved: 'Approved',
    approvedDesc: 'Goes to Implementation · feedback optional',
    changes: 'Changes requested',
    changesDesc: 'Returns to Options analysis · feedback required',
    feedbackRequired: 'Feedback (required)',
    feedbackOptional: 'Feedback',
    feedbackHint: 'Summarise what changed or why the step ends this way.',
    feedbackPlaceholder: 'Write review notes or summary…',
    feedbackLimit: (current: number, max: number) =>
      `${current.toLocaleString('en-US')} / ${max.toLocaleString('en-US')} characters`,
    feedbackTooLong: (current: number, max: number) =>
      `Feedback exceeds the ${max.toLocaleString('en-US')}-character limit (${current.toLocaleString('en-US')} characters). Save it as an artifact or shorten it.`,
    saveAsArtifact: 'Save feedback as artifact',
    saveAsArtifactPath: 'notes/architecture-review-feedback.md',
    savedAsArtifactHint: 'Full feedback saved to notes/architecture-review-feedback.md.',
    artifactsLabel: 'Artifacts',
    artifactsHint: 'Attach existing documents or import a file from disk.',
    findArtifact: 'Find by title or filename',
    attachAria: 'Attach existing document',
    importFile: 'Import file…',
    importedBadge: 'Imported',
    draftBadge: 'Draft',
    uncommittedBadge: 'Uncommitted',
    uncommittedNote:
      '1 attached artifact has uncommitted changes (notes/architecture-review-feedback.md).',
    commitFirst: 'Commit first',
    importError:
      'Could not confirm import of review-checklist.md. Your feedback and attached artifacts were kept.',
    tryAgain: 'Try again',
    finishErrorTitle: 'Step could not be finished',
    finishErrorBody:
      'Another operation is updating this Specification (SPEC_BUSY). Your feedback and attached artifacts were kept.',
    cancel: 'Cancel',
    submit: 'Finish step',
    blockedTooLong: 'Feedback exceeds the character limit. Save it as an artifact first.',
    showOptions: 'Show options',
    noResults: 'No matching documents',
    loading: 'Loading…',
    searchPlaceholder: 'Search documents…',
    remove: (name: string) => `Remove ${name}`,
    close: 'Close',
  },
  pl: {
    title: 'Zakończ krok: Przegląd architektury',
    description: 'Podejście 2 · Wybierz wynik, dodaj feedback i dołącz artefakty.',
    resultLabel: 'Wynik',
    approved: 'Zaakceptowano',
    approvedDesc: 'Przechodzi do Implementacji · feedback opcjonalny',
    changes: 'Wymagane poprawki',
    changesDesc: 'Wraca do Analizy opcji · feedback wymagany',
    feedbackRequired: 'Feedback (wymagany)',
    feedbackOptional: 'Feedback',
    feedbackHint: 'Opisz krótko wynik lub uzasadnienie zakończenia kroku.',
    feedbackPlaceholder: 'Wpisz uwagi z przeglądu lub podsumowanie…',
    feedbackLimit: (current: number, max: number) =>
      `${current.toLocaleString('pl-PL')} / ${max.toLocaleString('pl-PL')} znaków`,
    feedbackTooLong: (current: number, max: number) =>
      `Feedback przekracza limit ${max.toLocaleString('pl-PL')} znaków (${current.toLocaleString('pl-PL')} znaków). Zapisz go jako artefakt albo skróć.`,
    saveAsArtifact: 'Zapisz feedback jako artefakt',
    saveAsArtifactPath: 'notes/architecture-review-feedback.md',
    savedAsArtifactHint: 'Pełny feedback zapisano w notes/architecture-review-feedback.md.',
    artifactsLabel: 'Artefakty',
    artifactsHint: 'Wybierz istniejące dokumenty albo zaimportuj plik z dysku.',
    findArtifact: 'Znajdź po tytule lub nazwie pliku',
    attachAria: 'Dołącz istniejący dokument',
    importFile: 'Importuj plik…',
    importedBadge: 'Zaimportowano',
    draftBadge: 'Roboczy',
    uncommittedBadge: 'Niezacommitowane',
    uncommittedNote:
      '1 dołączony artefakt ma niezacommitowane zmiany (notes/architecture-review-feedback.md).',
    commitFirst: 'Zacommituj najpierw',
    importError:
      'Nie udało się potwierdzić importu pliku review-checklist.md. Wpisany feedback i wybrane artefakty zostały zachowane.',
    tryAgain: 'Spróbuj ponownie',
    finishErrorTitle: 'Nie udało się zakończyć kroku',
    finishErrorBody:
      'Inna operacja aktualizuje tę specyfikację (SPEC_BUSY). Wpisany feedback i wybrane artefakty zostały zachowane.',
    cancel: 'Anuluj',
    submit: 'Zakończ krok',
    blockedTooLong: 'Feedback przekracza limit znaków. Zapisz go najpierw jako artefakt.',
    showOptions: 'Pokaż opcje',
    noResults: 'Brak pasujących dokumentów',
    loading: 'Ładowanie…',
    searchPlaceholder: 'Szukaj dokumentów…',
    remove: (name: string) => `Usuń ${name}`,
    close: 'Zamknij',
  },
} as const;

const EXISTING_OPTIONS: readonly MockArtifact[] = [
  { value: 'specification.md', label: 'Specification · Logowanie SSO' },
  { value: 'adr-001.md', label: 'ADR-001 · Identity Provider Boundary' },
  {
    value:
      'evidence/verification-with-a-long-project-specific-name-and-environment-matrix-report.md',
    label: 'Verification matrix for enterprise SSO login flows',
  },
  { value: 'notes/client-interview.md', label: 'Rozmowa z klientem' },
];

const OVER_LIMIT_TEXT =
  '## Architecture Review\n\n### Findings\n1. Token refresh rotation should bind to session family.\n' +
  'Detailed verification trace and edge-case analysis for concurrent refresh requests across tabs. '.repeat(
    180,
  );

function FinishStepMockScene({
  locale = 'en',
  theme = 'dark',
  scenario = 'default',
  mobileKeyboard = false,
}: MockScenarioProps) {
  const copy = COPY[locale];
  const initialTransition =
    scenario === 'feedback-over-limit' ||
    scenario === 'feedback-saved-as-artifact' ||
    scenario === 'errors-preserved'
      ? 'changes'
      : 'approved';
  const [transitionId, setTransitionId] = useState<string>(initialTransition);
  const [feedback, setFeedback] = useState<string>(() => {
    if (scenario === 'feedback-over-limit') {
      return OVER_LIMIT_TEXT;
    }

    if (scenario === 'feedback-saved-as-artifact') {
      return locale === 'pl'
        ? 'Pełna recenzja architektury została zapisana w załączonym artefakcie.'
        : 'Full architecture review is attached as an artifact.';
    }

    if (scenario === 'errors-preserved') {
      return locale === 'pl'
        ? 'Proszę rozdzielić odświeżanie tokenów OIDC od sesji UI przed wdrożeniem.'
        : 'Please separate OIDC token refresh from UI session state before implementation.';
    }

    if (scenario === 'attached-and-long') {
      return locale === 'pl'
        ? 'Załączono raport macierzy weryfikacji oraz zaimportowaną listę kontrolną.'
        : 'Attached the verification matrix report and imported review checklist.';
    }

    return '';
  });
  const [attached, setAttached] = useState<MockArtifact[]>(() => {
    if (scenario === 'attached-and-long') {
      return [
        {
          value:
            'evidence/verification-with-a-long-project-specific-name-and-environment-matrix-report.md',
          label: 'Verification matrix for enterprise SSO login flows',
          badge: 'draft',
        },
        {
          value: 'notes/security-checklist-2026-12.md',
          label: 'security-checklist-2026-12.md',
          badge: 'imported',
        },
      ];
    }

    if (scenario === 'feedback-saved-as-artifact') {
      return [
        {
          value: copy.saveAsArtifactPath,
          label: 'architecture-review-feedback.md',
          badge: 'uncommitted',
        },
      ];
    }

    if (scenario === 'errors-preserved') {
      return [
        {
          value: 'adr-001.md',
          label: 'ADR-001 · Identity Provider Boundary',
        },
      ];
    }

    return [];
  });
  const [query, setQuery] = useState('');

  const feedbackRequired = transitionId === 'changes';
  const feedbackLength = feedback.trim().length;
  const feedbackTooLong = feedbackLength > TASK_STATUS_REASON_MAX_LENGTH;
  const remaining = EXISTING_OPTIONS.filter(
    (item) => !attached.some((selected) => selected.value === item.value),
  );

  return (
    <StoryLocalization locale={locale}>
      <div
        data-nevo-theme={theme}
        className="min-h-dvh bg-canvas text-content-primary"
        style={mobileKeyboard ? { height: '480px', minHeight: '480px' } : undefined}
      >
        <Dialog open onOpenChange={() => undefined}>
          <DialogContent
            closeLabel={copy.close}
            className={cn(
              'sm:w-[min(36rem,calc(100vw-2rem))]',
              'max-sm:inset-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:w-screen max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0',
            )}
            style={
              mobileKeyboard
                ? {
                    height: '480px',
                    maxHeight: '480px',
                  }
                : undefined
            }
          >
            <DialogHeader>
              <DialogTitle>{copy.title}</DialogTitle>
              <DialogDescription>{copy.description}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <form className="grid gap-6" onSubmit={(event) => event.preventDefault()}>
                {scenario === 'errors-preserved' ? (
                  <InlineNote tone="danger" announce="alert" title={copy.finishErrorTitle}>
                    {copy.finishErrorBody}
                  </InlineNote>
                ) : null}

                <div className="grid gap-2">
                  <Typography as="p" variant="label-sm">
                    {copy.resultLabel}
                  </Typography>
                  <RadioGroup value={transitionId} onValueChange={setTransitionId}>
                    <RadioGroupOption
                      value="approved"
                      label={copy.approved}
                      description={copy.approvedDesc}
                    />
                    <RadioGroupOption
                      value="changes"
                      label={copy.changes}
                      description={copy.changesDesc}
                    />
                  </RadioGroup>
                </div>

                <Field invalid={feedbackTooLong}>
                  <Field.Label>
                    {feedbackRequired ? copy.feedbackRequired : copy.feedbackOptional}
                  </Field.Label>
                  <TextArea
                    rows={mobileKeyboard ? 3 : 4}
                    value={feedback}
                    placeholder={copy.feedbackPlaceholder}
                    onChange={(event) => setFeedback(event.target.value)}
                  />
                  {feedbackTooLong ? (
                    <div className="grid gap-2">
                      <Field.Error role="alert">
                        {copy.feedbackTooLong(feedbackLength, TASK_STATUS_REASON_MAX_LENGTH)}
                      </Field.Error>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          leadingIcon="file"
                          onClick={() => {
                            setAttached((prev) => [
                              ...prev,
                              {
                                value: copy.saveAsArtifactPath,
                                label: 'architecture-review-feedback.md',
                                badge: 'uncommitted',
                              },
                            ]);
                            setFeedback(copy.savedAsArtifactHint);
                          }}
                        >
                          {copy.saveAsArtifact}
                        </Button>
                        <Typography as="span" variant="body-sm" className="text-content-muted">
                          {copy.saveAsArtifactPath}
                        </Typography>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <Field.Description>{copy.feedbackHint}</Field.Description>
                      <Typography
                        as="span"
                        variant="body-sm"
                        className="tabular-nums text-content-muted"
                      >
                        {copy.feedbackLimit(feedbackLength, TASK_STATUS_REASON_MAX_LENGTH)}
                      </Typography>
                    </div>
                  )}
                </Field>

                <div className="grid gap-3">
                  <Typography as="p" variant="label-sm">
                    {copy.artifactsLabel}
                  </Typography>

                  {attached.length > 0 ? (
                    <ul className="grid gap-1.5 rounded-control border border-border-subtle bg-surface-subtle p-2">
                      {attached.map((artifact) => (
                        <li
                          key={artifact.value}
                          className="flex min-h-10 min-w-0 items-center gap-2 rounded-control px-2 py-1 text-body-sm"
                        >
                          <Icon name="file" size="sm" className="shrink-0 text-content-muted" />
                          <span className="grid min-w-0 flex-1 gap-0.5">
                            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className="break-words font-medium text-content-primary">
                                {artifact.label}
                              </span>
                              {artifact.badge === 'imported' ? (
                                <Badge tone="info" size="compact">
                                  {copy.importedBadge}
                                </Badge>
                              ) : artifact.badge === 'draft' ? (
                                <Badge tone="neutral" size="compact">
                                  {copy.draftBadge}
                                </Badge>
                              ) : artifact.badge === 'uncommitted' ? (
                                <Badge tone="attention" size="compact">
                                  {copy.uncommittedBadge}
                                </Badge>
                              ) : null}
                            </span>
                            {artifact.label !== artifact.value ? (
                              <span className="break-all text-content-muted">{artifact.value}</span>
                            ) : null}
                          </span>
                          <IconButton
                            icon="close"
                            size="sm"
                            variant="ghost"
                            aria-label={copy.remove(artifact.label)}
                            onClick={() =>
                              setAttached((prev) =>
                                prev.filter((item) => item.value !== artifact.value),
                              )
                            }
                          />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <Typography as="p" variant="body-sm" className="text-content-muted">
                      {copy.artifactsHint}
                    </Typography>
                  )}

                  {scenario === 'feedback-saved-as-artifact' ? (
                    <InlineNote tone="attention" icon={null}>
                      {copy.uncommittedNote}{' '}
                      <TextAction onClick={() => undefined}>{copy.commitFirst}</TextAction>
                    </InlineNote>
                  ) : null}

                  {scenario === 'errors-preserved' ? (
                    <InlineNote tone="danger" announce="alert">
                      {copy.importError}{' '}
                      <TextAction onClick={() => undefined}>{copy.tryAgain}</TextAction>
                    </InlineNote>
                  ) : null}

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    {remaining.length > 0 ? (
                      <div className="min-w-0 flex-1">
                        <Combobox
                          value={null}
                          inputValue={query}
                          onInputChange={setQuery}
                          aria-label={copy.attachAria}
                          placeholder={copy.findArtifact}
                          labels={{
                            showOptions: copy.showOptions,
                            noResults: copy.noResults,
                            loading: copy.loading,
                            searchPlaceholder: copy.searchPlaceholder,
                          }}
                          onValueChange={(value) => {
                            setQuery('');
                            const found = remaining.find((item) => item.value === value);
                            if (found) {
                              setAttached((prev) => [...prev, found]);
                            }
                          }}
                        >
                          {remaining.map((option) => (
                            <ComboboxItem
                              key={option.value}
                              value={option.value}
                              textValue={`${option.label} ${option.value}`}
                              description={option.label !== option.value ? option.value : undefined}
                            >
                              {option.label}
                            </ComboboxItem>
                          ))}
                        </Combobox>
                      </div>
                    ) : null}
                    <Button
                      type="button"
                      variant="secondary"
                      leadingIcon="upload"
                      labelOverflow="nowrap"
                      className="shrink-0 max-sm:w-full"
                      onClick={() => undefined}
                    >
                      {copy.importFile}
                    </Button>
                  </div>
                </div>
              </form>
            </DialogBody>
            <DialogFooter>
              {feedbackTooLong ? (
                <InlineNote icon={null} className="sm:flex-1">
                  {copy.blockedTooLong}
                </InlineNote>
              ) : null}
              <DialogDismiss onClick={() => undefined}>{copy.cancel}</DialogDismiss>
              <Button type="button" disabled={feedbackTooLong}>
                {copy.submit}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </StoryLocalization>
  );
}

const meta = {
  title: 'SpecFlow/Mocks/Finish step artifacts (#317)',
  component: FinishStepMockScene,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof FinishStepMockScene>;

export default meta;
type Story = StoryObj<typeof meta>;

export const DefaultEnDark: Story = {
  args: { locale: 'en', theme: 'dark', scenario: 'default' },
};

export const DefaultPlLight: Story = {
  args: { locale: 'pl', theme: 'light', scenario: 'default' },
};

export const AttachedAndLongEnLight: Story = {
  args: { locale: 'en', theme: 'light', scenario: 'attached-and-long' },
};

export const AttachedAndLongPlDark: Story = {
  args: { locale: 'pl', theme: 'dark', scenario: 'attached-and-long' },
};

export const FeedbackOverLimitEnDark: Story = {
  args: { locale: 'en', theme: 'dark', scenario: 'feedback-over-limit' },
};

export const FeedbackOverLimitPlLight: Story = {
  args: { locale: 'pl', theme: 'light', scenario: 'feedback-over-limit' },
};

export const FeedbackSavedAsArtifactEnLight: Story = {
  args: { locale: 'en', theme: 'light', scenario: 'feedback-saved-as-artifact' },
};

export const ErrorsPreservedPlDark: Story = {
  args: { locale: 'pl', theme: 'dark', scenario: 'errors-preserved' },
};

export const MobileKeyboardPlDark: Story = {
  args: { locale: 'pl', theme: 'dark', scenario: 'attached-and-long', mobileKeyboard: true },
};

export const MobileOverLimitEnLight: Story = {
  args: { locale: 'en', theme: 'light', scenario: 'feedback-over-limit', mobileKeyboard: true },
};
