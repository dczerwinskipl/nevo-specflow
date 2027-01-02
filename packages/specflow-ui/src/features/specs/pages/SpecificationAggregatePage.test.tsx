import { QueryClientProvider } from '@tanstack/react-query';
import { HttpClientError } from '@nevo/http-client';
import { AppShell } from '@nevo/ui';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { appI18n, LocalizationProvider } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import { specificationKeys } from '../read-model/queries';
import { SpecificationAggregatePage } from './SpecificationAggregatePage';

describe('Specification aggregate resource boundary', () => {
  beforeEach(async () => {
    await appI18n.changeLanguage('pl');
  });

  it.each([
    { status: 401, title: 'Coś poszło nie tak' },
    { status: 403, title: 'Brak dostępu' },
    { status: 404, title: 'Nie znaleziono specyfikacji' },
  ])('blocks retained Workspace data after HTTP $status', ({ status, title }) => {
    const specId = 'restricted';
    const client = createSpecFlowQueryClient();
    const key = specificationKeys.detail(specId);
    const cached = createSpecificationWorkspaceFixture('working', specId);
    client.setQueryData(key, cached);
    const query = client.getQueryCache().find({ queryKey: key, exact: true });
    if (!query) {
      throw new Error('Expected cached Workspace query');
    }

    query.setState({
      status: 'error',
      error: new HttpClientError('Resource access changed', {
        kind: 'http',
        status,
        data: status === 404 ? { error: 'specification_not_found' } : undefined,
      }),
      fetchStatus: 'idle',
      errorUpdateCount: 1,
    });

    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={createSpecFlowAppServices()}>
          <LocalizationProvider>
            <AppShell navigation={<div>Nav</div>}>
              <SpecificationAggregatePage specId={specId} title="Documents" section="documents">
                {(data) => <span>Private content: {data.title}</span>}
              </SpecificationAggregatePage>
            </AppShell>
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );

    expect(html).toContain(title);
    expect(html).not.toContain('Private content');
    expect(html).not.toContain(cached.title);
  });

  it.each([
    {
      code: undefined,
      title: 'Wyświetlane są wcześniej pobrane dane',
      says: 'mogą być nieaktualne.',
    },
    {
      code: 'SPEC_WORKSPACE_UNAVAILABLE',
      title: 'Brak folderu worktree',
      says: 'nowy worktree go nie zastąpi. Widać starsze dane.',
    },
    {
      code: 'PROJECT_HOME_MISMATCH',
      title: 'Repozytorium Git zostało podmienione',
      says: 'uruchom SpecFlow ponownie. Widać starsze dane.',
    },
  ])(
    'labels a retained snapshot as stale after success followed by HTTP 503 $code',
    ({ code, title, says }) => {
      const specId = 'temporary';
      const client = createSpecFlowQueryClient();
      const key = specificationKeys.detail(specId);
      const cached = createSpecificationWorkspaceFixture('working', specId);
      client.setQueryData(key, cached);
      const query = client.getQueryCache().find({ queryKey: key, exact: true });
      if (!query) {
        throw new Error('Expected cached Workspace query');
      }

      // TanStack Query keeps the previous success while a later refresh fails.
      query.setState({
        status: 'error',
        error: new HttpClientError('Temporarily unavailable', {
          kind: 'http',
          status: 503,
          data: { error: 'specification_source_unavailable', ...(code ? { code } : {}) },
        }),
        fetchStatus: 'idle',
        errorUpdateCount: 1,
      });

      const html = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <TestServicesRouterContext services={createSpecFlowAppServices()}>
            <LocalizationProvider>
              <AppShell navigation={<div>Nav</div>}>
                <SpecificationAggregatePage specId={specId} title="Documents" section="documents">
                  {(data) => <span>Retained content: {data.title}</span>}
                </SpecificationAggregatePage>
              </AppShell>
            </LocalizationProvider>
          </TestServicesRouterContext>
        </QueryClientProvider>,
      );

      expect(html).toContain('Retained content:');
      expect(html).toContain(title);
      expect(html).toContain(says);
      expect(html).toContain('Spróbuj ponownie');
      expect(html).toContain('role="status"');
    },
  );

  it('does not show stale-data warnings on a successful aggregate read', () => {
    const specId = 'fresh';
    const client = createSpecFlowQueryClient();
    client.setQueryData(
      specificationKeys.detail(specId),
      createSpecificationWorkspaceFixture('working', specId),
    );

    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={createSpecFlowAppServices()}>
          <LocalizationProvider>
            <AppShell navigation={<div>Nav</div>}>
              <SpecificationAggregatePage specId={specId} title="Documents" section="documents">
                {(data) => <span>Fresh content: {data.title}</span>}
              </SpecificationAggregatePage>
            </AppShell>
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );

    expect(html).toContain('Fresh content:');
    expect(html).not.toContain('Wyświetlane są wcześniej pobrane dane');
  });

  function renderPage(
    client: ReturnType<typeof createSpecFlowQueryClient>,
    specId: string,
    layout: { readonly fills?: boolean } = {},
  ) {
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={createSpecFlowAppServices()}>
          <LocalizationProvider>
            <AppShell navigation={<div>Nav</div>}>
              <SpecificationAggregatePage
                specId={specId}
                title="Documents"
                section="documents"
                {...layout}
              >
                {(data) => <span>Content: {data.title}</span>}
              </SpecificationAggregatePage>
            </AppShell>
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );
  }

  it('has one column of text, and the whole width only for a page that asks for it', () => {
    const client = createSpecFlowQueryClient();
    client.setQueryData(
      specificationKeys.detail('wide'),
      createSpecificationWorkspaceFixture('working', 'wide'),
    );

    const page = renderPage(client, 'wide');
    expect(page).toContain('w-content-xwide max-w-full');
    const filled = renderPage(client, 'wide', { fills: true });
    expect(filled).not.toContain('w-content-xwide');
  });

  it('says a source the Runtime could not read (503) is transient, with Retry, never "not on this server"', () => {
    const specId = 'no-source';
    const client = createSpecFlowQueryClient();
    const key = specificationKeys.detail(specId);
    const query = client.getQueryCache().build(client, { queryKey: key });
    query.setState({
      status: 'error',
      error: new HttpClientError('unavailable', {
        kind: 'http',
        status: 503,
        data: { error: 'specification_source_unavailable' },
      }),
      fetchStatus: 'idle',
      errorUpdateCount: 1,
    });
    const html = renderPage(client, specId);
    expect(html).toContain('Nie można tego teraz odczytać');
    expect(html).toContain('Spróbuj ponownie');
    expect(html).not.toContain('Niedostępne na tym serwerze');
  });

  it('says a section the Runtime could not read because it is busy (source_busy) is busy', () => {
    const specId = 'busy';
    const client = createSpecFlowQueryClient();
    client.setQueryData(specificationKeys.detail(specId), {
      ...createSpecificationWorkspaceFixture('working', specId),
      sectionAvailability: { documents: 'unavailable' },
      sectionUnavailableReason: { documents: 'source_busy' },
    });
    const html = renderPage(client, specId);
    expect(html).toContain('SpecFlow jest zajęty');
    expect(html).toContain('uruchom SpecFlow ponownie');
  });

  it('shows "not available in this Runtime" for a section the Runtime does not implement', () => {
    const specId = 'not-implemented';
    const client = createSpecFlowQueryClient();
    client.setQueryData(specificationKeys.detail(specId), {
      ...createSpecificationWorkspaceFixture('working', specId),
      sectionAvailability: { documents: 'unavailable' },
      sectionUnavailableReason: { documents: 'not_implemented' },
    });
    const html = renderPage(client, specId);
    expect(html).toContain('Niedostępne na tym serwerze');
    expect(html).not.toContain('Content:');
  });

  function renderRepository(client: ReturnType<typeof createSpecFlowQueryClient>, specId: string) {
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={createSpecFlowAppServices()}>
          <LocalizationProvider>
            <AppShell navigation={<div>Nav</div>}>
              <SpecificationAggregatePage
                specId={specId}
                title="Repository"
                section="repository"
                sectionGate={false}
              >
                {(data) => <span>Repository content: {data.title}</span>}
              </SpecificationAggregatePage>
            </AppShell>
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );
  }

  it('without the section gate, renders a section the Runtime does not project', () => {
    const specId = 'engine-repository';
    const client = createSpecFlowQueryClient();
    client.setQueryData(specificationKeys.detail(specId), {
      ...createSpecificationWorkspaceFixture('working', specId),
      sectionAvailability: { repository: 'unavailable' },
      sectionUnavailableReason: { repository: 'not_implemented' },
    });
    const html = renderRepository(client, specId);
    expect(html).toContain('Repository content:');
    expect(html).not.toContain('Niedostępne na tym serwerze');
  });

  it('without the section gate, still says a failed cold read and offers Retry', () => {
    const specId = 'engine-repository-cold';
    const client = createSpecFlowQueryClient();
    const query = client
      .getQueryCache()
      .build(client, { queryKey: specificationKeys.detail(specId) });
    query.setState({
      status: 'error',
      error: new HttpClientError('unavailable', {
        kind: 'http',
        status: 503,
        data: { error: 'specification_source_unavailable' },
      }),
      fetchStatus: 'idle',
      errorUpdateCount: 1,
    });
    const html = renderRepository(client, specId);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Spróbuj ponownie');
    expect(html).not.toContain('Repository content:');
  });
});
