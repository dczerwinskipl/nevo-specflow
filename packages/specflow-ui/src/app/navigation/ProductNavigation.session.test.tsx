// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import type { SessionAssociationRead } from '@nevo/specflow-contracts/sessions';
import { createWorkspaceIntegrationApi } from '../../../test-support/specs/workspace/api';
import { ApiError } from '../../api';
import { createAuthStore } from '../../auth/store';
import { createSpecFlowAppServices } from '../../services';
import { bindAuthQueryCache } from '../AuthQueryCacheBoundary';
import { createSpecFlowRouter } from '../router';
import { openSpecificationStore } from './specification-context/openSpecificationStore';
import { installWorkspaceWidth } from '../../test-support/workspaceWidth.test-support';

// The Session screen is not what these tests are about: only the navigator beside it.
vi.mock('../../features/sessions/managed/ManagedSession', () => ({
  ManagedSession: ({ sessionId }: { sessionId: string }) => <p>Session {sessionId}</p>,
}));

let detach: () => void = () => undefined;
/** The Runtime refuses every association from now on. */
let refuse = false;
beforeEach(() => {
  // The wide shell: the navigator is the persistent side navigation.
  installWorkspaceWidth(1400);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => false,
    onchange: null,
  }));
});
afterEach(() => {
  cleanup();
  detach();
  refuse = false;
  openSpecificationStore.set(undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const local: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'local', name: 'Local' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

const signedIn: AuthSessionResponse = {
  authenticationRequired: true,
  authenticated: true,
  user: { id: 'anna', name: 'Anna' },
  authenticatedWith: { kind: 'password' },
  loginMethods: { password: { enabled: true }, oidc: [] },
};
const signedOut: AuthSessionResponse = {
  authenticationRequired: true,
  authenticated: false,
  loginMethods: signedIn.loginMethods,
};

/** `assoc` is associated with the fixture Specification, `restricted` with one the user may not
 * view, `solo` is standalone, `broken` cannot be read and `pending` is never answered. */
function association(sessionId: string): Promise<SessionAssociationRead> {
  if (refuse) {
    return Promise.reject(
      new ApiError({
        kind: 'forbidden',
        operation: 'sessions.associations',
        outcome: 'not-applied',
        retryable: false,
        status: 403,
      }),
    );
  }

  const specification = (
    fact: Extract<
      SessionAssociationRead['association'],
      { kind: 'specification' }
    >['specification'],
  ): SessionAssociationRead => ({
    sessionId,
    association: { kind: 'specification', specification: fact, tasks: [] },
  });
  switch (sessionId) {
    case 'assoc':
      return Promise.resolve(
        specification({
          state: 'available',
          value: { specId: 'api-integration', title: 'API integration', collection: 'current' },
        }),
      );
    case 'restricted':
      return Promise.resolve(specification({ state: 'forbidden' }));
    case 'broken':
      return Promise.reject(new Error('The Runtime does not answer'));
    case 'solo':
      return Promise.resolve({ sessionId, association: { kind: 'standalone' } });
    default:
      return new Promise(() => undefined);
  }
}

async function renderAt(url: string, session = local) {
  const auth = createAuthStore(
    {
      getSession: () => Promise.resolve(session === local ? local : signedOut),
      loginWithPassword: () => Promise.reject(new Error('unused')),
      startOidc: () => Promise.reject(new Error('unused')),
      logout: () => Promise.resolve(),
    },
    session,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  detach = bindAuthQueryCache(auth, client);
  const router = createSpecFlowRouter(
    createMemoryHistory({ initialEntries: [url] }),
    createSpecFlowAppServices({
      authStore: auth,
      specificationApi: createWorkspaceIntegrationApi(),
      sessionAssociationsApi: {
        association,
        list: () => Promise.resolve({ items: [] }),
        createInSpecification: () => Promise.reject(new Error('unused')),
      },
    }),
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  return { router, auth, client };
}

/** The navigator's Sessions row of a Specification section, when there is one. */
const sessionsRow = () =>
  screen.queryByRole('link', { name: /^(Sesje|Sessions)/ })?.closest('[data-navigation-state]');

describe('navigator on a Session route', () => {
  it("shows the associated Specification's section with Sessions active", async () => {
    await renderAt('/sessions/assoc');
    await screen.findByText('Session assoc');

    await vi.waitFor(() =>
      expect(sessionsRow()?.getAttribute('data-navigation-state')).toBe('active'),
    );
    expect(screen.getByRole('link', { name: /^(Sesje|Sessions)/ }).getAttribute('href')).toContain(
      '/specs/api-integration/sessions',
    );
  });

  it.each([
    ['a standalone Session', 'solo'],
    ['a Specification the user may not view', 'restricted'],
    ['an association still loading', 'pending'],
  ])('shows no Specification section for %s', async (_case, sessionId) => {
    await renderAt(`/sessions/${sessionId}`);
    await screen.findByText(`Session ${sessionId}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // The navigator itself is there; only the Specification section is not.
    expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0);
    expect(sessionsRow()).toBeFalsy();
  });
});

describe('the open Specification', () => {
  it('is not carried to a Session whose Specification cannot be read', async () => {
    const { router } = await renderAt('/sessions/assoc');
    await vi.waitFor(() =>
      expect(openSpecificationStore.get()).toMatchObject({
        specId: 'api-integration',
        view: 'session',
      }),
    );

    const seen: unknown[] = [];
    const stop = openSpecificationStore.subscribe(() => seen.push(openSpecificationStore.get()));
    await act(() =>
      router.navigate({
        to: '/sessions/$sessionId',
        params: { sessionId: 'broken' },
        search: { collection: 'current' },
      }),
    );
    await screen.findByText('Session broken');
    stop();

    // Never the first Session's Specification at the second one's address.
    expect(seen).toEqual([undefined]);
    expect(sessionsRow()).toBeFalsy();
  });

  it('is gone once the open Session is refused', async () => {
    const { client } = await renderAt('/sessions/assoc');
    await vi.waitFor(() => expect(openSpecificationStore.get()?.specId).toBe('api-integration'));

    refuse = true;
    await act(() => client.refetchQueries({ queryKey: ['session-associations'] }));
    await vi.waitFor(() => expect(openSpecificationStore.get()).toBeUndefined());
  });

  it('is gone after signing out, although the screen it was on is still there', async () => {
    const { auth } = await renderAt('/specs/api-integration/tasks', signedIn);
    expect(openSpecificationStore.get()?.specId).toBe('api-integration');

    await act(() => auth.logout());
    expect(openSpecificationStore.get()).toBeUndefined();
  });
});
