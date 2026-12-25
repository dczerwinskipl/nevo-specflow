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
  runInNewContext(ARTIFACT_FRAME_SCRIPT, {
    self,
    top: opened ? self : parent,
    parent,
    stop,
    name: '{"theme":"dark","view":"inline"}',
    document: {
      documentElement: root,
      body: { scrollHeight: 120, children: [{ getBoundingClientRect: () => ({ width: 80.5 }) }] },
      querySelector: () => null,
      write,
    },
    Element,
    HTMLElement: Element,
    HTMLDialogElement: Element,
    ResizeObserver: class {
      observe = () => undefined;
    },
    addEventListener: (type: string, listener: (event: object) => void) =>
      listeners.set(type, listener),
    matchMedia: () => ({ matches: false }),
  });

  return { listeners, posted, root, write, stop };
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
  expect(run().root.dataset).toEqual({ theme: 'dark', view: 'inline' });
});

it('stops a page that is not in a frame before its content', () => {
  const { listeners, posted, write, stop } = run({ opened: true });
  expect(write).toHaveBeenCalledWith('<plaintext hidden>');
  expect(stop).toHaveBeenCalledOnce();
  expect([listeners.size, posted.length]).toEqual([0, 0]);
});
