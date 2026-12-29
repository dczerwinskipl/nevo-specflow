// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { LocalizationProvider } from '../i18n';
import { ApiError } from './ApiError';
import { useApiErrorMessage } from './useApiErrorMessage';

const messageOf = (code?: string) =>
  renderHook(
    () =>
      useApiErrorMessage(
        new ApiError({
          kind: 'server',
          operation: 'workflow.read',
          outcome: 'not-applied',
          retryable: false,
          ...(code !== undefined ? { code } : {}),
        }),
      ),
    { wrapper: LocalizationProvider },
  ).result.current;

it('tells what to do about a damaged workflow state instead of the text of its kind', () => {
  const damaged = messageOf('WORKFLOW_STATE_CORRUPT');

  expect(damaged.description).toContain('.execution');
  expect(damaged).not.toEqual(messageOf());
  expect(messageOf('PROJECT_HOME_MISMATCH').description).toContain('restart SpecFlow');
  expect(messageOf('CONTROL_LOCK_CORRUPT')).toEqual(messageOf());
});
