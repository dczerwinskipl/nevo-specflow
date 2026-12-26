// @vitest-environment jsdom
import { act, cleanup, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSpecFlowI18n, LocalizationProvider } from '../../../../../i18n';
import { NotificationProvider } from '../../../../../shared/notifications/notifications';
import type { Revealed } from '../artifactBlock';
import { useShowInConversation } from './previewContext';

afterEach(cleanup);

it('says that no answer shows the version, and nothing when it is shown or the person went on', async () => {
  const reveal = vi.fn<() => Promise<Revealed>>();
  const { result } = renderHook(() => useShowInConversation(reveal), {
    wrapper: ({ children }) => (
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <NotificationProvider>{children}</NotificationProvider>
      </LocalizationProvider>
    ),
  });
  const show = async (revealed: Revealed) => {
    reveal.mockResolvedValueOnce(revealed);
    await act(() => result.current({ artifactId: 'artifact', version: 1 }));

    return screen.queryByText('Couldn’t find an answer with this version');
  };

  expect(await show('shown')).toBeNull();
  expect(await show('dropped')).toBeNull();
  expect(await show('missing')).toBeTruthy();
});
