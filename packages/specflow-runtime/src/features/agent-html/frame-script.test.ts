import { runInNewContext } from 'node:vm';
import { parseArtifactFrameMessage } from '@nevo/specflow-contracts/sessions';
import { expect, it, vi } from 'vitest';

import { ARTIFACT_FRAME_SCRIPT } from './frame-script';

/**
 * The script with only as much of a page as it touches: what it says and when it stops. Focus, links
 * and sizes are the browser's, and tested in one.
 */
function run({ opened = false } = {}) {
  const listeners = new Map<string, (event: object) => void>();
  const posted: unknown[] = [];
  const parent = { postMessage: (message: unknown) => posted.push(message) };
  const self = {};
  const root = { dataset: {} as Record<string, string>, style: {} };
  const write = vi.fn();
  const stop = vi.fn();
  class Element {}
  const body = {
    scrollHeight: 120,
    children: [{ getBoundingClientRect: () => ({ width: 80.5 }) }],
    style: {} as Record<string, unknown>,
  };
  let measure = (): void => undefined;
  const page: Record<string, unknown> & { innerHeight: number } = {
    innerHeight: 120,
    setTimeout: vi.fn(),
    self,
    top: opened ? self : parent,
    parent,
    stop,
    name: '{"theme":"dark","view":"inline"}',
    document: {
      documentElement: root,
      body,
      querySelector: () => null,
      write,
    },
    Element,
    HTMLElement: Element,
    HTMLDialogElement: Element,
    ResizeObserver: class {
      constructor(callback: () => void) {
        measure = callback;
      }
      observe = () => undefined;
    },
    addEventListener: (type: string, listener: (event: object) => void) =>
      listeners.set(type, listener),
    matchMedia: () => ({ matches: false }),
  };
  page.window = page;
  runInNewContext(ARTIFACT_FRAME_SCRIPT, page);

  return { listeners, posted, root, write, stop, body, page, measure: () => measure() };
}

it('says only what the application understands', () => {
  const said = (type: string, event: object) => {
    const { listeners, posted } = run();
    listeners.get(type)!(event);
    // Built in the realm of the script.
    const [message] = JSON.parse(JSON.stringify(posted)) as unknown[];
    expect(parseArtifactFrameMessage(message)).toEqual(message);

    return message;
  };

  expect(said('DOMContentLoaded', {})).toEqual({ type: 'size', height: 120, width: 81 });
  expect(said('error', { message: 'a'.repeat(1000) })).toEqual({
    type: 'error',
    reason: 'script',
    detail: 'a'.repeat(300),
  });
  expect(
    said('securitypolicyviolation', {
      effectiveDirective: 'script-src-elem',
      blockedURI: 'https://a.test/x.js',
    }),
  ).toEqual({ type: 'error', reason: 'blocked', detail: 'https://a.test/x.js' });
  expect(said('keydown', { key: 'Escape' })).toEqual({ type: 'escape' });
  // Neither stops the content: it caught the refused eval, and the notice only delays a size.
  expect(
    said('securitypolicyviolation', { effectiveDirective: 'script-src', blockedURI: 'eval' }),
  ).toBeUndefined();
  expect(said('error', { message: 'ResizeObserver loop limit exceeded' })).toBeUndefined();
  expect(run().root.dataset).toEqual({ theme: 'dark', view: 'inline' });
});

it('passes on what the person chose, and says when it is too long', () => {
  const { page, posted } = run();
  const { answer } = page.artifact as { answer: (text?: unknown) => void };
  answer('Do 24 godzin.');
  answer();
  answer('a'.repeat(3601));
  const said = JSON.parse(JSON.stringify(posted)) as unknown[];
  expect(said).toEqual([
    { type: 'answer', text: 'Do 24 godzin.' },
    { type: 'answer', text: '' },
    { type: 'error', reason: 'script', detail: 'artifact.answer takes at most 3600 characters' },
    { type: 'answer', text: '' },
  ]);
  expect(said.map(parseArtifactFrameMessage)).toEqual(said);
  // Content with such a name of its own still starts.
  expect(runInNewContext('const artifact = 1; artifact', page)).toBe(1);
});

it('stops growing with content that is as tall as its frame', () => {
  const { listeners, posted, body, page, measure } = run();
  listeners.get('DOMContentLoaded')!({});
  // As the application does: the frame gets the height the content says, and 100vh follows it.
  for (let step = 0; step < 20; step += 1) {
    page.innerHeight = (posted.at(-1) as { height: number }).height;
    body.scrollHeight = page.innerHeight + 8;
    measure();
  }

  expect((posted.at(-1) as { height: number }).height).toBeLessThan(160);

  body.scrollHeight += 200;
  measure();
  expect(posted.at(-1)).toMatchObject({ height: body.scrollHeight });
});

it('stops a page that is not in a frame before its content', () => {
  const { listeners, posted, write, stop } = run({ opened: true });
  expect(write).toHaveBeenCalledWith('<plaintext hidden>');
  expect(stop).toHaveBeenCalledOnce();
  expect([listeners.size, posted.length]).toEqual([0, 0]);
});
