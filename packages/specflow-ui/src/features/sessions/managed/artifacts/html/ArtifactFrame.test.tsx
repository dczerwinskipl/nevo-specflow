// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@nevo/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSpecFlowI18n, LocalizationProvider } from '../../../../../i18n';
import type { SessionArtifactsApi } from '../api';
import { SessionArtifactsProvider } from '../sessionArtifacts';
import { ArtifactFrame } from './ArtifactFrame';

const api = { contentUrl: () => 'about:blank' } as unknown as SessionArtifactsApi;

function startFrame() {
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <SessionArtifactsProvider sessionId="session" owner="owner" api={api} ready={false}>
            <ArtifactFrame
              shown={{ artifactId: 'artifact', version: 1, title: 'Picker' }}
              view="inline"
              theme="light"
            />
          </SessionArtifactsProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </LocalizationProvider>,
  );

  return screen.getByTitle<HTMLIFrameElement>('Picker');
}

let inView: (isIntersecting: boolean) => void;

beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(changed: (entries: { isIntersecting: boolean }[]) => void) {
        inView = (isIntersecting) => changed([{ isIntersecting }]);
      }
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps content that reported itself in the same paint as its load', () => {
  const frame = startFrame();
  inView(true);
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      origin: 'null',
      data: { type: 'size', height: 120, width: 300 },
    }),
  );
  void fireEvent.load(frame);
  act(() => void vi.advanceTimersByTime(30_000));

  expect(screen.getByTitle('Picker')).toBe(frame);
});

it('gives up on a page that is in view and stays silent, not on one that waits outside', () => {
  const frame = startFrame();
  void fireEvent.load(frame);
  act(() => void vi.advanceTimersByTime(30_000));
  expect(screen.getByTitle('Picker')).toBe(frame);

  inView(true);
  act(() => void vi.advanceTimersByTime(2_000));

  expect(screen.queryByTitle('Picker')).toBeNull();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
});
