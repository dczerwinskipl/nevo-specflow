// @vitest-environment jsdom
import { AppShell } from '@nevo/ui';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';

import { createSpecFlowI18n } from '../../i18n/i18n';
import { NotificationsPage } from './NotificationsPage';

vi.mock('../../app/navigation/useWorkspaceLabels', () => ({
  useWorkspaceLabels: (title: string) => ({
    workspace: title,
    openNavigation: 'Open navigation',
    closeNavigation: 'Close navigation',
    back: 'Back',
  }),
}));

describe('NotificationsPage', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class ResizeObserver {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      };
    }

    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/api/notifications/settings') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              available: true,
              vapidPublicKey: 'test-public-key',
              preferences: {
                agentAttention: true,
                automationAttention: true,
                manualStepFinished: true,
                automationCompleted: true,
              },
              subscriptions: [
                {
                  id: 'other-device-1',
                  label: 'Chrome · Android',
                  createdAt: '2026-12-30T00:00:00Z',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }

      return Promise.resolve(new Response('{}', { status: 404 }));
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('renders three sections, preferences, other devices, and no insecure warning on HTTPS', async () => {
    const i18n = createSpecFlowI18n('en');
    render(
      <I18nextProvider i18n={i18n}>
        <AppShell navigation={null}>
          <NotificationsPage />
        </AppShell>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Agent needs attention')).toBeTruthy();
    });
    expect(screen.getByText('Current device')).toBeTruthy();
    expect(screen.getByText('Notification preferences')).toBeTruthy();
    expect(screen.getByText('Other registered devices')).toBeTruthy();
    expect(screen.getByText('Chrome · Android')).toBeTruthy();
    expect(screen.queryByText(/Web Push requires HTTPS/i)).toBeNull();
  });

  it('renders Polish localization and insecure-context warning when not secure', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    const i18n = createSpecFlowI18n('pl');
    render(
      <I18nextProvider i18n={i18n}>
        <AppShell navigation={null}>
          <NotificationsPage />
        </AppShell>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Agent potrzebuje uwagi')).toBeTruthy();
    });
    expect(screen.getByText('To urządzenie')).toBeTruthy();
    expect(screen.getByText('Preferencje powiadomień')).toBeTruthy();
    expect(screen.getByText('Inne urządzenia')).toBeTruthy();
    expect(screen.getByText(/Web Push wymaga połączenia HTTPS/i)).toBeTruthy();
  });
});
