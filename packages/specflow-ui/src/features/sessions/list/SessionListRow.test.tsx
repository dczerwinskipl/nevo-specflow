// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { InformationList } from '@nevo/ui';
import type { SessionListItem } from '@nevo/specflow-contracts/sessions';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { SessionListRow } from './SessionListRow';
import { SpecificationSessionsList } from './SpecificationSessionsList';
import type { SpecificationSessionListState } from './useSpecificationSessionList';
import { ViewPageTitle } from '../../../app/navigation/ApplicationLocation';

afterEach(() => {
  cleanup();
});

const baseItem: SessionListItem = {
  sessionId: 'sess-1',
  title: 'Review the breakdown',
  providerId: 'claude',
  providerTitle: 'Claude Code',
  modelId: 'claude-sonnet-4-5',
  modelTitle: 'Sonnet 5.5',
  effort: 'medium',
  readiness: 'ready',
  createdAt: new Date(Date.now() - 3600_000).toISOString(),
  updatedAt: new Date(Date.now() - 600_000).toISOString(),
  lastActivityAt: new Date(Date.now() - 600_000).toISOString(),
  association: {
    kind: 'specification',
    specId: 'spec-1',
    taskIds: ['task-1', 'task-2', 'task-3'],
  },
};

describe('SessionListRow (#287)', () => {
  it('assigns explicit column roles without duplicating sr-only DOM nodes and omits Ready status', () => {
    const { container } = render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <InformationList>
          <SessionListRow item={baseItem} onOpen={() => undefined} />
        </InformationList>
      </LocalizationProvider>,
    );

    const secondary = container.querySelector('[data-spec-secondary="true"]');
    expect(secondary?.getAttribute('data-facts-layout')).toBe('columns');
    const facts = container.querySelectorAll('[data-inline-fact]');
    expect(facts).toHaveLength(3);
    // Explicit column slot classes for subline, secondary, and trailing
    expect(facts[0]?.className).toContain('col-start-1');
    expect(facts[1]?.className).toContain('col-start-2');
    expect(facts[2]?.className).toContain('col-start-4');
    // Single sr-only node per accessible fact
    expect(screen.getAllByText('Associated with 3 tasks')).toHaveLength(1);
    expect(screen.getAllByText('Claude Code, model Sonnet 5.5 · medium')).toHaveLength(1);
    // Ready readiness intentionally renders no status line
    expect(container.querySelector('[data-inline-status]')).toBeNull();
  });

  it('uses inline layout on Task screens and renders Active status when busy', () => {
    const { container } = render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <InformationList>
          <SessionListRow
            item={{ ...baseItem, readiness: 'busy' }}
            ownTaskId="task-1"
            onOpen={() => undefined}
          />
        </InformationList>
      </LocalizationProvider>,
    );

    const secondary = container.querySelector('[data-spec-secondary="true"]');
    expect(secondary?.getAttribute('data-facts-layout')).toBe('inline');
    expect(container.querySelector('[data-inline-status]')).not.toBeNull();
    expect(screen.getByText('Active')).not.toBeNull();
  });
});

describe('SpecificationSessionsList header integration (#287)', () => {
  it('omits the toolbar New session button when the header owns it and restores focus to a visually hidden mobile heading', async () => {
    function Harness() {
      const [hasMore, setHasMore] = useState(true);
      const state: SpecificationSessionListState = {
        status: 'ready',
        rows: [baseItem],
        hasMore,
        loadingMore: false,
        loadMoreFailed: false,
        noneInScanned: false,
        loadMore: () => {
          setHasMore(false);

          return Promise.resolve({ arrived: 0, ended: true, failed: false });
        },
      };

      return (
        <div>
          <ViewPageTitle className="sr-only md:not-sr-only md:mb-6">Sessions</ViewPageTitle>
          <SpecificationSessionsList
            state={state}
            collection="current"
            hideToolbarNewSession
            onCollectionChange={() => undefined}
            onNewSession={() => undefined}
            onOpenSession={() => undefined}
          />
        </div>
      );
    }

    const { container } = render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <Harness />
      </LocalizationProvider>,
    );

    expect(screen.queryByRole('button', { name: 'New session' })).toBeNull();

    const heading = container.querySelector<HTMLElement>('[data-page-title]')!;
    // Programmatically focusable for focus restoration, but excluded from Tab order
    expect(heading.getAttribute('tabindex')).toBe('-1');

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
  });
});
