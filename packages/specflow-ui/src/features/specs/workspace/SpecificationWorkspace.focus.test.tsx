// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from '@nevo/ui';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import { SpecificationWorkspace } from './SpecificationWorkspace';

/** The Overview's content width, as its sentinel reports it; every other element is 1600 wide. */
let overviewWidth = 1600;
const observers: { callback: ResizeObserverCallback; elements: Element[] }[] = [];

beforeEach(() => {
  observers.length = 0;
  overviewWidth = 1600;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly entry: { callback: ResizeObserverCallback; elements: Element[] };
      constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, elements: [] };
        observers.push(this.entry);
      }
      observe = (element: Element) => void this.entry.elements.push(element);
      unobserve = () => undefined;
      disconnect = () => undefined;
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const width = this.hasAttribute('data-overview-sentinel') ? overviewWidth : 1600;

    return { width, height: 900, x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0 } as DOMRect;
  });
  // Elements count as rendered (focus restoration skips hidden ones); frames run on a macrotask.
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
    () => [{}] as unknown as DOMRectList,
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The Overview's width changes (the Secondary opened or closed beside it). */
function resizeOverview(width: number) {
  overviewWidth = width;
  act(() => {
    for (const { callback, elements } of observers) {
      if (elements.some((element) => element.hasAttribute('data-overview-sentinel'))) {
        callback([], {} as ResizeObserver);
      }
    }
  });
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });

/** The working fixture; `extraDocuments` more documents push Documents past "Show all". */
function Workspace({ extraDocuments = 0 }: { readonly extraDocuments?: number }) {
  const fixture = createSpecificationWorkspaceFixture('working', 'SPEC-1');
  const data = {
    ...fixture,
    documents: [
      ...fixture.documents,
      ...Array.from({ length: extraDocuments }, (_, index) => ({
        id: `extra-${index + 1}`,
        title: `Extra ${index + 1}`,
        kind: 'note',
      })),
    ],
    activityEvents: [],
  };

  return (
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={createSpecFlowAppServices({})}>
        <UiModulesProvider modules={builtInUiModuleRegistry}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <AppShell navigation={<div>Navigation</div>}>
              <SpecificationWorkspace specId="SPEC-1" data={data} />
            </AppShell>
          </LocalizationProvider>
        </UiModulesProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

function columns(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[data-overview-columns]')?.dataset.overviewColumns;
}

function documentRow(container: HTMLElement) {
  const context = container.querySelector<HTMLElement>('[data-overview-column="secondary"]');
  expect(context).not.toBeNull();

  return within(context!).getByRole('button', { name: /^Specyfikacja/u });
}

describe('Specification Overview focus across the column change', () => {
  it('returns focus to the document row that opened the preview after both crossings', async () => {
    const { container } = render(<Workspace />);
    expect(columns(container)).toBe('2');
    const opener = documentRow(container);
    opener.focus();
    fireEvent.click(opener);
    await settle();

    // The preview narrows the Overview to one column: Secondary moves without remounting.
    resizeOverview(1000);
    expect(columns(container)).toBe('1');
    expect(opener.isConnected).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /Close secondary content/i }));
    // Closed: two columns again; focus returns to the row that opened the preview.
    resizeOverview(1600);
    await settle();

    expect(columns(container)).toBe('2');
    expect(document.activeElement).toBe(documentRow(container));
  });

  it('keeps focus on a Secondary row while the arrangement changes', () => {
    const { container } = render(<Workspace />);
    documentRow(container).focus();

    resizeOverview(1000);

    expect(columns(container)).toBe('1');
    const row = screen.getByRole('button', { name: /^Specyfikacja/u });
    expect(row.closest('[data-focus-key]')?.getAttribute('data-focus-key')).toBe('document:spec');
    expect(document.activeElement).toBe(row);
  });

  it('keeps the expanded Documents list and focus on a row past the first eight', async () => {
    const { container } = render(<Workspace extraDocuments={5} />);
    const context = () =>
      within(container.querySelector<HTMLElement>('[data-overview-column="secondary"]')!);
    fireEvent.click(context().getByRole('button', { name: 'Show all (10)' }));
    const tenth = () => screen.getByRole('button', { name: /^Extra 5/u });
    const opener = tenth();
    opener.focus();
    fireEvent.click(opener);
    await settle();

    resizeOverview(1000);
    expect(columns(container)).toBe('1');
    // Still expanded in one column: the same tenth row, not remounted.
    expect(tenth()).toBe(opener);

    fireEvent.click(screen.getByRole('button', { name: /Close secondary content/i }));
    resizeOverview(1600);
    await settle();

    expect(columns(container)).toBe('2');
    expect(context().getByRole('button', { name: 'Show less' })).not.toBeNull();
    expect(document.activeElement).toBe(tenth());
  });

  it('does not pull focus back after the user left the row', async () => {
    const { container } = render(<Workspace />);
    documentRow(container).blur(); // the user clicked empty space: focus went to the body
    await act(() => Promise.resolve());

    resizeOverview(1000);

    expect(document.activeElement).toBe(document.body);
  });

  it('leaves focus where it is after a pointer press inside the Overview', () => {
    const { container } = render(<Workspace />);
    const row = documentRow(container);
    row.focus();
    fireEvent.pointerDown(container.querySelector('[data-overview-columns]')!);

    resizeOverview(1000);

    // Secondary moved without remounting: the focused row is still the same element.
    expect(document.activeElement).toBe(row);
  });
});
