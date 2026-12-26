import type { HostingProvider, HostingUnavailableReason } from '@nevo/specflow-contracts/specs';
import type { ProjectHosting } from '@nevo/specflow-engine';

import { gitHubProvider } from './github/provider';
import type { GitHostingProvider, HostedRepository, RecognisedHost } from './port';

/** Every provider SpecFlow can read. */
export const HOSTING_PROVIDERS: readonly GitHostingProvider[] = [gitHubProvider()];

/** Recognised so that the user is told what is missing; no request is ever sent to it. */
const GITLAB: RecognisedHost = {
  identity: { id: 'gitlab', name: 'GitLab', term: 'merge-request' },
  recognises: (host) =>
    host === 'gitlab.com' || host === 'altssh.gitlab.com' ? 'gitlab.com' : undefined,
};

export type HostingChoice =
  | {
      readonly status: 'ready';
      readonly provider: GitHostingProvider;
      readonly repository: HostedRepository;
    }
  | {
      readonly status: HostingUnavailableReason;
      /** Only with `unsupported`. */
      readonly provider?: HostingProvider;
      /** With `unsupported` and `unknown-host`. */
      readonly host?: string;
    };

/**
 * The provider of the project's repository: the configured one, else the one whose public host the
 * remote names. A host nobody configured and nobody recognises stays unknown.
 */
export function chooseHosting(
  { enabled, settings, repository }: ProjectHosting,
  providers: readonly GitHostingProvider[] = HOSTING_PROVIDERS,
): HostingChoice {
  if (!enabled) {
    return { status: 'git-off' };
  }

  if (settings.provider === 'none') {
    return { status: 'switched-off' };
  }

  if (repository === undefined) {
    return { status: 'no-remote' };
  }

  const named = settings.host ?? repository.host;
  const belongs = (provider: RecognisedHost) =>
    settings.provider === undefined
      ? provider.recognises(named) !== undefined
      : provider.identity.id === settings.provider;
  const provider = providers.find(belongs);
  if (provider !== undefined) {
    return {
      status: 'ready',
      provider,
      repository: { host: provider.recognises(named) ?? named, path: repository.path },
    };
  }

  return belongs(GITLAB)
    ? {
        status: 'unsupported',
        provider: GITLAB.identity,
        host: GITLAB.recognises(named) ?? named,
      }
    : { status: 'unknown-host', host: named };
}
