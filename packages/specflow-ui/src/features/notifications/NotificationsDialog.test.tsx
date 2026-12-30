// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';

import { createSpecFlowI18n } from '../../i18n/i18n';
import { NotificationsDialog } from './NotificationsDialog';

describe('NotificationsDialog', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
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

  it('renders categories, other devices, and insecure context warning only when insecure', async () => {
    const i18n = createSpecFlowI18n('en');
    render(
      <I18nextProvider i18n={i18n}>
        <NotificationsDialog open onOpenChange={() => undefined} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Agent needs my attention')).toBeTruthy();
    });
    expect(screen.getByText('Chrome · Android')).toBeTruthy();
    expect(screen.queryByText(/Web Push requires HTTPS/i)).toBeNull();
  });

  it('renders Polish localization and insecure-context warning when not secure', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    const i18n = createSpecFlowI18n('pl');
    render(
      <I18nextProvider i18n={i18n}>
        <NotificationsDialog open onOpenChange={() => undefined} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Agent potrzebuje mojej uwagi')).toBeTruthy();
    });
    expect(screen.getByText(/Web Push wymaga połączenia HTTPS/i)).toBeTruthy();
  });
});
