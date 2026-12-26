// @vitest-environment jsdom
import { EditorView } from '@codemirror/view';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useTranslation } from 'react-i18next';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@nevo/ui';
import type { DocumentContent } from '@nevo/specflow-contracts/documents';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { documentContentFixture } from '../../../../test-support/documents/fixtures';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { documentKeys } from '../read-model/queries';
import { DocumentTabsProvider } from '../tabs/DocumentTabsProvider';
import { DocumentDraftProvider } from './DocumentDraftProvider';
import { DocumentEditor } from './DocumentEditor';
import { useDocumentEditor } from './DocumentEditorProvider';
import { createDocumentDraftStore } from './documentDraftStore';
import { documentHeaderModel } from './documentHeaderModel';

beforeEach(() => {
  stubLayoutApis();
  vi.stubGlobal('IntersectionObserver', ResizeObserver);
  // jsdom measures no text.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** TanStack Query tells its readers of a new version in a later task. */
const settled = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));

/** The document `path` open in its editor; by default one that cannot be edited here. */
function open(path: string, { editable = false }: { editable?: boolean } = {}) {
  const query = createSpecFlowQueryClient();
  const store = createDocumentDraftStore();
  const write = (content: string, more: Partial<DocumentContent> = {}) =>
    query.setQueryData(
      documentKeys.detail('spec', 'doc'),
      documentContentFixture({
        id: 'doc',
        path,
        content,
        revision: content,
        editable,
        ...more,
      }),
    );
  write('First');
  let actions: ReturnType<typeof documentHeaderModel>['actions'] = [];
  function Panel() {
    const session = useDocumentEditor();
    const { t } = useTranslation();
    ({ actions } = documentHeaderModel(session, t));

    return session ? <DocumentEditor /> : null;
  }

  const view = (shown: boolean) => (
    <ThemeProvider>
      <QueryClientProvider client={query}>
        <TestServicesRouterContext services={createSpecFlowAppServices()}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <DocumentDraftProvider store={store}>
              {shown && (
                <DocumentTabsProvider specId="spec" documentId="doc">
                  <Panel />
                </DocumentTabsProvider>
              )}
            </DocumentDraftProvider>
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>
    </ThemeProvider>
  );
  const { container, rerender } = render(view(true));

  return {
    store,
    write: (...change: Parameters<typeof write>) => act(() => void write(...change)),
    press: (id: string) => act(() => void actions.find((action) => action.id === id)!.onPress()),
    /** Leaves the Documents screen (its session unmounts) and comes back later. */
    show: (shown: boolean) => rerender(view(shown)),
    source: () => container.querySelector('.cm-content')?.textContent,
    preview: () => container.querySelector('[data-document-preview]')?.textContent,
    editor: () => EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!)!,
  };
}

it('shows the source of HTML as the document is now, also after it was shown before', async () => {
  const { press, write, source } = open('visit.html');
  press('document-source');
  await waitFor(() => expect(source()).toBe('First'));
  press('document-source');
  await waitFor(() => expect(source()).toBeUndefined());
  write('Second');
  press('document-source');
  await waitFor(() => expect(source()).toBe('Second'));
});

it('shows other text that cannot be edited as it is now', async () => {
  const { show, write, source } = open('replay.json');
  await waitFor(() => expect(source()).toBe('First'));
  show(false);
  write('Second');
  show(true);
  await waitFor(() => expect(source()).toBe('Second'));
});

it('keeps unsaved text on screen when its file can no longer be edited', async () => {
  const { store, write, source } = open('notes.txt');
  act(() =>
    store.set('spec', 'doc', {
      content: 'Mine',
      baseline: 'First',
      revision: 'First',
      editing: true,
    }),
  );
  write('Second');
  await waitFor(() => expect(source()).toBe('Mine'));
});

it('shows the new version in the preview after Edit was opened and left without a change', async () => {
  const { store, press, write, source, preview } = open('notes.md', { editable: true });
  press('document-edit');
  await waitFor(() => expect(source()).toBe('First'));
  press('document-preview');
  await waitFor(() => expect(preview()).toContain('First'));

  write('Second');

  await waitFor(() => expect(preview()).toContain('Second'));
  expect(preview()).not.toContain('First');
  expect(store.get('spec', 'doc')).toMatchObject({
    content: 'Second',
    baseline: 'Second',
    revision: 'Second',
    editing: false,
  });
});

it('never changes the text of an open editor, and shows the new version on Preview', async () => {
  const { store, press, write, source, preview } = open('notes.md', { editable: true });
  press('document-edit');
  await waitFor(() => expect(source()).toBe('First'));
  act(() => store.patch('spec', 'doc', { content: 'Typed' }, () => store.get('spec', 'doc')!));
  act(() => store.patch('spec', 'doc', { content: 'First' }, () => store.get('spec', 'doc')!));

  write('Second');
  await settled();
  expect(source()).toBe('First');
  expect(store.get('spec', 'doc')).toMatchObject({ baseline: 'First', revision: 'First' });

  press('document-preview');
  await waitFor(() => expect(preview()).toContain('Second'));
  press('document-edit');
  await waitFor(() => expect(source()).toBe('Second'));
});

it('shows the new version when the open editor gives way to the read-only preview', async () => {
  const { press, write, source, preview } = open('notes.md', { editable: true });
  press('document-edit');
  await waitFor(() => expect(source()).toBe('First'));
  write('Second', { editable: false });
  await waitFor(() => expect(preview()).toContain('Second'));
});

it.each([
  ['in the preview', ['document-preview', 'read']],
  ['while editing', ['read', 'document-preview']],
])(
  'opens Edit on a shorter version that arrived %s, with the caret at the end before',
  async (_when, steps) => {
    const { press, write, source, preview, editor } = open('notes.md', { editable: true });
    write('One\r\nTwo\r\nThree\r\nFour');
    await waitFor(() => expect(preview()).toContain('Four'));
    press('document-edit');
    await waitFor(() => expect(source()).toBe('OneTwoThreeFour'));
    act(() => editor().dispatch({ selection: { anchor: editor().state.doc.length } }));

    for (const step of steps) {
      if (step === 'read') {
        write('One\r\nTwo\r\nSix');
        await settled();
      } else {
        press(step);
      }
    }

    await waitFor(() => expect(preview()).toContain('Six'));
    press('document-edit');
    await waitFor(() => expect(source()).toBe('OneTwoSix'));
  },
);

it('shows a version that arrived while the document was not on screen', async () => {
  const { show, press, write, preview } = open('notes.md', { editable: true });
  press('document-edit');
  press('document-preview');
  show(false);
  write('Second');
  show(true);
  await waitFor(() => expect(preview()).toContain('Second'));
});
