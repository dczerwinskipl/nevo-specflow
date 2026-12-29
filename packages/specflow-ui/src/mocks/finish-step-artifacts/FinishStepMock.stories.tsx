import type { Meta, StoryObj } from '@storybook/react-vite';
import { Fragment, useId, useState } from 'react';
import {
  Badge,
  Button,
  ChoiceList,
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
  readonly statusNote?: string;
  readonly badge?: 'imported' | 'saved-from-feedback';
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

const COUNTER_THRESHOLD = 12_000;

const COPY = {
  en: {
    title: 'Finish step',
    description: 'Architecture review · Attempt 2',
    resultLabel: 'Result',
    approved: 'Approved',
    approvedDesc: 'Goes to Implementation',
    changes: 'Changes requested',
    changesDesc: 'Returns to Options analysis · feedback required',
    feedbackRequired: 'Feedback (required)',
    feedbackOptional: 'Feedback (optional)',
    feedbackPlaceholder: 'Summary or notes for this result…',
    feedbackLimit: (current: number, max: number) =>
      `${current.toLocaleString('en-US')} / ${max.toLocaleString('en-US')} characters`,
    feedbackTooLong: (current: number, max: number) =>
      `Exceeds the ${max.toLocaleString('en-US')}-character limit (${current.toLocaleString('en-US')}). Save as an artifact or shorten it.`,
    saveAsArtifact: 'Save as artifact',
    saveAsArtifactPath: 'notes/architecture-review-feedback.md',
    savedAsArtifactInline: 'Full architecture review is attached as an artifact.',
    savedArtifactNote: 'Saved from feedback · ready to finish',
    draftArtifactNote: 'Draft · can be attached (stays Draft)',
    importedBadge: 'Imported',
    savedBadge: 'From feedback',
    artifactsLabel: 'Artifacts',
    findArtifact: 'Select document',
    attachAria: 'Select existing document',
    importFile: 'Import',
    importError:
      'Could not confirm import of review-checklist.md. Your feedback and attached artifacts were kept.',
    tryAgain: 'Try again',
    finishErrorTitle: 'Step could not be finished',
    finishErrorBody:
      'Another operation is updating this Specification (SPEC_BUSY). Your feedback and attached artifacts were kept.',
    cancel: 'Cancel',
    submit: 'Finish step',
    showOptions: 'Show options',
    noResults: 'No matching documents',
    loading: 'Loading…',
    searchPlaceholder: 'Search documents…',
    remove: (name: string) => `Remove ${name}`,
    close: 'Close',
  },
  pl: {
    title: 'Zakończ krok',
    description: 'Przegląd architektury · Podejście 2',
    resultLabel: 'Wynik',
    approved: 'Zaakceptowano',
    approvedDesc: 'Przejście do implementacji',
    changes: 'Wymagane poprawki',
    changesDesc: 'Powrót do analizy opcji · feedback wymagany',
    feedbackRequired: 'Informacja zwrotna (wymagana)',
    feedbackOptional: 'Informacja zwrotna (opcjonalna)',
    feedbackPlaceholder: 'Podsumowanie lub uwagi do wyniku…',
    feedbackLimit: (current: number, max: number) =>
      `${current.toLocaleString('pl-PL')} / ${max.toLocaleString('pl-PL')} znaków`,
    feedbackTooLong: (current: number, max: number) =>
      `Przekracza limit ${max.toLocaleString('pl-PL')} znaków (${current.toLocaleString('pl-PL')}). Zapisz jako artefakt albo skróć.`,
    saveAsArtifact: 'Zapisz jako artefakt',
    saveAsArtifactPath: 'notes/architecture-review-feedback.md',
    savedAsArtifactInline: 'Pełne uwagi zapisano w załączonym artefakcie.',
    savedArtifactNote: 'Zapisano z feedbacku · gotowy do zakończenia',
    draftArtifactNote: 'Roboczy · można użyć (pozostanie Roboczy)',
    importedBadge: 'Zaimportowano',
    savedBadge: 'Z feedbacku',
    artifactsLabel: 'Artefakty',
    findArtifact: 'Wybierz dokument',
    attachAria: 'Wybierz istniejący dokument',
    importFile: 'Importuj',
    importError:
      'Nie udało się potwierdzić importu pliku review-checklist.md. Wpisane uwagi i wybrane artefakty zostały zachowane.',
    tryAgain: 'Spróbuj ponownie',
    finishErrorTitle: 'Nie udało się zakończyć kroku',
    finishErrorBody:
      'Inna operacja aktualizuje tę specyfikację (SPEC_BUSY). Wpisane uwagi i wybrane artefakty zostały zachowane.',
    cancel: 'Anuluj',
    submit: 'Zakończ krok',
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
      'evidence/verification/enterprise-sso-matrix/verification-with-a-long-project-specific-name-report.md',
    label: 'Verification matrix for enterprise SSO login flows',
  },
  { value: 'notes/client-interview.md', label: 'Rozmowa z klientem' },
];

const OVER_LIMIT_TEXT =
  '## Architecture Review\n\n### Findings\n1. Token refresh rotation should bind to session family.\n' +
  'Detailed verification trace and edge-case analysis for concurrent refresh requests across tabs. '.repeat(
    180,
  );

/** Breaks long paths cleanly at `/` separators first, falling back to `anywhere` only for huge segments. */
function WrappablePath({ path }: { path: string }) {
  const parts = path.split('/');

  return (
    <span className="break-words [overflow-wrap:anywhere] text-content-muted">
      {parts.map((part, index) => (
        <Fragment key={`${index}-${part}`}>
          {index > 0 ? (
            <>
              /<wbr />
            </>
          ) : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

function FinishStepMockScene({
  locale = 'en',
  theme = 'dark',
  scenario = 'default',
  mobileKeyboard = false,
}: MockScenarioProps) {
  const copy = COPY[locale];
  const resultLabelId = useId();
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
      return copy.savedAsArtifactInline;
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
            'evidence/verification/enterprise-sso-matrix/verification-with-a-long-project-specific-name-report.md',
          label: 'Verification matrix for enterprise SSO login flows',
          statusNote: copy.draftArtifactNote,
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
          statusNote: copy.savedArtifactNote,
          badge: 'saved-from-feedback',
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
  const showCounter = feedbackLength >= COUNTER_THRESHOLD && !feedbackTooLong;
  const remaining = EXISTING_OPTIONS.filter(
    (item) => !attached.some((selected) => selected.value === item.value),
  );

  const handleSaveAsArtifact = () => {
    setAttached((prev) => [
      ...prev,
      {
        value: copy.saveAsArtifactPath,
        label: 'architecture-review-feedback.md',
        statusNote: copy.savedArtifactNote,
        badge: 'saved-from-feedback',
      },
    ]);
    setFeedback(copy.savedAsArtifactInline);
  };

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
              <form className="grid gap-5" onSubmit={(event) => event.preventDefault()}>
                {scenario === 'errors-preserved' ? (
                  <InlineNote tone="danger" announce="alert" title={copy.finishErrorTitle}>
                    {copy.finishErrorBody}
                  </InlineNote>
                ) : null}

                <div className="grid gap-1.5">
                  <Typography as="p" variant="label-sm" id={resultLabelId}>
                    {copy.resultLabel}
                  </Typography>
                  <ChoiceList
                    mode="single"
                    value={transitionId}
                    onValueChange={setTransitionId}
                    aria-labelledby={resultLabelId}
                    options={[
                      {
                        value: 'approved',
                        label: copy.approved,
                        description: copy.approvedDesc,
                      },
                      {
                        value: 'changes',
                        label: copy.changes,
                        description: copy.changesDesc,
                      },
                    ]}
                  />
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
                          onClick={handleSaveAsArtifact}
                        >
                          {copy.saveAsArtifact}
                        </Button>
                        <Typography as="span" variant="body-sm" className="text-content-muted">
                          {copy.saveAsArtifactPath}
                        </Typography>
                      </div>
                    </div>
                  ) : showCounter ? (
                    <Typography
                      as="span"
                      variant="body-sm"
                      className="text-right tabular-nums text-content-muted"
                    >
                      {copy.feedbackLimit(feedbackLength, TASK_STATUS_REASON_MAX_LENGTH)}
                    </Typography>
                  ) : null}
                </Field>

                <div className="grid gap-2.5">
                  <div className="flex items-center gap-2">
                    <Typography as="p" variant="label-sm">
                      {copy.artifactsLabel}
                    </Typography>
                    {attached.length > 0 ? (
                      <Typography
                        as="span"
                        variant="body-sm"
                        className="tabular-nums text-content-muted"
                      >
                        {attached.length}
                      </Typography>
                    ) : null}
                  </div>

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
                              ) : artifact.badge === 'saved-from-feedback' ? (
                                <Badge tone="info" size="compact">
                                  {copy.savedBadge}
                                </Badge>
                              ) : null}
                            </span>
                            {artifact.label !== artifact.value ? (
                              <WrappablePath path={artifact.value} />
                            ) : null}
                            {artifact.statusNote ? (
                              <span className="text-content-secondary">{artifact.statusNote}</span>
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
                  ) : null}

                  {scenario === 'errors-preserved' ? (
                    <InlineNote tone="danger" announce="alert">
                      {copy.importError}{' '}
                      <TextAction onClick={() => undefined}>{copy.tryAgain}</TextAction>
                    </InlineNote>
                  ) : null}

                  <div className="flex items-center gap-2">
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
                      className="shrink-0"
                      onClick={() => undefined}
                    >
                      {copy.importFile}
                    </Button>
                  </div>
                </div>
              </form>
            </DialogBody>
            <DialogFooter className="max-sm:flex-row max-sm:flex-wrap max-sm:justify-end">
              <DialogDismiss className="max-sm:hidden" onClick={() => undefined}>
                {copy.cancel}
              </DialogDismiss>
              {feedbackTooLong ? (
                <Button
                  type="button"
                  variant="secondary"
                  leadingIcon="file"
                  className="max-sm:flex-1"
                  onClick={handleSaveAsArtifact}
                >
                  {copy.saveAsArtifact}
                </Button>
              ) : null}
              <Button
                type="button"
                disabled={feedbackTooLong}
                className={feedbackTooLong ? undefined : 'max-sm:w-full'}
              >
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
