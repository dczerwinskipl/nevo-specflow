import {
  PROVIDER_LIMIT_REASON,
  SessionCapabilities,
  type TurnError,
} from '@nevo/specflow-contracts/sessions';
import type { AgentTurnEnd } from '@nevo/specflow-contracts/workflow';
import type { RequestAuthorization } from '../auth';

/**
 * What a caller without `session.view-provider-limits` is told of a provider's limits: nothing. A
 * default chosen by them, a Turn they stopped and when they reset would each tell.
 */

/** Whether the caller may see the providers' limits in the project, or in one Specification of it. */
export function canViewLimits(
  authz: Pick<RequestAuthorization, 'can'> | undefined,
  projectId: string | undefined,
  specId?: string,
): boolean {
  return (
    projectId !== undefined &&
    authz?.can({
      resource: SessionCapabilities,
      capability: SessionCapabilities.capabilities.ViewProviderLimits,
      scope: specId !== undefined ? { projectId, specId } : { projectId },
    }) === true
  );
}

const FAILED: TurnError = {
  code: 'PROVIDER_FAILED',
  message: 'The provider reported an unsuccessful result.',
};

/**
 * A Session read (a snapshot, a page, a change) with every Turn a limit stopped as a Turn that ended
 * with a provider's error, and SpecFlow's notice of that error (an entry that keeps the error beside
 * its text) in the same words. The records stay as they are; the copy is what this caller gets.
 */
export function withoutLimitErrors<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(withoutLimitErrors) as T;
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  const { error, notice } = value as { error?: TurnError; notice?: unknown };
  const limited = error?.reason === PROVIDER_LIMIT_REASON;

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]: [string, unknown]) => {
      if (limited && key === 'error') {
        return [key, FAILED];
      }

      return [
        key,
        limited && notice !== undefined && key === 'text'
          ? { text: FAILED.message, complete: true }
          : withoutLimitErrors(entry),
      ];
    }),
  ) as T;
}

/** The same for why an agent attempt's Turn ended. */
export const withoutLimitCause = (end: AgentTurnEnd): AgentTurnEnd =>
  end.cause === 'provider-limit' ? { cause: 'provider-error' } : end;
