import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { documentKeys, dropDocumentReads, openInEditor } from './queries';

it('does not keep the earlier text of a document an editor was still loading', async () => {
  const cache = new QueryClient();
  const queryKey = documentKeys.detail('sso', 'task');
  const answers: ((text: string) => void)[] = [];
  const queryFn = vi.fn(() => new Promise<string>((resolve) => answers.push(resolve)));
  const editor = new QueryObserver(cache, { queryKey, queryFn, meta: openInEditor });
  const close = editor.subscribe(() => undefined);
  expect(queryFn).toHaveBeenCalledTimes(1);

  dropDocumentReads(cache, 'sso');
  await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
  answers[0]?.('Old text.');
  answers[1]?.('New text.');

  await vi.waitFor(() => expect(cache.getQueryData(queryKey)).toBe('New text.'));
  close();
});
