import {
  documentContentFixture,
  saveResultFixture,
} from '../../../../test-support/documents/fixtures';
import type {
  DocumentAttemptCommit,
  SaveInput,
  SaveResult,
} from '@nevo/specflow-contracts/documents';
import { useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { Button, WorkspaceHeader } from '@nevo/ui';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { VisitStateProvider } from '../../../app/VisitStateProvider';
import { invokeDocumentAction } from './documentHeaderActions.stories-support';
import { DocumentEditor } from './DocumentEditor';
import { DocumentEditorProvider, useDocumentEditor } from './DocumentEditorProvider';
import { documentHeaderModel } from './documentHeaderModel';
import { gitDuringOperation } from '../../tasks/execution/ProjectWorkflowExecution.stories-support';
import { withLocale } from '../../../i18n/StoryLocalization';
import { useTranslation } from 'react-i18next';

/** Mirrors the workspace header: title, unsaved marker and the actions the workspace places. */
function DocumentHeader() {
  const { actions, dirty } = documentHeaderModel(useDocumentEditor(), useTranslation().t);

  return (
    <WorkspaceHeader
      title="specification.md"
      actions={actions}
      menu="complete"
      labels={{ moreActions: 'Więcej akcji' }}
      status={
        dirty ? (
          <span role="status">
            <span aria-hidden="true">•</span>
            <span className="sr-only">Niezapisane zmiany</span>
          </span>
        ) : undefined
      }
    />
  );
}

const record = documentContentFixture({
  id: 'specification',
  title: 'Specification',
  path: 'specification.md',
  content:
    '# Feature: Logowanie SSO\n\n## Problem\n\nPracownicy logują się przez firmowego dostawcę tożsamości.\n\n- Powrót do projektu\n\nUżyj `identity_token`.',
  revision: '1',
});
/** An agent attempt whose failed commit still takes the document (`held`). */
const heldBy: DocumentAttemptCommit = {
  reason: 'attempt-commit-failed',
  code: 'MANUAL_COMMIT_CONFLICT',
  attemptId: '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02',
  subject: { specId: 'sso' },
  step: 'requirements',
  attempt: 1,
  stepTitle: 'Wymagania',
  count: 2,
  paths: ['specification.md', 'specification.yaml'],
};

const { code: _code, ...heldAttempt } = heldBy;
const waitingBy: DocumentAttemptCommit = { ...heldAttempt, reason: 'attempt-commit-pending' };

function EditorFixture({
  deferred = false,
  plainText = false,
  renameFormat = false,
  held = false,
  content,
}: {
  content?: string;
  deferred?: boolean;
  plainText?: boolean;
  renameFormat?: boolean;
  /** An agent attempt's commit takes the document: it failed, or it waits for a merge to end. */
  held?: boolean | 'waits';
}) {
  const [textFormat, setTextFormat] = useState(plainText);
  const [release, setRelease] = useState<(() => void) | null>(null);
  const client = useMemo(() => new QueryClient(), []);
  const services = useMemo(() => {
    const services = createSpecFlowAppServices();

    return {
      ...services,
      demoDocumentsApi: {
        ...services.demoDocumentsApi,
        save: (_spec: string, _document: string, _input: SaveInput) =>
          deferred
            ? new Promise<SaveResult>((resolve) =>
                setRelease(() => () => {
                  resolve(saveResultFixture('2'));
                  setRelease(null);
                }),
              )
            : Promise.resolve(saveResultFixture('2')),
      },
      ...(held === 'waits' ? { checkoutGitApi: gitDuringOperation('merge') } : {}),
      workflowExecutionApi: {
        ...services.workflowExecutionApi,
        retryAttemptCommit: () => Promise.resolve({ postActions: [] }),
      },
    };
  }, [deferred, held]);
  const [visible, setVisible] = useState(true);

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <VisitStateProvider>
          <div className="flex h-[650px] flex-col">
            <div className="shrink-0 p-2">
              <Button onClick={() => setVisible((v) => !v)}>
                {visible ? 'Zamknij panel' : 'Otwórz dokument'}
              </Button>
            </div>
            {renameFormat && (
              <Button onClick={() => setTextFormat((value) => !value)}>Zmień format</Button>
            )}
            {release && <Button onClick={release}>Potwierdź zapis</Button>}
            {visible && (
              <div className="min-h-0 flex-1">
                <DocumentEditorProvider
                  specId="sso"
                  document={
                    textFormat
                      ? { ...record, path: 'CLIENT.TXT' }
                      : content === undefined
                        ? record
                        : { ...record, content }
                  }
                  {...(held
                    ? {
                        readOnlyReason: 'attempt-commit' as const,
                        attemptCommit: held === 'waits' ? waitingBy : heldBy,
                      }
                    : {})}
                >
                  <div className="flex h-full min-h-0 flex-col">
                    <div className="shrink-0 border-b border-border-subtle p-2">
                      <DocumentHeader />
                    </div>
                    <div className="min-h-0 flex-1">
                      <DocumentEditor />
                    </div>
                  </div>
                </DocumentEditorProvider>
              </div>
            )}
          </div>
        </VisitStateProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

const meta = {
  decorators: [withLocale('pl')],
  title: 'SpecFlow/Features/Document Editor',
  component: EditorFixture,
  tags: ['contract'],
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof EditorFixture>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {
  tags: ['!contract'],
  argTypes: {
    deferred: { control: 'boolean' },
    plainText: { control: 'boolean' },
    renameFormat: { control: 'boolean' },
    held: { control: 'boolean' },
    content: { control: 'text' },
  },
};

/**
 * The agent's work on the document is not committed yet (its attempt commit failed): before any
 * edit the editor says so with Retry commit, offers no Edit, and Save is unavailable.
 */
export const HeldByAgentAttemptCommit: Story = {
  args: { held: true },
  play: async ({ canvas, userEvent }) => {
    const note = await canvas.findByRole('alert');
    await expect(note).toHaveTextContent('Commit pracy z kroku Wymagania się nie udał.');
    await expect(note).toHaveTextContent('Przejrzyj i zacommituj pliki · Otwórz repozytorium');
    await expect(canvas.queryByRole('button', { name: 'Edytuj dokument' })).toBeNull();
    const retry = within(note).getByRole('button', { name: 'Ponów commit' });
    await userEvent.click(retry);
    await waitFor(() => expect(retry).toBeEnabled());
  },
};

/** The same work during a merge: its commit is made once the merge ended, so no retry is offered. */
export const HeldDuringGitOperation: Story = {
  args: { held: 'waits' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Commit pracy z kroku Wymagania czeka na koniec operacji Git.'),
    ).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Otwórz repozytorium' })).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Ponów commit' })).toBeNull();
  },
};
export const RetainedDraftAndGuard: Story = {
  play: async ({ canvas, userEvent }) => {
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    const editor = canvas.getByRole('textbox', { name: 'Treść specification.md' });
    await userEvent.click(editor);
    await userEvent.keyboard('{Control>}End{/Control}');
    await userEvent.type(editor, ' Retained draft');
    await expect(canvas.getByText('Niezapisane zmiany')).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Zamknij panel' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Otwórz dokument' }));
    await expect(canvas.getByRole('textbox', { name: 'Treść specification.md' })).toHaveTextContent(
      'Retained draft',
    );
    await invokeDocumentAction(canvas, userEvent, 'Cofnij zmiany');
    // Unsaved changes is one AlertDialog: Continue (cancel), destructive Discard, primary Save.
    const dialog = within(document.body).getByRole('alertdialog');
    await expect(dialog).toHaveTextContent('Niezapisane zmiany');
    await expect(within(dialog).getByRole('button', { name: 'Odrzuć zmiany' })).toHaveClass(
      'text-action-danger',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kontynuuj edycję' }));
    await expect(canvas.getByRole('textbox')).toHaveTextContent('Retained draft');
    await invokeDocumentAction(canvas, userEvent, 'Cofnij zmiany');
    await userEvent.click(within(document.body).getByRole('button', { name: 'Odrzuć zmiany' }));
    await expect(canvas.getByRole('textbox', { name: 'Treść specification.md' })).toBeVisible();
    // Save exists only while the draft differs.
    await expect(canvas.queryByRole('button', { name: /^Zapisz$/ })).not.toBeInTheDocument();
    await expect(canvas.queryByText('Niezapisane zmiany')).not.toBeInTheDocument();
  },
};
export const KeyboardSave: Story = {
  play: async ({ canvas, userEvent }) => {
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    const editor = canvas.getByRole('textbox', { name: 'Treść specification.md' });
    await userEvent.click(editor);
    await userEvent.type(editor, 'New source');
    const beforeTab = editor.textContent;
    await userEvent.keyboard('{Tab}');
    await expect(editor.textContent).toBe(beforeTab);
    // Focus leaves the editor asynchronously with the Tab default action.
    await waitFor(() => expect(editor).not.toHaveFocus(), { timeout: 5000 });
    await userEvent.click(editor);
    await userEvent.keyboard('x');
    await userEvent.keyboard('{Control>}z{/Control}');
    await expect(editor.textContent).toBe(beforeTab);
    await userEvent.keyboard('{Control>}s{/Control}');
    await expect(canvas.getByRole('textbox', { name: 'Treść specification.md' })).toBeVisible();
    // Save exists only while the draft differs.
    await expect(canvas.queryByRole('button', { name: /^Zapisz$/ })).not.toBeInTheDocument();
  },
};

export const DarkMarkdownHighlight: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    const spans = [...canvasElement.querySelectorAll<HTMLElement>('.cm-content span')];
    const heading = spans.find((span) => span.textContent?.includes('Feature: Logowanie SSO'));
    const list = spans.find((span) => span.textContent?.includes('Powrót do projektu'));
    const code = spans.find((span) => span.textContent === 'identity_token');
    if (!heading || !list || !code) {
      throw new Error('Markdown syntax spans are missing');
    }

    const source = canvasElement.querySelector<HTMLElement>('.cm-content')!;
    const ordinary = getComputedStyle(source).color;
    const colors = [heading, list, code].map((span) => getComputedStyle(span).color);
    for (const color of colors) {
      await expect(color).not.toBe(ordinary);
    }

    await expect(new Set(colors).size).toBe(3);
  },
};

export const EditsDuringSave: Story = {
  render: () => <EditorFixture deferred />,
  play: async ({ canvas, userEvent }) => {
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    const editor = canvas.getByRole('textbox', { name: 'Treść specification.md' });
    await userEvent.click(editor);
    await userEvent.type(editor, ' Submitted');
    await invokeDocumentAction(canvas, userEvent, 'Zapisz');
    await userEvent.type(editor, ' UnsavedLater');
    await userEvent.click(canvas.getByRole('button', { name: 'Potwierdź zapis' }));
    await expect(canvas.getByRole('textbox', { name: 'Treść specification.md' })).toHaveTextContent(
      'UnsavedLater',
    );
    await expect(canvas.getByText('Niezapisane zmiany')).toBeInTheDocument();
    await invokeDocumentAction(canvas, userEvent, 'Zapisz');
    await userEvent.click(canvas.getByRole('button', { name: 'Potwierdź zapis' }));
    await expect(canvas.getByRole('textbox', { name: 'Treść specification.md' })).toBeVisible();
    // Save exists only while the draft differs.
    await expect(canvas.queryByRole('button', { name: /^Zapisz$/ })).not.toBeInTheDocument();
  },
};

export const PlainTextImport: Story = {
  render: () => <EditorFixture plainText />,
  play: async ({ canvas, canvasElement }) => {
    // Plain text has one view: it opens as the editable source, with no preview and no mode switch.
    await expect(canvas.getByRole('textbox', { name: 'Treść CLIENT.TXT' })).toBeVisible();
    await expect(canvasElement.querySelector('pre')).toBeNull();
    await expect(canvas.queryByRole('button', { name: 'Edytuj dokument' })).not.toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: 'Pokaż podgląd' })).not.toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: 'Więcej akcji' })).toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: 'Pogrubienie' })).not.toBeInTheDocument();
    await expect(canvas.queryByText('Tekst · Ctrl/⌘ S')).not.toBeInTheDocument();
  },
};

export const DirtyDraftPreview: Story = {
  play: async ({ canvas, userEvent }) => {
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    const editor = canvas.getByRole('textbox', { name: 'Treść specification.md' });
    await userEvent.click(editor);
    await userEvent.keyboard('{Control>}End{/Control}');
    await userEvent.type(editor, '\n\n## Niezapisany fragment\n\n');
    await invokeDocumentAction(canvas, userEvent, 'Pokaż podgląd');
    await expect(canvas.getByRole('heading', { name: 'Niezapisany fragment' })).toBeVisible();
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    await expect(canvas.getByRole('textbox')).toHaveTextContent('Niezapisany fragment');
  },
};

export const RenameChangesLanguageWithoutLosingDraft: Story = {
  render: () => <EditorFixture renameFormat />,
  play: async ({ canvas, userEvent }) => {
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    await userEvent.type(
      canvas.getByRole('textbox', { name: 'Treść specification.md' }),
      'KeepThisDraft',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Zmień format' }));
    await expect(canvas.getByRole('textbox', { name: 'Treść CLIENT.TXT' })).toHaveTextContent(
      'KeepThisDraft',
    );
    await expect(canvas.queryByRole('button', { name: 'Pogrubienie' })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Zmień format' }));
    await expect(canvas.getByRole('textbox', { name: 'Treść specification.md' })).toHaveTextContent(
      'KeepThisDraft',
    );
    await expect(document.querySelector('.cm-content span')).not.toBeNull();
  },
};

/** The border colour a DS token class paints, read from a probe so no value is hard-coded. */
function tokenColor(className: string) {
  const probe = document.createElement('div');
  probe.className = `border border-solid ${className}`;
  document.body.append(probe);
  const color = getComputedStyle(probe).borderTopColor;
  probe.remove();

  return color;
}

/** The color a DS field (`bg-surface-control`) paints, read from a probe so no value is hard-coded. */
function fieldFill() {
  const probe = document.createElement('div');
  probe.className = 'bg-surface-control';
  document.body.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();

  return color;
}

export const EditSurfaceDiffersFromPage: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    // Preview stays on the page surface: no fill, no field border.
    const preview = await waitFor(() => {
      const node = canvasElement.querySelector('[data-document-preview]');
      if (!node) {
        throw new Error('Preview pending');
      }

      return node;
    });
    const previewStyle = getComputedStyle(preview.closest('.scroll-area') ?? preview);
    await expect(previewStyle.backgroundColor).toBe('rgba(0, 0, 0, 0)');
    await expect(previewStyle.borderTopWidth).toBe('0px');
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    await canvas.findByRole('textbox', { name: 'Treść specification.md' });
    // Edit mode: the editable area uses the field fill, a control border and the field radius.
    const surface = canvasElement.querySelector<HTMLElement>('[data-document-source]')!;
    const style = getComputedStyle(surface);
    await expect(style.backgroundColor).toBe(fieldFill());
    await expect(style.backgroundColor).not.toBe(previewStyle.backgroundColor);
    await expect(style.borderTopWidth).toBe('1px');
    await expect(style.borderTopLeftRadius).not.toBe('0px');
    // Focus recolours the border with the DS focus ring colour: no second frame around the editor.
    await userEvent.click(canvas.getByRole('textbox', { name: 'Treść specification.md' }));
    await waitFor(() =>
      expect(getComputedStyle(surface).borderTopColor).toBe(tokenColor('border-focus-ring')),
    );
    await expect(getComputedStyle(surface).outlineStyle).toBe('none');
    // The editor has a line-number gutter and marks the current line.
    await expect(surface.querySelector('.cm-lineNumbers')).not.toBeNull();
    await expect(surface.querySelector('.cm-activeLine')).not.toBeNull();
    // Back to preview: the page surface returns.
    await invokeDocumentAction(canvas, userEvent, 'Pokaż podgląd');
    await waitFor(() => expect(canvasElement.querySelector('[data-document-source]')).toBeNull());
  },
};

export const FullPathFromHeaderOverflow: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    // No always-on path line: the full path is one explicit header overflow action away.
    await expect(canvasElement.querySelector('[data-document-path]')).toBeNull();
    await invokeDocumentAction(canvas, userEvent, 'Pokaż ścieżkę');
    const dialog = await within(document.body).findByRole('dialog', { name: 'Ścieżka dokumentu' });
    await expect(dialog.querySelector('[data-document-path]')).toHaveTextContent(
      'specification.md',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kopiuj ścieżkę' }));
    // Clipboard access depends on the browser permission: either outcome is announced.
    await expect(await within(dialog).findByRole('status')).toHaveTextContent(
      /Skopiowano|Nie udało się skopiować/,
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull());
  },
};

const frontmatterSource = [
  '---',
  'title: Ocena ryzyka',
  'tags: [admisja, ryzyko]',
  'owner:',
  '  name: Anna',
  '---',
  '# Treść dokumentu',
  '',
  'Pierwszy akapit.',
].join(String.fromCharCode(10));

export const FrontmatterPreviewAndRawEdit: Story = {
  render: () => <EditorFixture content={frontmatterSource} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    // Preview: the raw block is hidden; a collapsed, read-only Properties block stands in for it.
    const heading = await canvas.findByRole('heading', { name: 'Treść dokumentu' });
    await expect(canvasElement.textContent).not.toContain('---');
    // Source lines are counted from the file start: the heading is on line 7.
    await expect(heading).toHaveAttribute('data-source-line', '7');
    const toggle = canvas.getByRole('button', { name: /Właściwości/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(canvas.queryByText('Ocena ryzyka')).not.toBeVisible();
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(await canvas.findByText('Ocena ryzyka')).toBeVisible();
    await expect(canvas.getByText('admisja, ryzyko')).toBeVisible();
    await expect(canvas.getByText('{"name":"Anna"}')).toBeVisible();
    // Edit mode shows the unchanged source, frontmatter included.
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    const editor = await canvas.findByRole('textbox', { name: 'Treść specification.md' });
    await expect(editor).toHaveTextContent('title: Ocena ryzyka');
    await expect(editor).toHaveTextContent('---');
  },
};

export const InvalidFrontmatterRendersAsBefore: Story = {
  render: () => (
    <EditorFixture
      content={['---', 'a: [1, 2', '---', '# Zwykły nagłówek'].join(String.fromCharCode(10))}
    />
  ),
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('heading', { name: 'Zwykły nagłówek' })).toBeVisible();
    await expect(canvas.queryByRole('button', { name: /Właściwości/ })).toBeNull();
  },
};

export const HeaderActionsAndFocus: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    // One header carries identity and actions; the editor has no toolbar or path disclosure.
    await expect(canvasElement.querySelector('[role="toolbar"]')).toBeNull();
    await expect(canvas.queryByRole('button', { name: /^Ścieżka dokumentu/ })).toBeNull();
    await expect(canvas.queryByRole('button', { name: 'Zapisz' })).not.toBeInTheDocument();
    await invokeDocumentAction(canvas, userEvent, 'Edytuj dokument');
    // Save is present only while the draft differs.
    await expect(canvas.queryByRole('button', { name: 'Zapisz' })).not.toBeInTheDocument();
    const input = canvas.getByRole('textbox', { name: 'Treść specification.md' });
    await userEvent.type(input, 'dirty');
    await expect(canvas.getByRole('button', { name: 'Zapisz' })).toBeEnabled();
    await invokeDocumentAction(canvas, userEvent, 'Zapisz');
    await waitFor(() => expect(input).toHaveFocus());
    await expect(canvas.queryByRole('button', { name: 'Zapisz' })).not.toBeInTheDocument();
    await userEvent.type(input, 'discard');
    await invokeDocumentAction(canvas, userEvent, 'Cofnij zmiany');
    await userEvent.click(within(document.body).getByRole('button', { name: 'Odrzuć zmiany' }));
    await waitFor(() => expect(input).toHaveFocus());
  },
};
