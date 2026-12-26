// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import type { TaskListResponse } from '@nevo/specflow-contracts/tasks';
import type { SpecificationWorkspaceData } from '../read-model/model';
import { createFakeWorkspaceRuntime, WorkspaceProvider } from './WorkspaceContext';
import { OVERVIEW_TWO_COLUMN_MIN_WIDTH, WorkView } from './WorkView';

const emptyTaskList = {
  specId: 'UI-1234',
  groups: [],
  progress: { completed: 0, total: 0, cancelled: 0, ended: 0 },
  attention: [],
} as unknown as TaskListResponse;

/** Documents reads the archetype catalogue (type titles) through the app services and Query. */
function TestProviders({ children }: { readonly children: ReactNode }) {
  const [setup] = useState(() => ({
    query: createSpecFlowQueryClient(),
    services: createSpecFlowAppServices({
      // The Overview's Tasks read the Tasks page's list: an empty Specification's here.
      taskApi: {
        getTaskList: () => Promise.resolve(emptyTaskList),
        getTask: () => new Promise(() => undefined),
        getHistory: () => new Promise(() => undefined),
      },
    }),
  }));

  return (
    <QueryClientProvider client={setup.query}>
      <TestServicesRouterContext services={setup.services}>
        <UiModulesProvider modules={builtInUiModuleRegistry}>{children}</UiModulesProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

let contentWidth = 0;
let resizeCallbacks: ResizeObserverCallback[] = [];

beforeEach(() => {
  resizeCallbacks = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(callback);
      }
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        width: contentWidth,
        height: 0,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
      }) as DOMRect,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderWorkView(width: number, data = createSpecificationWorkspaceFixture('working')) {
  contentWidth = width;

  return render(
    <TestProviders>
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <WorkspaceProvider runtime={createFakeWorkspaceRuntime()}>
          <WorkView data={data} />
        </WorkspaceProvider>
      </LocalizationProvider>
    </TestProviders>,
  );
}

function resizeTo(width: number) {
  contentWidth = width;
  act(() => {
    for (const callback of resizeCallbacks) {
      callback([], {} as ResizeObserver);
    }
  });
}

function columns(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[data-overview-columns]')?.dataset.overviewColumns;
}

/** The region headings in DOM (reading and keyboard) order. */
function headingOrder(container: HTMLElement) {
  return [...container.querySelectorAll('h2, h3')]
    .map((heading) => heading.textContent ?? '')
    .filter((text) => /Requires attention|Sessions|Tasks|Specification documents/.test(text))
    .map((text) => text.replace(/\d.*$/, '').trim());
}

function withoutAttention(data: SpecificationWorkspaceData): SpecificationWorkspaceData {
  return {
    ...data,
    attentionItems: [],
    featureAttention: {
      tasks: { state: 'available', items: [] },
      sessions: { state: 'available', items: [] },
      git: { state: 'available', items: [] },
    },
  };
}

const mainOf = (container: HTMLElement) => container.querySelector('[data-overview-main]');
const secondaryOf = (container: HTMLElement) =>
  container.querySelector('[data-overview-column="secondary"]');

describe('Specification Overview columns', () => {
  it('splits into Main and Secondary from 1040 px and keeps two columns down to 1024 px', () => {
    expect(OVERVIEW_TWO_COLUMN_MIN_WIDTH).toBe(1040);

    const narrow = renderWorkView(1039);
    expect(columns(narrow.container)).toBe('1');
    cleanup();

    const { container } = renderWorkView(1040);
    expect(columns(container)).toBe('2');
    // Shrinking: two columns stay down to 1024 px, so a crossing never oscillates.
    resizeTo(1024);
    expect(columns(container)).toBe('2');
    resizeTo(1023);
    expect(columns(container)).toBe('1');
    resizeTo(1039);
    expect(columns(container)).toBe('1');
    resizeTo(1040);
    expect(columns(container)).toBe('2');
  });

  it('reads Main (Sessions, Tasks) before Secondary (Documents) in both arrangements', () => {
    const { container } = renderWorkView(1000);
    const order = ['Requires attention', 'Sessions', 'Tasks', 'Specification documents'];
    expect(headingOrder(container)).toEqual(order);

    resizeTo(1600);
    expect(headingOrder(container)).toEqual(order);
    expect(mainOf(container)?.querySelector('#resume-heading')).not.toBeNull();
    expect(mainOf(container)?.querySelector('#tasks-summary-heading')).not.toBeNull();
    const secondary = secondaryOf(container);
    expect(secondary?.querySelector('#documents-summary-heading')).not.toBeNull();
    expect(secondary?.querySelector('#resume-heading')).toBeNull();
    expect(secondary?.querySelector('#tasks-summary-heading')).toBeNull();
  });

  it('lets Sessions open Main when nothing requires attention', () => {
    const { container } = renderWorkView(
      1600,
      withoutAttention(createSpecificationWorkspaceFixture('working')),
    );

    expect(headingOrder(container)[0]).toBe('Sessions');
    // The first section drops its divider: it opens the column.
    expect(mainOf(container)?.className).toContain('[&>*:first-child]:border-t-0');
  });

  it('keeps Sessions in Main without a Session, with its empty state', () => {
    const data = createSpecificationWorkspaceFixture('no-git');
    const { container } = renderWorkView(1600, {
      ...data,
      resumeSession: undefined,
      sessions: [],
      sectionAvailability: { ...data.sectionAvailability, sessions: 'available' },
      startSession: { available: true },
    });

    expect(mainOf(container)?.querySelector('#resume-heading')).not.toBeNull();
    expect(screen.getByText('This specification has no sessions yet.')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'New session' })).not.toBeNull();
    expect(secondaryOf(container)?.querySelector('#documents-summary-heading')).not.toBeNull();
  });

  it('leaves Sessions out without a Session when the Sessions read does not answer', () => {
    const data = createSpecificationWorkspaceFixture('no-git');
    const { container } = renderWorkView(1600, {
      ...data,
      resumeSession: undefined,
      sessions: [],
      sectionAvailability: { ...data.sectionAvailability, sessions: 'forbidden' },
    });

    expect(container.querySelector('#resume-heading')).toBeNull();
    expect(secondaryOf(container)?.querySelector('#documents-summary-heading')).not.toBeNull();
  });

  it('moves the Main sections across the breakpoint without remounting them', () => {
    const { container } = renderWorkView(1600);
    const tasks = container.querySelector('#tasks-summary-heading');
    const sessions = container.querySelector('#resume-heading');
    expect(tasks).not.toBeNull();

    resizeTo(1000);
    expect(columns(container)).toBe('1');
    expect(container.querySelector('#tasks-summary-heading')).toBe(tasks);
    expect(container.querySelector('#resume-heading')).toBe(sessions);
  });

  it('stays one column at any width when Secondary has no section', () => {
    const data = createSpecificationWorkspaceFixture('no-git');
    const { container } = renderWorkView(2400, {
      ...data,
      resumeSession: undefined,
      sessions: [],
      sectionAvailability: { documents: 'unavailable', sessions: 'forbidden' },
    });

    // Secondary's sections render nothing here (no documents, no Git, no note, no key).
    expect(secondaryOf(container)?.textContent).toBe('');
    expect(columns(container)).toBe('1');
    expect(container.querySelector('#tasks-summary-heading')).not.toBeNull();
  });

  it('keeps Tasks in Main without Tasks, with its empty state', async () => {
    // An empty Specification with a Session and no Tasks: no attention, no preparation (a
    // Session owns the next step); Tasks keeps its place.
    const working = withoutAttention(createSpecificationWorkspaceFixture('working'));
    const { container } = render(
      <TestProviders>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <WorkspaceProvider runtime={createFakeWorkspaceRuntime()}>
            <WorkView
              data={{ ...working, isEmpty: true, taskOverview: { rows: [], compact: [] } }}
            />
          </WorkspaceProvider>
        </LocalizationProvider>
      </TestProviders>,
    );
    contentWidth = 2400;
    resizeTo(2400);

    expect(mainOf(container)?.querySelector('#tasks-summary-heading')).not.toBeNull();
    expect(await screen.findByText('No tasks yet')).not.toBeNull();
    expect(container.querySelector('#preparation-heading')).toBeNull();
    expect(columns(container)).toBe('2');
  });
});

describe('Specification Overview without Tasks', () => {
  /** An empty Specification as project mode reads it: Tasks available and empty, documents. */
  function emptySpecification(
    overrides: Partial<SpecificationWorkspaceData> = {},
  ): SpecificationWorkspaceData {
    const base = createSpecificationWorkspaceFixture('empty');
    const working = createSpecificationWorkspaceFixture('working');

    return {
      ...base,
      documents: working.documents,
      sectionAvailability: { tasks: 'available', documents: 'available', sessions: 'available' },
      startSession: { available: true },
      ...overrides,
    };
  }

  function renderEmpty(
    data: SpecificationWorkspaceData,
    openNewSession = vi.fn(),
    archived = false,
  ) {
    contentWidth = 1200;
    const view = render(
      <TestProviders>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <WorkspaceProvider runtime={createFakeWorkspaceRuntime({ openNewSession })}>
            <WorkView data={data} archived={archived} />
          </WorkspaceProvider>
        </LocalizationProvider>
      </TestProviders>,
    );

    return { ...view, openNewSession };
  }

  it('shows the description, the preparation block opening New Session and Documents', async () => {
    const { container, openNewSession } = renderEmpty(emptySpecification());

    expect(screen.getByText(/Utrzymać kontekst pracy/u)).not.toBeNull();
    expect(container.querySelector('#preparation-heading')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start session' }));
    expect(openNewSession).toHaveBeenCalledTimes(1);
    // Tasks, Sessions and Documents keep their places, each with its empty state where empty.
    expect(await screen.findByText('No tasks yet')).not.toBeNull();
    expect(screen.getByText('This specification has no sessions yet.')).not.toBeNull();
    // The preparation block's Start session is the only start: Sessions offers no second one.
    expect(screen.queryByRole('button', { name: 'New session' })).toBeNull();
    expect(headingOrder(container)).toEqual(['Sessions', 'Tasks', 'Specification documents']);
  });

  it.each([
    ['sessions_disabled', 'Sessions are turned off in this project.'],
    ['forbidden', "You don't have permission to start a session for this specification."],
  ])('explains the preparation path without a button when the start is %s', (reason, text) => {
    const { container } = renderEmpty(
      emptySpecification({ startSession: { available: false, reason } }),
    );

    expect(container.querySelector('#preparation-heading')).not.toBeNull();
    expect(screen.getByText(new RegExp(text.replace(/[.']/gu, '.'), 'u'))).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Start session' })).toBeNull();
  });

  it('shows the Sessions instead of the preparation block once a Session exists', () => {
    const working = createSpecificationWorkspaceFixture('working');
    const { container } = renderEmpty(
      emptySpecification({ resumeSession: working.resumeSession, sessions: working.sessions }),
    );

    expect(container.querySelector('#preparation-heading')).toBeNull();
    expect(container.querySelector('#resume-heading')).not.toBeNull();
  });

  it('prepares nothing in an archived Specification', () => {
    const { container } = renderEmpty(emptySpecification(), vi.fn(), true);

    expect(container.querySelector('#preparation-heading')).toBeNull();
  });

  it('keeps only identity in the full-width header and puts description in Main', () => {
    const working = createSpecificationWorkspaceFixture('working');
    const { container } = renderEmpty(working);

    const headerSpan = container.querySelector<HTMLElement>('.col-span-2');
    expect(headerSpan?.querySelector('[data-page-title]')).not.toBeNull();
    expect(headerSpan?.querySelector('[data-page-kind]')).not.toBeNull();
    expect(headerSpan?.textContent).not.toContain('Utrzymać kontekst pracy');

    const mainDescription = container.querySelector<HTMLElement>('.col-start-1');
    expect(mainDescription?.textContent).toContain('Utrzymać kontekst pracy');

    const secondary = container.querySelector<HTMLElement>('[data-overview-column="secondary"]');
    expect(secondary?.className).toContain('row-start-2');
  });
});
