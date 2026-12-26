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
              <DocumentTabsProvider specId="spec" documentId="doc">
                {shown && <Panel />}
              </DocumentTabsProvider>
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
    /** Leaves the document for another place and comes back later. */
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

it('takes the new version while editing without a change, and keeps the mode and the caret', async () => {
  const { store, press, write, source, preview, editor } = open('notes.md', { editable: true });
  write('One\nTwo\nThree');
  await waitFor(() => expect(preview()).toContain('Three'));
  press('document-edit');
  await waitFor(() => expect(source()).toBe('OneTwoThree'));
  const before = editor();
  act(() => before.dispatch({ selection: { anchor: 'One\nTwo\nTh'.length } }));

  write('One\nAdded\nTwo\nThree');

  await waitFor(() => expect(source()).toBe('OneAddedTwoThree'));
  expect(editor()).toBe(before);
  expect(before.state.selection.main.head).toBe('One\nAdded\nTwo\nTh'.length);
  expect(store.get('spec', 'doc')).toMatchObject({
    baseline: 'One\nAdded\nTwo\nThree',
    revision: 'One\nAdded\nTwo\nThree',
    editing: true,
  });
});

it('shows a version that arrived while the document was not on screen', async () => {
  const { show, press, write, preview } = open('notes.md', { editable: true });
  press('document-edit');
  press('document-preview');
  show(false);
  write('Second');
  show(true);
  await waitFor(() => expect(preview()).toContain('Second'));
});
