// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import type { SessionFeed } from '../feed';
import { revealArtifact } from './artifactBlock';

const target = { artifactId: 'a', version: 1 };
const entry = (reference: string) => ({ kind: 'answer', text: { text: `![T](${reference})` } });

/** A conversation of pages, oldest first, of which the last is loaded; a loaded one is rendered. */
function conversation(pages: readonly string[]) {
  let first = pages.length - 1;
  const render = () => {
    document.body.innerHTML = pages
      .slice(first)
      .map((page) => `<div tabindex="-1" data-artifact-block="${page}"></div>`)
      .join('');
  };

  render();
  const older = vi.fn(() => {
    first -= 1;
    render();

    return Promise.resolve();
  });
  const feed = {
    getSnapshot: () => ({
      snapshot: { entries: pages.slice(first).map(entry), history: { hasOlder: first > 0 } },
    }),
    older,
  } as unknown as SessionFeed;

  return { feed, older };
}

const scrollIntoView = vi.fn();

beforeEach(() => {
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});

it('reads the history back to the answer and takes the reader there', async () => {
  const { feed, older } = conversation(['artifact:a@1', 'artifact:a@12', 'artifact:b@1']);

  await expect(revealArtifact(feed, target)).resolves.toBe('shown');
  expect(older).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(document.querySelector('[data-artifact-block]'));
  expect(scrollIntoView).toHaveBeenCalledOnce();
});

it('says that no answer shows the version once the history ends', async () => {
  const { feed } = conversation(['artifact:a@2', 'artifact:b@1']);

  await expect(revealArtifact(feed, target)).resolves.toBe('missing');
  expect(scrollIntoView).not.toHaveBeenCalled();
});

it('leaves the person where they are once they act before it is found', async () => {
  const { feed, older } = conversation(['artifact:a@1', 'artifact:b@1', 'artifact:c@1']);
  older.mockImplementationOnce(() => {
    window.dispatchEvent(new Event('wheel'));

    return Promise.resolve();
  });

  await expect(revealArtifact(feed, target)).resolves.toBe('dropped');
  expect(older).toHaveBeenCalledOnce();
  expect(scrollIntoView).not.toHaveBeenCalled();
});
