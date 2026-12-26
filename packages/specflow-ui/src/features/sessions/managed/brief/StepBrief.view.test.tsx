// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { RequestOrigin } from '@nevo/specflow-contracts/sessions';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { BriefDocument } from './StepBrief';
import { stepBriefSnapshot } from './stepBrief.stories-support';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows a foreign image of the hand-off as a link, never requesting it', () => {
  // jsdom has no ResizeObserver; the brief's scroll areas only need it to exist here.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
  const origin = stepBriefSnapshot().entries[0]!.origin as RequestOrigin;
  const { container } = render(
    <StoryLocalization>
      <BriefDocument
        text="# Brief"
        origin={{
          ...origin,
          handoff: {
            kind: 'transition',
            feedback: [
              '![Before](https://example.com/before.png)',
              '[![Badge](https://example.com/badge.svg)](https://ci.example.com/)',
            ].join('\n\n'),
          },
        }}
      />
    </StoryLocalization>,
  );

  expect(container.querySelector('img')).toBeNull();
  expect(
    screen.getAllByRole('link').map((link) => [link.textContent.trim(), link.getAttribute('href')]),
  ).toEqual([
    ['Before', 'https://example.com/before.png'],
    ['Badge', 'https://ci.example.com/'],
  ]);
});
