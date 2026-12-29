import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button } from '@nevo/ui';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { settleViewport } from '../../../test-support/viewportSettle.stories-support';
import type { FinishArtifactCreation } from './useFinishArtifactCreation';
import { FinishStepDialog, type ArtifactOption, type FinishDraft } from './FinishStepDialog';
import { taskWorkflowProjection } from './projections.stories-support';

const documents: readonly ArtifactOption[] = [
  { value: 'overview.md', label: 'Sign-in with the company identity provider' },
  { value: 'notes/overview.md', label: 'Sign-in with the company identity provider' },
  { value: 'verification.md', label: 'Verification evidence' },
];

function Fixture({
  artifactOptions = documents,
  locale = 'en',
  onSubmit,
  artifacts = [],
  feedback = '',
  uncommitted,
  onCommitFirst,
  withArtifactCreation = false,
  failFirstImport = false,
  artifactCreation: artifactCreationOverride,
}: {
  artifactOptions?: readonly ArtifactOption[];
  locale?: 'en' | 'pl';
  onSubmit: (draft: FinishDraft) => void;
  artifacts?: readonly string[];
  feedback?: string;
  uncommitted?: readonly string[];
  onCommitFirst?: () => void;
  withArtifactCreation?: boolean;
  failFirstImport?: boolean;
  artifactCreation?: Partial<FinishArtifactCreation>;
}) {
  const [open, setOpen] = useState(true);
  const [options, setOptions] = useState<readonly ArtifactOption[]>(artifactOptions);
  const [draft, setDraft] = useState<FinishDraft>({
    attemptKey: 'review#1',
    transitionId: 'approved',
    feedback,
    artifacts,
    droppedDrafts: [],
    findings: {},
  });
  const [importError, setImportError] = useState<string>();
  const [importCanRetry, setImportCanRetry] = useState(false);
  const [importing, setImporting] = useState(false);
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [importedPaths, setImportedPaths] = useState<readonly string[]>([]);
  const [savedFeedbackPaths, setSavedFeedbackPaths] = useState<readonly string[]>([]);
  const [committedPaths, setCommittedPaths] = useState<readonly string[]>([]);
  const [pendingFiles, setPendingFiles] = useState<readonly File[]>([]);

  const artifactCreation: FinishArtifactCreation | undefined = withArtifactCreation
    ? {
        importing,
        importError,
        importCanRetry,
        savingFeedback,
        saveFeedbackCanRetry: false,
        importedPaths,
        savedFeedbackPaths,
        committedPaths,
        importFiles: (files) => {
          setImporting(true);
          setImportError(undefined);
          setImportCanRetry(false);
          if (failFirstImport && pendingFiles.length === 0) {
            setPendingFiles(files);
            setImportCanRetry(true);
            setImportError(
              'Could not confirm the import. Your feedback and attached artifacts were kept.',
            );
            setImporting(false);

            return Promise.resolve();
          }

          return new Promise<void>((resolve) => {
            setTimeout(() => {
              const paths = files.map((file) => file.name);
              setImportedPaths((prev) => [...new Set([...prev, ...paths])]);
              setCommittedPaths((prev) => [...new Set([...prev, ...paths])]);
              setOptions((prev) => [
                ...prev,
                ...paths.map((path) => ({ value: path, label: path })),
              ]);
              setDraft((prev) => ({
                ...prev,
                artifacts: [...new Set([...prev.artifacts, ...paths])],
              }));
              setImporting(false);
              resolve();
            }, 60);
          });
        },
        retryImport: () => {
          const paths = pendingFiles.map((file) => file.name);
          setPendingFiles([]);
          setImportError(undefined);
          setImportCanRetry(false);
          setImportedPaths((prev) => [...new Set([...prev, ...paths])]);
          setCommittedPaths((prev) => [...new Set([...prev, ...paths])]);
          setOptions((prev) => [...prev, ...paths.map((path) => ({ value: path, label: path }))]);
          setDraft((prev) => ({
            ...prev,
            artifacts: [...new Set([...prev.artifacts, ...paths])],
          }));

          return Promise.resolve();
        },
        saveFeedbackAsArtifact: () => {
          setSavingFeedback(true);

          return new Promise<void>((resolve) => {
            setTimeout(() => {
              const path = 'notes/review-feedback.md';
              setSavedFeedbackPaths((prev) => [...new Set([...prev, path])]);
              setCommittedPaths((prev) => [...new Set([...prev, path])]);
              setOptions((prev) => [...prev, { value: path, label: path }]);
              setDraft((prev) => ({
                ...prev,
                artifacts: [...new Set([...prev.artifacts, path])],
                feedback: `Full feedback saved in ${path}.`,
              }));
              setSavingFeedback(false);
              resolve();
            }, 60);
          });
        },
        retrySaveFeedback: () => Promise.resolve(),
      }
    : undefined;

  const resolvedArtifactCreation = artifactCreation
    ? { ...artifactCreation, ...artifactCreationOverride }
    : undefined;

  return (
    <StoryLocalization locale={locale}>
      <Button onClick={() => setOpen(true)}>Open Finish</Button>
      <FinishStepDialog
        open={open}
        onOpenChange={setOpen}
        stepTitle="Review"
        finish={taskWorkflowProjection('review').actions.finish!}
        draft={draft}
        onDraftChange={setDraft}
        rechecked={false}
        artifactOptions={options}
        {...(resolvedArtifactCreation ? { artifactCreation: resolvedArtifactCreation } : {})}
        producesTasks={false}
        pending={false}
        error={null}
        onSubmit={() => onSubmit(draft)}
        {...(uncommitted ? { uncommitted } : {})}
        {...(onCommitFirst ? { onCommitFirst } : {})}
      />
    </StoryLocalization>
  );
}

const meta = {
  title: 'SpecFlow/Workflow/Finish step',
  component: Fixture,
  args: { onSubmit: fn() },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Fixture>;
export default meta;
type Story = StoryObj<typeof meta>;

export const FindAttachments: Story = {
  play: async ({ args }) => {
    const page = within(document.body);
    const lookup = await page.findByRole('combobox', { name: 'Attach document' });
    await userEvent.type(lookup, 'overview');
    const options = await page.findAllByRole('option');
    await expect(options).toHaveLength(2);
    await expect(options[0]).toHaveTextContent('overview.md');
    await expect(options[1]).toHaveTextContent('notes/overview.md');
    await userEvent.clear(lookup);
    await userEvent.type(lookup, 'notes/overview');
    await page.findByRole('option', { name: /notes\/overview\.md/ });
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect(args.onSubmit).not.toHaveBeenCalled();
    await expect(lookup).toHaveValue('');
    await expect(page.queryByRole('option', { name: /notes\/overview\.md/ })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByRole('listbox')).not.toBeInTheDocument());
    await expect(page.getByRole('dialog')).toBeVisible();
    const attached = await page.findByRole('list', { name: 'Attached artifacts' });
    await expect(attached).toHaveTextContent('notes/overview.md');
    await expect(attached).toHaveTextContent('Sign-in with the company identity provider');
    await userEvent.type(lookup, 'verification');
    await page.findByRole('listbox');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByRole('listbox')).not.toBeInTheDocument());
    await expect(page.getByRole('dialog')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(page.getByRole('button', { name: 'Open Finish' }));
    const reopened = await page.findByRole('combobox', { name: 'Attach document' });
    await expect(reopened).toHaveValue('');
    await userEvent.type(reopened, 'not-a-document');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByRole('listbox')).not.toBeInTheDocument());
    await userEvent.click(page.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(page.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(page.getByRole('button', { name: 'Open Finish' }));
    await expect(await page.findByRole('combobox', { name: 'Attach document' })).toHaveValue('');
  },
};

/** The last attachment removes the lookup; removal restores it and returns focus. */
export const LastAttachmentAndLongPath: Story = {
  args: {
    artifactOptions: [
      {
        value: `evidence/${'verification-with-a-long-project-specific-name-'.repeat(4)}report.md`,
        label: 'Verification evidence for a long project-specific document title',
      },
    ],
  },
  play: async () => {
    const previous = { width: window.innerWidth, height: window.innerHeight };
    await settleViewport(320, 844);
    try {
      const page = within(document.body);
      const lookup = await page.findByRole('combobox', { name: 'Attach document' });
      await userEvent.type(lookup, 'report.md');
      const option = await page.findByRole('option');
      await expect(option.scrollWidth).toBeLessThanOrEqual(option.clientWidth + 1);
      await userEvent.click(option);
      const remove = page.getByRole('button', { name: /Remove .*report\.md/ });
      await expect(remove).toHaveFocus();
      await userEvent.click(remove);
      const restored = page.getByRole('combobox', { name: 'Attach document' });
      await expect(restored).toHaveFocus();
      await expect(restored).toHaveValue('');
      await userEvent.type(restored, 'evidence');
      await waitFor(() => expect(page.getByRole('option')).toBeVisible());
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(page.queryByRole('listbox')).not.toBeInTheDocument());
    } finally {
      await settleViewport(previous.width, previous.height);
    }
  },
};

export const Polish: Story = {
  args: { locale: 'pl' },
  play: async () => {
    const page = within(document.body);
    const lookup = await page.findByRole('combobox', { name: 'Dołącz dokument' });
    await expect(lookup).toHaveAttribute('placeholder', 'Znajdź po tytule lub nazwie pliku');
    await userEvent.type(lookup, 'verification');
    await waitFor(() =>
      expect(page.getByRole('option', { name: /verification\.md/ })).toBeVisible(),
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByRole('listbox')).not.toBeInTheDocument());
  },
};

/** An attached document is an uncommitted file: Finish warns (never refuses) and offers Commit first. */
export const UncommittedArtifact: Story = {
  args: { artifacts: ['overview.md'], uncommitted: ['overview.md'], onCommitFirst: fn() },
  play: async () => {
    const page = within(document.body);
    const note = await page.findByText(/overview\.md is an uncommitted file/);
    await expect(note).toHaveTextContent('finishing does not commit it.');
    await expect(page.getByRole('button', { name: 'Finish step' })).toBeEnabled();
    // Opening focuses the form, never the warning's action.
    await waitFor(() =>
      expect(page.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement),
    );
    await expect(page.getByRole('button', { name: 'Commit first' })).not.toHaveFocus();
  },
};

export const UncommittedArtifactCommitFirst: Story = {
  args: { artifacts: ['overview.md'], uncommitted: ['overview.md'], onCommitFirst: fn() },
  play: async ({ args }) => {
    const page = within(document.body);
    await userEvent.click(await page.findByRole('button', { name: 'Commit first' }));
    await expect(args.onCommitFirst).toHaveBeenCalledOnce();
  },
};

export const OversizedFeedbackSaveAsArtifact: Story = {
  args: {
    withArtifactCreation: true,
    feedback: 'Detailed review note. '.repeat(900),
  },
  play: async ({ args }) => {
    const page = within(document.body);
    const submit = await page.findByRole('button', { name: 'Finish step' });
    await expect(submit).toBeDisabled();
    const saveButtons = await page.findAllByRole('button', { name: 'Save as artifact' });
    await expect(saveButtons.length).toBeGreaterThanOrEqual(1);
    await userEvent.click(saveButtons[0]!);
    await expect(page.getByRole('textbox')).toHaveAttribute('readonly');
    const attached = await page.findByRole('list', { name: 'Attached artifacts' });
    await expect(attached).toHaveTextContent('notes/review-feedback.md');
    await expect(attached).toHaveTextContent('Saved from feedback · ready to finish');
    await waitFor(() => expect(submit).toBeEnabled());
    await userEvent.click(submit);
    await expect(args.onSubmit).toHaveBeenCalledOnce();
  },
};

export const FinishBlockedDuringImport: Story = {
  args: {
    withArtifactCreation: true,
    feedback: 'Ready after import.',
  },
  play: async () => {
    const page = within(document.body);
    const dialog = await page.findByRole('dialog');
    const submit = page.getByRole('button', { name: 'Finish step' });
    await expect(submit).toBeEnabled();
    const fileInput = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(
      fileInput,
      new File(['# Evidence'], 'evidence.md', { type: 'text/markdown' }),
    );
    await expect(submit).toBeDisabled();
    await page.findByText('Wait for the artifact operation to finish.');
    await waitFor(() => expect(submit).toBeEnabled());
    const attached = await page.findByRole('list', { name: 'Attached artifacts' });
    await expect(attached).toHaveTextContent('evidence.md');
  },
};

export const ImportErrorPreservesDraftAndRetries: Story = {
  args: {
    withArtifactCreation: true,
    failFirstImport: true,
    feedback: 'Keep this feedback intact.',
    artifacts: ['overview.md'],
  },
  play: async () => {
    const page = within(document.body);
    const dialog = await page.findByRole('dialog');
    const fileInput = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['# Checklist'], 'checklist.md', { type: 'text/markdown' });
    await userEvent.upload(fileInput, file);
    await page.findByText(/Could not confirm the import/);
    await expect(page.getByRole('textbox')).toHaveValue('Keep this feedback intact.');
    await userEvent.click(page.getByRole('button', { name: 'Try again' }));
    const attached = await page.findByRole('list', { name: 'Attached artifacts' });
    await expect(attached).toHaveTextContent('checklist.md');
    await expect(attached).toHaveTextContent('Imported');
  },
};

export const MobileFooterPinnedAndTouchTargets: Story = {
  args: {
    withArtifactCreation: true,
    feedback: 'Detailed review note. '.repeat(900),
    artifactOptions: [
      {
        value: 'evidence/architecture-review.md',
        label: 'Architecture review',
        authoring: 'draft',
      },
    ],
    artifacts: ['evidence/architecture-review.md'],
  },
  play: async () => {
    const previous = { width: window.innerWidth, height: window.innerHeight };
    await settleViewport(390, 844);
    try {
      const page = within(document.body);
      const dialog = await page.findByRole('dialog');
      await expect(dialog).toHaveTextContent('Stays a draft document');
      const importBtn = page.getByRole('button', { name: 'Import' });
      const saveButtons = page.getAllByRole('button', { name: 'Save as artifact' });
      const footerSaveBtn = saveButtons.at(-1)!;
      const submitBtn = page.getByRole('button', { name: 'Finish step' });
      await expect(importBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      await expect(footerSaveBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      await expect(submitBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      await expect(submitBtn.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(800);
      const body = dialog.querySelector<HTMLElement>('[data-design-slot="body"]')!;
      await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth + 1);

      await settleViewport(390, 480);
      await waitFor(() => {
        const rect = footerSaveBtn.getBoundingClientRect();
        if (rect.bottom > 481 || rect.top < 0) {
          throw new Error(
            `Footer save button outside keyboard viewport: ${rect.top}..${rect.bottom}`,
          );
        }
      });
    } finally {
      await settleViewport(previous.width, previous.height);
    }
  },
};

export const ShortenedFeedbackKeepsRetryAndLiveGitWarning: Story = {
  args: {
    withArtifactCreation: true,
    feedback: 'Shortened after failure',
    artifactOptions: [{ value: 'notes/imported.md', label: 'Imported note', authoring: 'draft' }],
    artifacts: ['notes/imported.md'],
    uncommitted: ['notes/imported.md'],
    artifactCreation: {
      importing: false,
      importCanRetry: false,
      savingFeedback: false,
      saveFeedbackError:
        'Could not confirm whether feedback was saved as an artifact. Retry to verify.',
      saveFeedbackCanRetry: true,
      importedPaths: ['notes/imported.md'],
      savedFeedbackPaths: [],
      committedPaths: ['notes/imported.md'],
      importFiles: () => Promise.resolve(),
      retryImport: () => Promise.resolve(),
      saveFeedbackAsArtifact: () => Promise.resolve(),
      retrySaveFeedback: () => Promise.resolve(),
    },
  },
  play: async () => {
    const page = within(document.body);
    const dialog = await page.findByRole('dialog');
    await expect(dialog).toHaveTextContent(
      'Could not confirm whether feedback was saved as an artifact.',
    );
    await expect(page.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await expect(dialog.querySelector('[data-finish-uncommitted]')).not.toBeNull();
    await expect(page.getByRole('button', { name: 'Finish step' })).toBeDisabled();
    await expect(dialog).toHaveTextContent(
      'Resolve or retry the pending artifact operation first.',
    );
  },
};
