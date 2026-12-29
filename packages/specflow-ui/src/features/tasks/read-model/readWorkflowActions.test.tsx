// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@nevo/ui';
import type { DocumentContent as DocumentRead } from '@nevo/specflow-contracts/documents';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { documentContentFixture } from '../../../../test-support/documents/fixtures';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { DocumentContent, taskDocumentScope } from '../../documents';
import { documentKeys } from '../../documents/read-model';
import { specificationKeys } from '../../specs/read-model';
import { fakeTaskAuthoringApi } from '../authoring/authoring.test-support';
import { taskKeys } from '../queries';
import { specificationActionsKey, useSpecificationActions } from './specificationActions';

const SPEC = 'sso';
const scope = taskDocumentScope(SPEC, 't-01');

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A result whose Confirm approves the draft t-01, as `digest` pins it. */
const awaiting = (digest: string) =>
  ({
    position: {
      kind: 'awaiting-confirmation',
      confirms: { approvesDrafts: ['t-01'], taskDecisions: [] },
      confirmsDigest: digest,
    },
    actions: {},
  }) as unknown as WorkflowActionProjection;

const taskMd = (content: string) =>
  documentContentFixture({ id: 'task', path: 'task.md', content, revision: content });

function Page({ reading }: { readonly reading: boolean }) {
  const digest = useSpecificationActions(SPEC).data?.position;

  return (
    <>
      <output data-testid="digest">
        {digest?.kind === 'awaiting-confirmation' ? digest.confirmsDigest : ''}
      </output>
      {reading ? <DocumentContent specId={scope} documentId="task" /> : null}
    </>
  );
}

/** The page after task.md was read as "Old text." 20 s ago, and the result as digest `a` if it was. */
function setup(reading: boolean, resultRead = true) {
  const cache = createSpecFlowQueryClient();
  const earlier = { updatedAt: Date.now() - 20_000 };
  if (resultRead) {
    cache.setQueryData(specificationActionsKey(SPEC), awaiting('a'), earlier);
  }

  cache.setQueryData(documentKeys.detail(scope, 'task'), taskMd('Old text.'), earlier);
  let answer: (document: DocumentRead) => void = () => undefined;
  const getDocument = vi.fn(() => new Promise<DocumentRead>((resolve) => (answer = resolve)));
  const specificationActions = vi.fn(() => Promise.resolve(awaiting('b')));
  const services = createSpecFlowAppServices({
    documentApi: { getDocument },
    taskAuthoringApi: fakeTaskAuthoringApi({ specificationActions }),
  });
  const page = (open: boolean) => (
    <QueryClientProvider client={cache}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <ThemeProvider>
            <Page reading={open} />
          </ThemeProvider>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
  const view = render(page(reading));

  return {
    cache,
    getDocument,
    specificationActions,
    open: () => view.rerender(page(true)),
    answer: (text: string) => act(() => answer(taskMd(text))),
    readAgain: () =>
      act(() => cache.invalidateQueries({ queryKey: specificationActionsKey(SPEC) })),
  };
}

const digestShown = (digest: string) =>
  waitFor(() => expect(screen.getByTestId('digest').textContent).toBe(digest));

describe('the text of the drafts a Confirm approves', () => {
  it('is read again when opened after what Confirm approves changed, never the copy before', async () => {
    const { open, answer, readAgain, getDocument } = setup(false);
    await readAgain();
    await digestShown('b');

    open();
    expect(screen.queryByText('Old text.')).toBeNull();
    await waitFor(() => expect(getDocument).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Old text.')).toBeNull();

    answer('New text.');
    expect(await screen.findByText('New text.')).toBeTruthy();
  });

  it('leaves an open document before Confirm carries the new digest', async () => {
    const { answer, readAgain, getDocument } = setup(true);
    expect(screen.getByText('Old text.')).toBeTruthy();
    const digestWithOldText = vi.fn();
    const seen = new MutationObserver(() => {
      if (screen.getByTestId('digest').textContent === 'b' && screen.queryByText('Old text.')) {
        digestWithOldText();
      }
    });
    seen.observe(document.body, { childList: true, subtree: true, characterData: true });

    await readAgain();
    await digestShown('b');
    expect(screen.queryByText('Old text.')).toBeNull();
    expect(getDocument).toHaveBeenCalledTimes(1);

    answer('New text.');
    expect(await screen.findByText('New text.')).toBeTruthy();
    seen.disconnect();
    expect(digestWithOldText).not.toHaveBeenCalled();
  });

  it('is read once more when the digest is the first one read on this visit', async () => {
    const { getDocument } = setup(true, false);
    await digestShown('b');

    expect(screen.queryByText('Old text.')).toBeNull();
    expect(getDocument).toHaveBeenCalledTimes(1);
  });

  it('stays while the digest is the same, and other documents stay in any case', async () => {
    const { cache, readAgain, specificationActions, open } = setup(false);
    const other = documentKeys.detail(taskDocumentScope(SPEC, 't-02'), 'task');
    const task = taskKeys.detail(SPEC, 't-01');
    const workspace = specificationKeys.detail(SPEC);
    for (const key of [other, task, workspace]) {
      cache.setQueryData(key, taskMd('Kept.'));
    }

    specificationActions.mockResolvedValueOnce(awaiting('a'));
    await readAgain();
    open();
    expect(screen.getByText('Old text.')).toBeTruthy();
    expect(cache.getQueryState(task)?.isInvalidated).toBe(false);

    await readAgain();
    expect(cache.getQueryData(other)).toBeDefined();
    // Which documents the Task has, and its title, are read again too.
    expect(cache.getQueryState(task)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(workspace)?.isInvalidated).toBe(true);
  });
});
